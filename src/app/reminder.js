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
import { buildDayView, prepareSnapshot } from './day-view.js';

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
