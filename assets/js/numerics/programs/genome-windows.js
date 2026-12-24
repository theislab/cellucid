/**
 * @fileoverview The copy number of each cell along the genome, from the
 * matrix read as a stream: its expression in windows of neighbouring genes
 * against that of normal cells (`../genome-windows.js`: the change of a gene,
 * the windows, the median, the quiet band), and what is kept of it, for the
 * windows of every cell would outgrow the matrix many times: how strong a
 * cell's changes are, their mean on each chromosome arm, their components,
 * and each group's mean of every window.
 *
 * - **The windows** follow from the genes in the genome's order, those
 *   whose mean is under `least` left out, and each gene's least and greatest
 *   mean over the normal types (`layout`).
 * - **A cell's windows** add its entries in ascending gene, in float32,
 *   whichever way the matrix is read. By cells a unit makes a row of them in
 *   its scratch. By genes they are owned state, a row a cell, and the cells
 *   are taken in as many parts as have their rows in `room` bytes
 *   (`../pass/parts.js`), every part a traversal.
 * - **Three times through the cells**: the normal cells' mean and spread,
 *   which the quiet band is laid by; what is kept of each cell and each
 *   group, with the Gram matrix of the windows; each cell on the components
 *   of that matrix (`../linalg/gram-krylov.js`; not centred, as infercnvpy's
 *   `tl.pca`). By genes the parts go there, back and there again, so the
 *   part in memory at a turn is read once, and a matrix whose cells are one
 *   part is read once in all.
 * - **The rows are laid out in batches** for the sums over cells: each row
 *   its values that are not 0 and their windows, which every unit of the
 *   Gram matrix and of the groups' sums reads. A row of which most windows
 *   are not 0 (every one, with no quiet band) is laid whole, its zeros too,
 *   and `FULL_ROWS` of those are added to the Gram matrix at once, a number
 *   of it read and written once for them all.
 * - **No byte follows the parts or the batches.** A sum over the cells is
 *   exact, whatever their order: its terms are put on a grid on which they
 *   add up without rounding (`sumGrid`, a billionth or finer; for the Gram
 *   matrix `productGrid`, 1/8192 for a million cells).
 *
 * Inputs. The genes that have a place, `K` of them: `genes` (i32: positions
 * in the stream, ascending) and, for these, a row of `types` each of `sum`
 * and `raised` (f64) with each type's cells `size` (i32), as
 * `type-sums.js` answers them, with its `facts`; the first `normals` types
 * are the normal ones. In the genome's order: `order` (i32: which of `genes`),
 * `chromosome` (i32: from 0, ascending) and `arm` (i32), `start` and `end` (f64). Of the cells, at scope rows: `codes`
 * and `typeOfCode` (i32, as `type-sums.js` takes them) say which are normal,
 * `groupCodes` (i32) the group whose mean a cell is in, −1 for none.
 * `scopeRow` and `totals` (`../pass/`).
 *
 * Params: `types`, `normals`, `groups`, `armCount`, `window`, `step`,
 * `windows` (as many as the genes can have), `least` (the smallest mean, of
 * `expm1` of the values over the cells of a type), `most` (the strongest
 * change), `quiet` (the band in standard deviations; 0: none), `components`
 * (0: none), `cells` (false: the groups' means alone), `room`, `values` and
 * what they need.
 *
 * Outputs, at scope rows: `score` (f32: the mean magnitude of a cell's
 * windows), `arms` (f32, a row of the arms that have a window, `armOf` which),
 * `components` (f32, a row of `components`). By window: `windowChromosome`,
 * `windowArm` (i32: the arm most of its weight lies on), `windowGenes` (i32),
 * `windowStart`, `windowEnd` (f64), and `groupMeans` (f64, a row of the
 * groups; NaN for one of no cell). By group: `groupCells` (i32). Summary:
 * `cells`, `genes`, `windows`, `chromosomes`, `arms`, `normal` (the normal
 * cells), `centre` and `width` (the band), `components` (those the windows
 * have), `additions` (what the cells cost the Gram matrix, in additions to its
 * numbers: every two windows a cell is loud in, or a `FULL_ROWS`th of every two
 * of a cell laid out whole). Refused from the plan (`KernelRefusal`): a value that is not finite or below 0, no gene left, no
 * normal cell.
 *
 * @module numerics/programs/genome-windows
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { centreRow, changeOf, onGrid, productGrid, quieten, sumGrid, weightAt, windowsAlong } from '../genome-windows.js';
import { typeOfLabel } from '../interaction-scores.js';
import { GRAM_KRYLOV_PHASES, gramKrylovBuffers, gramKrylovPlan, gramKrylovShape, gramKrylovWork, packedAt } from '../linalg/gram-krylov.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS } from '../pass/cuts.js';
import { grainEnd, grainFirst } from '../pass/grain.js';
import { partEnd, partFirst, partPlace, partsOf } from '../pass/parts.js';
import { placeRows } from '../pass/place-rows.js';
import { blockOf, grainOf, grainReads, rowUnitReads, scopeRowOf, streamBuffers, streamShape } from '../pass/stream.js';
import { FACTORS_PHASE, VALUES_PHASE, factorsWork, valuesBuffers, valuesDue, valuesShape, valuesWork } from '../pass/values.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { TYPE_FACTS } from './type-sums.js';

/** The cells of a batch, about: enough that a call's cost is its sums'. */
const BATCH_ROWS = 2048;

/** By cells: the grains of a batch. */
const BATCH_GRAINS = 32;

/** Tiles of the Gram matrix, of about one area, and of the windows the groups' sums are cut into: scheduling choices. */
const GRAM_TILES = 64;
const GROUP_TILES = 32;

/** How many rows of mostly windows that are not 0 a tile of the Gram matrix adds at once. */
const FULL_ROWS = 4;

/** What a unit adds up of the normal cells: their windows' sum, and their standard deviations. */
const BAND_SUMS = 2;

/** What reading an entry, and taking a window of a cell through its median and band, cost in additions to a sum. */
const ENTRY_READ = 4;
const WINDOW_CENTRED = 12;
const WINDOW_KEPT = 3;

/** The share of a cell's windows expected outside the quiet band: a quarter of them or so in tumors, less in normal cells. */
const LOUD = 0.25;

/** The arguments of the calls that make or read rows: the block or the part, the batch, the windows, the arms, the band. */
const WINDOWS = 2;
const ARMS = 3;
const CENTRE = 4;
const WIDTH = 5;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'genome-windows': ${words}`);
}

/** The first row of tile `t` of the triangle of `windows` rows, cut into tiles of about one area. */
const gramCut = (windows, t) => (t >= GRAM_TILES ? windows : Math.floor(windows * (1 - Math.sqrt(1 - t / GRAM_TILES))));

/** The most numbers a tile of a triangle of at most `windows` rows holds. */
function gramTileMost(windows) {
  // Within a row of a tile's even share at the largest triangle, and no smaller one's tile holds more than that.
  return Math.min(packedAt(windows, windows), Math.ceil(packedAt(windows, windows) / GRAM_TILES) + 2 * windows);
}

const groupCut = (S, windows, t) => Math.min(windows, t * S.groupWindows);

/** Whether the cell at scope row `cell` is of a normal type. */
const isNormal = (S, v, cell) => {
  const code = v.codes[cell];
  if (code < 0) return false;
  const type = typeOfLabel(code, v.typeOfCode, S.types);
  return type >= 0 && type < S.normals;
};

/**
 * The windows of one chromosome, whose genes kept are `keptGenes[from … to)`
 * in order of start: numbered from `at` on. Answers the first number free.
 */
function layChromosome(S, v, from, to, at) {
  const { genes, order, arm, start, end, keptGenes, firstWindow, pastWindow, placeIn, atZero, windowBase, windowTotal, armOfWindow, armSums } = v;
  const count = to - from;
  const windows = windowsAlong(count, S.window, S.step);
  const even = count <= S.window;
  for (let k = 0; k < count; k++) {
    const gene = genes[order[keptGenes[from + k]]];
    const first = even ? 0 : Math.max(0, Math.ceil((k - S.window + 1) / S.step));
    firstWindow[gene] = at + first;
    pastWindow[gene] = even ? at + 1 : Math.max(at + first, at + Math.min(windows, Math.floor(k / S.step) + 1));
    placeIn[gene] = even ? -1 : k - first * S.step;
  }
  for (let w = 0; w < windows; w++) {
    const first = from + w * S.step;
    const past = even ? to : first + S.window;
    let base = 0;
    let total = 0;
    let furthest = -Infinity;
    armSums.fill(0);
    let of = arm[keptGenes[first]];
    for (let k = first; k < past; k++) {
      const place = keptGenes[k];
      const weight = even ? 1 : weightAt(k - first, S.window);
      base += weight * atZero[genes[order[place]]];
      total += weight;
      furthest = Math.max(furthest, end[place]);
      armSums[arm[place]] += weight;
      if (armSums[arm[place]] > armSums[of]) of = arm[place];
    }
    windowBase[at + w] = base;
    windowTotal[at + w] = total;
    armOfWindow[at + w] = of;
    v.windowArm[at + w] = of;
    v.windowChromosome[at + w] = v.chromosome[keptGenes[from]];
    v.windowGenes[at + w] = past - first;
    v.windowStart[at + w] = start[keptGenes[first]];
    v.windowEnd[at + w] = furthest;
  }
  return at + windows;
}

/** Entry of `value` of the stream's gene `gene` added to the windows it is in, of the row of sums at `at`. */
function addEntry(c, sums, at, gene, value) {
  const { S, v } = c;
  const { firstWindow, pastWindow, placeIn, lo, hi, atZero } = v;
  const past = pastWindow[gene];
  let w = firstWindow[gene];
  if (w >= past) return;
  const change = changeOf(value, lo[gene], hi[gene], c.params.most) - atZero[gene];
  if (change === 0) return;
  let place = placeIn[gene];
  if (place < 0) {
    sums[at + w] += change;
    return;
  }
  for (; w < past; w++) {
    sums[at + w] += change * weightAt(place, S.window);
    place -= S.step;
  }
}

/** A cell's centred row at `at` added to the sums of the band, at `to`. */
function addToBand(c, rows, at, windows, to) {
  const { bandSums } = c.v;
  let sum = 0;
  let squares = 0;
  for (let w = at; w < at + windows; w++) {
    sum += rows[w];
    squares += rows[w] * rows[w];
  }
  const spread = Math.sqrt(Math.max(squares - (sum * sum) / windows, 0) / Math.max(windows - 1, 1));
  const grid = sumGrid(c.S.n, 2 * c.params.most * windows);
  bandSums[to] += onGrid(sum, grid);
  bandSums[to + 1] += onGrid(spread, grid);
}

/** What is kept of a cell of its quietened row at `at`: its score and its arms, at pass row `row`. */
function keepCell(S, v, rows, at, windows, arms, row) {
  const { armAt, armWindows, armSums } = v;
  for (let k = 0; k < arms; k++) armSums[k] = 0;
  let magnitude = 0;
  for (let w = 0; w < windows; w++) {
    armSums[armAt[w]] += rows[at + w];
    magnitude += Math.abs(rows[at + w]);
  }
  for (let k = 0; k < arms; k++) v.arms[row * arms + k] = armSums[k] / armWindows[k];
  v.score[row] = magnitude / windows;
}

/**
 * A quietened row at `at` laid out at place `to` of the batch: its values
 * that are not 0 and their windows, or, with more than half of them, every
 * value in the order of the windows; and each as the Gram matrix's products
 * take it, on `grid` (a float32 on a coarser grid is a float32).
 */
function layRow(S, v, rows, at, windows, to, row, grid) {
  const { laidRow, laidCount, laidPlaces, laidValues, laidFactors } = v;
  let count = 0;
  for (let w = 0; w < windows; w++) if (rows[at + w] !== 0) count++;
  const whole = 2 * count > windows;
  let put = to * S.W;
  for (let w = 0; w < windows; w++) {
    const value = rows[at + w];
    if (value === 0 && !whole) continue;
    laidPlaces[put] = w;
    laidValues[put] = value;
    if (S.k > 0) laidFactors[put] = onGrid(value, grid);
    put++;
  }
  laidRow[to] = row;
  laidCount[to] = put - to * S.W;
}

/** A quietened row at `at` on the components, written at pass row `row`. */
function projectCell(S, v, rows, at, windows, row) {
  const { loadings, onComponents, components } = v;
  const { k } = S;
  for (let j = 0; j < k; j++) onComponents[j] = 0;
  for (let w = 0; w < windows; w++) {
    const value = rows[at + w];
    if (value === 0) continue;
    for (let j = 0; j < k; j++) onComponents[j] += value * loadings[w * k + j];
  }
  for (let j = 0; j < k; j++) components[row * k + j] = onComponents[j];
}

/**
 * The products of the cells whose whole rows begin at `one` to `four` of
 * `factors`, added to the rows `[low, high)` of the Gram matrix of `windows`
 * columns, its number (i, i) at `base + packedAt(windows, i)` of `tiles`.
 */
function addWholeRows(tiles, base, factors, windows, low, high, one, two, three, four) {
  let i = low;
  // Two rows of the matrix a time through the cells' values.
  for (; i + 1 < high; i += 2) {
    const a = factors[one + i];
    const b = factors[two + i];
    const c = factors[three + i];
    const d = factors[four + i];
    const e = factors[one + i + 1];
    const f = factors[two + i + 1];
    const g = factors[three + i + 1];
    const h = factors[four + i + 1];
    const line = base + packedAt(windows, i) - i;
    const next = base + packedAt(windows, i + 1) - i - 1;
    tiles[line + i] += a * a + b * b + c * c + d * d;
    for (let j = i + 1; j < windows; j++) {
      const p = factors[one + j];
      const q = factors[two + j];
      const r = factors[three + j];
      const s = factors[four + j];
      tiles[line + j] += a * p + b * q + c * r + d * s;
      tiles[next + j] += e * p + f * q + g * r + h * s;
    }
  }
  if (i === high) return;
  const line = base + packedAt(windows, i) - i;
  for (let j = i; j < windows; j++) {
    tiles[line + j] += factors[one + i] * factors[one + j] + factors[two + i] * factors[two + j] + factors[three + i] * factors[three + j] + factors[four + i] * factors[four + j];
  }
}

/** By cells: row `row` of the block made in the scratch `rowSums`, centred. */
function rowOfCells(c, row, windows) {
  const { v } = c;
  const { head, ptr, minor, val, rowSums } = v;
  for (let w = 0; w < windows; w++) rowSums[w] = 0;
  const end = ptr[row - head[0] + 1];
  for (let e = ptr[row - head[0]]; e < end; e++) addEntry(c, rowSums, 0, minor[e], val[e]);
  centreRow(rowSums, 0, windows, v.windowBase, v.windowTotal, v.own);
}

/**
 * By cells: the first grain of unit `u`'s run of block `j`. A block's grains
 * are cut into as many runs as a batch has units, and a batch takes the next
 * grain of each: what a unit reads is its run, whichever batch it lays, so it
 * follows from the block alone, as a stream's reads must
 * (`../engine/share.js` `streamSharesOf`).
 */
const runFirst = (S, plan, j, u) => plan.cuts[j] + Math.floor((u * (plan.cuts[j + 1] - plan.cuts[j])) / S.batchUnits);

/** By cells: the grain unit `u` lays in batch `a[1]` of a block; −1 for none. */
function batchGrain(S, a, u, P) {
  const j = blockOf(S, a[0]);
  const grain = runFirst(S, P.X, j, u) + a[1];
  return grain < runFirst(S, P.X, j, u + 1) ? grain : -1;
}

/** By genes: the first and past the last pass row unit `u` lays of part `a[0]` in batch `a[1]`. */
const layFirst = (S, a, u) => Math.min(partEnd(S, u, a[0]), partFirst(S, u, a[0]) + a[1] * S.layRows);
const layEnd = (S, a, u) => Math.min(partEnd(S, u, a[0]), partFirst(S, u, a[0]) + (a[1] + 1) * S.layRows);

/** The bytes a batch laid out is. */
const laidBytes = S => S.laid * (8 + (S.k > 0 ? 12 : 8) * S.W);

/** What the layout says of each gene, and of each window. */
const LAID_BY_GENE = Object.freeze(['firstWindow', 'pastWindow', 'placeIn', 'lo', 'hi', 'atZero']);
const LAID_BY_WINDOW = Object.freeze(['windowBase', 'windowTotal', 'armAt', 'windowChromosome', 'windowArm', 'windowGenes', 'windowStart', 'windowEnd']);

/** Tell `into` what a unit writes of the batch at places `[from, to)`. */
function writeLaid(into, S, from, to) {
  into.write('laidRow', from, to);
  into.write('laidCount', from, to);
  into.write('laidPlaces', from * S.W, to * S.W);
  into.write('laidValues', from * S.W, to * S.W);
  if (S.k > 0) into.write('laidFactors', from * S.W, to * S.W);
}

/** Tell `into` the rows `[from, to)` of what is kept of a cell. */
function writeKept(into, from, to, arms) {
  into.write('score', from, to);
  into.write('arms', from * arms, to * arms);
}

/** Every row unit's part of the owned rows, as a phase that owns them declares it. */
const writeSums = (into, S, u) => into.write('sums', u * S.partRows * S.W, (u + 1) * S.partRows * S.W);

/** How many traversals a run takes: by cells one a time through, by genes a part each, the one held at a turn once. */
const traversalsOf = S => {
  const times = S.band + 1 + (S.k > 0 ? 1 : 0);
  return S.orientation === BY_CELLS ? times : times * S.parts - (times - 1);
};

export const GENOME_WINDOWS = defineProgram({
  id: 'genome-windows',
  wasm: false,
  streams: { X: { traversals: traversalsOf } },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    const read = valuesShape(params, X, lengths, refuse);
    const { types, normals, groups, armCount, window, step, windows, most, quiet, components, cells, room } = params;
    const K = lengths.genes;
    const whole = (name, value, least) => {
      if (!Number.isSafeInteger(value) || value < least) refuse(`genome-windows-${name}`, `${name} is a whole number of ${least} or more, not ${String(value)}.`);
    };
    whole('types', types, 1);
    whole('normals', normals, 1);
    whole('groups', groups, 1);
    whole('armCount', armCount, 1);
    whole('window', window, 1);
    whole('step', step, 1);
    whole('windows', windows, 1);
    whole('components', components, 0);
    if (normals > types) refuse('genome-windows-normals', `normals is how many of the ${types} types are normal, not ${normals}.`);
    if (!(most > 0) || !(quiet >= 0) || !(params.least >= 0)) refuse('genome-windows-bounds', 'most is above 0, and quiet and least are 0 or more.');
    if (!(room > 0)) refuse('genome-windows-room', `room is the bytes the windows of a part's cells may take, above 0, not ${String(room)}.`);
    for (const name of ['order', 'chromosome', 'arm', 'start', 'end']) {
      if (lengths[name] !== K) refuse('genome-windows-genes-length', `${name} holds ${formatCountOf(lengths[name], 'value')}: one a gene (${K}).`);
    }
    if (lengths.sum !== K * types || lengths.raised !== K * types) refuse('genome-windows-sums-length', `sum and raised hold a row of the ${types} types for each of ${formatCountOf(K, 'gene')}.`);
    if (lengths.codes !== X.rows || lengths.groupCodes !== X.rows) refuse('genome-windows-codes-length', `codes and groupCodes hold one value a cell (${X.rows}).`);
    const byCells = X.orientation === BY_CELLS;
    const { parts, partRows } = byCells ? { parts: 1, partRows: 0 } : partsOf(X, windows * Float32Array.BYTES_PER_ELEMENT, room);
    const layRows = byCells ? 0 : Math.min(partRows, Math.max(1, Math.floor(BATCH_ROWS / X.rowUnits)));
    const batchUnits = byCells ? Math.min(BATCH_GRAINS, X.blockUnits) : X.rowUnits;
    return {
      ...pass, ...read, ...gramKrylovShape(windows, cells === false ? 0 : components, X.rows),
      K, types, normals, labels: lengths.typeOfCode, groups, armCount, window, step, band: quiet > 0 ? 1 : 0,
      cells: cells === false ? 0 : 1, parts, partRows, layRows, batchUnits, batches: byCells ? Math.ceil(X.blockUnits / BATCH_GRAINS) : Math.ceil(partRows / layRows),
      laid: byCells ? batchUnits * grainEnd({ n: X.rows }, 0) : batchUnits * layRows,
      bandUnits: byCells ? X.blockUnits : X.rowUnits,
      groupWindows: Math.ceil(windows / GROUP_TILES), tileMost: gramTileMost(windows),
    };
  },

  buffers: S => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const byGenes = 1 - byCells;
    const gram = S.k > 0 ? 1 : 0;
    return {
      ...streamBuffers(S, 'X'),
      ...valuesBuffers(S),
      genes: { type: 'i32', length: S.K, role: 'input' },
      sum: { type: 'f64', length: S.K * S.types, role: 'input' },
      raised: { type: 'f64', length: S.K * S.types, role: 'input' },
      size: { type: 'i32', length: S.types, role: 'input' },
      facts: { type: 'f64', length: TYPE_FACTS.length, role: 'input' },
      order: { type: 'i32', length: S.K, role: 'input' },
      chromosome: { type: 'i32', length: S.K, role: 'input' },
      arm: { type: 'i32', length: S.K, role: 'input' },
      start: { type: 'f64', length: S.K, role: 'input' },
      end: { type: 'f64', length: S.K, role: 'input' },
      codes: { type: 'i32', length: S.n, role: 'input' },
      typeOfCode: { type: 'i32', length: S.labels, role: 'input' },
      groupCodes: { type: 'i32', length: S.n, role: 'input' },
      // By the stream's gene: the windows it is in, its place in the first of them (−1 in an even window), the least and
      // greatest mean of the normal types, and what a cell with no value of it changes by.
      firstWindow: { type: 'i32', length: S.G, role: 'state' },
      pastWindow: { type: 'i32', length: S.G, role: 'state' },
      placeIn: { type: 'i32', length: S.G, role: 'state' },
      lo: { type: 'f32', length: S.G, role: 'state' },
      hi: { type: 'f32', length: S.G, role: 'state' },
      atZero: { type: 'f32', length: S.G, role: 'state' },
      // By window: what the genes a cell has no value of add, and the weights' sum.
      windowBase: { type: 'f64', length: S.W, role: 'state' },
      windowTotal: { type: 'f64', length: S.W, role: 'state' },
      // By window: its arm, as a place among those that have a window; and how many each of those has.
      armAt: { type: 'i32', length: S.W, role: 'state' },
      armWindows: { type: 'i32', length: S.armCount, role: 'state' },
      armSums: { type: 'f64', length: S.armCount, role: 'scratch' },
      // The genes kept, in the genome's order.
      keptGenes: { type: 'i32', length: S.K, role: 'scratch' },
      armOfWindow: { type: 'i32', length: S.W, role: 'scratch' },
      cellsOfGroup: { type: 'i32', length: S.groups, role: 'state' },
      // By cells: the windows of the cell a unit is at. By genes: a part's cells', `partRows` of them a row unit.
      rowSums: { type: 'f32', length: byCells * S.W, role: 'scratch' },
      sums: {
        type: 'f32', length: byGenes * S.rowUnits * S.partRows * S.W, role: 'state', ...(byGenes === 1 ? { owned: { by: S.rowUnits, row: S.partRows * S.W } } : {}),
      },
      own: { type: 'f64', length: 2 * S.W, role: 'scratch' },
      bandSums: { type: 'f64', length: S.band * S.bandUnits * BAND_SUMS, role: 'state' },
      // The batch laid out: each row's pass row (−1: none), how many windows are laid of it, which, their values, and these on the
      // products' grid.
      laidRow: { type: 'i32', length: S.laid, role: 'state' },
      laidCount: { type: 'i32', length: S.laid, role: 'state' },
      laidPlaces: { type: 'i32', length: S.laid * S.W, role: 'state' },
      laidValues: { type: 'f32', length: S.laid * S.W, role: 'state' },
      laidFactors: { type: 'f32', length: gram * S.laid * S.W, role: 'state' },
      gramTiles: { type: 'f64', length: gram * GRAM_TILES * S.tileMost, role: 'state', ...(gram === 1 ? { owned: { by: GRAM_TILES, row: S.tileMost } } : {}) },
      wholeRows: { type: 'i32', length: gram * FULL_ROWS, role: 'scratch' },
      groupSums: { type: 'f64', length: GROUP_TILES * S.groupWindows * S.groups, role: 'state', owned: { by: GROUP_TILES, row: S.groupWindows * S.groups } },
      ...gramKrylovBuffers(S),
      onComponents: { type: 'f64', length: S.k, role: 'scratch' },
      heldRow: { type: 'f32', length: S.permuted * S.cells * Math.max(S.armCount, S.k, 1), role: 'scratch' },
      moved: { type: 'u8', length: S.permuted * S.cells * S.n, role: 'scratch' },
      // Rows are written by pass row, and put at the scope's once every one is.
      score: { type: 'f32', length: S.cells * S.n, role: 'output' },
      arms: { type: 'f32', length: S.cells * S.n * S.armCount, role: 'output' },
      armOf: { type: 'i32', length: S.armCount, role: 'output' },
      components: { type: 'f32', length: S.n * S.k, role: 'output' },
      windowChromosome: { type: 'i32', length: S.W, role: 'output' },
      windowArm: { type: 'i32', length: S.W, role: 'output' },
      windowGenes: { type: 'i32', length: S.W, role: 'output' },
      windowStart: { type: 'f64', length: S.W, role: 'output' },
      windowEnd: { type: 'f64', length: S.W, role: 'output' },
      groupMeans: { type: 'f64', length: S.W * S.groups, role: 'output' },
      groupCells: { type: 'i32', length: S.groups, role: 'output' },
    };
  },

  phases: {
    factors: FACTORS_PHASE,
    values: VALUES_PHASE,
    // The windows of the genes kept, and each gene's bounds. Answers the genes, the windows, the chromosomes, the arms, the
    // normal cells, and the values not finite and below 0.
    layout: {
      units: () => 1,
      scratch: ['keptGenes', 'armOfWindow', 'armSums'],
      partial: 7,
      sends: (S, b) => b.firstWindow + b.pastWindow + b.placeIn + b.lo + b.hi + b.atZero + b.windowBase + b.windowTotal + b.armAt + b.armWindows
        + b.armOf + b.windowChromosome + b.windowArm + b.windowGenes + b.windowStart + b.windowEnd + b.cellsOfGroup + b.groupCells,
      writes: (S, a, u, P, into) => {
        for (let at = 0; at < LAID_BY_GENE.length; at++) into.write(LAID_BY_GENE[at], 0, S.G);
        for (let at = 0; at < LAID_BY_WINDOW.length; at++) into.write(LAID_BY_WINDOW[at], 0, S.W);
        into.write('armWindows', 0, S.armCount);
        into.write('armOf', 0, S.armCount);
        into.write('cellsOfGroup', 0, S.groups);
        into.write('groupCells', 0, S.groups);
      },
      run(c) {
        const { S, v } = c;
        const { genes, sum, raised, size, order, chromosome, keptGenes, armOfWindow, lo, hi, atZero } = v;
        let cells = 0;
        let normal = 0;
        for (let type = 0; type < S.types; type++) {
          cells += size[type];
          if (type < S.normals) normal += size[type];
        }
        let kept = 0;
        for (let at = 0; at < S.K; at++) {
          const row = order[at] * S.types;
          let expressed = 0;
          for (let type = 0; type < S.types; type++) expressed += raised[row + type];
          if (expressed / cells < c.params.least) continue;
          let least = Infinity;
          let greatest = -Infinity;
          for (let type = 0; type < S.normals; type++) {
            if (size[type] === 0) continue;
            const mean = Math.fround(sum[row + type] / size[type]);
            if (mean < least) least = mean;
            if (mean > greatest) greatest = mean;
          }
          const gene = genes[order[at]];
          lo[gene] = least;
          hi[gene] = greatest;
          atZero[gene] = changeOf(0, least, greatest, c.params.most);
          keptGenes[kept++] = at;
        }
        let windows = 0;
        let chromosomes = 0;
        for (let from = 0, to = 0; from < kept; from = to) {
          while (to < kept && chromosome[keptGenes[to]] === chromosome[keptGenes[from]]) to++;
          chromosomes++;
          windows = layChromosome(S, v, from, to, windows);
        }
        let arms = 0;
        for (let arm = 0; arm < S.armCount; arm++) {
          let of = 0;
          for (let w = 0; w < windows; w++) {
            if (armOfWindow[w] !== arm) continue;
            v.armAt[w] = arms;
            of++;
          }
          if (of === 0) continue;
          v.armOf[arms] = arm;
          v.armWindows[arms++] = of;
        }
        for (let cell = 0; cell < S.n; cell++) if (v.groupCodes[cell] >= 0) v.cellsOfGroup[v.groupCodes[cell]]++;
        for (let group = 0; group < S.groups; group++) v.groupCells[group] = v.cellsOfGroup[group];
        c.part[0] = kept;
        c.part[1] = windows;
        c.part[2] = chromosomes;
        c.part[3] = arms;
        c.part[4] = normal;
        c.part[5] = v.facts[TYPE_FACTS.indexOf('nonFinite')];
        c.part[6] = v.facts[TYPE_FACTS.indexOf('negative')];
      },
    },

    // By cells: the normal cells of the block's u-th grain into the band's sums.
    bandRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['rowSums', 'own'],
      sends: (S, b) => b.bandSums,
      writes: (S, a, u, P, into) => into.write('bandSums', u * BAND_SUMS, (u + 1) * BAND_SUMS),
      run(c, u, a) {
        const { S, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        for (let row = grainFirst(S, grain); row < grainEnd(S, grain); row++) {
          if (!isNormal(S, v, scopeRowOf(S, v.scopeRow, row))) continue;
          rowOfCells(c, row, a[WINDOWS]);
          addToBand(c, v.rowSums, 0, a[WINDOWS], u * BAND_SUMS);
        }
      },
    },
    // By cells: batch a[1] of the block's cells, the next grain of each unit's run of them, each kept and laid out.
    keepRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation !== BY_CELLS) return;
        const j = blockOf(S, a[0]);
        const from = runFirst(S, P.X, j, u);
        const to = runFirst(S, P.X, j, u + 1);
        if (to > from) into.majors(grainFirst(S, from), grainEnd(S, to - 1));
      },
      units: S => S.batchUnits,
      scratch: ['rowSums', 'own', 'armSums'],
      sends: S => laidBytes(S) + S.laid * S.cells * 4 * (1 + S.armCount),
      writes: (S, a, u, P, into) => {
        writeLaid(into, S, u * (S.laid / S.batchUnits), (u + 1) * (S.laid / S.batchUnits));
        const grain = batchGrain(S, a, u, P);
        if (grain >= 0 && S.cells === 1) writeKept(into, grainFirst(S, grain), grainEnd(S, grain), a[ARMS]);
      },
      run(c, u, a) {
        const { S, v } = c;
        const windows = a[WINDOWS];
        const each = S.laid / S.batchUnits;
        const grid = productGrid(S.n, 2 * c.params.most);
        const grain = batchGrain(S, a, u, c.streams);
        const first = grain < 0 ? 0 : grainFirst(S, grain);
        const end = grain < 0 ? 0 : grainEnd(S, grain);
        for (let k = 0; k < each; k++) {
          const row = first + k;
          if (row >= end) {
            v.laidRow[u * each + k] = -1;
            continue;
          }
          rowOfCells(c, row, windows);
          if (S.band === 1) quieten(v.rowSums, 0, windows, a[CENTRE], a[WIDTH]);
          if (S.cells === 1) keepCell(S, v, v.rowSums, 0, windows, a[ARMS], row);
          layRow(S, v, v.rowSums, 0, windows, u * each + k, row, grid);
        }
      },
    },
    // By cells: the cells of the block's u-th grain on the components.
    projectRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['rowSums', 'own', 'onComponents'],
      sends: S => 4 * S.k * Math.min(S.n, S.blockMajors),
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write('components', grainFirst(S, grain) * S.k, grainEnd(S, grain) * S.k);
      },
      run(c, u, a) {
        const { S, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        for (let row = grainFirst(S, grain); row < grainEnd(S, grain); row++) {
          rowOfCells(c, row, a[WINDOWS]);
          if (S.band === 1) quieten(v.rowSums, 0, a[WINDOWS], a[CENTRE], a[WIDTH]);
          projectCell(S, v, v.rowSums, 0, a[WINDOWS], row);
        }
      },
    },

    // By genes: row unit u adds the block's entries of its cells of part a[1] to their windows.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['sums'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => writeSums(into, S, u),
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, sums, firstWindow, pastWindow } = v;
        const first = partFirst(S, u, a[1]);
        const end = partEnd(S, u, a[1]);
        const base = u * S.partRows * S.W - c.from.sums;
        if (blockOf(S, a[0]) === 0) sums.fill(0, base, base + (end - first) * S.W);
        for (let gene = head[0]; gene < head[1]; gene++) {
          if (firstWindow[gene] >= pastWindow[gene]) continue;
          const past = ptr[gene - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[gene - head[0]], past, first); e < past && minor[e] < end; e++) {
            addEntry(c, sums, base + (minor[e] - first) * S.W, gene, val[e]);
          }
        }
      },
    },
    // By genes: the cells of part a[0] centred, and with a[1] the normal ones of them into the band's sums.
    centre: {
      owns: ['sums'],
      units: S => S.rowUnits,
      scratch: ['own'],
      sends: (S, b) => b.bandSums,
      writes: (S, a, u, P, into) => {
        writeSums(into, S, u);
        if (a[1] === 1) into.write('bandSums', u * BAND_SUMS, (u + 1) * BAND_SUMS);
      },
      run(c, u, a) {
        const { S, v } = c;
        const windows = a[WINDOWS];
        const end = partEnd(S, u, a[0]);
        for (let row = partFirst(S, u, a[0]); row < end; row++) {
          const at = partPlace(S, u, a[0], row) * S.W - c.from.sums;
          centreRow(v.sums, at, windows, v.windowBase, v.windowTotal, v.own);
          if (a[1] === 1 && isNormal(S, v, scopeRowOf(S, v.scopeRow, row))) addToBand(c, v.sums, at, windows, u * BAND_SUMS);
        }
      },
    },
    // By genes: the cells of part a[0] through the band, and with a[1] kept.
    keep: {
      owns: ['sums'],
      units: S => S.rowUnits,
      scratch: ['armSums'],
      sends: S => S.cells * 4 * (1 + S.armCount) * Math.min(S.n, S.rowUnits * S.partRows),
      writes: (S, a, u, P, into) => {
        writeSums(into, S, u);
        if (a[1] === 1) writeKept(into, partFirst(S, u, a[0]), partEnd(S, u, a[0]), a[ARMS]);
      },
      run(c, u, a) {
        const { S, v } = c;
        const end = partEnd(S, u, a[0]);
        for (let row = partFirst(S, u, a[0]); row < end; row++) {
          const at = partPlace(S, u, a[0], row) * S.W - c.from.sums;
          if (S.band === 1) quieten(v.sums, at, a[WINDOWS], a[CENTRE], a[WIDTH]);
          if (a[1] === 1) keepCell(S, v, v.sums, at, a[WINDOWS], a[ARMS], row);
        }
      },
    },
    // By genes: batch a[1] of part a[0], a few cells of every row unit, laid out.
    lay: {
      owns: ['sums'],
      units: S => S.rowUnits,
      scratch: [],
      sends: laidBytes,
      writes: (S, a, u, P, into) => writeLaid(into, S, u * S.layRows, (u + 1) * S.layRows),
      run(c, u, a) {
        const { S, v } = c;
        const first = layFirst(S, a, u);
        const end = layEnd(S, a, u);
        const grid = productGrid(S.n, 2 * c.params.most);
        for (let k = 0; k < S.layRows; k++) {
          const row = first + k;
          if (row < end) layRow(S, v, v.sums, partPlace(S, u, a[0], row) * S.W - c.from.sums, a[WINDOWS], u * S.layRows + k, row, grid);
          else v.laidRow[u * S.layRows + k] = -1;
        }
      },
    },
    // By genes: the cells of part a[0] on the components.
    project: {
      owns: ['sums'],
      units: S => S.rowUnits,
      scratch: ['onComponents'],
      sends: S => 4 * S.k * Math.min(S.n, S.rowUnits * S.partRows),
      writes: (S, a, u, P, into) => into.write('components', partFirst(S, u, a[0]) * S.k, partEnd(S, u, a[0]) * S.k),
      run(c, u, a) {
        const { S, v } = c;
        const end = partEnd(S, u, a[0]);
        for (let row = partFirst(S, u, a[0]); row < end; row++) {
          projectCell(S, v, v.sums, partPlace(S, u, a[0], row) * S.W - c.from.sums, a[WINDOWS], row);
        }
      },
    },

    // The band: the normal cells' mean, and a number of their mean standard deviation. a[0]: the windows, a[1]: the cells.
    foldBand: {
      units: () => 1,
      scratch: [],
      partial: 2,
      sends: () => 0,
      writes: () => {},
      run(c, u, a) {
        const { S, v } = c;
        let sum = 0;
        let spread = 0;
        for (let unit = 0; unit < S.bandUnits; unit++) {
          sum += v.bandSums[unit * BAND_SUMS];
          spread += v.bandSums[unit * BAND_SUMS + 1];
        }
        c.part[0] = sum / (a[1] * a[0]);
        c.part[1] = (c.params.quiet * spread) / a[1];
      },
    },
    // The batch's cells into the Gram matrix, a tile of its rows a unit. a[0]: the windows. Answers what they cost in additions to its
    // numbers, by the cells alone: how the last whole rows of a batch are added is the batch's.
    gram: {
      owns: ['gramTiles'],
      units: () => GRAM_TILES,
      scratch: ['wholeRows'],
      partial: 1,
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('gramTiles', u * S.tileMost, (u + 1) * S.tileMost),
      run(c, u, a) {
        const { S, v } = c;
        const { laidRow, laidCount, laidPlaces, laidFactors, gramTiles, wholeRows } = v;
        const windows = a[0];
        const low = gramCut(windows, u);
        const high = gramCut(windows, u + 1);
        if (low >= high) return;
        const base = u * S.tileMost - c.from.gramTiles - packedAt(windows, low);
        let added = 0;
        const addRow = (from, past) => {
          for (let x = firstAtOrAfter(laidPlaces, from, past, low); x < past; x++) {
            const i = laidPlaces[x];
            if (i >= high) break;
            const value = laidFactors[x];
            const line = base + packedAt(windows, i) - i;
            for (let y = x; y < past; y++) gramTiles[line + laidPlaces[y]] += value * laidFactors[y];
            added += past - x;
          }
        };
        const costOfWhole = (packedAt(windows, high) - packedAt(windows, low)) / FULL_ROWS;
        let costOfWholes = 0;
        let whole = 0;
        for (let k = 0; k < S.laid; k++) {
          if (laidRow[k] < 0) continue;
          if (laidCount[k] < windows) {
            addRow(k * S.W, k * S.W + laidCount[k]);
            continue;
          }
          wholeRows[whole++] = k * S.W;
          costOfWholes += costOfWhole;
          if (whole < FULL_ROWS) continue;
          addWholeRows(gramTiles, base, laidFactors, windows, low, high, wholeRows[0], wholeRows[1], wholeRows[2], wholeRows[3]);
          whole = 0;
        }
        c.part[0] = added + costOfWholes;
        while (whole > 0) {
          whole--;
          addRow(wholeRows[whole], wholeRows[whole] + windows);
        }
      },
    },
    // The batch's cells into their groups' sums, a run of the windows a unit. a[0]: the windows.
    groups: {
      owns: ['groupSums'],
      units: () => GROUP_TILES,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('groupSums', u * S.groupWindows * S.groups, (u + 1) * S.groupWindows * S.groups),
      run(c, u, a) {
        const { S, v } = c;
        const { laidRow, laidCount, laidPlaces, laidValues, groupSums, groupCodes } = v;
        const low = groupCut(S, a[0], u);
        const high = groupCut(S, a[0], u + 1);
        if (low >= high) return;
        const grid = sumGrid(S.n, 2 * c.params.most);
        const base = (u * S.groupWindows - low) * S.groups - c.from.groupSums;
        for (let k = 0; k < S.laid; k++) {
          if (laidRow[k] < 0) continue;
          const group = groupCodes[scopeRowOf(S, v.scopeRow, laidRow[k])];
          if (group < 0) continue;
          const end = k * S.W + laidCount[k];
          for (let y = firstAtOrAfter(laidPlaces, k * S.W, end, low); y < end && laidPlaces[y] < high; y++) {
            groupSums[base + laidPlaces[y] * S.groups + group] += onGrid(laidValues[y], grid);
          }
        }
      },
    },
    // Each tile of the Gram matrix where every worker reads it. a[0]: the windows.
    gramWhole: {
      owns: ['gramTiles'],
      units: () => GRAM_TILES,
      scratch: [],
      sends: (S, b) => b.gram,
      writes: (S, a, u, P, into) => into.write('gram', packedAt(a[0], gramCut(a[0], u)), packedAt(a[0], gramCut(a[0], u + 1))),
      run(c, u, a) {
        const { gram, gramTiles } = c.v;
        const from = packedAt(a[0], gramCut(a[0], u));
        const to = packedAt(a[0], gramCut(a[0], u + 1));
        const base = u * c.S.tileMost - c.from.gramTiles;
        for (let at = from; at < to; at++) gram[at] = gramTiles[base + at - from];
      },
    },
    // Each group's means of the windows of a tile. a[0]: the windows.
    groupsWhole: {
      owns: ['groupSums'],
      units: () => GROUP_TILES,
      scratch: [],
      sends: (S, b) => b.groupMeans,
      writes: (S, a, u, P, into) => into.write('groupMeans', groupCut(S, a[0], u) * S.groups, groupCut(S, a[0], u + 1) * S.groups),
      run(c, u, a) {
        const { S, v } = c;
        const low = groupCut(S, a[0], u);
        const base = (u * S.groupWindows - low) * S.groups - c.from.groupSums;
        for (let w = low; w < groupCut(S, a[0], u + 1); w++) {
          for (let g = 0; g < S.groups; g++) {
            const cells = v.cellsOfGroup[g];
            v.groupMeans[w * S.groups + g] = cells === 0 ? NaN : v.groupSums[base + w * S.groups + g] / cells;
          }
        }
      },
    },
    ...GRAM_KRYLOV_PHASES,
    // Pass rows to scope rows, where they differ. a[0]: the arms.
    place: {
      units: () => 1,
      scratch: ['heldRow', 'moved'],
      sends: () => 0,
      writes: 'scattered',
      run(c, u, a) {
        const { S, v } = c;
        placeRows(S, v.scopeRow, v.score, 1, v.heldRow, v.moved);
        placeRows(S, v.scopeRow, v.arms, a[0], v.heldRow, v.moved);
        if (S.k > 0) placeRows(S, v.scopeRow, v.components, S.k, v.heldRow, v.moved);
      },
    },
  },

  *plan(S, params, P) {
    if (S.normalize === 1) yield ['factors'];
    const [genes, windows, chromosomes, arms, normal, nonFinite, negative] = yield ['layout'];
    if (nonFinite > 0) throw new KernelRefusal('matrix-not-finite', { count: nonFinite });
    if (negative > 0) throw new KernelRefusal('copy-number-negative', { count: negative });
    if (normal === 0) throw new KernelRefusal('copy-number-no-normal', { cells: S.n });
    if (windows === 0) throw new KernelRefusal('copy-number-no-gene', { genes: S.K });
    const byCells = S.orientation === BY_CELLS;
    let centre = 0;
    let width = 0;
    let traversal = 0;
    /** The part whose windows are in memory, by genes, and whether the band is out of them. */
    let held = -1;
    /** One traversal of the blocks, `each` handed the block as the plan numbers it. */
    function* through(each) {
      for (let j = 0; j < S.blocks; j++) {
        const block = traversal * S.blocks + j;
        if (valuesDue(S, block)) yield ['values', block];
        yield* each(block);
      }
      traversal++;
    }
    /** By genes: the windows of part `part` in memory, centred. */
    function* load(part, band) {
      if (part === held) return;
      yield* through(function* (block) {
        yield ['cells', block, part];
      });
      yield ['centre', part, band, windows];
      held = part;
    }
    /** What the cells cost the Gram matrix, in additions to its numbers. */
    let additions = 0;
    /** The batch laid out, added up. */
    function* added() {
      if (S.k > 0) additions += (yield ['gram', windows])[0];
      yield ['groups', windows];
    }
    if (S.band === 1) {
      if (byCells) {
        yield* through(function* (block) {
          yield ['bandRows', block, 0, windows];
        });
      } else {
        for (let part = 0; part < S.parts; part++) yield* load(part, 1);
      }
      const band = yield ['foldBand', windows, normal];
      centre = band[0];
      width = band[1];
    }
    if (byCells) {
      yield* through(function* (block) {
        const j = blockOf(S, block);
        for (let batch = 0; batch * BATCH_GRAINS < P.X.cuts[j + 1] - P.X.cuts[j]; batch++) {
          yield ['keepRows', block, batch, windows, arms, centre, width];
          yield* added();
        }
      });
    } else {
      for (let part = S.parts - 1; part >= 0; part--) {
        yield* load(part, 0);
        yield ['keep', part, S.cells, windows, arms, centre, width];
        for (let batch = 0; batch < S.batches; batch++) {
          yield ['lay', part, batch, windows];
          yield* added();
        }
      }
    }
    yield ['groupsWhole', windows];
    let rank = 0;
    if (S.k > 0) {
      yield ['gramWhole', windows];
      rank = yield* gramKrylovPlan(S, windows);
      if (byCells) {
        yield* through(function* (block) {
          yield ['projectRows', block, 0, windows, arms, centre, width];
        });
      } else {
        for (let part = 0; part < S.parts; part++) {
          const kept = part === held;
          yield* load(part, 0);
          if (!kept) yield ['keep', part, 0, windows, arms, centre, width];
          yield ['project', part, 0, windows];
        }
      }
    }
    if (S.permuted === 1 && S.cells === 1) yield ['place', arms];
    return {
      summary: { cells: S.n, genes, windows, chromosomes, arms, normal, centre, width, components: rank, additions: Math.ceil(additions) },
      lengths: {
        arms: S.cells * S.n * arms, armOf: arms, windowChromosome: windows, windowArm: windows, windowGenes: windows, windowStart: windows, windowEnd: windows,
        groupMeans: windows * S.groups,
      },
    };
  },

  // In additions to a sum: an entry in every window of its gene, a window of a cell through its median, its band and what
  // is kept of it. Of the Gram matrix, one a pair of windows for every `FULL_ROWS` cells, which a cell quiet in half of
  // its windows makes by itself at most; most cells are quiet in most of them.
  work: (S, params, done) => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const byGenes = 1 - byCells;
    const later = S.k > 0 ? 1 : 0;
    const traversals = traversalsOf(S);
    const placed = Math.ceil((S.entries * S.K) / Math.max(1, S.G));
    const made = placed * (ENTRY_READ + Math.ceil(S.window / S.step)) + S.n * S.W * WINDOW_CENTRED;
    // By genes each cell is made once a time through, but the part held at a turn.
    const loads = traversals / S.parts;
    const kept = S.n * S.W * WINDOW_KEPT;
    const loud = S.band === 1 ? LOUD : 1;
    const batches = byCells === 1 ? S.blocks * S.batches : S.parts * S.batches;
    // A batch's last whole rows are added one by one.
    const full = (Math.ceil(S.n / FULL_ROWS) + (FULL_ROWS - 1) * batches) * packedAt(S.W, S.W);
    return [
      factorsWork(S),
      valuesWork(S, traversals),
      { phase: 'layout', count: S.K * (S.types + Math.ceil(S.window / S.step)) + S.n, calls: 1 },
      { phase: 'bandRows', count: byCells * S.band * made, calls: byCells * S.band * S.blocks },
      { phase: 'keepRows', count: byCells * (made + kept), calls: byCells * batches },
      { phase: 'projectRows', count: byCells * later * (made + kept + S.n * S.W * S.k * loud), calls: byCells * later * S.blocks },
      { phase: 'cells', count: byGenes * loads * placed * (ENTRY_READ + Math.ceil(S.window / S.step)), calls: byGenes * traversals * S.blocks },
      { phase: 'centre', count: byGenes * loads * S.n * S.W * WINDOW_CENTRED, calls: byGenes * traversals },
      { phase: 'keep', count: byGenes * (1 + later) * kept, calls: byGenes * (1 + later) * S.parts },
      { phase: 'lay', count: byGenes * S.n * S.W, calls: byGenes * batches },
      { phase: 'project', count: byGenes * later * S.n * S.W * (1 + S.k * loud), calls: byGenes * later * S.parts },
      { phase: 'foldBand', count: S.band * S.bandUnits, calls: S.band },
      done === undefined
        ? { phase: 'gram', count: later * full, calls: later * batches, atMost: true, expected: later * (S.band === 1 ? S.n * packedAt(S.W, S.W) * loud * loud : full) }
        : { phase: 'gram', count: done.additions, calls: later * batches },
      { phase: 'groups', count: S.n * S.W, calls: batches },
      { phase: 'gramWhole', count: later * packedAt(S.W, S.W), calls: later },
      { phase: 'groupsWhole', count: S.W * S.groups, calls: 1 },
      ...gramKrylovWork(S),
      { phase: 'place', count: S.permuted * S.cells * S.n * (1 + S.armCount + S.k), calls: S.permuted * S.cells },
    ];
  },

  rates: {
    shared: {
      factors: 75, values: 75, layout: 40, bandRows: 2, keepRows: 3, projectRows: 2.2, cells: 12, centre: 2.1, keep: 1, lay: 12, project: 1.5, foldBand: 200,
      gram: 3.3, groups: 2, gramWhole: 15, groupsWhole: 400, krylovStart: 250, krylovProduct: 2, krylovProject: 1.9, krylovFold: 3.2, krylovApply: 1.9,
      krylovRitz: 2.6, krylovLoadings: 4, krylovSigns: 35, place: 8,
    },
    handed: {
      factors: 250, values: 115, layout: 45, bandRows: 2.5, keepRows: 5, projectRows: 3, cells: 15, centre: 2.2, keep: 1.2, lay: 32, project: 2.3, foldBand: 300,
      gram: 4.3, groups: 4, gramWhole: 40, groupsWhole: 800, krylovStart: 450, krylovProduct: 2.2, krylovProject: 2.7, krylovFold: 5.5, krylovApply: 2.7,
      krylovRitz: 2.6, krylovLoadings: 5, krylovSigns: 40, place: 8,
    },
  },

  examples: [
    {
      name: 'normalised logged values, permuted, cells in parts, components, a group of no cell',
      params: {
        types: 4, normals: 3, groups: 4, armCount: 5, window: 6, step: 2, windows: 8, least: 0, most: 3, quiet: 1.5, components: 3, cells: true,
        room: 3000, values: 'normalized_log1p', targetSum: 50,
      },
      inputs: rng => exampleGenome(rng, { rows: 170, genes: 28, permuted: true, normalized: true, slotEntries: 900 }),
    },
    {
      name: 'stored values, no quiet band, genes too low left out, every window its own arm\'s',
      params: {
        types: 4, normals: 3, groups: 4, armCount: 5, window: 5, step: 1, windows: 16, least: 1.2, most: 2.5, quiet: 0, components: 4, cells: true,
        room: 1e6, values: 'stored',
      },
      inputs: rng => exampleGenome(rng, { rows: 90, genes: 28, permuted: false, slotEntries: 500 }),
    },
    {
      name: 'the groups\' means alone, a chromosome a window',
      params: {
        types: 4, normals: 3, groups: 4, armCount: 5, window: 100, step: 10, windows: 3, least: 0, most: 3, quiet: 1, components: 3, cells: false,
        room: 1000, values: 'stored',
      },
      inputs: rng => exampleGenome(rng, { rows: 130, genes: 28, permuted: true, slotEntries: 700 }),
    },
    {
      name: 'more cells than a batch: by cells, a block of two batches and one of a part of one',
      params: {
        types: 4, normals: 3, groups: 4, armCount: 5, window: 6, step: 3, windows: 6, least: 0, most: 3, quiet: 1, components: 2, cells: true,
        room: 1e6, values: 'stored',
      },
      inputs: rng => exampleGenome(rng, { rows: BATCH_ROWS + 400, genes: 16, permuted: true, slotEntries: 7 * BATCH_ROWS }),
    },
  ],
});

/**
 * Example inputs: `genes` genes, every seventh of no place, on three
 * chromosomes of two, two and one arms; cells of three normal types and
 * another, some of no type, and in four groups the last of which is empty.
 */
function exampleGenome(rng, { rows, genes, permuted, normalized = false, slotEntries }) {
  const matrix = exampleCounts(rng, { rows, genes, density: 0.45, real: true, dropGenes: [3] });
  const scope = permuted ? Int32Array.from({ length: rows }, (_, row) => (row * 37) % rows) : null;
  const placed = Array.from({ length: genes }, (_, gene) => gene).filter(gene => gene % 7 !== 6);
  const order = Int32Array.from(placed, (_, at) => (at * 11) % placed.length);
  const armOf = place => Math.floor((place * 5) / placed.length);
  const types = 4;
  const codes = Int32Array.from({ length: rows }, (_, cell) => (cell % 13 === 5 ? -1 : (cell * 7) % types));
  const sum = Float64Array.from({ length: placed.length * types }, () => 40 + 60 * rng.unit());
  return {
    X: streamOfMatrix(matrix, { ...(scope === null ? {} : { scope }), slotEntries, unitEntries: Math.ceil(slotEntries / 5) }),
    scopeRow: scope === null ? new Uint32Array(0) : passOrderOf(scope).scopeRow,
    totals: normalized ? Float64Array.from({ length: rows }, (_, row) => 30 + (row % 9)) : new Float64Array(0),
    genes: Int32Array.from(placed),
    sum,
    raised: sum.map(value => value * (0.5 + 1.5 * rng.unit())),
    facts: new Float64Array(TYPE_FACTS.length),
    size: Int32Array.from({ length: types }, (_, type) => codes.filter(code => code === type).length),
    order,
    chromosome: Int32Array.from(order, (_, place) => Math.floor(armOf(place) / 2)),
    arm: Int32Array.from(order, (_, place) => armOf(place)),
    start: Float64Array.from(order, (_, place) => 1000 * place),
    end: Float64Array.from(order, (_, place) => 1000 * place + 100 + 3000 * rng.unit()),
    codes,
    typeOfCode: Int32Array.of(0, 1, 2, 3),
    groupCodes: Int32Array.from({ length: rows }, (_, cell) => (cell % 17 === 2 ? -1 : (cell * 5) % 3)),
  };
}
