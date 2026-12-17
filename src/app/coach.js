// Habit-coach: handelingen op de habit en overzichten voor schermen en meldingen (docs/HABIT-COACH.md). Puur.
// Elke schrijfactie geeft { habit, undo } terug, zodat het scherm "Ongedaan maken" kan tonen.
import { addDays } from '../domain/dates.js';
import {
  COACH_PLAN_MAX,
  COACH_PLAN_OUTCOMES,
  COACH_PLAN_STATUSES,
  COACH_RULES_MAX,
  COACH_SESSIONS_MAX,
  COACH_SNOOZE_DAYS,
  COACH_SUMMARY_MAX,
  COACH_TRIGGERS,
  activePlanForDetail,
  activePlanForToday,
  buildCoachContext,
  coachSignal,
  isCoached,
  isRestDay,
  needsPlanFeedback,
} from '../domain/coach.js';
import { RuleError } from './actions.js';

const clean = (value, max) => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed === '' ? null : trimmed.slice(0, max);
};

/**
 * Stelt coaching in op een habit (aan/uit + eigen afspraaktekst).
 * Behoudt bestaande `activePlan`, `sessions` en `snoozedUntil` wanneer je regels bijwerkt of even aan/uit zet.
 */
export async function saveCoachSettings(repo, { habit, enabled, rules = '' }) {
  const previous = habit;
  const text = typeof rules === 'string' ? rules.trim() : '';
  if (text.length > COACH_RULES_MAX) throw new RuleError('coach_rules_too_long');
  const existing = habit.coach ?? {};
  const nextCoach = enabled
    ? {
      enabled: true,
      rules: text,
      activePlan: existing.activePlan ?? null,
      sessions: existing.sessions ?? [],
      snoozedUntil: existing.snoozedUntil ?? null,
    }
    : (existing.activePlan || (existing.sessions?.length ?? 0) > 0 || text !== ''
      ? { ...existing, enabled: false, rules: text }
      : null);
  const next = nextCoach === null ? (() => { const { coach, ...rest } = habit; return rest; })() : { ...habit, coach: nextCoach };
  const saved = await repo.saveHabit(next);
  return { habit: saved, undo: () => repo.saveHabit(previous) };
}

/**
 * Slaat de uitkomst van een coach-sessie (of een handmatig offline actieplan) op:
 * - optioneel `planText`: wordt het nieuwe actieve actieplan (zichtbaar op Vandaag voor 3 dagen en op de detailpagina);
 * - optioneel `summary`: compacte 1-zins samenvatting, bewaard tot maximaal COACH_SESSIONS_MAX (5);
 * - wist een lopende snooze zodat de cyclus weer schoon staat.
 */
export async function saveCoachOutcome(repo, { habit, planText = null, summary = null, trigger = 'manual' }, today) {
  if (!isCoached(habit)) throw new RuleError('not_coached');
  const plan = clean(planText, COACH_PLAN_MAX);
  const sum = clean(summary, COACH_SUMMARY_MAX);
  if (!plan && !sum) throw new RuleError('coach_empty');
  const kind = COACH_TRIGGERS.includes(trigger) ? trigger : 'manual';
  const previous = habit;
  const existing = habit.coach;

  const activePlan = plan
    ? { text: plan, createdOn: today, status: 'active', outcome: null, resolvedOn: null }
    : existing.activePlan ?? null;
  const sessions = sum
    ? [...(existing.sessions ?? []), { date: today, trigger: kind, summary: sum, ...(plan ? { planText: plan } : {}) }].slice(-COACH_SESSIONS_MAX)
    : existing.sessions ?? [];

  const saved = await repo.saveHabit({
    ...habit,
    coach: { ...existing, activePlan, sessions, snoozedUntil: null },
  });
  return { habit: saved, undo: () => repo.saveHabit(previous) };
}

/**
 * Rondt het actieve actieplan af ('done' met optionele uitkomst 'worked'|'partly'|'did_not_work') of zet het weg ('dismissed').
 */
export async function resolveCoachPlan(repo, { habit, status = 'done', outcome = null }, today) {
  if (!isCoached(habit) || !habit.coach.activePlan) throw new RuleError('no_active_plan');
  if (!COACH_PLAN_STATUSES.includes(status) || status === 'active') throw new RuleError('plan_status_invalid');
  const validOutcome = outcome != null && COACH_PLAN_OUTCOMES.includes(outcome) ? outcome : null;
  const previous = habit;
  const saved = await repo.saveHabit({
    ...habit,
    coach: {
      ...habit.coach,
      activePlan: { ...habit.coach.activePlan, status, outcome: validOutcome, resolvedOn: today },
    },
  });
  return { habit: saved, undo: () => repo.saveHabit(previous) };
}

/** Drukt een open coach-signaal COACH_SNOOZE_DAYS dagen weg ("Later"). */
export async function snoozeCoach(repo, { habit }, today) {
  if (!isCoached(habit)) throw new RuleError('not_coached');
  const previous = habit;
  const saved = await repo.saveHabit({
    ...habit,
    coach: { ...habit.coach, snoozedUntil: addDays(today, COACH_SNOOZE_DAYS) },
  });
  return { habit: saved, undo: () => repo.saveHabit(previous) };
}

/** Alles wat de detailpagina en het coach-blad voor één habit nodig hebben. */
export function coachSummaryForHabit({ habit, checkIns = [], pauses = [], skipDays = [], reasons = [], today }) {
  if (!isCoached(habit)) return null;
  const signal = coachSignal({ habit, checkIns, pauses, skipDays, reasons, today });
  const restDay = isRestDay({ habit, checkIns, pauses, skipDays, today });
  return {
    enabled: true,
    rules: habit.coach.rules ?? '',
    signal,
    restDay,
    activePlanToday: activePlanForToday(habit, today),
    activePlanDetail: activePlanForDetail(habit, today),
    lastPlan: habit.coach.activePlan ?? null,
    needsFeedback: needsPlanFeedback(habit, today),
    sessions: [...(habit.coach.sessions ?? [])].reverse(),
    context: () => buildCoachContext({ habit, checkIns, pauses, skipDays, reasons, signal, today }),
  };
}

/**
 * Hoeveel gecoachte habits op `date` een open verslappingssignaal hebben (voor het 9e getal in reminder.js).
 * Is `date` een overgeslagen dag (`skipDays`) of is een taak die dag bewust overgeslagen/gepauzeerd, dan telt hij niet mee (altijd 0 op een skipDay).
 */
export function coachDueOn({ snapshot, date, prepared = null }) {
  const skipDays = snapshot.skipDays ?? [];
  if (skipDays.some((d) => d.date === date)) return 0;
  const reasons = snapshot.reasons ?? [];
  const bundles = prepared?.bundles ?? snapshot.habits.map((habit) => ({
    habit,
    checkIns: (snapshot.checkIns ?? []).filter((c) => c.habitId === habit.id),
    pauses: (snapshot.pauses ?? []).filter((p) => p.habitId === habit.id),
  }));
  let count = 0;
  for (const { habit, checkIns, pauses } of bundles) {
    if (!isCoached(habit)) continue;
    if (coachSignal({ habit, checkIns, pauses, skipDays, reasons, today: date }) !== null) count += 1;
  }
  return count;
}
