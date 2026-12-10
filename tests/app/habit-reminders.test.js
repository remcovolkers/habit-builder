// Welke meldingen van je habits er voor de komende dagen aan de beurt zijn (docs/MELDINGEN-PER-HABIT.md). 2026-10-12 is een maandag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HABIT_REMINDER_DAYS, buildHabitReminders, localMinutes } from '../../src/app/reminder.js';
import { validHabit } from './helpers.js';

const MON = '2026-10-12';
const TUE = '2026-10-13';
const WED = '2026-10-14';
const THU = '2026-10-15';
const ZONE = 'Europe/Amsterdam';
const at = (date, hh, mm = 0) => new Date(`${date}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+02:00`); // zomertijd

const weekdays = (...days) => ({ type: 'weekdays', weekdays: days });
const perWeek = (count) => ({ type: 'times_per_period', period: 'week', count });
const habit = (id, schedule, reminders, over = {}) => validHabit({ id, name: id, schedules: [{ effectiveFrom: '2026-10-01', schedule }], reminders, ...over });
const snap = (over = {}) => ({ habits: [], checkIns: [], pauses: [], dayPlans: [], skipDays: [], ...over });
const run = (snapshot, { today = MON, now = at(today, 7), ...rest } = {}) => buildHabitReminders({ snapshot, today, now, timeZone: ZONE, ...rest });

const eve = { time: '18:00', daysBefore: 1, text: 'Moet je nog vlees uit de vriezer halen voor morgen koken?' };
const cook = { time: '17:30', daysBefore: 0, text: null };
const koken = (extra = {}) => habit('Koken', weekdays(2), [eve, cook], extra); // woensdag

test('het voorbeeld van Remco: koken op woensdag, dinsdag de voorbereiding en woensdag de herinnering', () => {
  const { days } = run(snap({ habits: [koken()] }));
  assert.deepEqual(days, {
    [TUE]: [{ k: 'Koken.0', t: '18:00', n: 'Koken', x: eve.text }],
    [WED]: [{ k: 'Koken.1', t: '17:30', n: 'Koken' }],
  });
});

test('de lijst loopt hooguit drie dagen vooruit, ook voor een melding een week ervoor', () => {
  assert.equal(HABIT_REMINDER_DAYS, 3);
  const everyDay = habit('Water', weekdays(0, 1, 2, 3, 4, 5, 6), [{ time: '10:00', daysBefore: 0, text: null }]);
  assert.deepEqual(Object.keys(run(snap({ habits: [everyDay] })).days), [MON, TUE, WED]);
  // een melding 7 dagen ervoor voor een taak op de 19e (maandag 12 + 7): vandaag aan de beurt, want de app kijkt naar de dag van de taak
  const weekAhead = habit('Reisbalans', { type: 'day_of_month', day: 19 }, [{ time: '10:00', daysBefore: 7, text: 'Alvast je bonnetjes verzamelen' }]);
  assert.deepEqual(Object.keys(run(snap({ habits: [weekAhead] })).days), [MON]);
});

test('een habit zonder meldingen (of een lege lijst) levert niets op', () => {
  assert.deepEqual(run(snap({ habits: [habit('A', weekdays(2), undefined), habit('B', weekdays(2), [])] })), { days: {} });
});

test('niet op een dag dat de taak niet aan de beurt is', () => {
  // koken staat op woensdag: maandag en dinsdag (dag erna: woensdag) hebben een melding, donderdag niet
  const { days } = run(snap({ habits: [koken()] }), { today: THU, now: at(THU, 7) });
  assert.deepEqual(days, {}, 'donderdag t/m zaterdag: de volgende woensdag is te ver weg');
});

test('op de dag zelf komt de melding niet als de taak al is afgevinkt, een melding de dag ervoor wel', () => {
  const done = snap({ habits: [koken()], checkIns: [{ habitId: 'Koken', date: WED, status: 'done' }] });
  const { days } = run(done, { today: WED, now: at(WED, 7) });
  assert.deepEqual(days, {}, 'vandaag gedaan: geen "tijd om te koken" meer');
  const before = run(snap({ habits: [koken()], checkIns: [{ habitId: 'Koken', date: WED, status: 'done' }] }), { today: TUE, now: at(TUE, 7) });
  assert.deepEqual(Object.keys(before.days), [TUE], 'de voorbereiding op dinsdag komt gewoon');
});

test('een overgeslagen of opgegeven taak, een overgeslagen dag en een pauze: geen melding', () => {
  const for2 = (over) => run(snap({ habits: [koken()], ...over }), { today: TUE, now: at(TUE, 7) }).days;
  assert.deepEqual(Object.keys(for2({})), [TUE, WED]);
  assert.deepEqual(for2({ checkIns: [{ habitId: 'Koken', date: WED, status: 'skipped' }] }), {}, 'overgeslagen');
  assert.deepEqual(for2({ checkIns: [{ habitId: 'Koken', date: WED, status: 'wont' }] }), {}, 'opgegeven');
  assert.deepEqual(for2({ skipDays: [{ date: WED, reason: 'sick' }] }), {}, 'een overgeslagen dag');
  assert.deepEqual(for2({ pauses: [{ habitId: 'Koken', from: WED, to: WED }] }), {}, 'gepauzeerd');
});

test('een habit buiten zijn looptijd of die nog niet is begonnen krijgt geen melding', () => {
  assert.deepEqual(run(snap({ habits: [koken({ endDate: TUE })] })).days, {});
  assert.deepEqual(run(snap({ habits: [koken({ startDate: THU, schedules: [{ effectiveFrom: THU, schedule: weekdays(2) }] })] })).days, {});
});

test('flexibele taak: alleen voor een dag waarop hij is ingepland, ook voor een melding een dag ervoor', () => {
  const wassen = habit('Wassen', perWeek(2), [{ time: '18:00', daysBefore: 1, text: 'Was verzamelen?' }]);
  assert.deepEqual(run(snap({ habits: [wassen] })).days, {}, 'in de stapel, nergens ingepland: geen melding');
  const { days } = run(snap({ habits: [wassen], dayPlans: [{ habitId: 'Wassen', date: WED }] }));
  assert.deepEqual(days, { [TUE]: [{ k: 'Wassen.0', t: '18:00', n: 'Wassen', x: 'Was verzamelen?' }] }, 'woensdag ingepland: dinsdag 18:00');
  // verschuift de planning naar donderdag, dan verschuift de melding mee naar woensdag
  const moved = run(snap({ habits: [wassen], dayPlans: [{ habitId: 'Wassen', date: THU }] }), { today: TUE, now: at(TUE, 7) });
  assert.deepEqual(Object.keys(moved.days), [WED]);
});

test('flexibele taak waarvan het aantal voor de periode al is gehaald krijgt geen melding meer', () => {
  const wassen = habit('Wassen', perWeek(1), [{ time: '18:00', daysBefore: 1, text: null }]);
  const full = snap({ habits: [wassen], dayPlans: [{ habitId: 'Wassen', date: WED }], checkIns: [{ habitId: 'Wassen', date: MON, status: 'done' }] });
  assert.deepEqual(run(full).days, {});
});

test('geen melding achteraf: een moment dat vandaag al voorbij is, komt niet meer', () => {
  const lezen = habit('Lezen', weekdays(0, 1, 2, 3, 4, 5, 6), [{ time: '08:00', daysBefore: 0, text: null }]);
  const keys = (now) => Object.keys(run(snap({ habits: [lezen] }), { now }).days);
  assert.deepEqual(keys(at(MON, 7, 59)), [MON, TUE, WED], 'het moment komt nog');
  assert.deepEqual(keys(at(MON, 8, 3)), [MON, TUE, WED], 'net aangebroken (binnen de cron-ronde van 5 minuten)');
  assert.deepEqual(keys(at(MON, 8, 6)), [TUE, WED], 'te laat voor vandaag; morgen weer');
});

test('een doorgeschoven kaart ("Van gisteren") krijgt geen melding', () => {
  const maandag = habit('Plannen', weekdays(0), [{ time: '18:00', daysBefore: 0, text: null }]);
  // maandag gemist; woensdag staat hij als doorgeschoven kaart op Vandaag, maar de taak is woensdag niet gepland
  const { days } = run(snap({ habits: [maandag] }), { today: WED, now: at(WED, 7) });
  assert.deepEqual(days, {});
});

test('dagen ervoor loopt door een meervoudig dagdeel heen zonder dubbele meldingen', () => {
  const tanden = habit('Tanden', weekdays(0, 1, 2, 3, 4, 5, 6), [{ time: '21:00', daysBefore: 0, text: null }], { daypart: 'morning', dayparts: ['morning', 'evening'] });
  const { days } = run(snap({ habits: [tanden] }));
  assert.equal(days[MON].length, 1);
});

test('de lijst past in de grens: wat het verst weg ligt valt eerst af', () => {
  const many = Array.from({ length: 12 }, (_, i) => habit(`Taak ${i}`, weekdays(0, 1, 2, 3, 4, 5, 6), [{ time: '10:00', daysBefore: 0, text: 'x'.repeat(100) }]));
  const full = run(snap({ habits: many }));
  const all = Object.values(full.days).flat().length;
  assert.equal(all, 36);
  const small = run(snap({ habits: many }), { maxBytes: 3000 });
  const kept = Object.values(small.days).flat().length;
  assert.ok(kept > 0 && kept < all, `${kept} van ${all}`);
  assert.ok(new TextEncoder().encode(JSON.stringify(small)).length <= 3000);
  assert.ok(Object.keys(small.days).includes(MON), 'vandaag blijft staan');
});

test('localMinutes: de tijd in de tijdzone van het toestel', () => {
  assert.equal(localMinutes(new Date('2026-10-12T06:30:00Z'), ZONE), 8 * 60 + 30);
  assert.equal(localMinutes(new Date('2026-12-12T06:30:00Z'), ZONE), 7 * 60 + 30);
});
