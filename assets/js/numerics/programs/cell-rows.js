/**
 * @fileoverview The values of the selected genes laid out cell by cell,
 * each gene divided by its standard deviation: what a program that goes
 * over the same cells hundreds of times reads (the factorization,
 * `nmf.js`), made once from the stream in two traversals.
 *
 * A gene is divided by its standard deviation over the cells laid out (ddof
 * 1) and not centred, so a value that is not stored stays 0 and the rows
 * stay sparse. A gene that never varies has no such number: its values are
 * laid out as 0, and the summary counts it (`constant`).
 *
 * **The rows are in the scope's order**, whatever order the pass reads the
 * cells in, and a cell's values, float32, are in ascending gene; a gene's
 * sums are made of the rows once they are laid out. So the same cells give
 * the same bytes however a file stores them (by cells or by genes, in an
 * order of its own) and however the stream is cut, and so does all that is
 * made of the rows: a factorization follows the last bit of every sum over
 * the cells, and its random starts are drawn by the row.
 *
 * The first traversal counts each cell's entries and their kinds
 * (`pass/kinds.js`); a value that is not finite, or is below 0, ends the
 * run after it (`matrix-not-finite`, `programs-negative`): parts that only
 * add up make no value below 0. The second lays the values out as they are.
 * Its units are runs of cells (`cellRunsOf`), each writing its own cells'
 * rows, which begin where the runs before it end: the plan is answered each
 * run's entries and hands the calls the bounds, as `ordered-graph.js` does.
 * Where the pass has the scope's order a run's cells lie together in a
 * block; else a unit looks for its own among all the block holds. Then each
 * run sums its rows by gene, the runs' sums are added in their order, and
 * the values are divided where they lie.
 *
 * **A sample of the cells** is laid out where `learn` asks for fewer than
 * there are: every other cell's row is empty, and a gene's standard
 * deviation is the sample's. It is drawn evenly from the groups of
 * `sampleOf` (a dataset's samples, the cells of none together): each gives
 * as many as the others, or all it has. Which cells of a group are drawn is
 * decided cell by cell in scope order by draws keyed by `seed`.
 *
 * Inputs: the stream `X` over the selected genes, where each pass row is in
 * the scope (`scopeRow`), and `sampleOf` (i32 at scope rows: `0 … groups −
 * 1`, else none; empty without groups, or with every cell laid out). Params:
 * `learn` (how many cells, or null for every one), `groups`, `seed`.
 * Outputs, by scope row: `rowStart` (i32, n + 1), `gene` (i32, the stream's
 * gene) and `value` (f32), both held by rows and 0 past the entries; by
 * gene, of the values as laid out: `geneSum` and `geneSquares` (f64, the
 * sums of a gene's values and of their squares) and `deviation` (f64, what
 * a gene was divided by, 0 where it never varies). A program that reads
 * them takes `cellRowsBuffers(S, 'input')`.
 *
 * @module numerics/programs/cell-rows
 */

import { formatCountOf } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { CELL_GRAIN, grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { addEntryKinds, ENTRY_COUNTERS } from '../pass/kinds.js';
import { addMoment, finishMoments, MOMENT_WIDTH } from '../pass/moments.js';
import {
  blockEndRow, blockFirstRow, blockOf, grainOf, grainReads, PASS_ROWS_PHASE, passRowOf, passRowsBuffer, passRowsWork, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { below, draw, key3 } from '../rng.js';

/**
 * Runs of cells, at most: enough to keep every worker busy. Fewer where the
 * genes are so many that a run's numbers of each would hold more than the
 * cells' entries do (`RUN_GENES`), and none under `RUN_ROWS` cells, whose
 * numbers would cost more to sum than the cells to go over.
 */
const CELL_RUNS = 64;
const CELL_RUNS_LEAST = 8;
const RUN_GENES = 2 ** 19;
const RUN_ROWS = 512;

/**
 * The runs `n` cells of `G` genes are laid out, summed and then factorized
 * by (`nmf.js`), a unit each, each run whole grains: of the cells and the
 * genes alone, never of the workers. One rule for the step that writes the
 * rows and the step that reads them, so that on handed-over buffers each
 * worker reads the very rows it laid out, held once (`engine/held.js`).
 *
 * @param {number} n
 * @param {number} G
 * @returns {{runs: number, runRows: number}}
 */
export function cellRunsOf(n, G) {
  const most = Math.max(CELL_RUNS_LEAST, Math.min(CELL_RUNS, Math.floor(RUN_GENES / G)));
  const runRows = CELL_GRAIN * Math.ceil(Math.max(n / most, RUN_ROWS) / CELL_GRAIN);
  return { runs: Math.max(1, Math.ceil(n / runRows)), runRows };
}

/** What `runOf` says of a cell no run lays out: more than there are runs. */
const NO_RUN = 255;

/** What looking whether a cell is of a run costs, in entries laid out. */
const LOOK = 0.1;

/** What a run sums of each gene: its values and their squares. */
const RUN_SUMS = 2;

/** What the draws of a sample are keyed by, beside the seed. */
const SAMPLE_DRAWS = 0x5a3c11;

/** The first row of run `u`, of the pass's or of the scope's, and past its last. */
const runFirst = (S, u) => Math.min(S.n, u * S.runRows);
const runEnd = (S, u) => Math.min(S.n, (u + 1) * S.runRows);

/**
 * The rows as a program declares them: made by this step (`'output'`, with
 * the entries it is expected to lay out in the room for the most it can,
 * `entries`), or read from it by another (`'input'`).
 *
 * @param {{n: number, entriesMost: number, entries?: number, G: number}} S
 * @param {'input'|'output'} role
 */
export const cellRowsBuffers = (S, role) => ({
  rowStart: { type: 'i32', length: S.n + 1, role },
  gene: { type: 'i32', length: S.entriesMost, role, expected: S.entries, held: { entries: 'rowStart' } },
  value: { type: 'f32', length: S.entriesMost, role, expected: S.entries, held: { entries: 'rowStart' } },
  geneSum: { type: 'f64', length: S.G, role },
  geneSquares: { type: 'f64', length: S.G, role },
});

/** Whether the cell at scope row `cell` is laid out: every one where no sample is drawn. Of a pass row, `runOf` says it. */
const laidOut = (S, v, cell) => S.sampled === 0 || v.drawn[cell] === 1;

/** The entries of the cell at scope row `cell`, counted at its pass row. */
const heldBy = (S, v, cell) => v.held[passRowOf(S, v.passRow, cell)];

/**
 * How many cells each of `count` groups gives to a sample of `asked`, as
 * evenly as their sizes let them: the smallest gives first, what it lacks
 * is shared among those after it. `need[g]` starts as the cells of group
 * `g` and ends as what it gives; `order` is room for the groups by size.
 */
function shareEvenly(need, order, count, asked) {
  for (let g = 0; g < count; g++) {
    let at = g;
    for (; at > 0 && need[order[at - 1]] > need[g]; at--) order[at] = order[at - 1];
    order[at] = g;
  }
  let left = asked;
  for (let at = 0; at < count; at++) {
    const share = Math.floor(left / (count - at));
    const given = Math.min(need[order[at]], share);
    need[order[at]] = given;
    left -= given;
  }
}

/** The group of scope row `cell`: the last for a cell of none, and for every cell without groups. */
function groupOfCell(S, sampleOf, cell) {
  if (S.groups === 0) return 0;
  const group = sampleOf[cell];
  return group >= 0 && group < S.groups ? group : S.groups;
}

/** Told to `into`: run `u` lays out its own rows' entries (`a[1 + u]`: where they start) and moves its cells' places on. */
function writesRows(S, a, u, into) {
  into.write('gene', a[1 + u], a[2 + u]);
  into.write('value', a[1 + u], a[2 + u]);
  into.write('place', runFirst(S, u), runEnd(S, u));
}

export const CELL_ROWS = defineProgram({
  id: 'cell-rows',
  wasm: false,
  streams: { X: { traversals: () => 2 } },
  shape(params, lengths, { X }) {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'cell-rows': ${message}`);
    };
    const pass = streamShape(X, lengths, refuse);
    const { learn, groups, seed } = params;
    if (learn !== null && (!Number.isSafeInteger(learn) || learn < 1)) refuse('cell-rows-learn', `learn is how many cells are laid out, 1 or more, or null for every one, not ${String(learn)}.`);
    if (!Number.isSafeInteger(groups) || groups < 0) refuse('cell-rows-groups', `groups is how many groups the sample is drawn from, 0 or more, not ${String(groups)}.`);
    if (!Number.isSafeInteger(seed)) refuse('cell-rows-seed', `seed is a whole number, not ${String(seed)}.`);
    const sampled = learn !== null && learn < pass.n ? 1 : 0;
    const grouped = sampled === 1 && groups > 0 ? 1 : 0;
    if (lengths.sampleOf !== grouped * pass.n) refuse('cell-rows-sample-of-length', `sampleOf holds ${formatCountOf(lengths.sampleOf, 'cell')}, not ${grouped * pass.n}: one a cell where a sample is drawn from groups, else none.`);
    const learned = sampled === 1 ? learn : pass.n;
    // A cell of the sample holds at most one entry a gene.
    const laidMost = Math.min(pass.entriesMost, learned * pass.G);
    return {
      ...pass, ...cellRunsOf(pass.n, pass.G), sampled, learned, groups: grouped * groups,
      // Whether a run asks of a cell it meets if it is its own: else it meets its own alone, each laid out.
      asked: Math.max(sampled, pass.permuted),
      // The entries laid out, at most and as expected: a sample's share of them.
      laidMost, laid: pass.n === 0 ? 0 : Math.min(laidMost, Math.ceil((pass.entries * learned) / pass.n)),
    };
  },
  buffers: S => ({
    ...streamBuffers(S, 'X'),
    // Each cell's entries, by pass row: by cells a block's grains write them, by genes each run counts its own cells' first.
    held: { type: 'i32', length: S.n, role: 'state' },
    tally: { type: 'i32', length: S.orientation === BY_GENES ? S.runs * S.runRows : 0, role: 'state', ...(S.orientation === BY_GENES ? { owned: { by: S.runs, row: S.runRows } } : {}) },
    ...passRowsBuffer(S),
    // By pass row: the run that lays the cell out, or `NO_RUN`. A byte a cell, since every run asks it of every cell a block holds.
    runOf: { type: 'u8', length: S.asked * S.n, role: 'state' },
    // By scope row: where a cell's next entry goes, from the start of its run's.
    place: { type: 'i32', length: S.runs * S.runRows, role: 'state', owned: { by: S.runs, row: S.runRows } },
    // Each run's sums of each gene, and what the gene's values are multiplied by: one over its standard deviation, 0 where it never varies.
    runSums: { type: 'f64', length: S.runs * S.G * RUN_SUMS, role: 'state' },
    scale: { type: 'f64', length: S.G, role: 'state' },
    moments: { type: 'f64', length: MOMENT_WIDTH, role: 'scratch' },
    // A sample: 1 for a scope row in it; each group's cells still to pass, those it still gives, and the groups by size.
    sampleOf: { type: 'i32', length: S.groups > 0 ? S.n : 0, role: 'input' },
    drawn: { type: 'u8', length: S.sampled * S.n, role: 'state' },
    passing: { type: 'f64', length: S.sampled * (S.groups + 1), role: 'scratch' },
    giving: { type: 'f64', length: S.sampled * (S.groups + 1), role: 'scratch' },
    bySize: { type: 'i32', length: S.sampled * (S.groups + 1), role: 'scratch' },
    ...cellRowsBuffers({ n: S.n, G: S.G, entriesMost: S.laidMost, entries: S.laid }, 'output'),
    deviation: { type: 'f64', length: S.G, role: 'output' },
  }),
  phases: {
    // The cells of the sample: each group in turn meets its cells in scope order, and takes one with the chance that
    // leaves every choice of as many as likely.
    sample: {
      units: S => S.sampled,
      scratch: ['passing', 'giving', 'bySize'],
      sends: (S, b) => b.drawn,
      writes: (S, a, u, P, into) => into.write('drawn', 0, S.n),
      run(c) {
        const { S, params } = c;
        const { sampleOf, drawn, passing, giving, bySize } = c.v;
        for (let g = 0; g <= S.groups; g++) passing[g] = 0;
        for (let cell = 0; cell < S.n; cell++) passing[groupOfCell(S, sampleOf, cell)]++;
        for (let g = 0; g <= S.groups; g++) giving[g] = passing[g];
        shareEvenly(giving, bySize, S.groups + 1, S.learned);
        const key = key3(params.seed, SAMPLE_DRAWS, 0);
        for (let cell = 0; cell < S.n; cell++) {
          const g = groupOfCell(S, sampleOf, cell);
          const taken = below(draw(key, cell), passing[g]) < giving[g] ? 1 : 0;
          drawn[cell] = taken;
          passing[g]--;
          giving[g] -= taken;
        }
      },
    },
    passRows: PASS_ROWS_PHASE,
    // Which run lays each cell out.
    allot: {
      units: S => grainsOf(S.n),
      scratch: [],
      sends: (S, b) => b.runOf,
      writes: (S, a, u, P, into) => into.write('runOf', grainFirst(S, u), grainEnd(S, u)),
      run(c, u) {
        const { runOf, scopeRow } = c.v;
        const to = grainEnd(c.S, u);
        for (let row = grainFirst(c.S, u); row < to; row++) {
          const cell = scopeRowOf(c.S, scopeRow, row);
          runOf[row] = laidOut(c.S, c.v, cell) ? Math.floor(cell / c.S.runRows) : NO_RUN;
        }
      },
    },
    // By cells, unit u counts the entries of the block's u-th grain, a cell at a time, and their kinds.
    countRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: S => Int32Array.BYTES_PER_ELEMENT * Math.min(S.n, S.blockMajors),
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write('held', grainFirst(S, grain), grainEnd(S, grain));
      },
      run(c, u, a) {
        const grain = grainOf(c.streams.X, blockOf(c.S, a[0]), u);
        if (grain < 0) return;
        const { head, ptr, val, held, runOf } = c.v;
        const first = head[0];
        const end = grainEnd(c.S, grain);
        for (let row = grainFirst(c.S, grain); row < end; row++) held[row] = c.S.asked === 0 || runOf[row] !== NO_RUN ? ptr[row - first + 1] - ptr[row - first] : 0;
        addEntryKinds(c.part, 0, val, ptr[grainFirst(c.S, grain) - first], ptr[end - first], c.S.fractional);
      },
    },
    // By genes, unit u counts its run of cells' entries of every gene of the block, and their kinds.
    countCells: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation === BY_GENES) into.minors(runFirst(S, u), runEnd(S, u));
      },
      owns: ['tally'],
      units: S => S.runs,
      scratch: [],
      sends: () => 0,
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => into.write('tally', runFirst(S, u), runEnd(S, u)),
      run(c, u) {
        const { head, ptr, minor, val, tally, runOf } = c.v;
        const from = runFirst(c.S, u);
        const to = runEnd(c.S, u);
        const first = c.from.tally;
        for (let gene = 0; gene < head[1] - head[0]; gene++) {
          const low = firstAtOrAfter(minor, ptr[gene], ptr[gene + 1], from);
          const high = firstAtOrAfter(minor, low, ptr[gene + 1], to);
          for (let e = low; e < high; e++) if (c.S.asked === 0 || runOf[minor[e]] !== NO_RUN) tally[minor[e] - first]++;
          addEntryKinds(c.part, 0, val, low, high, c.S.fractional);
        }
      },
    },
    // By genes, once they are counted: every run's cells' entries where any unit reads them.
    counted: {
      owns: ['tally'],
      units: S => S.runs,
      scratch: [],
      sends: (S, b) => b.held,
      writes: (S, a, u, P, into) => into.write('held', runFirst(S, u), runEnd(S, u)),
      run(c, u) {
        const { held, tally } = c.v;
        const to = runEnd(c.S, u);
        for (let row = runFirst(c.S, u); row < to; row++) held[row] = tally[row - c.from.tally];
      },
    },
    // Where each cell's entries go in its run's; answers each run's entries.
    offsets: {
      owns: ['place'],
      units: S => S.runs,
      scratch: [],
      sends: () => 0,
      partial: 1,
      merged: CELL_RUNS,
      writes: (S, a, u, P, into) => into.write('place', runFirst(S, u), runEnd(S, u)),
      run(c, u) {
        const { place } = c.v;
        const first = c.from.place;
        const to = runEnd(c.S, u);
        let entries = 0;
        for (let cell = runFirst(c.S, u); cell < to; cell++) {
          place[cell - first] = entries;
          entries += heldBy(c.S, c.v, cell);
        }
        c.part[0] = entries;
      },
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) out[u] = parts[u];
      },
    },
    // Each cell's row (`a[u]`: where run u's entries start); answers the cells laid out that have none.
    pointers: {
      owns: ['place'],
      units: S => S.runs,
      scratch: [],
      sends: (S, b) => b.rowStart,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('rowStart', runFirst(S, u) + (u === 0 ? 0 : 1), runEnd(S, u) + 1),
      run(c, u, a) {
        const { place, rowStart } = c.v;
        const first = c.from.place;
        const to = runEnd(c.S, u);
        if (u === 0) rowStart[0] = 0;
        for (let cell = runFirst(c.S, u); cell < to; cell++) {
          const entries = heldBy(c.S, c.v, cell);
          rowStart[cell + 1] = a[u] + place[cell - first] + entries;
          if (entries === 0 && laidOut(c.S, c.v, cell)) c.part[0]++;
        }
      },
    },
    // By cells, unit u lays out the rows of its run that the block holds.
    layRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation !== BY_CELLS) return;
        const j = blockOf(S, a[0]);
        const first = blockFirstRow(P.X, j);
        const end = blockEndRow(S, P.X, j);
        const from = S.permuted === 1 ? first : Math.max(runFirst(S, u), first);
        const to = S.permuted === 1 ? end : Math.min(runEnd(S, u), end);
        if (from < to) into.majors(from, to);
      },
      rows: (S, u) => [runFirst(S, u), runEnd(S, u)],
      owns: ['place'],
      units: S => S.runs,
      scratch: [],
      sends: (S, b) => b.gene + b.value,
      writes: (S, a, u, P, into) => writesRows(S, a, u, into),
      run(c, u, a) {
        const { S } = c;
        const { head, ptr, minor, val, place, gene, value, scopeRow, runOf } = c.v;
        const j = blockOf(S, a[0]);
        const from = runFirst(S, u);
        const to = runEnd(S, u);
        const end = S.permuted === 1 ? blockEndRow(S, c.streams.X, j) : Math.min(to, blockEndRow(S, c.streams.X, j));
        const base = a[1 + u] - c.from.gene;
        for (let row = S.permuted === 1 ? blockFirstRow(c.streams.X, j) : Math.max(from, blockFirstRow(c.streams.X, j)); row < end; row++) {
          if (S.asked === 1 && runOf[row] !== u) continue;
          const cell = scopeRowOf(S, scopeRow, row);
          let at = base + place[cell - c.from.place];
          const past = ptr[row - head[0] + 1];
          for (let e = ptr[row - head[0]]; e < past; e++, at++) {
            gene[at] = minor[e];
            value[at] = val[e];
          }
          place[cell - c.from.place] = at - base;
        }
      },
    },
    // By genes, unit u adds each gene of the block to the rows of its run's cells.
    layCells: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation === BY_GENES) into.minors(S.permuted === 1 ? 0 : runFirst(S, u), S.permuted === 1 ? S.n : runEnd(S, u));
      },
      rows: (S, u) => [runFirst(S, u), runEnd(S, u)],
      owns: ['place'],
      units: S => S.runs,
      scratch: [],
      sends: (S, b) => b.gene + b.value,
      writes: (S, a, u, P, into) => writesRows(S, a, u, into),
      run(c, u, a) {
        const { S } = c;
        const { head, ptr, minor, val, place, gene, value, scopeRow, runOf } = c.v;
        const from = runFirst(S, u);
        const to = runEnd(S, u);
        const first = c.from.place;
        const base = a[1 + u] - c.from.gene;
        for (let g = head[0]; g < head[1]; g++) {
          let e = ptr[g - head[0]];
          let past = ptr[g - head[0] + 1];
          if (S.permuted === 0) {
            e = firstAtOrAfter(minor, e, past, from);
            past = firstAtOrAfter(minor, e, past, to);
          }
          for (; e < past; e++) {
            if (S.asked === 1 && runOf[minor[e]] !== u) continue;
            const at = base + place[scopeRowOf(S, scopeRow, minor[e]) - first]++;
            gene[at] = g;
            value[at] = val[e];
          }
        }
      },
    },
    // Unit u sums the values of its run's rows, and their squares, by gene.
    sumRuns: {
      rows: (S, u) => [runFirst(S, u), runEnd(S, u)],
      units: S => S.runs,
      scratch: [],
      sends: (S, b) => b.runSums,
      writes: (S, a, u, P, into) => into.write('runSums', u * S.G * RUN_SUMS, (u + 1) * S.G * RUN_SUMS),
      run(c, u, a) {
        const { gene, value, runSums } = c.v;
        const base = u * c.S.G * RUN_SUMS;
        const end = a[1 + u] - c.from.gene;
        for (let e = a[u] - c.from.gene; e < end; e++) {
          const at = base + gene[e] * RUN_SUMS;
          runSums[at] += value[e];
          runSums[at + 1] += value[e] * value[e];
        }
      },
    },
    // Each gene's standard deviation and the sums of its values as they will be; answers the genes of none.
    scales: {
      units: () => 1,
      scratch: ['moments'],
      sends: (S, b) => b.scale + b.deviation + b.geneSum + b.geneSquares,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('scale', 0, S.G);
        into.write('deviation', 0, S.G);
        into.write('geneSum', 0, S.G);
        into.write('geneSquares', 0, S.G);
      },
      run(c) {
        const { S } = c;
        const { runSums, moments, scale, deviation, geneSum, geneSquares } = c.v;
        for (let gene = 0; gene < S.G; gene++) {
          let sum = 0;
          let squares = 0;
          for (let u = 0; u < S.runs; u++) {
            const at = (u * S.G + gene) * RUN_SUMS;
            sum += runSums[at];
            squares += runSums[at + 1];
          }
          moments[0] = sum;
          moments[1] = squares;
          moments[2] = 0;
          moments[3] = 0;
          finishMoments(moments, 0, S.learned, moments);
          const spread = moments[1] > 0 ? Math.sqrt(moments[1]) : 0;
          if (spread === 0) c.part[0]++;
          deviation[gene] = spread;
          scale[gene] = spread === 0 ? 0 : 1 / spread;
          geneSum[gene] = sum * scale[gene];
          geneSquares[gene] = squares * scale[gene] * scale[gene];
        }
      },
    },
    // Unit u divides the values of its run's rows by their genes' standard deviations.
    divide: {
      rows: (S, u) => [runFirst(S, u), runEnd(S, u)],
      units: S => S.runs,
      scratch: [],
      sends: (S, b) => b.value,
      writes: (S, a, u, P, into) => into.write('value', a[u], a[1 + u]),
      run(c, u, a) {
        const { gene, value, scale } = c.v;
        const end = a[1 + u] - c.from.gene;
        for (let e = a[u] - c.from.gene; e < end; e++) value[e] *= scale[gene[e]];
      },
    },
  },
  *plan(S) {
    const [count, lay] = S.orientation === BY_CELLS ? ['countRows', 'layRows'] : ['countCells', 'layCells'];
    if (S.sampled === 1) yield ['sample'];
    if (S.permuted === 1) yield ['passRows'];
    if (S.asked === 1) yield ['allot'];
    const counted = ENTRY_COUNTERS.map(() => 0);
    for (let j = 0; j < S.blocks; j++) {
      const kinds = yield [count, j];
      for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
    }
    const [, nonFinite, negative, nonInteger] = counted;
    if (nonFinite > 0) throw new KernelRefusal('matrix-not-finite', { count: nonFinite });
    if (negative > 0) throw new KernelRefusal('programs-negative', { count: negative });
    if (S.orientation === BY_GENES) yield ['counted'];
    const held = yield ['offsets'];
    const bounds = [0];
    for (let u = 0; u < S.runs; u++) bounds.push(bounds[u] + held[u]);
    const [empty] = yield ['pointers', ...bounds];
    for (let j = 0; j < S.blocks; j++) yield [lay, S.blocks + j, ...bounds];
    yield ['sumRuns', ...bounds];
    const [constant] = yield ['scales'];
    yield ['divide', ...bounds];
    return { summary: { cells: S.learned, genes: S.G, entries: bounds[S.runs], nonInteger, constant, empty } };
  },
  work: S => {
    const byGenes = S.orientation === BY_GENES;
    const { laid } = S;
    // Where the pass has an order of its own, every run looks at all a block holds: its entries by genes, its rows by cells.
    const looked = S.permuted * S.runs * LOOK * (byGenes ? S.entries : S.n);
    return [
      { phase: 'sample', count: S.sampled * S.n, calls: S.sampled },
      passRowsWork(S),
      { phase: 'allot', count: S.asked * S.n, calls: S.asked },
      { phase: byGenes ? 'countCells' : 'countRows', count: S.entries, calls: S.blocks },
      { phase: 'counted', count: byGenes ? S.n : 0, calls: byGenes ? 1 : 0 },
      { phase: 'offsets', count: S.n, calls: 1 },
      { phase: 'pointers', count: S.n, calls: 1 },
      { phase: byGenes ? 'layCells' : 'layRows', count: Math.round(laid + looked), calls: S.blocks },
      { phase: 'sumRuns', count: laid, calls: 1 },
      { phase: 'scales', count: S.G, calls: 1 },
      { phase: 'divide', count: laid, calls: 1 },
    ];
  },
  // One worker's nanoseconds for one count of each phase's work, until this machine has run the program: measured in
  // the page in Chromium, on both transports (developer doc 40, gene programs); of a matrix kept by cells, in the
  // proportion the two take outside it. The first run's own rates take their place.
  rates: {
    shared: { sample: 70, passRows: 10, allot: 40, countRows: 11, countCells: 22, counted: 5, offsets: 30, pointers: 130, layRows: 30, layCells: 46, sumRuns: 6, scales: 200, divide: 4 },
    handed: { sample: 240, passRows: 10, allot: 45, countRows: 215, countCells: 440, counted: 5, offsets: 30, pointers: 130, layRows: 55, layCells: 84, sumRuns: 6, scales: 200, divide: 4 },
  },
  examples: [
    {
      name: 'cells of no entry, a gene of none and one whose value never varies',
      params: { learn: null, groups: 0, seed: 0 },
      inputs: rng => {
        const counts = exampleCounts(rng, { rows: 210, genes: 23, density: 0.2, dropRows: [0, 77, 209], dropGenes: [5] });
        return { X: streamOfMatrix(counts, { slotEntries: 180, unitEntries: 40 }), scopeRow: new Uint32Array(0), sampleOf: new Int32Array(0) };
      },
    },
    {
      name: 'some cells and some genes of a matrix of real values, more cells than a run holds of grains, in another order than the pass',
      params: { learn: null, groups: 0, seed: 0 },
      inputs: rng => {
        const scope = Int32Array.from({ length: 400 }, (_, row) => (row * 11) % 400).filter(row => row % 7 !== 3);
        const matrix = exampleCounts(rng, { rows: 400, genes: 11, density: 0.45, real: true });
        return { X: streamOfMatrix(matrix, { scope, genes: [0, 2, 3, 4, 7, 8, 10], slotEntries: 220, unitEntries: 60 }), scopeRow: passOrderOf(scope).scopeRow, sampleOf: new Int32Array(0) };
      },
    },
    {
      name: 'a sample drawn evenly from groups of unlike sizes and the cells of none, in another order than the pass',
      params: { learn: 120, groups: 3, seed: 5 },
      inputs: rng => {
        const scope = Int32Array.from({ length: 330 }, (_, row) => (row * 7) % 330);
        const matrix = exampleCounts(rng, { rows: 330, genes: 9, density: 0.4 });
        return {
          X: streamOfMatrix(matrix, { scope, slotEntries: 200, unitEntries: 50 }), scopeRow: passOrderOf(scope).scopeRow,
          sampleOf: Int32Array.from({ length: 330 }, (_, cell) => (cell % 29 === 3 ? -1 : cell < 12 ? 1 : cell % 5 === 0 ? 2 : 0)),
        };
      },
    },
    {
      name: 'no cell',
      params: { learn: null, groups: 0, seed: 0 },
      inputs: rng => ({ X: streamOfMatrix(exampleCounts(rng, { rows: 0, genes: 4, density: 0.5 })), scopeRow: new Uint32Array(0), sampleOf: new Int32Array(0) }),
    },
  ],
});

/**
 * What a run's shape takes from rows laid out so, as a program reads them
 * from this step's outputs: the cells, the genes and the most entries they
 * can hold. Throws, naming the program, when the lengths are no such rows'.
 *
 * @param {string} id - The program's id
 * @param {Record<string, number>} lengths - Of `rowStart`, `gene`, `value`, `geneSum` and `geneSquares`
 * @returns {{n: number, G: number, entriesMost: number}}
 */
export function cellRowsShapeOf(id, lengths) {
  const { rowStart = 0, gene, value, geneSum, geneSquares } = lengths;
  if (rowStart < 1) throw new ContractError('cell-rows-starts', `Program '${id}': the cells' rows have ${formatCountOf(rowStart, 'row start')}; n rows have n + 1.`);
  if (gene !== value) throw new ContractError('cell-rows-entries', `Program '${id}': the cells' rows hold ${formatCountOf(gene ?? 0, 'gene')} and ${formatCountOf(value ?? 0, 'value')}, not one of each an entry.`);
  if (geneSum !== geneSquares) throw new ContractError('cell-rows-genes', `Program '${id}': geneSum and geneSquares hold ${formatCountOf(geneSum ?? 0, 'gene')} and ${formatCountOf(geneSquares ?? 0, 'gene')}: the sums of the same genes.`);
  return { n: rowStart - 1, G: geneSum, entriesMost: gene };
}

/**
 * Values laid out so in one go, for an example or a test of a program that
 * reads the rows: `value(row, gene)` is a stored value, 0 for none.
 *
 * @param {{rows: number, genes: number, value: (row: number, gene: number) => number}} matrix
 * @returns {{rowStart: Int32Array, gene: Int32Array, value: Float32Array, geneSum: Float64Array, geneSquares: Float64Array}}
 */
export function cellRowsOf({ rows, genes, value }) {
  const moments = new Float64Array(genes * MOMENT_WIDTH);
  const rowStart = new Int32Array(rows + 1);
  const gene = [];
  const values = [];
  for (let row = 0; row < rows; row++) {
    for (let g = 0; g < genes; g++) {
      const x = value(row, g);
      if (x === 0) continue;
      gene.push(g);
      values.push(x);
      addMoment(moments, g * MOMENT_WIDTH, x);
    }
    rowStart[row + 1] = gene.length;
  }
  const finished = new Float64Array(MOMENT_WIDTH);
  const scale = new Float64Array(genes);
  const geneSum = new Float64Array(genes);
  const geneSquares = new Float64Array(genes);
  for (let g = 0; g < genes; g++) {
    finishMoments(moments, g * MOMENT_WIDTH, rows, finished, 0);
    scale[g] = finished[1] > 0 ? 1 / Math.sqrt(finished[1]) : 0;
    geneSum[g] = moments[g * MOMENT_WIDTH] * scale[g];
    geneSquares[g] = moments[g * MOMENT_WIDTH + 1] * scale[g] * scale[g];
  }
  return { rowStart, gene: Int32Array.from(gene), value: Float32Array.from(values, (x, e) => x * scale[gene[e]]), geneSum, geneSquares };
}
