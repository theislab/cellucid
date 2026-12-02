/**
 * @fileoverview Partition-based graph abstraction (Wolf et al. 2019, "PAGA:
 * graph abstraction reconciles clustering with trajectory inference through
 * a topology preserving map of single cells", Genome Biol. 20, 59), its
 * model v1.2 as scanpy computes it (`tl.paga`, `_compute_connectivities_v1_2`,
 * BSD, read): how strongly each pair of groups of cells is joined in a
 * neighbor graph, against how strongly groups of their sizes would be by
 * chance; the strongest tree through the groups; and a layout of them.
 *
 * The groups are the categories of a labeling (`codes`: a cell's category,
 * −1 for none), `K` of them; the graph is a sparse matrix in rows
 * (`graph-input.js`), whose every stored entry `u → v` counts as one edge
 * from `u` to `v` (its weight is not read): a neighbors result's directed
 * `distances` (each cell to its nearest cells), or a symmetric graph, whose
 * edges are then counted once each way.
 *
 * 1. `count`: `e_ij`, the edges from group `i` to group `j ≠ i`, and `es_i`,
 *    every edge out of group `i` to a cell with a group (its own included).
 *    A cell with no group and every edge to or from it are not counted. The
 *    groups' pairs are gathered row by row (a group's cells, then their
 *    edges, into counts by group), then put in order by transposing twice:
 *    never a `K × K` array, so a labeling of many categories costs what its
 *    pairs cost.
 * 2. `connect`: for each pair joined at all, `v_ij = e_ij + e_ji`, the
 *    number of edges expected by chance `(es_i·n_j + es_j·n_i)/(n − 1)`
 *    (`n_i` the cells of group `i`, `n` every cell with a group) and the
 *    connectivity `min(1, v_ij / expected)`, 1 where nothing is expected:
 *    scanpy's float64 numbers in scanpy's order. A symmetric sparse matrix,
 *    no diagonal.
 * 3. `tree`: the spanning tree of the largest connectivities (scanpy takes
 *    the minimum spanning tree of their inverses, which is the same tree):
 *    Kruskal's, over the pairs by falling connectivity, equal ones by the
 *    smaller pair (scipy's order of equal ones is its sort's), joined with
 *    `union-find.js`. Each edge once, in the row of its smaller group, with
 *    its connectivity. A graph of several parts gives a forest.
 * 4. `layout`: the groups placed by `force-layout.js` over the pairs whose
 *    connectivity reaches `threshold` (scanpy's `pl.paga` draws and lays out
 *    those as solid edges), each pulled by its connectivity.
 *
 * Every category is a group, one with no cell too (no edge, size 0, placed
 * as any group with no edge), so row `i` of every output is category `i`.
 *
 * Every phase is one unit on the first worker: the work is a walk of the
 * graph's entries and a few passes over the groups' pairs, and the layout
 * steps between spans of its iterations, so a stop reaches it.
 *
 * Inputs: `codes` (i32, n), the graph (`indptr`, `indices`, `data`).
 * Outputs: `sizes` (i32, K), the connectivities (`connIndptr`, `connIndices`,
 * `connData` f64), the tree (`treeIndptr`, `treeIndices`, `treeData` f64)
 * and `pos` (f64, K rows of `dimensions`). Summary: `grouped`, `ungrouped`
 * (cells), `counted` (edges counted), `pairs` (pairs of groups joined at
 * all), `edges` (pairs at or above the threshold), `treeEdges`.
 *
 * @module numerics/programs/paga
 */

import { formatCountOf } from '../../utils/format-units.js';
import { forceLayoutIterate, forceLayoutStart } from '../force-layout.js';
import { AGAIN, defineProgram } from '../program.js';
import { unionFindJoin, unionFindReset } from '../union-find.js';
import { graphBuffers, graphShapeOf } from './graph-input.js';

/** The connectivity at or above which a pair is laid out and counted as an edge: scanpy's `pl.paga` threshold. */
export const PAGA_THRESHOLD = 0.01;

/** Node pairs a step of the layout walks at most between two checkpoints. */
const LAYOUT_STEP_PAIRS = 1 << 20;

/** The numbers each phase hands the plan. */
const COUNT_PARTS = 4;
const CONNECT_PARTS = 3;

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'paga': ${words}`);
}

/**
 * How many pairs of groups a run can hold: directed pairs at most one an
 * entry and `K(K − 1)` in all; the symmetric matrix twice the unordered
 * pairs, which are no more than the directed ones.
 */
function pairsOf(entries, groups) {
  const ordered = groups * (groups - 1);
  const directed = Math.min(entries, ordered);
  return { directed, symmetric: Math.min(2 * directed, ordered), unordered: Math.min(directed, ordered / 2) };
}

/** The bytes of `names` of a run's buffers. */
const bytesOf = (bytes, names) => names.reduce((sum, name) => sum + bytes[name], 0);

/** Declares every element of each buffer of `names` written by a phase's one unit (an indexed walk: a declaration makes nothing). */
function declareWhole(S, names, into) {
  for (let at = 0; at < names.length; at++) into.write(names[at], 0, bufferLength(S, names[at]));
}

/** Whether candidate `x` of the tree comes after `y`: a smaller connectivity `value[entry[x]]`, or an equal one and a later candidate. */
function comesAfter(x, y, entry, value) {
  return value[entry[x]] < value[entry[y]] || (value[entry[x]] === value[entry[y]] && x > y);
}

/** The heap of `order[0, end)` made whole again below `root` (`sortCandidates`). */
function siftCandidates(order, root, end, entry, value) {
  for (let parent = root; ;) {
    let child = 2 * parent + 1;
    if (child >= end) return;
    if (child + 1 < end && comesAfter(order[child + 1], order[child], entry, value)) child++;
    if (!comesAfter(order[child], order[parent], entry, value)) return;
    const kept = order[parent];
    order[parent] = order[child];
    order[child] = kept;
    parent = child;
  }
}

/**
 * The first `count` entries of `order` (candidates of the tree) in place, by
 * falling connectivity, equal ones by the smaller candidate (`comesAfter`): a
 * heap sort, which makes nothing; the order is total, so the result is one.
 */
function sortCandidates(order, count, entry, value) {
  for (let root = (count >> 1) - 1; root >= 0; root--) siftCandidates(order, root, count, entry, value);
  for (let end = count - 1; end > 0; end--) {
    const kept = order[0];
    order[0] = order[end];
    order[end] = kept;
    siftCandidates(order, 0, end, entry, value);
  }
}

const COUNT_WRITES = ['sizes', 'groupSize', 'es', 'rowPtr', 'rowCol', 'rowCount', 'colPtr', 'colRow', 'colCount'];
const CONNECT_WRITES = ['symPtr', 'symCol', 'symVal'];
const TREE_WRITES = ['treeIndptr', 'treeIndices', 'treeData'];
const LAYOUT_WRITES = ['place', 'layoutA', 'layoutB', 'layoutW'];

export const PAGA = defineProgram({
  id: 'paga',
  wasm: false,
  shape: (params, lengths) => {
    const { groups, dimensions, iterations, threshold, seed } = params;
    if (!Number.isSafeInteger(groups) || groups < 0) refuse(`groups is how many categories the labeling has, a whole number of 0 or more, not ${String(groups)}.`);
    if (dimensions !== 2 && dimensions !== 3) refuse(`dimensions is 2 or 3, not ${String(dimensions)}.`);
    if (!Number.isSafeInteger(iterations) || iterations < 1) refuse(`iterations is a whole number of 1 or more, not ${String(iterations)}.`);
    if (typeof threshold !== 'number' || !(threshold > 0 && threshold <= 1)) refuse(`threshold is a connectivity above 0 and at most 1, not ${String(threshold)}.`);
    if (!Number.isSafeInteger(seed) || seed < 0) refuse(`seed is a whole number of 0 or more, not ${String(seed)}.`);
    const { n, entriesMost } = graphShapeOf('paga', lengths);
    if (lengths.codes !== n) refuse(`the graph is of ${formatCountOf(n, 'cell')} and the labeling of ${formatCountOf(lengths.codes, 'cell')}.`);
    const pairs = pairsOf(entriesMost, groups);
    const S = {
      n, entriesMost, groups, dimensions, iterations,
      directed: pairs.directed, symmetric: pairs.symmetric, unordered: pairs.unordered,
      treeMost: Math.max(groups - 1, 0),
      // Iterations a step of the layout runs: about LAYOUT_STEP_PAIRS pairs of groups, one at least.
      span: Math.max(1, Math.floor(LAYOUT_STEP_PAIRS / Math.max(1, groups * groups))),
    };
    return S;
  },
  buffers: S => ({
    codes: { type: 'i32', length: S.n, role: 'input' },
    ...graphBuffers(S),
    // Each group's cells and edges out; the pairs by row (e_ij) and by column (e_ji), each in order.
    groupSize: { type: 'i32', length: S.groups, role: 'state' },
    es: { type: 'f64', length: S.groups, role: 'state' },
    rowPtr: { type: 'i32', length: S.groups + 1, role: 'state' },
    rowCol: { type: 'i32', length: S.directed, role: 'state' },
    rowCount: { type: 'i32', length: S.directed, role: 'state' },
    colPtr: { type: 'i32', length: S.groups + 1, role: 'state' },
    colRow: { type: 'i32', length: S.directed, role: 'state' },
    colCount: { type: 'i32', length: S.directed, role: 'state' },
    // The connectivities, which the tree and the layout read: the outputs lie over them.
    symPtr: { type: 'i32', length: S.groups + 1, role: 'state' },
    symCol: { type: 'i32', length: S.symmetric, role: 'state' },
    symVal: { type: 'f64', length: S.symmetric, role: 'state' },
    // The layout's edges and places, kept between its steps.
    layoutA: { type: 'i32', length: S.unordered, role: 'state' },
    layoutB: { type: 'i32', length: S.unordered, role: 'state' },
    layoutW: { type: 'f64', length: S.unordered, role: 'state' },
    place: { type: 'f64', length: S.groups * S.dimensions, role: 'state', row: S.dimensions },
    sizes: { type: 'i32', length: S.groups, role: 'output' },
    connIndptr: { type: 'i32', length: S.groups + 1, role: 'output', over: 'symPtr' },
    connIndices: { type: 'i32', length: S.symmetric, role: 'output', over: 'symCol' },
    connData: { type: 'f64', length: S.symmetric, role: 'output', over: 'symVal' },
    treeIndptr: { type: 'i32', length: S.groups + 1, role: 'output' },
    treeIndices: { type: 'i32', length: S.treeMost, role: 'output' },
    treeData: { type: 'f64', length: S.treeMost, role: 'output' },
    pos: { type: 'f64', length: S.groups * S.dimensions, role: 'output', row: S.dimensions, over: 'place' },
    // A group's cells in order; counts by group of one row's pairs and the groups met in it; cursors of a transpose.
    members: { type: 'i32', length: S.n, role: 'scratch' },
    accumulated: { type: 'i32', length: S.groups, role: 'scratch' },
    touched: { type: 'i32', length: S.groups, role: 'scratch' },
    cursor: { type: 'i32', length: S.groups, role: 'scratch' },
    // The tree's candidates (an entry of the upper triangle and its row), their order, its sets, the pairs taken.
    candidateEntry: { type: 'i32', length: S.unordered, role: 'scratch' },
    candidateRow: { type: 'i32', length: S.unordered, role: 'scratch' },
    order: { type: 'i32', length: S.unordered, role: 'scratch' },
    parent: { type: 'i32', length: S.groups, role: 'scratch' },
    setSize: { type: 'i32', length: S.groups, role: 'scratch' },
    taken: { type: 'u8', length: S.symmetric, role: 'scratch' },
    displacement: { type: 'f64', length: S.groups * S.dimensions, role: 'scratch' },
  }),
  phases: {
    // The edges between groups, counted; then put in order by row and by column.
    count: {
      units: () => 1,
      scratch: ['members', 'accumulated', 'touched', 'cursor'],
      sends: (S, b) => bytesOf(b, COUNT_WRITES),
      partial: COUNT_PARTS,
      writes: (S, a, u, P, into) => declareWhole(S, COUNT_WRITES, into),
      run(c) {
        const { n, groups: K } = c.S;
        const { codes, indptr, indices, sizes, groupSize, es, rowPtr, rowCol, rowCount, colPtr, colRow, colCount, members, accumulated, touched, cursor } = c.v;
        // Each group's cells, in cell order: a counting sort by group.
        groupSize.fill(0);
        let ungrouped = 0;
        for (let cell = 0; cell < n; cell++) {
          const group = codes[cell];
          if (group === -1) {
            ungrouped++;
            continue;
          }
          if (!(group >= 0 && group < K)) refuse(`cell ${cell} is in group ${group}; the labeling has ${formatCountOf(K, 'category', 'categories')}.`);
          groupSize[group]++;
        }
        for (let g = 0, at = 0; g < K; g++) {
          cursor[g] = at;
          at += groupSize[g];
        }
        for (let cell = 0; cell < n; cell++) if (codes[cell] >= 0) members[cursor[codes[cell]]++] = cell;
        // Row by row: a group's edges out, counted by the group they reach (the groups met kept in `touched`).
        accumulated.fill(0);
        let pairs = 0;
        let counted = 0;
        let first = 0;
        rowPtr[0] = 0;
        for (let g = 0; g < K; g++) {
          const end = first + groupSize[g];
          let met = 0;
          let out = 0;
          for (let at = first; at < end; at++) {
            const cell = members[at];
            for (let e = indptr[cell], rowEnd = indptr[cell + 1]; e < rowEnd; e++) {
              const other = codes[indices[e]];
              if (other < 0) continue;
              out++;
              if (other === g) continue;
              if (accumulated[other] === 0) touched[met++] = other;
              accumulated[other]++;
            }
          }
          es[g] = out;
          counted += out;
          for (let t = 0; t < met; t++) {
            const other = touched[t];
            rowCol[pairs] = other;
            rowCount[pairs++] = accumulated[other];
            accumulated[other] = 0;
          }
          rowPtr[g + 1] = pairs;
          sizes[g] = groupSize[g];
          first = end;
        }
        // In order: by column (the rows of each column ascend), then by row again (the columns of each row ascend).
        transpose(K, rowPtr, rowCol, rowCount, colPtr, colRow, colCount, cursor);
        transpose(K, colPtr, colRow, colCount, rowPtr, rowCol, rowCount, cursor);
        c.part[0] = n - ungrouped;
        c.part[1] = ungrouped;
        c.part[2] = counted;
        c.part[3] = pairs;
      },
    },

    // Each pair's connectivity, against what its groups' sizes and edges out would give by chance.
    connect: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => bytesOf(b, CONNECT_WRITES),
      partial: CONNECT_PARTS,
      writes: (S, a, u, P, into) => declareWhole(S, CONNECT_WRITES, into),
      run(c, u, a) {
        const { groups: K } = c.S;
        const { groupSize, es, rowPtr, rowCol, rowCount, colPtr, colRow, colCount, symPtr, symCol, symVal } = c.v;
        const grouped = a[0];
        const threshold = c.params.threshold;
        let entries = 0;
        let reaching = 0;
        symPtr[0] = 0;
        for (let i = 0; i < K; i++) {
          let r = rowPtr[i];
          let t = colPtr[i];
          const rowEnd = rowPtr[i + 1];
          const colEnd = colPtr[i + 1];
          while (r < rowEnd || t < colEnd) {
            const j = r < rowEnd && (t >= colEnd || rowCol[r] <= colRow[t]) ? rowCol[r] : colRow[t];
            let v = 0;
            if (r < rowEnd && rowCol[r] === j) v += rowCount[r++];
            if (t < colEnd && colRow[t] === j) v += colCount[t++];
            // scanpy's: (es_i · n_j + es_j · n_i) / (n − 1), then v over it, at most 1 (1 where nothing is expected).
            const expected = (es[i] * groupSize[j] + es[j] * groupSize[i]) / (grouped - 1);
            const scaled = expected !== 0 ? v / expected : 1;
            const connectivity = scaled < 1 ? scaled : 1;
            symCol[entries] = j;
            symVal[entries++] = connectivity;
            if (j > i && connectivity >= threshold) reaching++;
          }
          symPtr[i + 1] = entries;
        }
        c.part[0] = entries;
        c.part[1] = entries / 2;
        c.part[2] = reaching;
      },
    },

    // The spanning tree of the largest connectivities, each edge in the row of its smaller group.
    tree: {
      units: () => 1,
      scratch: ['candidateEntry', 'candidateRow', 'order', 'parent', 'setSize', 'taken'],
      sends: (S, b) => bytesOf(b, TREE_WRITES),
      partial: 1,
      writes: (S, a, u, P, into) => declareWhole(S, TREE_WRITES, into),
      run(c) {
        const { groups: K } = c.S;
        const { symPtr, symCol, symVal, treeIndptr, treeIndices, treeData, candidateEntry, candidateRow, order, parent, setSize, taken } = c.v;
        // The upper triangle's pairs, by row then column: their place in that order breaks a tie of connectivities.
        let candidates = 0;
        for (let i = 0; i < K; i++) {
          for (let e = symPtr[i]; e < symPtr[i + 1]; e++) {
            taken[e] = 0;
            if (symCol[e] <= i) continue;
            candidateEntry[candidates] = e;
            candidateRow[candidates] = i;
            order[candidates] = candidates;
            candidates++;
          }
        }
        sortCandidates(order, candidates, candidateEntry, symVal);
        unionFindReset(parent, setSize, K);
        let edges = 0;
        for (let at = 0; at < candidates && edges < K - 1; at++) {
          const x = order[at];
          if (!unionFindJoin(parent, setSize, candidateRow[x], symCol[candidateEntry[x]])) continue;
          taken[candidateEntry[x]] = 1;
          edges++;
        }
        let written = 0;
        treeIndptr[0] = 0;
        for (let i = 0; i < K; i++) {
          for (let e = symPtr[i]; e < symPtr[i + 1]; e++) {
            if (taken[e] !== 1) continue;
            treeIndices[written] = symCol[e];
            treeData[written++] = symVal[e];
          }
          treeIndptr[i + 1] = written;
        }
        c.part[0] = edges;
      },
    },

    // The groups' places: a force-directed layout over the pairs at or above the threshold, a span of iterations a step.
    layout: {
      units: () => 1,
      scratch: ['displacement'],
      sends: (S, b) => bytesOf(b, LAYOUT_WRITES),
      writes: (S, a, u, P, into) => declareWhole(S, LAYOUT_WRITES, into),
      run(c) {
        const { groups: K, dimensions, iterations, span } = c.S;
        const { symPtr, symCol, symVal, place, layoutA, layoutB, layoutW, displacement } = c.v;
        if (c.step === 0) {
          // Its edges, in the order of the connectivities' upper triangle, and where each group starts.
          let count = 0;
          for (let i = 0; i < K; i++) {
            for (let e = symPtr[i]; e < symPtr[i + 1]; e++) {
              if (symCol[e] <= i || symVal[e] < c.params.threshold) continue;
              layoutA[count] = i;
              layoutB[count] = symCol[e];
              layoutW[count++] = symVal[e];
            }
          }
          // Kept through the unit's steps (`c.part` is the unit's until it ends).
          c.part[0] = count;
          forceLayoutStart(place, K, dimensions, c.params.seed);
        }
        const from = c.step * span;
        const to = Math.min(iterations, from + span);
        forceLayoutIterate(place, displacement, K, dimensions, layoutA, layoutB, layoutW, c.part[0], from, to, iterations);
        return to < iterations ? AGAIN : undefined;
      },
      partial: 1,
    },
  },

  *plan(S) {
    const [grouped, ungrouped, counted, directed] = yield ['count'];
    const [entries, pairs, edges] = yield ['connect', grouped];
    const [treeEdges] = yield ['tree'];
    if (S.groups > 0) yield ['layout'];
    return {
      summary: { cells: S.n, grouped, ungrouped, counted, directed, pairs, edges, treeEdges, groups: S.groups },
      lengths: { connIndices: entries, connData: entries, treeIndices: treeEdges, treeData: treeEdges },
    };
  },

  // Every phase is one unit: one worker.
  workers: () => 1,

  // In the entries walked, the pairs of groups visited, the pairs sorted (as many as the largest sort's comparisons)
  // and the node pairs of the layout's iterations.
  work: S => [
    { phase: 'count', count: S.n + S.entriesMost + 4 * S.directed },
    { phase: 'connect', count: S.directed + S.groups },
    { phase: 'tree', count: S.unordered * Math.max(1, Math.ceil(Math.log2(S.unordered + 1))) },
    { phase: 'layout', count: S.iterations * ((S.groups * (S.groups - 1)) / 2 + S.unordered) },
  ],

  // One worker's nanoseconds for one count of each phase's work, for a price before this machine has run the
  // program: measured on Suo's stored graph by its cell types and on a planted graph of 1,100 groups (developer
  // doc 40). A run is one worker, so the transport changes nothing of it.
  rates: {
    shared: { count: 6, connect: 15, tree: 30, layout: 5 },
    handed: { count: 6, connect: 15, tree: 30, layout: 5 },
  },

  examples: [
    {
      name: 'two groups and a hand-counted graph',
      params: exampleParams(2),
      // Cells 0–2 in group 0, 3–4 in group 1; edges 0→1, 1→0, 2→3, 3→2, 4→3, 0→4.
      inputs: () => graphOf([0, 0, 0, 1, 1], [[1, 4], [0], [3], [2], [3]]),
    },
    {
      name: 'a category with no cell, cells with no group and their edges, a group joined to none',
      params: exampleParams(5),
      inputs: () => graphOf([0, -1, 1, 1, 0, 3, 3, -1], [[4, 1], [0, 2], [3, 0], [2, 1], [0, 2], [6], [5, 7], [6]]),
    },
    {
      name: 'tied connectivities: every pair at 1, the tree by the smaller pair',
      params: exampleParams(4),
      inputs: () => graphOf([0, 1, 2, 3], [[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]]),
    },
    {
      name: 'one group',
      params: exampleParams(1),
      inputs: () => graphOf([0, 0, 0], [[1, 2], [0], [1]]),
    },
    {
      name: 'no group: a labeling of no category',
      params: exampleParams(0),
      inputs: () => graphOf([-1, -1], [[1], [0]]),
    },
    {
      name: 'no cell',
      params: exampleParams(3),
      inputs: () => graphOf([], []),
    },
    {
      name: 'a directed neighbor graph of 600 cells in 7 groups, spare room after the entries, laid out in 3D',
      params: { ...exampleParams(7), dimensions: 3, seed: 4 },
      inputs: rng => exampleCounted(rng, { n: 600, groups: 7, neighbors: 9, ungrouped: 11, spare: 13 }),
    },
    {
      name: 'many groups, a layout of several steps',
      params: { ...exampleParams(1100), iterations: 3 },
      inputs: rng => exampleCounted(rng, { n: 4000, groups: 1100, neighbors: 4, ungrouped: 0, spare: 0 }),
    },
  ],
});

/** The elements of buffer `name` of a run (`buffers`), for a declaration of what one unit writes. */
function bufferLength(S, name) {
  switch (name) {
    case 'sizes': case 'groupSize': case 'es': return S.groups;
    case 'rowPtr': case 'colPtr': case 'symPtr': case 'treeIndptr': return S.groups + 1;
    case 'rowCol': case 'rowCount': case 'colRow': case 'colCount': return S.directed;
    case 'symCol': case 'symVal': return S.symmetric;
    case 'treeIndices': case 'treeData': return S.treeMost;
    case 'layoutA': case 'layoutB': case 'layoutW': return S.unordered;
    case 'place': return S.groups * S.dimensions;
    default: return refuse(`no unit writes '${name}'.`);
  }
}

/**
 * A sparse matrix of `K` rows (`ptr`, `col`, `count`) into its transpose
 * (`toPtr`, `toCol`, `toCount`): each row of the transpose holds its entries
 * in the order of their rows. `cursor` is scratch of `K`.
 */
function transpose(K, ptr, col, count, toPtr, toCol, toCount, cursor) {
  cursor.fill(0, 0, K);
  for (let e = 0; e < ptr[K]; e++) cursor[col[e]]++;
  toPtr[0] = 0;
  for (let j = 0; j < K; j++) {
    toPtr[j + 1] = toPtr[j] + cursor[j];
    cursor[j] = toPtr[j];
  }
  for (let i = 0; i < K; i++) {
    for (let e = ptr[i]; e < ptr[i + 1]; e++) {
      const at = cursor[col[e]]++;
      toCol[at] = i;
      toCount[at] = count[e];
    }
  }
}

/** The parameters of an example: `groups` categories, a 2D layout of 60 iterations. */
function exampleParams(groups) {
  return { groups, dimensions: 2, iterations: 60, threshold: PAGA_THRESHOLD, seed: 0 };
}

/**
 * A labeling and a graph given as each cell's group and the cells its
 * entries name, in that order (a weight of 1 each).
 *
 * @param {number[]} codes
 * @param {number[][]} rows
 */
export function graphOf(codes, rows) {
  const indptr = new Int32Array(rows.length + 1);
  rows.forEach((row, cell) => {
    indptr[cell + 1] = indptr[cell] + row.length;
  });
  return {
    codes: Int32Array.from(codes),
    indptr,
    indices: Int32Array.from(rows.flat()),
    data: new Float32Array(indptr[rows.length]).fill(1),
  };
}

/**
 * A labeling and a directed neighbor graph for an example: `n` cells in
 * `groups` groups (cell `c`'s group is `c mod groups`, the last `ungrouped`
 * in none), each listing `neighbors` others, most of its own group. `spare`
 * elements follow the entries, holding values no graph has.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, groups: number, neighbors: number, ungrouped: number, spare: number}} of
 */
export function exampleCounted(rng, { n, groups, neighbors, ungrouped, spare }) {
  const codes = Int32Array.from({ length: n }, (_, cell) => (cell >= n - ungrouped ? -1 : cell % groups));
  const indptr = new Int32Array(n + 1);
  const listed = [];
  for (let cell = 0; cell < n; cell++) {
    const row = new Set();
    while (row.size < Math.min(neighbors, n - 1)) {
      // Mostly a cell of the same group (the cells of a group are c, c + groups, …), else any.
      const near = rng.below(5) > 0;
      const other = near ? (cell % groups) + groups * rng.below(Math.ceil(n / groups)) : rng.below(n);
      if (other !== cell && other < n) row.add(other);
    }
    const sorted = [...row].sort((x, y) => x - y);
    listed.push(...sorted);
    indptr[cell + 1] = indptr[cell] + sorted.length;
  }
  const indices = new Int32Array(listed.length + spare).fill(-5);
  indices.set(listed);
  const data = new Float32Array(listed.length + spare).fill(NaN);
  data.fill(1, 0, listed.length);
  return { codes, indptr, indices, data };
}
