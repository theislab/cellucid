/**
 * @fileoverview How much of each cell is ambient RNA, by DecontX (Yang et
 * al. 2020), from the counts read as a stream. The counts of a cell are taken
 * as a mixture of two profiles over the genes: φ, its cluster's own, and η,
 * the sample's ambient RNA; θ is the share of its molecules that are its own.
 * Expectation and maximisation in turn, each sample by itself:
 *
 * - of a gene's count x in a cell of cluster k, x / (1 + (η / φ)·(1 − θ) / θ)
 *   is the cell's own;
 * - φ is the cluster's sum of those over the genes, as shares; η the same of
 *   the sample's other clusters together, or, of a sample with droplets that
 *   held no cell, those droplets' own profile, which never moves;
 * - θ is a cell's own share, drawn to the cells' together by a Beta prior
 *   whose two parameters δ are fitted to the shares each round (their most
 *   likely values, by Newton's method).
 *
 * A sample is through when no θ of its cells moves by `tolerance`, or after
 * `rounds`; the others go on. What a cell's contamination is, is 1 less its
 * own share in its last round.
 *
 * **How it runs.** The matrix is read once and its counts kept by gene and
 * cluster (a cell's number and the count, 8 bytes), in `cuts.length − 1`
 * units of genes that own them, so a round reads no file, corrects a run of
 * counts by one ratio and makes each profile whole in its gene's unit; what a
 * unit's genes hold of each cell is added over the units in their order
 * (`own`, folded into `sums`). Where the samples together
 * take more memory than the run may have, they are taken in **turns**, each a
 * traversal of the matrix (`soupTurns`): a sample is by itself, so no number
 * depends on the turns. The units of genes are cut by the data alone, because
 * the order of a cell's additions follows them; and a gene's counts are kept in
 * the order of their cells' scope rows, whatever order the matrix holds them in
 * (`arrange`), because a share that is all but none in the first rounds grows
 * again in later ones: what a sum rounds away moves the estimate.
 *
 * A sample of one cluster and no droplets has nothing its ambient RNA could be
 * told by, and is not judged: no share, no ratio.
 *
 * Inputs: `scopeRow` (`../pass/stream.js`); `pairOf` (i32 at scope rows: the
 * cell's pair of a sample and a cluster, −1 for a cell left out: of no sample
 * or cluster, or with no count), the pairs a sample's together; `pairFirst`
 * (i32, `samples + 1`: each sample's first pair); `totals` (f64 at scope rows:
 * a cell's molecules); `entries` (i32, gene × pairs: in how many of a pair's
 * cells the gene has a count, `decontx-counts.js`); `soup` (f64, gene ×
 * samples, or empty: the droplets' molecules of each gene) and `soupTotals`
 * (f64, one a sample: their sum, 0 for a sample judged from its clusters).
 * Params: the layout (`cuts`, `soupTurns`), `tolerance` and `rounds`.
 *
 * Outputs: `contamination` (f32 at scope rows, NaN for a cell left out or not
 * judged); `ratio` (f32, gene × pairs: η / φ, what a count is corrected by,
 * `../corrected-counts.js`; NaN where no cell of the pair has a count of the gene, or
 * its sample is not judged); `ambient` (f32, gene × samples: the share of the
 * sample's ambient molecules that are the gene's, NaN for a sample with none);
 * `correctedTotals` (f32 at scope rows: a cell's counts without their ambient
 * RNA, together, as the matrix corrected by the two others holds them; its
 * molecules for a cell left out or not judged, whose counts stay as they are);
 * and `facts` (f64, one of `SOUP_FACTS` a sample). Summary: over the cells
 * judged, `judged`, the `median` contamination and `high`, those above
 * `HIGH_SHARE`; `rounds` (the most of a sample's) and `open` (the samples
 * `rounds` ended); and what the run did, for its price: `sweeps`, the rounds
 * made, turn after turn, and `swept`, the rounds each cell was in, together.
 *
 * @module numerics/programs/decontx
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { ambientOdds, correctedCount } from '../corrected-counts.js';
import { log } from '../det-math.js';
import { medianInPlace } from '../order-stats.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { blockOf, streamBuffers, streamShape } from '../pass/stream.js';
import { defineProgram } from '../program.js';
import { logmdigamma, trigamma } from '../special.js';
import { soupUnitsOf } from './decontx-counts.js';
import { HIGH_SHARE } from '../facts/decontx.js';

/** The tiles the units' sums over the cells are folded in. */
const TILES = 64;

/** The cells of a unit of the shares' logarithms. */
const CELLS_A_UNIT = 1024;

/** The bytes a count is kept in: its cell (i32) and its value (f32). */
const ENTRY_BYTES = 8;

/** The bytes a cell of the turn takes in every worker: its row, pair, molecules, θ, odds, own molecules and logarithms. */
const CELL_BYTES = 56;

/** What the reference adds to a profile and to θ before it multiplies them, so no share is 0. */
const PSEUDOCOUNT = 1e-20;

/** The share of a cell's molecules that are its own before the first round: the mean of the prior the reference draws it from. */
const START_SHARE = 0.5;

/** δ before the first round, as the reference starts it. */
const START_PRIOR = 10;

/** A share this small is a sum's rounding: the cell has none. */
const NO_SHARE = 1e-12;

/** What stands in `logs` for the logarithm of no share: no share is above 1. */
const NONE = 1;

/** The logarithm of how many times less than the sample's least a share of none counts as (the reference's fit: a hundredth). */
const LEAST_LOG = log(100);

/** δ's sum past which a sample's shares are all one: the prior holds every cell to it, and a larger one changes no share. */
const PRIOR_MOST = 1e7;

/** The most Newton steps of a fit of δ, and the change relative to δ that ends it. */
const FIT_STEPS = 100;
const FIT_TOLERANCE = 1e-12;

/** What `fitted` holds of a sample of the turn, in order: whether its rounds go on, δ, its rounds, the most a θ moved in the last, and its ambient molecules. */
const OPEN = 0;
const PRIOR_OWN = 1;
const PRIOR_SOUP = 2;
const ROUNDS = 3;
const MOVED = 4;
const AMBIENT = 5;
const FITTED = 6;

/** What the output `facts` holds of a sample, in order; all but its cells and molecules 0 for one not judged. */
export const SOUP_FACTS = Object.freeze(['cells', 'molecules', 'ambient', 'median', 'high', 'priorOwn', 'priorAmbient', 'rounds', 'moved']);

/** The rounds most samples take: about what the reference's data do. */
const ROUNDS_USUAL = 150;

/** The shape's name of each unit's first gene: a phase says what a unit reads of a block from the shape alone. */
const GENE_CUTS = Object.freeze(Array.from({ length: soupUnitsOf(Infinity) + 1 }, (_, unit) => `gene${unit}`));

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'decontx': ${words}`);
}

/**
 * The turns the samples are taken in (`turnSamples`, `turnPairs`: each turn's
 * first sample and pair, and the end), as many samples a turn as `room` bytes
 * hold and one at least, with the most a turn holds: cells, pairs, samples,
 * and counts a unit of genes.
 *
 * @param {{units: number, genesMost: number, held: ArrayLike<number>, pairFirst: ArrayLike<number>, cells: ArrayLike<number>, room: number}} data -
 *   `held`, `pairFirst` and `cells` as `decontx-counts.js` has them, `genesMost` the most genes of a unit
 * @returns {{turnSamples: number[], turnPairs: number[], cells: number, pairs: number, samplesMost: number, genesMost: number, keptMost: number}}
 */
export function soupTurns({ units, genesMost, held, pairFirst, cells, room }) {
  const samples = pairFirst.length - 1;
  const turnSamples = [0];
  let most = { cells: 0, pairs: 0, samplesMost: 0, keptMost: 0 };
  /** What the turns hold at the most, one of the samples `[from, to)` among them. */
  const withTurn = (from, to) => {
    let turnCells = 0;
    for (let pair = pairFirst[from]; pair < pairFirst[to]; pair++) turnCells += cells[pair];
    let keptMost = 0;
    for (let unit = 0; unit < units; unit++) {
      let entries = 0;
      for (let sample = from; sample < to; sample++) entries += held[unit * samples + sample];
      keptMost = Math.max(keptMost, entries);
    }
    return {
      cells: Math.max(most.cells, turnCells), pairs: Math.max(most.pairs, pairFirst[to] - pairFirst[from]),
      samplesMost: Math.max(most.samplesMost, to - from), keptMost: Math.max(most.keptMost, keptMost),
    };
  };
  let from = 0;
  for (let to = 1; to <= samples; to++) {
    if (to < samples && turnBytes(units, genesMost, withTurn(from, to + 1)) <= room) continue;
    most = withTurn(from, to);
    turnSamples.push(to);
    from = to;
  }
  return { turnSamples, turnPairs: turnSamples.map(sample => pairFirst[sample]), genesMost, ...most };
}

/** The bytes a turn's counts, profiles and sums take. */
const turnBytes = (units, genesMost, { cells, pairs, keptMost }) =>
  units * (ENTRY_BYTES * keptMost + 8 * genesMost * pairs + 8 * (cells + pairs)) + CELL_BYTES * cells;

/**
 * The two parameters of the Beta distribution a sample's shares are most
 * likely of, from the means of their logarithms, by Newton's method from
 * where `fitted` holds them (at `at`), into it. The likelihood has one most;
 * a step that would pass 0 stops a tenth of the way. Shares all alike have no
 * finite answer: it ends where δ holds every cell to them.
 */
function fitPrior(fitted, at, meanOwn, meanSoup) {
  let own = fitted[at + PRIOR_OWN];
  let soup = fitted[at + PRIOR_SOUP];
  for (let step = 0; step < FIT_STEPS && own + soup < PRIOR_MOST; step++) {
    const whole = log(own + soup) - logmdigamma(own + soup);
    const slopeOwn = whole - log(own) + logmdigamma(own) + meanOwn;
    const slopeSoup = whole - log(soup) + logmdigamma(soup) + meanSoup;
    const bendOwn = -trigamma(own);
    const bendSoup = -trigamma(soup);
    const shared = (slopeOwn / bendOwn + slopeSoup / bendSoup) / (1 / trigamma(own + soup) + 1 / bendOwn + 1 / bendSoup);
    const nextOwn = Math.max(own - (slopeOwn - shared) / bendOwn, own / 10);
    const nextSoup = Math.max(soup - (slopeSoup - shared) / bendSoup, soup / 10);
    const change = Math.abs(nextOwn - own) + Math.abs(nextSoup - soup);
    own = nextOwn;
    soup = nextSoup;
    if (!(change > FIT_TOLERANCE * (own + soup))) break;
  }
  fitted[at + PRIOR_OWN] = own;
  fitted[at + PRIOR_SOUP] = soup;
}

/**
 * η / φ of a gene in a pair: `own` its molecules of the pair's own among the
 * `pairSum` of every gene, `ambient` its share of the ambient RNA.
 */
const ratioOf = (own, pairSum, ambient) => (ambient + PSEUDOCOUNT) / (own / pairSum + PSEUDOCOUNT);

/**
 * The share of a sample's ambient RNA a gene is: of the droplets where there
 * are some, else of what the sample's other clusters hold of their own
 * (`gathered` and `whole`: the gene's molecules, and every gene's, of all of
 * the sample's clusters; `own` and `pairSum` of the pair among them).
 */
function ambientOf(S, v, gene, sample, own, pairSum, gathered, whole) {
  const droplets = S.soup === 1 ? v.soupTotals[sample] : 0;
  return droplets > 0 ? v.soup[gene * S.samples + sample] / droplets : (gathered - own) / (whole - pairSum);
}

/** The numbers of `values` from `from` to `to`, together. */
function sumFrom(values, from, to) {
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i];
  return sum;
}

/**
 * The molecules of the counts `[from, to)`, a gene's in one pair, that are
 * their cells' own: added to each cell's of the unit (`own` from `ownAt`),
 * and together the answer.
 */
function addOwn(entryCell, entryValue, from, to, ratio, odds, own, ownAt) {
  let sum = 0;
  for (let e = from; e < to; e++) {
    const cell = entryCell[e];
    const kept = entryValue[e] / (1 + ratio * odds[cell]);
    own[ownAt + cell] += kept;
    sum += kept;
  }
  return sum;
}

/**
 * The mean of the logarithms `logs[2 · cell + side]` of the cells `[from,
 * to)`, a share of none counted as a hundredth of the least of the others;
 * `NONE` where every one is none.
 */
function meanLog(logs, from, to, side) {
  let sum = 0;
  let least = NONE;
  let none = 0;
  for (let cell = from; cell < to; cell++) {
    const share = logs[2 * cell + side];
    if (share === NONE) none++;
    else {
      sum += share;
      if (share < least) least = share;
    }
  }
  if (none === to - from) return NONE;
  return (sum + none * (least - LEAST_LOG)) / (to - from);
}

/** What a unit writes while its genes' counts are kept: where the next goes, their cells and their values. */
function writeCounts(S, a, u, P, into) {
  writePart(into, 'moments', u, S.genesMost * S.pairs);
  writePart(into, 'entryCell', u, S.keptMost);
  writePart(into, 'entryValue', u, S.keptMost);
}

/** The numbers of the turn's cells `seat` writes, one a cell. */
const SEATED = Object.freeze(['rowAt', 'pairAt', 'totalAt', 'share', 'odds']);

/** Tell `into` that unit `u` writes its part of the owned buffer `name`, of `row` numbers a unit. */
const writePart = (into, name, u, row) => into.write(name, u * row, (u + 1) * row);

/** The first element of tile `t` of the units' sums, of the tile past the last their end. */
const tileFirst = (S, t) => Math.min(S.cells + S.pairs, t * Math.ceil((S.cells + S.pairs) / TILES));

export const DECONTX = defineProgram({
  id: 'decontx',
  wasm: false,
  streams: { X: { traversals: (S, params) => params.turnSamples.length - 1 } },

  shape(params, lengths, { X }) {
    const { cuts, turnSamples, turnPairs, cells, pairs, samplesMost, genesMost, keptMost, tolerance, rounds } = params;
    const samples = lengths.pairFirst - 1;
    const pass = streamShape(X, lengths, refuse);
    if (!Array.isArray(cuts) || cuts.length < 2 || cuts.length > GENE_CUTS.length || cuts[0] !== 0 || cuts[cuts.length - 1] !== pass.G) refuse('decontx-cuts', `cuts are the first genes of up to ${GENE_CUTS.length - 1} units, from 0 to ${pass.G}.`);
    if (!Array.isArray(turnSamples) || turnSamples.length < 2 || turnSamples[turnSamples.length - 1] !== samples || turnPairs?.length !== turnSamples.length) refuse('decontx-turns', `turnSamples and turnPairs are each turn's first sample and pair, from 0 to every one of ${formatCountOf(samples, 'sample')}.`);
    const allPairs = turnPairs[turnPairs.length - 1];
    if (lengths.pairOf !== pass.n || lengths.totals !== pass.n) refuse('decontx-cells-length', `pairOf holds ${formatCountOf(lengths.pairOf, 'value')} and totals ${lengths.totals}: one a cell (${pass.n}).`);
    if (lengths.entries !== pass.G * allPairs) refuse('decontx-entries-length', `entries holds ${formatCountOf(lengths.entries, 'value')}: one a gene and a pair (${pass.G} × ${allPairs}).`);
    if (lengths.soup !== 0 && lengths.soup !== pass.G * samples) refuse('decontx-soup-length', `soup holds ${formatCountOf(lengths.soup, 'value')}: one a gene and a sample (${pass.G} × ${samples}), or none.`);
    if (lengths.soupTotals !== samples) refuse('decontx-soup-totals-length', `soupTotals holds ${formatCountOf(lengths.soupTotals, 'value')}: one a sample (${samples}).`);
    if (!(tolerance > 0)) refuse('decontx-tolerance', `tolerance is the change of a share that ends a sample, above 0, not ${String(tolerance)}.`);
    if (!Number.isSafeInteger(rounds) || rounds < 1) refuse('decontx-rounds', `rounds is the most rounds of a sample, 1 or more, not ${String(rounds)}.`);
    const shape = {
      ...pass, units: cuts.length - 1, samples, allPairs, turns: turnSamples.length - 1, cells, pairs, samplesMost, genesMost, keptMost, most: rounds,
      soup: lengths.soup === 0 ? 0 : 1, cellUnits: Math.ceil(cells / CELLS_A_UNIT),
    };
    for (let unit = 0; unit < cuts.length; unit++) shape[GENE_CUTS[unit]] = cuts[unit];
    return shape;
  },

  buffers: S => {
    const part = row => ({ owned: { by: S.units, row } });
    const folded = S.cells + S.pairs;
    return {
      ...streamBuffers(S, 'X'),
      pairOf: { type: 'i32', length: S.n, role: 'input' },
      pairFirst: { type: 'i32', length: S.samples + 1, role: 'input' },
      totals: { type: 'f64', length: S.n, role: 'input' },
      entries: { type: 'i32', length: S.G * S.allPairs, role: 'input' },
      soup: { type: 'f64', length: S.soup * S.G * S.samples, role: 'input' },
      soupTotals: { type: 'f64', length: S.samples, role: 'input' },

      // The turn's cells, a pair's together in ascending scope row: the cell of each pass row (−1 of another turn or
      // left out); of each cell its scope row, its pair in the turn, its molecules and its θ, with (1 − θ) / θ.
      cellOf: { type: 'i32', length: S.n, role: 'state' },
      // Where pass rows are in another order than scope rows: the cell of each scope row; and of a gene, its count in each
      // cell, a bit a cell for those that have one.
      placed: { type: 'i32', length: S.permuted * S.n, role: 'scratch' },
      countOf: { type: 'f32', length: S.permuted * S.cells, role: 'scratch' },
      marked: { type: 'i32', length: S.permuted * Math.ceil(S.cells / 32), role: 'scratch' },
      rowAt: { type: 'i32', length: S.cells, role: 'state' },
      pairAt: { type: 'i32', length: S.cells, role: 'state' },
      totalAt: { type: 'f64', length: S.cells, role: 'state' },
      share: { type: 'f64', length: S.cells, role: 'state' },
      odds: { type: 'f64', length: S.cells, role: 'state' },
      // The first cell of each pair of the turn, and the end.
      cellFirst: { type: 'i32', length: S.pairs + 1, role: 'state' },
      // A unit's genes: their counts, a gene's pairs one after another; each gene's own molecules in each pair (while the
      // counts are read, where the next of them goes); and what its genes hold of each cell's own molecules, then of
      // each pair's.
      entryCell: { type: 'i32', length: S.units * S.keptMost, role: 'state', ...part(S.keptMost) },
      entryValue: { type: 'f32', length: S.units * S.keptMost, role: 'state', ...part(S.keptMost) },
      moments: { type: 'f64', length: S.units * S.genesMost * S.pairs, role: 'state', ...part(S.genesMost * S.pairs) },
      own: { type: 'f64', length: S.units * folded, role: 'state', ...part(folded) },
      // The units' `own` together: each cell's own molecules, then each pair's.
      sums: { type: 'f64', length: folded, role: 'state' },
      // Each cell's logarithms of its own share and of the rest.
      logs: { type: 'f64', length: 2 * S.cells, role: 'state' },
      fitted: { type: 'f64', length: S.samplesMost * FITTED, role: 'state' },
      // Each cell's contamination at its scope row; those of some cells, for their median.
      found: { type: 'f32', length: S.n, role: 'state' },
      shares: { type: 'f32', length: S.n, role: 'scratch' },

      contamination: { type: 'f32', length: S.n, role: 'output', over: 'found' },
      ratio: { type: 'f32', length: S.G * S.allPairs, role: 'output' },
      ambient: { type: 'f32', length: S.G * S.samples, role: 'output' },
      correctedTotals: { type: 'f32', length: S.n, role: 'output' },
      facts: { type: 'f64', length: S.samples * SOUP_FACTS.length, role: 'output' },
    };
  },

  // The samples of a turn are the arguments' last two: the first, and the end.
  phases: {
    // The turn's cells, each pair's together, and what the first round starts from.
    seat: {
      units: () => 1,
      scratch: ['placed'],
      sends: (S, b) => b.cellOf + b.rowAt + b.pairAt + b.totalAt + b.share + b.odds + b.cellFirst + b.fitted,
      writes: (S, a, u, P, into) => {
        into.write('cellOf', 0, S.n);
        for (let i = 0; i < SEATED.length; i++) into.write(SEATED[i], 0, S.cells);
        into.write('cellFirst', 0, S.pairs + 1);
        into.write('fitted', 0, S.samplesMost * FITTED);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { scopeRow, pairOf, pairFirst, totals, soupTotals, cellOf, rowAt, pairAt, totalAt, share, odds, cellFirst, fitted } = v;
        const from = a[0] | 0;
        const to = a[1] | 0;
        const firstPair = pairFirst[from];
        const endPair = pairFirst[to];
        const pairs = endPair - firstPair;
        // How many cells each pair has, and so where each one's start; while they are placed, where its next goes.
        cellFirst.fill(0);
        for (let at = 0; at < S.n; at++) if (pairOf[at] >= firstPair && pairOf[at] < endPair) cellFirst[pairOf[at] - firstPair + 1]++;
        for (let pair = 1; pair <= pairs; pair++) cellFirst[pair] += cellFirst[pair - 1];
        const placed = S.permuted === 1 ? v.placed : cellOf;
        for (let at = 0; at < S.n; at++) {
          const pair = pairOf[at] - firstPair;
          placed[at] = -1;
          if (!(pair >= 0 && pair < pairs)) continue;
          const cell = cellFirst[pair]++;
          placed[at] = cell;
          rowAt[cell] = at;
          pairAt[cell] = pair;
          totalAt[cell] = totals[at];
          share[cell] = START_SHARE;
          odds[cell] = (1 - START_SHARE) / START_SHARE;
        }
        if (S.permuted === 1) for (let row = 0; row < S.n; row++) cellOf[row] = placed[scopeRow[row]];
        for (let pair = pairs; pair > 0; pair--) cellFirst[pair] = cellFirst[pair - 1];
        cellFirst[0] = 0;
        for (let sample = from; sample < to; sample++) {
          let clusters = 0;
          for (let pair = pairFirst[sample]; pair < pairFirst[sample + 1]; pair++) if (cellFirst[pair - firstPair + 1] > cellFirst[pair - firstPair]) clusters++;
          const at = (sample - from) * FITTED;
          fitted.fill(0, at, at + FITTED);
          fitted[at + OPEN] = clusters > 1 || (clusters === 1 && S.soup === 1 && soupTotals[sample] > 0) ? 1 : 0;
          fitted[at + PRIOR_OWN] = START_PRIOR;
          fitted[at + PRIOR_SOUP] = START_PRIOR;
        }
      },
    },
    // Where each unit's counts go: a gene's of a pair after its of the pair before, a gene's after the gene before's.
    open: {
      owns: ['moments'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => writePart(into, 'moments', u, S.genesMost * S.pairs),
      run(c, u, a) {
        const { S, v } = c;
        const { entries, pairFirst, moments } = v;
        const firstPair = pairFirst[a[0]];
        const pairs = pairFirst[a[1]] - firstPair;
        const row = S.genesMost * S.pairs;
        let at = u * row - c.from.moments;
        moments.fill(0, at, at + row);
        let next = 0;
        for (let gene = S[GENE_CUTS[u]]; gene < S[GENE_CUTS[u + 1]]; gene++, at += S.pairs) {
          for (let pair = 0; pair < pairs; pair++) {
            moments[at + pair] = next;
            next += entries[gene * S.allPairs + firstPair + pair];
          }
        }
      },
    },
    // By cells: unit u keeps its genes' counts of every row of the block.
    keepRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation === BY_CELLS) into.minors(S[GENE_CUTS[u]], S[GENE_CUTS[u + 1]]);
      },
      owns: ['moments', 'entryCell', 'entryValue'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: writeCounts,
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val, cellOf, pairAt, moments, entryCell, entryValue } = v;
        const low = S[GENE_CUTS[u]];
        const high = S[GENE_CUTS[u + 1]];
        const nextAt = u * S.genesMost * S.pairs - c.from.moments - low * S.pairs;
        const keepAt = u * S.keptMost - c.from.entryCell;
        for (let row = 0; row < head[1] - head[0]; row++) {
          const cell = cellOf[head[0] + row];
          if (cell < 0) continue;
          const pair = pairAt[cell];
          const end = ptr[row + 1];
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
            const at = keepAt + moments[nextAt + minor[e] * S.pairs + pair]++;
            entryCell[at] = cell;
            entryValue[at] = val[e];
          }
        }
      },
    },
    // By genes: unit u keeps the counts of its genes in the block.
    keepGenes: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation !== BY_GENES) return;
        const j = blockOf(S, a[0]);
        const low = Math.max(S[GENE_CUTS[u]], P.X.cuts[j]);
        const high = Math.min(S[GENE_CUTS[u + 1]], P.X.cuts[j + 1]);
        if (low < high) into.majors(low, high);
      },
      owns: ['moments', 'entryCell', 'entryValue'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: writeCounts,
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val, cellOf, pairAt, moments, entryCell, entryValue } = v;
        const low = S[GENE_CUTS[u]];
        const nextAt = u * S.genesMost * S.pairs - c.from.moments - low * S.pairs;
        const keepAt = u * S.keptMost - c.from.entryCell;
        const high = Math.min(S[GENE_CUTS[u + 1]], head[1]);
        for (let gene = Math.max(low, head[0]); gene < high; gene++) {
          const end = ptr[gene - head[0] + 1];
          for (let e = ptr[gene - head[0]]; e < end; e++) {
            const cell = cellOf[minor[e]];
            if (cell < 0) continue;
            const at = keepAt + moments[nextAt + gene * S.pairs + pairAt[cell]]++;
            entryCell[at] = cell;
            entryValue[at] = val[e];
          }
        }
      },
    },
    // Pass rows in another order than scope rows: each gene's counts of unit u in ascending cell, and so still a pair's
    // after the pair before's.
    arrange: {
      owns: ['entryCell', 'entryValue'],
      units: S => S.units,
      scratch: ['countOf', 'marked'],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        writePart(into, 'entryCell', u, S.keptMost);
        writePart(into, 'entryValue', u, S.keptMost);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { entries, pairFirst, entryCell, entryValue, countOf, marked } = v;
        const firstPair = pairFirst[a[0]];
        const endPair = pairFirst[a[1]];
        marked.fill(0);
        let at = u * S.keptMost - c.from.entryCell;
        for (let gene = S[GENE_CUTS[u]]; gene < S[GENE_CUTS[u + 1]]; gene++) {
          const end = at + sumFrom(entries, gene * S.allPairs + firstPair, gene * S.allPairs + endPair);
          let low = marked.length;
          let high = -1;
          for (let e = at; e < end; e++) {
            const cell = entryCell[e];
            const word = cell >>> 5;
            countOf[cell] = entryValue[e];
            marked[word] |= 1 << (cell & 31);
            if (word < low) low = word;
            if (word > high) high = word;
          }
          for (let word = low; word <= high; word++) {
            for (let bits = marked[word]; bits !== 0; bits &= bits - 1, at++) {
              const cell = word * 32 + 31 - Math.clz32(bits & -bits);
              entryCell[at] = cell;
              entryValue[at] = countOf[cell];
            }
            marked[word] = 0;
          }
        }
      },
    },
    // Of each count of unit u's genes, what is its cell's own, in the samples not through: the genes' own molecules in
    // each pair, and the unit's of each cell and each pair. The first time (a[0] = 0) both profiles are alike.
    expect: {
      owns: ['moments', 'own', 'entryCell', 'entryValue'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        writePart(into, 'moments', u, S.genesMost * S.pairs);
        writePart(into, 'own', u, S.cells + S.pairs);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { entries, pairFirst, cellFirst, odds, fitted, sums, moments, own, entryCell, entryValue } = v;
        const round = a[0] | 0;
        const from = a[1] | 0;
        const to = a[2] | 0;
        const firstPair = pairFirst[from];
        const ownAt = u * (S.cells + S.pairs) - c.from.own;
        const pairsAt = ownAt + S.cells;
        for (let sample = from; sample < to; sample++) {
          if (fitted[(sample - from) * FITTED + OPEN] === 0) continue;
          const first = pairFirst[sample] - firstPair;
          const end = pairFirst[sample + 1] - firstPair;
          own.fill(0, ownAt + cellFirst[first], ownAt + cellFirst[end]);
          own.fill(0, pairsAt + first, pairsAt + end);
        }
        let at = u * S.keptMost - c.from.entryCell;
        let momentsAt = u * S.genesMost * S.pairs - c.from.moments;
        for (let gene = S[GENE_CUTS[u]]; gene < S[GENE_CUTS[u + 1]]; gene++, momentsAt += S.pairs) {
          const entriesAt = gene * S.allPairs + firstPair;
          for (let sample = from; sample < to; sample++) {
            const first = pairFirst[sample] - firstPair;
            const end = pairFirst[sample + 1] - firstPair;
            if (fitted[(sample - from) * FITTED + OPEN] === 0) {
              at += sumFrom(entries, entriesAt + first, entriesAt + end);
              continue;
            }
            const gathered = round === 0 ? 0 : sumFrom(moments, momentsAt + first, momentsAt + end);
            const whole = round === 0 ? 0 : sumFrom(sums, S.cells + first, S.cells + end);
            for (let pair = first; pair < end; pair++) {
              const count = entries[entriesAt + pair];
              let kept = 0;
              if (count > 0) {
                const before = moments[momentsAt + pair];
                const pairSum = sums[S.cells + pair];
                const ratio = round === 0 ? 1 : ratioOf(before, pairSum, ambientOf(S, v, gene, sample, before, pairSum, gathered, whole));
                kept = addOwn(entryCell, entryValue, at, at + count, ratio, odds, own, ownAt);
                at += count;
              }
              moments[momentsAt + pair] = kept;
              own[pairsAt + pair] += kept;
            }
          }
        }
      },
    },
    // The units' sums together, in the units' order.
    fold: {
      owns: ['own'],
      units: S => S.units,
      folds: 'sums',
      tiles: () => TILES,
      tile: (S, a, t, P, into) => into.tile(tileFirst(S, t), tileFirst(S, t + 1)),
      scratch: [],
      sends: (S, b) => 2 * b.sums,
      run(c, u, a, t) {
        const { S, v } = c;
        const { own, sums } = v;
        const ownAt = u * (S.cells + S.pairs) - c.from.own;
        const to = tileFirst(S, t + 1);
        const first = tileFirst(S, t);
        if (u === 0) for (let i = first; i < to; i++) sums[i] = own[ownAt + i];
        else for (let i = first; i < to; i++) sums[i] += own[ownAt + i];
      },
    },
    // The logarithms of each cell's two shares.
    logs: {
      units: S => S.cellUnits,
      scratch: [],
      sends: (S, b) => b.logs,
      writes: (S, a, u, P, into) => into.write('logs', 2 * u * CELLS_A_UNIT, 2 * Math.min(S.cells, (u + 1) * CELLS_A_UNIT)),
      run(c, u, a) {
        const { v } = c;
        const { pairFirst, totalAt, sums, logs, cellFirst } = v;
        const end = Math.min((u + 1) * CELLS_A_UNIT, cellFirst[pairFirst[a[1]] - pairFirst[a[0]]]);
        for (let cell = u * CELLS_A_UNIT; cell < end; cell++) {
          const soup = (totalAt[cell] - sums[cell]) / totalAt[cell];
          logs[2 * cell] = 1 - soup > NO_SHARE ? log(1 - soup) : NONE;
          logs[2 * cell + 1] = soup > NO_SHARE ? log(soup) : NONE;
        }
      },
    },
    // Each sample's prior, then its cells' θ and how far they moved: the samples still open are the answer.
    draw: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.share + b.odds + b.fitted,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('share', 0, S.cells);
        into.write('odds', 0, S.cells);
        into.write('fitted', 0, S.samplesMost * FITTED);
      },
      run(c, u, a) {
        const { params, v } = c;
        const { pairFirst, cellFirst, totalAt, sums, logs, share, odds, fitted } = v;
        const from = a[0] | 0;
        const samples = (a[1] | 0) - from;
        for (let sample = 0; sample < samples; sample++) {
          const at = sample * FITTED;
          if (fitted[at + OPEN] === 0) continue;
          const first = cellFirst[pairFirst[from + sample] - pairFirst[from]];
          const end = cellFirst[pairFirst[from + sample + 1] - pairFirst[from]];
          const meanOwn = meanLog(logs, first, end, 0);
          const meanSoup = meanLog(logs, first, end, 1);
          // Where no cell has a molecule of its own, or none of the soup's, the shares say nothing of their spread.
          if (meanOwn !== NONE && meanSoup !== NONE) fitPrior(fitted, at, meanOwn, meanSoup);
          const own = fitted[at + PRIOR_OWN];
          const whole = own + fitted[at + PRIOR_SOUP];
          let moved = 0;
          let ambient = 0;
          for (let cell = first; cell < end; cell++) {
            ambient += totalAt[cell] - sums[cell];
            const next = (sums[cell] + own) / (totalAt[cell] + whole);
            moved = Math.max(moved, Math.abs(next - share[cell]));
            share[cell] = next;
            odds[cell] = (1 - next + PSEUDOCOUNT) / (next + PSEUDOCOUNT);
          }
          fitted[at + ROUNDS]++;
          fitted[at + MOVED] = moved;
          fitted[at + AMBIENT] = ambient;
          if (moved < params.tolerance) fitted[at + OPEN] = 0;
          else c.part[0]++;
        }
      },
    },
    // What unit u's genes are corrected by, and what share of each sample's ambient molecules each is.
    close: {
      owns: ['moments', 'entryCell', 'entryValue'],
      units: S => S.units,
      scratch: [],
      sends: S => Float32Array.BYTES_PER_ELEMENT * S.G * (S.pairs + S.samplesMost),
      writes: (S, a, u, P, into) => {
        for (let gene = S[GENE_CUTS[u]]; gene < S[GENE_CUTS[u + 1]]; gene++) into.write('ratio', gene * S.allPairs + a[0], gene * S.allPairs + a[1]);
        for (let gene = S[GENE_CUTS[u]]; gene < S[GENE_CUTS[u + 1]]; gene++) into.write('ambient', gene * S.samples + a[2], gene * S.samples + a[3]);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { entries, pairFirst, sums, fitted, moments, entryValue, ratio, ambient } = v;
        const firstPair = a[0] | 0;
        const from = a[2] | 0;
        const to = a[3] | 0;
        let at = u * S.keptMost - c.from.entryValue;
        let momentsAt = u * S.genesMost * S.pairs - c.from.moments;
        for (let gene = S[GENE_CUTS[u]]; gene < S[GENE_CUTS[u + 1]]; gene++, momentsAt += S.pairs) {
          const outAt = gene * S.allPairs + firstPair;
          for (let sample = from; sample < to; sample++) {
            const first = pairFirst[sample] - firstPair;
            const end = pairFirst[sample + 1] - firstPair;
            const next = at + sumFrom(entries, outAt + first, outAt + end);
            if (fitted[(sample - from) * FITTED + ROUNDS] === 0) {
              ratio.fill(NaN, outAt + first, outAt + end);
              ambient[gene * S.samples + sample] = NaN;
              at = next;
              continue;
            }
            const gathered = sumFrom(moments, momentsAt + first, momentsAt + end);
            const whole = sumFrom(sums, S.cells + first, S.cells + end);
            for (let pair = first; pair < end; pair++) {
              const own = moments[momentsAt + pair];
              const pairSum = sums[S.cells + pair];
              ratio[outAt + pair] = entries[outAt + pair] > 0 ? ratioOf(own, pairSum, ambientOf(S, v, gene, sample, own, pairSum, gathered, whole)) : NaN;
            }
            const all = fitted[(sample - from) * FITTED + AMBIENT];
            ambient[gene * S.samples + sample] = all > 0 ? Math.max(0, sumFrom(entryValue, at, next) - gathered) / all : NaN;
            at = next;
          }
        }
      },
    },
    // The turn's cells to their scope rows (the first turn: no number for any), with the odds a corrected matrix reads
    // of each, and each sample's facts.
    place: {
      units: () => 1,
      scratch: ['shares'],
      sends: (S, b) => b.found + b.odds + b.facts,
      partial: 5,
      writes: (S, a, u, P, into) => {
        into.write('found', 0, S.n);
        into.write('odds', 0, S.cells);
        into.write('facts', a[0] * SOUP_FACTS.length, a[1] * SOUP_FACTS.length);
      },
      run(c, u, a) {
        const { v } = c;
        const { pairFirst, cellFirst, rowAt, totalAt, sums, fitted, odds, found, shares, facts } = v;
        const from = a[0] | 0;
        const to = a[1] | 0;
        if (from === 0) found.fill(NaN);
        for (let sample = from; sample < to; sample++) {
          const first = cellFirst[pairFirst[sample] - pairFirst[from]];
          const end = cellFirst[pairFirst[sample + 1] - pairFirst[from]];
          const at = (sample - from) * FITTED;
          const judged = fitted[at + ROUNDS] > 0;
          let molecules = 0;
          let high = 0;
          for (let cell = first; cell < end; cell++) {
            molecules += totalAt[cell];
            odds[cell] = 0;
            if (!judged) continue;
            const share = Math.min(1, Math.max(0, (totalAt[cell] - sums[cell]) / totalAt[cell]));
            found[rowAt[cell]] = share;
            odds[cell] = ambientOdds(found[rowAt[cell]]);
            shares[cell - first] = share;
            if (share > HIGH_SHARE) high++;
          }
          const row = sample * SOUP_FACTS.length;
          facts[row] = end - first;
          facts[row + 1] = molecules;
          facts[row + 2] = fitted[at + AMBIENT];
          facts[row + 3] = judged ? medianInPlace(shares, end - first) : 0;
          facts[row + 4] = high;
          facts[row + 5] = judged ? fitted[at + PRIOR_OWN] : 0;
          facts[row + 6] = judged ? fitted[at + PRIOR_SOUP] : 0;
          facts[row + 7] = fitted[at + ROUNDS];
          facts[row + 8] = fitted[at + MOVED];
          c.part[0] += judged ? end - first : 0;
          c.part[1] += high;
          c.part[2] = Math.max(c.part[2], fitted[at + ROUNDS]);
          c.part[3] += fitted[at + OPEN];
          c.part[4] += fitted[at + ROUNDS] * (end - first);
        }
      },
    },
    // Each count of unit u's genes as the corrected matrix holds it, to the unit's of its cell.
    correct: {
      owns: ['own', 'entryCell', 'entryValue'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => writePart(into, 'own', u, S.cells + S.pairs),
      run(c, u, a) {
        const { S, v } = c;
        const { entries, cellFirst, ratio, odds, own, entryCell, entryValue } = v;
        const firstPair = a[0] | 0;
        const pairs = (a[1] | 0) - firstPair;
        const ownAt = u * (S.cells + S.pairs) - c.from.own;
        own.fill(0, ownAt, ownAt + cellFirst[pairs]);
        let at = u * S.keptMost - c.from.entryCell;
        for (let gene = S[GENE_CUTS[u]]; gene < S[GENE_CUTS[u + 1]]; gene++) {
          for (let pair = 0; pair < pairs; pair++) {
            const of = gene * S.allPairs + firstPair + pair;
            const end = at + entries[of];
            const each = ratio[of];
            for (; at < end; at++) own[ownAt + entryCell[at]] += correctedCount(entryValue[at], each, odds[entryCell[at]]);
          }
        }
      },
    },
    // The turn's cells' corrected counts together, to their scope rows (the first turn: every cell's molecules).
    total: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.correctedTotals,
      writes: (S, a, u, P, into) => into.write('correctedTotals', 0, S.n),
      run(c, u, a) {
        const { totals, cellFirst, rowAt, sums, correctedTotals } = c.v;
        if (a[0] === 0) correctedTotals.set(totals);
        for (let cell = cellFirst[a[1] - a[0]] - 1; cell >= 0; cell--) correctedTotals[rowAt[cell]] = sums[cell];
      },
    },
    // The median contamination of every cell judged.
    middle: {
      units: () => 1,
      scratch: ['shares'],
      sends: () => 0,
      partial: 1,
      writes: () => {},
      run(c) {
        const { found, shares } = c.v;
        let judged = 0;
        for (let row = 0; row < c.S.n; row++) if (found[row] === found[row]) shares[judged++] = found[row];
        c.part[0] = judged > 0 ? medianInPlace(shares, judged) : 0;
      },
    },
  },

  *plan(S, { turnSamples, turnPairs }) {
    let judged = 0;
    let high = 0;
    let rounds = 0;
    let open = 0;
    let sweeps = 0;
    let swept = 0;
    for (let turn = 0; turn < S.turns; turn++) {
      const from = turnSamples[turn];
      const to = turnSamples[turn + 1];
      yield ['seat', from, to];
      yield ['open', from, to];
      for (let j = 0; j < S.blocks; j++) yield [S.orientation === BY_CELLS ? 'keepRows' : 'keepGenes', turn * S.blocks + j];
      if (S.permuted === 1) yield ['arrange', from, to];
      yield ['expect', 0, from, to];
      yield ['fold'];
      for (let round = 1; round <= S.most; round++) {
        yield ['round', round];
        yield ['expect', round, from, to];
        yield ['fold'];
        yield ['logs', from, to];
        const [left] = yield ['draw', from, to];
        sweeps++;
        if (left === 0) break;
      }
      yield ['close', turnPairs[turn], turnPairs[turn + 1], from, to];
      const [cells, above, most, ended, cellRounds] = yield ['place', from, to];
      judged += cells;
      high += above;
      rounds = Math.max(rounds, most);
      open += ended;
      swept += cellRounds;
      yield ['correct', turnPairs[turn], turnPairs[turn + 1]];
      yield ['fold'];
      yield ['total', turnPairs[turn], turnPairs[turn + 1]];
    }
    const [median] = yield ['middle'];
    return { summary: { cells: S.n, judged, median, high, rounds, open, sweeps, swept } };
  },

  work: (S, params, done) => {
    const calls = done === undefined ? S.turns * S.most : done.sweeps;
    /** What the rounds count, `each` a round of every cell: those of the turns, or those a sample not yet through is in. */
    const inRounds = (each, once, ofTurns) => (done === undefined
      ? { count: once + S.most * each, atMost: /** @type {const} */ (true), expected: once + Math.min(S.most, ROUNDS_USUAL) * each }
      : { count: once + (ofTurns ? done.sweeps / S.turns : done.swept / Math.max(1, S.n)) * each });
    const kept = S.entries + S.G * S.allPairs;
    const folded = S.units * (S.n + S.allPairs);
    return [
      { phase: 'seat', count: S.n * S.turns, calls: S.turns },
      { phase: 'open', count: S.G * S.allPairs, calls: S.turns },
      { phase: S.orientation === BY_CELLS ? 'keepRows' : 'keepGenes', count: S.entries * S.turns, calls: S.blocks * S.turns },
      { phase: 'arrange', count: S.permuted * (S.entries + S.G * Math.ceil(S.n / 32)), calls: S.permuted * S.turns },
      { phase: 'expect', ...inRounds(kept, kept, false), calls: calls + S.turns },
      { phase: 'fold', ...inRounds(folded, 2 * folded, true), calls: calls + 2 * S.turns },
      { phase: 'logs', ...inRounds(S.n, 0, true), calls },
      { phase: 'draw', ...inRounds(S.n, 0, false), calls },
      { phase: 'close', count: kept, calls: S.turns },
      { phase: 'place', count: S.n, calls: S.turns },
      { phase: 'correct', count: kept, calls: S.turns },
      { phase: 'total', count: S.n * S.turns, calls: S.turns },
      { phase: 'middle', count: S.n, calls: 1 },
    ];
  },
  rounds: { word: 'round', most: S => S.most, atMost: true },
  // One worker's nanoseconds for one count of each phase, for a price before this machine has run the program: measured
  // in the page at Suo by sample in its cell types, on 14 workers. A block of genes is one unit's or two's, so the others
  // wait for it whatever the gang (`keepGenes`: a worker beside another adds its own time again).
  rates: {
    shared: { seat: 20, open: 21, keepRows: 9, keepGenes: { alone: 11.5, perOther: 11.5 }, arrange: 10, expect: 3.9, fold: 1.6, logs: 95, draw: 5.7, close: 3.3, place: 26, correct: 6.6, total: 3.6, middle: 14 },
    handed: { seat: 45, open: 20, keepRows: 14, keepGenes: { alone: 17, perOther: 17 }, arrange: 11, expect: 5.7, fold: 6.8, logs: 160, draw: 17, close: 4, place: 28, correct: 8.1, total: 8.4, middle: 13 },
  },

  examples: [
    {
      name: 'three samples in one turn, the droplets of one, a shuffled scope of some cells and some genes, cells left out, a pair of no cell',
      params: { cuts: [0, 3, 9, 16, 17, 25, 32], turnSamples: [0, 3], turnPairs: [0, 10], cells: 220, pairs: 10, samplesMost: 3, genesMost: 8, keptMost: 900, tolerance: 0.01, rounds: 9 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 240, genes: 40, density: 0.4, dropRows: [9], dropGenes: [7] });
        const scope = Int32Array.from({ length: 240 }, (_, row) => (row * 77) % 240).filter(row => row % 12 !== 5);
        return {
          X: streamOfMatrix(matrix, { scope, genes: exampleGenes, slotEntries: 300, unitEntries: 60 }), scopeRow: passOrderOf(scope).scopeRow,
          ...exampleInputs(rng, matrix, { scope, genes: exampleGenes, pairFirst: [0, 3, 7, 10], pairOf: row => (row % 13 === 0 ? -1 : row % 9), droplets: [1] }),
        };
      },
    },
    {
      name: 'two turns, one of a sample and one of two, judged from their clusters, ended by the rounds',
      params: { cuts: [0, 6, 12, 18], turnSamples: [0, 1, 3], turnPairs: [0, 2, 6], cells: 100, pairs: 4, samplesMost: 2, genesMost: 6, keptMost: 600, tolerance: 1e-9, rounds: 4 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 150, genes: 18, density: 0.5 });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 200, unitEntries: 40 }), scopeRow: new Uint32Array(0),
          ...exampleInputs(rng, matrix, { pairFirst: [0, 2, 4, 6], pairOf: row => (row * 5) % 6, droplets: [] }),
        };
      },
    },
    {
      name: 'one cluster and its droplets, which hold none of some genes, a sample of no cell beside it',
      params: { cuts: [0, 4, 11], turnSamples: [0, 2], turnPairs: [0, 1], cells: 90, pairs: 1, samplesMost: 2, genesMost: 7, keptMost: 630, tolerance: 0.001, rounds: 12 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 90, genes: 11, density: 0.7 });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 90, unitEntries: 30 }), scopeRow: new Uint32Array(0),
          ...exampleInputs(rng, matrix, { pairFirst: [0, 1, 1], pairOf: () => 0, droplets: [0] }),
        };
      },
    },
  ],
});

/** The genes of the first example, of its matrix's forty. */
const exampleGenes = Int32Array.from({ length: 40 }, (_, gene) => gene).filter(gene => gene % 5 !== 1);

/**
 * An example's inputs beside its matrix: each cell's pair by its stored row (a cell of no count is left out, as the
 * method leaves it), its total, the counts of each gene in each pair, and droplets for the samples `droplets` names.
 */
function exampleInputs(rng, matrix, { scope = Int32Array.from({ length: matrix.rows }, (_, row) => row), genes = Int32Array.from({ length: matrix.genes }, (_, gene) => gene), pairFirst, pairOf, droplets }) {
  const { indptr, indices, values } = matrix.byRows;
  const samples = pairFirst.length - 1;
  const place = new Int32Array(matrix.genes).fill(-1);
  genes.forEach((gene, k) => { place[gene] = k; });
  const pairs = new Int32Array(scope.length);
  const totals = new Float64Array(scope.length);
  const entries = new Int32Array(genes.length * pairFirst[samples]);
  scope.forEach((row, at) => {
    const pair = pairOf(row);
    const sample = pairFirst.findIndex((first, s) => pair >= first && pair < pairFirst[s + 1]);
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      if (place[indices[e]] < 0) continue;
      totals[at] += values[e];
      if (sample >= 0) entries[place[indices[e]] * pairFirst[samples] + pair]++;
    }
    pairs[at] = totals[at] > 0 && sample >= 0 ? pair : -1;
  });
  const soup = new Float64Array(droplets.length === 0 ? 0 : genes.length * samples);
  const soupTotals = new Float64Array(samples);
  for (const sample of droplets) {
    for (let k = 0; k < genes.length; k++) {
      soup[k * samples + sample] = k % 4 === 2 ? 0 : rng.below(50);
      soupTotals[sample] += soup[k * samples + sample];
    }
  }
  return { pairOf: pairs, pairFirst: Int32Array.from(pairFirst), totals, entries, soup, soupTotals };
}
