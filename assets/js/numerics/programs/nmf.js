/**
 * @fileoverview Non-negative matrix factorization from many random starts:
 * the cells' values `X` (cells × genes, each gene over its standard
 * deviation: `cell-rows.js`) as `W·H`, `W` a cell's use of each of `k`
 * programs and `H` the programs, all of them 0 or more, that make
 * `‖X − WH‖²` least. What each start finds is a local least, which is why
 * the consensus of many is taken (`program-consensus.js`).
 *
 * The method is scikit-learn's `NMF(solver='cd', init='random')`, which the
 * reference tool (cNMF) runs, in its own order: from normal draws made
 * positive and sized so that the first product has `X`'s mean, a round is
 * one sweep of coordinate descent over every cell's row of `W` with the
 * programs fixed, then one over every gene's column of `H` with the usages
 * fixed. Which least a start falls into depends on that order: sweeping
 * longer in a round, or starting `W` from nothing, ends lower in fewer
 * rounds and finds other programs in a share of the runs (developer doc 40,
 * gene programs). A fit ends when the **slope** left to it, how steeply its
 * error still falls along every number of `W` and `H`, summed over a round,
 * is under `TOLERANCE` of its first round's, or at the most rounds it may
 * take. A fit is never ended for falling slowly: many rest on a plateau for
 * tens of rounds and then leave it for a lower least.
 *
 * **Four starts at once.** The kernels (`scripts/wasm-numerics/nmf.c`) run
 * one start a lane of a vector, over the same entries, so four cost what one
 * does; a lane whose start ended takes the next one at once, and none waits
 * for a slower one beside it. No lane's arithmetic knows of another's, and a
 * start's draws are of the seed, `k`, its own number, and the cell or the
 * gene, so it is the same start whatever else the run is asked for.
 *
 * **A round** is three calls. `cells`: a run of cells (a segment, which owns
 * its usages) sweeps its rows and adds what they put on each gene (`XᵀW`)
 * and on each pair of programs (`WᵀW`) into a part of its own, float32.
 * `fold`: the parts are summed in segment order, float64. `genes`: runs of
 * genes sweep the programs, and say what they take off the error. `cells` and
 * `genes` say the slope they found. The segments follow from the cells and
 * genes alone, so the bytes are the same on any number of workers, over both
 * transports, and for a `k` alone or among others (`params.components`).
 *
 * The entries are held by rows, outside the kernels' memory where none is
 * shared: a segment copies them a batch at a time into its scratch, which
 * costs a few hundredths of what the kernel then does with them.
 *
 * A cell of no entry has no usage and is of no sum. A gene of no value has a
 * program weight of 0. Fewer cells with an entry, or genes with a value,
 * than programs end the run (`programs-above-data`).
 *
 * Inputs: `cell-rows.js`'s outputs (`cellRowsBuffers`). Params:
 * `components` (each number of programs asked for, ascending), `restarts`,
 * `rounds` (the most of a fit), `seed`. Outputs: `programs` (f32: by number
 * of programs, then start, then program, a row of every gene) and `error`
 * (f64: by number of programs, then start, `‖X − WH‖² / ‖X‖²`). Summary:
 * `rounds` (of the lanes together), `swept` (the rounds of each number times
 * its programs: the work done), `unended` (the starts that took the most
 * rounds).
 *
 * @module numerics/programs/nmf
 */

import { ContractError } from '../../utils/errors.js';
import { cos, log, sin } from '../det-math.js';
import { geneRunEnd, geneRunFirst, geneRunsOf } from '../pass/grain.js';
import { AGAIN, SCATTERED, defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { draw, key3, unit } from '../rng.js';
import { cellRowsBuffers, cellRowsOf, cellRowsShapeOf, cellRunsOf } from './cell-rows.js';

/** Starts the kernels fit side by side (`nmf.c` LANES). */
const LANES = 4;

/** A fit ends when the slope left to it is under this share of its first round's: scikit-learn's rule and cNMF's number. */
const TOLERANCE = 1e-4;

/** The most rounds of a fit, as the reference tool has it, and what a fit of many cells takes, about (measured: developer doc 40, gene programs). */
export const ROUNDS_MOST = 1000;
const ROUNDS_EXPECTED = 160;

/** What a call of the kernel takes at most: the cells and the entries of a batch (a longer row is a batch of its own). */
const BATCH_CELLS = 512;
const BATCH_ENTRIES = 2 ** 15;

/** Tiles the sum of the parts is cut into. */
const FOLD_TILES = 32;

/** The sides of a factorization a start draws for: a key's last integer. */
const CELLS_SIDE = 0;
const GENES_SIDE = 1;

const TWO_PI = 2 * Math.PI;

/** The most starts a lane takes one after another, of `restarts`: with every start as long as the longest may be. */
const turnsOf = restarts => Math.ceil(restarts / LANES);

/** The first cell of segment `u`, and past its last. */
const segmentFirst = (S, u) => Math.min(S.n, u * S.segmentRows);
const segmentEnd = (S, u) => Math.min(S.n, (u + 1) * S.segmentRows);

/** The numbers a part holds at `k` programs: a row a gene, then a row a program (the pairs). */
const partLength = (S, k) => (S.G + k) * k * LANES;

/** The elements `[from, to)` of a part tile `t` sums, by its place among `FOLD_TILES`. */
const tileFirst = (S, k, t) => Math.min(partLength(S, k), t * Math.ceil(partLength(S, k) / FOLD_TILES));

/**
 * A row of a factor drawn for the starts that begin (`a`: the programs `k`,
 * the size of a draw, then the start each lane begins, −1 for a lane that
 * keeps its own): the absolute values of normal draws, two of each pair of
 * uniform ones.
 */
function drawRow(out, at, seed, a, row, side) {
  const k = a[0];
  const size = a[1];
  for (let lane = 0; lane < LANES; lane++) {
    if (a[2 + lane] < 0) continue;
    const key = key3(key3(seed, k, a[2 + lane]), row, side);
    for (let p = 0; p < k; p += 2) {
      const radius = size * Math.sqrt(-2 * log(1 - unit(draw(key, p))));
      const angle = TWO_PI * unit(draw(key, p + 1));
      out[at + p * LANES + lane] = Math.abs(radius * cos(angle));
      if (p + 1 < k) out[at + (p + 1) * LANES + lane] = Math.abs(radius * sin(angle));
    }
  }
}

/**
 * The next batch of a segment's rows from row `row`: how many of them the
 * kernel takes at once, their entries copied into the scratch it reads.
 */
function copyBatch(c, row, to) {
  const { rowStart, gene, value, batchStart, batchGene, batchValue } = c.v;
  const from = c.from.gene;
  const first = rowStart[row];
  let rows = 0;
  while (rows < BATCH_CELLS && row + rows < to) {
    const held = rowStart[row + rows + 1] - first;
    if (rows > 0 && held > batchGene.length) break;
    rows++;
    batchStart[rows] = held;
  }
  batchStart[0] = 0;
  const entries = batchStart[rows];
  const base = first - from;
  for (let e = 0; e < entries; e++) batchGene[e] = gene[base + e];
  for (let e = 0; e < entries; e++) batchValue[e] = value[base + e];
  return rows;
}

/** Counts of planted programs, each of its own genes and used by its own share of the cells, laid out as `cell-rows.js` does. */
function plantedRows(rng, { cells, genes, programs, dropCells = [], dropGene = -1 }) {
  const uses = Array.from({ length: cells * programs }, (_, i) => (rng.unit() < 0.5 ? 0 : 1 + 3 * rng.unit()) + ((i / programs | 0) % programs === i % programs ? 4 : 0));
  return cellRowsOf({
    rows: cells, genes,
    value: (cell, gene) => {
      if (dropCells.includes(cell) || gene === dropGene) return 0;
      const program = gene % programs;
      return Math.floor(uses[cell * programs + program] * rng.unit() * (1 + (gene % 5) / 3));
    },
  });
}

/**
 * How long it takes until `ended` of a number's `restarts` starts have
 * ended, in rounds of one start. How many rounds a start needs shows only as
 * it runs, and one that has run long is no nearer its end than one just
 * begun: with `a` lanes under way the next end comes after an a-th of a
 * start's rounds, and a round costs the same however many lanes are at rest.
 * So the last starts, with no others to take the lanes that end, take the
 * longest between them.
 */
function startsTime(restarts, ended) {
  let time = 0;
  for (let at = 0; at < ended; at++) time += 1 / Math.min(LANES, restarts - at);
  return time;
}

/**
 * The share of the starts' time behind once all but one of the first `start`
 * have ended. A round costs as many turns over the entries as its number has
 * programs.
 */
function startsBehind({ restarts, programs }, { components }, start) {
  const number = Math.floor((start - 1) / restarts);
  let before = 0;
  for (let at = 0; at < number; at++) before += components[at];
  return (before + (components[number] * startsTime(restarts, start - 1 - number * restarts)) / startsTime(restarts, restarts)) / programs;
}

export const NMF = defineProgram({
  id: 'nmf',
  wasm: true,
  shape(params, lengths) {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'nmf': ${message}`);
    };
    const rows = cellRowsShapeOf('nmf', lengths);
    const { components, restarts, rounds } = params;
    if (!Array.isArray(components) || components.length === 0 || components.some((k, i) => !Number.isSafeInteger(k) || k < 1 || k > rows.G || (i > 0 && k <= components[i - 1]))) {
      refuse('nmf-components', `components is each number of programs asked for, ascending, 1 to the genes (${rows.G}), not ${JSON.stringify(components)}.`);
    }
    if (!Number.isSafeInteger(restarts) || restarts < 1) refuse('nmf-restarts', `restarts is how many starts each number is fitted from, 1 or more, not ${String(restarts)}.`);
    if (!Number.isSafeInteger(rounds) || rounds < 1) refuse('nmf-rounds', `rounds is the most rounds of a fit, 1 or more, not ${String(rounds)}.`);
    // The runs of cells the rows were laid out by: a worker's segments are the rows it wrote.
    const { runs: segments, runRows: segmentRows } = cellRunsOf(rows.n, rows.G);
    const { units: geneUnits, genesAUnit } = geneRunsOf(rows.G);
    let programs = 0;
    for (const k of components) programs += k;
    return {
      ...rows, restarts, rounds, numbers: components.length, programs, kMost: components[components.length - 1], turns: turnsOf(restarts), segmentRows,
      segments, geneUnits, genesAUnit,
    };
  },
  buffers: S => {
    const row = S.kMost * LANES;
    return {
      ...cellRowsBuffers(S, 'input'),
      // Each cell's use of each program, by segment: its own from round to round.
      W: { type: 'f32', length: S.segments * S.segmentRows * row, role: 'state', owned: { by: S.segments, row: S.segmentRows * row } },
      // What each segment's cells put on each gene and each pair of programs, and their sum over the segments.
      part: { type: 'f32', length: S.segments * partLength(S, S.kMost), role: 'state', owned: { by: S.segments, row: partLength(S, S.kMost) } },
      sum: { type: 'f64', length: partLength(S, S.kMost), role: 'state' },
      H: { type: 'f32', length: S.G * row, role: 'state' },
      // A factor's pairs of programs, one over each program's own, and what the kernels work in.
      pairs: { type: 'f32', length: S.kMost * row, role: 'scratch' },
      some: { type: 'f32', length: S.kMost * row, role: 'scratch' },
      over: { type: 'f32', length: row, role: 'scratch' },
      products: { type: 'f32', length: row, role: 'scratch' },
      explained: { type: 'f64', length: LANES, role: 'scratch' },
      slope: { type: 'f64', length: LANES, role: 'scratch' },
      // A batch of cells: where their entries start, and the entries.
      batchStart: { type: 'i32', length: BATCH_CELLS + 1, role: 'scratch' },
      batchGene: { type: 'i32', length: Math.max(BATCH_ENTRIES, S.G), role: 'scratch' },
      batchValue: { type: 'f32', length: Math.max(BATCH_ENTRIES, S.G), role: 'scratch' },
      next: { type: 'i32', length: 1, role: 'scratch' },
      programs: { type: 'f32', length: S.restarts * S.programs * S.G, role: 'output', row: S.G },
      error: { type: 'f64', length: S.restarts * S.numbers, role: 'output' },
    };
  },
  phases: {
    // ‖X‖² and the sum of X, over the genes in order, and the cells that hold an entry.
    size: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      partial: 4,
      writes: () => {},
      run(c) {
        const { geneSum, geneSquares, rowStart } = c.v;
        for (let gene = 0; gene < c.S.G; gene++) {
          c.part[0] += geneSquares[gene];
          c.part[1] += geneSum[gene];
          if (geneSquares[gene] > 0) c.part[3]++;
        }
        for (let row = 0; row < c.S.n; row++) if (rowStart[row + 1] > rowStart[row]) c.part[2]++;
      },
    },
    // The starts' usages: a segment's own, 0 for a cell of no entry.
    startCells: {
      owns: ['W'],
      units: S => S.segments,
      scratch: ['next'],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        const row = a[0] * LANES;
        const first = u * S.segmentRows * S.kMost * LANES;
        into.write('W', first, first + (segmentEnd(S, u) - segmentFirst(S, u)) * row);
      },
      run(c, u, a) {
        const { S } = c;
        const { rowStart, W, next } = c.v;
        const row = a[0] * LANES;
        const first = segmentFirst(S, u);
        const base = u * S.segmentRows * S.kMost * LANES - c.from.W;
        const from = c.step === 0 ? first : next[0];
        const to = Math.min(segmentEnd(S, u), from + BATCH_CELLS);
        for (let i = from; i < to; i++) {
          const at = base + (i - first) * row;
          if (rowStart[i] === rowStart[i + 1]) W.fill(0, at, at + row);
          else drawRow(W, at, c.params.seed, a, i, CELLS_SIDE);
        }
        next[0] = to;
        return to < segmentEnd(S, u) ? AGAIN : undefined;
      },
    },
    // The starts' programs.
    startGenes: {
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.H,
      writes: (S, a, u, P, into) => into.write('H', geneRunFirst(S, u) * a[0] * LANES, geneRunEnd(S, u) * a[0] * LANES),
      run(c, u, a) {
        const to = geneRunEnd(c.S, u);
        for (let gene = geneRunFirst(c.S, u); gene < to; gene++) drawRow(c.v.H, gene * a[0] * LANES, c.params.seed, a, gene, GENES_SIDE);
      },
    },
    // A sweep of the usages of a segment's cells (`a[0]`: k), and what they put on the genes and the pairs; answers the slope each start's usages had left.
    cells: {
      rows: (S, u) => [segmentFirst(S, u), segmentEnd(S, u)],
      owns: ['W', 'part'],
      units: S => S.segments,
      scratch: ['pairs', 'some', 'over', 'products', 'slope', 'batchStart', 'batchGene', 'batchValue', 'next'],
      sends: () => 0,
      partial: LANES,
      writes: (S, a, u, P, into) => {
        const first = u * S.segmentRows * S.kMost * LANES;
        const part = u * partLength(S, S.kMost);
        into.write('W', first, first + (segmentEnd(S, u) - segmentFirst(S, u)) * a[0] * LANES);
        into.write('part', part, part + partLength(S, a[0]));
      },
      run(c, u, a) {
        const { S, x, at } = c;
        const k = a[0];
        const first = segmentFirst(S, u);
        const to = segmentEnd(S, u);
        // The segment's first row of W and its part, counted from the first the worker holds.
        const segment = u * S.segmentRows - c.from.W / (S.kMost * LANES);
        const part = u * partLength(S, S.kMost) - c.from.part;
        if (c.step === 0) {
          x.nmf_pairs(S.G, k, at.H, at.some, at.pairs, at.over);
          c.v.part.fill(0, part, part + partLength(S, k));
          c.v.next[0] = first;
        }
        const from = c.v.next[0];
        if (from < to) {
          const rows = copyBatch(c, from, to);
          c.v.slope.fill(0);
          x.nmf_cells(rows, S.G, k, at.batchStart, at.batchGene, at.batchValue, at.H, at.pairs, at.over, at.W, segment, S.kMost, from - first, at.part, part, at.products, at.slope);
          for (let lane = 0; lane < LANES; lane++) c.part[lane] += c.v.slope[lane];
          c.v.next[0] = from + rows;
        }
        return c.v.next[0] < to ? AGAIN : undefined;
      },
    },
    // The parts summed in segment order (`a[0]`: k).
    fold: {
      folds: 'sum',
      owns: ['part'],
      units: S => S.segments,
      tiles: () => FOLD_TILES,
      tile: (S, a, t, P, into) => into.tile(tileFirst(S, a[0], t), tileFirst(S, a[0], t + 1)),
      scratch: [],
      sends: (S, b) => 2 * b.sum,
      run(c, u, a, t) {
        const { S, x, at } = c;
        const from = tileFirst(S, a[0], t);
        const to = tileFirst(S, a[0], t + 1);
        if (u === 0) c.v.sum.fill(0, from, to);
        x.nmf_add(to - from, at.part, u * partLength(S, S.kMost) - c.from.part + from, at.sum, from);
      },
    },
    // A sweep of the programs over a run of genes (`a[0]`: k); answers what each start's programs take off its error, then the slope they had left.
    genes: {
      units: S => S.geneUnits,
      scratch: ['pairs', 'over', 'products', 'explained', 'slope'],
      sends: (S, b) => b.H,
      partial: 2 * LANES,
      writes: (S, a, u, P, into) => into.write('H', geneRunFirst(S, u) * a[0] * LANES, geneRunEnd(S, u) * a[0] * LANES),
      run(c, u, a) {
        const { S, x, at } = c;
        const k = a[0];
        const { explained, slope } = c.v;
        explained.fill(0);
        slope.fill(0);
        x.nmf_pairs_of(k, at.sum, S.G * k * LANES, at.pairs, at.over);
        x.nmf_genes(geneRunFirst(S, u), geneRunEnd(S, u), k, at.sum, at.pairs, at.over, at.H, at.products, at.explained, at.slope);
        for (let lane = 0; lane < LANES; lane++) {
          c.part[lane] = explained[lane];
          c.part[LANES + lane] = slope[lane];
        }
      },
    },
    // An ended fit into the outputs (`a`: k, its lane, its start, the programs and the numbers before k, its error).
    keep: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: SCATTERED,
      run(c, u, a) {
        const { S } = c;
        const { H, programs, error } = c.v;
        const k = a[0];
        const lane = a[1];
        const start = a[2];
        const before = a[3];
        const number = a[4];
        error[number * S.restarts + start] = a[5];
        for (let p = 0; p < k; p++) {
          const at = (before * S.restarts + start * k + p) * S.G;
          for (let gene = 0; gene < S.G; gene++) programs[at + gene] = H[(gene * k + p) * LANES + lane];
        }
      },
    },
  },
  *plan(S, params) {
    const [squares, total, cells, genes] = yield ['size'];
    if (cells < S.kMost || genes < S.kMost) throw new KernelRefusal('programs-above-data', { programs: S.kMost, cells, genes });
    let before = 0;
    let rounds = 0;
    let swept = 0;
    let unended = 0;
    for (let number = 0; number < S.numbers; number++) {
      const k = params.components[number];
      // A draw's size makes the first product's mean X's own, over the cells that hold an entry.
      const size = Math.sqrt(total / (cells * S.G) / k);
      /** By lane: its start (−1 at rest), the rounds it took and the slope its first had left. */
      const starts = [-1, -1, -1, -1];
      const taken = [0, 0, 0, 0];
      const first = [0, 0, 0, 0];
      let begun = 0;
      let ended = 0;
      let round = 0;
      // Four starts are under way together: the one said is how many have ended, and one.
      yield ['round', number * S.restarts + 1];
      while (ended < S.restarts) {
        const begins = [-1, -1, -1, -1];
        for (let lane = 0; lane < LANES && begun < S.restarts; lane++) {
          if (starts[lane] >= 0) continue;
          begins[lane] = starts[lane] = begun++;
          taken[lane] = 0;
        }
        if (begins.some(start => start >= 0)) {
          yield ['startCells', k, size, ...begins];
          yield ['startGenes', k, size, ...begins];
        }
        round++;
        // An answer is read before the next call, which writes its own where it lies.
        const left = [...yield ['cells', k]];
        yield ['fold', k];
        const answered = [...yield ['genes', k]];
        for (let lane = 0; lane < LANES; lane++) {
          if (starts[lane] < 0) continue;
          const slope = left[lane] + answered[LANES + lane];
          if (++taken[lane] === 1) first[lane] = slope;
          const still = slope > TOLERANCE * first[lane];
          if (still && taken[lane] < S.rounds) continue;
          if (still) unended++;
          yield ['keep', k, lane, starts[lane], before, number, (squares - answered[lane]) / squares];
          starts[lane] = -1;
          ended++;
          if (ended < S.restarts) yield ['round', number * S.restarts + ended + 1];
        }
      }
      rounds += round;
      swept += round * k;
      before += k;
    }
    return { summary: { cells: S.n, genes: S.G, rounds, swept, unended } };
  },
  // Entries times the numbers of a row of programs, over the rounds: those most fits take of the most they may, or, handed a
  // run's summary (`done`), those it made.
  work: (S, params, done) => {
    const fits = S.numbers * S.restarts;
    const most = S.turns * S.programs * S.rounds;
    const swept = done?.swept ?? most;
    const calls = done?.rounds ?? S.numbers * S.turns * S.rounds;
    const expected = done === undefined ? { atMost: true } : {};
    const over = numbers => ({ count: numbers * LANES * swept, calls, ...(done === undefined ? { ...expected, expected: numbers * LANES * S.programs * Math.min(S.turns * S.rounds, ROUNDS_EXPECTED * startsTime(S.restarts, S.restarts)) } : {}) });
    const drawn = S.restarts * S.programs;
    return [
      { phase: 'size', count: S.G + S.n, calls: 1 },
      { phase: 'startCells', count: S.n * drawn, calls: fits },
      { phase: 'startGenes', count: S.G * drawn, calls: fits },
      { phase: 'cells', ...over(S.entriesMost) },
      { phase: 'fold', ...over(S.segments * S.G) },
      { phase: 'genes', ...over(S.G) },
      { phase: 'keep', count: S.G * S.restarts * S.programs, calls: fits },
    ];
  },
  rounds: { word: 'restart', most: S => S.numbers * S.restarts, behind: startsBehind },
  // One worker's nanoseconds for one count of each phase's work, until this machine has run the program: measured in
  // the page in Chromium, on both transports (developer doc 40, gene programs). The first run's own rates take
  // their place.
  rates: {
    shared: { size: 8, startCells: 90, startGenes: 60, cells: 0.4, fold: 0.6, genes: 3, keep: 3 },
    handed: { size: 100, startCells: 120, startGenes: 450, cells: 0.4, fold: 10, genes: 200, keep: 3 },
  },
  examples: [
    {
      name: 'three planted programs, cells of no entry and a gene of none, six starts',
      params: { components: [3], restarts: 6, rounds: 12, seed: 7 },
      inputs: rng => plantedRows(rng, { cells: 530, genes: 14, programs: 3, dropCells: [0, 512, 529], dropGene: 11 }),
    },
    {
      name: 'two numbers of programs, one of them odd, over more cells than a segment holds, stopped at the most rounds',
      params: { components: [2, 5], restarts: 4, rounds: 4, seed: 0 },
      inputs: rng => plantedRows(rng, { cells: 1100, genes: 12, programs: 4 }),
    },
    {
      name: 'as many programs as genes, one start',
      params: { components: [6], restarts: 1, rounds: 12, seed: -3 },
      inputs: rng => plantedRows(rng, { cells: 20, genes: 6, programs: 2 }),
    },
  ],
});
