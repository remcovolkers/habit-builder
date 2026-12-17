// Habit-coach (docs/HABIT-COACH.md): eigen afspraken, verslappingsdetectie, actieplan en context voor Gemini. Puur.
//
// habit.coach = null | {
//   enabled:      boolean,
//   rules:        string (0..COACH_RULES_MAX), eigen afspraak in gewone taal,
//   activePlan:   null | {
//     text:       string (1..COACH_PLAN_MAX),
//     createdOn:  'YYYY-MM-DD',
//     status:     'active' | 'done' | 'dismissed',
//     outcome?:   'worked' | 'partly' | 'did_not_work' | null,
//     resolvedOn?: 'YYYY-MM-DD' | null,
//   },
//   sessions:     [{ date, trigger, summary, planText? }], hoogstens COACH_SESSIONS_MAX (oudste eerst),
//   snoozedUntil: null | 'YYYY-MM-DD',
// }
import { addDays, diffDays, eachDay, isValidDate } from './dates.js';
import { isTracked } from './rules.js';
import { isOnTrial } from './trial.js';
import { computeUnits, isClosed } from './units.js';
import { scheduleAt } from './schedule.js';

export const COACH_RULES_MAX = 400;
export const COACH_PLAN_MAX = 200;
export const COACH_SUMMARY_MAX = 240;
export const COACH_SESSIONS_MAX = 5;
export const COACH_LOOKBACK_UNITS = 7;
export const COACH_WEAK_THRESHOLD = 2;
export const COACH_SILENT_THRESHOLD = 2;
export const COACH_CONTEXT_DAYS = 14;
export const COACH_PLAN_VISIBLE_DAYS = 3;
export const COACH_COOLDOWN_DAYS = 2;
export const COACH_SNOOZE_DAYS = 2;
export const COACH_MAX_TURNS = 8;

export const COACH_PLAN_STATUSES = Object.freeze(['active', 'done', 'dismissed']);
export const COACH_PLAN_OUTCOMES = Object.freeze(['worked', 'partly', 'did_not_work']);
export const COACH_TRIGGERS = Object.freeze(['manual', 'wont', 'slipping', 'silent']);

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Staat de coach aan voor deze habit? */
export const isCoached = (habit) => habit?.coach?.enabled === true;

/** Geeft [{ field, code }]; leeg = geldig. */
export function validateCoach(coach) {
  if (coach == null) return [];
  if (!plain(coach)) return [{ field: 'coach', code: 'invalid' }];
  const errors = [];
  const bad = (field, code = 'invalid') => errors.push({ field: `coach.${field}`, code });

  if (typeof coach.enabled !== 'boolean') bad('enabled');
  if (coach.rules != null) {
    if (typeof coach.rules !== 'string') bad('rules');
    else if (coach.rules.length > COACH_RULES_MAX) bad('rules', 'too_long');
  }
  if (coach.snoozedUntil != null && !isValidDate(coach.snoozedUntil)) bad('snoozedUntil');

  if (coach.activePlan != null) {
    const p = coach.activePlan;
    if (!plain(p)) bad('activePlan');
    else {
      const text = typeof p.text === 'string' ? p.text.trim() : '';
      if (text === '') bad('activePlan', 'required');
      else if (text.length > COACH_PLAN_MAX) bad('activePlan', 'too_long');
      if (!isValidDate(p.createdOn)) bad('activePlan');
      if (!COACH_PLAN_STATUSES.includes(p.status)) bad('activePlan');
      if (p.outcome != null && !COACH_PLAN_OUTCOMES.includes(p.outcome)) bad('activePlan');
      if (p.resolvedOn != null && !isValidDate(p.resolvedOn)) bad('activePlan');
    }
  }

  if (coach.sessions != null) {
    if (!Array.isArray(coach.sessions) || coach.sessions.length > COACH_SESSIONS_MAX) bad('sessions');
    else {
      for (const s of coach.sessions) {
        const ok = plain(s)
          && isValidDate(s.date)
          && COACH_TRIGGERS.includes(s.trigger)
          && typeof s.summary === 'string'
          && s.summary.trim() !== ''
          && s.summary.length <= COACH_SUMMARY_MAX
          && (s.planText == null || (typeof s.planText === 'string' && s.planText.length <= COACH_PLAN_MAX));
        if (!ok) { bad('sessions'); break; }
      }
    }
  }

  return errors;
}

/** Actief actieplan op de kaart van Vandaag: alleen zichtbaar de eerste COACH_PLAN_VISIBLE_DAYS dagen (dooft daarna rustig uit op Vandaag). */
export function activePlanForToday(habit, today) {
  if (!isCoached(habit)) return null;
  const plan = habit.coach.activePlan;
  if (!plan || plan.status !== 'active') return null;
  const age = diffDays(today, plan.createdOn);
  if (age < 0 || age >= COACH_PLAN_VISIBLE_DAYS) return null;
  return { ...plan, ageDays: age };
}

/** Actief actieplan op de detailpagina: blijft zichtbaar en afvinkbaar ook nadat hij op Vandaag is uitgedoofd. */
export function activePlanForDetail(habit, today) {
  if (!isCoached(habit)) return null;
  const plan = habit.coach.activePlan;
  if (!plan || plan.status !== 'active') return null;
  const age = diffDays(today, plan.createdOn);
  return { ...plan, ageDays: age, fadedOnToday: age >= COACH_PLAN_VISIBLE_DAYS };
}

/** Is er een open actieplan van minstens 1 dag oud om even op terug te koppelen ("Werkte je vorige plan?")? */
export function needsPlanFeedback(habit, today) {
  const plan = activePlanForDetail(habit, today);
  return plan !== null && plan.ageDays >= 1;
}

/** Voegt `skipDays` samen met `pauses` zodat de domeinlaag ook zonder afgeleide pauzes uit repo.snapshot() elke overgeslagen dag ontziet. */
function mergedPauses(habitId, pauses = [], skipDays = []) {
  const out = [...pauses];
  for (const day of skipDays) {
    if (day?.date && !out.some((p) => day.date >= p.from && (p.to == null || day.date <= p.to))) {
      out.push({ habitId, from: day.date, to: day.date, derived: true });
    }
  }
  return out;
}

/** Is `date` een bewuste uitzondering (overgeslagen dag, gepauzeerd, of deze taak bewust overgeslagen)? Op zo'n dag blijft de coach altijd stil. */
export function isRestDay({ habit, checkIns = [], pauses = [], skipDays = [], today }) {
  if (skipDays.some((d) => d.date === today)) return true;
  if (pauses.some((p) => today >= p.from && (p.to == null || today <= p.to))) return true;
  if (checkIns.some((c) => c.habitId === habit.id && c.date === today && c.status === 'skipped')) return true;
  return false;
}

/** Nieuwste datum waarop de gebruiker een coach-sessie afrondde of een actieplan vastlegde. */
function lastCoachActionDate(coach) {
  let latest = null;
  const take = (date) => { if (date && (latest === null || date > latest)) latest = date; };
  for (const s of coach.sessions ?? []) take(s.date);
  if (coach.activePlan?.createdOn) take(coach.activePlan.createdOn);
  return latest;
}

/**
 * Bepaalt of de coach vandaag proactief aandacht vraagt voor deze habit.
 * Geeft null of { kind: 'wont'|'silent'|'slipping', since, weakCount, activeCount?, streak?, counts, reason? }.
 *
 * Harde regels (docs/HABIT-COACH.md):
 * - Bewuste uitzonderingen (`skipDays`, `pauses`, `skipped`) tellen nooit als zwak en houden de coach op die dag altijd stil.
 * - `minimal` (geschoven/wankel), `missed` en `wont` tellen als zwak signaal.
 * - Trigger: direct bij `wont` vandaag of gisteren, ≥ 2 opeenvolgende gemiste/stille eenheden (`silent`), of ≥ 2 zwakke eenheden in de laatste 7 actieve eenheden (`slipping`).
 */
export function coachSignal({ habit, checkIns = [], pauses = [], skipDays = [], reasons = [], today }) {
  if (!isCoached(habit)) return null;
  if (!isTracked(habit, today)) return null;
  if (isOnTrial(habit, today)) return null;

  const habitCheckIns = checkIns.filter((c) => c.habitId === habit.id);
  const habitPauses = mergedPauses(habit.id, pauses.filter((p) => p.habitId === habit.id), skipDays);
  if (isRestDay({ habit, checkIns: habitCheckIns, pauses: habitPauses, skipDays, today })) return null;

  const coach = habit.coach;
  if (coach.snoozedUntil && today <= coach.snoozedUntil) return null;

  const lastActedOn = lastCoachActionDate(coach);
  const byDate = new Map(habitCheckIns.map((c) => [c.date, c]));
  const reasonOn = (date) => reasons.find((r) => r.habitId === habit.id && r.date === date) ?? null;

  // 1. Direct bij "Ga ik niet doen" vandaag of gisteren (als er daarna nog geen coach-actie was)
  const yesterday = addDays(today, -1);
  const recentWont = habitCheckIns
    .filter((c) => c.status === 'wont' && c.date >= yesterday && c.date <= today)
    .map((c) => c.date)
    .sort()
    .at(-1) ?? null;
  if (recentWont && (lastActedOn === null || recentWont > lastActedOn)) {
    const r = reasonOn(recentWont);
    return {
      kind: 'wont',
      since: recentWont,
      date: recentWont,
      weakCount: 1,
      counts: { minimal: 0, missed: 0, wont: 1 },
      reason: r ? { reason: r.reason, note: r.note ?? null, plan: r.plan ?? null } : null,
    };
  }

  // 2. Actieve gesloten eenheden (zonder pauzes en zonder bewuste skips)
  const units = computeUnits({ habit, checkIns: habitCheckIns, pauses: habitPauses, today });
  const activeClosed = units.filter((u) => isClosed(u));
  if (activeClosed.length === 0) return null;

  const classify = (unit) => {
    if (unit.status === 'minimal') return 'minimal';
    if (unit.status === 'missed') {
      if (unit.givenUp || byDate.get(unit.end)?.status === 'wont') return 'wont';
      return 'missed';
    }
    return 'done';
  };

  const recent = activeClosed.slice(-COACH_LOOKBACK_UNITS);
  const counts = { minimal: 0, missed: 0, wont: 0 };
  const weakUnits = [];
  for (const unit of recent) {
    const kind = classify(unit);
    if (kind !== 'done') {
      counts[kind] += 1;
      weakUnits.push({ unit, kind });
    }
  }
  if (weakUnits.length === 0) return null;

  // Achter elkaar gemist/stil (zonder check-in en zonder 'wont')
  let silentStreak = 0;
  for (let i = activeClosed.length - 1; i >= 0; i--) {
    if (classify(activeClosed[i]) === 'missed') silentStreak += 1;
    else break;
  }

  const latestWeakDate = weakUnits.at(-1).unit.end;
  // Cooldown: stil zolang er na de laatste sessie/plan geen nieuwe zwakke dag is bijgekomen, en minstens COACH_COOLDOWN_DAYS rust
  if (lastActedOn !== null && (latestWeakDate <= lastActedOn || diffDays(today, lastActedOn) < COACH_COOLDOWN_DAYS)) {
    return null;
  }

  if (silentStreak >= COACH_SILENT_THRESHOLD) {
    return { kind: 'silent', since: latestWeakDate, streak: silentStreak, weakCount: weakUnits.length, activeCount: recent.length, counts };
  }
  if (weakUnits.length >= COACH_WEAK_THRESHOLD) {
    return { kind: 'slipping', since: latestWeakDate, weakCount: weakUnits.length, activeCount: recent.length, counts };
  }
  return null;
}

const SKIP_LABELS = Object.freeze({
  away: 'Van huis weg',
  sick: 'Ziek',
  event: 'Bijzondere of drukke dag',
  other: 'Bewuste uitzondering',
});

const WONT_LABELS = Object.freeze({
  no_time: 'Geen tijd',
  no_money: 'Geen geld',
  forgot: 'Vergeten',
  no_motivation: 'Geen zin of motivatie',
  busy_sick: 'Druk of ziek',
  wrong_rhythm: 'Ritme klopt niet',
  other: 'Anders',
});

function scheduleSummary(habit, today) {
  const sched = scheduleAt(habit.schedules ?? [], today) ?? habit.schedules?.[0]?.schedule;
  if (!sched) return '';
  if (sched.type === 'weekdays') return sched.weekdays.length === 7 ? 'Elke dag' : `${sched.weekdays.length} vaste dagen per week`;
  if (sched.type === 'times_per_period') return `${sched.count}× per ${sched.period === 'week' ? 'week' : 'maand'}`;
  if (sched.type === 'day_of_month') return `Dag ${sched.day} van de maand`;
  return '';
}

/**
 * Compacte, privacy-minimale context over de laatste 14 dagen voor de Gemini Edge Function.
 * Markeert `skipDays`, `pauses` en per-taak `skipped` expliciet als BEWUSTE UITZONDERING zodat de coach er nooit over klaagt.
 */
export function buildCoachContext({ habit, checkIns = [], pauses = [], skipDays = [], reasons = [], signal = null, today, days = COACH_CONTEXT_DAYS }) {
  const from = addDays(today, -(days - 1));
  const habitCheckIns = checkIns.filter((c) => c.habitId === habit.id);
  const habitPauses = mergedPauses(habit.id, pauses.filter((p) => p.habitId === habit.id), skipDays);
  const byDate = new Map(habitCheckIns.map((c) => [c.date, c]));
  const skipDayByDate = new Map(skipDays.map((d) => [d.date, d]));
  const reasonByDate = new Map(reasons.filter((r) => r.habitId === habit.id).map((r) => [r.date, r]));

  const units = computeUnits({ habit, checkIns: habitCheckIns, pauses: habitPauses, today });
  const dayUnitByDate = new Map(units.filter((u) => u.kind === 'day').map((u) => [u.start, u]));

  const history = [];
  for (const date of eachDay(from, today)) {
    if (date < habit.startDate) continue;
    const ci = byDate.get(date) ?? null;
    const skipDay = skipDayByDate.get(date) ?? null;
    const paused = habitPauses.some((p) => date >= p.from && (p.to == null || date <= p.to));
    const unit = dayUnitByDate.get(date) ?? null;

    if (ci?.status === 'done') {
      history.push({ date, status: 'done', ...(ci.note ? { note: ci.note } : {}) });
    } else if (ci?.status === 'minimal') {
      history.push({ date, status: 'minimal', label: 'wankel/geschoven', ...(ci.note ? { note: ci.note } : {}) });
    } else if (ci?.status === 'wont') {
      const r = reasonByDate.get(date) ?? null;
      history.push({
        date,
        status: 'wont',
        label: 'opgegeven (ga ik niet doen)',
        ...(r ? { reason: WONT_LABELS[r.reason] ?? r.reason } : {}),
        ...(r?.note ? { note: r.note } : ci.note ? { note: ci.note } : {}),
        ...(r?.plan ? { plan: r.plan } : {}),
      });
    } else if (skipDay) {
      const reasonText = [SKIP_LABELS[skipDay.reason] ?? skipDay.reason, skipDay.note].filter(Boolean).join(': ');
      history.push({ date, status: 'intentional_exception', label: 'BEWUSTE UITZONDERING (niet bekritiseren)', reason: reasonText });
    } else if (ci?.status === 'skipped') {
      history.push({
        date,
        status: 'intentional_exception',
        label: 'BEWUSTE UITZONDERING (niet bekritiseren)',
        reason: ci.note || 'Bewust overgeslagen',
      });
    } else if (paused) {
      history.push({ date, status: 'intentional_exception', label: 'BEWUSTE UITZONDERING (gepauzeerd, niet bekritiseren)', reason: 'Gepauzeerd' });
    } else if (unit?.status === 'missed') {
      history.push({ date, status: 'missed', label: 'gemist / stil' });
    } else if (date === today && unit?.status === 'open') {
      history.push({ date, status: 'open', label: 'vandaag nog open' });
    }
  }

  const coach = habit.coach ?? {};
  return {
    today,
    habitName: habit.name,
    schedule: scheduleSummary(habit, today),
    rules: coach.rules ?? '',
    why: habit.why ?? null,
    cue: habit.cue ?? null,
    minimalVersion: habit.minimalVersion ?? null,
    trigger: signal
      ? { kind: signal.kind, weakCount: signal.weakCount, streak: signal.streak ?? null, reason: signal.reason ?? null }
      : { kind: 'manual' },
    activePlan: coach.activePlan ? {
      text: coach.activePlan.text,
      createdOn: coach.activePlan.createdOn,
      status: coach.activePlan.status,
      outcome: coach.activePlan.outcome ?? null,
    } : null,
    recentSessions: (coach.sessions ?? []).slice(-COACH_SESSIONS_MAX).map((s) => ({
      date: s.date,
      trigger: s.trigger,
      summary: s.summary,
      ...(s.planText ? { planText: s.planText } : {}),
    })),
    days: history,
  };
}
