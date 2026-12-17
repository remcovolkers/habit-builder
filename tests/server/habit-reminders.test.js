// De uitbreiding voor de meldingen van habits (supabase/migrations/0013_habit_reminders.sql), in een echte Postgres (PGlite)
// met een nagebootst Supabase-auth-schema. Overgeslagen als PGlite niet is geïnstalleerd (npm ci).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let PGlite = null;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { /* niet geïnstalleerd */ }
const skip = PGlite ? false : 'PGlite is niet geïnstalleerd (npm ci)';

const migration = (name) => readFileSync(fileURLToPath(new URL(`../../supabase/migrations/${name}`, import.meta.url)), 'utf8');
const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';

let db = null;
if (PGlite) {
  db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
    create role anon nologin; create role authenticated nologin;
    grant usage on schema public to anon, authenticated;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
    alter default privileges in schema public grant all on sequences to anon, authenticated;
  `);
  await db.exec(migration('0002_push.sql'));
  await db.exec(migration('0009_native_push.sql'));
  await db.exec(migration('0012_extra_reminders.sql'));
  await db.exec(`insert into auth.users (id, email) values ('${USER}', 'a@x.nl'), ('${OTHER}', 'b@x.nl');`);
}

async function as(uid, fn) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claims', '${JSON.stringify({ sub: uid })}', false);`);
  try { return await fn(); } finally { await db.exec('reset role;'); }
}
const t = (name, fn) => test(name, { skip }, fn);
const android = (uid, token) => as(uid, () => db.query(`insert into public.push_subscriptions (user_id, platform, fcm_token) values ($1, 'android', $2)`, [uid, token]));
const habitReminders = (uid, token) => as(uid, async () => (await db.query('select habit_reminders from public.push_subscriptions where fcm_token = $1', [token])).rows[0]?.habit_reminders);
const entry = { k: 'habit-1.0', t: '18:00', n: 'Koken', x: 'Moet je nog vlees uit de vriezer halen voor morgen koken?' };

t('een toestel van vóór de migratie blijft werken en krijgt een lege lijst', async () => {
  await android(USER, 'oud-toestel');
  await db.exec(migration('0013_habit_reminders.sql'));
  await db.exec(migration('0013_habit_reminders.sql')); // idempotent
  assert.deepEqual(await habitReminders(USER, 'oud-toestel'), {});
  await android(USER, 'nieuw-toestel'); // een app die de kolom niet schrijft
  assert.deepEqual(await habitReminders(USER, 'nieuw-toestel'), {});
});

t('de app kan zijn eigen lijst schrijven en lezen', async () => {
  const list = JSON.stringify({ days: { '2026-10-13': [entry] } });
  await as(USER, () => db.query(`update public.push_subscriptions set habit_reminders = $1::jsonb where fcm_token = 'nieuw-toestel'`, [list]));
  assert.deepEqual(await habitReminders(USER, 'nieuw-toestel'), { days: { '2026-10-13': [entry] } });
});

t('een ander ziet of wijzigt jouw lijst niet', async () => {
  assert.equal(await habitReminders(OTHER, 'nieuw-toestel'), undefined);
  const changed = await as(OTHER, () => db.query(`update public.push_subscriptions set habit_reminders = '{}'::jsonb where fcm_token = 'nieuw-toestel' returning id`));
  assert.equal(changed.rows.length, 0);
});

t('de lijst is een object en hoogstens 16000 bytes', async () => {
  const bad = (value) => assert.rejects(as(USER, () => db.query(`update public.push_subscriptions set habit_reminders = $1::jsonb where fcm_token = 'nieuw-toestel'`, [value])), /push_habit_reminders_(object|size)|check constraint/i);
  await bad('[]');
  await bad('"tekst"');
  await bad(JSON.stringify({ days: { '2026-10-13': [{ ...entry, x: 'x'.repeat(16000) }] } }));
  const fits = JSON.stringify({ days: { '2026-10-13': [{ ...entry, x: 'x'.repeat(15000) }] } });
  await as(USER, () => db.query(`update public.push_subscriptions set habit_reminders = $1::jsonb where fcm_token = 'nieuw-toestel'`, [fits]));
});

t('de claims: per melding en dag één, een tweede poging krijgt een conflict', async () => {
  const { rows: [{ id }] } = await db.query(`select id from public.push_subscriptions where fcm_token = 'nieuw-toestel'`);
  await db.query(`insert into public.habit_reminder_claims (subscription_id, claim) values ($1, '2026-10-13|habit-1.0')`, [id]);
  await assert.rejects(db.query(`insert into public.habit_reminder_claims (subscription_id, claim) values ($1, '2026-10-13|habit-1.0')`, [id]), /duplicate key|unique/i);
  const ignored = await db.query(`insert into public.habit_reminder_claims (subscription_id, claim) values ($1, '2026-10-13|habit-1.0') on conflict do nothing returning claim`, [id]);
  assert.equal(ignored.rows.length, 0, 'zoals PostgREST met ignore-duplicates: een lege uitkomst betekent dat een ander hem al heeft');
  await db.query(`insert into public.habit_reminder_claims (subscription_id, claim) values ($1, '2026-10-14|habit-1.0')`, [id]);
  const old = await db.query(`delete from public.habit_reminder_claims where claim < '2026-10-14' returning claim`);
  assert.deepEqual(old.rows.map((r) => r.claim), ['2026-10-13|habit-1.0'], 'oude claims ruim je op met een vergelijking op de datum vooraan');
});

t('de claims zijn dicht voor gebruikers en anon, alleen de service key (buiten RLS om) gebruikt ze', async () => {
  for (const role of ['authenticated', 'anon']) {
    await db.exec(`set role ${role};`);
    try {
      await assert.rejects(db.query('select * from public.habit_reminder_claims'), /permission denied/i, role);
      await assert.rejects(db.query(`insert into public.habit_reminder_claims (subscription_id, claim) values (gen_random_uuid(), 'x')`), /permission denied/i, role);
    } finally {
      await db.exec('reset role;');
    }
  }
});

t('een claim verdwijnt met zijn toestel', async () => {
  const { rows: [{ id }] } = await db.query(`select id from public.push_subscriptions where fcm_token = 'nieuw-toestel'`);
  await as(USER, () => db.query(`delete from public.push_subscriptions where fcm_token = 'nieuw-toestel'`));
  const { rows } = await db.query('select * from public.habit_reminder_claims where subscription_id = $1', [id]);
  assert.equal(rows.length, 0);
});
