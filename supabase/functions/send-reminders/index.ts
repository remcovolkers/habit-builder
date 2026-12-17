// @ts-nocheck
// (gewone JavaScript zonder typeannotaties: Supabase hoeft hem niet te typechecken)
// Edge Function `send-reminders`: stuurt de ochtendherinnering als Web Push (browser) of als FCM-melding (Android-app).
//
// Twee manieren om hem aan te roepen:
//   • cron   – pg_cron roept hem elke 5 minuten aan met de header `x-cron-secret`; hij stuurt aan elk apparaat
//              waarvan het tijdstip is aangebroken en dat vandaag nog geen melding kreeg.
//   • test   – de app roept hem aan met de inlogsessie van de gebruiker en { "test": true }; hij stuurt direct
//              een melding naar de apparaten van die gebruiker (knop "Stuur een testmelding" in Instellingen).
//
// Bewust één bestand, zonder imports: je kunt het in het Supabase-dashboard plakken, en de tests laden precies
// dit bestand (tests/push/*). De code is gewone JavaScript; de .ts-extensie is alleen wat Supabase verwacht.
//
// Geheimen (Edge Functions → Secrets), nooit in de repo:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:…), CRON_SECRET
//   FCM_SERVICE_ACCOUNT (de JSON van het Firebase-service-account), alleen nodig zodra er een app-toestel is aangemeld
// SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY zet Supabase zelf in de omgeving van de functie.

// ============================================================================================
// Hulpjes
// ============================================================================================
const encoder = new TextEncoder();

export function b64uEncode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uDecode(text) {
  const padded = String(text).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(text).length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const hkdf = async (salt, ikm, info, bytes) => {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
};

/** Een P-256-sleutelpaar uit de ruwe base64url-waarden (privé = 32 bytes, publiek = 65 bytes, onbewerkt). */
export async function keyPairFromRaw(privateB64u, publicB64u, { sign = false } = {}) {
  const pub = b64uDecode(publicB64u);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('publieke sleutel heeft niet het juiste formaat');
  const jwk = { kty: 'EC', crv: 'P-256', x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)) };
  const algorithm = sign ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'ECDH', namedCurve: 'P-256' };
  const privateKey = await crypto.subtle.importKey('jwk', { ...jwk, d: privateB64u }, algorithm, false, [sign ? 'sign' : 'deriveBits']);
  const publicKey = await crypto.subtle.importKey('jwk', jwk, algorithm, true, sign ? ['verify'] : []);
  return { privateKey, publicKey };
}

// ============================================================================================
// Web Push-versleuteling: RFC 8291 (aes128gcm, RFC 8188)
// ============================================================================================
const RECORD_SIZE = 4096;

/**
 * Versleutelt `plaintext` voor een abonnement (p256dh = publieke sleutel van de browser, auth = geheim van de browser).
 * `salt` en `senderKeyPair` zijn alleen voor de test met het voorbeeld uit de RFC; anders worden ze vers gekozen.
 * Geeft de complete body voor de push-aanvraag.
 */
export async function encryptPayload({ plaintext, p256dh, auth, salt, senderKeyPair }) {
  const clientPublic = b64uDecode(p256dh);
  const authSecret = b64uDecode(auth);
  const data = typeof plaintext === 'string' ? encoder.encode(plaintext) : plaintext;
  if (data.length > RECORD_SIZE - 17 - 16) throw new Error('bericht is te groot voor één push-record');

  senderKeyPair ??= await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  salt ??= crypto.getRandomValues(new Uint8Array(16));
  const senderPublic = new Uint8Array(await crypto.subtle.exportKey('raw', senderKeyPair.publicKey));

  const clientKey = await crypto.subtle.importKey('raw', clientPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: clientKey }, senderKeyPair.privateKey, 256));

  const keyInfo = concat(encoder.encode('WebPush: info\0'), clientPublic, senderPublic);
  const prk = await hkdf(authSecret, shared, keyInfo, 32);
  const contentKey = await hkdf(salt, prk, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, prk, encoder.encode('Content-Encoding: nonce\0'), 12);

  const aes = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  // laatste (enige) record: gegevens + scheidingsteken 0x02, daarna de GCM-tag
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(data, Uint8Array.of(2))));

  const header = new Uint8Array(21 + senderPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE, false);
  header[20] = senderPublic.length;
  header.set(senderPublic, 21);
  return concat(header, ciphertext);
}

// ============================================================================================
// VAPID: RFC 8292 (ES256-JWT in de Authorization-header)
// ============================================================================================
export async function vapidAuthorization({ endpoint, subject, publicKey, privateKey, now = Date.now() }) {
  const { privateKey: signingKey } = await keyPairFromRaw(privateKey, publicKey, { sign: true });
  const header = b64uEncode(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64uEncode(encoder.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + 12 * 60 * 60, // de limiet is 24 uur; een nieuwe token per aanroep
    sub: subject,
  })));
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signingKey, encoder.encode(`${header}.${claims}`)));
  return `vapid t=${header}.${claims}.${b64uEncode(signature)}, k=${publicKey}`;
}

/** Hoe lang een melding mag wachten op een telefoon die uit staat, tenzij het bericht zelf `ttl` (seconden) noemt. */
export const DEFAULT_TTL_SECONDS = 43200;

/** Eén push versturen. Geeft { status, gone }: gone = het abonnement bestaat niet meer (404/410) en kan weg. */
export async function sendPush({ subscription, message, vapid, fetchImpl = fetch, now = Date.now() }) {
  const body = await encryptPayload({ plaintext: JSON.stringify(message), p256dh: subscription.p256dh, auth: subscription.auth });
  const authorization = await vapidAuthorization({ endpoint: subscription.endpoint, ...vapid, now });
  const response = await fetchImpl(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(message.ttl ?? DEFAULT_TTL_SECONDS), // staat de telefoon uit, dan is een melding na een tijdje niet meer nuttig (ochtend: 12 uur)
      Urgency: 'high', // een melding op een vast tijdstip: bij 'normal' mag Android hem in de slaapstand uren uitstellen
      Topic: message.tag ?? 'morning-reminder', // een nieuwe melding van dezelfde soort vervangt een nog niet afgeleverde
    },
    body,
  });
  return { status: response.status, ok: response.status >= 200 && response.status < 300, gone: response.status === 404 || response.status === 410 };
}

// ============================================================================================
// FCM (de Android-app): HTTP v1, met een service-account van het Firebase-project
// ============================================================================================
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
/** Het meldingskanaal waar de app mee is gemaakt (src/ui/reminders.js); zonder bestaand kanaal valt Android terug op een stil standaardkanaal. */
export const FCM_CHANNEL_ID = 'morning-reminder';

/** Het service-account uit het secret FCM_SERVICE_ACCOUNT (de JSON van Firebase), of null als dat ontbreekt of kapot is. */
export function parseServiceAccount(text) {
  let account;
  try {
    account = JSON.parse(text);
  } catch {
    return null;
  }
  if (![account?.project_id, account?.client_email, account?.private_key].every((value) => typeof value === 'string' && value !== '')) return null;
  return { projectId: account.project_id, clientEmail: account.client_email, privateKey: account.private_key };
}

// PEM → bytes (PKCS#8). Gewone base64 gaat ook door b64uDecode: dat zet alleen - en _ om en vult het aan met =.
const pemToDer = (pem) => b64uDecode(String(pem).replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, ''));

// Een toegangstoken van Google is een uur geldig; per service-account één bewaren zolang deze functie-instantie leeft.
const accessTokens = new Map();

/** Een OAuth-toegangstoken voor FCM: een JWT (RS256) met de privésleutel van het service-account, ingewisseld bij Google. */
export async function fcmAccessToken({ account, fetchImpl = fetch, now = Date.now(), force = false }) {
  const cached = accessTokens.get(account.clientEmail);
  if (!force && cached && cached.expiresAt - 60_000 > now) return cached.token;

  const key = await crypto.subtle.importKey('pkcs8', pemToDer(account.privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const issued = Math.floor(now / 1000);
  const header = b64uEncode(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = b64uEncode(encoder.encode(JSON.stringify({ iss: account.clientEmail, scope: FCM_SCOPE, aud: GOOGLE_TOKEN_URI, iat: issued, exp: issued + 3600 })));
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(`${header}.${claims}`)));
  const response = await fetchImpl(GOOGLE_TOKEN_URI, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64uEncode(signature)}` }),
  });
  if (!response.ok) throw new Error(`Google gaf geen toegangstoken (${response.status})`);
  const { access_token: token, expires_in: expiresIn } = await response.json();
  if (typeof token !== 'string') throw new Error('Google gaf geen toegangstoken');
  accessTokens.set(account.clientEmail, { token, expiresAt: now + (Number(expiresIn) || 3600) * 1000 });
  return token;
}

/**
 * Eén melding naar een app-toestel (een rij met fcm_token). Geeft { status, ok, gone } zoals sendPush: gone = het token bestaat niet meer
 * (de app is verwijderd of opnieuw geïnstalleerd) en de rij kan weg.
 * Een notificatiebericht (geen data-bericht): Android toont het zelf, ook als de app dicht is, zonder dat er eigen code hoeft te draaien.
 */
export async function sendFcm({ device, message, account, fetchImpl = fetch, now = Date.now() }) {
  const post = (accessToken) => fetchImpl(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token: device.fcm_token,
        notification: { title: message.title, body: message.body },
        // alle waarden in `data` zijn tekst; de app opent daarmee de goede pagina en kan de verzendtijd tonen
        data: { url: String(message.url ?? ''), sent: String(message.sent ?? '') },
        android: {
          priority: 'HIGH', // een melding op een vast tijdstip: bij normale prioriteit mag Android hem in de slaapstand uitstellen
          ttl: `${message.ttl ?? DEFAULT_TTL_SECONDS}s`, // zoals bij Web Push
          collapse_key: message.tag ?? 'morning-reminder', // een nieuwe melding van dezelfde soort vervangt een nog niet afgeleverde
          notification: { channel_id: FCM_CHANNEL_ID, tag: message.tag ?? 'morning-reminder' },
        },
      },
    }),
  });

  let response = await post(await fcmAccessToken({ account, fetchImpl, now }));
  if (response.status === 401) response = await post(await fcmAccessToken({ account, fetchImpl, now, force: true })); // het bewaarde token is verlopen of ingetrokken
  if (response.ok) return { status: response.status, ok: true, gone: false };

  const error = (await response.json().catch(() => null))?.error ?? {};
  const code = (error.details ?? []).map((detail) => detail?.errorCode).find(Boolean);
  const invalidToken = response.status === 400 && /registration token/i.test(String(error.message ?? ''));
  return { status: response.status, ok: false, gone: response.status === 404 || code === 'UNREGISTERED' || invalidToken };
}

// ============================================================================================
// Wanneer en wat: puur, dus testbaar
// ============================================================================================
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** Een melding blijft nog zo lang "van vandaag" nadat het tijdstip is aangebroken (voor als de cron even stil lag). */
export const GRACE_MINUTES = 180;

/** De lokale datum ('2026-10-16') en minuut van de dag in een tijdzone. */
export function localMoment(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), hour: Number(parts.hour) };
}

/** Is dit abonnement nu aan de beurt? */
export function isDue(subscription, now) {
  const match = TIME_RE.exec(subscription.remind_time ?? '');
  if (!match) return false;
  let moment;
  try {
    moment = localMoment(now, subscription.timezone);
  } catch {
    return false; // onbekende tijdzone: liever niets sturen dan op een verkeerd moment
  }
  const target = Number(match[1]) * 60 + Number(match[2]);
  const late = moment.minutes - target;
  return late >= 0 && late < GRACE_MINUTES && subscription.last_notified_date !== moment.date;
}

// --- de extra meldingen: avond, weekreview open, weekreview sluit bijna -------------------------------------------------------------
// Vaste momenten (lokale tijd van het toestel), per apparaat aan of uit (notify_evening, notify_review). De week- en dagnummers kloppen met de
// weekreview in de app: open zondag 18:00, dicht maandag 23:59 (src/domain/reviews.js).
export const EXTRA_KINDS = Object.freeze({
  evening: { column: 'last_evening_date', flag: 'notify_evening', weekday: null, from: 23 * 60, grace: 60, ttl: 2 * 3600, tag: 'evening-check' },
  review_open: { column: 'last_review_open', flag: 'notify_review', weekday: 0, from: 18 * 60, grace: 120, ttl: 3 * 3600, tag: 'review-open' }, // zondag 18:00
  review_closing: { column: 'last_review_closing', flag: 'notify_review', weekday: 1, from: 23 * 60 + 30, grace: 28, ttl: 25 * 60, tag: 'review-closing' }, // maandag 23:30
});

/** Dag van de week van een lokale datum: 0 = zondag, 1 = maandag … */
const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** De extra meldingen die nu aan de beurt zijn voor dit abonnement: [{ kind, key }]. `key` (de datum) is wat als "gemeld" wordt vastgelegd. */
export function dueExtras(subscription, now) {
  let moment;
  try {
    moment = localMoment(now, subscription.timezone);
  } catch {
    return []; // onbekende tijdzone: liever niets sturen dan op een verkeerd moment
  }
  const due = [];
  for (const [kind, spec] of Object.entries(EXTRA_KINDS)) {
    if (subscription[spec.flag] !== true) continue;
    if (spec.weekday !== null && weekdayOf(moment.date) !== spec.weekday) continue;
    const late = moment.minutes - spec.from;
    if (late >= 0 && late < spec.grace && subscription[spec.column] !== moment.date) due.push({ kind, key: moment.date });
  }
  return due;
}

// --- de meldingen van je habits (docs/MELDINGEN-PER-HABIT.md) -------------------------------------------------------------------------
// De app rekent uit welke meldingen er de komende dagen aan de beurt zijn en zet ze, per dag waarop ze komen, in `habit_reminders`:
//   { days: { '2026-10-13': [{ k: '<habit>.0', t: '18:00', n: 'Koken', x: 'Moet je nog vlees uit de vriezer halen?' }] } }
// De server hoeft dus niets van schema's of planning te begrijpen: op het moment t van de lokale dag stuurt hij n als titel en x als tekst.
/** Een melding van een habit vervalt als het moment al zo veel minuten voorbij is (de cron lag stil, het toestel was uit): liever niets dan te laat. */
export const HABIT_GRACE_MINUTES = 30;
const HABIT_TTL_SECONDS = 30 * 60;
const HABIT_MAX_DUE = 20;
const HABIT_DEFAULT_BODY = 'Het is tijd.';

/** Een tekst uit de lijst, veilig: een tekenreeks, witruimte samengevouwen, bijgesneden. */
const cleanText = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Een korte, vaste naam voor een melding (het Web Push-onderwerp mag hoogstens 32 tekens zijn, en een UUID is al 36). */
function shortHash(text) {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return a.toString(36) + b.toString(36);
}

/** De meldingen van habits die nu aan de beurt zijn voor dit abonnement: [{ claim, entry }]. `claim` (datum en sleutel) is wat als "gemeld" wordt vastgelegd. */
export function dueHabitReminders(subscription, now) {
  let moment;
  try {
    moment = localMoment(now, subscription.timezone);
  } catch {
    return []; // onbekende tijdzone: liever niets sturen dan op een verkeerd moment
  }
  const list = subscription.habit_reminders?.days?.[moment.date];
  if (!Array.isArray(list)) return [];
  const due = [];
  for (const entry of list) {
    if (typeof entry?.k !== 'string' || entry.k === '' || entry.k.length > 120) continue;
    const match = TIME_RE.exec(typeof entry.t === 'string' ? entry.t : '');
    if (!match) continue;
    const late = moment.minutes - (Number(match[1]) * 60 + Number(match[2]));
    if (late >= 0 && late < HABIT_GRACE_MINUTES) due.push({ claim: `${moment.date}|${entry.k}`, entry });
    if (due.length >= HABIT_MAX_DUE) break;
  }
  return due;
}

/** De melding van één habit: de naam als titel, jouw tekst als inhoud (leeg = een standaardtekst). Een tik opent Vandaag. */
export function composeHabitMessage(entry) {
  return {
    title: cleanText(entry.n, 60) || 'Habit Builder',
    body: cleanText(entry.x, 120) || HABIT_DEFAULT_BODY,
    url: './#/today',
    tag: `hb-${shortHash(String(entry.k ?? 'test'))}`, // elke melding een eigen onderwerp, zodat ze elkaar niet vervangen
    ttl: HABIT_TTL_SECONDS,
  };
}

/**
 * De tekst van een extra melding, of null als er niets te melden is. De samenvatting per dag is
 * [gepland, stapel, aandacht, review, maandreview, nog open, dag nog niet afgesloten, weekreview klaar]; een oudere app stuurt er minder, dan is de rest "niets".
 * `force` (de testknop): ook een tekst als er niets te melden is.
 */
export function composeExtra(kind, subscription, now, { force = false } = {}) {
  let local;
  try {
    local = localMoment(now, subscription.timezone);
  } catch {
    return null;
  }
  const spec = EXTRA_KINDS[kind];
  if (!spec) return null;
  const entry = subscription.summary?.days?.[local.date];
  const number = (index) => (Array.isArray(entry) ? Math.max(0, Number(entry[index]) || 0) : 0);
  const base = { tag: spec.tag, ttl: spec.ttl };

  if (kind === 'evening') {
    const open = number(5);
    if (open > 0) return { ...base, title: 'Laatste sprintje?', body: `Nog ${plural(open, 'taak', 'taken')} te doen vandaag.`, url: './#/today' };
    if (force || number(6) === 1) return { ...base, title: 'Wil je je dag afsluiten?', body: 'Alles staat af. Schrijf in een paar woorden hoe je dag was.', url: './#/today' };
    return null;
  }
  if (!force && number(7) !== 1) return null; // de weekreview is al ingevuld, of de app is te kort in gebruik
  if (kind === 'review_open') return { ...base, title: 'Weekreview staat vanaf nu open', body: 'Kijk terug op je week. Hij sluit maandag om 23:59.', url: `./#/stats?review=week&date=${local.date}` };
  // maandag: de review die staat te sluiten is die van de week die gisteren eindigde
  return { ...base, title: 'Weekreview staat nog open', body: 'Hij sluit vanavond om 23:59.', url: `./#/stats?review=week&date=${dayBefore(local.date)}` };
}

/** 'YYYY-MM-DD' van de dag ervoor. */
const dayBefore = (date) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * De tekst van de melding. null = er is niets te doen vandaag, dus ook geen melding.
 * Is er voor vandaag geen samenvatting (de app is al een tijd niet geopend), dan een algemene tekst.
 * Staat er een review klaar (week op maandag, maand op de laatste dag van de maand), dan staat die vooraan en opent een tik op de melding
 * Voortgang bij die review (met een korte markering). Staan beide klaar, dan gaat de tik naar de weekreview.
 */
export function composeMessage(subscription, now) {
  const { date, hour } = localMoment(now, subscription.timezone);
  const summary = subscription.summary ?? {};
  const name = typeof summary.name === 'string' ? summary.name.trim().slice(0, 30) : '';
  const greeting = hour < 12 ? 'Goedemorgen' : hour < 18 ? 'Goedemiddag' : 'Goedenavond';
  const title = name ? `${greeting}, ${name}` : greeting;
  const url = './#/today';
  const entry = summary.days?.[date];

  if (!Array.isArray(entry)) return { title, body: 'Bekijk wat er vandaag op je lijst staat.', url };
  const due = Math.max(0, Number(entry[0]) || 0);
  const pool = Math.max(0, Number(entry[1]) || 0);
  // sinds de aandacht-melding: [gepland, stapel, aandacht, review, maandreview, open, onafgesloten, weekreview, coach]; een oudere app stuurt er minder, dan is de rest 0
  const attention = Math.max(0, Number(entry[2]) || 0);
  // staan de reviewmeldingen aan (zondag 18:00 en maandag 23:30), dan hoort de weekreview niet ook nog in de ochtendmelding
  const weekReview = Number(entry[3]) === 1 && subscription.notify_review !== true;
  const monthReview = Number(entry[4]) === 1;
  const coach = Math.max(0, Number(entry[8]) || 0);
  if (due === 0 && pool === 0 && attention === 0 && coach === 0 && !weekReview && !monthReview) return null;

  const parts = [];
  if (weekReview && monthReview) parts.push('Je weekterugblik en maandreview staan klaar.');
  else if (weekReview) parts.push('Je weekterugblik staat klaar.');
  else if (monthReview) parts.push('Je maandreview staat klaar.');
  if (due > 0 && pool > 0) parts.push(`Vandaag: ${plural(due, 'gewoonte', 'gewoontes')}, en ${pool} in je stapel om uit te kiezen.`);
  else if (due > 0) parts.push(`Vandaag staat ${plural(due, 'gewoonte', 'gewoontes')} op je lijst.`);
  else if (pool > 0) parts.push(`Er ${pool === 1 ? 'ligt' : 'liggen'} ${plural(pool, 'taak', 'taken')} in je stapel. Pak er vandaag één mee.`);
  // neutraal en zonder namen: de server kent de habits niet
  if (attention > 0) parts.push(`${plural(attention, 'taak', 'taken')} ${attention === 1 ? 'vraagt' : 'vragen'} aandacht.`);
  if (coach > 0) parts.push(coach === 1 ? 'Je coach wil even kort checken om weer strak op koers te komen.' : `Je coach wil bij ${coach} taken even kort checken om op koers te blijven.`);
  const review = weekReview ? 'week' : monthReview ? 'month' : null;
  // de weekreview die klaarstaat is die van de week die gisteren (zondag) eindigde: de link wijst naar die week, niet naar de nieuwe
  const reviewDate = weekReview ? dayBefore(date) : date;
  return { title, body: parts.join(' '), url: review ? `./#/stats?review=${review}&date=${reviewDate}` : url };
}

// ============================================================================================
// Database (PostgREST via fetch; de service key staat alleen hier, op de server)
// ============================================================================================
function createDb({ url, key, fetchImpl }) {
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const call = async (path, init = {}) => {
    const response = await fetchImpl(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers } });
    if (!response.ok) throw new Error(`database ${response.status}: ${(await response.text()).slice(0, 200)}`);
    return response.status === 204 ? null : response.json();
  };
  const columns = 'id,user_id,platform,endpoint,p256dh,auth,fcm_token,remind_time,timezone,summary,last_notified_date,notify_evening,notify_review,last_evening_date,last_review_open,last_review_closing';
  // Met de lijst van habit-meldingen (migratie 0013). Staat de kolom er nog niet, dan werkt alles zoals voorheen: de ochtend- en extra meldingen mogen er nooit van afhangen.
  const select = async (filter) => {
    try {
      return await call(`push_subscriptions?select=${columns},habit_reminders${filter}`);
    } catch (error) {
      if (!/habit_reminders/.test(String(error?.message))) throw error;
      return call(`push_subscriptions?select=${columns}${filter}`);
    }
  };
  return {
    all: () => select('&limit=1000'),
    forUser: (userId) => select(`&user_id=eq.${encodeURIComponent(userId)}`),
    /** Claimt een melding van een habit voor één dag: de eerste die hem invoegt mag hem versturen, een tweede gelijktijdige run krijgt een conflict. */
    claimHabit: async (id, claim) => {
      const rows = await call('habit_reminder_claims', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
        body: JSON.stringify({ subscription_id: id, claim }),
      });
      return Array.isArray(rows) && rows.length > 0;
    },
    releaseHabit: (id, claim) => call(`habit_reminder_claims?subscription_id=eq.${encodeURIComponent(id)}&claim=eq.${encodeURIComponent(claim)}`, { method: 'DELETE' }),
    /** Claims beginnen met hun datum: alles van vóór `date` is oud. */
    cleanupHabitClaims: (date) => call(`habit_reminder_claims?claim=lt.${encodeURIComponent(date)}`, { method: 'DELETE' }),
    /** Claimt "vandaag gemeld" alleen als dat nog niet zo stond: twee gelijktijdige runs sturen dus niet dubbel. */
    claim: async (id, date) => {
      const rows = await call(`push_subscriptions?id=eq.${encodeURIComponent(id)}&or=(last_notified_date.is.null,last_notified_date.neq.${date})`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ last_notified_date: date }),
      });
      return rows.length > 0;
    },
    release: (id, previous) => call(`push_subscriptions?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ last_notified_date: previous }) }),
    /** Zoals `claim`, voor een extra melding: `column` is de last_*-kolom van dat soort, `key` de datum. */
    claimExtra: async (id, column, key) => {
      const rows = await call(`push_subscriptions?id=eq.${encodeURIComponent(id)}&or=(${column}.is.null,${column}.neq.${key})`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ [column]: key }),
      });
      return rows.length > 0;
    },
    releaseExtra: (id, column, previous) => call(`push_subscriptions?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ [column]: previous }) }),
    remove: (id) => call(`push_subscriptions?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' }),
  };
}

// ============================================================================================
// De aanroep
// ============================================================================================
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/** Gelijke strings vergelijken zonder dat de duur verraadt hoeveel tekens klopten. */
function safeEqual(a, b) {
  const x = encoder.encode(String(a));
  const y = encoder.encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function userFromToken({ url, key, token, fetchImpl }) {
  const response = await fetchImpl(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
  if (!response.ok) return null;
  const user = await response.json();
  return typeof user?.id === 'string' ? user.id : null;
}

/**
 * Eén melding naar één apparaat (Web Push of FCM). Geeft { counter, decision, retry, gone }: counter = welke teller in het resultaat omhoog gaat,
 * decision = de reden (voor het antwoord), retry = het "gemeld" moet worden teruggedraaid zodat de volgende ronde het opnieuw probeert, gone = de rij kan weg.
 */
async function transmit({ subscription, message, vapid, fcmAccount, fetchImpl, now }) {
  try {
    // `sent`: wanneer de server hem verstuurde. De app onthoudt wanneer hij aankwam, zodat je kunt zien of een melding vertraging had.
    const payload = { ...message, sent: now.getTime() };
    let outcome;
    if (subscription.fcm_token) { // een app-toestel
      if (!fcmAccount) return { counter: 'failed', decision: 'fcm_niet_ingesteld', retry: true, gone: false }; // het secret ontbreekt: dit toestel slaan we over, de webabonnementen gaan gewoon door
      outcome = await sendFcm({ device: subscription, message: payload, account: fcmAccount, fetchImpl, now: now.getTime() });
    } else {
      outcome = await sendPush({ subscription, message: payload, vapid, fetchImpl, now: now.getTime() });
    }
    if (outcome.ok) return { counter: 'sent', decision: 'verstuurd', retry: false, gone: false };
    if (outcome.gone) return { counter: 'removed', decision: `abonnement_verlopen_${outcome.status}`, retry: false, gone: true };
    return { counter: 'failed', decision: `push_dienst_weigerde_${outcome.status}`, retry: true, gone: false };
  } catch (error) {
    console.error('versturen mislukt', shortId(subscription.id), error?.message);
    return { counter: 'failed', decision: 'fout_bij_versturen', retry: true, gone: false };
  }
}

/** Stuurt naar de gegeven abonnementen en ruimt verlopen op. `claim`: alleen versturen als "vandaag" nog vrij is (cron). */
async function deliver({ subscriptions, db, vapid, fcmAccount = null, fetchImpl, now, claim, forceText }) {
  // decisions: per apparaat wat er gebeurde en waarom. Staat in het antwoord (zie net._http_response) zodat je kunt zien waarom er geen melding kwam.
  const result = { sent: 0, skipped: 0, removed: 0, failed: 0, decisions: [] };
  const decide = (subscription, outcome) => result.decisions.push({ id: shortId(subscription.id), outcome });
  for (const subscription of subscriptions) {
    const { date } = localMoment(now, subscription.timezone);
    const message = forceText ?? composeMessage(subscription, now);
    if (claim) {
      const mine = await db.claim(subscription.id, date);
      if (!mine) {
        result.skipped++;
        decide(subscription, 'al_gemeld_vandaag');
        continue;
      }
      if (!message) { // niets te doen vandaag: wel als "gemeld" laten staan, zodat we het niet elke 5 minuten opnieuw bekijken
        result.skipped++;
        decide(subscription, 'niets_gepland_vandaag');
        continue;
      }
    } else if (!message) {
      result.skipped++;
      decide(subscription, 'niets_gepland_vandaag');
      continue;
    }
    const sent = await transmit({ subscription, message, vapid, fcmAccount, fetchImpl, now });
    result[sent.counter]++;
    decide(subscription, sent.decision);
    if (claim && sent.retry) await db.release(subscription.id, subscription.last_notified_date ?? null).catch(() => {}); // volgende ronde opnieuw proberen
    if (sent.gone) await db.remove(subscription.id);
  }
  return result;
}

/**
 * De extra meldingen (avond, weekreview) die nu aan de beurt zijn: per apparaat per soort eerst claimen (dan stuurt een tweede run niets dubbel),
 * dan de tekst maken uit de samenvatting. Is er niets te melden (alles gedaan, review al ingevuld), dan blijft het als "gemeld" staan.
 */
async function deliverExtras({ subscriptions, db, vapid, fcmAccount = null, fetchImpl, now }) {
  const result = { sent: 0, skipped: 0, removed: 0, failed: 0, decisions: [] };
  for (const subscription of subscriptions) {
    for (const { kind, key } of dueExtras(subscription, now)) {
      const { column } = EXTRA_KINDS[kind];
      const decide = (outcome) => result.decisions.push({ id: shortId(subscription.id), kind, outcome });
      const previous = subscription[column] ?? null;
      if (!(await db.claimExtra(subscription.id, column, key))) {
        result.skipped++;
        decide('al_gemeld');
        continue;
      }
      const message = composeExtra(kind, subscription, now);
      if (!message) {
        result.skipped++;
        decide('niets_te_melden');
        continue;
      }
      const sent = await transmit({ subscription, message, vapid, fcmAccount, fetchImpl, now });
      result[sent.counter]++;
      decide(sent.decision);
      if (sent.retry) await db.releaseExtra(subscription.id, column, previous).catch(() => {}); // volgende ronde opnieuw proberen
      if (sent.gone) {
        await db.remove(subscription.id);
        break; // de rij is weg: de andere soorten voor dit toestel hoeven niet meer
      }
    }
  }
  return result;
}

/**
 * De meldingen van habits die nu aan de beurt zijn: per apparaat per melding eerst claimen (dan stuurt een tweede run niets dubbel), dan versturen.
 * Mislukt het versturen, dan gaat de claim terug zodat de volgende ronde het opnieuw probeert (binnen het halve uur dat een melding geldig blijft).
 */
async function deliverHabitReminders({ subscriptions, db, vapid, fcmAccount = null, fetchImpl, now }) {
  const result = { sent: 0, skipped: 0, removed: 0, failed: 0, decisions: [] };
  for (const subscription of subscriptions) {
    for (const { claim, entry } of dueHabitReminders(subscription, now)) {
      const decide = (outcome) => result.decisions.push({ id: shortId(subscription.id), kind: 'habit', outcome });
      if (!(await db.claimHabit(subscription.id, claim))) {
        result.skipped++;
        decide('al_gemeld');
        continue;
      }
      const sent = await transmit({ subscription, message: composeHabitMessage(entry), vapid, fcmAccount, fetchImpl, now });
      result[sent.counter]++;
      decide(sent.decision);
      if (sent.retry) await db.releaseHabit(subscription.id, claim).catch(() => {}); // volgende ronde opnieuw proberen
      if (sent.gone) {
        await db.remove(subscription.id);
        break; // de rij is weg: de andere meldingen voor dit toestel hoeven niet meer
      }
    }
  }
  return result;
}

const shortId = (id) => String(id).slice(0, 8);

const entryOfHabit = (subscription, local) => (local ? subscription.habit_reminders?.days?.[local.date] : undefined);

/** Per apparaat de gegevens waarop "aan de beurt" gebaseerd is, zonder gevoelige velden. Voor het zoeken naar een reden. */
export function inspect(subscription, now) {
  let local = null;
  try {
    local = localMoment(now, subscription.timezone);
  } catch {
    /* onbekende tijdzone: dat is de reden */
  }
  const entry = local ? subscription.summary?.days?.[local.date] : undefined;
  return {
    id: shortId(subscription.id),
    platform: subscription.platform ?? 'web',
    remind_time: subscription.remind_time,
    timezone: subscription.timezone,
    local_time: local ? `${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}` : null,
    local_date: local?.date ?? null,
    last_notified_date: subscription.last_notified_date ?? null,
    due: isDue(subscription, now),
    planned_today: Array.isArray(entry) ? entry : null,
    notify_evening: subscription.notify_evening === true,
    notify_review: subscription.notify_review === true,
    extras_due: dueExtras(subscription, now).map((extra) => extra.kind),
    habit_reminders_today: Array.isArray(entryOfHabit(subscription, local)) ? entryOfHabit(subscription, local).length : 0,
    habit_reminders_due: dueHabitReminders(subscription, now).length,
    last_extras: { evening: subscription.last_evening_date ?? null, review_open: subscription.last_review_open ?? null, review_closing: subscription.last_review_closing ?? null },
  };
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Laat werk doorlopen nadat het antwoord al is verstuurd (Supabase: EdgeRuntime.waitUntil). */
const defaultBackground = (promise) => {
  if (typeof EdgeRuntime !== 'undefined' && typeof EdgeRuntime.waitUntil === 'function') EdgeRuntime.waitUntil(promise);
};
/** Een testmelding mag hoogstens zo veel seconden vertraagd worden. */
export const MAX_TEST_DELAY_SECONDS = 30;

export async function handleRequest(request, { env, fetchImpl = fetch, now = new Date(), sleep = defaultSleep, background = defaultBackground }) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json(405, { error: 'alleen POST' });

  const need = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'CRON_SECRET'];
  const missing = need.filter((name) => !env(name));
  if (missing.length > 0) return json(500, { error: 'niet ingesteld', missing });

  const url = env('SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const vapid = { subject: env('VAPID_SUBJECT'), publicKey: env('VAPID_PUBLIC_KEY'), privateKey: env('VAPID_PRIVATE_KEY') };
  const db = createDb({ url, key, fetchImpl });
  // Het service-account is alleen nodig voor app-toestellen. Ontbreekt of is het kapot, dan blijft Web Push werken en meldt `deliver` per app-toestel "fcm_niet_ingesteld".
  const fcmAccount = env('FCM_SERVICE_ACCOUNT') ? parseServiceAccount(env('FCM_SERVICE_ACCOUNT')) : null;

  // wie belt er?
  const cronHeader = request.headers.get('x-cron-secret');
  if (cronHeader !== null) {
    if (!safeEqual(cronHeader, env('CRON_SECRET'))) return json(401, { error: 'geen toegang' });
    const all = await db.all();
    const due = all.filter((subscription) => isDue(subscription, now));
    const morning = await deliver({ subscriptions: due, db, vapid, fcmAccount, fetchImpl, now, claim: true });
    // de rijen die in de ochtendronde zijn verwijderd (verlopen abonnement) hoeven niet nog eens
    const gone = new Set(morning.decisions.filter((decision) => decision.outcome.startsWith('abonnement_verlopen')).map((decision) => decision.id));
    const extras = await deliverExtras({ subscriptions: all.filter((subscription) => !gone.has(shortId(subscription.id))), db, vapid, fcmAccount, fetchImpl, now });
    for (const decision of extras.decisions) if (decision.outcome.startsWith('abonnement_verlopen')) gone.add(decision.id);
    const habit = await deliverHabitReminders({ subscriptions: all.filter((subscription) => !gone.has(shortId(subscription.id))), db, vapid, fcmAccount, fetchImpl, now });
    // oude claims opruimen: alleen als er meldingen van habits in de lijst staan, en een misser is geen ramp
    if (all.some((subscription) => Object.keys(subscription.habit_reminders?.days ?? {}).length > 0)) {
      await db.cleanupHabitClaims(new Date(now.getTime() - 8 * 86_400_000).toISOString().slice(0, 10)).catch(() => {});
    }
    const outcome = {
      sent: morning.sent + extras.sent + habit.sent, skipped: morning.skipped + extras.skipped + habit.skipped, removed: morning.removed + extras.removed + habit.removed, failed: morning.failed + extras.failed + habit.failed,
      decisions: [...morning.decisions, ...extras.decisions, ...habit.decisions],
    };
    const body = { mode: 'cron', at: now.toISOString(), checked: all.length, due: due.length, ...outcome, inspect: all.map((subscription) => inspect(subscription, now)) };
    if (due.length > 0 || extras.decisions.length > 0 || habit.decisions.length > 0) console.log('cron', JSON.stringify({ due: due.length, sent: outcome.sent, skipped: outcome.skipped, removed: outcome.removed, failed: outcome.failed, decisions: outcome.decisions }));
    return json(200, body);
  }

  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  const userId = token ? await userFromToken({ url, key, token, fetchImpl }) : null;
  if (!userId) return json(401, { error: 'geen toegang' });

  let body = {};
  try {
    body = await request.json();
  } catch {
    /* geen body: dan is het een lege aanvraag */
  }
  if (body?.test !== true) return json(400, { error: 'onbekende aanvraag' });

  let subscriptions = await db.forUser(userId);
  // één toestel: een browser wijst zichzelf aan met zijn webadres, een app-toestel met zijn FCM-token
  if (typeof body.endpoint === 'string') subscriptions = subscriptions.filter((subscription) => subscription.endpoint === body.endpoint);
  else if (typeof body.token === 'string') subscriptions = subscriptions.filter((subscription) => subscription.fcm_token === body.token);
  if (subscriptions.length === 0) return json(404, { error: 'geen apparaat gevonden' });
  // Met een vertraging kun je de app sluiten en het scherm vergrendelen voordat de melding komt: zo test je of hij ook aankomt als het toestel niet actief is.
  const delay = Math.min(MAX_TEST_DELAY_SECONDS, Math.max(0, Math.floor(Number(body.delaySeconds) || 0)));
  const run = async () => {
    if (delay > 0) await sleep(delay * 1000);
    const at = new Date(now.getTime() + delay * 1000);
    const kind = typeof body.kind === 'string' && EXTRA_KINDS[body.kind] ? body.kind : null;
    // een voorbeeld van een melding van een habit: de titel en tekst komen van de app (jouw tekst uit het formulier), met dezelfde begrenzing als bij een echte melding
    const habitExample = body.kind === 'habit';
    // met `kind`: de echte tekst van die extra melding (ook als er nu niets te melden zou zijn), zodat je hem kunt zien zonder tot 23:00 te wachten
    const test = (subscription) => (habitExample
      ? composeHabitMessage({ k: 'voorbeeld', n: cleanText(body.title, 60) || 'Voorbeeld', x: body.text })
      : kind
      ? composeExtra(kind, subscription, at, { force: true })
      : { title: 'Testmelding', body: composeMessage(subscription, at)?.body ?? 'Het werkt. Vandaag is er niets in te plannen.', url: './#/today' });
    const results = { sent: 0, skipped: 0, removed: 0, failed: 0 };
    for (const subscription of subscriptions) {
      const one = await deliver({ subscriptions: [subscription], db, vapid, fcmAccount, fetchImpl, now: at, claim: false, forceText: test(subscription) });
      for (const field of Object.keys(results)) results[field] += one[field];
    }
    return results;
  };
  if (delay > 0) {
    background(run().catch((error) => console.error('vertraagde testmelding mislukt', error?.message)));
    return json(202, { mode: 'test', scheduled: true, delaySeconds: delay, devices: subscriptions.length });
  }
  return json(200, { mode: 'test', ...(await run()) });
}

// Supabase start de functie met Deno.serve; in de tests (Node) bestaat Deno niet en gebeurt er niets.
if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((request) => handleRequest(request, { env: (name) => Deno.env.get(name) }).catch((error) => {
    console.error('onverwachte fout', error);
    return json(500, { error: 'onverwachte fout' });
  }));
}
