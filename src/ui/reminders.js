// De ochtendherinnering: toestemming vragen, dit apparaat aanmelden, het tijdstip en de samenvatting naar de server sturen.
// De server (Edge Function send-reminders) doet het versturen.
//
// Twee soorten apparaat, met dezelfde server-kant en dezelfde kaart in Instellingen:
//   • de browser (of de geïnstalleerde PWA): Web Push, het apparaat is zijn webadres (endpoint);
//   • de Android-app (Capacitor, zie docs/ANDROID-APP.md): een FCM-melding via Google, het apparaat is zijn FCM-token.
//
// Status voor de UI: 'unconfigured' (web: nog geen VAPID-sleutel in config), 'unsupported', 'signed-out', 'denied', 'off', 'on'.
import { config } from '../config.js';
import * as auth from '../data/auth.js';
import { deleteAppDevice, deleteSubscription, hasBrowserReminder, saveAppDevice, saveSubscription, sendTestReminder } from '../data/push-remote.js';
import { base64UrlToBytes, buildHabitReminders, buildReminderSummary, DEFAULT_REMINDER_TIME, notificationHash, rearmDate, validateReminderTime } from '../app/reminder.js';
import { nl } from '../content/nl.js';
import { showToast } from './components/toast.js';
import { isNativeApp, nativePlugin } from '../native.js';
import { account, onAccountChanged, onBeforeLeave } from './account.js';
import { onChanged, state } from './state.js';

const TIME_KEY = 'hb-reminder-time';
const NOTIFY_KEYS = { evening: 'hb-notify-evening', review: 'hb-notify-review' }; // de extra meldingen (avond, weekreview), per toestel; standaard uit
const HABIT_USED_KEY = 'hb-habit-reminders-used'; // er zijn ooit meldingen van habits naar de server gegaan: dan sturen we de lijst ook als hij leeg is, zodat oude verdwijnen
const TOKEN_KEY = 'hb-fcm-token'; // het FCM-token van dit toestel, zolang de herinnering aanstaat (alleen in de app)
/** Het meldingskanaal; de server noemt hetzelfde kanaal in elk bericht (FCM_CHANNEL_ID in de Edge Function). */
const CHANNEL_ID = 'morning-reminder';

// tot de eerste controle verborgen: anders flitst de kaart even op voor wie hem niet kan gebruiken
// alsoInBrowser: alleen in de app, of er voor dit account ook een herinnering in een browser staat (dan komen er twee meldingen)
// evening / review: staan de avondmelding en de weekreview-meldingen aan op dit toestel?
export const reminders = { status: 'unconfigured', time: DEFAULT_REMINDER_TIME, alsoInBrowser: false, evening: false, review: false };

const events = new EventTarget();
export function onRemindersChanged(listener) {
  events.addEventListener('reminders', listener);
  return () => events.removeEventListener('reminders', listener);
}
const emit = () => events.dispatchEvent(new Event('reminders'));

/** De push-plugin van de Android-app, of null in de browser. */
const appPush = () => (isNativeApp() ? nativePlugin('PushNotifications') : null);

const supported = () => appPush() !== null || ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window);

function readStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

function storeToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* opslag geblokkeerd: de herinnering werkt, maar de app weet na een herstart niet dat hij aanstaat */
  }
}

function readStoredTime() {
  try {
    const stored = localStorage.getItem(TIME_KEY);
    return validateReminderTime(stored, 0) === null ? stored : DEFAULT_REMINDER_TIME;
  } catch {
    return DEFAULT_REMINDER_TIME;
  }
}

function readNotify(kind) {
  try {
    return localStorage.getItem(NOTIFY_KEYS[kind]) === '1';
  } catch {
    return false;
  }
}

function storeNotify(kind, on) {
  try {
    localStorage.setItem(NOTIFY_KEYS[kind], on ? '1' : '0');
  } catch {
    /* opslag geblokkeerd: de keuze staat dan alleen op de server */
  }
}

function storeTime(time) {
  try {
    localStorage.setItem(TIME_KEY, time);
  } catch {
    /* opslag geblokkeerd: het tijdstip staat dan alleen op de server */
  }
}

/** De registratie van de service worker, of null als die er niet (op tijd) is. */
async function registration() {
  const existing = await navigator.serviceWorker.getRegistration();
  if (!existing) return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise((resolve) => setTimeout(() => resolve(null), 8000))]);
}

const currentSubscription = async () => {
  const reg = await registration();
  return reg ? reg.pushManager.getSubscription() : null;
};

/** Dit apparaat bij de server: { kind: 'app', id: token } in de Android-app, { kind: 'web', id: endpoint, subscription } in de browser, of null. */
async function currentDevice() {
  if (appPush()) {
    const token = readStoredToken();
    return token ? { kind: 'app', id: token } : null;
  }
  const subscription = await currentSubscription();
  return subscription ? { kind: 'web', id: subscription.endpoint, subscription } : null;
}

/** Alleen in de app: staat er voor dit account ook een herinnering in een browser? Werkt `reminders.alsoInBrowser` bij en laat de kaart tekenen als dat verandert. */
function checkBrowserReminder() {
  if (!navigator.onLine) return;
  auth.getClient()
    .then((client) => hasBrowserReminder({ client }))
    .then((found) => {
      if (found === reminders.alsoInBrowser) return;
      reminders.alsoInBrowser = found;
      emit();
    })
    .catch(() => {});
}

/** Bepaalt de status opnieuw en laat de UI tekenen. */
export async function refreshReminders() {
  reminders.time = readStoredTime();
  reminders.evening = readNotify('evening');
  reminders.review = readNotify('review');
  const plugin = appPush();
  if (!plugin && !config.vapidPublicKey) reminders.status = 'unconfigured'; // de app heeft geen VAPID-sleutel nodig
  else if (!supported()) reminders.status = 'unsupported';
  else if (account.status === 'restoring') reminders.status = 'unconfigured'; // verborgen tot we weten of je bent ingelogd (anders flitst "log in")
  else if (account.status !== 'signed-in') reminders.status = 'signed-out';
  else if (plugin) {
    const permission = (await plugin.checkPermissions().catch(() => null))?.receive; // Android 13+: de gebruiker kan meldingen in de instellingen blokkeren
    reminders.status = permission === 'denied' ? 'denied' : readStoredToken() ? 'on' : 'off';
    checkBrowserReminder(); // op de achtergrond: de kaart hoeft hier niet op te wachten
  } else if (Notification.permission === 'denied') reminders.status = 'denied';
  else reminders.status = (await currentSubscription().catch(() => null)) ? 'on' : 'off';
  emit();
  return reminders.status;
}

/** `rearm`: het tijdstip is net ingesteld of gewijzigd, dus "vandaag al gemeld" opnieuw bepalen (zie rearmDate). `device`: zie currentDevice. */
async function upload(device, time, { rearm = false } = {}) {
  const client = await auth.getClient();
  const snapshot = await state.repo.snapshot();
  const summary = buildReminderSummary({ snapshot, today: state.today, settings: state.settings });
  const notify = { evening: reminders.evening, review: reminders.review };
  const habitReminders = habitRemindersFor(snapshot);
  const common = {
    client, userId: account.user.id, remindTime: time, timezone: state.settings.timezone, summary, notify, habitReminders,
    lastNotifiedDate: rearm ? rearmDate({ time, now: new Date(), timeZone: state.settings.timezone }) : undefined,
  };
  if (device.kind === 'app') await saveAppDevice({ ...common, token: device.id });
  else await saveSubscription({ ...common, subscription: device.subscription.toJSON() });
  lastUploaded = JSON.stringify([device.id, time, state.settings.timezone, summary, notify, habitReminders ?? null]);
}

/**
 * De meldingen van je habits voor de server, of `undefined` als de kolom ongemoeid moet blijven: er zijn er geen en er zijn er nooit geweest.
 * Zo blijft een server zonder migratie 0013 werken voor wie deze functie niet gebruikt.
 */
function habitRemindersFor(snapshot) {
  const built = buildHabitReminders({ snapshot, today: state.today, now: new Date(), timeZone: state.settings.timezone });
  const any = Object.keys(built.days).length > 0;
  let used = false;
  try {
    if (any) localStorage.setItem(HABIT_USED_KEY, '1');
    used = localStorage.getItem(HABIT_USED_KEY) === '1';
  } catch {
    used = any;
  }
  return any || used ? built : undefined;
}

let lastUploaded = '';
let uploadTimer = null;

/** Houdt de server bij: tijdstip, tijdzone en de samenvatting van de komende dagen. Doet niets als er niets veranderd is. */
export async function syncReminder({ force = false, rearm = false } = {}) {
  if (reminders.status !== 'on' || !navigator.onLine) return;
  try {
    const device = await currentDevice();
    if (!device) return;
    const snapshot = await state.repo.snapshot();
    const summary = buildReminderSummary({ snapshot, today: state.today, settings: state.settings });
    const habitReminders = habitRemindersFor(snapshot);
    const signature = JSON.stringify([device.id, reminders.time, state.settings.timezone, summary, { evening: reminders.evening, review: reminders.review }, habitReminders ?? null]);
    if (!force && signature === lastUploaded) return;
    await upload(device, reminders.time, { rearm });
  } catch (error) {
    console.warn('herinnering bijwerken mislukt', error);
  }
}

const scheduleUpload = () => {
  clearTimeout(uploadTimer);
  uploadTimer = setTimeout(syncReminder, 4000);
};

/** Aanzetten. Aanroepen direct vanuit een tik van de gebruiker: de browser vraagt dan om toestemming. */
export async function enableReminder(time) {
  const problem = validateReminderTime(time, state.settings.dayStartHour);
  if (problem) return { ok: false, reason: problem };
  if (!navigator.onLine) return { ok: false, reason: 'offline' };

  const plugin = appPush();
  if (plugin) return enableInApp(plugin, time);

  const permission = await Notification.requestPermission(); // eerste await: de tik telt dan nog als gebaar
  if (permission !== 'granted') {
    await refreshReminders();
    return { ok: false, reason: 'denied' };
  }

  let subscription = null;
  try {
    const reg = await registration();
    if (!reg) return { ok: false, reason: 'failed' };
    const key = base64UrlToBytes(config.vapidPublicKey);
    subscription = await reg.pushManager.getSubscription();
    if (subscription && !sameKey(subscription, key)) { // abonnement bij een andere server-sleutel: opnieuw beginnen
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    storeTime(time);
    reminders.time = time;
    await upload({ kind: 'web', id: subscription.endpoint, subscription }, time, { rearm: true });
  } catch (error) {
    console.warn('herinnering aanzetten mislukt', error);
    await subscription?.unsubscribe().catch(() => {}); // geen half abonnement achterlaten
    await refreshReminders();
    return { ok: false, reason: navigator.onLine ? 'failed' : 'offline' };
  }
  await refreshReminders();
  return { ok: true };
}

/**
 * Hoe lang elke stap van het aanzetten in de app hoogstens duurt (ms). Een native aanroep die nooit antwoordt, mag de knop niet eeuwig
 * grijs laten: na de limiet volgt een fout met de naam van de stap. Een object zodat de tests het kunnen verkorten.
 */
export const appTimeouts = { channel: 8000, token: 15000, upload: 20000 };

function withTimeout(promise, ms, step) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${step}: geen antwoord na ${Math.round(ms / 1000)} s`)), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** Het FCM-token van dit toestel: de plugin meldt het in het event 'registration'. */
function registerForPush(plugin) {
  return new Promise((resolve, reject) => {
    const handles = [];
    const finish = (settle, value) => {
      clearTimeout(timer);
      settle(value); // eerst afronden: opruimen mag nooit voorkomen dat de belofte wordt vervuld
      // Wat addListener teruggeeft verschilt: een Promise met een handle, of (via Capacitor.Plugins in de app) iets anders. Niets daarvan mag hier een fout geven.
      for (const handle of handles) {
        try {
          Promise.resolve(handle).then((listener) => listener?.remove?.()).catch(() => {});
        } catch {
          /* er is geen luisteraar om op te ruimen */
        }
      }
    };
    const timer = setTimeout(() => finish(reject, new Error(`token: geen FCM-token ontvangen na ${Math.round(appTimeouts.token / 1000)} s`)), appTimeouts.token);
    handles.push(plugin.addListener('registration', ({ value }) => finish(resolve, value)));
    handles.push(plugin.addListener('registrationError', (error) => finish(reject, new Error(`token: ${error?.error ?? 'registreren mislukt'}`))));
    plugin.register().catch((error) => finish(reject, new Error(`token: ${error?.message ?? error}`)));
  });
}

/**
 * Aanzetten in de app: meldingstoestemming (Android 13+), het kanaal, een FCM-token, en het toestel bij de server aanmelden.
 * Bij een fout bevat het resultaat `detail` met de stap en de reden (de kaart toont dat met ontwikkelaarsopties aan).
 */
async function enableInApp(plugin, time) {
  const permission = (await plugin.requestPermissions().catch(() => null))?.receive; // eerste await: de tik telt dan nog als gebaar
  if (permission !== 'granted') {
    await refreshReminders();
    return { ok: false, reason: 'denied' };
  }
  let token = null;
  try {
    // zonder bestaand kanaal toont Android de melding in een stil standaardkanaal; de server noemt dit kanaal in elk bericht
    await withTimeout(
      plugin.createChannel({ id: CHANNEL_ID, name: nl.reminder.channelName, description: nl.reminder.channelDescription, importance: 4, visibility: 0, vibration: true }),
      appTimeouts.channel, 'kanaal');
    token = await registerForPush(plugin);
    storeToken(token);
    storeTime(time);
    reminders.time = time;
    await withTimeout(upload({ kind: 'app', id: token }, time, { rearm: true }), appTimeouts.upload, 'opslaan');
  } catch (error) {
    console.warn('herinnering aanzetten mislukt', error);
    if (token) { // geen half aangemeld toestel achterlaten
      storeToken(null);
      await plugin.unregister().catch(() => {});
    }
    await refreshReminders();
    return { ok: false, reason: navigator.onLine ? 'failed' : 'offline', detail: String(error?.message ?? error) };
  }
  await refreshReminders();
  return { ok: true };
}

function sameKey(subscription, key) {
  const current = subscription.options?.applicationServerKey;
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === key.length && bytes.every((value, index) => value === key[index]);
}

/** Uitzetten op dit apparaat: server-rij weg en het abonnement bij de browser opzeggen. */
export async function disableReminder() {
  const plugin = appPush();
  if (plugin) {
    const token = readStoredToken();
    if (token) {
      try {
        await deleteAppDevice({ client: await auth.getClient(), token });
      } catch (error) {
        console.warn('server-rij verwijderen mislukt (ruimt zichzelf op bij de volgende melding)', error);
      }
      await plugin.unregister().catch(() => {}); // het token vervalt: een rij die blijft staan geeft bij de volgende melding UNREGISTERED en ruimt zichzelf op
      storeToken(null);
    }
    lastUploaded = '';
    await refreshReminders();
    return;
  }
  const subscription = await currentSubscription().catch(() => null);
  if (subscription) {
    try {
      await deleteSubscription({ client: await auth.getClient(), endpoint: subscription.endpoint });
    } catch (error) {
      console.warn('server-rij verwijderen mislukt (ruimt zichzelf op bij de volgende melding)', error);
    }
    await subscription.unsubscribe().catch(() => {});
  }
  lastUploaded = '';
  await refreshReminders();
}

/** Een ander tijdstip. Geeft null bij succes, anders de foutcode. */
export async function setReminderTime(time) {
  const problem = validateReminderTime(time, state.settings.dayStartHour);
  if (problem) return problem;
  storeTime(time);
  reminders.time = time;
  emit();
  await syncReminder({ force: true, rearm: true });
  return null;
}

/** De avondmelding (`kind` 'evening') of de weekreview-meldingen ('review') aan of uit op dit toestel. */
export async function setNotify(kind, on) {
  if (!(kind in NOTIFY_KEYS)) return;
  storeNotify(kind, on);
  reminders[kind] = on;
  emit();
  await syncReminder({ force: true });
}

/** De laatste melding die op dit toestel aankwam: { sent, received } (ms), of null. Geschreven door de service worker. */
export async function readPushLog() {
  try {
    const cache = await caches.open('hb-meta');
    const hit = await cache.match('./push-log.json');
    return hit ? await hit.json() : null;
  } catch {
    return null;
  }
}

/** Laat de server een melding sturen (met `delaySeconds` pas na een paar seconden). Geeft { ok } of { ok: false, reason }. */
export async function testReminder({ delaySeconds = 0, kind, title, text } = {}) {
  const device = await currentDevice().catch(() => null);
  if (!device) return { ok: false, reason: 'no_device' };
  try {
    await upload(device, reminders.time); // eerst bijwerken: de testtekst komt uit de actuele samenvatting
    const target = device.kind === 'app' ? { token: device.id } : { endpoint: device.id };
    return await sendTestReminder({ client: await auth.getClient(), ...target, delaySeconds, kind, title, text });
  } catch (error) {
    console.warn('testmelding mislukt', error);
    return { ok: false, reason: 'unknown' };
  }
}

/**
 * Een melding die binnenkomt terwijl de app open staat. Android toont die dan niet in het meldingenpaneel (Capacitor geeft hem alleen aan de app),
 * dus de app laat hem zelf zien: als balk, met "Openen" naar de bijbehorende pagina. Geeft de argumenten voor showToast, of null als er niets te tonen valt.
 */
export function foregroundToast(notification, setHash) {
  const text = [notification?.title, notification?.body].filter((part) => typeof part === 'string' && part !== '').join(': ');
  if (!text) return null;
  const hash = notificationHash(notification?.data?.url, location.href);
  return { message: text, actionLabel: hash ? nl.reminder.foregroundOpen : null, onAction: hash ? () => setHash(hash) : null, ms: 10000 };
}

/**
 * De Android-app luistert naar drie dingen: een tik op een melding (ook als de app daardoor start) opent de bijbehorende pagina, en een nieuw
 * FCM-token (Firebase vernieuwt het soms) wordt aan de server doorgegeven, waarna de rij met het oude token verdwijnt, en een melding terwijl de app open staat (zie foregroundToast).
 */
function watchApp(plugin) {
  plugin.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const hash = notificationHash(notification?.data?.url, location.href);
    if (hash) location.hash = hash;
  });
  plugin.addListener('pushNotificationReceived', (notification) => {
    const toast = foregroundToast(notification, (hash) => { location.hash = hash; });
    if (toast) showToast(toast);
  });
  plugin.addListener('registration', async ({ value }) => {
    const old = readStoredToken();
    if (!old || !value || value === old) return; // niet aangezet, of niets veranderd (het aanzetten regelt dit zelf)
    try {
      storeToken(value);
      await upload({ kind: 'app', id: value }, reminders.time);
      await deleteAppDevice({ client: await auth.getClient(), token: old });
    } catch (error) {
      console.warn('nieuw FCM-token doorgeven mislukt', error);
    }
  });
  // Meldt zich opnieuw aan zodra de herinnering aanstaat: dat levert het actuele token op (het 'registration'-event hierboven).
  // Op de stored token letten, niet op de status: die is nog verborgen zolang het inloggen wordt hersteld.
  if (readStoredToken()) plugin.register().catch(() => {});
}

let started = false;

export function initReminders() {
  if (started) return;
  started = true;
  const plugin = appPush();
  refreshReminders().then(() => {
    if (plugin) watchApp(plugin);
    return syncReminder();
  });
  let lastAccount = account.status;
  onAccountChanged(() => { // ook bij elke sync-melding: alleen reageren als inloggen of uitloggen is veranderd
    if (account.status === lastAccount) return;
    lastAccount = account.status;
    refreshReminders().then(() => syncReminder());
  });
  onChanged(() => { if (reminders.status === 'on') scheduleUpload(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncReminder(); });
  // uitloggen of account verwijderen: dit apparaat meldt zich af, anders krijgt de volgende gebruiker van dit toestel jouw melding
  onBeforeLeave(disableReminder);
}
