/**
 * @fileoverview Which cells lie beside which in a tissue: a directed graph
 * of the cells of each section, by one of three rules (squidpy's
 * `spatial_neighbors_knn`, `_radius` and `_grid`).
 *
 * - `nearest`: the `k` nearest other cells of a cell's section, an equal
 *   distance to the smaller row; all of them where there are fewer.
 * - `within`: every other cell of its section at `radius` or nearer.
 * - `grid`: spots on a grid. The `k` nearest closer than `CUT` times the
 *   section's median distance to them, which drops the far ones a spot at
 *   the edge finds; and with `rings` above 1, every spot reached in as many
 *   steps. A distance is the steps to it, not a length.
 *
 * An edge goes from a cell to its neighbor and has weight 1. The distances
 * are of the cells' own coordinates (`../section-tree.js`), so where the
 * sections lie changes nothing.
 *
 * How many edges `within` and several rings make is not known before the
 * search, so a run of them is two: with `entries` null a run counts them
 * (`counted`: them, and the most a cell has) and writes none, and a
 * second run, given both (`entries`, `widest`), writes them. The other rules know how many there can be.
 *
 * **Where the lists lie.** The nearest are searched for in the tree's order,
 * where cells that lie together follow each other, and a graph is in the
 * rows' own. The rules whose lists are the graph (`nearest`, and one ring)
 * keep each worker's lists with it, gather them on the first, and put them
 * by row there: where no memory is shared nobody else holds a list. Several
 * rings are walked from list to list, so every worker holds them all; those
 * and `within` write the graph by rows (`../program.js` `BufferSpec.held`).
 *
 * Inputs: `sectionTreeInputs` (`./section-tree.js`). Params: `dim`,
 * `codes`, `withins`, `rule`, `k` (`nearest`, `grid`), `radius` (`within`),
 * `rings` (`grid`), `entries` and `widest`. Outputs: the graph in rows,
 * columns ascending: `indptr`, `indices` (i32), `distances` and `ones`
 * (f32); and `counted` (f64). Summary: `placed` (the cells in a section), `sections`, `entries`,
 * `widest` (the most neighbors of a cell), `alone` (the cells with none),
 * `neighbors` (the median cell's), and `distance`: the median distance of
 * the `k` nearest, a length under `grid` too (0 under `within`, which looks
 * no nearest up).
 *
 * Refuses, with the facts a sentence needs (`../refusal.js`), a graph of no
 * edge: `none-within-distance` (`within`) and `no-tissue-neighbor` (the
 * others), with the `cells` placed and their `sections`.
 *
 * @module numerics/programs/tissue-neighbors
 */

import { formatCountOf } from '../../utils/format-units.js';
import { sortRangeCarried } from '../../utils/radix-order.js';
import { medianInPlace } from '../order-stats.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { nearestInSection, withinInSection } from '../section-tree.js';
import {
  SECTION_TREE_RATES, buildSectionTree, exampleTissue, sectionTreeBuffers, sectionTreeInputs, sectionTreePhases, sectionTreeShapeOf, sectionTreeWork,
} from './section-tree.js';
import { walkFirst, walkParts, walkUnitsOf } from './space-tree.js';
import { MEDIAN_RATES, medianPhases, medianWork, walkMedian } from './walk-median.js';

/** The rules, by the number a run's shape holds. */
const RULES = Object.freeze({ nearest: 0, within: 1, grid: 2 });

/** What times a section's median distance is too far for a neighbor on its grid (squidpy's `GridBuilder`). */
const CUT = 1.3;

/** The most units of rows, and the least rows of one: a cut of the data, not of the workers. */
const ROW_UNITS = 256;
const ROWS_LEAST = 1024;

/** The columns of a row sorted by insertion at most; more by the radix sort. */
const SMALL_ROW = 32;

/** Entries before the end of a 32-bit row pointer. */
const POINTER_MOST = 2 ** 31 - 1;

/** The first row of unit `u`; unit `u + 1`'s is past its last. */
const rowFirst = (S, u) => Math.min(S.treeRows, u * S.rowsAUnit);

/** The rows of unit `u`, for the phases that write the graph by them. */
const rowsOf = (S, u) => /** @type {[number, number]} */ ([rowFirst(S, u), rowFirst(S, u + 1)]);

/** The counts of the units, each its own, after the most a row has of them all and the rows with none (`tallyRow`). */
function mergeCounts(parts, units, out) {
  for (let u = 0; u < units; u++) {
    out[2 + u] = parts[u * 3];
    out[0] = Math.max(out[0], parts[u * 3 + 1]);
    out[1] += parts[u * 3 + 2];
  }
}

/** Row `i` has `count` neighbors, and `placed` says whether it is in the tree: into `size` and a unit's partials. */
function tallyRow(size, part, i, count, placed) {
  size[i] = count;
  part[0] += count;
  if (count > part[1]) part[1] = count;
  if (placed && count === 0) part[2]++;
}

/** How far a neighbor on the grid of the section of position `p` is at most, by the median of the section's. */
const reachOf = (v, p) => v.cut[v.sectionAt[p]];

/** How many of the `count` squared distances from `at` are of a neighbor closer than `reach`. */
function nearEnough(squared, at, count, reach) {
  let near = 0;
  for (let s = 0; s < count; s++) if (Math.sqrt(squared[at + s]) < reach) near++;
  return near;
}

/** How the graph's entries are held where no memory is shared: by the first worker, which puts the lists by row, or by the rows each worker writes. */
const writtenOf = S => (S.listed === 1 ? { first: true } : S.writes === 1 ? { held: { entries: 'indptr' } } : {});

/** What unit `u` of a call that writes the graph writes: its rows' pointers, and their entries, which begin at `a[u]`. */
function graphWrites(S, a, u, P, into) {
  into.write('indptr', rowFirst(S, u), rowFirst(S, u + 1) + (u === S.rowUnits - 1 ? 1 : 0));
  if (a[u] === a[u + 1]) return;
  into.write('indices', a[u], a[u + 1]);
  into.write('distances', a[u], a[u + 1]);
  into.write('ones', a[u], a[u + 1]);
}

/** `count` columns of `found` ascending, `carried` beside them: where each was. */
function sortColumns(found, carried, count, spareFound, spareCarried) {
  for (let at = 0; at < count; at++) carried[at] = at;
  if (count > SMALL_ROW) {
    sortRangeCarried(found, carried, 0, count, spareFound, 0, spareCarried, 0);
    return;
  }
  for (let at = 1; at < count; at++) {
    const column = found[at];
    let s = at;
    while (s > 0 && found[s - 1] > column) {
      found[s] = found[s - 1];
      carried[s] = carried[s - 1];
      s--;
    }
    found[s] = column;
    carried[s] = at;
  }
}

/**
 * The spots reached from row `i` in at most `S.rings` steps over the grid's
 * edges: how many, and, where `found` is given, their rows and their steps.
 * `seen` holds no `i + 1` yet.
 */
function ringsOf(S, v, i, seen, queue, found, steps) {
  const { treePlace, nearInOrder, nearSquared } = v;
  const { k } = S;
  queue[0] = i;
  seen[i] = i + 1;
  let from = 0;
  let to = 1;
  for (let ring = 1; ring <= S.rings && from < to; ring++) {
    const end = to;
    for (; from < end; from++) {
      const p = treePlace[queue[from]];
      const reach = reachOf(v, p);
      for (let at = p * k; at < (p + 1) * k; at++) {
        const j = nearInOrder[at];
        if (j < 0 || Math.sqrt(nearSquared[at]) >= reach || seen[j] === i + 1) continue;
        seen[j] = i + 1;
        if (found !== null) {
          found[to - 1] = j;
          steps[to - 1] = ring;
        }
        queue[to++] = j;
      }
    }
  }
  return to - 1;
}

export const TISSUE_NEIGHBORS = defineProgram({
  id: 'tissue-neighbors',
  wasm: false,

  shape(params, lengths) {
    const refuse = (code, words) => {
      throw Object.assign(new RangeError(`Program 'tissue-neighbors': ${words}`), { code });
    };
    const { rule, k = 0, radius = 0, rings = 1, entries = null, widest = 0 } = params;
    if (!Object.hasOwn(RULES, rule)) refuse('tissue-neighbors-rule', `rule is ${String(rule)}, not one of ${Object.keys(RULES).join(', ')}.`);
    const listed = rule !== 'within';
    if (listed && (!Number.isSafeInteger(k) || k < 1)) refuse('tissue-neighbors-k', `k is ${String(k)}, not a whole number of 1 or more.`);
    if (!listed && !(Number.isFinite(radius) && radius > 0)) refuse('tissue-neighbors-radius', `radius is ${String(radius)}, not a length above 0.`);
    if (!Number.isSafeInteger(rings) || rings < 1) refuse('tissue-neighbors-rings', `rings is ${String(rings)}, not a whole number of 1 or more.`);
    const S = sectionTreeShapeOf('tissue-neighbors', params, lengths);
    const n = S.treeRows;
    // A rule whose edges are known before the search: at most `k` a cell.
    const known = listed && (rule !== 'grid' || rings === 1);
    const most = known ? n * k : entries ?? 0;
    if (!Number.isSafeInteger(most) || most < 0) refuse('tissue-neighbors-entries', `entries is ${String(entries)}, not how many neighbors there are.`);
    if (most > POINTER_MOST) refuse('tissue-neighbors-row-pointer-range', `${formatCountOf(most, 'neighbor')} are more than a 32-bit row pointer counts.`);
    const rowsAUnit = Math.max(ROWS_LEAST, Math.ceil(n / ROW_UNITS));
    return {
      ...S,
      rule: RULES[rule],
      k: listed ? k : 0,
      rings: rule === 'grid' ? rings : 1,
      grid: rule === 'grid' ? 1 : 0,
      // Whether the lists are the graph, put by row on the first worker (the module overview).
      listed: known ? 1 : 0,
      writes: known || entries !== null ? 1 : 0,
      entriesMost: most,
      // The columns a row's scratch holds: the nearest looked up, or the most a row is said to have.
      widest: known ? k : Math.max(listed ? k : 0, widest),
      rowsAUnit,
      rowUnits: Math.max(1, Math.ceil(n / rowsAUnit)),
    };
  },

  buffers: S => ({
    ...sectionTreeInputs(S),
    ...sectionTreeBuffers(S),
    // The k nearest of each position, their rows ascending, −1 past the section's others, and their squared distances.
    nearInOrder: { type: 'i32', role: 'state', ...(S.listed === 1 ? walkParts(S.treeRows, S.k) : { length: S.treeRows * S.k }) },
    nearSquared: { type: 'f64', role: 'state', ...(S.listed === 1 ? walkParts(S.treeRows, S.k) : { length: S.treeRows * S.k }) },
    // Each section's farthest neighbor on its grid.
    cut: { type: 'f64', length: S.grid * S.sections, role: 'state' },
    // Counted once the tree is made, which reads the codes by row no more.
    size: { type: 'i32', length: S.treeRows, role: 'state', over: 'treeCode' },
    // A median's values, which its selection reorders: every cell's neighbors, or on a grid every section's distances.
    spans: { type: 'f64', length: S.treeRows * (S.grid === 1 ? S.k : 1), role: 'scratch' },
    begins: { type: 'f64', length: S.grid * (S.sections + 1), role: 'scratch' },
    seen: { type: 'i32', length: S.rings > 1 ? S.treeRows : 0, role: 'scratch' },
    queue: { type: 'i32', length: S.rings > 1 ? S.treeRows + 1 : 0, role: 'scratch' },
    // One row's columns, their squared distances (its steps, on a grid) and their order.
    found: { type: 'u32', length: S.widest, role: 'scratch' },
    span: { type: 'f64', length: S.widest, role: 'scratch' },
    carried: { type: 'i32', length: S.widest, role: 'scratch' },
    spareFound: { type: 'u32', length: S.widest, role: 'scratch' },
    spareCarried: { type: 'i32', length: S.widest, role: 'scratch' },
    indptr: { type: 'i32', length: S.writes * (S.treeRows + 1), role: 'output', ...(S.listed === 1 ? { first: true } : {}) },
    indices: { type: 'i32', length: S.entriesMost, role: 'output', ...writtenOf(S) },
    distances: { type: 'f32', length: S.entriesMost, role: 'output', ...writtenOf(S) },
    ones: { type: 'f32', length: S.entriesMost, role: 'output', ...writtenOf(S) },
    counted: { type: 'f64', length: 2, role: 'output' },
  }),

  phases: {
    ...sectionTreePhases(),
    ...medianPhases({ values: 'nearSquared', width: S => S.k }),

    // The nearest of a range of the order: a is the cells in the tree, its root and its slack.
    lists: {
      units: S => walkUnitsOf(S.treeRows),
      scratch: ['found', 'span', 'carried', 'spareFound', 'spareCarried'],
      owns: ['nearInOrder', 'nearSquared'],
      sends: (S, b) => (S.listed === 1 ? 0 : b.nearInOrder + b.nearSquared),
      writes(S, a, u, P, into) {
        into.write('nearInOrder', walkFirst(a[0], u) * S.k, walkFirst(a[0], u + 1) * S.k);
        into.write('nearSquared', walkFirst(a[0], u) * S.k, walkFirst(a[0], u + 1) * S.k);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { sectionAt, sectionCells, nearInOrder, nearSquared, found, span, carried, spareFound, spareCarried } = v;
        const { k, treeDim: dim } = S;
        // The two buffers are cut alike, so a worker's part of either begins at the same value.
        const base = c.from.nearInOrder;
        for (let p = walkFirst(a[0], u), end = walkFirst(a[0], u + 1); p < end; p++) {
          const others = Math.min(k, sectionCells[sectionAt[p]] - 1);
          nearestInSection(v, dim, a[1], a[0], a[2], p, others, found, span);
          sortColumns(found, carried, others, spareFound, spareCarried);
          const at = p * k - base;
          for (let s = 0; s < k; s++) {
            nearInOrder[at + s] = s < others ? found[s] : -1;
            nearSquared[at + s] = s < others ? span[carried[s]] : Infinity;
          }
        }
      },
    },

    // Each section's farthest neighbor on its grid: `CUT` times its median distance.
    cuts: {
      units: () => 1,
      first: true,
      scratch: ['spans', 'begins'],
      sends: (S, b) => b.cut,
      writes: (S, a, u, P, into) => into.write('cut', 0, S.sections),
      run(c, u, a) {
        const { S, v } = c;
        const { sectionAt, sectionCells, nearSquared, cut, spans, begins } = v;
        const { k } = S;
        begins[0] = 0;
        for (let s = 0; s < S.sections; s++) begins[s + 1] = begins[s] + sectionCells[s] * Math.min(k, Math.max(0, sectionCells[s] - 1));
        // Each section's start is its cursor while its distances are laid, then stands at the next one's: moved back.
        for (let p = 0; p < a[0]; p++) {
          const s = sectionAt[p];
          for (let at = p * k, end = at + Math.min(k, sectionCells[s] - 1); at < end; at++) spans[begins[s]++] = Math.sqrt(nearSquared[at]);
        }
        for (let s = S.sections; s > 0; s--) begins[s] = begins[s - 1];
        begins[0] = 0;
        for (let s = 0; s < S.sections; s++) {
          const count = begins[s + 1] - begins[s];
          cut[s] = count === 0 ? 0 : medianInPlace(spans, count, begins[s]) * CUT;
        }
      },
    },

    // Each row's neighbors where the lists are the graph, counted: those of its list, on a grid the ones near enough.
    // Answers what `count` does.
    tally: {
      units: S => S.rowUnits,
      first: true,
      scratch: [],
      sends: (S, b) => b.size,
      writes: (S, a, u, P, into) => into.write('size', rowFirst(S, u), rowFirst(S, u + 1)),
      partial: 3,
      merged: ROW_UNITS + 2,
      merge: mergeCounts,
      run(c, u) {
        const { S, v } = c;
        const { treePlace, nearSquared, sectionAt, sectionCells, size } = v;
        const { k } = S;
        for (let i = rowFirst(S, u), end = rowFirst(S, u + 1); i < end; i++) {
          const p = treePlace[i];
          let count = 0;
          if (p >= 0) {
            count = Math.min(k, sectionCells[sectionAt[p]] - 1);
            if (S.grid === 1) count = nearEnough(nearSquared, p * k, count, reachOf(v, p));
          }
          tallyRow(size, c.part, i, count, p >= 0);
        }
      },
    },

    // Their rows, written from the lists. a is where each unit's rows begin.
    place: {
      units: S => S.rowUnits,
      first: true,
      scratch: [],
      sends: () => 0,
      writes: graphWrites,
      run(c, u, a) {
        const { S, v } = c;
        const { treePlace, nearInOrder, nearSquared, size, indptr, indices, distances, ones } = v;
        const { k } = S;
        let out = a[u];
        for (let i = rowFirst(S, u), end = rowFirst(S, u + 1); i < end; i++) {
          indptr[i] = out;
          if (size[i] === 0) continue;
          const p = treePlace[i];
          const reach = S.grid === 1 ? reachOf(v, p) : Infinity;
          for (let at = p * k, last = out + size[i]; out < last; at++) {
            const span = Math.sqrt(nearSquared[at]);
            if (!(span < reach)) continue;
            indices[out] = nearInOrder[at];
            distances[out] = S.grid === 1 ? 1 : span;
            ones[out++] = 1;
          }
        }
        if (u === S.rowUnits - 1) indptr[S.treeRows] = out;
      },
    },

    // Each row's neighbors, counted. a is the tree's root and its slack. Answers, a unit, how many it has, and of them
    // all the most a row has and the cells with none.
    count: {
      units: S => S.rowUnits,
      scratch: ['seen', 'queue'],
      sends: (S, b) => b.size,
      writes: (S, a, u, P, into) => into.write('size', rowFirst(S, u), rowFirst(S, u + 1)),
      partial: 3,
      merged: ROW_UNITS + 2,
      merge: mergeCounts,
      run(c, u, a) {
        const { S, v } = c;
        const { treePlace, size, seen, queue } = v;
        const most = c.params.radius * c.params.radius;
        if (S.rings > 1) seen.fill(0);
        for (let i = rowFirst(S, u), end = rowFirst(S, u + 1); i < end; i++) {
          const p = treePlace[i];
          let count = 0;
          if (p >= 0) count = S.rings > 1 ? ringsOf(S, v, i, seen, queue, null, null) : withinInSection(v, S.treeDim, a[0], a[1], p, most, null, null);
          tallyRow(size, c.part, i, count, p >= 0);
        }
      },
    },

    // Each row's neighbors, written. a is where each unit's rows begin, then the tree's root and its slack.
    fill: {
      units: S => S.rowUnits,
      rows: rowsOf,
      scratch: ['seen', 'queue', 'found', 'span', 'carried', 'spareFound', 'spareCarried'],
      sends: (S, b) => b.indptr + b.indices + b.distances + b.ones,
      writes: graphWrites,
      run(c, u, a) {
        const { S, v } = c;
        const { treePlace, size, seen, queue, found, span, carried, spareFound, spareCarried, indptr, indices, distances, ones } = v;
        const root = a[S.rowUnits + 1];
        const slack = a[S.rowUnits + 2];
        const most = c.params.radius * c.params.radius;
        // Where the entries this unit's worker holds begin among the graph's.
        const base = c.from.indices;
        if (S.rings > 1) seen.fill(0);
        let out = a[u] - base;
        for (let i = rowFirst(S, u), end = rowFirst(S, u + 1); i < end; i++) {
          indptr[i] = base + out;
          const count = size[i];
          if (count === 0) continue;
          if (S.rings > 1) ringsOf(S, v, i, seen, queue, found, span);
          else withinInSection(v, S.treeDim, root, slack, treePlace[i], most, found, span);
          sortColumns(found, carried, count, spareFound, spareCarried);
          for (let s = 0; s < count; s++, out++) {
            indices[out] = found[s];
            distances[out] = S.rings > 1 ? span[carried[s]] : Math.sqrt(span[carried[s]]);
            ones[out] = 1;
          }
        }
        if (u === S.rowUnits - 1) indptr[S.treeRows] = base + out;
      },
    },

    // The median cell's neighbors. a is the entries and the most a cell has, which it writes.
    middle: {
      units: () => 1,
      first: true,
      scratch: ['spans'],
      sends: (S, b) => b.counted,
      writes: (S, a, u, P, into) => into.write('counted', 0, 2),
      partial: 1,
      run(c, u, a) {
        const { S, v, part } = c;
        const { treePlace, size, spans, counted } = v;
        counted[0] = a[0];
        counted[1] = a[1];
        let count = 0;
        for (let i = 0; i < S.treeRows; i++) if (treePlace[i] >= 0) spans[count++] = size[i];
        part[0] = count === 0 ? 0 : medianInPlace(spans, count);
      },
    },
  },

  *plan(S) {
    const tree = yield* buildSectionTree(S);
    let distance = 0;
    if (S.k > 0) {
      yield ['lists', tree.placed, tree.root, tree.slack];
      const { count, lower, upper } = yield* walkMedian(tree.placed);
      if (count > 0) distance = (Math.sqrt(lower) + Math.sqrt(upper)) / 2;
    }
    if (S.listed === 1) {
      yield ['gather', 'nearInOrder'];
      yield ['gather', 'nearSquared'];
    }
    if (S.grid === 1) yield ['cuts', tree.placed];
    const counted = yield S.listed === 1 ? ['tally'] : ['count', tree.root, tree.slack];
    const [widest, alone] = [counted[0], counted[1]];
    const begins = [0];
    for (let u = 0; u < S.rowUnits; u++) begins.push(begins[u] + counted[2 + u]);
    const entries = begins[S.rowUnits];
    if (entries === 0) throw new KernelRefusal(S.rule === RULES.within ? 'none-within-distance' : 'no-tissue-neighbor', { cells: tree.placed, sections: tree.sections });
    const [neighbors] = yield ['middle', entries, widest];
    if (S.listed === 1) yield ['place', ...begins];
    else if (S.writes === 1) yield ['fill', ...begins, tree.root, tree.slack];
    return {
      summary: { placed: tree.placed, sections: tree.sections, entries, widest, alone, neighbors, distance },
      ...(S.writes === 1 ? { lengths: { indices: entries, distances: entries, ones: entries } } : {}),
    };
  },

  // What a search costs follows what it finds: a list's nearest; within a distance, and over rings, the entries, which
  // a run that counts them does not know and takes as `SEARCHED` a cell.
  work: S => {
    const searched = S.k > 0 ? S.treeRows * S.k : 0;
    const walked = S.writes === 1 ? S.entriesMost : S.treeRows * SEARCHED;
    const written = 1 - S.listed;
    return [
      ...sectionTreeWork(S),
      { phase: 'lists', count: searched, calls: S.k > 0 ? 1 : 0 },
      ...medianWork(searched),
      { phase: 'cuts', count: S.grid * searched, calls: S.grid },
      { phase: 'middle', count: S.treeRows, calls: 1 },
      // The lists put by row on the first worker, or the graph written by rows: the calls of the other are none.
      ...(S.listed === 1 ? ['nearInOrder', 'nearSquared'].map(buffer => ({ exchange: 'gather', buffer, count: 1 })) : []),
      { phase: 'tally', count: S.listed * (S.treeRows + S.grid * searched), calls: S.listed },
      { phase: 'place', count: S.listed * (S.treeRows + searched), calls: S.listed },
      { phase: 'count', count: written * (S.treeRows + walked), calls: written },
      { phase: 'fill', count: written * S.writes * (S.treeRows + walked), calls: written * S.writes },
    ];
  },

  rates: {
    shared: { ...SECTION_TREE_RATES.shared, ...MEDIAN_RATES.shared, lists: 160, cuts: 30, tally: 10, count: 40, middle: 10, place: 10, fill: 60 },
    handed: { ...SECTION_TREE_RATES.handed, ...MEDIAN_RATES.handed, lists: 240, cuts: 30, tally: 10, count: 55, middle: 10, place: 9, fill: 100 },
  },

  examples: [
    {
      name: 'the 6 nearest in sections that lie on top of each other, one of no cell, cells of none, equal distances',
      params: { dim: 2, codes: 5, withins: 1, rule: 'nearest', k: 6 },
      inputs: rng => exampleTissue(rng, { n: 5000, dims: 2, codes: 5, withins: 1, step: 8 }),
    },
    {
      name: 'the 6 nearest in slices of three donors, three coordinates',
      params: { dim: 3, codes: 3, withins: 3, rule: 'nearest', k: 6 },
      inputs: rng => exampleTissue(rng, { n: 700, dims: 3, codes: 3, withins: 3 }),
    },
    {
      name: 'more nearest than the other cells of a section',
      params: { dim: 2, codes: 4, withins: 1, rule: 'nearest', k: 9 },
      inputs: rng => exampleTissue(rng, { n: 24, dims: 2, codes: 4, withins: 1 }),
    },
    {
      name: 'within a distance, counted',
      params: { dim: 2, codes: 5, withins: 1, rule: 'within', radius: 90 },
      inputs: rng => exampleTissue(rng, { n: 3000, dims: 2, codes: 5, withins: 1, step: 8 }),
    },
    {
      name: 'within a distance in one section, written',
      params: { dim: 2, codes: 1, withins: 1, rule: 'within', radius: 200, entries: 90000, widest: 200 },
      inputs: rng => exampleTissue(rng, { n: 1100, dims: 2, codes: 0, withins: 1, step: 8 }),
    },
    {
      name: 'spots on a grid of six neighbors, one ring',
      params: { dim: 2, codes: 2, withins: 1, rule: 'grid', k: 6, rings: 1 },
      inputs: rng => exampleGrid(rng, { side: 24, sections: 2 }),
    },
    {
      name: 'three rings of the grid, counted',
      params: { dim: 2, codes: 2, withins: 1, rule: 'grid', k: 6, rings: 3 },
      inputs: rng => exampleGrid(rng, { side: 24, sections: 2 }),
    },
    {
      name: 'three rings of the grid, written',
      params: { dim: 2, codes: 2, withins: 1, rule: 'grid', k: 6, rings: 3, entries: 60000, widest: 100 },
      inputs: rng => exampleGrid(rng, { side: 24, sections: 2 }),
    },
  ],
});

/** The cells within a distance of a cell, where a run that counts them is priced before it has. */
const SEARCHED = 24;

/**
 * An example's spots: sections of a grid of equilateral triangles, a tenth
 * of the spots left out, in no order.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{side: number, sections: number}} of
 * @returns {{places: Float32Array, laid: Float32Array, codes: Int32Array, within: Int32Array}}
 */
export function exampleGrid(rng, { side, sections }) {
  const spots = [];
  for (let section = 0; section < sections; section++) {
    for (let row = 0; row < side; row++) {
      for (let column = 0; column < side; column++) {
        if (rng.below(10) > 0) spots.push([(column + (row % 2) / 2) * 100 * (section + 1), row * 86.60254 * (section + 1), section]);
      }
    }
  }
  for (let at = spots.length - 1; at > 0; at--) {
    const other = rng.below(at + 1);
    [spots[at], spots[other]] = [spots[other], spots[at]];
  }
  return {
    places: Float32Array.from(spots.flatMap(([x, y]) => [x, y])),
    laid: Float32Array.from(spots.flatMap(([x, y, section]) => [x + section * 9000, y])),
    codes: Int32Array.from(spots, ([, , section]) => section),
    within: new Int32Array(0),
  };
}
