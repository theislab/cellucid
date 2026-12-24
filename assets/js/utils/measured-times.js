/**
 * What something will take, from what this page measured of it before: the
 * one rule by which every time said before a run follows the machine it runs
 * on.
 *
 * @module utils/measured-times
 */

/**
 * The time of something of `size`, priced from what this page measured of
 * the same thing at other sizes (`samples`, each `[size, ms]`), in
 * milliseconds: one rule for a phase of a kernel's run (its size its stated
 * time, `app/worker-pool/kernel-run.js`), for the parts a run's own action
 * takes (`app/compute/price.js` `sizedMs`) and for an enrichment's draws
 * (`app/analysis/enrichment/enrichment-run.js`).
 * Each size measured is taken at the median of its times, the sizes in
 * order, each no less than a smaller one (a running maximum, so a larger
 * size never takes less); a size between two measured is on the line
 * between them; one below the least measured, or above the most, is the
 * nearest one's time scaled by what `stated` says of both, so a
 * measurement says how fast this page is at either end. A size measured is
 * priced at what it took, a share never costs more than a larger share,
 * and a size is priced from the measurements nearest it, never from a line
 * through others. The line is exact wherever a time is a fixed part and a
 * part a unit of what `stated` counts (`stated` proportional to the time
 * among them), and needs no logarithm, so a time under the clock's step is
 * a size like any other.
 *
 * @param {ReadonlyArray<readonly [number, number]>} samples - Each `[size, ms]`; at least one
 * @param {number} size
 * @param {(size: number) => number} stated - What is stated of a size, in any unit; it grows with the size
 * @returns {number}
 */
export function nearestMeasuredMs(samples, size, stated) {
  /** By size, the times measured of it. @type {Map<number, number[]>} */
  const bySize = new Map();
  for (const [at, ms] of samples) {
    let times = bySize.get(at);
    if (times === undefined) bySize.set(at, times = []);
    times.push(ms);
  }
  const sizes = [...bySize.keys()].sort((left, right) => left - right);
  const times = [];
  for (const at of sizes) times.push(Math.max(times.at(-1) ?? 0, medianOf(bySize.get(at))));
  const scaled = i => (stated(sizes[i]) > 0 ? (times[i] * stated(size)) / stated(sizes[i]) : times[i]);
  if (size <= sizes[0]) return scaled(0);
  const last = sizes.length - 1;
  if (size >= sizes[last]) return scaled(last);
  const above = sizes.findIndex(at => at >= size);
  if (sizes[above] === size) return times[above];
  const below = above - 1;
  return times[below] + ((times[above] - times[below]) * (size - sizes[below])) / (sizes[above] - sizes[below]);
}

/** The median of some numbers (at least one): a measured time that one slow or quick run does not move. */
export function medianOf(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const half = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** How many of the latest measurements of one thing (fills of a kind, stores, landings) its price is fitted to. */
export const SAMPLES_FITTED = 16;

/** One measurement `[size, ms]` kept among the latest of its thing. */
export function keepSample(samples, size, ms) {
  if (!(size >= 0) || !(ms >= 0)) return;
  samples.push([size, ms]);
  if (samples.length > SAMPLES_FITTED) samples.shift();
}

/**
 * The time of something of `size` that takes a fixed time and a time a
 * unit of its size, from what this page measured of it (`samples`, each
 * `[size, ms]`), priced from the measurements nearest it by the one rule a
 * kernel's phases are priced by (`measured-times.js` `nearestMeasuredMs`),
 * scaled beyond them by the stated parts (`fixedMs`, `perUnitMs`); before
 * any, as stated. A small run's fixed part is what small runs took, never
 * what a line through larger ones leaves at its start.
 */
export function sizedMs(samples, size, fixedMs, perUnitMs) {
  const stated = count => fixedMs + count * perUnitMs;
  return samples.length === 0 ? stated(size) : nearestMeasuredMs(samples, size, stated);
}

/**
 * What most runs take of times said together: each of what it says most take, and of one that is no ceiling and says
 * nothing apart its own; null where none says anything apart, or a ceiling does not.
 *
 * @param {ReadonlyArray<{ms: number|null, upTo: boolean, usualMs: number|null}>} times
 * @returns {number|null}
 */
export function usualOf(times) {
  if (times.every(({ usualMs }) => usualMs === null)) return null;
  const each = times.map(({ ms, upTo, usualMs }) => usualMs ?? (upTo ? null : ms));
  return each.some(ms => ms === null) ? null : each.reduce((sum, ms) => sum + ms, 0);
}
