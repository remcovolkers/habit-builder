// De meldingen van een habit: wat geldig is en hoe de lijst wordt opgeslagen (docs/MELDINGEN-PER-HABIT.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REMINDER_DAYS_BEFORE_MAX, REMINDER_MAX, REMINDER_TEXT_MAX, cleanReminders, reminderMinutes, validateHabitReminders } from '../../src/domain/habit-reminders.js';
import { validateHabit } from '../../src/domain/habit.js';
import { applyHabitForm } from '../../src/app/actions.js';
import { validHabit } from '../app/helpers.js';

const ok = { time: '18:00', daysBefore: 1, text: 'Moet je nog vlees uit de vriezer halen voor morgen koken?' };

test('geen meldingen is geldig, ook als het veld ontbreekt of leeg is', () => {
  for (const value of [undefined, null, []]) assert.deepEqual(validateHabitReminders(value), []);
});

test('een goede melding is geldig, met of zonder tekst', () => {
  assert.deepEqual(validateHabitReminders([ok]), []);
  assert.deepEqual(validateHabitReminders([{ time: '08:30', daysBefore: 0 }, { time: '08:30', daysBefore: 0, text: null }, { time: '08:30', daysBefore: 0, text: '' }]), []);
  assert.deepEqual(validateHabitReminders([{ time: '08:30', daysBefore: REMINDER_DAYS_BEFORE_MAX, text: 'x'.repeat(REMINDER_TEXT_MAX) }]), []);
});

test('hooguit drie meldingen', () => {
  assert.deepEqual(validateHabitReminders(Array(REMINDER_MAX).fill(ok)), []);
  assert.deepEqual(validateHabitReminders(Array(REMINDER_MAX + 1).fill(ok)), ['too_many']);
});

test('een tijdstip is HH:MM, de dagen ervoor een geheel getal van 0 tot en met 7, de tekst hooguit 120 tekens', () => {
  for (const time of ['8:00', '24:00', '08:60', '', null, undefined, 800, 'ochtend']) assert.deepEqual(validateHabitReminders([{ ...ok, time }]), ['time'], String(time));
  for (const daysBefore of [-1, 8, 1.5, '1', null, undefined]) assert.deepEqual(validateHabitReminders([{ ...ok, daysBefore }]), ['days_before'], String(daysBefore));
  assert.deepEqual(validateHabitReminders([{ ...ok, text: 'x'.repeat(REMINDER_TEXT_MAX + 1) }]), ['text_too_long']);
  assert.deepEqual(validateHabitReminders([{ ...ok, text: 12 }]), ['text_too_long']);
});

test('geen lijst of geen object is ongeldig', () => {
  assert.deepEqual(validateHabitReminders('18:00'), ['invalid']);
  assert.deepEqual(validateHabitReminders({ time: '18:00' }), ['invalid']);
  assert.deepEqual(validateHabitReminders([null]), ['invalid']);
  assert.deepEqual(validateHabitReminders(['18:00']), ['invalid']);
});

test('cleanReminders: tekst bijgesneden, leeg wordt null, de meeste dagen ervoor eerst en daarna de vroegste tijd', () => {
  assert.equal(cleanReminders([]), null);
  assert.equal(cleanReminders(undefined), null);
  assert.deepEqual(cleanReminders([
    { time: '17:30', daysBefore: 0, text: '  Tijd om te koken.  ' },
    { time: '18:00', daysBefore: 1, text: '   ' },
    { time: '09:00', daysBefore: 1, text: 'Vroeger' },
  ]), [
    { time: '09:00', daysBefore: 1, text: 'Vroeger' },
    { time: '18:00', daysBefore: 1, text: null },
    { time: '17:30', daysBefore: 0, text: 'Tijd om te koken.' },
  ]);
});

test('reminderMinutes: minuten sinds middernacht', () => {
  assert.equal(reminderMinutes('00:00'), 0);
  assert.equal(reminderMinutes('08:05'), 485);
  assert.equal(reminderMinutes('23:59'), 1439);
});

test('validateHabit: de meldingen horen bij de habit, en een fout staat op "reminders"', () => {
  assert.deepEqual(validateHabit(validHabit({ reminders: [ok] })), []);
  assert.deepEqual(validateHabit(validHabit()), [], 'een habit zonder het veld blijft geldig');
  assert.deepEqual(validateHabit(validHabit({ reminders: [{ ...ok, time: 'laat' }] })), [{ field: 'reminders', code: 'time' }]);
});

test('applyHabitForm: nieuwe habit krijgt de meldingen, een lege lijst laat het veld weg, en bij bewerken verdwijnen ze weer', () => {
  const values = { name: 'Koken', icon: '🍳', color: 'c1', daypart: 'evening', startDate: '2026-10-12', schedule: { type: 'weekdays', weekdays: [2] }, reminders: [{ time: '17:30', daysBefore: 0, text: '' }, ok] };
  const created = applyHabitForm({ values, today: '2026-10-12' });
  assert.deepEqual(created.reminders, [{ time: '18:00', daysBefore: 1, text: ok.text }, { time: '17:30', daysBefore: 0, text: null }]);
  assert.equal('reminders' in applyHabitForm({ values: { ...values, reminders: [] }, today: '2026-10-12' }), false);

  const existing = { ...created, id: 'h1' };
  assert.deepEqual(applyHabitForm({ existing, values, today: '2026-10-13' }).reminders.length, 2);
  assert.equal('reminders' in applyHabitForm({ existing, values: { ...values, reminders: [] }, today: '2026-10-13' }), false);
  assert.equal('reminders' in applyHabitForm({ existing, values: { ...values, reminders: undefined }, today: '2026-10-13' }), false);
});
