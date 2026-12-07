/**
 * @fileoverview The threshold between the two modes of a histogram, as
 * scikit-image's `filters.threshold_minimum` finds it (Glasbey 1993;
 * Prewitt & Mendelsohn 1966): Scrublet's automatic doublet threshold, found
 * over a sample's simulated doublets' scores.
 *
 * Step for step what scikit-image 0.25 does with an array of float64
 * values, `nbins` 256 and at most 10,000 smoothings:
 *
 * 1. The histogram of `skimage.exposure.histogram(…, source_range='image')`,
 *    which is `numpy.histogram` over `[min, max]` (widened by 0.5 each way
 *    where the two are equal): the edges by `numpy.linspace` (`i · step +
 *    first`, the last edge `last` itself; `i / bins · delta + first` where
 *    the step is 0), each value's bin `⌊(v − first) / delta · bins⌋`, the
 *    last edge in the last bin, then numpy's two corrections against the
 *    edges; no histogram where an edge is not above the one before it
 *    (numpy's "too many bins for data range"). The bin centres are each
 *    pair of edges' mean.
 * 2. The counts as float32, smoothed by SciPy's `uniform_filter1d` of size
 *    3 (reflected at the ends: the first and last value repeated), whose C
 *    keeps a running float64 sum, adds each step's incoming value less its
 *    outgoing one, and writes the sum over 3 rounded to float32; again
 *    while the smoothed histogram has 3 maxima or more (a maximum where the
 *    curve first falls, a plateau's first point: `find_local_maxima_idx`).
 * 3. Exactly two maxima, and the loop not ended at its last smoothing, or
 *    no threshold; else the centre of the bin of the least smoothed value
 *    between them, the first of equal ones (`numpy.argmin`).
 *
 * Every step is `+ − × ÷`, `Math.floor` and `Math.fround`, so the result
 * has the same bits in every engine, and equals scikit-image's
 * (`tests/numerics-doublets.test.mjs`, against
 * `scripts/generate-scrublet-reference.py`'s fixtures). Values that are not
 * finite are left out (scikit-image refuses an array holding one); where no
 * value is finite, there is no threshold. Nothing is made: the histogram
 * and its smoothings live in a work the caller hands
 * (`THRESHOLD_WORK_LENGTH` float64 values), so a program's unit can call it.
 *
 * @module numerics/threshold-minimum
 */

/** The histogram's bins (scikit-image's `nbins` default, which Scrublet keeps). */
const THRESHOLD_BINS = 256;

/** The most smoothings (scikit-image's `max_num_iter` default). */
const THRESHOLD_SMOOTHINGS = 10_000;

const EDGES_AT = 0;
const SMOOTH_AT = THRESHOLD_BINS + 1;
const NEXT_AT = SMOOTH_AT + THRESHOLD_BINS;

/** The float64 values of the work `thresholdMinimum` is handed: the edges, and the histogram twice (it and its smoothing). */
export const THRESHOLD_WORK_LENGTH = NEXT_AT + THRESHOLD_BINS;

/**
 * The first two maxima of the smoothed histogram at `at` of `work` and how
 * many there are, up to 3 (scikit-image's `find_local_maxima_idx`, whose
 * count is all the loop reads): packed as `count + 4 · (first + bins · second)`.
 *
 * @param {Float64Array} work
 * @param {number} at
 * @returns {number}
 */
function maximaOf(work, at) {
  let count = 0;
  let first = 0;
  let second = 0;
  let rising = true;
  for (let i = 0; i < THRESHOLD_BINS - 1 && count < 3; i++) {
    if (rising) {
      if (work[at + i + 1] < work[at + i]) {
        rising = false;
        if (count === 0) first = i;
        else if (count === 1) second = i;
        count++;
      }
    } else if (work[at + i + 1] > work[at + i]) {
      rising = true;
    }
  }
  return count + 4 * (first + THRESHOLD_BINS * second);
}

/**
 * One smoothing of the histogram at `from` into `to`: SciPy's
 * `uniform_filter1d(size=3, mode='reflect')` over float32 values.
 *
 * @param {Float64Array} work
 * @param {number} from
 * @param {number} to
 */
function smoothInto(work, from, to) {
  const last = THRESHOLD_BINS - 1;
  let sum = work[from] + work[from] + work[from + 1];
  work[to] = Math.fround(sum / 3);
  for (let i = 1; i <= last; i++) {
    const incoming = i === last ? work[from + last] : work[from + i + 1];
    sum += incoming - work[from + i - 2 < from ? from : from + i - 2];
    work[to + i] = Math.fround(sum / 3);
  }
}

/**
 * The threshold `threshold_minimum` finds over the finite values of
 * `values[from, to)`, or NaN where it finds none (it raises: fewer or more
 * than two maxima after its smoothings, or its last smoothing reached, or
 * no histogram can be made of them).
 *
 * @param {Float64Array} values
 * @param {number} from
 * @param {number} to
 * @param {Float64Array} work - `THRESHOLD_WORK_LENGTH` values from `at`, overwritten
 * @param {number} [at]
 * @returns {number}
 */
export function thresholdMinimum(values, from, to, work, at = 0) {
  let least = Infinity;
  let most = -Infinity;
  let finite = 0;
  for (let i = from; i < to; i++) {
    const v = values[i];
    if (!(v - v === 0)) continue;
    finite++;
    if (v < least) least = v;
    if (v > most) most = v;
  }
  if (finite === 0) return NaN;
  let first = least;
  let last = most;
  if (first === last) {
    first -= 0.5;
    last += 0.5;
  }
  // numpy.linspace(first, last, bins + 1): i · step + first, the step being 0 only for a range of denormals.
  const edges = at + EDGES_AT;
  const delta = last - first;
  const step = delta / THRESHOLD_BINS;
  for (let i = 0; i < THRESHOLD_BINS; i++) work[edges + i] = step === 0 ? (i / THRESHOLD_BINS) * delta + first : i * step + first;
  work[edges + THRESHOLD_BINS] = last;
  for (let i = 0; i < THRESHOLD_BINS; i++) if (!(work[edges + i] < work[edges + i + 1])) return NaN;
  // numpy.histogram's bins of equal width, with its corrections at the edges.
  const counts = at + SMOOTH_AT;
  work.fill(0, counts, counts + THRESHOLD_BINS);
  for (let i = from; i < to; i++) {
    const v = values[i];
    if (!(v - v === 0)) continue;
    let bin = Math.floor(((v - first) / delta) * THRESHOLD_BINS);
    if (bin === THRESHOLD_BINS) bin--;
    if (v < work[edges + bin]) bin--;
    if (v >= work[edges + bin + 1] && bin !== THRESHOLD_BINS - 1) bin++;
    work[counts + bin]++;
  }
  // The counts as float32 (exact below 2^24 a bin), smoothed into the other half and back until fewer than 3 maxima.
  let current = counts;
  let other = at + NEXT_AT;
  let maxima = 0;
  let smoothing = 0;
  for (; smoothing < THRESHOLD_SMOOTHINGS; smoothing++) {
    for (let i = 0; i < THRESHOLD_BINS; i++) work[current + i] = Math.fround(work[current + i]);
    smoothInto(work, current, other);
    const swap = current;
    current = other;
    other = swap;
    maxima = maximaOf(work, current);
    if (maxima % 4 < 3) break;
  }
  if (maxima % 4 !== 2 || smoothing >= THRESHOLD_SMOOTHINGS - 1) return NaN;
  const pair = (maxima - 2) / 4;
  const low = pair % THRESHOLD_BINS;
  const high = (pair - low) / THRESHOLD_BINS;
  let best = low;
  for (let i = low + 1; i <= high; i++) if (work[current + i] < work[current + best]) best = i;
  return (work[edges + best] + work[edges + best + 1]) / 2;
}
