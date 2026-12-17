// Domeinlogica voor de habit-coach (docs/HABIT-COACH.md): validatie, actieplan-verval, verslappingstriggers,
// strikte bescherming van bewuste uitzonderingen (skipDays/pauses/skipped) en Gemini-contextopbouw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COACH_PLAN_MAX,
  COACH_PLAN_VISIBLE_DAYS,
  COACH_RULES_MAX,
  COACH_SESSIONS_MAX,
  COACH_SUMMARY_MAX,
  activePlanForDetail,
  activePlanForToday,
  buildCoachContext,
  coachSignal,
  isCoached,
  isRestDay,
  needsPlanFeedback,
  validateCoach,
} from '../../src/domain/coach.js';
import { validateHabit } from '../../src/domain/habit.js';

const DAILY = { type: 'weekdays', weekdays: [0, 1, 2, 3, 4, 5, 6] };
const habit = (over = {}) => ({
  id: 'omad',
  name: 'OMAD (1 maaltijd)',
  icon: '🍽️',
  color: 'c1',
  daypart: 'evening',
  status: 'active',
  startDate: '2026-12-10',
  endDate: null,
  minimalVersion: 'Maaltijd geschoven (grote lunch)',
  schedules: [{ effectiveFrom: '2026-12-10', schedule: DAILY }],
  coach: {
    enabled: true,
    rules: '1 grote maaltijd per dag, tijdstip vrij, geen 2 kleine.',
    activePlan: null,
    sessions: [],
    snoozedUntil: null,
  },
  ...over,
});

const ci = (date, status, note = null) => ({ habitId: 'omad', date, status, ...(note ? { note } : {}) });

test('validateCoach: geldig, leeg en foutcodes bij grenzen', () => {
  assert.deepEqual(validateCoach(null), []);
  assert.deepEqual(validateCoach(undefined), []);
  assert.deepEqual(validateCoach(habit().coach), []);
  assert.deepEqual(validateHabit(habit()), []);

  assert.equal(validateCoach('geen-object')[0].code, 'invalid');
  assert.equal(validateCoach({ enabled: 'ja' })[0].field, 'coach.enabled');
  assert.equal(validateCoach({ enabled: true, rules: 'x'.repeat(COACH_RULES_MAX + 1) })[0].code, 'too_long');
  assert.equal(validateCoach({ enabled: true, snoozedUntil: 'morgen' })[0].field, 'coach.snoozedUntil');
  assert.equal(validateCoach({ enabled: true, activePlan: { text: '', createdOn: '2026-12-17', status: 'active' } })[0].code, 'required');
  assert.equal(validateCoach({ enabled: true, activePlan: { text: 'a'.repeat(COACH_PLAN_MAX + 1), createdOn: '2026-12-17', status: 'active' } })[0].code, 'too_long');
  assert.equal(validateCoach({ enabled: true, activePlan: { text: 'Plan', createdOn: '2026-12-17', status: 'onbekend' } })[0].field, 'coach.activePlan');

  const tooMany = Array.from({ length: COACH_SESSIONS_MAX + 1 }, (_, i) => ({
    date: `2026-12-0${i + 1}`, trigger: 'slipping', summary: 'Kort',
  }));
  assert.equal(validateCoach({ enabled: true, sessions: tooMany })[0].field, 'coach.sessions');
  assert.equal(validateCoach({
    enabled: true,
    sessions: [{ date: '2026-12-10', trigger: 'slipping', summary: 'x'.repeat(COACH_SUMMARY_MAX + 1) }],
  })[0].field, 'coach.sessions');
});

test('activePlanForToday dooft na 3 dagen uit op Vandaag maar blijft zichtbaar op de detailpagina', () => {
  const h = habit({
    coach: {
      enabled: true,
      rules: '1 maaltijd',
      activePlan: { text: 'Alleen water/koffie tot 18:00', createdOn: '2026-12-14', status: 'active' },
      sessions: [],
      snoozedUntil: null,
    },
  });
  assert.equal(COACH_PLAN_VISIBLE_DAYS, 3);
  assert.ok(activePlanForToday(h, '2026-12-14'));
  assert.ok(activePlanForToday(h, '2026-12-15'));
  assert.ok(activePlanForToday(h, '2026-12-16'));
  assert.equal(activePlanForToday(h, '2026-12-17'), null, 'dag 3 (4e kalenderdag) uitgedoofd op Vandaag');

  const detail = activePlanForDetail(h, '2026-12-17');
  assert.equal(detail.fadedOnToday, true);
  assert.equal(detail.text, 'Alleen water/koffie tot 18:00');
  assert.equal(needsPlanFeedback(h, '2026-12-14'), false, 'op de dag zelf nog geen terugkoppeling');
  assert.equal(needsPlanFeedback(h, '2026-12-15'), true, 'vanaf de volgende dag wel terugkoppeling');
});

test('bewuste uitzonderingen (skipDays, pauses, skipped) houden de coach stil en tellen nooit als verslapping', () => {
  const h = habit();
  // Twee dagen vriendenweekend via skipDays + kerst via per-taak skipped: nul verslapping!
  const skipDays = [
    { date: '2026-12-12', reason: 'away', note: 'Vriendenweekend' },
    { date: '2026-12-13', reason: 'away', note: 'Vriendenweekend' },
  ];
  const checkIns = [
    ci('2026-12-10', 'done'),
    ci('2026-12-11', 'done'),
    ci('2026-12-14', 'skipped', 'Verjaardagsetentje'),
    ci('2026-12-15', 'done'),
    ci('2026-12-16', 'done'),
  ];
  assert.equal(coachSignal({ habit: h, checkIns, skipDays, today: '2026-12-17' }), null);

  // Ook als er eerder wel 2 missers waren: op een skipDay of bewuste skip vandaag zwijgt de coach volledig
  const slippingCheckIns = [ci('2026-12-10', 'done'), ci('2026-12-11', 'minimal'), ci('2026-12-12', 'minimal')];
  assert.equal(isRestDay({ habit: h, checkIns: slippingCheckIns, skipDays: [{ date: '2026-12-13', reason: 'event', note: 'Kerst' }], today: '2026-12-13' }), true);
  assert.equal(coachSignal({ habit: h, checkIns: slippingCheckIns, skipDays: [{ date: '2026-12-13', reason: 'event', note: 'Kerst' }], today: '2026-12-13' }), null);
  assert.equal(coachSignal({ habit: h, checkIns: [...slippingCheckIns, ci('2026-12-13', 'skipped', 'Kerst')], today: '2026-12-13' }), null);
  assert.equal(coachSignal({ habit: h, checkIns: slippingCheckIns, pauses: [{ habitId: 'omad', from: '2026-12-13', to: null }], today: '2026-12-13' }), null);
});

test('verslappingstriggers: slipping bij ≥ 2 minimal/missed in 7 actieve dagen, silent bij ≥ 2 gemiste dagen op rij, direct bij wont', () => {
  const h = habit();
  // 1x minimal is nog geen alarm
  assert.equal(coachSignal({
    habit: h,
    checkIns: [ci('2026-12-10', 'done'), ci('2026-12-11', 'done'), ci('2026-12-12', 'minimal', 'Grote lunch'), ci('2026-12-13', 'done')],
    today: '2026-12-14',
  }), null);

  // 2x minimal binnen 7 actieve dagen (zelfs met een skipDay ertussen) -> slipping!
  const slipping = coachSignal({
    habit: h,
    checkIns: [
      ci('2026-12-10', 'done'),
      ci('2026-12-11', 'minimal', 'Grote lunch'),
      ci('2026-12-12', 'done'),
      ci('2026-12-15', 'minimal', 'Toch geluncht'),
      ci('2026-12-16', 'done'),
    ],
    skipDays: [{ date: '2026-12-13', reason: 'away', note: 'Vriendenweekend' }, { date: '2026-12-14', reason: 'away', note: 'Vriendenweekend' }],
    today: '2026-12-17',
  });
  assert.equal(slipping?.kind, 'slipping');
  assert.equal(slipping.weakCount, 2);
  assert.equal(slipping.counts.minimal, 2);

  // 2 opeenvolgende gemiste dagen zonder check-in -> silent!
  const silent = coachSignal({
    habit: h,
    checkIns: [ci('2026-12-10', 'done'), ci('2026-12-11', 'done'), ci('2026-12-12', 'done'), ci('2026-12-13', 'done'), ci('2026-12-14', 'done')],
    today: '2026-12-17', // 15 en 16 gemist
  });
  assert.equal(silent?.kind, 'silent');
  assert.equal(silent.streak, 2);

  // Direct bij "Ga ik niet doen" (wont) vandaag
  const wont = coachSignal({
    habit: habit({ startDate: '2026-12-14', schedules: [{ effectiveFrom: '2026-12-14', schedule: DAILY }] }),
    checkIns: [ci('2026-12-14', 'done'), ci('2026-12-15', 'done'), ci('2026-12-16', 'done'), ci('2026-12-17', 'wont')],
    reasons: [{ habitId: 'omad', date: '2026-12-17', reason: 'no_motivation', note: 'Moe na werk', plan: null }],
    today: '2026-12-17',
  });
  assert.equal(wont?.kind, 'wont');
  assert.equal(wont.reason.reason, 'no_motivation');
});

test('cooldown en snooze houden de coach rustig tot er iets nieuws gebeurt', () => {
  const checkIns = [ci('2026-12-12', 'done'), ci('2026-12-13', 'minimal'), ci('2026-12-14', 'minimal'), ci('2026-12-15', 'done')];
  // Net gisteren een plan gemaakt op 2026-12-15: geen nieuwe zwakke dag sinds 15e -> stil
  const cooled = habit({
    coach: {
      enabled: true,
      rules: '1 maaltijd',
      activePlan: { text: 'Alleen avondeten', createdOn: '2026-12-15', status: 'active' },
      sessions: [{ date: '2026-12-15', trigger: 'slipping', summary: 'Lunch was trigger.' }],
      snoozedUntil: null,
    },
  });
  assert.equal(coachSignal({ habit: cooled, checkIns, today: '2026-12-16' }), null);

  // Snooze tot en met 2026-12-17 -> op 17e stil, op 18e weer actief als er nieuwe zwakte is
  const snoozed = habit({ coach: { ...habit().coach, snoozedUntil: '2026-12-17' } });
  assert.equal(coachSignal({ habit: snoozed, checkIns, today: '2026-12-17' }), null);

  // Coaching uit of gearchiveerde habit -> altijd null
  assert.equal(isCoached(habit({ coach: { ...habit().coach, enabled: false } })), false);
  assert.equal(coachSignal({ habit: habit({ coach: { ...habit().coach, enabled: false } }), checkIns, today: '2026-12-16' }), null);
  assert.equal(coachSignal({ habit: habit({ status: 'archived' }), checkIns, today: '2026-12-16' }), null);
});

test('buildCoachContext markeert bewuste uitzonderingen expliciet met hun reden', () => {
  const h = habit({
    coach: {
      enabled: true,
      rules: '1 grote maaltijd per dag.',
      activePlan: { text: 'Geen lunch meenemen', createdOn: '2026-12-14', status: 'active' },
      sessions: [{ date: '2026-12-14', trigger: 'slipping', summary: 'Grote lunch schoof ritme op.', planText: 'Geen lunch meenemen' }],
      snoozedUntil: null,
    },
  });
  const ctx = buildCoachContext({
    habit: h,
    checkIns: [
      ci('2026-12-13', 'skipped', 'Kerstborrel'),
      ci('2026-12-15', 'minimal', 'Grote lunch'),
      ci('2026-12-16', 'wont'),
    ],
    skipDays: [{ date: '2026-12-12', reason: 'away', note: 'Vriendenweekend' }],
    reasons: [{ habitId: 'omad', date: '2026-12-16', reason: 'busy_sick', note: 'Lange werkdag', plan: 'Morgen weer strak' }],
    today: '2026-12-17',
  });

  const day12 = ctx.days.find((d) => d.date === '2026-12-12');
  const day13 = ctx.days.find((d) => d.date === '2026-12-13');
  const day15 = ctx.days.find((d) => d.date === '2026-12-15');
  const day16 = ctx.days.find((d) => d.date === '2026-12-16');

  assert.equal(day12.status, 'intentional_exception');
  assert.match(day12.label, /BEWUSTE UITZONDERING/);
  assert.match(day12.reason, /Vriendenweekend/);

  assert.equal(day13.status, 'intentional_exception');
  assert.equal(day13.reason, 'Kerstborrel');

  assert.equal(day15.status, 'minimal');
  assert.equal(day15.note, 'Grote lunch');

  assert.equal(day16.status, 'wont');
  assert.equal(day16.note, 'Lange werkdag');
  assert.equal(day16.plan, 'Morgen weer strak');
  assert.equal(ctx.activePlan.text, 'Geen lunch meenemen');
  assert.equal(ctx.recentSessions.length, 1);
});
