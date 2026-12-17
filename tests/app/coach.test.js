// App-laag voor de habit-coach: instellingen, actieplan, 5-sessie limiet, undo, back-up, Vandaag, detail en meldingen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyHabitForm } from '../../src/app/actions.js';
import { coachDueOn, resolveCoachPlan, saveCoachOutcome, saveCoachSettings, snoozeCoach } from '../../src/app/coach.js';
import { buildDayView } from '../../src/app/day-view.js';
import { buildHabitDetail } from '../../src/app/habit-detail.js';
import { buildExport, parseImport } from '../../src/app/backup.js';
import { buildReminderSummary } from '../../src/app/reminder.js';
import { COACH_SESSIONS_MAX } from '../../src/domain/coach.js';
import { testRepo, validHabit } from './helpers.js';

const DAILY = { type: 'weekdays', weekdays: [0, 1, 2, 3, 4, 5, 6] };
const makeRepo = () => testRepo().repo;

test('saveCoachSettings, saveCoachOutcome, resolveCoachPlan en snoozeCoach bewaren, cappen en ondersteunen undo', async () => {
  const repo = makeRepo();
  const base = await repo.saveHabit(validHabit({
    name: 'OMAD',
    startDate: '2026-12-01',
    schedules: [{ effectiveFrom: '2026-12-01', schedule: DAILY }],
  }));

  const s1 = await saveCoachSettings(repo, { habit: base, enabled: true, rules: '1 grote maaltijd per dag.' });
  assert.equal(s1.habit.coach.enabled, true);
  assert.equal(s1.habit.coach.rules, '1 grote maaltijd per dag.');

  // 6 sessies opslaan -> houdt er maximaal 5 (COACH_SESSIONS_MAX)
  let h = s1.habit;
  for (let i = 1; i <= COACH_SESSIONS_MAX + 1; i++) {
    const res = await saveCoachOutcome(repo, {
      habit: h,
      planText: `Plan ${i}`,
      summary: `Samenvatting ${i}`,
      trigger: 'slipping',
    }, `2026-12-1${i}`);
    h = res.habit;
  }
  assert.equal(h.coach.sessions.length, COACH_SESSIONS_MAX);
  assert.equal(h.coach.sessions[0].summary, 'Samenvatting 2');
  assert.equal(h.coach.activePlan.text, `Plan ${COACH_SESSIONS_MAX + 1}`);

  // Afvinken + undo
  const done = await resolveCoachPlan(repo, { habit: h, status: 'done', outcome: 'worked' }, '2026-12-17');
  assert.equal(done.habit.coach.activePlan.status, 'done');
  assert.equal(done.habit.coach.activePlan.outcome, 'worked');
  await done.undo();
  assert.equal((await repo.getHabit(h.id)).coach.activePlan.status, 'active');

  // Snooze + undo
  const sn = await snoozeCoach(repo, { habit: h }, '2026-12-17');
  assert.equal(sn.habit.coach.snoozedUntil, '2026-12-19');
  await sn.undo();
  assert.equal((await repo.getHabit(h.id)).coach.snoozedUntil, null);

  // Regels bewerken behoudt activePlan en sessions
  const edited = await saveCoachSettings(repo, { habit: h, enabled: true, rules: 'Bijgewerkte afspraak.' });
  assert.equal(edited.habit.coach.activePlan.text, h.coach.activePlan.text);
  assert.equal(edited.habit.coach.sessions.length, COACH_SESSIONS_MAX);
});

test('applyHabitForm behoudt actieve coach-plannen bij bewerken van een habit', () => {
  const existing = validHabit({
    id: 'h1',
    name: 'OMAD',
    startDate: '2026-12-01',
    schedules: [{ effectiveFrom: '2026-12-01', schedule: DAILY }],
    coach: {
      enabled: true,
      rules: 'Oude afspraak',
      activePlan: { text: 'Alleen water tot 18:00', createdOn: '2026-12-16', status: 'active' },
      sessions: [{ date: '2026-12-16', trigger: 'wont', summary: 'Drukke dag' }],
      snoozedUntil: null,
    },
  });
  const next = applyHabitForm({
    existing,
    values: {
      name: 'OMAD', icon: existing.icon, color: existing.color, daypart: 'evening',
      startDate: existing.startDate, schedule: DAILY,
      coach: { enabled: true, rules: 'Nieuwe afspraak' },
    },
    today: '2026-12-17',
    sortOrder: 0,
  });
  assert.equal(next.coach.rules, 'Nieuwe afspraak');
  assert.equal(next.coach.activePlan.text, 'Alleen water tot 18:00');
  assert.equal(next.coach.sessions.length, 1);
});

test('Vandaag, detailpagina en meldingen: actieplan dooft na 3 dagen uit en skipDays geven altijd coachDue = 0', async () => {
  const repo = makeRepo();
  const h = await repo.saveHabit(validHabit({
    name: 'OMAD',
    startDate: '2026-12-01',
    schedules: [{ effectiveFrom: '2026-12-01', schedule: DAILY }],
    coach: {
      enabled: true,
      rules: '1 maaltijd per dag',
      activePlan: { text: 'Geen lunch meenemen', createdOn: '2026-12-14', status: 'active' },
      sessions: [],
      snoozedUntil: null,
    },
  }));
  await repo.setCheckIn({ habitId: h.id, date: '2026-12-15', status: 'minimal', note: 'Grote lunch' });
  await repo.setCheckIn({ habitId: h.id, date: '2026-12-16', status: 'minimal', note: 'Weer geluncht' });

  const snap = await repo.snapshot();
  // Op 16e: actieplan staat nog op Vandaag (dag 2)
  const day16 = buildDayView({ snapshot: snap, date: '2026-12-16', today: '2026-12-16' });
  const card16 = day16.groups.flatMap((g) => g.entries).find((e) => e.habitId === h.id);
  assert.equal(card16.coach.activePlan.text, 'Geen lunch meenemen');

  // Op 17e: actieplan uitgedoofd op Vandaag, wel op detailpagina, en verslappingssignaal actief
  const day17 = buildDayView({ snapshot: snap, date: '2026-12-17', today: '2026-12-17' });
  const card17 = day17.groups.flatMap((g) => g.entries).find((e) => e.habitId === h.id);
  assert.equal(card17.coach.activePlan, null);
  assert.equal(card17.coach.signal.kind, 'slipping');

  const detail17 = buildHabitDetail({ habit: h, snapshot: snap, today: '2026-12-17' });
  assert.equal(detail17.coach.activePlanDetail.fadedOnToday, true);
  assert.equal(detail17.coach.signal.kind, 'slipping');

  // Ochtendmelding: 9e getal coachDue = 1 op 17e
  const summary = buildReminderSummary({ snapshot: snap, today: '2026-12-17', settings: { displayName: 'Remco' } });
  assert.equal(summary.days['2026-12-17'][8], 1);

  // Bewuste uitzondering (skipDay voor kerst/vriendenweekend): coachDue = 0!
  await repo.setSkipDay({ date: '2026-12-17', reason: 'away', note: 'Vriendenweekend' });
  const skipSnap = await repo.snapshot();
  assert.equal(coachDueOn({ snapshot: skipSnap, date: '2026-12-17' }), 0);
  const skipSummary = buildReminderSummary({ snapshot: skipSnap, today: '2026-12-17', settings: { displayName: 'Remco' } });
  assert.equal(skipSummary.days['2026-12-17'][8], 0);
});

test('backup export/import: habit.coach komt heel terug en oude back-up zonder coach blijft werken', async () => {
  const repo = makeRepo();
  await repo.saveHabit(validHabit({
    name: 'OMAD',
    startDate: '2026-12-01',
    schedules: [{ effectiveFrom: '2026-12-01', schedule: DAILY }],
    coach: {
      enabled: true,
      rules: '1 maaltijd per dag',
      activePlan: { text: 'Alleen water tot 18:00', createdOn: '2026-12-17', status: 'active' },
      sessions: [{ date: '2026-12-17', trigger: 'wont', summary: 'Drukke dag overleefd' }],
      snoozedUntil: null,
    },
  }));
  const exported = JSON.stringify(buildExport(await repo.snapshot()));
  const parsed = parseImport(exported);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.habits[0].coach.rules, '1 maaltijd per dag');
  assert.equal(parsed.data.habits[0].coach.sessions.length, 1);

  // Oude back-up zonder coach-veld
  const old = JSON.parse(exported);
  delete old.data.habits[0].coach;
  assert.equal(parseImport(JSON.stringify(old)).ok, true);

  // Kapotte coach-data wordt geweigerd
  const broken = JSON.parse(exported);
  broken.data.habits[0].coach.rules = 'x'.repeat(500);
  assert.equal(parseImport(JSON.stringify(broken)).ok, false);
});
