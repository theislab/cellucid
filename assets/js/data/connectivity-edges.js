/**
 * A neighbor graph (`obsp`, dense or CSR/CSC) checked and turned into what
 * reads it.
 *
 * One check (`createGraphCheck`) walks a graph's lines as they arrive:
 * bounds, lines sorted where they do not ascend, no duplicate coordinate,
 * finite non-negative weights, exact symmetry of topology and weight. What
 * it leaves is the graph's upper triangle with exact weights
 * (`GraphTriangle`), and two finishers read that:
 *
 * - `strengthsOf`: the `ConnectivityEdges` payload the reader worker hands
 *   to the page -- the forward adjacency of the unique undirected edges
 *   (each edge once, at its smaller cell) with each edge's drawing strength.
 *   Which edges a pane shows, and in what order, is computed from it
 *   (rendering/connectivity-edge-selection.js); a cell's whole neighbor
 *   list (the k-NN tool's) is read from the file by row
 *   (`getConnectivityRows`).
 * - `symmetricCsrInto`: the graph in rows for a computation (`indptr`,
 *   `indices`, `data`: both directions, partners ascending, float32
 *   weights), written a piece at a time in ascending order, so neither the
 *   graph nor its rows are ever held whole beside the triangle.
 *
 * A directed graph (a neighbors result's `distances`: each cell to its
 * nearest cells) has no triangle: `directedCsrFromLines` checks each entry
 * as the symmetric check does but for symmetry, and hands it to a
 * computation in rows as it is stored, a stored zero included (a neighbor
 * at no distance).
 *
 * Gene-expression columns are read by `data/anndata/matrix-access.js`, not
 * here.
 *
 * @module data/connectivity-edges
 */

import { yieldToMacrotask } from '../utils/yield-macrotask.js';
import { allocateTypedArray, copyTypedArray } from '../utils/large-arrays.js';
import { memoryAllowanceBytes, setWorkingSet } from './memory-budget.js';
import { formatBytes, formatCountOf } from '../utils/format-units.js';
import { ContractError } from '../utils/errors.js';

/**
 * Stored entries a graph's extraction walks between yields to the reader's
 * other work (a scheduling choice: about a millisecond of walking).
 */
const CONNECTIVITY_STEP_ENTRIES = 1 << 18;

/**
 * The edges of one neighbor graph as the reader worker hands them to the
 * page: everything the page needs, computed beside the matrix, so the page
 * neither walks nor checks the graph again. An edge is a unique undirected
 * pair `source < destination`; edge `e` is the e-th in source, then
 * destination order (the upper triangle in row order). 8 bytes an edge and 4
 * a cell (a k = 15 graph of 50M cells: 350M edges, 3.0 GB).
 *
 * - `forwardOffsets` (`nCells + 1`): cell `c`'s edges are `forwardOffsets[c]
 *   .. forwardOffsets[c + 1]` (its forward neighbors: the cells above it it
 *   is joined to).
 * - `partners` (at least `nEdges`): edge `e`'s destination, ascending within
 *   each cell's edges.
 * - `strengths` (at least `nEdges`): edge `e`'s `float32` relative strength
 *   `Math.fround(weight / maxWeight)` (WebGL2 attributes are single
 *   precision), the smallest normal float32 where that ratio underflows.
 *   Nothing in the app reads a graph's absolute weights, so they do not
 *   cross to the page; `maxWeight` does.
 * - `maxNeighbors`: the largest degree.
 *
 * `partners` and `strengths` are sized by the stored entries before the
 * walk (a symmetric graph has at most half of them as edges), so a graph
 * that stores its diagonal (Seurat's) or explicit zeros keeps their unused
 * share past `nEdges` (never written, so never resident); one with at most
 * half that many edges (a subsample's induced subgraph) is copied to its
 * exact size.
 *
 * @typedef {Object} ConnectivityEdges
 * @property {Uint32Array} forwardOffsets
 * @property {Uint32Array} partners
 * @property {Float32Array} strengths
 * @property {number} maxWeight
 * @property {number} nCells
 * @property {number} nEdges
 * @property {number} maxNeighbors
 */

/**
 * One stored weight, checked: a finite, non-negative number.
 *
 * @param {*} value
 * @param {string} label - Names the matrix in the refusal
 * @returns {number}
 */
function connectivityWeight(value, label) {
  if (typeof value !== 'number') {
    throw new ContractError('connectivity-weights-numeric',
      `${label} must contain only real numeric weights`
    );
  }
  if (!Number.isFinite(value)) {
    throw Object.assign(new Error('Connectivity weights must all be finite'), { code: 'connectivity-weights-finite' });
  }
  if (value < 0) {
    throw Object.assign(new Error('Connectivity weights must all be non-negative'), { code: 'connectivity-weights-negative' });
  }
  return value;
}

function connectivityAsymmetry() {
  return Object.assign(new Error('Connectivity matrix topology and weights must be exactly symmetric'), { code: 'connectivity-not-symmetric' });
}

/** Edge positions are uint32 (the offsets are Uint32Array). */
function requireEdgeCount(count) {
  if (count > 0xffff_ffff) {
    throw Object.assign(new RangeError('Connectivity edges exceed the uint32 edge positions of the renderer'), { code: 'connectivity-edges-too-many' });
  }
  return count;
}

/**
 * The smallest strength an edge is drawn with: the smallest normal float32.
 * An edge whose weight is so much smaller than the strongest one that its
 * ratio underflows float32 is still an edge, drawn as the faintest (a
 * subnormal could be flushed to zero by the GPU).
 */
const FAINTEST_STRENGTH = 2 ** -126;

/**
 * The edge list of one connectivity matrix held in memory, or null for an
 * absent matrix (a graph a computation made, `app/compute/pushes.js`). The
 * matrix is checked and walked by `extractConnectivityEdges`.
 *
 * @param {Object|null} conn - `{format, shape, indptr, indices, data}`, or `{format: 'dense', shape, data}`
 * @param {number} nCells
 * @returns {Promise<ConnectivityEdges|null>}
 */
export async function connectivityEdgesOf(conn, nCells) {
  if (conn === null) return null;
  if (!conn || typeof conn !== 'object' || Array.isArray(conn)) {
    throw new ContractError('connectivity-loader-answer',
      'Connectivity loader must return an exact null absence or one matrix object'
    );
  }
  // The walk yields every `CONNECTIVITY_STEP_ENTRIES` entries, so a gene or
  // field read asked for meanwhile never waits for the whole graph.
  return drain(connectivityEdgeSteps(conn, nCells));
}

/** Run a generator of steps to its end, yielding to other work between steps (`pause()` awaited). */
async function drain(walk, pause = yieldToMacrotask) {
  for (;;) {
    const step = walk.next();
    if (step.done) return step.value;
    await pause();
  }
}

/**
 * A graph read line by line, as a reader streams it (`anndata/graph-lines.js`):
 * `slabs` yields runs of consecutive lines (rows of a CSR matrix, columns
 * of a CSC one: a symmetric matrix is its own transpose) in order, each
 * `{start, end, pointers, indices, data}` with `pointers` (`end - start + 1`
 * entries) indexing that slab's own `indices` and `data`.
 *
 * `relabel` (`{positions, nCells, wholeBuildBytes}`), when given, says the lines are not the
 * cells' own order: line `i` (and an index `i`) is cell `positions[i]` of
 * `nCells` (distinct; a cell no line names has no edge). What a
 * subsample's induced subgraph is, read in the stored graph's order (its
 * open cells' rows in stored order, each column its row's rank among them:
 * lines ascending, as the edges are built fastest and checked exactly),
 * when the cells were opened in another order; and a MuData modality's
 * graph in its own rows. The edges are built over the lines, then placed on
 * the cells (`relabelledEdges`).
 *
 * @typedef {Object} ConnectivityLines
 * @property {number} nnz - Stored entries of the lines handed out, at most (the edges are sized by them)
 * @property {ArrayLike<number>} [pointers] - Each line's first entry among all those handed out (one more
 *   than the lines), where the lines know it before any slab is read (a graph as stored; lines none of
 *   whose entries is left out)
 * @property {boolean} float32 - Whether its weights are float32 (else held as float64)
 * @property {{positions: Uint32Array, nCells: number, wholeBuildBytes?: number}|null} [relabel] -
 *   `wholeBuildBytes`: what every stored line's edges take to build (`connectivityEdgeBytes`), which
 *   placing these lines' edges on the cells holds no more than
 * @property {AsyncIterable<ConnectivitySlab>|Iterable<ConnectivitySlab>} slabs - Read with `for await`: a
 *   reader streams them, and lines held in memory (a graph of groups, a dense matrix) are handed as a list
 */

/**
 * @typedef {{start: number, end: number, pointers: ArrayLike<number>, indices: ArrayLike<number>, data: ArrayLike<number>}} ConnectivitySlab
 */

/**
 * The edges of a graph read line by line (`ConnectivityLines`): what the
 * reader worker answers for `obsp[key]`. Only one slab of the stored graph
 * is held at a time, beside the edges being built: a 10M-cell graph's
 * stored arrays (about 2 GB) are never held whole. `run(work)` runs each
 * slab's walk (the reader runs it as foreground work). Lines in another
 * order than the cells' (`relabel`) are built in their own order, then
 * placed on the cells.
 *
 * @param {ConnectivityLines} lines
 * @param {number} nCells
 * @param {{run?: (work: () => Promise<any>) => Promise<any>}} [options]
 * @returns {Promise<ConnectivityEdges>}
 */
export async function connectivityEdgesFromLines(lines, nCells, { run = work => work() } = {}) {
  const relabel = lines.relabel ?? null;
  if (relabel !== null && relabel.nCells !== nCells) throw Object.assign(new Error('Connectivity lines are relabeled onto another count of cells'), { code: 'connectivity-relabel-count' });
  const nLines = relabel === null ? nCells : relabel.positions.length;
  const check = createGraphCheck(nLines, lines.nnz, lines.float32, { relabel, plan: edgeBuildPlan({ nCells: nLines, nnz: lines.nnz, float32: lines.float32, relabelCells: relabel?.nCells ?? null }) });
  try {
    for await (const slab of lines.slabs) await run(() => drain(check.add(slab)));
    const held = { edges: await run(() => drain(checkedEdges(check))) };
    // The built edges are handed over, not kept here: placing them lets each array go as soon as it is read.
    return relabel === null ? held.edges : await run(() => drain(relabelledEdges(held, relabel.positions, relabel.nCells, relabel.wholeBuildBytes ?? 0)));
  } finally {
    check.release();
  }
}

/**
 * Edges built over lines in another order than the cells' (`ConnectivityLines`
 * `relabel`) placed on the cells, exactly as built from the cells' own lines:
 * each edge between lines `r1 < r2` is the edge between cells
 * `positions[r1]` and `positions[r2]`, kept at the smaller with the same
 * strength; a cell's edges, counted as the lines arrived (`cellOffsets`,
 * `createGraphCheck` `relabel`), are numbered after every earlier cell's,
 * placed, and sorted by partner. The built edges are handed over in
 * `held.edges` (and dropped there). Each edge's strength and partner are
 * placed in one walk when the four edge arrays (the lines' and the cells')
 * held at once take no more than every stored line's edges take to build
 * (`wholeBuildBytes`, within the device's allowance), else in two: the
 * strengths placed, each partner made its cell in place as it is met, and
 * the built strengths let go, then the partners, so at most three of the
 * four are held (12 bytes an edge, and 4 a cell twice:
 * `connectivityEdgeBytes` `relabelCells`). Each walk a typed loop of its
 * own (`placeRelabelled`): a closure an edge, or a count after the last
 * line, would make a large share's edges cost more than every cell's
 * (measured: 24_decisions_graph_edges_at_scale.md).
 *
 * @param {{edges: ConnectivityEdges & {cellOffsets: Uint32Array}|null}} held
 * @param {Uint32Array} positions
 * @param {number} nCells
 * @param {number} wholeBuildBytes
 * @param {string} [part] - The working-set part the build is counted under (`createGraphCheck`)
 */
function* relabelledEdges(held, positions, nCells, wholeBuildBytes, part = GRAPH_BUILD_PART) {
  let { forwardOffsets: lineOffsets, partners: linePartners, strengths: lineStrengths } = held.edges;
  const { nEdges, maxWeight, maxNeighbors, cellOffsets: forwardOffsets } = held.edges;
  held.edges = null;
  const nLines = positions.length;
  for (let cell = 0; cell < nCells; cell++) forwardOffsets[cell + 1] += forwardOffsets[cell];
  // Each edge's place among the cells' edges, met in the same order once or twice.
  const together = lineOffsets.byteLength + linePartners.byteLength + lineStrengths.byteLength + 8 * nEdges + forwardOffsets.byteLength + 4 * nCells;
  const once = together <= wholeBuildBytes && together <= memoryAllowanceBytes();
  if (once) setWorkingSet(part, together);
  const strengths = allocateTypedArray(Float32Array, nEdges, 'Connectivity strengths');
  let partners = once ? allocateTypedArray(Uint32Array, nEdges, 'Connectivity edge partners') : null;
  let next = copyTypedArray(Uint32Array, forwardOffsets.subarray(0, nCells), 'Connectivity offsets');
  for (let line = 0; line < nLines;) {
    line = placeRelabelled(positions, lineOffsets, linePartners, next, lineStrengths, strengths, partners, line, nLines);
    yield;
  }
  lineStrengths = null;
  if (!once) {
    partners = allocateTypedArray(Uint32Array, nEdges, 'Connectivity edge partners');
    next = copyTypedArray(Uint32Array, forwardOffsets.subarray(0, nCells), 'Connectivity offsets');
    for (let line = 0; line < nLines;) {
      line = placeRelabelled(positions, lineOffsets, linePartners, next, null, partners, null, line, nLines);
      yield;
    }
  }
  next = null;
  linePartners = null;
  lineOffsets = null;
  // Each cell's edges by partner (partners are distinct within a cell).
  for (let cell = 0; cell < nCells; cell++) {
    sortEdges(partners, strengths, forwardOffsets[cell], forwardOffsets[cell + 1]);
    if ((cell & 0xffff) === 0xffff) yield;
  }
  return { forwardOffsets, partners, strengths, maxWeight, nCells, nEdges, maxNeighbors };
}

/**
 * Line `line`'s edges `[first, end)` (their partners lines) counted at
 * their smaller cell (`cellOffsets[cell + 1]`): a loop of its own.
 */
function countAtCells(positions, partners, cellOffsets, line, first, end) {
  const cell = positions[line];
  for (let edge = first; edge < end; edge++) {
    const other = positions[partners[edge]];
    cellOffsets[(cell < other ? cell : other) + 1]++;
  }
}

/**
 * Lines `[from, …)` of built edges placed at their smaller cell's next slot
 * (`next`), about `CONNECTIVITY_STEP_ENTRIES` edges at a time: with
 * `lineStrengths`, each strength into `out` and each partner made its cell
 * in place (`linePartners[edge] = positions[linePartners[edge]]`), and its
 * larger cell into `partners` too when given; without, partners already
 * cells, their larger cell into `out`. The line it stopped before.
 */
function placeRelabelled(positions, lineOffsets, linePartners, next, lineStrengths, out, partners, from, nLines) {
  const stop = lineOffsets[from] + CONNECTIVITY_STEP_ENTRIES;
  let line = from;
  if (lineStrengths === null) {
    for (; line < nLines && lineOffsets[line] < stop; line++) {
      const cell = positions[line];
      const end = lineOffsets[line + 1];
      for (let edge = lineOffsets[line]; edge < end; edge++) {
        const other = linePartners[edge];
        if (cell < other) out[next[cell]++] = other;
        else out[next[other]++] = cell;
      }
    }
    return line;
  }
  if (partners !== null) {
    for (; line < nLines && lineOffsets[line] < stop; line++) {
      const cell = positions[line];
      const end = lineOffsets[line + 1];
      for (let edge = lineOffsets[line]; edge < end; edge++) {
        const other = positions[linePartners[edge]];
        const at = cell < other ? next[cell]++ : next[other]++;
        partners[at] = cell < other ? other : cell;
        out[at] = lineStrengths[edge];
      }
    }
    return line;
  }
  for (; line < nLines && lineOffsets[line] < stop; line++) {
    const cell = positions[line];
    const end = lineOffsets[line + 1];
    for (let edge = lineOffsets[line]; edge < end; edge++) {
      const other = positions[linePartners[edge]];
      linePartners[edge] = other;
      out[cell < other ? next[cell]++ : next[other]++] = lineStrengths[edge];
    }
  }
  return line;
}

/** Order keys of `sortEdges` for long runs, grown as needed. */
let edgeKeys = new Float64Array(0);

/**
 * A cell's edges `[first, end)` sorted by partner (distinct), their
 * strengths with them, in place: by insertion when short, else by a typed
 * sort of keys `partner × 2^21 + offset` (exact below 2^53), the rest by
 * comparison.
 */
function sortEdges(partners, strengths, first, end) {
  const length = end - first;
  if (length > 32) {
    if (length >= 2 ** 21) {
      const order = Array.from({ length }, (_, i) => first + i).sort((x, y) => partners[x] - partners[y]);
      const p = order.map(at => partners[at]);
      const w = order.map(at => strengths[at]);
      partners.set(p, first);
      strengths.set(w, first);
      return;
    }
    if (edgeKeys.length < 2 * length) edgeKeys = allocateTypedArray(Float64Array, 2 * length, 'Connectivity edge order');
    const keys = edgeKeys.subarray(0, length);
    const moved = edgeKeys.subarray(length, 2 * length);
    for (let i = 0; i < length; i++) keys[i] = partners[first + i] * 2 ** 21 + i;
    keys.sort();
    for (let i = 0; i < length; i++) moved[i] = strengths[first + keys[i] % 2 ** 21];
    for (let i = 0; i < length; i++) {
      partners[first + i] = Math.floor(keys[i] / 2 ** 21);
      strengths[first + i] = moved[i];
    }
    return;
  }
  for (let i = first + 1; i < end; i++) {
    const partner = partners[i];
    if (partner > partners[i - 1]) continue;
    const strength = strengths[i];
    let j = i - 1;
    while (j >= first && partners[j] > partner) {
      partners[j + 1] = partners[j];
      strengths[j + 1] = strengths[j];
      j--;
    }
    partners[j + 1] = partner;
    strengths[j + 1] = strength;
  }
}

/**
 * Some cells' neighbors from the edges held (`ConnectivityEdges`), as the
 * reader answers them from the file (`AnnDataReader.getConnectivityRows`:
 * cell `cells[i]`'s at `neighbors[offsets[i] .. offsets[i + 1]]`, `cells`
 * distinct): the same neighbors (no self, no stored zero, open cells only),
 * ascending. Two passes over every edge, one bit a cell beside: what a large
 * k-NN frontier costs when the page holds the edges anyway (measured:
 * 24_decisions_graph_edges_at_scale.md). Yields between
 * steps of `CONNECTIVITY_STEP_ENTRIES` edges; `signal` stops it.
 *
 * @param {ConnectivityEdges} edges
 * @param {Uint32Array} cells
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<{offsets: Uint32Array, neighbors: Uint32Array}>}
 */
export async function forwardEdgeRows(edges, cells, { signal = null } = {}) {
  const { forwardOffsets, partners, nCells } = edges;
  const asked = allocateTypedArray(Uint32Array, Math.ceil(nCells / 32), 'Connectivity rows');
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (!(cell < nCells) || (asked[cell >>> 5] & (1 << (cell & 31))) !== 0) {
      throw Object.assign(new RangeError('Connectivity rows are asked for distinct cells of the graph.'), { code: 'connectivity-rows-distinct' });
    }
    asked[cell >>> 5] |= 1 << (cell & 31);
  }
  // Each asked cell's slot in the request: from a table of every cell (4
  // bytes a cell, while it runs) for a frontier of more than 1/64 of the
  // cells, else by a search of the cells sorted (a few hundred bytes a cell
  // asked at most either way).
  let slotOf;
  if (cells.length * 64 > nCells) {
    const slots = allocateTypedArray(Uint32Array, nCells, 'Connectivity row slots');
    for (let i = 0; i < cells.length; i++) slots[cells[i]] = i;
    slotOf = cell => slots[cell];
  } else {
    const order = Uint32Array.from(cells.keys()).sort((a, b) => cells[a] - cells[b]);
    const sorted = Uint32Array.from(order, i => cells[i]);
    slotOf = cell => {
      let low = 0;
      let high = sorted.length - 1;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (sorted[middle] < cell) low = middle + 1;
        else high = middle;
      }
      return order[low];
    };
  }
  const offsets = allocateTypedArray(Uint32Array, cells.length + 1, 'Connectivity row offsets');
  const pass = async fill => {
    const cursor = fill === null ? null : offsets.slice(0, cells.length);
    let walked = 0;
    for (let cell = 0; cell < nCells; cell++) {
      const first = forwardOffsets[cell];
      const end = forwardOffsets[cell + 1];
      const own = (asked[cell >>> 5] & (1 << (cell & 31))) !== 0 ? slotOf(cell) : -1;
      for (let edge = first; edge < end; edge++) {
        const partner = partners[edge];
        // An edge `cell < partner` is a neighbor of both, met in ascending order.
        if ((asked[partner >>> 5] & (1 << (partner & 31))) !== 0) {
          const slot = slotOf(partner);
          if (fill === null) offsets[slot + 1]++;
          else fill[cursor[slot]++] = cell;
        }
      }
      if (own >= 0) {
        if (fill === null) offsets[own + 1] += end - first;
        else for (let edge = first; edge < end; edge++) fill[cursor[own]++] = partners[edge];
      }
      walked += end - first + 1;
      if (walked >= CONNECTIVITY_STEP_ENTRIES) {
        walked = 0;
        signal?.throwIfAborted();
        await yieldToMacrotask();
      }
    }
  };
  await pass(null);
  for (let i = 0; i < cells.length; i++) offsets[i + 1] += offsets[i];
  const neighbors = allocateTypedArray(Uint32Array, offsets[cells.length], 'Connectivity row neighbors');
  await pass(neighbors);
  return { offsets, neighbors };
}

/**
 * A dense connectivity matrix's rows `[start, end)` (`values`, row-major,
 * `nCells` wide) as one slab of lines of their non-zero entries.
 *
 * @param {ArrayLike<number>} values
 * @param {number} start
 * @param {number} end
 * @param {number} nCells
 * @returns {{start: number, end: number, pointers: Float64Array, indices: Int32Array, data: Float32Array|Float64Array}}
 */
export function denseConnectivitySlab(values, start, end, nCells) {
  if (!values || values.length !== (end - start) * nCells) {
    throw Object.assign(new Error('Dense connectivity matrix must be square and cell-aligned'), { code: 'connectivity-dense-shape' });
  }
  const label = 'Dense connectivity matrix';
  let stored = 0;
  for (let index = 0; index < values.length; index++) {
    if (connectivityWeight(values[index], label) !== 0) stored++;
  }
  const pointers = allocateTypedArray(Float64Array, end - start + 1, 'Connectivity row pointers');
  const indices = allocateTypedArray(Int32Array, stored, 'Connectivity neighbors');
  const data = allocateTypedArray(values instanceof Float32Array ? Float32Array : Float64Array, stored, 'Connectivity weights');
  let at = 0;
  for (let row = 0; row < end - start; row++) {
    for (let column = 0; column < nCells; column++) {
      const weight = values[row * nCells + column];
      if (weight !== 0) {
        indices[at] = column;
        data[at] = weight;
        at++;
      }
    }
    pointers[row + 1] = at;
  }
  return { start, end, pointers, indices, data };
}

/** Whether a line's entries ascend (unsorted lines are allowed by scipy). */
function ascends(indices, from, to) {
  for (let j = from + 1; j < to; j++) if (indices[j] < indices[j - 1]) return false;
  return true;
}

/**
 * A sorter of lines into scratch arrays it keeps and grows (one per builder):
 * `sort(indices, data, from, to)` is the line's entries sorted by minor index
 * (stable), as `{indices, data}` at `[0, to - from)` of the scratch (indices as numbers,
 * each checked as it is walked; weights as they are): the input is never
 * changed. A short line is sorted by insertion; a longer one by a typed sort
 * of keys `index × 2^21 + position` (exact below 2^53: an index of a 32-bit
 * axis, a line of fewer than 2^21 entries), the rest by comparison. Lines
 * a file stores unsorted need it; a subsample's induced lines arrive with
 * each column its rank among the open rows in stored order
 * (`graph-lines.js` `inducedGraphLines`), so they stay ascending (renumbered
 * to open positions, nearly every line would arrive unsorted, and an array
 * and a comparator a line costs much of a large share's time; measured:
 * 24_decisions_graph_edges_at_scale.md).
 */
function lineSorter() {
  let lineIndices = new Float64Array(64);
  let lineData = new Float64Array(64);
  let keys = new Float64Array(0);
  const KEY_SCALE = 2 ** 21;
  return function sort(indices, data, from, to) {
    const length = to - from;
    if (lineIndices.length < length) {
      lineIndices = allocateTypedArray(Float64Array, 2 * length, 'Connectivity neighbors');
      lineData = allocateTypedArray(Float64Array, 2 * length, 'Connectivity weights');
    }
    // Weights a typed array cannot hold as a number (a plain array's
    // anything) are sorted in an array of their own, still checked as walked.
    const outData = ArrayBuffer.isView(data) && !(data instanceof BigInt64Array) && !(data instanceof BigUint64Array) ? lineData : new Array(length);
    if (length <= 32) {
      for (let i = 0; i < length; i++) {
        const index = Number(indices[from + i]);
        const weight = data[from + i];
        let j = i - 1;
        while (j >= 0 && lineIndices[j] > index) {
          lineIndices[j + 1] = lineIndices[j];
          outData[j + 1] = outData[j];
          j--;
        }
        lineIndices[j + 1] = index;
        outData[j + 1] = weight;
      }
    } else {
      let exact = length < KEY_SCALE;
      for (let i = 0; exact && i < length; i++) {
        const index = Number(indices[from + i]);
        exact = Number.isInteger(index) && index >= 0 && index < 2 ** 32;
      }
      if (exact) {
        if (keys.length < length) keys = allocateTypedArray(Float64Array, 2 * length, 'Connectivity line order');
        const view = keys.subarray(0, length);
        for (let i = 0; i < length; i++) view[i] = Number(indices[from + i]) * KEY_SCALE + i;
        view.sort();
        for (let i = 0; i < length; i++) {
          const at = view[i] % KEY_SCALE;
          lineIndices[i] = Number(indices[from + at]);
          outData[i] = data[from + at];
        }
      } else {
        const order = Array.from({ length }, (_, i) => from + i).sort((left, right) => indices[left] - indices[right]);
        order.forEach((at, i) => {
          lineIndices[i] = Number(indices[at]);
          outData[i] = data[at];
        });
      }
    }
    // The scratch itself, read at [0, length): a view a line would be garbage a line.
    return { indices: lineIndices, data: outData };
  };
}

/**
 * The bytes building and holding the edges of a graph of `nnz` stored
 * entries over `nCells` cells cost (`createGraphCheck`, `strengthsOf`),
 * sized as the check sizes its arrays (at most `nnz / 2` edges): `held`,
 * what the page keeps (`ConnectivityEdges`: forward offsets, each edge's
 * partner and strength); `build`, the reader's peak (those, the next due
 * edge of each cell, and, for float64 weights, the exact weights until the
 * strongest is known). A k = 15 graph of 50M cells (700M stored entries,
 * 350M edges) of float32 weights: 3.2 GB to build, 3.0 GB to hold.
 *
 * Lines in another order than the cells' (`relabelCells`: the cells they
 * are placed on, `relabelledEdges`) hold three of the four edge arrays (the
 * lines' and the cells') while they are placed, with offsets and a cursor a
 * cell (the offsets counted from the build on): the faster build (in the
 * lines' order, checked exactly as they arrive) for about 1.5 times the
 * edges' bytes while it runs, counted here.
 *
 * @param {{nCells: number, nnz: number, float32: boolean, relabelCells?: number|null}} graph
 * @returns {{edges: number, build: number, held: number}}
 */
export function connectivityEdgeBytes({ nCells, nnz, float32, relabelCells = null }) {
  const edges = Math.floor(nnz / 2);
  const offsets = 4 * (nCells + 1);
  const held = offsets + 8 * edges;
  // float32 weights become the strengths in place; float64 ones are held
  // whole beside the strengths they become.
  const build = held + 4 * nCells + (float32 ? 0 : 8 * edges);
  if (relabelCells === null) return { edges, build, held };
  // The cells' offsets are counted as the lines arrive (`createGraphCheck` `relabel`).
  const placed = 4 * (relabelCells + 1) + 8 * edges;
  return { edges, build: Math.max(build + 4 * (relabelCells + 1), offsets + 12 * edges + 8 * (relabelCells + 1)), held: placed };
}

/**
 * What a check is told of the build it is part of (`createGraphCheck`
 * `plan`): the bytes the build holds at its peak, and the refusal's words
 * where the device's allowance is less.
 *
 * @typedef {{build: number, tooLarge: (allowance: number) => string}} GraphBuildPlan
 */

/** The plan of a build of drawn edges (`connectivityEdgeBytes`). @returns {GraphBuildPlan} */
function edgeBuildPlan(graph) {
  const plan = connectivityEdgeBytes(graph);
  return {
    build: plan.build,
    tooLarge: allowance => `The neighbor graph's ${formatCountOf(plan.edges, 'edge')} need ${formatBytes(plan.build)} to build ` +
      `and ${formatBytes(plan.held)} to show, more than this device's ${formatBytes(allowance)} for Cellucid.`,
  };
}

/**
 * The pieces a graph's rows are written in (`symmetricCsrInto`,
 * `directedCsrFromLines`): `pieceElements` entries of 8 bytes and as many
 * row pointers, each never more than the rows hold (`nnz` entries, a
 * pointer a cell of `cells` and one more).
 */
const piecesBytes = (pieceElements, nnz, cells) => 8 * Math.min(pieceElements, nnz) + 4 * Math.min(pieceElements, cells + 1);

/**
 * The bytes the reader holds at its peak while it hands a symmetric graph
 * of `nnz` stored entries to a computation in rows (`createGraphCheck`,
 * `symmetricCsrInto`): the check's triangle as the drawn edges' build holds
 * it (`connectivityEdgeBytes`), then the triangle with three cursors a cell
 * and the pieces being written (`piecesBytes`), and the self-weights when
 * they are asked for. The rows themselves are the computation's, never the
 * reader's.
 *
 * @param {{nCells: number, nnz: number, float32: boolean, relabelCells?: number|null, pieceElements: number, diagonal?: boolean}} graph -
 *   `nCells`: the lines checked (the cells, unless `relabelCells` are)
 * @returns {number}
 */
export function symmetricCsrBytes({ nCells, nnz, float32, relabelCells = null, pieceElements, diagonal = false }) {
  const check = connectivityEdgeBytes({ nCells, nnz, float32, relabelCells });
  const cells = relabelCells ?? nCells;
  const written = 4 * (cells + 1) + 8 * check.edges + 12 * cells + piecesBytes(pieceElements, nnz, cells);
  return Math.max(check.build, written) + (diagonal ? 4 * nCells + 4 * cells : 0);
}

/** The plan of a symmetric graph handed to a computation in rows (`symmetricCsrBytes`). @returns {GraphBuildPlan} */
function symmetricCsrPlan(graph) {
  const build = symmetricCsrBytes(graph);
  return {
    build,
    tooLarge: allowance => `The neighbor graph's ${formatCountOf(graph.nnz, 'stored entry', 'stored entries')} need ${formatBytes(build)} ` +
      `to be checked for a computation, more than this device's ${formatBytes(allowance)} for Cellucid.`,
  };
}

/** The working-set part (`memory-budget.js`) a build of drawn edges is counted under. */
const GRAPH_BUILD_PART = 'graph build';

/** A slab of lines, checked as one: the next lines due, its pointers one more than its lines, an index a weight. */
function requireSlab({ start, end, pointers, indices, data }, next, nLines) {
  if (start !== next || !(end >= start) || end > nLines) {
    throw Object.assign(new Error('Connectivity lines must arrive once each, in order'), { code: 'connectivity-lines-order' });
  }
  if (!pointers || pointers.length !== end - start + 1 || !indices || !data || indices.length !== data.length) {
    throw Object.assign(new Error('Sparse connectivity data and indices lengths differ'), { code: 'connectivity-sparse-lengths' });
  }
}

/** A line's entries `[from, to)` of a slab of `length` entries, checked. */
function requireLine(from, to, length) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > length) {
    throw Object.assign(new Error('Connectivity pointers must be monotonic safe integers within the sparse entry bounds'), { code: 'connectivity-pointers' });
  }
}

/**
 * Refuse an entry of a line that is none of a graph over `bound` cells: an
 * index outside them or not whole, the coordinate before it again, a weight
 * that is not a finite non-negative number. The walk of a graph's lines
 * (`createGraphCheck`) calls it for the entries its one test of the common
 * case does not pass; it returns for those that are right all the same
 * (indices that are not typed integers, weights held as numbers).
 */
function requireEntry(minor, previous, weight, bound, label) {
  if (!(minor >= 0 && minor < bound) || !Number.isInteger(minor)) {
    throw Object.assign(new Error(`Connectivity index ${minor} is outside cell bounds`), { code: 'connectivity-index-range' });
  }
  if (minor === previous) {
    throw Object.assign(new Error('Sparse connectivity matrix contains a duplicate coordinate'), { code: 'connectivity-duplicate' });
  }
  connectivityWeight(weight, label);
}

/** Whether `indices` are typed integers of 32 bits or fewer, and `data` a typed array of numbers: what a walk's one test reads as they are. */
function typedEntries(indices, data) {
  return (indices instanceof Int32Array || indices instanceof Uint32Array ||
    indices instanceof Int16Array || indices instanceof Uint16Array ||
    indices instanceof Int8Array || indices instanceof Uint8Array) &&
    ArrayBuffer.isView(data) && !(data instanceof BigInt64Array) && !(data instanceof BigUint64Array);
}

/**
 * The upper triangle of a checked symmetric graph, in the order its lines
 * arrived: line `l`'s edges are `forwardOffsets[l] .. forwardOffsets[l + 1]`,
 * each its partner (a later line, ascending) and exact weight. `partners`
 * and `weights` are sized by the stored entries before the walk, so their
 * share past `nEdges` was never written. `selfWeights` (with
 * `keepDiagonal`): each line's weight to itself, 0 where it stores none;
 * `selfCount`: the lines that store one. `cellOffsets` (with `relabel`):
 * each edge counted at the smaller of the two cells it is placed on, at
 * `cell + 1`. A finisher takes the arrays out of it as it reads them.
 *
 * @typedef {Object} GraphTriangle
 * @property {number} nCells - The lines checked
 * @property {Uint32Array|null} forwardOffsets
 * @property {Uint32Array|null} partners
 * @property {Float32Array|Float64Array|null} weights
 * @property {number} nEdges
 * @property {number} maxWeight
 * @property {number} maxNeighbors - The most entries of a line that are edges (either direction)
 * @property {Uint32Array|null} cellOffsets
 * @property {Float32Array|Float64Array|null} selfWeights
 * @property {number} selfCount
 */

/**
 * The one check of a graph, made as its lines arrive, in order, in one walk
 * that checks every entry: bounds, ascending order without duplicates,
 * finite non-negative weights, exact symmetry of topology and weight.
 *
 * A symmetric matrix is its own transpose, so a row of CSR and a column of
 * CSC are the same line, read with the major axis as the source. As line
 * `major` arrives, the lines before it are known: its upper entries
 * (`minor > major`, its forward neighbors) are its edges, numbered after
 * every earlier line's (edge `e` is the e-th in source, then destination
 * order), each kept with its partner and exact weight; its lower entries
 * (`minor < major`) must each be the partner placed at the next edge of
 * line `minor`, met in ascending `major`. Once every line has arrived,
 * every edge must have met its partner (`triangle`). A self-loop (a
 * diagonal entry: Seurat counts each cell among its own neighbors) is no
 * edge anyone can draw, and is left out as a stored zero is (kept apart
 * with `keepDiagonal`); symmetry is unaffected, a diagonal entry being its
 * own transpose.
 *
 * Graphs too large to keep the forward adjacency in memory (100M cells; not
 * built) keep this exact count
 * check and compare pairs and weights by a well-mixed keyed 128-bit hash of
 * (source, target, weight bits) summed order-independently in both directions
 * (a false pass has probability 2^-128).
 *
 * Capacities are the stored entries (`nnz`): a symmetric graph has at most
 * `nnz / 2` edges; more is asymmetry. While it builds, what its build holds
 * (`plan.build`) is part of the working set (`memory-budget.js`, `part`):
 * the caches of every thread make room for it, and `release()` ends it. A
 * build the device's allowance cannot hold is refused before any of it is
 * allocated (`plan.tooLarge`).
 *
 * @param {number} nCells - The lines checked
 * @param {number} nnz
 * @param {boolean} float32 - Whether the weights are float32 (they are kept exactly)
 * @param {{relabel?: {positions: Uint32Array, nCells: number}|null, keepDiagonal?: boolean, plan: GraphBuildPlan, part?: string}} options -
 *   `relabel`: the cells the lines are then placed on (`ConnectivityLines` `relabel`,
 *   `relabelledEdges`): each edge is counted at its smaller cell as its line arrives
 *   (`cellOffsets`), while the walk waits for the next slab, not after the last
 * @returns {{add: (slab: Object) => Generator<void, void, void>, triangle: () => Generator<void, GraphTriangle, void>, release: () => void}}
 */
function createGraphCheck(nCells, nnz, float32, { relabel = null, keepDiagonal = false, plan, part = GRAPH_BUILD_PART }) {
  const relabelCells = relabel?.nCells ?? null;
  if (!Number.isSafeInteger(nCells) || nCells <= 0) {
    throw Object.assign(new Error('Connectivity cell count must be a positive safe integer'), { code: 'connectivity-cell-count' });
  }
  if (!Number.isSafeInteger(nnz) || nnz < 0) throw Object.assign(new Error('Sparse connectivity storage has an invalid length'), { code: 'connectivity-storage-length' });
  // Refused before any of it is allocated when the build cannot fit the
  // device's allowance (`memory-budget.js`): a partial build of gigabytes
  // only to fail at its last array, naming no size.
  const allowance = memoryAllowanceBytes();
  if (plan.build > allowance) {
    const refusal = new RangeError(plan.tooLarge(allowance));
    refusal.code = 'graph-build-too-large';
    refusal.kind = 'TOO_LARGE';
    refusal.bytes = plan.build;
    throw refusal;
  }
  setWorkingSet(part, plan.build);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    setWorkingSet(part, 0);
  };
  let forwardOffsets;
  let placed;
  let partners;
  let weights;
  // Each cell's edges kept at it, counted (at `cell + 1`) as the lines arrive, when they are placed on other cells.
  let cellOffsets = null;
  // Each line's weight to itself, when it is kept.
  let selfWeights = null;
  const positions = relabel?.positions ?? null;
  const capacity = Math.floor(nnz / 2);
  try {
    if (relabel !== null) cellOffsets = allocateTypedArray(Uint32Array, relabelCells + 1, 'Connectivity offsets');
    forwardOffsets = allocateTypedArray(Uint32Array, nCells + 1, 'Connectivity offsets');
    // The next edge of each line whose partner (a later line's lower entry) is due.
    placed = allocateTypedArray(Uint32Array, nCells, 'Connectivity offsets');
    // Each edge's partner and exact weight: the partner stays (the forward
    // adjacency), the weight becomes what its finisher makes of it.
    partners = allocateTypedArray(Uint32Array, capacity, 'Connectivity edge partners');
    weights = allocateTypedArray(float32 ? Float32Array : Float64Array, capacity, 'Connectivity weights');
    if (keepDiagonal) selfWeights = allocateTypedArray(float32 ? Float32Array : Float64Array, nCells, 'Connectivity self-weights');
  } catch (error) {
    release();
    throw error;
  }
  const label = 'Sparse connectivity matrix';
  const sort = lineSorter();
  let next = 0;
  let maxWeight = 0;
  let maxNeighbors = 0;
  let selfCount = 0;

  /** One slab of lines, `[start, end)`, walked in steps. */
  function* add(slab) {
    requireSlab(slab, next, nCells);
    const { start, end, pointers, indices, data } = slab;
    const typed = typedEntries(indices, data);
    let stepStart = 0;
    for (let major = start; major < end; major++) {
      let from = pointers[major - start];
      let to = pointers[major - start + 1];
      requireLine(from, to, indices.length);
      if (to - stepStart >= CONNECTIVITY_STEP_ENTRIES) {
        stepStart = to;
        yield;
      }
      let lineIndices = indices;
      let lineData = data;
      let fast = typed;
      if (!ascends(indices, from, to)) {
        ({ indices: lineIndices, data: lineData } = sort(indices, data, from, to));
        to -= from;
        from = 0;
        fast = false;
      }
      const firstEdge = forwardOffsets[major];
      let degree = 0;
      let upper = 0;
      let previous = -1;
      for (let j = from; j < to; j++) {
        const minor = lineIndices[j];
        const weight = lineData[j];
        // One test for the common case: integer indices ascending within the
        // shape, typed finite non-negative weights.
        if (!(fast && minor > previous && minor < nCells && weight >= 0 && weight !== Infinity)) requireEntry(minor, previous, weight, nCells, label);
        previous = minor;
        if (weight === 0 || minor === major) {
          if (weight !== 0) {
            selfCount++;
            if (selfWeights !== null) selfWeights[major] = weight;
          }
          continue;
        }
        if (weight > maxWeight) maxWeight = weight;
        degree++;
        if (minor < major) {
          const edge = placed[minor]++;
          if (edge >= forwardOffsets[minor + 1] || partners[edge] !== major || weights[edge] !== weight) throw connectivityAsymmetry();
        } else {
          const edge = firstEdge + upper++;
          if (edge >= capacity) throw connectivityAsymmetry();
          partners[edge] = minor;
          weights[edge] = weight;
        }
      }
      forwardOffsets[major + 1] = firstEdge + upper;
      placed[major] = firstEdge;
      if (cellOffsets !== null && upper > 0) countAtCells(positions, partners, cellOffsets, major, firstEdge, firstEdge + upper);
      if (degree > maxNeighbors) maxNeighbors = degree;
    }
    next = end;
  }

  /** Every line arrived: check every edge met its partner, and hand the triangle over (the check keeps nothing of it). */
  function* triangle() {
    if (next !== nCells) throw Object.assign(new Error('Sparse connectivity matrix must be square and cell-aligned'), { code: 'connectivity-sparse-shape' });
    for (let cell = 0; cell < nCells; cell++) {
      if (placed[cell] !== forwardOffsets[cell + 1]) throw connectivityAsymmetry();
    }
    placed = null;
    const nEdges = requireEdgeCount(forwardOffsets[nCells]);
    yield;
    const made = { nCells, forwardOffsets, partners, weights, nEdges, maxWeight, maxNeighbors, cellOffsets, selfWeights, selfCount };
    forwardOffsets = null;
    partners = null;
    weights = null;
    cellOffsets = null;
    selfWeights = null;
    return made;
  }

  return { add, triangle, release };
}

/**
 * The drawn edges of a checked graph (`ConnectivityEdges`): each weight
 * becomes its strength relative to the strongest, and the arrays are handed
 * over (edges placed on other cells, `relabelledEdges`, let each go as soon
 * as it is read). The triangle is emptied.
 *
 * @param {GraphTriangle} triangle
 * @returns {Generator<void, ConnectivityEdges & {cellOffsets?: Uint32Array}, void>}
 */
function* strengthsOf(triangle) {
  const { nCells, forwardOffsets, nEdges: edgeCount, maxWeight, maxNeighbors, cellOffsets } = triangle;
  let { partners, weights } = triangle;
  triangle.forwardOffsets = null;
  triangle.partners = null;
  triangle.weights = null;
  triangle.cellOffsets = null;
  // float32 weights become their strengths in place; float64 ones are
  // read into a float32 array of their own, then let go.
  const strengths = weights instanceof Float32Array ? weights : allocateTypedArray(Float32Array, edgeCount, 'Connectivity strengths');
  for (let stepStart = 0; stepStart < edgeCount; stepStart += CONNECTIVITY_STEP_ENTRIES) {
    const stepEnd = Math.min(edgeCount, stepStart + CONNECTIVITY_STEP_ENTRIES);
    for (let edge = stepStart; edge < stepEnd; edge++) {
      const relative = Math.fround(weights[edge] / maxWeight);
      strengths[edge] = relative > 0 ? relative : FAINTEST_STRENGTH;
    }
    if (stepEnd < edgeCount) yield;
  }
  weights = null;
  // A graph with at most half the edges its stored entries allowed (a
  // subsample's induced subgraph, sized by the open cells' entries) is
  // copied to its exact size: the copy is no larger than the part never
  // written, which was never resident either.
  let shownPartners = partners;
  let shownStrengths = strengths;
  if (2 * edgeCount <= partners.length && edgeCount < partners.length) {
    yield;
    shownPartners = copyTypedArray(Uint32Array, partners.subarray(0, edgeCount), 'Connectivity edge partners');
    partners = null;
    if (shownStrengths.length !== edgeCount) {
      shownStrengths = copyTypedArray(Float32Array, strengths.subarray(0, edgeCount), 'Connectivity strengths');
    }
  }
  return {
    ...(cellOffsets === null ? {} : { cellOffsets }),
    forwardOffsets,
    partners: shownPartners,
    strengths: shownStrengths,
    maxWeight,
    nCells,
    nEdges: edgeCount,
    maxNeighbors,
  };
}

/** The drawn edges of a check whose every line arrived: its triangle (`createGraphCheck` `triangle`), then `strengthsOf`. */
function* checkedEdges(check) {
  return yield* strengthsOf(yield* check.triangle());
}

/** A row pointer of a graph handed to a computation is an int32. */
const ROW_POINTER_MOST = 0x7fffffff;

/** The smallest float32 above zero: what a weight too small for a float32 is handed over as, so an edge stays one. */
const SMALLEST_FLOAT32 = 2 ** -149;

/**
 * One exact weight as the float32 a computation reads. A weight no float32
 * holds is refused, never handed over as an infinity.
 */
function float32Weight(weight) {
  const value = Math.fround(weight);
  if (value === Infinity) {
    throw Object.assign(new RangeError(`A neighbor graph's weight ${weight} is more than a float32 holds: a computation reads float32 weights`), { code: 'graph-weight-float32' });
  }
  return value;
}

/** The first `count` exact weights of an edge as float32, above zero each: float32 ones as they are, float64 ones in an array of their own. */
function* edgeWeightsAsFloat32(weights, count) {
  if (weights instanceof Float32Array) return weights;
  const converted = allocateTypedArray(Float32Array, count, 'Connectivity weights');
  for (let stepStart = 0; stepStart < count; stepStart += CONNECTIVITY_STEP_ENTRIES) {
    const stepEnd = Math.min(count, stepStart + CONNECTIVITY_STEP_ENTRIES);
    for (let edge = stepStart; edge < stepEnd; edge++) {
      const value = float32Weight(weights[edge]);
      converted[edge] = value > 0 ? value : SMALLEST_FLOAT32;
    }
    if (stepEnd < count) yield;
  }
  return converted;
}

/**
 * Rows `[state.cell, …)` of a symmetric graph, merged from its upper
 * triangle (`forwardOffsets`, `partners` ascending within a cell, `values`)
 * into `outIndices`/`outData` from `state.used` on, each row's end into
 * `outPointers` (as an entry count from the graph's first, `state.base`
 * being the piece's): a row is its lower entries (the earlier cells joined
 * to it, ascending), then its upper ones. The earlier cells are found
 * without the lower triangle: each cell with an edge still due stands in
 * the list (`head`, `link`) of the partner that edge names (`cursor`), so
 * a row takes the cells in its list, each moved on to the list of its next
 * partner. Stops once the piece cannot take another row of `mostEntries`,
 * the pointers are full, or about `CONNECTIVITY_STEP_ENTRIES` entries were
 * merged. A loop of its own (typed by its arguments).
 */
function mergeRows(forwardOffsets, partners, values, head, link, cursor, outIndices, outData, outPointers, state, nCells, mostEntries) {
  let { cell, used, pointers } = state;
  const stop = used + CONNECTIVITY_STEP_ENTRIES;
  const room = outIndices.length - mostEntries;
  while (cell < nCells && used <= room && pointers < outPointers.length && used < stop) {
    let at = used;
    for (let lower = head[cell]; lower !== -1;) {
      const edge = cursor[lower];
      outIndices[at] = lower;
      outData[at++] = values[edge];
      const after = link[lower];
      cursor[lower] = edge + 1;
      if (edge + 1 < forwardOffsets[lower + 1]) {
        const partner = partners[edge + 1];
        link[lower] = head[partner];
        head[partner] = lower;
      }
      lower = after;
    }
    // The list holds the earlier cells in the order their edges came due.
    if (at - used > 1) sortEdges(outIndices, outData, used, at);
    const first = forwardOffsets[cell];
    const end = forwardOffsets[cell + 1];
    for (let edge = first; edge < end; edge++) {
      outIndices[at] = partners[edge];
      outData[at++] = values[edge];
    }
    if (end > first) {
      cursor[cell] = first;
      const partner = partners[first];
      link[cell] = head[partner];
      head[partner] = cell;
    }
    used = at;
    outPointers[pointers++] = state.base + used;
    cell++;
  }
  state.cell = cell;
  state.used = used;
  state.pointers = pointers;
}

/**
 * What a graph in rows is written through: each array a piece at a time, in
 * ascending order (`offset`: the piece's first element; `values`: read
 * during the call only).
 *
 * @typedef {(offset: number, values: Int32Array|Float32Array) => (void|Promise<void>)} PieceWriter
 */

/**
 * A checked symmetric graph in rows, for a computation: `indptr` (one more
 * than the cells, int32), `indices` (int32, ascending in a row) and `data`
 * (float32: each exact weight rounded, an entry and its mirror the same;
 * one too small for a float32 the smallest above zero), both directions of
 * every edge, no row holding itself, no weight 0. With `write.diagonal`,
 * each cell's weight to itself apart (0 where it stores none). Without
 * `write.data`, the pattern alone: the weights are checked as ever and not
 * written (a step that reads which cells are joined, not how strongly).
 *
 * The rows are written in ascending order, a piece of `pieceElements` at a
 * time, merged from the triangle (`mergeRows`): what is held beside it is
 * three cursors a cell and the pieces. Lines in another order than the
 * cells' (`relabel`) are placed on the cells first, as drawn edges are
 * (`relabelledEdges`). `pause()` is awaited between steps of about
 * `CONNECTIVITY_STEP_ENTRIES` entries. The triangle is emptied.
 *
 * @param {GraphTriangle} triangle
 * @param {{indptr: PieceWriter, indices: PieceWriter, data: PieceWriter, diagonal?: PieceWriter|null}} write
 * @param {{relabel?: {positions: Uint32Array, nCells: number, wholeBuildBytes?: number}|null, entriesMost: number,
 *   pieceElements: number, pause?: () => Promise<void>, part?: string}} options - `entriesMost`: the entries
 *   `indices` and `data` have room for
 * @returns {Promise<{nnz: number, diagonal: number, maxWeight: number}>} The entries written, the cells
 *   that store a weight to themselves, and the largest weight written
 */
async function symmetricCsrInto(triangle, write, { relabel = null, entriesMost, pieceElements, pause = yieldToMacrotask, part = GRAPH_BUILD_PART }) {
  const { nEdges, maxNeighbors, selfCount } = triangle;
  const nCells = relabel?.nCells ?? triangle.nCells;
  const nnz = 2 * nEdges;
  if (nnz > ROW_POINTER_MOST) {
    throw Object.assign(new RangeError(`The neighbor graph's ${formatCountOf(nnz, 'entry', 'entries')} are more than the int32 row pointers of a computation count`), { code: 'graph-row-pointers-int32' });
  }
  if (nnz > entriesMost) {
    throw Object.assign(new RangeError(`The neighbor graph holds ${formatCountOf(nnz, 'entry', 'entries')}, and the computation has room for ${formatCountOf(entriesMost, 'entry', 'entries')}`), { code: 'graph-entries-room' });
  }
  const maxWeight = triangle.maxWeight === 0 ? 0 : Math.max(float32Weight(triangle.maxWeight), SMALLEST_FLOAT32);
  let values = await drain(edgeWeightsAsFloat32(triangle.weights, nEdges), pause);
  let { forwardOffsets, partners, selfWeights } = triangle;
  const cellOffsets = triangle.cellOffsets;
  triangle.forwardOffsets = null;
  triangle.partners = null;
  triangle.weights = null;
  triangle.cellOffsets = null;
  triangle.selfWeights = null;
  if (write.diagonal != null) {
    if (selfWeights === null) throw Object.assign(new Error('The self-weights of a graph are written from a check that kept them'), { code: 'graph-self-weights' });
    // Each cell's own weight, on the cells the lines are placed on.
    const own = allocateTypedArray(Float32Array, nCells, 'Connectivity self-weights');
    const positions = relabel?.positions ?? null;
    for (let line = 0; line < triangle.nCells; line++) {
      const weight = selfWeights[line];
      if (weight !== 0) own[positions === null ? line : positions[line]] = Math.max(float32Weight(weight), SMALLEST_FLOAT32);
    }
    selfWeights = null;
    for (let offset = 0; offset < nCells; offset += pieceElements) {
      await write.diagonal(offset, own.subarray(offset, Math.min(nCells, offset + pieceElements)));
      await pause();
    }
  }
  selfWeights = null;
  if (relabel !== null) {
    const held = { edges: { forwardOffsets, partners, strengths: /** @type {Float32Array} */ (values), maxWeight, nCells: triangle.nCells, nEdges, maxNeighbors, cellOffsets } };
    forwardOffsets = null;
    partners = null;
    values = null;
    ({ forwardOffsets, partners, strengths: values } = await drain(relabelledEdges(/** @type {any} */ (held), relabel.positions, nCells, relabel.wholeBuildBytes ?? 0, part), pause));
  }
  // Each cell with an edge still due: the list it stands in, and the edge due.
  const head = allocateTypedArray(Int32Array, nCells, 'Connectivity row merge').fill(-1);
  const link = allocateTypedArray(Int32Array, nCells, 'Connectivity row merge');
  const cursor = allocateTypedArray(Uint32Array, nCells, 'Connectivity row merge');
  // A piece holds no more than the rows it writes: their entries, and a pointer a cell and one more.
  const pieceEntries = Math.max(Math.min(pieceElements, nnz), maxNeighbors);
  const outIndices = allocateTypedArray(Int32Array, pieceEntries, 'Connectivity rows');
  const outData = allocateTypedArray(Float32Array, pieceEntries, 'Connectivity rows');
  const outPointers = allocateTypedArray(Int32Array, Math.min(pieceElements, nCells + 1), 'Connectivity row pointers');
  // The first pointer is 0 (the piece is zero as made).
  const state = { cell: 0, used: 0, pointers: 1, base: 0 };
  let pointersWritten = 0;
  while (state.cell < nCells) {
    mergeRows(forwardOffsets, partners, values, head, link, cursor, outIndices, outData, outPointers, state, nCells, maxNeighbors);
    const done = state.cell === nCells;
    if (done || state.used > pieceEntries - maxNeighbors) {
      if (state.used > 0) {
        await Promise.all([
          write.indices(state.base, outIndices.subarray(0, state.used)),
          write.data?.(state.base, outData.subarray(0, state.used)),
        ]);
      }
      state.base += state.used;
      state.used = 0;
    }
    if (done || state.pointers === outPointers.length) {
      await write.indptr(pointersWritten, outPointers.subarray(0, state.pointers));
      pointersWritten += state.pointers;
      state.pointers = 0;
    }
    if (!done) await pause();
  }
  return { nnz, diagonal: selfCount, maxWeight };
}

/**
 * A graph read line by line (`ConnectivityLines`), checked and handed to a
 * computation in rows (`createGraphCheck`, `symmetricCsrInto`): what the
 * reader worker fills a computation's graph with. As for the drawn edges
 * (`connectivityEdgesFromLines`), one slab of the stored graph is held at a
 * time beside the triangle. `pause()` is awaited between steps; the build
 * is counted in the working set under `part`.
 *
 * @param {ConnectivityLines} lines
 * @param {number} nCells
 * @param {{indptr: PieceWriter, indices: PieceWriter, data?: PieceWriter|null, diagonal?: PieceWriter|null}} write
 * @param {{entriesMost: number, pieceElements: number, pause?: () => Promise<void>, part?: string}} options
 * @returns {Promise<{nnz: number, diagonal: number, maxWeight: number}>}
 */
export async function symmetricCsrFromLines(lines, nCells, write, { entriesMost, pieceElements, pause = yieldToMacrotask, part = GRAPH_BUILD_PART }) {
  const relabel = lines.relabel ?? null;
  if (relabel !== null && relabel.nCells !== nCells) throw Object.assign(new Error('Connectivity lines are relabeled onto another count of cells'), { code: 'connectivity-relabel-count' });
  const nLines = relabel === null ? nCells : relabel.positions.length;
  const keepDiagonal = write.diagonal != null;
  const plan = symmetricCsrPlan({ nCells: nLines, nnz: lines.nnz, float32: lines.float32, relabelCells: relabel?.nCells ?? null, pieceElements, diagonal: keepDiagonal });
  const check = createGraphCheck(nLines, lines.nnz, lines.float32, { relabel, keepDiagonal, plan, part });
  try {
    for await (const slab of lines.slabs) await drain(check.add(slab), pause);
    return await symmetricCsrInto(await drain(check.triangle(), pause), write, { relabel, entriesMost, pieceElements, pause, part });
  } finally {
    check.release();
  }
}

/**
 * The bytes the reader holds at its peak while it hands a directed graph of
 * `nnz` stored entries over `lines` lines to a computation in rows
 * (`directedCsrFromLines`): each entry's target and float32 weight as
 * gathered and each line's first entry; for lines that are the graph's
 * columns (CSC) the same again by source; the line of each cell where the
 * lines are in another order; and the pieces being written (`piecesBytes`).
 *
 * @param {{nCells: number, lines: number, nnz: number, byColumns: boolean, relabelled: boolean, pieceElements: number}} graph
 * @returns {number}
 */
export function directedCsrBytes({ nCells, lines, nnz, byColumns, relabelled, pieceElements }) {
  const gathered = 8 * nnz + 4 * (lines + 1);
  // By source: the entries again, each source's first entry and a cursor a source.
  const transposed = byColumns ? 8 * nnz + 8 * nCells + 4 : 0;
  return gathered + transposed + (relabelled ? 4 * nCells : 0) + piecesBytes(pieceElements, nnz, nCells);
}

/**
 * A directed graph read line by line (`ConnectivityLines`, with its
 * `format`: rows of a CSR or a dense matrix, columns of a CSC one), checked
 * and handed to a computation in rows: what the reader worker fills a
 * computation's graph with where it reads a neighbors result's distances.
 * Each entry is checked as the symmetric check checks one (inside the
 * cells, no coordinate twice, a finite weight of at least 0); symmetry is
 * not asked. Every stored entry is an edge, a stored zero included (a
 * neighbor at no distance, as scanpy stores a duplicate cell's); a cell's
 * entry to itself is left out (no cell is its own neighbor). `indptr` (one
 * more than the cells, int32), `indices` (int32, ascending in a row) and
 * `data` (float32, each weight rounded; one no float32 holds is refused) are
 * written a piece at a time in ascending order. The entries are gathered
 * as the lines arrive (a target and a weight each), then written by
 * source: lines that are rows as they are, lines that are columns
 * transposed; a row whose targets do not ascend (lines in another order
 * than the cells', `relabel`) sorted. `pause()` is awaited between steps;
 * the build is counted in the working set under `part`.
 *
 * @param {ConnectivityLines & {format: 'csr'|'csc'|'dense'}} lines
 * @param {number} nCells
 * @param {{indptr: PieceWriter, indices: PieceWriter, data?: PieceWriter|null}} write - Without `data`, the pattern
 *   alone (`symmetricCsrFromLines`)
 * @param {{entriesMost: number, pieceElements: number, pause?: () => Promise<void>, part?: string}} options
 * @returns {Promise<{nnz: number, maxWeight: number}>} The entries written and the largest weight
 */
export async function directedCsrFromLines(lines, nCells, write, { entriesMost, pieceElements, pause = yieldToMacrotask, part = GRAPH_BUILD_PART }) {
  const relabel = lines.relabel ?? null;
  if (relabel !== null && relabel.nCells !== nCells) throw Object.assign(new Error('Connectivity lines are relabeled onto another count of cells'), { code: 'connectivity-relabel-count' });
  if (!Number.isSafeInteger(nCells) || nCells <= 0) throw Object.assign(new Error('Connectivity cell count must be a positive safe integer'), { code: 'connectivity-cell-count' });
  const nLines = relabel === null ? nCells : relabel.positions.length;
  const byColumns = lines.format === 'csc';
  const build = directedCsrBytes({ nCells, lines: nLines, nnz: lines.nnz, byColumns, relabelled: relabel !== null, pieceElements });
  const allowance = memoryAllowanceBytes();
  if (build > allowance) {
    const refusal = new RangeError(`The neighbor graph's ${formatCountOf(lines.nnz, 'stored entry', 'stored entries')} need ${formatBytes(build)} to be checked for a computation, more than this device's ${formatBytes(allowance)} for Cellucid.`);
    refusal.code = 'graph-check-too-large';
    refusal.kind = 'TOO_LARGE';
    refusal.bytes = build;
    throw refusal;
  }
  setWorkingSet(part, build);
  try {
    const cellOf = relabel === null ? null : relabel.positions;
    // Every line's entries as they arrive: the line's minor (a target of a row, a source of a column) and its weight.
    const minors = allocateTypedArray(Uint32Array, lines.nnz, 'Connectivity neighbors');
    const weights = allocateTypedArray(Float32Array, lines.nnz, 'Connectivity weights');
    const lineStart = allocateTypedArray(Uint32Array, nLines + 1, 'Connectivity offsets');
    const label = 'Sparse connectivity matrix';
    const sort = lineSorter();
    let gathered = 0;
    let next = 0;
    let maxWeight = 0;
    for await (const slab of lines.slabs) {
      requireSlab(slab, next, nLines);
      const { start, end, pointers, indices, data } = slab;
      let stepStart = 0;
      for (let line = start; line < end; line++) {
        let from = pointers[line - start];
        let to = pointers[line - start + 1];
        requireLine(from, to, indices.length);
        let lineIndices = indices;
        let lineData = data;
        if (!ascends(indices, from, to)) {
          ({ indices: lineIndices, data: lineData } = sort(indices, data, from, to));
          to -= from;
          from = 0;
        }
        if (gathered + (to - from) > lines.nnz) throw Object.assign(new Error('Sparse connectivity matrix holds more entries than it says'), { code: 'connectivity-sparse-overfull' });
        let previous = -1;
        for (let j = from; j < to; j++) {
          const minor = lineIndices[j];
          const weight = lineData[j];
          requireEntry(minor, previous, weight, nLines, label);
          previous = minor;
          // A cell's entry to itself is no neighbor.
          if (minor === line) continue;
          const value = float32Weight(weight);
          if (value > maxWeight) maxWeight = value;
          minors[gathered] = minor;
          weights[gathered++] = value;
        }
        lineStart[line + 1] = gathered;
        if (gathered - stepStart >= CONNECTIVITY_STEP_ENTRIES) {
          stepStart = gathered;
          await pause();
        }
      }
      next = end;
    }
    if (next !== nLines) throw Object.assign(new Error('Sparse connectivity matrix must be square and cell-aligned'), { code: 'connectivity-sparse-shape' });
    if (gathered > ROW_POINTER_MOST) {
      throw Object.assign(new RangeError(`The neighbor graph's ${formatCountOf(gathered, 'entry', 'entries')} are more than the int32 row pointers of a computation count`), { code: 'graph-row-pointers-int32' });
    }
    if (gathered > entriesMost) {
      throw Object.assign(new RangeError(`The neighbor graph holds ${formatCountOf(gathered, 'entry', 'entries')}, and the computation has room for ${formatCountOf(entriesMost, 'entry', 'entries')}`), { code: 'graph-entries-room' });
    }
    // By source: a row's line is its own (the line of each cell, where they are in another order); a column's
    // entries are gathered again by the source each names.
    let rowStart;
    let targets;
    let values;
    let lineOfCell = null;
    if (byColumns) {
      rowStart = allocateTypedArray(Uint32Array, nCells + 1, 'Connectivity offsets');
      for (let at = 0; at < gathered; at++) rowStart[(cellOf === null ? minors[at] : cellOf[minors[at]]) + 1]++;
      for (let cell = 0; cell < nCells; cell++) rowStart[cell + 1] += rowStart[cell];
      targets = allocateTypedArray(Uint32Array, gathered, 'Connectivity neighbors');
      values = allocateTypedArray(Float32Array, gathered, 'Connectivity weights');
      const cursor = rowStart.slice(0, nCells);
      for (let line = 0; line < nLines; line++) {
        const target = cellOf === null ? line : cellOf[line];
        for (let at = lineStart[line]; at < lineStart[line + 1]; at++) {
          const place = cursor[cellOf === null ? minors[at] : cellOf[minors[at]]]++;
          targets[place] = target;
          values[place] = weights[at];
        }
      }
    } else {
      rowStart = lineStart;
      targets = minors;
      values = weights;
      if (cellOf !== null) {
        // Each target as its cell, and each cell's line.
        for (let at = 0; at < gathered; at++) targets[at] = cellOf[targets[at]];
        lineOfCell = allocateTypedArray(Int32Array, nCells, 'Connectivity offsets').fill(-1);
        for (let line = 0; line < nLines; line++) lineOfCell[cellOf[line]] = line;
      }
    }
    await pause();
    // The rows in cell order, each row's targets ascending, a piece at a time.
    // A piece holds no more than the rows it writes: their entries, and a pointer a cell and one more.
    const pieceEntries = Math.min(pieceElements, gathered);
    const piecePointers = Math.min(pieceElements, nCells + 1);
    const outIndices = allocateTypedArray(Int32Array, pieceEntries, 'Connectivity rows');
    const outData = allocateTypedArray(Float32Array, pieceEntries, 'Connectivity rows');
    const outPointers = allocateTypedArray(Int32Array, piecePointers, 'Connectivity row pointers');
    let used = 0;
    let base = 0;
    let pointers = 1;
    let pointersWritten = 0;
    let written = 0;
    const flushEntries = async () => {
      if (used === 0) return;
      await Promise.all([write.indices(base, outIndices.subarray(0, used)), write.data?.(base, outData.subarray(0, used))]);
      base += used;
      used = 0;
    };
    for (let cell = 0; cell < nCells; cell++) {
      const row = lineOfCell === null ? cell : lineOfCell[cell];
      let from = row < 0 ? 0 : rowStart[row];
      let to = row < 0 ? 0 : rowStart[row + 1];
      let rowTargets = targets;
      let rowValues = values;
      if (!ascends(targets, from, to)) {
        ({ indices: rowTargets, data: rowValues } = sort(targets, values, from, to));
        to -= from;
        from = 0;
      }
      for (let j = from; j < to; j++) {
        if (j > from && rowTargets[j] === rowTargets[j - 1]) throw Object.assign(new Error('Sparse connectivity matrix contains a duplicate coordinate'), { code: 'connectivity-duplicate' });
        if (used === pieceEntries) await flushEntries();
        outIndices[used] = rowTargets[j];
        outData[used++] = rowValues[j];
        written++;
      }
      outPointers[pointers++] = written;
      if (pointers === piecePointers) {
        await write.indptr(pointersWritten, outPointers.subarray(0, pointers));
        pointersWritten += pointers;
        pointers = 0;
        await pause();
      }
    }
    await flushEntries();
    if (pointers > 0) await write.indptr(pointersWritten, outPointers.subarray(0, pointers));
    return { nnz: written, maxWeight };
  } finally {
    setWorkingSet(part, 0);
  }
}

/**
 * Validate one connectivity matrix and construct its edges
 * (`ConnectivityEdges`) without mutating the matrix, in one synchronous walk
 * (`connectivityEdgesOf` is the yielding form).
 *
 * Values must be finite and non-negative, and the matrix exactly symmetric
 * in both topology and weight; the diagonal is left out (a self-loop is no
 * edge). A stored zero is no edge; a duplicate coordinate is corruption
 * rather than an instruction to sum or deduplicate scientific data.
 *
 * @param {Object} sparse - Dense, CSR, or CSC connectivity matrix
 * @param {number} nCells - Exact observation-axis length
 * @returns {ConnectivityEdges}
 */
export function extractConnectivityEdges(sparse, nCells) {
  const walk = connectivityEdgeSteps(sparse, nCells);
  for (;;) {
    const step = walk.next();
    if (step.done) return step.value;
  }
}

/**
 * A matrix held whole (`{format, shape, indptr, indices, data}`, or a dense
 * one) as the one slab of lines it is, its storage checked: what
 * `createGraphCheck` then walks.
 *
 * @param {Object} sparse - Dense, CSR, or CSC connectivity matrix
 * @param {number} nCells
 * @returns {{slab: {start: number, end: number, pointers: ArrayLike<number>, indices: ArrayLike<number>, data: ArrayLike<number>}, float32: boolean}}
 */
function heldGraphSlab(sparse, nCells) {
  if (!Number.isSafeInteger(nCells) || nCells <= 0) {
    throw Object.assign(new Error('Connectivity cell count must be a positive safe integer'), { code: 'connectivity-cell-count' });
  }
  if (sparse?.format === 'dense') {
    const { data, shape } = sparse;
    if (!Array.isArray(shape) || shape.length !== 2 || shape[0] !== nCells || shape[1] !== nCells) {
      throw Object.assign(new Error('Dense connectivity matrix must be square and cell-aligned'), { code: 'connectivity-dense-shape' });
    }
    const slab = denseConnectivitySlab(data, 0, nCells, nCells);
    return { slab, float32: slab.data instanceof Float32Array };
  }
  const { indptr, indices, data, shape } = sparse ?? {};
  const format = sparse?.format;
  if (format !== 'csr' && format !== 'csc') {
    throw Object.assign(new Error(`Unsupported connectivity sparse format '${format}'`), { code: 'connectivity-sparse-format' });
  }
  if (!Array.isArray(shape) ||
      shape.length !== 2 ||
      shape[0] !== nCells ||
      shape[1] !== nCells) {
    throw Object.assign(new Error('Sparse connectivity matrix must be square and cell-aligned'), { code: 'connectivity-sparse-shape' });
  }
  if (!data) {
    throw Object.assign(new Error(
      'Sparse connectivity data is required; implicit values are not supported'
    ), { code: 'connectivity-sparse-data-required' });
  }
  if (!indices || !indptr ||
      !Number.isSafeInteger(indices.length) ||
      !Number.isSafeInteger(indptr.length) ||
      !Number.isSafeInteger(data.length)) {
    throw Object.assign(new Error('Sparse connectivity storage has an invalid length'), { code: 'connectivity-storage-length' });
  }
  if (data.length !== indices.length) {
    throw Object.assign(new Error('Sparse connectivity data and indices lengths differ'), { code: 'connectivity-sparse-lengths' });
  }
  if (indptr.length !== nCells + 1) {
    throw Object.assign(new Error('Connectivity pointer array does not match its sparse format'), { code: 'connectivity-pointer-format' });
  }
  for (let index = 0; index < indptr.length; index++) {
    const pointer = indptr[index];
    if (!Number.isSafeInteger(pointer) ||
        pointer < 0 ||
        pointer > indices.length ||
        (index > 0 && pointer < indptr[index - 1])) {
      throw Object.assign(new Error(
        'Connectivity pointers must be monotonic safe integers within the sparse entry bounds'
      ), { code: 'connectivity-pointers' });
    }
  }
  if (indptr[0] !== 0 ||
      indptr[indptr.length - 1] !== indices.length) {
    throw Object.assign(new Error('Connectivity pointers must span every sparse entry'), { code: 'connectivity-pointers-span' });
  }
  return { slab: { start: 0, end: nCells, pointers: indptr, indices, data }, float32: data instanceof Float32Array };
}

/**
 * The extraction of `extractConnectivityEdges` as steps: it yields between
 * runs of `CONNECTIVITY_STEP_ENTRIES` stored entries and returns the edges.
 * A matrix held whole is one slab of lines (`heldGraphSlab`).
 */
function* connectivityEdgeSteps(sparse, nCells) {
  const { slab, float32 } = heldGraphSlab(sparse, nCells);
  const nnz = slab.indices.length;
  const check = createGraphCheck(nCells, nnz, float32, { plan: edgeBuildPlan({ nCells, nnz, float32 }) });
  try {
    yield* check.add(slab);
    return yield* checkedEdges(check);
  } finally {
    check.release();
  }
}
