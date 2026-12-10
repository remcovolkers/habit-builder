import { fill, h } from '../dom.js';
import { nl } from '../../content/nl.js';
import { charCounter } from './char-counter.js';
import { timePicker } from './time-picker.js';
import { REMINDER_DAYS_BEFORE_MAX, REMINDER_MAX, REMINDER_TEXT_MAX } from '../../domain/habit-reminders.js';
import { validateReminderTime } from '../../app/reminder.js';
import { enableReminder, onRemindersChanged, reminders, testReminder } from '../reminders.js';

/** De tijd die bij een moment van de dag past, als beginwaarde voor een nieuwe melding. */
const DAYPART_TIMES = { morning: '08:00', afternoon: '13:00', evening: '20:00', anytime: '09:00' };

/**
 * Het blok "Meldingen" in het formulier van een habit (docs/MELDINGEN-PER-HABIT.md): hooguit drie meldingen, elk met een tijdstip, hoeveel dagen ervoor
 * en een eigen tekst. Meldingen aanzetten is overal meldingen aanzetten: staan ze op dit apparaat nog niet aan, dan zegt het blok dat en kun je ze hier aanzetten.
 *
 * initial:     de meldingen van de habit ([{ time, daysBefore, text }])
 * name:        () => de naam zoals die nu in het formulier staat (voor het voorbeeld en de snelkeuze)
 * isFlexible:  () => is het een taak zonder vaste dag (dan komt de melding pas zodra je hem inplant)
 * daypart:     () => het eerste dagdeel dat nu gekozen is
 * dayStartHour het begin van je dag: een melding komt niet eerder
 *
 * Geeft { element, values(), problem(), refresh() }: de waarden voor het formulier, een foutmelding of null, en tekenen opnieuw (bij een ander ritme).
 */
export function habitRemindersField({ initial = [], name, isFlexible, daypart, dayStartHour }) {
  const t = nl.form.reminders;
  const items = initial.map((reminder) => ({ time: reminder.time, daysBefore: reminder.daysBefore, text: reminder.text ?? '' }));
  const root = h('fieldset', { class: 'field reminder-field', id: 'habitReminders' });
  const list = h('div', { class: 'reminder-field__list' });
  const note = h('div', { class: 'reminder-field__note', id: 'reminderDeviceNote' });
  const flexible = h('p', { class: 'field__hint', id: 'reminderFlexibleHint', hidden: true });
  const add = h('div', { class: 'reminder-field__add' });
  const error = h('p', { id: 'err-reminders', class: 'field__error', role: 'alert', hidden: true });
  const exampleMessages = new Map();

  const defaultTime = () => DAYPART_TIMES[daypart()] ?? DAYPART_TIMES.anytime;

  function addItem(item) {
    if (items.length >= REMINDER_MAX) return;
    items.push(item);
    drawAll();
    // de tekst van de nieuwe melding in beeld en in focus: dat is het eerstvolgende wat je wilt doen
    list.querySelector(`#reminderText-${items.length - 1}`)?.focus();
  }

  function removeItem(index) {
    items.splice(index, 1);
    drawAll();
    (list.querySelector('.reminder-item__remove') ?? add.querySelector('button'))?.focus();
  }

  function itemEl(item, index) {
    const n = index + 1;
    const days = h('select', {
      id: `reminderDays-${index}`, class: 'input', 'aria-label': `${t.item(n)}, ${t.when}`,
      onchange: (event) => { item.daysBefore = Number(event.target.value); },
    }, ...Array.from({ length: REMINDER_DAYS_BEFORE_MAX + 1 }, (_, value) => h('option', { value: String(value), selected: value === item.daysBefore }, t.daysBefore(value))));
    const time = timePicker({ id: `reminderTime-${index}`, value: item.time, label: `${t.item(n)}, ${t.time}`, hourLabel: t.hour, minuteLabel: t.minute });
    time.addEventListener('change', () => { item.time = time.value; });
    const text = h('input', {
      id: `reminderText-${index}`, class: 'input', type: 'text', value: item.text, placeholder: t.textPlaceholder, autocomplete: 'off',
      'aria-label': `${t.item(n)}, ${t.text}`,
      oninput: (event) => { item.text = event.target.value; },
    });
    const message = h('p', { class: 'field__hint', role: 'status', 'aria-live': 'polite' });
    exampleMessages.set(index, message);
    const example = h('button', {
      type: 'button', class: 'button button--ghost button--small', id: `reminderExample-${index}`, hidden: reminders.status !== 'on',
      onclick: async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        message.className = 'field__hint';
        message.textContent = t.exampleSending;
        const result = await testReminder({ kind: 'habit', title: name().trim() || t.exampleDefaultTitle, text: item.text.trim() });
        button.disabled = false;
        message.className = result.ok ? 'field__hint' : 'field__error';
        message.textContent = result.ok ? nl.reminder.testSent : (nl.reminder.testFailed[result.reason] ?? nl.reminder.testFailed.unknown);
      },
    }, t.example);

    return h('div', { class: 'reminder-item', role: 'group', 'aria-label': t.item(n) },
      h('div', { class: 'reminder-item__head' },
        h('strong', null, t.item(n)),
        h('button', { type: 'button', class: 'button button--ghost button--small reminder-item__remove', 'aria-label': t.remove(n), onclick: () => removeItem(index) }, nl.app.delete)),
      h('div', { class: 'reminder-item__when' },
        h('div', { class: 'reminder-item__days' }, h('label', { class: 'field__label', for: `reminderDays-${index}` }, t.when), days),
        h('div', { class: 'reminder-item__time' }, h('span', { class: 'field__label' }, t.time), time)),
      h('div', { class: 'reminder-item__text' },
        h('label', { class: 'field__label', for: `reminderText-${index}` }, t.text),
        text,
        charCounter(text, REMINDER_TEXT_MAX)),
      example, message);
  }

  /** Ze staan alleen op dit apparaat aan als je ze hier aanzet; zeg het zodra je een melding hebt. */
  function drawNote() {
    const status = reminders.status;
    if (items.length === 0 || status === 'unconfigured' || status === 'on') {
      fill(note);
      note.hidden = true;
      return;
    }
    note.hidden = false;
    const problem = h('p', { class: 'field__error', role: 'alert', hidden: true });
    if (status === 'signed-out') fill(note, h('p', { class: 'field__hint' }, t.signedOut));
    else if (status === 'unsupported') fill(note, h('p', { class: 'field__hint' }, t.unsupported));
    else if (status === 'denied') fill(note, h('p', { class: 'field__hint' }, t.denied));
    else {
      fill(note,
        h('p', { class: 'field__hint' }, t.notOn),
        h('button', {
          type: 'button', class: 'button button--secondary', id: 'reminderTurnOn',
          onclick: async (event) => {
            const button = event.currentTarget;
            button.disabled = true;
            problem.hidden = true;
            // direct vanuit een tik: de browser vraagt dan om toestemming
            const result = await enableReminder(reminders.time);
            button.disabled = false;
            if (!result.ok) {
              problem.textContent = nl.reminder.errors[result.reason] ?? nl.reminder.errors.failed;
              problem.hidden = false;
            }
          },
        }, t.turnOn),
        problem);
    }
  }

  function drawAdd() {
    if (items.length >= REMINDER_MAX) {
      fill(add, h('p', { class: 'field__hint' }, t.max));
      return;
    }
    fill(add,
      items.length === 0 ? h('p', { class: 'field__hint', id: 'reminderEmpty' }, t.empty) : null,
      h('div', { class: 'reminder-field__buttons' },
        h('button', { type: 'button', class: 'button button--secondary button--small', id: 'reminderAddBefore', onclick: () => addItem({ time: '18:00', daysBefore: 1, text: t.presetBefore(name().trim()) }) }, `+ ${t.addBefore}`),
        h('button', { type: 'button', class: 'button button--secondary button--small', id: 'reminderAddSameDay', onclick: () => addItem({ time: defaultTime(), daysBefore: 0, text: '' }) }, `+ ${t.addSameDay}`)));
  }

  function drawAll() {
    exampleMessages.clear();
    fill(list, ...items.map(itemEl));
    drawAdd();
    drawNote();
    flexible.hidden = !(isFlexible() && items.length > 0);
    flexible.textContent = `${t.flexible} ${t.late}`;
  }

  fill(root,
    h('legend', { class: 'field__label' }, t.title),
    h('p', { class: 'field__hint' }, t.hint),
    list, add, flexible, note, error);
  drawAll();
  const stop = onRemindersChanged(() => (root.isConnected ? (drawNote(), root.querySelectorAll('[id^="reminderExample-"]').forEach((button) => { button.hidden = reminders.status !== 'on'; })) : stop()));

  return {
    element: root,
    /** De meldingen zoals ze in het formulier staan (nog niet opgeschoond; dat doet applyHabitForm). */
    values: () => items.map((item) => ({ time: item.time, daysBefore: item.daysBefore, text: item.text })),
    /** Een foutmelding (tekst) als een melding niet kan, of null. Toont de fout ook onder het blok. */
    problem() {
      error.hidden = true;
      const bad = items.find((item) => validateReminderTime(item.time, dayStartHour) === 'before_day_start');
      if (!bad) return null;
      const message = nl.reminder.timeErrors.before_day_start(dayStartHour);
      error.textContent = message;
      error.hidden = false;
      return message;
    },
    refresh() {
      flexible.hidden = !(isFlexible() && items.length > 0);
    },
    error,
  };
}
