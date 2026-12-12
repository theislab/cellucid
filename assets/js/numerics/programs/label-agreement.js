/**
 * @fileoverview How well two labelings of the same cells agree: their
 * contingency table, the adjusted Rand index and the normalised mutual
 * information as scikit-learn computes them, which category of the
 * reference stands for which of the labeling, and, for each cell, whether
 * its reference category is its own category's match.
 *
 * The cells counted are those both labelings name (a code in
 * `0 … classes − 1` of each); a cell either leaves without one is in no
 * count, and its flag is masked. scikit-learn is handed those cells,
 * `labels_true` the reference and `labels_pred` the labeling.
 *
 * - **The table** (one unit): `table[l × referenceClasses + r]`, the cells
 *   of category `l` of the labeling and `r` of the reference.
 * - **The adjusted Rand index** (`adjusted_rand_score`) from the pair
 *   counts of `pair_confusion_matrix`: their three sums of products
 *   (`Σ n_lr²`, `Σ n_lr·n_l`, `Σ n_lr·n_r`) summed exactly as a head and a
 *   tail of whole numbers (each product cut in two exact halves, each
 *   addition's error carried), so the plan has them as whole numbers of any
 *   size and makes the index as Python does, from whole numbers, rounding
 *   twice: `2·float(tp·tn − fn·fp) / float(…)`. The same bits as
 *   scikit-learn's.
 * - **The normalised mutual information** (`normalized_mutual_info_score`,
 *   the arithmetic mean) term for term as scikit-learn writes it, the
 *   reference's categories then the labeling's in ascending order, each
 *   sum in numpy's pairwise order (`pairwiseSum`), each logarithm
 *   correctly rounded (`det-math.js` `logRounded`): the same bits in every
 *   engine, and scikit-learn's bits wherever numpy's logarithm (the
 *   platform's) is correctly rounded too. A logarithm's last bit matters:
 *   where the labelings hardly agree, the terms cancel to a score far
 *   smaller than each of them.
 * - **The match** of each category of the labeling (`matching`): `0`
 *   (one-to-one) the assignment of the largest total of cells
 *   (`../linalg/assignment.js`, the present categories in ascending order,
 *   ties to the smaller); `1` (majority) the reference's category holding
 *   most of its cells, ties to the smaller. A category in no counted cell,
 *   or matched to a category it shares no cell with, has none (−1).
 * - **A cell agrees** where its reference category is its labeling's
 *   category's match.
 *
 * Inputs: `labels`, `reference` (i32, a cell each, −1 for none). Params:
 * `classes`, `referenceClasses` (the labelings' categories), `matching`.
 * Outputs: `contingency` (i32, `classes × referenceClasses`), `matched`
 * (i32, `classes`: the reference's code matched, −1 none), `agree` and
 * `agreeMask` (u8 a cell: 1 where it agrees; 1 where it is masked).
 * Summary: `cells`, `counted` (with both), `labelsAlone`, `referenceAlone`
 * (with one only), `ari`, `nmi`, `matchedCells` (the cells that agree),
 * `pairs` (categories matched), `categories`, `referenceCategories` (the
 * categories present among the counted cells).
 *
 * @module numerics/programs/label-agreement
 */

import { formatCountOf } from '../../utils/format-units.js';
import { logRounded } from '../det-math.js';
import { assignmentWorkLength, largestAssignment } from '../linalg/assignment.js';
import { defineProgram } from '../program.js';

/** The matchings, by the number `matching` gives. */
export const MATCHINGS = Object.freeze(['one-to-one', 'majority']);

/** Rows one unit of the flags writes: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

/** numpy's float64 machine epsilon, 2⁻⁵²: a mutual information term smaller is 0 (scikit-learn's rule). */
const EPSILON = 2 ** -52;

/** numpy's pairwise summation: the most values summed by eight running sums before the range is halved. */
const PAIRWISE_BLOCK = 128;

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'label-agreement': ${words}`);
}

const unitFirst = u => u * ROWS_A_UNIT;
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

/**
 * The sum of `values[from … from + count)` in numpy's order (`np.sum` of a
 * contiguous float64 array: its identity plus `pairwise_sum`): fewer than eight values one
 * after the other; up to 128 in eight running sums of every eighth value,
 * joined `((r0 + r1) + (r2 + r3)) + ((r4 + r5) + (r6 + r7))`, then the rest
 * one after the other; more halved (the first half a multiple of eight)
 * and the halves' sums added.
 *
 * @param {ArrayLike<number>} values
 * @param {number} from
 * @param {number} count
 * @returns {number}
 */
export function pairwiseSum(values, from, count) {
  // The reduction starts from its identity, +0, so a sum of no value or of zeros alone is +0.
  return 0 + pairwiseRange(values, from, count);
}

/** `pairwiseSum`'s ranges: numpy's `pairwise_sum`. */
function pairwiseRange(values, from, count) {
  if (count < 8) {
    let sum = 0;
    for (let i = 0; i < count; i++) sum += values[from + i];
    return sum;
  }
  if (count <= PAIRWISE_BLOCK) {
    let r0 = values[from];
    let r1 = values[from + 1];
    let r2 = values[from + 2];
    let r3 = values[from + 3];
    let r4 = values[from + 4];
    let r5 = values[from + 5];
    let r6 = values[from + 6];
    let r7 = values[from + 7];
    let i = 8;
    for (const whole = count - (count % 8); i < whole; i += 8) {
      r0 += values[from + i];
      r1 += values[from + i + 1];
      r2 += values[from + i + 2];
      r3 += values[from + i + 3];
      r4 += values[from + i + 4];
      r5 += values[from + i + 5];
      r6 += values[from + i + 6];
      r7 += values[from + i + 7];
    }
    let sum = ((r0 + r1) + (r2 + r3)) + ((r4 + r5) + (r6 + r7));
    for (; i < count; i++) sum += values[from + i];
    return sum;
  }
  let half = Math.floor(count / 2);
  half -= half % 8;
  return pairwiseRange(values, from, half) + pairwiseRange(values, from + half, count - half);
}

/**
 * A labeling's entropy as scikit-learn's `_entropy` computes it from the
 * counts of its categories present (`counts[0 … count)`, ascending
 * category): `−Σ (p/Σp)·(log p − log Σp)`, both sums numpy's; 0 for one
 * category. `terms` holds `count` values.
 */
function entropyOf(counts, count, terms) {
  if (count === 1) return 0;
  const total = pairwiseSum(counts, 0, count);
  const logTotal = logRounded(total);
  for (let k = 0; k < count; k++) terms[k] = (counts[k] / total) * (logRounded(counts[k]) - logTotal);
  return -pairwiseSum(terms, 0, count);
}

/**
 * Add the whole number `a·b` (each of `a`, `b` a whole number below 2³¹)
 * to the exact sum `part[at]` (head) + `part[at + 1]` (tail): `a` cut at
 * 2¹⁶ makes two products below 2⁶², each a double exactly, and each
 * addition's rounding error (Knuth's two-sum, a whole number) goes to the
 * tail, which stays a whole number below 2⁵³.
 */
function addProduct(part, at, a, b) {
  const high = Math.floor(a / 65536) * b * 65536;
  const low = (a % 65536) * b;
  for (let piece = 0; piece < 2; piece++) {
    const term = piece === 0 ? high : low;
    const head = part[at];
    const sum = head + term;
    const back = sum - head;
    part[at + 1] += (head - (sum - back)) + (term - back);
    part[at] = sum;
  }
}

/** The whole number a head and a tail of `addProduct` hold. */
const exactOf = (head, tail) => BigInt(head) + BigInt(tail);

/**
 * The adjusted Rand index as scikit-learn's `adjusted_rand_score` makes it
 * from `pair_confusion_matrix`'s sums, in whole numbers: `cells` counted,
 * `squares` `Σ n_lr²`, `byLabels` `Σ n_lr·n_l`, `byReference` `Σ n_lr·n_r`.
 * Python rounds `tp·tn − fn·fp` and the denominator to doubles once each
 * (half to even, as `Number` of a BigInt does), then doubles and divides.
 *
 * @param {number} cells
 * @param {bigint} squares
 * @param {bigint} byLabels
 * @param {bigint} byReference
 * @returns {number}
 */
export function adjustedRandIndex(cells, squares, byLabels, byReference) {
  const n = BigInt(cells);
  const tp = squares - n;
  const fp = byLabels - squares;
  const fn = byReference - squares;
  const tn = n * n - fp - fn - squares;
  if (fn === 0n && fp === 0n) return 1;
  return (2 * Number(tp * tn - fn * fp)) / Number((tp + fn) * (fn + tn) + (tp + fp) * (fp + tn));
}

export const LABEL_AGREEMENT = defineProgram({
  id: 'label-agreement',
  wasm: false,

  shape(params, lengths) {
    const { classes, referenceClasses, matching } = params;
    for (const [name, value] of [['classes', classes], ['referenceClasses', referenceClasses]]) {
      if (!Number.isSafeInteger(value) || value < 0) refuse(`${name} is how many categories a labeling has, a whole number of 0 or more, not ${String(value)}.`);
    }
    if (!Number.isSafeInteger(matching) || matching < 0 || matching >= MATCHINGS.length) refuse(`matching is ${MATCHINGS.map((name, at) => `${at} (${name})`).join(' or ')}, not ${String(matching)}.`);
    const n = lengths.labels;
    if (lengths.reference !== n) refuse(`the reference holds ${formatCountOf(lengths.reference ?? 0, 'code')} and the labeling ${formatCountOf(n, 'code')}: one each a cell.`);
    return { n, classes, referenceClasses, matching, units: Math.ceil(n / ROWS_A_UNIT) };
  },

  buffers: S => ({
    labels: { type: 'i32', length: S.n, role: 'input' },
    reference: { type: 'i32', length: S.n, role: 'input' },
    table: { type: 'i32', length: S.classes * S.referenceClasses, role: 'state' },
    match: { type: 'i32', length: S.classes, role: 'state' },
    contingency: { type: 'i32', length: S.classes * S.referenceClasses, role: 'output', over: 'table' },
    matched: { type: 'i32', length: S.classes, role: 'output', over: 'match' },
    agree: { type: 'u8', length: S.n, role: 'output' },
    agreeMask: { type: 'u8', length: S.n, role: 'output' },
    // The cells of each category among those counted.
    labelCells: { type: 'f64', length: S.classes, role: 'scratch' },
    referenceCells: { type: 'f64', length: S.referenceClasses, role: 'scratch' },
    // The categories present, ascending, and the counts of each present one.
    presentLabels: { type: 'i32', length: S.classes, role: 'scratch' },
    presentReference: { type: 'i32', length: S.referenceClasses, role: 'scratch' },
    presentCells: { type: 'f64', length: Math.max(S.classes, S.referenceClasses), role: 'scratch' },
    // The mutual information's terms and the entropies', then the table of the present categories the assignment reads.
    doubles: { type: 'f64', length: Math.max(S.classes * S.referenceClasses, S.classes, S.referenceClasses), role: 'scratch' },
    assignWork: { type: 'f64', length: assignmentWorkLength(S.classes, S.referenceClasses), role: 'scratch' },
    assigned: { type: 'i32', length: S.classes, role: 'scratch' },
  }),

  phases: {
    // The table, cell after cell. Answers the cells counted, with a label alone, with a reference alone, and with a
    // code past its labeling's categories.
    count: {
      units: () => 1,
      scratch: [],
      partial: 4,
      sends: (S, b) => b.table,
      writes: (S, a, u, P, into) => into.write('table', 0, S.classes * S.referenceClasses),
      run(c) {
        const { labels, reference, table } = c.v;
        const { n, classes, referenceClasses } = c.S;
        for (let i = 0; i < n; i++) {
          const l = labels[i];
          const r = reference[i];
          if (l >= classes || r >= referenceClasses) {
            c.part[3]++;
            continue;
          }
          if (l >= 0 && r >= 0) {
            table[l * referenceClasses + r]++;
            c.part[0]++;
          } else if (l >= 0) {
            c.part[1]++;
          } else if (r >= 0) {
            c.part[2]++;
          }
        }
      },
    },

    // The pair sums, the mutual information and the match. Answers `Σ n²`, `Σ n·n_l`, `Σ n·n_r` (each a head and a
    // tail), the normalised mutual information, the cells and pairs matched, and the categories present.
    score: {
      units: () => 1,
      scratch: ['labelCells', 'referenceCells', 'presentLabels', 'presentReference', 'presentCells', 'doubles', 'assignWork', 'assigned'],
      partial: 11,
      sends: (S, b) => b.match,
      writes: (S, a, u, P, into) => into.write('match', 0, S.classes),
      run(c, u, a) {
        const { table, match, labelCells, referenceCells, presentLabels, presentReference, doubles, assignWork, assigned } = c.v;
        const { classes: L, referenceClasses: R, matching } = c.S;
        const cells = a[0];
        const { part } = c;
        for (let l = 0; l < L; l++) labelCells[l] = 0;
        for (let r = 0; r < R; r++) referenceCells[r] = 0;
        for (let l = 0; l < L; l++) {
          for (let r = 0; r < R; r++) {
            const count = table[l * R + r];
            labelCells[l] += count;
            referenceCells[r] += count;
          }
        }
        let presentL = 0;
        let presentR = 0;
        for (let l = 0; l < L; l++) if (labelCells[l] > 0) presentLabels[presentL++] = l;
        for (let r = 0; r < R; r++) if (referenceCells[r] > 0) presentReference[presentR++] = r;
        part[9] = presentL;
        part[10] = presentR;
        // The pair sums, exactly, the reference's categories then the labeling's.
        for (let r = 0; r < R; r++) {
          for (let l = 0; l < L; l++) {
            const count = table[l * R + r];
            if (count === 0) continue;
            addProduct(part, 0, count, count);
            addProduct(part, 2, count, labelCells[l]);
            addProduct(part, 4, count, referenceCells[r]);
          }
        }
        part[6] = normalisedMutualInformation(c.v, cells, presentL, presentR, L, R);
        // The match.
        for (let l = 0; l < L; l++) match[l] = -1;
        let matchedCells = 0;
        let pairs = 0;
        if (MATCHINGS[matching] === 'majority') {
          for (let at = 0; at < presentL; at++) {
            const l = presentLabels[at];
            let top = 0;
            let topR = -1;
            for (let r = 0; r < R; r++) {
              if (table[l * R + r] > top) {
                top = table[l * R + r];
                topR = r;
              }
            }
            match[l] = topR;
            matchedCells += top;
            pairs++;
          }
        } else {
          for (let i = 0; i < presentL; i++) {
            for (let j = 0; j < presentR; j++) doubles[i * presentR + j] = table[presentLabels[i] * R + presentReference[j]];
          }
          largestAssignment(doubles, presentL, presentR, assigned, assignWork);
          for (let i = 0; i < presentL; i++) {
            const j = assigned[i];
            if (j < 0 || doubles[i * presentR + j] === 0) continue;
            match[presentLabels[i]] = presentReference[j];
            matchedCells += doubles[i * presentR + j];
            pairs++;
          }
        }
        part[7] = matchedCells;
        part[8] = pairs;
      },
    },

    // A range of rows: whether each cell's reference category is its category's match, masked where it has not both.
    flags: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.agree + b.agreeMask,
      writes(S, a, u, P, into) {
        into.write('agree', unitFirst(u), unitEnd(S, u));
        into.write('agreeMask', unitFirst(u), unitEnd(S, u));
      },
      run(c, u) {
        const { labels, reference, match, agree, agreeMask } = c.v;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          const l = labels[i];
          const r = reference[i];
          if (l < 0 || r < 0) {
            agree[i] = 0;
            agreeMask[i] = 1;
            continue;
          }
          agree[i] = match[l] === r ? 1 : 0;
          agreeMask[i] = 0;
        }
      },
    },
  },

  *plan(S) {
    if (S.n === 0) {
      return { summary: { cells: 0, counted: 0, labelsAlone: 0, referenceAlone: 0, ari: 1, nmi: 1, matchedCells: 0, pairs: 0, categories: 0, referenceCategories: 0 } };
    }
    const [counted, labelsAlone, referenceAlone, outside] = yield ['count'];
    if (outside > 0) refuse(`${formatCountOf(outside, 'cell')} hold a code past its labeling's categories.`);
    const scored = yield ['score', counted];
    const ari = adjustedRandIndex(counted, exactOf(scored[0], scored[1]), exactOf(scored[2], scored[3]), exactOf(scored[4], scored[5]));
    const nmi = scored[6];
    const matchedCells = scored[7];
    const pairs = scored[8];
    const categories = scored[9];
    const referenceCategories = scored[10];
    yield ['flags'];
    return { summary: { cells: S.n, counted, labelsAlone, referenceAlone, ari, nmi, matchedCells, pairs, categories, referenceCategories } };
  },

  work: S => [
    { phase: 'count', count: S.n, calls: S.n === 0 ? 0 : 1 },
    // The table read a few times, and the assignment's paths over the present categories, cubic at most.
    {
      phase: 'score',
      count: 4 * S.classes * S.referenceClasses + (S.matching === 0 ? Math.min(S.classes, S.referenceClasses) ** 2 * Math.max(S.classes, S.referenceClasses) : 0),
      calls: S.n === 0 ? 0 : 1,
    },
    { phase: 'flags', count: S.n, calls: S.n === 0 ? 0 : 1 },
  ],

  // One worker's nanoseconds for one count of each phase, for a price before this machine has run the program:
  // measured at Suo's 69 cell types against its 16 categories of LVL2, in Node, on 10 workers sharing memory and 4
  // handed over (developer doc 40, label tools: labeling agreement). The first run's own rates take their place.
  rates: {
    shared: { count: 5.5, score: 54, flags: 27 },
    handed: { count: 6.6, score: 47, flags: 9 },
  },

  examples: [
    {
      name: 'a clustering against cell types: more clusters than types, cells missing either, a category no cell holds',
      params: { classes: 9, referenceClasses: 6, matching: 0 },
      inputs: rng => exampleInputs(rng, { n: 9000, classes: 9, referenceClasses: 6 }),
    },
    {
      name: 'the majority, fewer categories than the reference',
      params: { classes: 3, referenceClasses: 8, matching: 1 },
      inputs: rng => exampleInputs(rng, { n: 2000, classes: 3, referenceClasses: 8 }),
    },
    {
      name: 'one category each',
      params: { classes: 1, referenceClasses: 1, matching: 0 },
      inputs: rng => exampleInputs(rng, { n: 300, classes: 1, referenceClasses: 1 }),
    },
    {
      name: 'no cell',
      params: { classes: 2, referenceClasses: 2, matching: 0 },
      inputs: () => ({ labels: new Int32Array(0), reference: new Int32Array(0) }),
    },
  ],
});

/**
 * The normalised mutual information (arithmetic mean) of the table `v.table`
 * over `cells` counted, as scikit-learn's `normalized_mutual_info_score`
 * computes it: 1 where each labeling has one category (or none), 0 where the
 * mutual information is 0 (one of them has one), else the mutual
 * information over the mean of the two entropies.
 */
function normalisedMutualInformation(v, cells, presentL, presentR, L, R) {
  const { table, labelCells, referenceCells, presentLabels, presentReference, presentCells, doubles } = v;
  if (presentL === presentR && presentL <= 1) return 1;
  if (presentL === 1 || presentR === 1) return 0;
  // Each non-zero entry's term, the reference's categories in order, the labeling's within each.
  const logCells = logRounded(cells);
  let terms = 0;
  for (let at = 0; at < presentR; at++) {
    const r = presentReference[at];
    for (let l = 0; l < L; l++) {
      const count = table[l * R + r];
      if (count === 0) continue;
      const share = count / cells;
      const logOuter = -logRounded(referenceCells[r] * labelCells[l]) + logCells + logCells;
      const term = share * (logRounded(count) - logCells) + share * logOuter;
      doubles[terms++] = Math.abs(term) < EPSILON ? 0 : term;
    }
  }
  const information = Math.max(0, pairwiseSum(doubles, 0, terms));
  if (information === 0) return 0;
  for (let at = 0; at < presentR; at++) presentCells[at] = referenceCells[presentReference[at]];
  const referenceEntropy = entropyOf(presentCells, presentR, doubles);
  for (let at = 0; at < presentL; at++) presentCells[at] = labelCells[presentLabels[at]];
  const labelsEntropy = entropyOf(presentCells, presentL, doubles);
  return information / ((referenceEntropy + labelsEntropy) / 2);
}

/**
 * An example's inputs: a reference of `referenceClasses` categories, and a
 * labeling that mostly follows it (a reference category split in two where
 * there are more categories than in the reference, merged where fewer),
 * one cell in 13 without a label and one in 17 without a reference, now and
 * then a cell labelled at random; the last category of the labeling held by
 * no cell where it has several.
 */
function exampleInputs(rng, { n, classes, referenceClasses }) {
  const used = Math.max(1, classes - 1);
  const reference = Int32Array.from({ length: n }, (_, i) => (i % 17 === 0 ? -1 : rng.below(referenceClasses)));
  const labels = Int32Array.from({ length: n }, (_, i) => {
    if (i % 13 === 0) return -1;
    if (rng.below(10) === 0 || reference[i] < 0) return rng.below(used);
    return (reference[i] * 2 + (i % 2)) % used;
  });
  return { labels, reference };
}
