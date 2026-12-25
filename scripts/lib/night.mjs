/**
 * How long a night of the test workflow may take, and on how many machines
 * (`.github/workflows/test.yml`; what a night asks, its first job says).
 *
 * GitHub gives the organization 60 machines at once, five of them Macs, the next
 * free one to the part asked for first. A night asks for a part only when
 * another of its job has ended, so a push gets machines from it all the while,
 * and waits a few minutes for them.
 *
 * `tests/browser-workflow-sharding-contract.test.mjs` holds the workflow to the
 * machines, `tests/browser-listings-contract.test.mjs` to the minutes, by the
 * seconds of the specs, and `scripts/report-run.mjs` says in a night's own
 * summary when it took longer.
 *
 * @module scripts/lib/night
 */

/**
 * The most each kind of run that waits for nobody holds at once (`machines`, the
 * Macs among them), and the minutes a night is planned to take, from its first
 * part's start to the end of its last. One that asks what a push asks too holds
 * more: that push has its machines before it, or there is none.
 */
export const NIGHTS = Object.freeze({
  night: { machines: 20, macs: 2, minutes: 90 },
  'night-and-push': { machines: 22, macs: 3, minutes: 90 },
  whole: { machines: 20, macs: 2 },
});

/** What a slow night takes of the kept seconds (`scripts/browser-spec-seconds.json`, a median). */
const SLOW_NIGHT = 1.1;
/** Minutes a part takes beside its specs: its checkout, its browser, its record. */
const SETTING_UP = 1.5;

/** The minutes a part is planned at whose specs take `seconds`. */
export const plannedMinutes = seconds => seconds / 60 * SLOW_NIGHT + SETTING_UP;

/**
 * Minutes until the last of `parts` ends when `machines` take them in their
 * order, each the next one as it gets free.
 *
 * @param {ReadonlyArray<number>} parts - Minutes of each part
 * @param {number} machines
 */
export function endOf(parts, machines) {
  const free = Array.from({ length: Math.min(machines, Math.max(1, parts.length)) }, () => 0);
  for (const minutes of parts) free[free.indexOf(Math.min(...free))] += minutes;
  return Math.max(...free);
}
