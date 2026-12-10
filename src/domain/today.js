// Het Vandaag-scherm en de stapel (PLAN §4.6, F10–F12), afgeleid uit check-ins en dagplannen.
// Niets wordt gemuteerd: een plan van gisteren zonder check-in valt vanzelf terug in de stapel.
import { computeUnits } from './units.js';
import { neededInWindow } from './planning.js';
import { isTracked } from './rules.js';
import { addDays } from './dates.js';
import { BACKFILL_DAYS } from './constants.js';

const counts = (status) => status === 'done' || status === 'minimal';

/**
 * bundles:  [{ habit, checkIns, pauses }]
 * dayPlans: [{ habitId, date }]  — flexibele habits die de gebruiker voor een dag heeft meegenomen
 *
 * Geeft:
 *   scheduled – vaste weekdagen van vandaag en dag-van-de-maand-eenheden die open staan (of vandaag zijn gelogd)
 *   planned   – flexibele habits die vandaag zijn meegenomen of vandaag al zijn gelogd
 *   pool      – de stapel: flexibele habits van de lopende week/maand die niet vandaag zijn ingepland. Elke kaart weet ook op welke andere dagen hij al
 *               is ingepland (plannedDates: vanaf de echte vandaag, in dezelfde week of maand, zonder gelogde dag) en hoeveel keren er dan nog
 *               zonder dag zijn (missingToPlan); alles gedekt = covered (dag-view.js)
 * Doorschuiven (`carry`, alleen op de echte vandaag): een vaste-dagtaak waarvan de laatste geplande dag is gemist staat er ook, met `carriedFrom` (de gemiste dag).
 * Eén kaart per habit: valt vandaag zelf ook op een geplande dag, dan komt de taak gewoon terug en is er niets door te schuiven (geen tweede kaart, geen label). Staat de taak
 * vandaag niet gepland, dan is de kaart `carriedOnly` en weet hij zijn `carriedFrom`. Het gat zelf blijft in de voortgang staan (units, heatmap, punten): doorschuiven is alleen een rustige herinnering.
 * Volgorde = volgorde van `bundles`; sorteren is aan de UI.
 */
export function buildToday({ bundles, dayPlans = [], today, now = today, carry = true }) {
  const scheduled = [];
  const planned = [];
  const pool = [];

  for (const { habit, checkIns = [], pauses = [] } of bundles) {
    if (!isTracked(habit, today)) continue;

    let loggedToday;
    let valueToday = null;
    let partsToday = null;
    let noteToday = null;
    for (const c of checkIns) {
      if (c.date === today) {
        loggedToday = c.status;
        valueToday = c.value ?? null;
        partsToday = c.parts ?? null;
        noteToday = c.note ?? null;
      }
    }
    const pausedToday = pauses.some((p) => today >= p.from && (p.to == null || today <= p.to));
    if (pausedToday && loggedToday === undefined) continue;

    const units = computeUnits({ habit, checkIns, pauses, today });
    const base = { habitId: habit.id, loggedToday: loggedToday ?? null, valueToday, partsToday, noteToday, doneToday: counts(loggedToday) };

    const dayUnit = units.find((u) => u.kind === 'day' && u.start === today);
    const missedUnit = !dayUnit && carry && today === now ? carriedUnit({ units, checkIns, today }) : null;
    if (missedUnit) {
      scheduled.push({ ...base, kind: 'day', unit: missedUnit, overdue: false, recovery: false, carriedFrom: missedUnit.end, carriedOnly: true });
    }
    if (dayUnit) {
      // herstelmoment (PLAN §2): de vorige geplande dag is gemist, dit is de eerstvolgende gelegenheid.
      // Gemist is een dag pas als hij voorbij is: kijk je vooruit en is vandaag nog niet afgevinkt, dan is er niets gemist (`now` = de echte vandaag).
      const previous = units.filter((u) => u.kind === 'day' && u.end < today).at(-1);
      scheduled.push({ ...base, kind: 'day', unit: dayUnit, overdue: false, recovery: loggedToday === undefined && previous?.status === 'missed' && previous.end < now });
    }

    const monthDayUnit = units.find(
      (u) =>
        u.type === 'day_of_month' &&
        u.start <= today &&
        today <= u.end &&
        (u.status === 'open' || loggedToday !== undefined),
    );
    if (monthDayUnit) {
      scheduled.push({ ...base, kind: 'day_of_month', unit: monthDayUnit, overdue: monthDayUnit.overdue === true });
    }

    const periodUnit = units.find((u) => u.type === 'times_per_period' && u.start <= today && today <= u.end);
    // een opgegeven periode ("ga ik niet doen") staat alleen nog op de dag waarop je dat koos
    if (periodUnit && (loggedToday !== undefined || (periodUnit.status !== 'paused' && periodUnit.status !== 'skipped' && !periodUnit.givenUp))) {
      const plannedToday = dayPlans.some((p) => p.habitId === habit.id && p.date === today);
      // de andere dagen waarop hij al is ingepland: vanaf de echte vandaag (een plan van gisteren zonder check-in telt niet), in deze week of maand en niet op een dag die al is gelogd
      const logged = new Set(checkIns.map((c) => c.date));
      const plannedDates = [...new Set(dayPlans
        .filter((p) => p.habitId === habit.id && p.date !== today && p.date >= now && p.date >= periodUnit.start && p.date <= periodUnit.end && !logged.has(p.date))
        .map((p) => p.date))].sort();
      const entry = {
        ...base,
        kind: 'period',
        span: periodUnit.span,
        unit: periodUnit,
        count: periodUnit.count,
        target: periodUnit.target,
        remainingDays: periodUnit.remainingDays,
        atRisk: periodUnit.atRisk,
        satisfied: periodUnit.status === 'done',
        plannedToday,
        plannedDates,
        missingToPlan: Math.max(0, neededInWindow({ span: periodUnit.span, open: periodUnit.target - periodUnit.count, remainingDays: periodUnit.remainingDays }) - plannedDates.length),
      };
      if (plannedToday || loggedToday !== undefined) planned.push(entry);
      else pool.push(entry);
    }
  }

  return { scheduled, planned, pool };
}

/**
 * De gemiste dag die op vandaag doorschuift, of null. Het gaat om de laatste gemiste geplande dag van een vaste-dagtaak, hooguit BACKFILL_DAYS geleden
 * (zo ver mag je hem ook nog invullen). Het is beantwoord, en schuift dus niet meer door, zodra je er daarna iets over hebt gezegd: afgevinkt, overgeslagen
 * of opgegeven op een dag tussen die gemiste dag en vandaag. Een dag die je zelf opgaf ("ga ik niet doen") schuift nooit door.
 */
function carriedUnit({ units, checkIns, today }) {
  const missed = units.filter((u) => u.kind === 'day' && u.status === 'missed' && u.end < today).at(-1);
  if (!missed || missed.end < addDays(today, -BACKFILL_DAYS)) return null;
  if (checkIns.some((c) => c.date >= missed.end && c.date < today)) return null; // `>=`: ook de gemiste dag zelf, als daar 'wont' stond
  return missed;
}
