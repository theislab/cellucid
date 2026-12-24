/**
 * @fileoverview The nearest rows of each of several sets: for every query,
 * its `k` nearest rows by Euclidean distance in set after set. One search
 * for cells against other cells than their own neighbours: against each
 * batch of a dataset (BBKNN), or against a reference.
 *
 * A small set is compared whole. A large one is cut into partitions first, by
 * k-means (Lloyd's steps from rows evenly spaced through the set), and a query
 * is compared only with the rows of the partitions that can hold a near one
 * (the inverted file of Jégou et al. 2011, "Product quantization for nearest
 * neighbor search", without its quantization).
 *
 * Which can is held to two limits, and a partition past either is passed over:
 *
 * - **How many.** The partitions are looked in from the nearest center on, and
 *   those past a number of them are not.
 * - **How near one reaches.** A partition whose center is `D` from the query
 *   and whose rows are `r` from the center holds a row at squared distance
 *   `D² + r² − 2 c D r`, `c` the cosine between the row and the query as seen
 *   from the center. In a space of many dimensions rows lie in every direction
 *   and few have a cosine near 1: at the largest that is met in practice this
 *   is how near a partition reaches (`reachOf`), and one that reaches no nearer
 *   than the `k` rows a query has is not looked in.
 *
 * Neither is enough alone. Queries that lie at unlike distances from a set, as
 * another donor's cells do, need unlike numbers of partitions, which the reach
 * tells apart. And where partitions are small and uneven, as a small batch's
 * are, some row needs a cosine near 1, at which almost every partition reaches
 * near: there the number holds.
 *
 * Both limits are measured, not set, for each set: a sample of the queries is
 * compared with all of it, and each limit lets in the same share of their
 * nearest rows, the smallest at which both together keep `SHARE_WANTED` of
 * them. Where more than one query in a hundred would keep less of its own rows,
 * over all sets, than `RECALL_BAR` asks, both let in more until one in a
 * hundred does.
 *
 * The sample is then searched as every query is: the share of its nearest
 * rows it finds is the recall a run reports. The rows it compares say what the
 * partitions are worth: queries that lie far from a set look in so many of
 * them that comparing the set whole takes no longer, and there every query is
 * compared with all of it. So a search never costs much more than comparing
 * whole, however far its queries lie.
 *
 * A walk over a graph of the set's own neighbours enters it where the query
 * falls and goes on along near neighbours; between batches it can end at a
 * cell that is near only its own batch, with none of the query's nearest.
 * Partitions have no such ends.
 *
 * Input `latent` (f32): rows of `width`, of which the first `d` columns are
 * searched; `order` (i32, or none: the rows as they lie): the latent's rows
 * set after set, then the queries. An order of queries may name some of the
 * latent's rows alone, and one row both in a set and as a query, which then
 * finds itself. Params: `d`, `width` (`d` unless said),
 * `k`, `sizes` (the rows of each set), `queries` (the rows after the sets';
 * 0: every row is a query, and never a neighbour of its own), and for a
 * small example `partitionsFrom` (the rows a set is cut from,
 * `PARTITIONS_FROM` unless said) and `sample` (`SAMPLE` unless said).
 *
 * Outputs: `knnIndices` (i32) and `knnDistances` (f32), a row a query (by
 * the latent's row, or by the place among the queries) and in it `k`
 * entries a set, the sets in their order: the rows of the latent, nearest
 * first, at one distance the smaller row, squared distances, −1 and
 * infinity past the last.
 *
 * A row with a value that is not finite is no row of the search: it finds
 * nothing and nothing finds it. The summary counts such queries
 * (`nonFinite`) beside the others (`cells`), the `entries` found, the rows
 * compared in sets taken `whole` and those `looked` at in partitions, and what
 * the sample measured: `lookedUp`, the rows it was compared with in
 * partitions, `recallMean`, `recallP1` and `recallP10` (the share
 * of a query's nearest rows found, over all sets: the mean and the
 * percentiles), `recallLeast` (the mean of the set it is least for),
 * `missed` (the share of a query's sets none of whose nearest it found) and
 * `recallSampled` (0 where no set was cut, and comparing whole finds all).
 *
 * @module numerics/programs/set-search
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { orderByKey, sortInPlace } from '../order-stats.js';
import { AGAIN, defineProgram } from '../program.js';
import { below, draw, key3 } from '../rng.js';
import { APART_WORK, EXACT_BLOCK, EXACT_CALL_DISTANCES, apartPhase, exampleLatent, nonePointer, requireApart, rowUnitOf, rowsThenFirst } from './neighbor-exact.js';
import { RECALL_BAR } from '../facts/neighbor-search.js';

/** The share of a sample's nearest rows that the partitions looked in must hold, at least. */
export const SHARE_WANTED = 0.99;

/**
 * The rows from which a set is cut into partitions. Below it comparing them
 * all takes about as long as finding the partitions to look in (measured:
 * developer doc 40, the neighbor search).
 */
const PARTITIONS_FROM = 4096;

/** The partitions of a set, in square roots of its rows: with fewer a query compares more rows, with more centers. */
const PARTITION_ROOTS = 2;

/** The queries compared with whole sets to measure how near a partition reaches. */
const SAMPLE = 2000;

/** Lloyd's steps: past two, what a query must look in barely falls. */
const LLOYD_STEPS = 2;

/**
 * How many times over the comparisons of a set taken whole must pay for its
 * partitions and its sample: comparing whole finds every nearest row, so it
 * gives way only to a search that is well faster.
 */
const WORTH = 2;

/** The partitions a set of `rows` is cut into. */
const partitionsOf = rows => Math.round(PARTITION_ROOTS * Math.sqrt(rows));

/**
 * Whether a set of `rows` is cut for `queries` queries: it is large enough,
 * and comparing them all with it costs `WORTH` times what assigning its rows
 * and comparing the sample does (each a comparison of every row with so many
 * others).
 */
const isCut = (rows, queries, from, sample) => rows >= from && queries >= WORTH * ((LLOYD_STEPS + 1) * partitionsOf(rows) + sample);

/**
 * Whether a search of sets of these sizes compares every query with every
 * row of each, so finds every nearest one.
 *
 * @param {ReadonlyArray<number>} sizes
 * @param {number} [queries] - 0: every row of the sets is one
 */
export function searchesWhole(sizes, queries = 0) {
  const searched = queries > 0 ? queries : sizes.reduce((sum, size) => sum + size, 0);
  return !sizes.some(size => isCut(size, searched, PARTITIONS_FROM, SAMPLE));
}

/** The sampled queries of a unit. */
const SAMPLE_UNIT = 25;

/** The centers of a unit that makes them. */
const CENTER_UNIT = 16;

/** How many times over a row looked at in a partition costs one of a set compared whole, whose rows are met block after block. */
const SCATTERED_COST = 2.5;

/**
 * The partitions of a cut set a query looks in, about, where the queries are
 * the sets' own rows: what a price expects before a run says. It follows how
 * far the queries lie from the set, not the set's size. How far other queries
 * lie nothing says before the sample is taken, so a search of theirs is priced
 * at the most it does (`work`), these beside it as what most do.
 */
const PARTITIONS_EXPECTED = 35;

/** What a search unit keeps between its steps (`c.v.cursor`): the set it is in and how far it is there; its first finite query. */
const CURSOR = Object.freeze({ set: 0, at: 1, first: 2 });

/** The rows of group `g`: a set's, or past the sets the queries'. @param {{S: Object, params: Object}} c @param {number} g */
const groupRows = (c, g) => (g < c.S.sets ? c.params.sizes[g] : c.S.queries);

/** The partitions of group `g`: none of a set that is compared whole, nor of the queries. @param {{S: Object, params: Object}} c @param {number} g */
const groupPartitions = (c, g) => (g < c.S.sets && isCut(c.params.sizes[g], c.S.searched, c.S.partitionsFrom, c.S.sampled) ? partitionsOf(c.params.sizes[g]) : 0);

/** The centers of center unit `u`, each with its set, to `each`. @param {{S: Object, params: Object}} c @param {number} u @param {(center: number, set: number) => void} each */
function eachCenter(c, u, each) {
  const from = u * CENTER_UNIT;
  for (let s = 0, first = 0; s < c.S.sets && first < from + CENTER_UNIT; s++) {
    const end = first + groupPartitions(c, s);
    for (let l = Math.max(from, first); l < Math.min(from + CENTER_UNIT, end); l++) each(l, s);
    first = end;
  }
}

/** The first row of row unit `u`. @param {{rowUnit: number}} S @param {number} u */
const rowFirst = (S, u) => u * S.rowUnit;
/** Past the last row of row unit `u`. @param {{n: number, rowUnit: number}} S @param {number} u */
const rowEnd = (S, u) => Math.min(S.n, (u + 1) * S.rowUnit);
/** The first query of search unit `u`. @param {{searchUnit: number}} S @param {number} u */
const queryFirst = (S, u) => u * S.searchUnit;
/** Past the last query of search unit `u`. @param {{searched: number, searchUnit: number}} S @param {number} u */
const queryEnd = (S, u) => Math.min(S.searched, (u + 1) * S.searchUnit);

/** The first sampled query of sample unit `u`. @param {number} u */
const sampleFirst = u => u * SAMPLE_UNIT;
/** Past the last sampled query of sample unit `u`. @param {{sample: number}} S @param {number} u */
const sampleEnd = (S, u) => Math.min(S.sample, (u + 1) * SAMPLE_UNIT);

/**
 * How near a partition reaches a query: the squared distance of a row
 * `spread` (squared) from the center, seen from it at `cosine` to the query.
 *
 * @param {number} squared - The query's squared distance to the center
 * @param {number} spread
 * @param {number} cosine
 */
const reachOf = (squared, spread, cosine) => squared + spread - (squared * spread > 0 ? 2 * cosine * Math.sqrt(squared * spread) : 0);

/** The cosine at which a partition reaches as near as `distance` (squared): `reachOf` the other way round. */
function cosineAt(squared, spread, distance) {
  const nearer = squared + spread - distance;
  if (squared * spread > 0) return nearer / (2 * Math.sqrt(squared * spread));
  // Every row of it is as far as its center is: within the distance at any cosine, or at none.
  return nearer <= 0 ? -Infinity : Infinity;
}

/** The least whole number from `low` to `high` that `holds`, which every one above it does, `high` for certain. */
function leastFrom(low, high, holds) {
  while (low < high) {
    const middle = (low + high) >> 1;
    if (holds(middle)) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** The partition that holds place `p`, of a set's `partitions` that start at `bounds[bound]` and on. */
function partitionAt(bounds, bound, partitions, p) {
  let low = 0;
  let high = partitions - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (bounds[bound + middle + 1] > p) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * How many nearest rows sampled query `t` has in set `s`, `k` at most: those
 * the sample found, or in a set compared whole, whose finite rows are from
 * `start` to `end`, as many as it holds but the query itself.
 *
 * @param {Object} c - The unit's context
 * @param {number} t
 * @param {number} s
 * @param {number} start
 * @param {number} end
 */
function nearestOf(c, t, s, start, end) {
  const { k, row } = c.S;
  const { asking, needed } = c.v;
  if (groupPartitions(c, s) === 0) return Math.min(k, end - start - (asking[t] >= start && asking[t] < end ? 1 : 0));
  let has = 0;
  while (has < k && !Number.isNaN(needed[t * row + s * k + has])) has++;
  return has;
}

/**
 * One query compared with the rows of the partitions of a set that can hold
 * a near one: at most `k` into `found` and `foundDistance`, how many into
 * `one[0]`. Answers the rows it was compared with, centers among them.
 *
 * @param {Object} c - The unit's context
 * @param {number} position - The query's place in `rows`
 * @param {number} s - The set
 * @param {number} first - Its first center
 * @param {number} partitions - Of the set
 */
function lookIn(c, position, s, first, partitions) {
  const { d, k, n } = c.S;
  const { bounds, foundDistance, limits, near, nearDistance, one, spread } = c.v;
  const none = nonePointer(c.at.rows);
  const centers = n + first;
  const bound = first + s;
  const cosine = limits[2 * s];
  const start = bounds[bound];
  const end = bounds[bound + partitions];
  one[0] = 0;
  c.x.exact_rows(
    c.at.rows, d, Math.min(partitions, limits[2 * s + 1]), none, none, none, position, 1, centers, centers + partitions,
    none, c.at.near, c.at.nearDistance, 0, c.at.one, c.at.head
  );
  const taken = one[0];
  let compared = partitions;
  /** @param {number} from @param {number} to */
  const compare = (from, to) => {
    c.x.exact_rows(
      c.at.rows, d, k, c.at.member, none, none, position, 1, from, to,
      none, c.at.found, c.at.foundDistance, 0, c.at.one, c.at.head
    );
    compared += to - from;
  };
  one[0] = 0;
  for (let at = 0; at < taken; at++) {
    const l = near[at] - centers;
    // Each one looked in can bring the farthest row held nearer.
    if (one[0] === k && reachOf(nearDistance[at], spread[first + l], cosine) > foundDistance[k - 1]) continue;
    compare(bounds[bound + l], bounds[bound + l + 1]);
  }
  // Where those hold fewer than `k` rows, the set does.
  if (one[0] < k && taken < partitions) {
    one[0] = 0;
    compare(start, end);
  }
  return compared;
}

/**
 * A small latent of `references` rows and `queries` rows after them, for an
 * example of a search with queries: the rows around a few centres
 * (`exampleLatent`), every fifth query row a copy of a reference row (a query
 * equal to a cell, whose nearest is that cell at no distance), the first
 * reference row and the second query row not finite.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {number} references
 * @param {number} queries
 * @param {number} d
 * @returns {Float32Array}
 */
export function exampleQueries(rng, references, queries, d) {
  const latent = exampleLatent(rng, references + queries, d);
  if (references > 0) latent[0] = NaN;
  if (references > 1) {
    for (let q = 0; q < queries; q += 5) {
      const from = (1 + rng.below(references - 1)) * d;
      latent.copyWithin((references + q) * d, from, from + d);
    }
  }
  if (queries > 1) latent[(references + 1) * d] = Infinity;
  return latent;
}

export const SET_SEARCH = defineProgram({
  id: 'set-search',
  wasm: true,

  shape(params, lengths) {
    /** @returns {never} */
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'set-search': ${message}`);
    };
    const { d, k, sizes, width = d, queries = 0, partitionsFrom = PARTITIONS_FROM, sample: sampled = SAMPLE } = params;
    for (const [name, value] of /** @type {const} */ ([['d', d], ['k', k], ['width', width], ['partitionsFrom', partitionsFrom], ['sample', sampled]])) {
      if (!Number.isSafeInteger(value) || value < 1) refuse('set-search-count', `${name} is ${String(value)}, not a whole number of 1 or more.`);
    }
    if (d > width) refuse('set-search-columns', `d is ${d}: a row of the latent has ${formatCountOf(width, 'column')}.`);
    if (!Array.isArray(sizes) || sizes.length < 1 || sizes.some(size => !Number.isSafeInteger(size) || size < 0)) {
      refuse('set-search-sizes', 'sizes is the rows of each set, of one set or more, each a whole number of 0 or more.');
    }
    if (!Number.isSafeInteger(queries) || queries < 0) refuse('set-search-queries', `queries is ${String(queries)}, not a whole number of 0 or more.`);
    const q0 = sizes.reduce((sum, size) => sum + size, 0);
    const n = q0 + queries;
    // Rows without an order are the latent's, and every row a query is every row of the latent.
    const latentRows = lengths.order !== 0 && queries > 0 ? Math.floor(lengths.latent / width) : n;
    if (lengths.latent !== latentRows * width) refuse('set-search-latent-length', `the latent holds ${formatCountOf(lengths.latent, 'value')}, not the ${formatCountOf(latentRows, 'row')} of the sets and the queries, of ${width}.`);
    if (lengths.order !== 0 && lengths.order !== n) refuse('set-search-order', `order holds ${formatCountOf(lengths.order, 'row')}: one for each row of the sets and each query (${n}), or none.`);
    const searched = queries > 0 ? queries : n;
    let centers = 0;
    let mostCenters = 0;
    let assigned = 0;
    let wholeRows = 0;
    let cutRows = 0;
    let lookedRows = 0;
    for (const rows of sizes) {
      if (!isCut(rows, searched, partitionsFrom, sampled)) {
        wholeRows += rows;
        continue;
      }
      const partitions = partitionsOf(rows);
      centers += partitions;
      mostCenters = Math.max(mostCenters, partitions);
      assigned += rows * partitions;
      cutRows += rows;
      lookedRows += Math.ceil((Math.min(PARTITIONS_EXPECTED, partitions) * rows) / partitions) + partitions;
    }
    const rowUnit = rowUnitOf(n);
    const searchUnit = rowUnitOf(searched);
    // Where no set is cut there is nothing to measure.
    const sample = cutRows > 0 ? sampled : 0;
    return {
      n, latentRows, d, k, width, q0, queries, sets: sizes.length, groups: sizes.length + (queries > 0 ? 1 : 0), row: sizes.length * k,
      partitionsFrom, sampled, ordered: lengths.order === 0 ? 0 : 1,
      centers, mostCenters, assigned, wholeRows, cutRows, lookedRows,
      searched, sample, sampleUnits: Math.ceil(sample / SAMPLE_UNIT),
      rowUnit, rowUnits: Math.ceil(n / rowUnit), searchUnit, searchUnits: Math.ceil(searched / searchUnit),
      centerUnits: Math.ceil(centers / CENTER_UNIT),
    };
  },

  buffers: S => ({
    latent: { type: 'f32', length: S.latentRows * S.width, role: 'input', row: S.width },
    order: { type: 'i32', length: S.ordered * S.n, role: 'input' },
    knnIndices: { type: 'i32', length: S.searched * S.row, role: 'output', row: S.row },
    knnDistances: { type: 'f32', length: S.searched * S.row, role: 'output', row: S.row },
    // The searched columns of every row, group after group, then the centers: one buffer, since the kernel compares
    // rows of one. In a group its partitions follow one another, then its rows that are not finite.
    rows: { type: 'f32', length: (S.n + S.centers) * S.d, role: 'state' },
    // By place in `rows` before the rows move: the center nearest, counted from the first set's first; -1: not finite.
    center: { type: 'i32', length: S.n, role: 'state' },
    // By place in `rows`: the place its row came from until the rows move, then the latent's row it is.
    member: { type: 'i32', length: S.n, role: 'state' },
    // By query: its place in `rows`, or -1 where it is not finite.
    place: { type: 'i32', length: S.searched, role: 'state' },
    // By group, one more than its partitions: where each starts in `rows`, and last where its finite rows end.
    bounds: { type: 'i32', length: S.centers + S.groups, role: 'state' },
    // By center: how far the rows of its partition lie from it, the mean of their squared distances.
    spread: { type: 'f32', length: S.centers, role: 'state' },
    // By sampled query: its place in `rows`, or -1 where it is not finite.
    asking: { type: 'i32', length: S.sample, role: 'state' },
    // By sampled query, as its row of the result: the cosine that lets in the partition of the entry (NaN: no entry),
    // and how many centers from the nearest on let it in.
    needed: { type: 'f32', length: S.sample * S.row, role: 'state' },
    nearer: { type: 'f32', length: S.sample * S.row, role: 'state' },
    // By sampled query and set: the squared distance of the farthest of its `k` nearest rows there (infinity: it has
    // fewer), and how many of them the search finds.
    farthest: { type: 'f32', length: S.sample * S.sets, role: 'state' },
    hits: { type: 'i32', length: S.sample * S.sets, role: 'state' },
    // By sampled query and set: the rows it was compared with to find them.
    compared: { type: 'i32', length: S.sample * S.sets, role: 'state' },
    // By set: 1 where it was cut and its partitions turned out to be worth nothing, so it is compared whole.
    whole: { type: 'i32', length: S.sets, role: 'state' },
    // By set: the cosine its partitions reach with, and how many of them are looked in at most.
    limits: { type: 'f32', length: 2 * S.sets, role: 'state' },
    head: { type: 'f32', length: EXACT_BLOCK, role: 'scratch' },
    near: { type: 'i32', length: Math.max(S.rowUnit, S.mostCenters), role: 'scratch' },
    nearDistance: { type: 'f32', length: Math.max(S.rowUnit, S.mostCenters), role: 'scratch' },
    count: { type: 'i32', length: Math.max(S.rowUnit, SAMPLE_UNIT), role: 'scratch' },
    one: { type: 'i32', length: 1, role: 'scratch' },
    found: { type: 'i32', length: Math.max(S.searchUnit, SAMPLE_UNIT) * S.k, role: 'scratch' },
    foundDistance: { type: 'f32', length: Math.max(S.searchUnit, SAMPLE_UNIT) * S.k, role: 'scratch' },
    asked: { type: 'i32', length: Math.max(S.searchUnit, SAMPLE_UNIT), role: 'scratch' },
    query: { type: 'i32', length: S.searchUnit, role: 'scratch' },
    turn: { type: 'i32', length: Math.max(S.searchUnit, SAMPLE_UNIT), role: 'scratch' },
    cursor: { type: 'i32', length: Object.keys(CURSOR).length, role: 'scratch' },
    sum: { type: 'f64', length: S.d, role: 'scratch' },
    moved: { type: 'f32', length: S.d, role: 'scratch' },
    tally: { type: 'i32', length: Math.max(1, S.mostCenters), role: 'scratch' },
    // By set: what `needed` holds of it, ascending, then `nearer` in the same way, and how many each. By sampled query:
    // its nearest rows over all sets, and those of them in sets compared whole.
    sorted: { type: 'f32', length: 2 * S.sample * S.row, role: 'scratch' },
    held: { type: 'i32', length: S.sets, role: 'scratch' },
    // By set: the last of its ascending numbers its limits let in, at least.
    least: { type: 'i32', length: S.sets, role: 'scratch' },
    has: { type: 'i32', length: S.sample, role: 'scratch' },
    kept: { type: 'i32', length: S.sample, role: 'scratch' },
    shares: { type: 'f64', length: S.sample, role: 'scratch' },
  }),

  phases: {
    // The searched columns of the rows, in the groups' order.
    copy: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => Float32Array.BYTES_PER_ELEMENT * S.n * S.d + b.center,
      writes: (S, a, u, P, into) => {
        into.write('rows', rowFirst(S, u) * S.d, rowEnd(S, u) * S.d);
        into.write('center', rowFirst(S, u), rowEnd(S, u));
      },
      // The finite rows, and the first of them (`rowsThenFirst`).
      partial: 2,
      merged: 2,
      merge: rowsThenFirst,
      run(c, u) {
        const { d, width, ordered } = c.S;
        const { latent, order, rows, center } = c.v;
        const end = rowEnd(c.S, u);
        for (let p = rowFirst(c.S, u); p < end; p++) {
          const from = (ordered === 1 ? order[p] : p) * width;
          let finite = 0;
          for (let t = 0; t < d; t++) {
            const value = latent[from + t];
            rows[p * d + t] = value;
            // A finite value less itself is 0, any other's is NaN.
            finite += value - value;
          }
          center[p] = finite === 0 ? 0 : -1;
          if (finite === 0 && c.part[0]++ === 0) c.part[1] = p;
        }
      },
    },

    apart: apartPhase('rows', 'center', 0),

    // Each set's first centers: finite rows of it, evenly spaced.
    seed: {
      units: () => 1,
      scratch: [],
      sends: S => Float32Array.BYTES_PER_ELEMENT * S.centers * S.d,
      writes: (S, a, u, P, into) => into.write('rows', S.n * S.d, (S.n + S.centers) * S.d),
      run(c) {
        const { n, d, sets } = c.S;
        const { rows, center } = c.v;
        for (let s = 0, start = 0, first = 0; s < sets; s++) {
          const size = groupRows(c, s);
          const partitions = groupPartitions(c, s);
          let finite = 0;
          for (let p = start; p < start + size; p++) if (center[p] >= 0) finite++;
          let made = 0;
          for (let p = start, seen = 0; p < start + size; p++) {
            if (center[p] < 0) continue;
            // The middle of each of the set's equal stretches of finite rows; fewer rows than stretches give one twice.
            while (made < partitions && Math.floor(((made + 0.5) * finite) / partitions) === seen) {
              const to = (n + first + made) * d;
              for (let t = 0; t < d; t++) rows[to + t] = rows[p * d + t];
              made++;
            }
            seen++;
          }
          // A set with no finite row: centers nothing is near.
          rows.fill(NaN, (n + first + made) * d, (n + first + partitions) * d);
          start += size;
          first += partitions;
        }
      },
    },

    // Each row's nearest center of its set.
    assign: {
      units: S => S.rowUnits,
      scratch: ['count', 'head', 'near', 'nearDistance'],
      sends: (S, b) => b.center,
      writes: (S, a, u, P, into) => into.write('center', rowFirst(S, u), rowEnd(S, u)),
      // A stretch of the unit's rows a step.
      run(c, u) {
        const { n, d, sets, mostCenters } = c.S;
        const { center, count, near } = c.v;
        const none = nonePointer(c.at.rows);
        const stretch = Math.max(1, Math.floor(EXACT_CALL_DISTANCES / mostCenters));
        const from = rowFirst(c.S, u) + c.step * stretch;
        const to = Math.min(rowEnd(c.S, u), from + stretch);
        for (let s = 0, start = 0, first = 0; s < sets && start < to; s++) {
          const size = groupRows(c, s);
          const partitions = groupPartitions(c, s);
          const p0 = Math.max(from, start);
          const rows = Math.min(to, start + size) - p0;
          if (partitions > 0 && rows > 0) {
            count.fill(0, 0, rows);
            c.x.exact_rows(
              c.at.rows, d, 1, none, none, none, p0, rows, n + first, n + first + partitions,
              none, c.at.near, c.at.nearDistance, 0, c.at.count, c.at.head
            );
            for (let t = 0; t < rows; t++) if (center[p0 + t] >= 0) center[p0 + t] = count[t] > 0 ? near[t] - n : first;
          }
          start += size;
          first += partitions;
        }
        return to < rowEnd(c.S, u) ? AGAIN : undefined;
      },
    },

    // The rows of each partition together, in their order, a group's rows that are not finite after its partitions.
    sort: {
      units: () => 1,
      scratch: ['tally'],
      sends: (S, b) => b.member + b.bounds,
      writes: (S, a, u, P, into) => {
        into.write('member', 0, S.n);
        into.write('bounds', 0, S.centers + S.groups);
      },
      run(c) {
        const { groups } = c.S;
        const { center, member, bounds, tally } = c.v;
        for (let g = 0, start = 0, first = 0; g < groups; g++) {
          const size = groupRows(c, g);
          const partitions = groupPartitions(c, g);
          const bound = first + g;
          const cells = Math.max(1, partitions);
          tally.fill(0, 0, cells);
          for (let p = start; p < start + size; p++) if (center[p] >= 0) tally[partitions === 0 ? 0 : center[p] - first]++;
          let at = start;
          for (let l = 0; l < cells; l++) {
            const rows = tally[l];
            if (partitions > 0) bounds[bound + l] = at;
            tally[l] = at;
            at += rows;
          }
          bounds[bound + partitions] = at;
          for (let p = start; p < start + size; p++) {
            if (center[p] < 0) member[at++] = p;
            else member[tally[partitions === 0 ? 0 : center[p] - first]++] = p;
          }
          start += size;
          first += partitions;
        }
      },
    },

    // Each center the mean of the rows nearest it, added in their order; one with none stays.
    means: {
      units: S => S.centerUnits,
      scratch: ['sum'],
      sends: S => Float32Array.BYTES_PER_ELEMENT * S.centers * S.d,
      writes: (S, a, u, P, into) => into.write('rows', (S.n + u * CENTER_UNIT) * S.d, (S.n + Math.min(S.centers, (u + 1) * CENTER_UNIT)) * S.d),
      run(c, u) {
        const { n, d } = c.S;
        const { rows, member, bounds, sum } = c.v;
        eachCenter(c, u, (l, s) => {
          const m0 = bounds[l + s];
          const m1 = bounds[l + s + 1];
          if (m0 === m1) return;
          sum.fill(0);
          for (let m = m0; m < m1; m++) {
            const row = member[m] * d;
            for (let t = 0; t < d; t++) sum[t] += rows[row + t];
          }
          for (let t = 0; t < d; t++) rows[(n + l) * d + t] = sum[t] / (m1 - m0);
        });
      },
    },

    // The rows into the partitions' order, which latent row each is, and where each query is.
    move: {
      units: () => 1,
      scratch: ['moved'],
      sends: (S, b) => Float32Array.BYTES_PER_ELEMENT * S.n * S.d + b.member + b.place,
      writes: (S, a, u, P, into) => {
        into.write('rows', 0, S.n * S.d);
        into.write('member', 0, S.n);
        into.write('place', 0, S.searched);
      },
      run(c) {
        const { n, d, groups, queries, q0, ordered } = c.S;
        const { member, place, bounds, order } = c.v;
        c.x.permute_rows(c.at.rows, n, d, c.at.member, c.at.moved);
        for (let g = 0, start = 0, first = 0; g < groups; g++) {
          const size = groupRows(c, g);
          const partitions = groupPartitions(c, g);
          const finite = bounds[first + g + partitions];
          for (let p = start; p < start + size; p++) {
            const from = member[p];
            const row = ordered === 1 ? order[from] : from;
            member[p] = row;
            if (queries === 0) place[row] = p < finite ? p : -1;
            else if (from >= q0) place[from - q0] = p < finite ? p : -1;
          }
          start += size;
          first += partitions;
        }
      },
    },

    // How far the rows of each partition lie from its center: the mean of their squared distances.
    spread: {
      units: S => S.centerUnits,
      scratch: ['nearDistance'],
      sends: (S, b) => b.spread,
      writes: (S, a, u, P, into) => into.write('spread', u * CENTER_UNIT, Math.min(S.centers, (u + 1) * CENTER_UNIT)),
      run(c, u) {
        const { n, d, rowUnit } = c.S;
        const { bounds, nearDistance, spread } = c.v;
        eachCenter(c, u, (l, s) => {
          const m0 = bounds[l + s];
          const m1 = bounds[l + s + 1];
          let sum = 0;
          for (let m = m0; m < m1; m += rowUnit) {
            const stop = Math.min(m1, m + rowUnit);
            c.x.row_distances(c.at.rows, d, n + l, m, stop, c.at.nearDistance);
            for (let t = 0; t < stop - m; t++) sum += nearDistance[t];
          }
          spread[l] = m1 > m0 ? sum / (m1 - m0) : 0;
        });
      },
    },

    // A sample of the queries (one of every equal stretch of them) compared with every row of the sets that were cut:
    // what lets in the partition of each of its nearest rows.
    sample: {
      units: S => S.sampleUnits,
      scratch: ['asked', 'count', 'cursor', 'found', 'foundDistance', 'head', 'nearDistance', 'turn'],
      sends: (S, b) => b.asking + b.needed + b.nearer + b.farthest,
      writes: (S, a, u, P, into) => {
        into.write('asking', sampleFirst(u), sampleEnd(S, u));
        into.write('needed', sampleFirst(u) * S.row, sampleEnd(S, u) * S.row);
        into.write('nearer', sampleFirst(u) * S.row, sampleEnd(S, u) * S.row);
        into.write('farthest', sampleFirst(u) * S.sets, sampleEnd(S, u) * S.sets);
      },
      run(c, u) {
        const { S, v } = c;
        const { n, d, k, row, sets, searched, sample } = S;
        const { asked, asking, bounds, count, cursor, farthest, found, foundDistance, nearDistance, nearer, needed, place, spread, turn } = v;
        const from = sampleFirst(u);
        const to = sampleEnd(S, u);
        const none = nonePointer(c.at.rows);
        const stretch = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / (to - from) / EXACT_BLOCK) * EXACT_BLOCK);
        if (c.step === 0) {
          needed.fill(NaN, from * row, to * row);
          nearer.fill(0, from * row, to * row);
          farthest.fill(Infinity, from * sets, to * sets);
          const key = key3(0, 0, 0);
          let finite = 0;
          for (let t = from; t < to; t++) {
            const lo = Math.floor((t * searched) / sample);
            const hi = Math.floor(((t + 1) * searched) / sample);
            asking[t] = place[lo + below(draw(key, t), hi - lo)];
            if (asking[t] < 0) continue;
            turn[finite] = t;
            asked[finite++] = asking[t];
          }
          cursor[CURSOR.set] = 0;
          cursor[CURSOR.at] = 0;
          cursor[CURSOR.first] = finite;
        }
        const finite = cursor[CURSOR.first];
        for (let s = 0, start = 0, first = 0; s < sets; s++) {
          const partitions = groupPartitions(c, s);
          const bound = first + s;
          const end = bounds[bound + partitions];
          if (s === cursor[CURSOR.set]) {
            // A set compared whole has nothing to measure.
            if (partitions > 0) {
              const j0 = start + cursor[CURSOR.at];
              const j1 = Math.min(end, j0 + stretch);
              if (j0 === start) count.fill(0, 0, finite);
              c.x.exact_rows(
                c.at.rows, d, k, c.at.member, none, c.at.asked, 0, finite, j0, j1,
                none, c.at.found, c.at.foundDistance, 0, c.at.count, c.at.head
              );
              if (j1 < end) {
                cursor[CURSOR.at] = j1 - start;
                return AGAIN;
              }
              for (let q = 0; q < finite; q++) {
                const far = count[q] === k ? foundDistance[q * k + k - 1] : Infinity;
                farthest[turn[q] * sets + s] = far;
                c.x.row_distances(c.at.rows, d, asked[q], n + first, n + first + partitions, c.at.nearDistance);
                for (let e = 0; e < count[q]; e++) {
                  const l = partitionAt(bounds, bound, partitions, found[q * k + e]);
                  const entry = turn[q] * row + s * k + e;
                  needed[entry] = cosineAt(nearDistance[l], spread[first + l], far);
                  // Of centers at one distance the first is the nearer, as the kernel orders them.
                  nearer[entry] = 1;
                  for (let o = 0; o < partitions; o++) if (nearDistance[o] < nearDistance[l] || (nearDistance[o] === nearDistance[l] && o < l)) nearer[entry]++;
                }
              }
              cursor[CURSOR.at] = 0;
              cursor[CURSOR.set]++;
              return s + 1 < sets ? AGAIN : undefined;
            }
            cursor[CURSOR.set]++;
          }
          start += groupRows(c, s);
          first += partitions;
        }
        return undefined;
      },
    },

    // For each set that was cut, its two limits. Each lets in the same share of what the sample found in the set: the
    // smallest at which both together keep `SHARE_WANTED` of it, and at which all but one sampled query in a hundred
    // keep, of their rows over all sets, what the recall is held to.
    choose: {
      units: () => 1,
      scratch: ['has', 'held', 'kept', 'least', 'sorted'],
      sends: (S, b) => b.limits,
      writes: (S, a, u, P, into) => into.write('limits', 0, 2 * S.sets),
      run(c) {
        const { k, row, sets, sample } = c.S;
        const { asking, bounds, limits, needed, nearer, has, held, kept, least, sorted } = c.v;
        // Where the numbers of set `s` start in `sorted`: its cosines, then, `counts` further on, its counts of centers.
        const starts = s => s * sample * k;
        const counts = sample * row;
        has.fill(0, 0, sample);
        kept.fill(0, 0, sample);
        held.fill(0, 0, sets);
        let queries = 0;
        for (let t = 0; t < sample; t++) {
          if (asking[t] < 0) continue;
          for (let s = 0, start = 0, first = 0; s < sets; s++) {
            const partitions = groupPartitions(c, s);
            const here = nearestOf(c, t, s, start, bounds[first + s + partitions]);
            has[t] += here;
            // Compared whole, every one is found.
            if (partitions === 0) kept[t] += here;
            else {
              for (let e = 0; e < here; e++) {
                sorted[starts(s) + held[s]] = needed[t * row + s * k + e];
                sorted[counts + starts(s) + held[s]++] = nearer[t * row + s * k + e];
              }
            }
            start += groupRows(c, s);
            first += partitions;
          }
          if (has[t] > 0) queries++;
        }
        /** The limits of set `s` that each let in the first `last + 1` of its ascending numbers. */
        const limitAt = (s, last) => {
          limits[2 * s] = sorted[starts(s) + last];
          limits[2 * s + 1] = sorted[counts + starts(s) + last];
        };
        /** How many of its nearest rows in set `s` sampled query `t` keeps within the set's limits. */
        const within = (t, s) => {
          let keeps = 0;
          // NaN, past a query's entries and in a set compared whole, is within no limit.
          for (let e = t * row + s * k; e < t * row + (s + 1) * k; e++) if (needed[e] <= limits[2 * s] && nearer[e] <= limits[2 * s + 1]) keeps++;
          return keeps;
        };
        let most = 0;
        for (let s = 0; s < sets; s++) {
          // A set the sample found nothing in, or compared whole, has no limit.
          limits.fill(Infinity, 2 * s, 2 * s + 2);
          if (held[s] === 0) continue;
          sortInPlace(sorted, starts(s), starts(s) + held[s]);
          sortInPlace(sorted, counts + starts(s), counts + starts(s) + held[s]);
          most = Math.max(most, held[s]);
          least[s] = leastFrom(0, held[s] - 1, last => {
            limitAt(s, last);
            let keeps = 0;
            for (let t = 0; t < sample; t++) keeps += within(t, s);
            return keeps >= SHARE_WANTED * held[s];
          });
        }
        /** Each set's limits at the share `rank` of `most`, and at its own least where that lets in more. */
        const limitAll = rank => {
          for (let s = 0; s < sets; s++) if (held[s] > 0) limitAt(s, Math.max(least[s], Math.ceil((rank * held[s]) / most) - 1));
        };
        limitAll(leastFrom(0, most, rank => {
          limitAll(rank);
          let short = 0;
          for (let t = 0; t < sample; t++) {
            if (has[t] === 0) continue;
            let keeps = kept[t];
            for (let s = 0; s < sets; s++) keeps += within(t, s);
            if (keeps / has[t] < RECALL_BAR.firstPercentile) short++;
          }
          return short <= Math.floor(queries / 100);
        }));
      },
    },

    // The sampled queries looked up as every query is: how many of their nearest rows each set gives them, and how many
    // rows that took.
    lookup: {
      units: S => S.sampleUnits,
      scratch: ['found', 'foundDistance', 'head', 'near', 'nearDistance', 'one'],
      sends: (S, b) => b.hits + b.compared,
      writes: (S, a, u, P, into) => {
        into.write('hits', sampleFirst(u) * S.sets, sampleEnd(S, u) * S.sets);
        into.write('compared', sampleFirst(u) * S.sets, sampleEnd(S, u) * S.sets);
      },
      run(c, u) {
        const { sets } = c.S;
        const { asking, compared, farthest, foundDistance, hits, one } = c.v;
        const to = sampleEnd(c.S, u);
        hits.fill(0, sampleFirst(u) * sets, to * sets);
        compared.fill(0, sampleFirst(u) * sets, to * sets);
        for (let s = 0, first = 0; s < sets; s++) {
          const partitions = groupPartitions(c, s);
          if (partitions === 0) continue;
          for (let t = sampleFirst(u); t < to; t++) {
            if (asking[t] < 0) continue;
            compared[t * sets + s] = lookIn(c, asking[t], s, first, partitions);
            // A row as near as the farthest of the nearest is one of them.
            for (let e = 0; e < one[0]; e++) if (foundDistance[e] <= farthest[t * sets + s]) hits[t * sets + s]++;
          }
          first += partitions;
        }
      },
    },

    // What the sample says of the search: the sets whose partitions are worth nothing, the summary's recalls, how many
    // queries were sampled and the rows they were compared with.
    recall: {
      units: () => 1,
      scratch: ['shares'],
      sends: (S, b) => b.whole,
      writes: (S, a, u, P, into) => into.write('whole', 0, S.sets),
      partial: 7,
      run(c) {
        const { sets, sample } = c.S;
        const { asking, bounds, compared, hits, shares, whole } = c.v;
        let lookedUp = 0;
        for (let s = 0, start = 0, first = 0; s < sets; s++) {
          const partitions = groupPartitions(c, s);
          const rows = bounds[first + s + partitions] - start;
          let looked = 0;
          let all = 0;
          for (let t = 0; t < sample; t++) {
            if (asking[t] < 0) continue;
            looked += compared[t * sets + s];
            all += rows;
          }
          whole[s] = partitions > 0 && SCATTERED_COST * looked >= all ? 1 : 0;
          lookedUp += looked;
          start += groupRows(c, s);
          first += partitions;
        }
        let queries = 0;
        let sum = 0;
        let asked = 0;
        let missed = 0;
        for (let t = 0; t < sample; t++) {
          if (asking[t] < 0) continue;
          let has = 0;
          let finds = 0;
          for (let s = 0, start = 0, first = 0; s < sets; s++) {
            const partitions = groupPartitions(c, s);
            const here = nearestOf(c, t, s, start, bounds[first + s + partitions]);
            // Compared whole, every one is found.
            const found = partitions === 0 || whole[s] === 1 ? here : hits[t * sets + s];
            has += here;
            finds += found;
            if (here > 0) asked++;
            if (here > 0 && found === 0) missed++;
            start += groupRows(c, s);
            first += partitions;
          }
          if (has > 0) shares[queries++] = finds / has;
        }
        let least = 1;
        for (let s = 0; s < sets; s++) {
          if (groupPartitions(c, s) === 0 || whole[s] === 1) continue;
          let has = 0;
          let finds = 0;
          for (let t = 0; t < sample; t++) {
            has += asking[t] < 0 ? 0 : nearestOf(c, t, s, 0, 0);
            finds += hits[t * sets + s];
          }
          if (has > 0) least = Math.min(least, finds / has);
        }
        sortInPlace(shares, 0, queries);
        for (let t = 0; t < queries; t++) sum += shares[t];
        c.part[0] = queries > 0 ? sum / queries : 1;
        c.part[1] = queries > 0 ? shares[Math.floor(queries / 100)] : 1;
        c.part[2] = queries > 0 ? shares[Math.floor(queries / 10)] : 1;
        c.part[3] = least;
        c.part[4] = asked > 0 ? missed / asked : 0;
        c.part[5] = queries;
        c.part[6] = lookedUp;
      },
    },

    // The queries of a unit, those near one another in turn, against set after set. Answers the finite queries, the
    // entries found, and the rows compared in whole sets and in partitions.
    search: {
      units: S => S.searchUnits,
      scratch: ['asked', 'count', 'cursor', 'found', 'foundDistance', 'head', 'near', 'nearDistance', 'one', 'query', 'turn'],
      sends: (S, b) => b.knnIndices + b.knnDistances,
      weight: (S, a, u) => queryEnd(S, u) - queryFirst(S, u),
      writes: (S, a, u, P, into) => {
        into.write('knnIndices', queryFirst(S, u) * S.row, queryEnd(S, u) * S.row);
        into.write('knnDistances', queryFirst(S, u) * S.row, queryEnd(S, u) * S.row);
      },
      partial: 4,
      run(c, u) {
        const { S, v } = c;
        const { d, k, row, sets } = S;
        const { asked, bounds, count, cursor, found, foundDistance, knnIndices, knnDistances, member, one, place, query, turn, whole } = v;
        const from = queryFirst(S, u);
        const cells = queryEnd(S, u) - from;
        if (c.step === 0) {
          knnIndices.fill(-1, from * row, (from + cells) * row);
          knnDistances.fill(Infinity, from * row, (from + cells) * row);
          let finite = 0;
          for (let t = 0; t < cells; t++) {
            query[t] = place[from + t];
            if (query[t] >= 0) turn[finite++] = t;
          }
          orderByKey(turn, 0, finite, query);
          for (let q = 0; q < finite; q++) asked[q] = query[turn[q]];
          cursor[CURSOR.set] = 0;
          cursor[CURSOR.at] = 0;
          cursor[CURSOR.first] = finite;
          c.part[0] = finite;
        }
        const finite = cursor[CURSOR.first];
        const none = nonePointer(c.at.rows);
        let left = EXACT_CALL_DISTANCES;
        for (let s = 0, start = 0, first = 0; s < sets; s++) {
          const partitions = groupPartitions(c, s);
          const bound = first + s;
          const end = bounds[bound + partitions];
          if (s === cursor[CURSOR.set]) {
            if (left <= 0) return AGAIN;
            if (partitions === 0 || whole[s] === 1) {
              const j0 = start + cursor[CURSOR.at];
              const j1 = Math.min(end, j0 + Math.max(1, Math.ceil(left / Math.max(1, finite) / EXACT_BLOCK)) * EXACT_BLOCK);
              if (j0 === start) count.fill(0, 0, finite);
              c.x.exact_rows(
                c.at.rows, d, k, c.at.member, none, c.at.asked, 0, finite, j0, j1,
                none, c.at.found, c.at.foundDistance, 0, c.at.count, c.at.head
              );
              left -= (j1 - j0) * finite;
              c.part[2] += (j1 - j0) * finite;
              if (j1 < end) {
                cursor[CURSOR.at] = j1 - start;
                return AGAIN;
              }
              for (let q = 0; q < finite; q++) {
                const out = (from + turn[q]) * row + s * k;
                for (let e = 0; e < count[q]; e++) {
                  knnIndices[out + e] = member[found[q * k + e]];
                  knnDistances[out + e] = foundDistance[q * k + e];
                }
                c.part[1] += count[q];
              }
            } else {
              for (; cursor[CURSOR.at] < finite; cursor[CURSOR.at]++) {
                if (left <= 0) return AGAIN;
                const q = cursor[CURSOR.at];
                const compared = lookIn(c, asked[q], s, first, partitions);
                left -= compared;
                c.part[3] += compared;
                const out = (from + turn[q]) * row + s * k;
                for (let e = 0; e < one[0]; e++) {
                  knnIndices[out + e] = member[found[e]];
                  knnDistances[out + e] = foundDistance[e];
                }
                c.part[1] += one[0];
              }
            }
            cursor[CURSOR.set]++;
            cursor[CURSOR.at] = 0;
          }
          start += groupRows(c, s);
          first += partitions;
        }
        return undefined;
      },
    },
  },

  *plan(S) {
    const [placed, first] = yield ['copy'];
    // Cells against a reference are placed among it, wherever they lie: only sets compared with one another need a distance.
    if (S.queries === 0) yield* requireApart(placed, first);
    if (S.centers > 0) {
      yield ['seed'];
      for (let step = 0; step < LLOYD_STEPS; step++) {
        yield ['assign'];
        yield ['sort'];
        yield ['means'];
      }
      yield ['assign'];
    }
    yield ['sort'];
    yield ['move'];
    let measured = [1, 1, 1, 1, 0, 0, 0];
    if (S.centers > 0) {
      yield ['spread'];
      yield ['sample'];
      yield ['choose'];
      yield ['lookup'];
      measured = Array.from(yield ['recall']);
    }
    const [recallMean, recallP1, recallP10, recallLeast, missed, recallSampled, lookedUp] = measured;
    const [cells, entries, whole, looked] = yield ['search'];
    return { summary: { cells, nonFinite: S.searched - cells, entries, whole, looked, lookedUp, recallMean, recallP1, recallP10, recallLeast, missed, recallSampled } };
  },

  // Coordinates compared, about: a comparison is d of them. How much of a cut set is looked at is known once the
  // sample is taken, and a run says what it did. Before, the sets' own rows are taken to look in the partitions
  // expected; other queries, which may lie anywhere, at the most: every row of the set, compared whole (mappings
  // between studies looked at up to half of that, developer doc 40, the search in several sets).
  work(S, params, done) {
    const { n, d, sample, row, searched } = S;
    const cut = S.centers > 0 ? 1 : 0;
    /** A count the sample decides: the most, and what most searches do of it. */
    const most = (count, expected) => (cut === 1 && S.queries > 0 && done === undefined ? { count, atMost: /** @type {const} */ (true), expected: Math.min(count, expected) } : { count });
    const looked = done?.looked ?? searched * S.lookedRows;
    const lookedUp = done?.lookedUp ?? sample * (S.queries > 0 ? S.cutRows + S.centers : S.lookedRows);
    const compared = S.queries > 0 && done === undefined ? searched * (S.wholeRows + S.cutRows) : (done?.whole ?? searched * S.wholeRows) + SCATTERED_COST * looked;
    return [
      { phase: 'copy', count: n * d, calls: 1 },
      ...(S.queries === 0 ? [APART_WORK(S)] : []),
      { phase: 'seed', count: cut * n, calls: cut },
      { phase: 'assign', count: (LLOYD_STEPS + 1) * S.assigned * d, calls: cut * (LLOYD_STEPS + 1) },
      { phase: 'sort', count: (cut * LLOYD_STEPS + 1) * n, calls: cut * LLOYD_STEPS + 1 },
      { phase: 'means', count: cut * LLOYD_STEPS * n * d, calls: cut * LLOYD_STEPS },
      { phase: 'move', count: n * d, calls: 1 },
      { phase: 'spread', count: cut * n * d, calls: cut },
      { phase: 'sample', count: sample * S.cutRows * d, calls: cut },
      { phase: 'choose', count: sample * row, calls: cut },
      { phase: 'lookup', calls: cut, ...most(SCATTERED_COST * lookedUp * d, SCATTERED_COST * sample * S.lookedRows * d) },
      { phase: 'recall', count: sample * row, calls: cut },
      { phase: 'search', calls: 1, ...most(compared * d, searched * (S.wholeRows + SCATTERED_COST * S.lookedRows) * d) },
    ];
  },

  // One worker's nanoseconds for one count, as one of a gang of every worker takes it, for a price before this machine
  // has run the program (measured: developer doc 40, the neighbor search).
  rates: {
    shared: { copy: 5, apart: 5, seed: 20, assign: 0.14, sort: 10, means: 3.3, move: 1.1, spread: 0.8, sample: 0.11, choose: 250, lookup: 0.17, recall: 35, search: 0.14 },
    handed: { copy: 10, apart: 10, seed: 25, assign: 0.18, sort: 12, means: 4.2, move: 2.5, spread: 0.9, sample: 0.12, choose: 250, lookup: 0.18, recall: 40, search: 0.15 },
  },

  examples: [
    {
      name: 'every row a query, sets of unequal size, some cut, copies of a row across them, rows that are not finite, an order',
      params: { d: 13, k: 3, sizes: [900, 3, 420, 87, 1500], partitionsFrom: 400, sample: 60 },
      inputs: rng => {
        const latent = exampleLatent(rng, 2910, 13);
        for (let copy = 1; copy <= 12; copy++) latent.copyWithin(copy * 230 * 13, 0, 13);
        latent[5 * 13] = NaN;
        latent[2908 * 13 + 12] = Infinity;
        return { latent, order: Int32Array.from({ length: 2910 }, (_, at) => (at * 7) % 2910) };
      },
    },
    {
      name: 'queries against sets of a wider latent, its first columns, one set of rows that are not finite',
      params: { d: 5, width: 7, k: 4, sizes: [700, 520], queries: 610, partitionsFrom: 300, sample: 40 },
      inputs: rng => {
        const latent = exampleQueries(rng, 1220, 610, 7);
        for (let row = 700; row < 1220; row++) latent[row * 7 + 2] = NaN;
        return { latent, order: new Int32Array(0) };
      },
    },
    {
      name: 'queries against a set whose rows lie everywhere, whose partitions are worth nothing, and one whose rows lie in groups',
      params: { d: 24, k: 4, sizes: [640, 700], queries: 500, partitionsFrom: 300, sample: 40 },
      inputs: rng => {
        const latent = exampleLatent(rng, 1840, 24);
        for (let i = 0; i < 640 * 24; i++) latent[i] = rng.unit() * 12;
        return { latent, order: new Int32Array(0) };
      },
    },
    {
      name: 'sets compared whole, one of no row, one of fewer than asked for',
      params: { d: 3, k: 5, sizes: [130, 0, 4] },
      inputs: rng => ({ latent: exampleLatent(rng, 134, 3), order: new Int32Array(0) }),
    },
    {
      name: 'queries against one set',
      params: { d: 9, k: 6, sizes: [370], queries: 230 },
      inputs: rng => ({ latent: exampleQueries(rng, 370, 230, 9), order: new Int32Array(0) }),
    },
    {
      name: 'some rows of a latent, by an order that asks for rows of the set and rows beside it',
      params: { d: 6, k: 5, sizes: [260], queries: 80 },
      inputs: rng => ({
        latent: exampleQueries(rng, 260, 140, 6),
        order: Int32Array.from({ length: 340 }, (_, at) => (at < 260 ? at : at < 300 ? (at - 260) * 6 : 260 + (at - 300) * 3)),
      }),
    },
    {
      name: 'no row',
      params: { d: 2, k: 1, sizes: [0] },
      inputs: () => ({ latent: new Float32Array(0), order: new Int32Array(0) }),
    },
  ],
});
