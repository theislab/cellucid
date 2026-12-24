/**
 * @fileoverview k-means: the rows of a dense matrix in `clusters` groups,
 * each row in the group whose center it is nearest to, the centers the means
 * of their rows (Lloyd's algorithm, as scikit-learn's `KMeans`).
 *
 * - **A start** is k-means++ with several candidates a center: the first
 *   center a row drawn evenly; each next one, of `trials` rows drawn with a
 *   probability proportional to the squared distance from the nearest center
 *   so far, the one that leaves the least sum of those. A draw is a race:
 *   every row has the time `−log(U)` over its weight, `U` a function of the
 *   seed and of what it is drawn for (`../rng.js`), and the first one there
 *   is drawn. Where every row lies on a center there are no more to draw,
 *   and there are as many groups as distinct rows.
 * - **A round** puts each row with its nearest center, an equal distance to
 *   the smaller number, and moves each center to the mean of its rows. A
 *   group left empty takes the row that may lie farthest from its center, by
 *   what is known of its distance. The rounds end
 *   where no row changes its group, or the centers move by less than
 *   `TOLERANCE` of the variance of the columns (scikit-learn's `tol`), after
 *   which the rows are put with their centers once more; `rounds` at most.
 * - **Of `starts` starts** the one of the least inertia (the sum of the
 *   squared distances to the centers) is the answer, the earlier of two.
 * - **The groups are numbered by their size**, the largest 0.
 *
 * **Most distances are never made**, by the triangle inequality (Elkan). A
 * center at least twice as far from a row's center as the row is can be no
 * nearer to it, so while a start's centers are drawn a row is compared with
 * the few near its own. Over the rounds each row keeps the most its center
 * and the least every other can be away, which a center that moves changes
 * by no more than it moved: a row whose center is nearer than any other can
 * be is left as it is, and no distance of it is made. What is kept leaves
 * room for the rounding, so a row is in the group it would be in with every
 * distance made.
 *
 * **The bits.** A sum over rows is made in each range of rows and the ranges
 * added in order, so the answer is the same on any number of workers. The
 * means and the inertia answered are of sums made whole, after the rounds.
 *
 * A row with a value that is not finite is in no group (−1).
 *
 * Inputs: `points` (f32, `d` a row). Params: `d`, `clusters`, `starts`,
 * `rounds`, `seed`. Outputs: `labels` (i32, a row's group), `means` (f64,
 * `clusters × d`: the mean of each group's rows, 0 past the groups found)
 * and `sizes` (f64, the rows of each group). Summary: `placed` (the rows in
 * a group), `clusters` (the groups found), `inertia`, `spread` (the sum of
 * the squared distances from the mean of all: the inertia of one group),
 * `best` (the start answered, from 0), `rounds` (that start's) and `settled`
 * (1 where its rounds ended by themselves).
 *
 * Refuses `no-finite-row` (none of the `rows` has only finite values).
 *
 * @module numerics/programs/kmeans
 */

import { formatCountOf } from '../../utils/format-units.js';
import { log } from '../det-math.js';
import { AGAIN, defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { draw, key3 } from '../rng.js';

/** The rounds of a start at most, and how little the centers move where it ends, as a share of the columns' variance: scikit-learn's. */
export const ROUNDS_MOST = 300;
const TOLERANCE = 1e-4;

/** The most candidates a center is chosen among: `2 + log(clusters)`, scikit-learn's number, for any count of clusters there can be. */
const TRIALS_MOST = 24;

/** The most units of rows, and the least rows of one: a cut of the data, not of the workers. */
const ROW_UNITS = 256;
const ROWS_LEAST = 1024;

/** The products of one step of a long unit: some milliseconds. */
const STEP_PRODUCTS = 2 ** 21;

/** What takes the rounding of some distances off the proof that a center is no nearer; and of a distance kept in float32. */
const SURE = 1 - 1e-9;
const SURE_KEPT = 1 - 2 ** -22;

/**
 * What a round makes of each row (`assign`): its nearest center by what is
 * known of it; with every distance that is not proved larger, and nothing
 * known of it from then on; or the same at the first round of a start,
 * whose distances are what is known at the next.
 */
const KNOWN = 0;
const WHOLE = 1;
const FIRST = 2;

/** A price's guess at a start's rounds, and at the distances of a row in a whole one and in one by what is known. */
const ROUNDS_USUAL = 30;
const COMPARED = 4;
const COMPARED_KNOWN = 0.7;

/** The first row of unit `u`; unit `u + 1`'s is past its last. */
const rowFirst = (S, u) => Math.min(S.n, u * S.rowUnit);

/** The rows of step `step` of unit `u`: its first, and in `stepEnd` past its last. */
const stepFirst = (S, u, step) => rowFirst(S, u) + step * S.stepRows;
const stepEnd = (S, u, step) => Math.min(rowFirst(S, u + 1), stepFirst(S, u, step) + S.stepRows);

// The squared distance of two rows of `d` values, four side by side: one function for each two kinds of array it reads,
// since V8 makes several times slower code of one that reads both.

/** Of row `at` of the points from the center at `to`. */
function fromCenter(points, at, centers, to, d) {
  let a = 0;
  let b = 0;
  let e = 0;
  let f = 0;
  let j = 0;
  for (; j + 3 < d; j += 4) {
    const x = points[at + j] - centers[to + j];
    const y = points[at + j + 1] - centers[to + j + 1];
    const z = points[at + j + 2] - centers[to + j + 2];
    const w = points[at + j + 3] - centers[to + j + 3];
    a += x * x;
    b += y * y;
    e += z * z;
    f += w * w;
  }
  for (; j < d; j++) {
    const x = points[at + j] - centers[to + j];
    a += x * x;
  }
  return a + b + (e + f);
}

/** Of two rows of the points. */
function fromRow(points, at, to, d) {
  let a = 0;
  let b = 0;
  let e = 0;
  let f = 0;
  let j = 0;
  for (; j + 3 < d; j += 4) {
    const x = points[at + j] - points[to + j];
    const y = points[at + j + 1] - points[to + j + 1];
    const z = points[at + j + 2] - points[to + j + 2];
    const w = points[at + j + 3] - points[to + j + 3];
    a += x * x;
    b += y * y;
    e += z * z;
    f += w * w;
  }
  for (; j < d; j++) {
    const x = points[at + j] - points[to + j];
    a += x * x;
  }
  return a + b + (e + f);
}

/** Of two centers. */
function betweenCenters(centers, at, to, d) {
  let sum = 0;
  for (let j = 0; j < d; j++) {
    const x = centers[at + j] - centers[to + j];
    sum += x * x;
  }
  return sum;
}

/**
 * Half the distance between every two of the first `k` centers, less what
 * the rounding of three distances may add; on the diagonal the least of a
 * center's.
 */
function halvesInto(S, { centers, half }, k) {
  for (let one = 0; one < k; one++) half[one * S.clusters + one] = Infinity;
  for (let one = 0; one < k; one++) {
    for (let other = 0; other < one; other++) {
      const apart = (Math.sqrt(betweenCenters(centers, one * S.d, other * S.d, S.d)) / 2) * SURE;
      half[one * S.clusters + other] = apart;
      half[other * S.clusters + one] = apart;
      if (apart < half[one * S.clusters + one]) half[one * S.clusters + one] = apart;
      if (apart < half[other * S.clusters + other]) half[other * S.clusters + other] = apart;
    }
  }
}

/**
 * A quarter of the squared distance of row `row` of the points from each of
 * the `count` centers drawn so far, the rows `a[2]` on of a call, less the
 * same rounding, into `into` from `at`.
 */
function quartersOf({ d }, { points }, a, count, row, into, at) {
  for (let k = 0; k < count; k++) into[at + k] = (fromRow(points, row * d, a[2 + k] * d, d) / 4) * SURE;
}

/**
 * Row `i` with the nearest of the `found` centers, every one looked at but
 * those the distances between the centers prove no nearer than its own; with
 * `kept`, what is then known of its distances. Answers its distance.
 */
function nearestWhole({ S, v, part, from }, i, found, kept) {
  const { points, group, near, least, centers, half, drift } = v;
  const { d, clusters } = S;
  const was = group[i - from.group];
  const first = fromCenter(points, i * d, centers, was * d, d);
  const away = Math.sqrt(first);
  const beside = was * clusters;
  const at = i * clusters - from.least;
  let nearest = first;
  let now = was;
  for (let k = 0; k < found; k++) {
    if (k === was) continue;
    if (half[beside + k] > away) {
      if (kept) least[at + k] = (2 * half[beside + k] - away + drift[k]) * SURE_KEPT;
      continue;
    }
    const distance = fromCenter(points, i * d, centers, k * d, d);
    if (kept) least[at + k] = (Math.sqrt(distance) + drift[k]) * SURE_KEPT;
    if (distance < nearest || (distance === nearest && k < now)) {
      nearest = distance;
      now = k;
    }
  }
  if (now !== was) {
    part[0]++;
    group[i - from.group] = now;
    if (kept) least[at + was] = (away + drift[was]) * SURE_KEPT;
  }
  part[1] += nearest;
  const most = Math.sqrt(nearest) / SURE;
  if (kept) near[i - from.near] = most - drift[now];
  return most;
}

/** The same by what is known of the row's distances. Answers the most it can be from its center. */
function nearestKnown({ S, v, part, from }, i, found) {
  const { points, group, near, least, centers, half, drift } = v;
  const { d, clusters } = S;
  const was = group[i - from.group];
  const beside = was * clusters;
  let most = near[i - from.near] + drift[was];
  if (most < half[beside + was]) return most;
  const at = i * clusters - from.least;
  let first = -1;
  let nearest = 0;
  let now = was;
  for (let k = 0; k < found; k++) {
    if (k === was || most < least[at + k] - drift[k] || most < half[beside + k]) continue;
    if (first < 0) {
      first = fromCenter(points, i * d, centers, was * d, d);
      nearest = first;
      most = Math.sqrt(first) / SURE;
      if (most < least[at + k] - drift[k] || most < half[beside + k]) continue;
    }
    const distance = fromCenter(points, i * d, centers, k * d, d);
    least[at + k] = (Math.sqrt(distance) + drift[k]) * SURE_KEPT;
    if (distance < nearest || (distance === nearest && k < now)) {
      nearest = distance;
      now = k;
    }
  }
  if (first < 0) return most;
  if (now !== was) {
    part[0]++;
    group[i - from.group] = now;
    least[at + was] = (Math.sqrt(first) + drift[was]) * SURE_KEPT;
    most = Math.sqrt(nearest) / SURE;
  }
  near[i - from.near] = most - drift[now];
  return most;
}

/** A round's answers, a unit's or all of them: the rows that changed, the inertia (of a whole round), and the row that may lie farthest from its center, with how far. */
const ROUND = 4;

export const KMEANS = defineProgram({
  id: 'kmeans',
  wasm: false,

  shape({ d, clusters, starts, rounds, seed }, lengths) {
    const refuse = (code, words) => {
      throw Object.assign(new RangeError(`Program 'kmeans': ${words}`), { code });
    };
    for (const [name, value] of Object.entries({ d, clusters, starts, rounds })) {
      if (!Number.isSafeInteger(value) || value < 1) refuse(`kmeans-${name}`, `${name} is ${String(value)}, not a whole number of 1 or more.`);
    }
    if (!Number.isSafeInteger(seed) || seed < 0) refuse('kmeans-seed', `seed is ${String(seed)}, not a whole number of 0 or more.`);
    const n = lengths.points / d;
    if (!Number.isSafeInteger(n)) refuse('kmeans-points-length', `points holds ${formatCountOf(lengths.points ?? 0, 'value')}, not ${d} a row.`);
    // No smaller than a unit's own sums, so that those take no more than the rows do.
    const rowUnit = Math.max(ROWS_LEAST, Math.ceil(n / ROW_UNITS), clusters * (d + 1));
    return {
      n, d, clusters, starts, rounds, rowUnit,
      rowUnits: Math.max(1, Math.ceil(n / rowUnit)),
      trials: Math.min(TRIALS_MOST, 2 + Math.floor(log(clusters))),
      stepRows: Math.max(16, Math.floor(STEP_PRODUCTS / (clusters * d))),
      width: d + 1,
    };
  },

  buffers: S => ({
    points: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
    // Each row's group (−1: in none), and its squared distance to that group's center while they are drawn. Over the
    // rounds, the most it can be from its group's center less what that center had moved by then (`drift`), and the
    // least it can be from each other center, that center's move added: so a move changes neither.
    group: { type: 'i32', length: S.rowUnits * S.rowUnit, role: 'state', owned: { by: S.rowUnits, row: S.rowUnit } },
    near: { type: 'f64', length: S.rowUnits * S.rowUnit, role: 'state', owned: { by: S.rowUnits, row: S.rowUnit } },
    least: { type: 'f32', length: S.rowUnits * S.rowUnit * S.clusters, role: 'state', owned: { by: S.rowUnits, row: S.rowUnit * S.clusters } },
    // The centers of the start under way, half the distances between them and how far each has moved in all; and the
    // centers of the best start.
    centers: { type: 'f64', length: S.clusters * S.d, role: 'state' },
    half: { type: 'f64', length: S.clusters * S.clusters, role: 'state' },
    drift: { type: 'f64', length: S.clusters, role: 'state' },
    best: { type: 'f64', length: S.clusters * S.d, role: 'state' },
    // Of each unit and group: its rows, then their sums.
    sums: { type: 'f64', length: S.rowUnits * S.clusters * S.width, role: 'state' },
    rank: { type: 'i32', length: S.clusters, role: 'state' },
    total: { type: 'f64', length: S.clusters * S.width, role: 'scratch' },
    order: { type: 'i32', length: S.clusters, role: 'scratch' },
    keys: { type: 'u32', length: TRIALS_MOST, role: 'scratch' },
    // Of each row drawn: a quarter of its squared distance from each center so far.
    apart: { type: 'f64', length: TRIALS_MOST * S.clusters, role: 'scratch' },
    labels: { type: 'i32', length: S.n, role: 'output' },
    means: { type: 'f64', length: S.clusters * S.d, role: 'output' },
    sizes: { type: 'f64', length: S.clusters, role: 'output' },
  }),

  phases: {
    // A range of rows: those that are finite in group 0, with their sum. Answers how many, and their squared lengths summed.
    begin: {
      units: S => S.rowUnits,
      owns: ['group'],
      scratch: [],
      sends: (S, b) => b.sums,
      writes(S, a, u, P, into) {
        into.write('group', u * S.rowUnit, (u + 1) * S.rowUnit);
        into.write('sums', u * S.clusters * S.width, (u + 1) * S.clusters * S.width);
      },
      partial: 2,
      run(c, u) {
        const { S, v, part } = c;
        const { points, group, sums } = v;
        const { d } = S;
        const own = c.from.group;
        const to = u * S.clusters * S.width;
        for (let i = rowFirst(S, u), end = rowFirst(S, u + 1); i < end; i++) {
          let square = 0;
          for (let j = 0, at = i * d; j < d; j++) square += points[at + j] * points[at + j];
          group[i - own] = square - square === 0 ? 0 : -1;
          if (group[i - own] < 0) continue;
          part[0]++;
          part[1] += square;
          sums[to]++;
          for (let j = 0, at = i * d; j < d; j++) sums[to + 1 + j] += points[at + j];
        }
      },
    },

    // Rows drawn for center a[1] of start a[0], the centers so far the rows a[2] on: each row's distance to its nearest
    // center, the last one counted now, and the races. Answers, a candidate, its time and its row.
    draw: {
      units: S => S.rowUnits,
      owns: ['group', 'near'],
      scratch: ['keys', 'apart'],
      sends: () => 0,
      writes(S, a, u, P, into) {
        into.write('group', u * S.rowUnit, (u + 1) * S.rowUnit);
        into.write('near', u * S.rowUnit, (u + 1) * S.rowUnit);
      },
      partial: 2 * TRIALS_MOST,
      merged: 2 * TRIALS_MOST,
      merge(parts, units, out) {
        for (let t = 0; t < TRIALS_MOST; t++) {
          out[2 * t] = Infinity;
          for (let u = 0; u < units; u++) {
            const at = 2 * (u * TRIALS_MOST + t);
            if (parts[at] < out[2 * t]) {
              out[2 * t] = parts[at];
              out[2 * t + 1] = parts[at + 1];
            }
          }
        }
      },
      run(c, u, a) {
        const { S, v, part } = c;
        const { points, group, near, keys, apart } = v;
        const { d } = S;
        const own = c.from.group;
        const trials = a[1] === 0 ? 1 : S.trials;
        for (let t = 0; t < trials; t++) keys[t] = key3(c.params.seed, a[0] * S.clusters + a[1], t);
        const end = stepEnd(S, u, c.step);
        const last = a[1] - 1;
        if (last > 0) quartersOf(S, v, a, last, a[2 + last], apart, 0);
        if (c.step === 0) for (let t = 0; t < TRIALS_MOST; t++) part[2 * t] = Infinity;
        for (let i = stepFirst(S, u, c.step); i < end; i++) {
          if (group[i - own] < 0) continue;
          if (last === 0) {
            near[i - own] = fromRow(points, i * d, a[2] * d, d);
            group[i - own] = 0;
          } else if (last > 0 && !(apart[group[i - own]] > near[i - own])) {
            const distance = fromRow(points, i * d, a[2 + last] * d, d);
            if (distance < near[i - own]) {
              near[i - own] = distance;
              group[i - own] = last;
            }
          }
          const weight = a[1] === 0 ? 1 : near[i - own];
          if (weight === 0) continue;
          for (let t = 0; t < trials; t++) {
            const chance = (draw(keys[t], i) + 0.5) / 4294967296;
            // −log(U) is 1 − U or more, so few rows need their logarithm.
            if (1 - chance >= part[2 * t] * weight) continue;
            const time = -log(chance) / weight;
            if (time < part[2 * t]) {
              part[2 * t] = time;
              part[2 * t + 1] = i;
            }
          }
        }
        return end < rowFirst(S, u + 1) ? AGAIN : undefined;
      },
    },

    // What the sum of the distances would be with each of the `trials` rows a ends with a center, those of a[2] before
    // them the centers so far: how much it falls by.
    weigh: {
      units: S => S.rowUnits,
      owns: ['near', 'group'],
      scratch: ['apart'],
      sends: () => 0,
      writes: () => {},
      partial: TRIALS_MOST,
      run(c, u, a) {
        const { S, v, part } = c;
        const { points, group, near, apart } = v;
        const { d, clusters, trials } = S;
        const own = c.from.group;
        const end = stepEnd(S, u, c.step);
        const drawn = a.length - trials;
        for (let t = 0; t < trials; t++) quartersOf(S, v, a, drawn - 2, a[drawn + t], apart, t * clusters);
        for (let i = stepFirst(S, u, c.step); i < end; i++) {
          if (group[i - own] < 0) continue;
          const held = near[i - own];
          for (let t = 0; t < trials; t++) {
            if (apart[t * clusters + group[i - own]] > held) continue;
            const distance = fromRow(points, i * d, a[drawn + t] * d, d);
            if (distance < held) part[t] += held - distance;
          }
        }
        return end < rowFirst(S, u + 1) ? AGAIN : undefined;
      },
    },

    // The rows drawn (a), the centers a start begins with.
    place: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.centers + b.half + b.drift,
      writes(S, a, u, P, into) {
        into.write('centers', 0, S.clusters * S.d);
        into.write('half', 0, S.clusters * S.clusters);
        into.write('drift', 0, S.clusters);
      },
      run(c, u, a) {
        const { S, v } = c;
        v.drift.fill(0);
        for (let k = 0; k < a.length; k++) for (let j = 0; j < S.d; j++) v.centers[k * S.d + j] = v.points[a[k] * S.d + j];
        halvesInto(S, v, a.length);
      },
    },

    // Each row of a range with the nearest of the a[0] centers, found as a[1] says, and each group's rows summed: all
    // of them in a whole round, and by what is known those that change, out of the one sum and into the other.
    assign: {
      units: S => S.rowUnits,
      owns: ['group', 'near', 'least'],
      scratch: [],
      sends: (S, b) => b.sums,
      writes(S, a, u, P, into) {
        into.write('group', u * S.rowUnit, (u + 1) * S.rowUnit);
        into.write('near', u * S.rowUnit, (u + 1) * S.rowUnit);
        into.write('least', u * S.rowUnit * S.clusters, (u + 1) * S.rowUnit * S.clusters);
        into.write('sums', u * S.clusters * S.width, (u + 1) * S.clusters * S.width);
      },
      partial: ROUND,
      merged: ROUND,
      merge(parts, units, out) {
        out[3] = -1;
        for (let u = 0; u < units; u++) {
          out[0] += parts[u * ROUND];
          out[1] += parts[u * ROUND + 1];
          if (!(parts[u * ROUND + 2] > out[2])) continue;
          out[2] = parts[u * ROUND + 2];
          out[3] = parts[u * ROUND + 3];
        }
      },
      run(c, u, a) {
        const { S, v, part } = c;
        const { points, group, sums } = v;
        const { d, clusters, width } = S;
        const own = c.from.group;
        const to = u * clusters * width;
        const end = stepEnd(S, u, c.step);
        const known = a[1] === KNOWN;
        if (c.step === 0 && !known) sums.fill(0, to, to + clusters * width);
        for (let i = stepFirst(S, u, c.step); i < end; i++) {
          const was = group[i - own];
          if (was < 0) continue;
          const most = known ? nearestKnown(c, i, a[0]) : nearestWhole(c, i, a[0], a[1] === FIRST);
          if (most > part[2]) {
            part[2] = most;
            part[3] = i;
          }
          const now = group[i - own];
          if (known && now === was) continue;
          const at = to + now * width;
          sums[at]++;
          for (let j = 0, from = i * d; j < d; j++) sums[at + 1 + j] += points[from + j];
          if (!known) continue;
          const left = to + was * width;
          sums[left]--;
          for (let j = 0, from = i * d; j < d; j++) sums[left + 1 + j] -= points[from + j];
        }
        return end < rowFirst(S, u + 1) ? AGAIN : undefined;
      },
    },

    // The a[0] centers moved to the means of their rows, an empty group's to row a[1] (the others' stay). Answers the
    // squared distances they moved, the groups with no row, and the squared lengths of the means, a row each.
    move: {
      units: () => 1,
      scratch: ['total'],
      sends: (S, b) => b.centers + b.half + b.drift,
      writes(S, a, u, P, into) {
        into.write('centers', 0, S.clusters * S.d);
        into.write('half', 0, S.clusters * S.clusters);
        into.write('drift', 0, S.clusters);
      },
      partial: 3,
      run(c, u, a) {
        const { S, v, part } = c;
        const { points, centers, drift, total } = v;
        const { d, width } = S;
        totalsInto(S, v, a[0]);
        for (let k = 0; k < a[0]; k++) {
          const rows = total[k * width];
          if (rows === 0) part[1]++;
          if (rows === 0 && (part[1] > 1 || a[1] < 0)) continue;
          let square = 0;
          for (let j = 0; j < d; j++) {
            const value = rows === 0 ? points[a[1] * d + j] : total[k * width + 1 + j] / rows;
            const moved = value - centers[k * d + j];
            square += moved * moved;
            part[2] += rows * value * value;
            centers[k * d + j] = value;
          }
          part[0] += square;
          drift[k] += Math.sqrt(square) / SURE;
        }
        halvesInto(S, v, a[0]);
      },
    },

    // The centers of the start under way kept as the best (a[1] is 0), or those of the best brought back (1). a[0] is how many.
    keep: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.centers + b.half,
      writes(S, a, u, P, into) {
        if (a[1] === 0) {
          into.write('best', 0, S.clusters * S.d);
          return;
        }
        into.write('centers', 0, S.clusters * S.d);
        into.write('half', 0, S.clusters * S.clusters);
      },
      run(c, u, a) {
        const { S, v } = c;
        const from = a[1] === 0 ? v.centers : v.best;
        const to = a[1] === 0 ? v.best : v.centers;
        for (let at = 0; at < a[0] * S.d; at++) to[at] = from[at];
        if (a[1] === 1) halvesInto(S, v, a[0]);
      },
    },

    // The a[0] groups by falling size, their means and sizes. Answers those with a row.
    number: {
      units: () => 1,
      scratch: ['total', 'order'],
      sends: (S, b) => b.rank + b.means + b.sizes,
      writes(S, a, u, P, into) {
        into.write('rank', 0, S.clusters);
        into.write('means', 0, S.clusters * S.d);
        into.write('sizes', 0, S.clusters);
      },
      partial: 1,
      run(c, u, a) {
        const { S, v, part } = c;
        const { total, order, rank, means, sizes } = v;
        const { d, width } = S;
        totalsInto(S, v, a[0]);
        for (let k = 0; k < a[0]; k++) {
          let at = k;
          while (at > 0 && total[order[at - 1] * width] < total[k * width]) {
            order[at] = order[at - 1];
            at--;
          }
          order[at] = k;
        }
        for (let at = 0; at < a[0]; at++) {
          const k = order[at];
          const rows = total[k * width];
          rank[k] = at;
          sizes[at] = rows;
          if (rows === 0) continue;
          part[0]++;
          for (let j = 0; j < d; j++) means[at * d + j] = total[k * width + 1 + j] / rows;
        }
      },
    },

    // Each row's group by its number.
    label: {
      units: S => S.rowUnits,
      owns: ['group'],
      scratch: [],
      sends: (S, b) => b.labels,
      writes: (S, a, u, P, into) => into.write('labels', rowFirst(S, u), rowFirst(S, u + 1)),
      run(c, u) {
        const { group, rank, labels } = c.v;
        const own = c.from.group;
        for (let i = rowFirst(c.S, u), end = rowFirst(c.S, u + 1); i < end; i++) labels[i] = group[i - own] < 0 ? -1 : rank[group[i - own]];
      },
    },
  },

  *plan(S) {
    const [placed, squares] = yield ['begin'];
    if (placed === 0) throw new KernelRefusal('no-finite-row', { rows: S.n });
    const spread = Math.max(0, squares - (yield ['move', 1, -1])[2]);
    const still = (TOLERANCE * spread) / placed / S.d;
    let best = { inertia: Infinity, start: -1, rounds: 0, settled: 0, found: 0 };
    for (let start = 0; start < S.starts; start++) {
      if (S.starts > 1) yield ['round', start + 1];
      const rows = [(yield ['draw', start, 0])[1]];
      while (rows.length < S.clusters) {
        const drawn = yield ['draw', start, rows.length, ...rows];
        // Every row lies on a center.
        if (drawn[0] === Infinity) break;
        const tried = Array.from({ length: S.trials }, (_, t) => drawn[2 * t + 1]);
        const falls = yield ['weigh', start, rows.length, ...rows, ...tried];
        let most = 0;
        for (let t = 1; t < S.trials; t++) if (falls[t] > falls[most]) most = t;
        rows.push(tried[most]);
      }
      yield ['place', ...rows];
      const found = rows.length;
      let settled = 0;
      let round = 0;
      let empty = 0;
      while (round < S.rounds && settled === 0) {
        round++;
        const [changed, , , farthest] = yield ['assign', found, round === 1 ? FIRST : KNOWN];
        // No row changed since the centers became the means of these very groups.
        if (round > 1 && changed === 0 && empty === 0) {
          settled = 1;
          break;
        }
        const moved = yield ['move', found, farthest];
        empty = moved[1];
        if (empty === 0 && moved[0] <= still) settled = 1;
      }
      // The centers moved after the rows were put with them, and how far each row is was not asked: once more.
      const [, inertia] = yield ['assign', found, WHOLE];
      if (inertia < best.inertia) {
        best = { inertia, start, rounds: round, settled, found };
        if (S.starts > 1) yield ['keep', found, 0];
      }
    }
    if (best.start !== S.starts - 1) {
      yield ['keep', best.found, 1];
      yield ['assign', best.found, WHOLE];
    }
    const [clusters] = yield ['number', best.found];
    yield ['label'];
    return { summary: { placed, clusters, inertia: best.inertia, spread, best: best.start, rounds: best.rounds, settled: best.settled } };
  },

  rounds: { word: 'start', most: S => (S.starts > 1 ? S.starts : 0) },

  // How many rounds a start takes is known when it ends: a price takes the usual number.
  work: S => {
    const usual = Math.min(S.rounds, ROUNDS_USUAL) + 1;
    const [whole, known] = [COMPARED, COMPARED_KNOWN].map(compared => Math.min(S.clusters, compared) * S.d + S.clusters + S.d);
    const moving = (S.rowUnits * S.width + S.clusters * S.d) * S.clusters;
    return [
      { phase: 'begin', count: S.n * S.d, calls: 1 },
      { phase: 'draw', count: S.starts * S.clusters * S.n * (S.d + S.trials), calls: S.starts * S.clusters },
      { phase: 'weigh', count: S.starts * (S.clusters - 1) * S.n * S.d * S.trials, calls: S.starts * (S.clusters - 1) },
      { phase: 'place', count: S.starts * S.clusters * S.clusters * S.d, calls: S.starts },
      { phase: 'assign', count: ((2 * S.starts + 1) * whole + S.starts * (usual - 2) * known) * S.n, calls: S.starts * (S.rounds + 1) + 1 },
      { phase: 'move', count: (S.starts * usual + 1) * moving, calls: S.starts * S.rounds + 1 },
      { phase: 'keep', count: (S.starts + 1) * S.clusters * S.clusters * S.d, calls: S.starts + 1 },
      { phase: 'number', count: moving, calls: 1 },
      { phase: 'label', count: S.n, calls: 1 },
    ];
  },

  rates: {
    shared: { begin: 2, draw: 2, weigh: 1.1, place: 25, assign: 1.8, move: 1.5, keep: 35, number: 13, label: 6 },
    handed: { begin: 2, draw: 2, weigh: 1.1, place: 25, assign: 1.9, move: 1.5, keep: 35, number: 13, label: 8 },
  },

  examples: [
    {
      name: 'rows of small whole shares, many alike, some not finite; the best of three starts',
      params: { d: 5, clusters: 7, starts: 3, rounds: 300, seed: 4 },
      inputs: rng => ({ points: exampleShares(rng, { n: 5000, d: 5, of: 12, groups: 6 }) }),
    },
    {
      name: 'fewer distinct rows than groups asked for',
      params: { d: 2, clusters: 9, starts: 2, rounds: 300, seed: 0 },
      inputs: rng => ({ points: Float32Array.from({ length: 400 }, () => rng.below(2)) }),
    },
    {
      name: 'one group; one round',
      params: { d: 3, clusters: 1, starts: 1, rounds: 1, seed: 9 },
      inputs: rng => ({ points: exampleShares(rng, { n: 100, d: 3, of: 5, groups: 2 }) }),
    },
    {
      name: 'as many groups as rows, stopped after two rounds',
      params: { d: 4, clusters: 40, starts: 2, rounds: 2, seed: 1 },
      inputs: rng => ({ points: Float32Array.from({ length: 160 }, () => Math.fround(rng.unit())) }),
    },
  ],
});

/** Every unit's sums of the first `k` groups, added in unit order, into `total`. */
function totalsInto(S, { sums, total }, k) {
  const length = k * S.width;
  total.fill(0, 0, length);
  for (let u = 0; u < S.rowUnits; u++) for (let at = 0, from = u * S.clusters * S.width; at < length; at++) total[at] += sums[from + at];
}

/**
 * Rows of shares, as a cell's surroundings are: `of` things of `d` kinds,
 * most of the kind its group is of, over `of`; every 97th row not finite.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, d: number, of: number, groups: number}} size
 */
export function exampleShares(rng, { n, d, of, groups }) {
  const points = new Float32Array(n * d);
  for (let row = 0; row < n; row++) {
    const kind = rng.below(groups) % d;
    for (let thing = 0; thing < of; thing++) points[row * d + (rng.unit() < 0.6 ? kind : rng.below(d))]++;
    for (let j = 0; j < d; j++) points[row * d + j] = row % 97 === 13 ? NaN : points[row * d + j] / of;
  }
  return points;
}
