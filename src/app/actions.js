// Handelingen van de gebruiker: domeinregels toepassen en daarna opslaan via de repository.
// Elke handeling die je ongedaan wilt kunnen maken geeft { undo } terug.
import { addDays, diffDays, eachDay, isValidDate, startOfMonth, startOfWeek } from '../domain/dates.js';
import { SKIP_MAX_DAYS, inSkipWindow, validateSkipDay } from '../domain/skipdays.js';
import { withPlanSkip } from '../domain/planning.js';
import { effectiveDaypart, moveTargets, movesOn } from '../domain/daymoves.js';
import { validateReflection } from '../domain/reflections.js';
import { inAppointmentWindow } from '../domain/appointments.js';
import { monthReviewState, weekReviewState } from '../domain/reviews.js';
import { DEFAULT_GRADUATION_DAYS, PLAN_AHEAD_DAYS } from '../domain/constants.js';
import { clampCounter, counterDoneValue, counterStatus } from '../domain/counter.js';
import { donePartsOf, habitDayparts, hasMultipleDayparts, partsStatus } from '../domain/dayparts.js';
import { sortDayparts } from '../domain/habit.js';
import { cleanReminders } from '../domain/habit-reminders.js';
import { isGrowing } from '../domain/growth.js';
import { canBackfill } from '../domain/rules.js';
import { scheduleAt } from '../domain/schedule.js';
import { cleanCues } from '../domain/automaticity.js';
import { computeUnits } from '../domain/units.js';
import { TRIALS_KEPT, currentTrial, trialOffer, trialStatus, trialsOf } from '../domain/trial.js';
import { doneBetween } from './habit-detail.js';
import { moveHabit } from './ordering.js';

export class RuleError extends Error {
  constructor(code) {
    super(code);
    this.name = 'RuleError';
    this.code = code;
  }
}

// --- check-ins ------------------------------------------------------------------------------

async function restoreCheckIn(repo, habitId, date, previous) {
  if (previous) await repo.setCheckIn({ habitId, date, status: previous.status, note: previous.note, value: previous.value ?? null, parts: previous.parts ?? null });
  else await repo.clearCheckIn(habitId, date);
}

export async function logCheckIn(repo, { habitId, date, status, note = null, value = null, parts = null }, today) {
  if (!canBackfill(date, today)) throw new RuleError('backfill_window');
  const previous = await repo.getCheckIn(habitId, date);
  await repo.setCheckIn({ habitId, date, status, note, value, parts });
  return { undo: () => restoreCheckIn(repo, habitId, date, previous) };
}

/**
 * Teller omhoog of omlaag (bv. +1 glas water). De waarde hoort bij de datum, dus elke dag begint op 0.
 * Op 0 komen we terug bij "niets gelogd"; de status volgt uit het doel (zie domain/counter.js).
 * Geeft { undo, value, status } terug.
 */
export async function adjustCounter(repo, { habit, date, delta }, today) {
  if (!habit.counter) throw new RuleError('not_a_counter');
  if (!canBackfill(date, today)) throw new RuleError('backfill_window');
  const previous = await repo.getCheckIn(habit.id, date);
  const current = previous?.status === 'skipped' ? 0 : (previous?.value ?? (previous ? counterDoneValue(habit.counter) : 0));
  const value = clampCounter(current + delta);
  const status = counterStatus(value, habit.counter);
  if (status === null) await repo.clearCheckIn(habit.id, date);
  else await repo.setCheckIn({ habitId: habit.id, date, status, note: previous?.note ?? null, value });
  return { undo: () => restoreCheckIn(repo, habit.id, date, previous), value, status };
}

/**
 * Eén dagdeel van een habit met meerdere dagdelen afvinken of weer wissen ("tandenpoetsen: ochtend"). De dag is gedaan als alle dagdelen gedaan zijn,
 * daaronder staat hij op 'partial' (zie domain/dayparts.js); op 0 komen we terug bij "niets gelogd".
 * Geeft { undo, parts, status } terug.
 */
export async function togglePart(repo, { habit, date, part }, today) {
  if (!hasMultipleDayparts(habit) || !habitDayparts(habit).includes(part)) throw new RuleError('not_a_part');
  if (!canBackfill(date, today)) throw new RuleError('backfill_window');
  const previous = await repo.getCheckIn(habit.id, date);
  const done = donePartsOf(habit, previous);
  const parts = done.includes(part) ? done.filter((p) => p !== part) : sortDayparts([...done, part]);
  const status = partsStatus(parts.length, habitDayparts(habit).length);
  if (status === null) await repo.clearCheckIn(habit.id, date);
  else await repo.setCheckIn({ habitId: habit.id, date, status, note: previous?.note ?? null, value: parts.length, parts });
  return { undo: () => restoreCheckIn(repo, habit.id, date, previous), parts, status };
}

export async function clearCheckIn(repo, { habitId, date }, today) {
  if (!canBackfill(date, today)) throw new RuleError('backfill_window');
  const previous = await repo.getCheckIn(habitId, date);
  // wie "ga ik niet doen" terugdraait, haalt ook de reden en het plan weg die daarbij hoorden
  const reason = previous?.status === 'wont' ? (await repo.listReasons(habitId)).find((r) => r.date === date) ?? null : null;
  await repo.clearCheckIn(habitId, date);
  if (reason) await repo.clearReason(habitId, date);
  return { undo: async () => { await restoreCheckIn(repo, habitId, date, previous); if (reason) await restoreReason(repo, reason); } };
}

async function restoreReason(repo, reason) {
  await repo.setReason({ habitId: reason.habitId, date: reason.date, reason: reason.reason, note: reason.note ?? null, plan: reason.plan ?? null });
}

/**
 * "Ga ik niet doen": de gebruiker geeft een taak op en zegt waarom (verplicht) en wat er anders moet zodat hij dit niet nog eens hoeft te falen (`plan`, optioneel).
 * Zet een check-in 'wont' op `date`: dat telt als gemist, bij een week- of maandtaak voor de rest van die periode (domain/units.js). De reden en het plan
 * staan bij dezelfde taak en dag in `reasons` en beantwoorden daarmee ook het signaal in "Even kijken". Een notitie die er al stond blijft staan.
 * Geeft { undo } terug.
 */
export async function declineHabit(repo, { habitId, date, reason, note = null, plan = null }, today) {
  if (!canBackfill(date, today)) throw new RuleError('backfill_window');
  const habit = await repo.getHabit(habitId);
  if (!habit) throw new RuleError('habit_missing');
  const previous = await repo.getCheckIn(habitId, date);
  const previousReason = (await repo.listReasons(habitId)).find((r) => r.date === date) ?? null;
  await repo.setReason({ habitId, date, reason, note, plan }); // eerst de reden: een ongeldige reden laat de dag ongemoeid
  // Alleen als er op die dag iets open staat dat kan worden opgegeven (een geplande dag, of een lopende week of maand); anders (bv. een taak die
  // alleen "stil" is op een dag zonder afspraak) blijft het bij de reden en het plan.
  const units = computeUnits({ habit, checkIns: await repo.listCheckIns(habitId), pauses: await repo.listPauses(habitId), today: date });
  if (units.some((u) => (u.status === 'open' || u.status === 'skipped') && u.start <= date && date <= u.end)) await repo.setCheckIn({ habitId, date, status: 'wont', note: previous?.note ?? null });
  return {
    undo: async () => {
      await restoreCheckIn(repo, habitId, date, previous);
      if (previousReason) await restoreReason(repo, previousReason);
      else await repo.clearReason(habitId, date);
    },
  };
}

// --- volgorde van habits -----------------------------------------------------------------------

/** Verplaatst een habit een plek omhoog (-1) of omlaag (+1) binnen de getoonde lijst. */
export async function reorderHabit(repo, { habitId, visibleIds, direction }) {
  const habits = await repo.listHabits();
  const changes = moveHabit({ habits, visibleIds, id: habitId, direction });
  for (const { id, sortOrder } of changes) {
    const habit = habits.find((item) => item.id === id);
    await repo.saveHabit({ ...habit, sortOrder });
  }
  return changes.length;
}

// --- dagplannen -------------------------------------------------------------------------------

export async function planHabit(repo, { habitId, date }, today) {
  const ahead = diffDays(date, today);
  if (ahead < 0 || ahead > PLAN_AHEAD_DAYS) throw new RuleError('plan_window');
  await repo.setDayPlan({ habitId, date });
  return { undo: () => repo.clearDayPlan(habitId, date) };
}

/** Haalt een taak weer van een dag. Een verplaatsing naar een ander dagdeel van die dag gaat mee weg: bij opnieuw inplannen begint hij weer in zijn eigen dagdeel. */
export async function unplanHabit(repo, { habitId, date }) {
  const moves = (await repo.listDayMoves()).filter((move) => move.habitId === habitId && move.date === date);
  await repo.clearDayPlan(habitId, date);
  for (const move of moves) await repo.clearDayMove(habitId, date, move.from);
  return { undo: async () => { await repo.setDayPlan({ habitId, date }); for (const move of moves) await repo.setDayMove(move); } };
}

// --- een taak voor één dag in een ander dagdeel -------------------------------------------------

/**
 * Zet een kaart voor de dag `date` in een ander dagdeel (`part`: het eigen dagdeel van die kaart; `to`: waar hij heen moet). Terug naar het eigen dagdeel
 * (`to === part`) haalt de verplaatsing weg. Kan op de dag zelf, tot BACKFILL_DAYS terug en op dagen die je vooruit kunt plannen.
 * Een dagdeel waar al een ander dagdeel van dezelfde habit staat is niet toegestaan (RuleError 'move_blocked').
 */
export async function moveToDaypart(repo, { habit, date, part, to }, today) {
  const ahead = diffDays(date, today);
  if (ahead > PLAN_AHEAD_DAYS || !(ahead >= 0 || canBackfill(date, today))) throw new RuleError('move_window');
  const dayMoves = await repo.listDayMoves();
  const previous = dayMoves.find((move) => move.habitId === habit.id && move.date === date && move.from === part) ?? null;
  const moves = movesOn(dayMoves, date);
  if (to !== effectiveDaypart(moves, habit.id, part) && !moveTargets(habit, part, moves).includes(to)) throw new RuleError('move_blocked');
  if (to === part) await repo.clearDayMove(habit.id, date, part);
  else await repo.setDayMove({ habitId: habit.id, date, from: part, to });
  return { undo: () => (previous ? repo.setDayMove(previous) : repo.clearDayMove(habit.id, date, part)) };
}

// --- hoe ging de dag ----------------------------------------------------------------------------

/** Bewaart het cijfer en de notitie van een dag (de dag zelf of tot BACKFILL_DAYS terug). Geeft { undo } terug. */
export async function saveDayReflection(repo, { date, score, note = null }, today) {
  if (!canBackfill(date, today)) throw new RuleError('backfill_window');
  const errors = validateReflection({ date, score, note });
  if (errors.length > 0) throw new RuleError('reflection_invalid');
  const previous = (await repo.listDayReflections()).find((r) => r.date === date) ?? null;
  await repo.setDayReflection({ date, score, note });
  return { undo: () => (previous ? repo.setDayReflection({ date, score: previous.score, note: previous.note ?? null }) : repo.clearDayReflection(date)) };
}

export async function clearDayReflection(repo, { date }, today) {
  if (!canBackfill(date, today)) throw new RuleError('backfill_window');
  const previous = (await repo.listDayReflections()).find((r) => r.date === date) ?? null;
  if (!previous) return { undo: async () => {} };
  await repo.clearDayReflection(date);
  return { undo: () => repo.setDayReflection({ date, score: previous.score, note: previous.note ?? null }) };
}

// --- losse afspraken ----------------------------------------------------------------------------
// Een eenmalige herinnering met een datum en een dagdeel (domain/appointments.js). Los van de habits: geen check-ins, punten of prestaties.

/** Zet een afspraak op een dag (vandaag of later). Geeft { appointment, undo } terug. */
export async function addAppointment(repo, { title, date, daypart = 'anytime' }, today) {
  if (isValidDate(date) && !inAppointmentWindow(date, today)) throw new RuleError('appointment_window');
  const appointment = await repo.saveAppointment({ title, date, daypart });
  return { appointment, undo: () => repo.deleteAppointment(appointment.id) };
}

/**
 * Wijzigt de tekst, de dag of het dagdeel. Kiest de gebruiker een andere dag, dan vervalt het afvinken: het is dan weer een open afspraak.
 * Een afspraak die al op een dag uit het verleden stond mag die dag houden (hij schuift dan stil door naar vandaag).
 */
export async function editAppointment(repo, { id, title, date, daypart }, today) {
  const previous = await repo.getAppointment(id);
  if (!previous) throw new RuleError('appointment_missing');
  const moved = date !== previous.date;
  if (moved && isValidDate(date) && !inAppointmentWindow(date, today)) throw new RuleError('appointment_window');
  const appointment = await repo.saveAppointment({ ...previous, title, date, daypart, doneOn: moved ? null : previous.doneOn });
  return { appointment, undo: () => repo.saveAppointment(previous) };
}

/** Een afspraak afvinken (`done: true`, op de dag die je bekijkt) of weer openzetten. */
export async function setAppointmentDone(repo, { id, date, done }, today) {
  if (!canBackfill(date, today)) throw new RuleError('backfill_window');
  const previous = await repo.getAppointment(id);
  if (!previous) throw new RuleError('appointment_missing');
  await repo.saveAppointment({ ...previous, doneOn: done ? date : null });
  return { undo: () => repo.saveAppointment(previous) };
}

export async function removeAppointment(repo, { id }) {
  const previous = await repo.getAppointment(id);
  if (!previous) throw new RuleError('appointment_missing');
  await repo.deleteAppointment(id);
  return { undo: () => repo.saveAppointment(previous) };
}

// --- habit aanmaken en bewerken ---------------------------------------------------------------

const clean = (value) => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed === '' ? null : trimmed;
};

function normalizeSchedule(schedule) {
  return schedule?.type === 'weekdays' ? { ...schedule, weekdays: [...schedule.weekdays].sort((a, b) => a - b) } : schedule;
}

export const sameSchedule = (a, b) => JSON.stringify(normalizeSchedule(a)) === JSON.stringify(normalizeSchedule(b));

/**
 * Zet formulierwaarden om in een habit-record (nog niet gevalideerd of opgeslagen).
 *
 * Nieuwe habit: één schema met ingangsdatum = startdatum.
 * Bestaande habit die nog niet gestart is: startdatum en schema mogen vrij veranderen.
 * Bestaande habit die loopt: een ander schema wordt een NIEUWE versie met ingangsdatum vandaag
 * (domein: geldt voor de hele periode waarin je het wijzigt); de geschiedenis blijft ongemoeid.
 */
export function applyHabitForm({ existing = null, values, today, sortOrder = 0 }) {
  // meerdere dagdelen: alleen bij twee of meer, in de volgorde van de dag; het eerste is ook `daypart`
  const dayparts = Array.isArray(values.dayparts) && new Set(values.dayparts).size > 1 ? sortDayparts([...new Set(values.dayparts)]) : null;
  const reminders = cleanReminders(values.reminders);
  const common = {
    name: String(values.name ?? '').trim(),
    icon: values.icon,
    color: values.color,
    daypart: dayparts ? dayparts[0] : values.daypart,
    cue: clean(values.cue),
    why: clean(values.why),
    minimalVersion: clean(values.minimalVersion),
    counter: values.counter ? { unit: String(values.counter.unit ?? '').trim(), target: values.counter.target ?? null } : null,
  };

  const coachFromForm = (input, existingCoach) => {
    if (input === undefined) return undefined;
    if (input === null) return null;
    const enabled = Boolean(input.enabled);
    const rules = typeof input.rules === 'string' ? input.rules.trim() : '';
    const prev = existingCoach ?? {};
    if (!enabled && !prev.activePlan && (prev.sessions?.length ?? 0) === 0 && rules === '') return null;
    return {
      enabled,
      rules,
      activePlan: prev.activePlan ?? null,
      sessions: prev.sessions ?? [],
      snoozedUntil: prev.snoozedUntil ?? null,
    };
  };
  const nextCoach = coachFromForm(values.coach, existing?.coach);

  if (!existing) {
    return {
      ...common,
      ...(dayparts ? { dayparts } : {}),
      ...(nextCoach ? { coach: nextCoach } : {}),
      ...(reminders ? { reminders } : {}),
      status: 'active',
      startDate: values.startDate,
      endDate: null,
      graduationDays: DEFAULT_GRADUATION_DAYS,
      maintenance: false,
      sortOrder,
      schedules: [{ effectiveFrom: values.startDate, schedule: values.schedule }],
    };
  }

  const next = { ...existing, ...common };
  if (dayparts) next.dayparts = dayparts;
  else delete next.dayparts;
  if (nextCoach !== undefined) {
    if (nextCoach === null) delete next.coach;
    else next.coach = nextCoach;
  }
  if (reminders) next.reminders = reminders;
  else delete next.reminders;
  if (existing.startDate > today) {
    next.startDate = values.startDate;
    next.schedules = [{ effectiveFrom: values.startDate, schedule: values.schedule }];
    return next;
  }
  const kept = existing.schedules.filter((v) => v.effectiveFrom !== today);
  const inForce = scheduleAt(kept, today);
  next.schedules = sameSchedule(inForce, values.schedule) ? kept : [...kept, { effectiveFrom: today, schedule: values.schedule }];
  return next;
}

// --- ingeburgerd, automatisme, review ------------------------------------------------------------

/** De gebruiker bevestigt: deze habit is van mij. Alleen voor lopende habits. */
export async function graduateHabit(repo, habit, today) {
  if (habit.status !== 'active') throw new RuleError('not_active');
  if (isGrowing(habit)) throw new RuleError('growing'); // een habit die uitbouwt wordt pas ingeburgerd als het uitbouwen af is
  return repo.saveHabit({ ...habit, status: 'graduated', graduatedAt: today, maintenance: false });
}

/** Ingeburgerd maar toch blijven volgen ("onderhoud"). */
export async function setMaintenance(repo, habit, maintenance) {
  if (habit.status !== 'graduated') throw new RuleError('not_graduated');
  return repo.saveHabit({ ...habit, maintenance: Boolean(maintenance) });
}

/** Automatisme-cijfer (1–5) voor de huidige week; opnieuw geven overschrijft het cijfer en laat wat er hielp (`cues`) staan, tenzij je dat meegeeft. */
export async function rateAutomaticity(repo, { habitId, score, cues }, today) {
  return repo.setRating({ habitId, weekStart: startOfWeek(today), score, ...(cues === undefined ? {} : { cues: cleanCues(cues) }) });
}

/** Wat hielp er bij het cijfer van deze week (zie domain/automaticity.js)? Er moet al een cijfer zijn. */
export async function rateCues(repo, { habitId, cues }, today) {
  const weekStart = startOfWeek(today);
  const rating = (await repo.listRatings(habitId)).find((r) => r.weekStart === weekStart);
  if (!rating) throw new RuleError('not_rated');
  return repo.setRating({ habitId, weekStart, score: rating.score, cues: cleanCues(cues) });
}

// --- de proef "zonder app" (domain/trial.js) -----------------------------------------------------

/**
 * Begint een proef: de eerstvolgende hele week of maand doet de app niets voor deze taak (geen kaartje, geen herinnering, niet in Plan je week).
 * Wat al ingepland stond voor die dagen vervalt. Kan alleen als trialOffer 'available' zegt. `now` is de lokale muurtijd ('YYYY-MM-DDTHH:MM').
 */
export async function startTrial(repo, { habitId }, today, now) {
  const habit = await repo.getHabit(habitId);
  if (!habit) throw new RuleError('trial_inactive');
  const offer = trialOffer({ habit, ratings: await repo.listRatings(habitId), today, now });
  if (offer.state !== 'available') throw new RuleError(`trial_${offer.state}`);
  const { start, end } = offer.range;
  for (const plan of (await repo.listDayPlans()).filter((p) => p.habitId === habitId && p.date >= start && p.date <= end)) await repo.clearDayPlan(habitId, plan.date);
  const trial = { period: offer.period, start, end, result: null, answeredOn: null };
  return repo.saveHabit({ ...habit, trials: [...trialsOf(habit), trial].slice(-TRIALS_KEPT) });
}

/** Stopt een proef die nog loopt of nog moet beginnen: de app helpt weer, zonder wachttijd. */
export async function cancelTrial(repo, { habitId }, today, now) {
  const habit = await repo.getHabit(habitId);
  const trial = habit ? currentTrial(habit, today, now) : null;
  if (!trial) return null;
  return repo.saveHabit({ ...habit, trials: trialsOf(habit).filter((t) => t !== trial && t.start !== trial.start) });
}

/**
 * Het antwoord in de review: gelukt of niet. Alleen zolang de review van die week of maand open staat. "Gelukt" kan alleen als de taak in die
 * periode ook is afgevinkt (anders is er niets om te beoordelen). "Mislukt" zet de wachttijd in (zie trialCooldownUntil): de app helpt weer.
 */
export async function answerTrial(repo, { habitId, start, passed }, today, now) {
  const habit = await repo.getHabit(habitId);
  const trial = habit ? trialsOf(habit).find((t) => t.start === start && !t.result) : null;
  if (!trial || trialStatus(trial, today, now) !== 'answer') throw new RuleError('trial_closed');
  if (passed && doneBetween(await repo.listCheckIns(habitId), trial.start, trial.end) === 0) throw new RuleError('trial_not_done');
  const answered = { ...trial, result: passed ? 'passed' : 'failed', answeredOn: today };
  return repo.saveHabit({ ...habit, trials: trialsOf(habit).map((t) => (t === trial ? answered : t)) });
}

/**
 * Waarom een taak bleef liggen (domain/attention.js): één reactie per taak per dag. De reactie dekt de signalen die tot en met
 * vandaag begonnen, dus het signaal verdwijnt uit Vandaag en de melding tot er een nieuw komt.
 */
export async function recordReason(repo, { habitId, reason, note = null }, today) {
  return repo.setReason({ habitId, date: today, reason, note });
}

/**
 * Review van de week waarin `date` valt (opnieuw opslaan overschrijft). Alleen zolang de review open staat: vrijdag 00:00 tot maandag 12:00
 * (domain/reviews.js). `now` is de lokale muurtijd, 'YYYY-MM-DDTHH:MM' (localNow).
 */
export async function saveWeeklyReview(repo, { wentWell, wentBad }, date, now) {
  const weekStart = startOfWeek(date);
  const state = weekReviewState(weekStart, now);
  if (state !== 'open') throw new RuleError(state === 'before' ? 'review_locked' : 'review_closed');
  return repo.saveReview({ weekStart, wentWell, wentBad });
}

/** Review van de maand waarin `date` valt: open van de 25e tot de 2e van de volgende maand om 12:00. */
export async function saveMonthlyReview(repo, { adjust }, date, now) {
  const monthStart = startOfMonth(date);
  const state = monthReviewState(monthStart, now);
  if (state !== 'open') throw new RuleError(state === 'before' ? 'review_locked' : 'review_closed');
  return repo.saveMonthReview({ monthStart, adjust });
}

/** De eenmalige maandtaak afvinken. Geeft { undo } terug. */
export async function completeMonthTask(repo, { monthStart }, today) {
  await repo.setMonthTaskApplied({ monthStart, date: today });
  return { undo: () => repo.setMonthTaskApplied({ monthStart, date: null }) };
}

/**
 * "Niet in deze week" bij Plan je week: de herinnering "Nog n taken om in te plannen" en "Verdeel voor mij" slaan deze taak over, voor de
 * kalenderweek waarin `today` valt (bij een dag in de volgende week: de maandag van die week, zie planningStart). De keuzes voor andere weken blijven
 * staan. Bijvoorbeeld voor een taak die je later in de maand wilt doen. De afspraak zelf blijft zoals hij was. `skipped: false` zet het weer terug.
 */
export async function setPlanSkip(repo, { habitId, skipped }, today) {
  const habit = await repo.getHabit(habitId);
  if (!habit) return null;
  return repo.saveHabit(withPlanSkip(habit, startOfWeek(today), skipped));
}

// --- een dag overslaan -------------------------------------------------------------------------
// Voor al je habits tegelijk, met een verplichte reden (docs/DAG-OVERSLAAN.md). Anders dan pauzeren is het voor losse dagen, ook terug in de tijd.

const skipDayOf = async (repo, date) => (await repo.listSkipDays()).find((d) => d.date === date) ?? null;

async function restoreSkipDay(repo, date, previous) {
  if (previous) await repo.setSkipDay({ date, reason: previous.reason, note: previous.note ?? null });
  else await repo.clearSkipDay(date);
}

/**
 * Slaat de dagen `from` t/m `to` over (standaard één dag) met `reason` (verplicht; bij 'other' ook `note`). Een dag die al was overgeslagen krijgt de
 * nieuwe reden. Wat je op zo'n dag al had afgevinkt blijft gedaan. Geeft { undo, days } terug.
 */
export async function skipDays(repo, { from, to = from, reason, note = null }, today) {
  if (validateSkipDay({ date: from, reason, note }).length > 0 || !isValidDate(to) || to < from) throw new RuleError('skip_invalid');
  if (diffDays(to, from) + 1 > SKIP_MAX_DAYS) throw new RuleError('skip_range');
  const dates = eachDay(from, to);
  if (!dates.every((date) => inSkipWindow(date, today))) throw new RuleError('skip_window');
  const previous = new Map();
  for (const date of dates) previous.set(date, await skipDayOf(repo, date));
  for (const date of dates) await repo.setSkipDay({ date, reason, note });
  return { days: dates.length, undo: async () => { for (const date of dates) await restoreSkipDay(repo, date, previous.get(date)); } };
}

/** Een overgeslagen dag weer laten meetellen. */
export async function unskipDay(repo, { date }) {
  const previous = await skipDayOf(repo, date);
  if (!previous) return { undo: async () => {} };
  await repo.clearSkipDay(date);
  return { undo: () => restoreSkipDay(repo, date, previous) };
}

// --- pauzeren, archiveren -----------------------------------------------------------------------

const openPause = async (repo, habitId) => (await repo.listPauses(habitId)).find((p) => p.to == null);

export async function pauseHabit(repo, habitId, today) {
  return (await openPause(repo, habitId)) ?? repo.addPause({ habitId, from: today });
}

export async function resumeHabit(repo, habitId, today) {
  const pause = await openPause(repo, habitId);
  if (!pause) return;
  const to = addDays(today, -1);
  if (to < pause.from) await repo.removePause(pause.id);
  else await repo.updatePause(pause.id, { to });
}

const isActive = (habit) => habit.status === 'active';

export async function pauseAll(repo, today) {
  for (const habit of (await repo.listHabits()).filter(isActive)) await pauseHabit(repo, habit.id, today);
}

export async function resumeAll(repo, today) {
  for (const habit of (await repo.listHabits()).filter(isActive)) await resumeHabit(repo, habit.id, today);
}

export async function archiveHabit(repo, habit, today) {
  return repo.saveHabit({ ...habit, status: 'archived', endDate: today });
}

/** Terug uit het archief: de archieftijd telt als gepauzeerd, niet als gemist. */
export async function unarchiveHabit(repo, habit, today) {
  if (habit.endDate) {
    const from = addDays(habit.endDate, 1);
    const to = addDays(today, -1);
    if (from <= to) await repo.addPause({ habitId: habit.id, from, to });
  }
  return repo.saveHabit({ ...habit, status: 'active', endDate: null });
}
