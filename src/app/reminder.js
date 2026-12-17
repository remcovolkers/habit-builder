// De ochtendherinnering: wat de app naar de server stuurt en welk tijdstip mag (pure logica).
//
// De server begrijpt de habits zelf niet. De app stuurt per dag van de komende week één getal-paar mee:
// [hoeveel gewoontes er gepland staan, hoeveel taken er nog in de stapel liggen]. De server maakt daar de tekst van.
// Zo staan er geen namen van habits op de server-kant van de herinnering, en blijft de logica van "wat staat er
// vandaag" op één plek: hier, in de app.
import { addDays, endOfMonth, startOfMonth, startOfWeek, weekday } from '../domain/dates.js';
import { monthReviewFor, usedLongEnough, weekReviewFor, weekReviewHasContent } from '../domain/reviews.js';
import { firstUseDate } from './reviews.js';
import { DISPLAY_NAME_MAX } from './settings.js';
import { nudgesOn } from './attention.js';
import { coachDueOn } from './coach.js';
import { buildDayView, isSetAside, prepareSnapshot } from './day-view.js';
import { reminderMinutes } from '../domain/habit-reminders.js';

export const DEFAULT_REMINDER_TIME = '08:00';
/** Hoeveel dagen vooruit we de samenvatting meegeven: zo klopt de melding ook als je een paar dagen niet opent. */
export const REMINDER_DAYS = 7;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Geeft null als het tijdstip goed is, anders een code voor de foutmelding. */
export function validateReminderTime(time, dayStartHour) {
  const match = TIME_RE.exec(String(time ?? ''));
  if (!match) return 'invalid';
  // vóór het begin van je dag hoort een melding bij de vorige dag; dat zou een verkeerde tekst geven
  if (Number(match[1]) < dayStartHour) return 'before_day_start';
  return null;
}

/**
 * { name, days: { 'YYYY-MM-DD': [gepland, in de stapel, aandacht, review, maandreview, nog open, dag niet afgesloten, weekreview klaar, coach] } } voor vandaag en de dagen erna.
 *   aandacht     taken die langer liggen dan afgesproken en waar nog niet op is gereageerd (weekelijks opnieuw; zie nudgesOn)
 *   review       1 op een maandag als de review van de week ervoor nog niet is ingevuld (hij opent zondag 18:00 en staat open tot maandag 23:59,
 *                dus de melding van de ochtend komt als hij nog openstaat)
 *   maandreview  1 op de laatste dag van de maand als de maandreview ('Wat pas ik aan?') nog niet is ingevuld
 *   nog open     hoeveel gewone taken van die dag nog niet zijn gedaan (de avondmelding "Laatste sprintje?")
 *   afgesloten   1 als er voor die dag nog geen dagreflectie is (de avondmelding "Wil je je dag afsluiten?" als alles gedaan is)
 *   weekreview   1 op zondag en maandag als de review van die week nog niet is ingevuld (de meldingen zondag 18:00 en maandag 23:30)
 *   coach        hoeveel gecoachte taken een open verslappingssignaal hebben (altijd 0 op een overgeslagen dag of bewuste skip; zie coachDueOn)
 * De melding stuurt bij een review door naar Voortgang (zie composeMessage en composeExtra in de Edge Function).
 */
export function buildReminderSummary({ snapshot, today, settings, days = REMINDER_DAYS }) {
  const entries = {};
  const prepared = prepareSnapshot(snapshot);
  const firstUse = firstUseDate(snapshot);
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    const view = buildDayView({ snapshot, date, today, prepared });
    const planned = view.progress.total;
    const pool = view.pool.filter((entry) => !entry.satisfied && !entry.covered).length;
    const attention = nudgesOn({ snapshot, date, prepared });
    const ready = usedLongEnough(firstUse, date); // een review staat pas klaar na een paar dagen gebruik
    const review = ready && weekday(date) === 0 && !weekReviewHasContent(weekReviewFor(snapshot.reviews, addDays(date, -7))) ? 1 : 0;
    const monthReview = ready && date === endOfMonth(date) && !monthReviewFor(snapshot.reviews, startOfMonth(date))?.adjust?.trim() ? 1 : 0;
    // 5: hoeveel van vandaag nog open staan, 6: de dag is nog niet afgesloten (geen dagreflectie), 7: de weekreview staat klaar (zondag en maandag)
    const open = Math.max(0, view.progress.total - view.progress.done);
    const unreflected = (snapshot.dayReflections ?? []).some((reflection) => reflection.date === date) ? 0 : 1;
    const weekReviewReady = ready && [6, 0].includes(weekday(date)) && !weekReviewHasContent(weekReviewFor(snapshot.reviews, startOfWeek(weekday(date) === 0 ? addDays(date, -1) : date))) ? 1 : 0;
    const coach = coachDueOn({ snapshot, date, prepared });
    entries[date] = [planned, pool, attention, review, monthReview, open, unreflected, weekReviewReady, coach];
  }
  return { name: String(settings.displayName ?? '').trim().slice(0, DISPLAY_NAME_MAX), days: entries };
}

/**
 * Wat `last_notified_date` wordt als je het tijdstip instelt of wijzigt, zodat een nieuw tijdstip meteen geldt vanaf de eerstvolgende keer:
 *   • ligt het tijdstip nog voor je (vandaag), dan `null`: de melding komt vandaag nog, ook als er vandaag al een kwam;
 *   • is het tijdstip vandaag al voorbij, dan vandaag: de eerste melding is morgen (anders krijg je er meteen een als je 's middags
 *     het standaardtijdstip 08:00 aanzet).
 */
export function rearmDate({ time, now, timeZone }) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now).map((part) => [part.type, part.value]),
  );
  const nowMinutes = Number(parts.hour) * 60 + Number(parts.minute);
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes > nowMinutes ? null : `${parts.year}-${parts.month}-${parts.day}`;
}

// --- de meldingen van je habits (docs/MELDINGEN-PER-HABIT.md) ---------------------------------------------------------------------------
/** Hoeveel dagen vooruit we de meldingen van je habits meegeven: een paar dagen niet openen levert zo geen stortvloed op, en de lijst blijft klein. */
export const HABIT_REMINDER_DAYS = 3;
/** Zo veel bytes mag de lijst hooguit zijn (de server weigert meer dan 16000, zie migratie 0013). */
export const HABIT_REMINDERS_MAX_BYTES = 15000;
/** Is het moment van een melding vandaag al langer geleden dan dit, dan komt hij niet meer: ook niet als je de taak nu pas inplant. De cron draait elke 5 minuten. */
export const HABIT_REMINDER_CATCH_UP_MINUTES = 5;

/** Minuten sinds middernacht, nu, in de tijdzone van het toestel. */
export function localMinutes(now, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((part) => [part.type, part.value]),
  );
  return Number(parts.hour) * 60 + Number(parts.minute);
}

/**
 * Gaat een melding met `daysBefore` over deze dag (de view van de dag van de taak)? Ja als de taak die dag aan de beurt is: een vaste dag, een dag van de
 * maand, of een flexibele taak die je op die dag hebt ingepland (een flexibele taak zonder dag in de stapel krijgt geen melding). Niet als die dag is
 * overgeslagen, de taak die dag is overgeslagen of opgegeven, of de taak al klaar is (ook als hij zijn aantal voor de periode al haalde). Een melding op de dag zelf
 * komt ook niet meer als de taak al is afgevinkt; een melding dagen ervoor gaat over wat nog moet gebeuren en komt gewoon.
 */
function remindsFor(view, habitId, daysBefore) {
  if (view.skipDay) return false;
  const cards = view.groups.flatMap((group) => group.entries).filter((entry) => entry.habitId === habitId);
  if (cards.length === 0) return false;
  if (cards.every(isSetAside)) return false;
  if (cards.some((entry) => entry.overdue === true)) return false; // een dag van de maand die voorbij is blijft open staan, maar daar komt geen melding meer voor
  if (cards.some((entry) => entry.kind === 'period' && entry.satisfied)) return false;
  if (daysBefore === 0 && cards.every((entry) => entry.doneToday || isSetAside(entry))) return false;
  return true;
}

/**
 * { days: { 'YYYY-MM-DD': [{ k, t, n, x? }] } }: de meldingen van je habits die er voor vandaag en de dagen erna aan de beurt zijn, op de dag waarop ze komen.
 *   k  een vaste sleutel (habit en plaats in de lijst), waarmee de server per melding en dag onthoudt dat hij verstuurd is
 *   t  het tijdstip, n de naam van de habit (de titel), x de eigen tekst (weggelaten als je er geen schreef)
 * Een melding "1 dag ervoor" voor een taak van woensdag staat dus onder dinsdag. Voor vandaag alleen wat nog komt (zie HABIT_REMINDER_CATCH_UP_MINUTES).
 * Past de lijst niet in `maxBytes`, dan vallen de meldingen die het verst weg liggen af.
 */
export function buildHabitReminders({ snapshot, today, now = new Date(), timeZone, days = HABIT_REMINDER_DAYS, maxBytes = HABIT_REMINDERS_MAX_BYTES }) {
  const withReminders = snapshot.habits.filter((habit) => Array.isArray(habit.reminders) && habit.reminders.length > 0);
  if (withReminders.length === 0) return { days: {} };
  const prepared = prepareSnapshot(snapshot);
  const views = new Map();
  // zonder doorschuiven: een kaart "Van gisteren" krijgt nooit een melding
  const viewOf = (date) => {
    if (!views.has(date)) views.set(date, buildDayView({ snapshot, date, today, prepared, carry: false }));
    return views.get(date);
  };
  const nowMinutes = localMinutes(now, timeZone);

  const flat = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    const found = [];
    for (const habit of withReminders) {
      habit.reminders.forEach((reminder, index) => {
        if (date === today && reminderMinutes(reminder.time) < nowMinutes - HABIT_REMINDER_CATCH_UP_MINUTES) return;
        if (!remindsFor(viewOf(addDays(date, reminder.daysBefore)), habit.id, reminder.daysBefore)) return;
        found.push({ date, entry: { k: `${habit.id}.${index}`, t: reminder.time, n: habit.name, ...(reminder.text ? { x: reminder.text } : {}) } });
      });
    }
    flat.push(...found.sort((a, b) => a.entry.t.localeCompare(b.entry.t)));
  }

  const build = (list) => {
    const out = {};
    for (const { date, entry } of list) (out[date] ??= []).push(entry);
    return { days: out };
  };
  const size = (list) => new TextEncoder().encode(JSON.stringify(build(list))).length;
  let kept = flat;
  while (kept.length > 0 && size(kept) > maxBytes) kept = kept.slice(0, -1);
  return build(kept);
}

/** Draait dit op Android? Alleen daar helpt de uitleg over batterij-instellingen. */
export const isAndroid = (userAgent) => /android/i.test(String(userAgent ?? ''));

/**
 * De route (#/…) waar een tik op een melding naartoe gaat. `url` komt van de server (relatief, zoals './#/today'); alleen adressen binnen de app tellen,
 * een bericht mag nooit naar een andere site sturen. Geeft null als er niets bruikbaars staat.
 */
export function notificationHash(url, base) {
  if (typeof url !== 'string' || url === '') return null;
  try {
    const target = new URL(url, base);
    if (target.origin !== new URL(base).origin) return null;
    return target.hash.startsWith('#/') ? target.hash : '#/today';
  } catch {
    return null;
  }
}

/** De publieke VAPID-sleutel (base64url) als bytes, zoals pushManager.subscribe die wil. */
export function base64UrlToBytes(text) {
  const base64 = String(text).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(text).length / 4) * 4, '=');
  const binary = atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}
