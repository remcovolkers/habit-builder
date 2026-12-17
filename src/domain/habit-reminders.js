// De meldingen van een habit (docs/MELDINGEN-PER-HABIT.md): een lijst van { time, daysBefore, text } op het habit-record.
// `time` is het tijdstip (HH:MM, lokale tijd), `daysBefore` hoeveel dagen vóór de dag van de taak de melding komt (0 = op de dag zelf),
// `text` de eigen tekst van de gebruiker (leeg = een standaardtekst, zie de Edge Function). Puur: geen DOM, geen opslag.

/** Hoeveel meldingen één habit hooguit heeft. */
export const REMINDER_MAX = 3;
/** Hoe lang de tekst van een melding mag zijn (een melding op het vergrendelscherm toont toch maar een paar regels). */
export const REMINDER_TEXT_MAX = 120;
/** Hoeveel dagen vóór de taak een melding hooguit mag komen. */
export const REMINDER_DAYS_BEFORE_MAX = 7;

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const isReminderTime = (time) => typeof time === 'string' && TIME_RE.test(time);

/** Minuten sinds middernacht van 'HH:MM'. */
export function reminderMinutes(time) {
  const [hours, minutes] = String(time).split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * Geeft een lijst met foutcodes; leeg = geldig (ook zonder meldingen).
 *   invalid       het is geen lijst, of een melding is geen object
 *   too_many      meer dan REMINDER_MAX
 *   time          een tijdstip dat geen HH:MM is
 *   days_before   een aantal dagen dat geen geheel getal van 0 tot en met REMINDER_DAYS_BEFORE_MAX is
 *   text_too_long de tekst is langer dan REMINDER_TEXT_MAX
 */
export function validateHabitReminders(reminders) {
  if (reminders == null) return [];
  if (!Array.isArray(reminders)) return ['invalid'];
  const codes = [];
  if (reminders.length > REMINDER_MAX) codes.push('too_many');
  for (const reminder of reminders) {
    if (reminder === null || typeof reminder !== 'object' || Array.isArray(reminder)) {
      codes.push('invalid');
      continue;
    }
    if (!isReminderTime(reminder.time)) codes.push('time');
    if (!(Number.isInteger(reminder.daysBefore) && reminder.daysBefore >= 0 && reminder.daysBefore <= REMINDER_DAYS_BEFORE_MAX)) codes.push('days_before');
    if (reminder.text != null && (typeof reminder.text !== 'string' || reminder.text.trim().length > REMINDER_TEXT_MAX)) codes.push('text_too_long');
  }
  return [...new Set(codes)];
}

/**
 * De lijst zoals hij wordt opgeslagen: de tekst is bijgesneden en een lege tekst is `null`, op tijdstip en dag gesorteerd (de eerstvolgende melding eerst:
 * de meeste dagen ervoor, dan de vroegste tijd). Geeft `null` als er geen enkele melding is, zodat een habit zonder meldingen het veld niet krijgt.
 */
export function cleanReminders(reminders) {
  if (!Array.isArray(reminders) || reminders.length === 0) return null;
  return reminders
    .map((reminder) => ({
      time: reminder.time,
      daysBefore: Number(reminder.daysBefore),
      text: typeof reminder.text === 'string' && reminder.text.trim() !== '' ? reminder.text.trim() : null,
    }))
    .sort((a, b) => b.daysBefore - a.daysBefore || a.time.localeCompare(b.time));
}
