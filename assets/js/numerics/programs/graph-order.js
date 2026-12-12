/**
 * @fileoverview A graph's locality order: its connected components, largest
 * first, each laid out as one contiguous range of rows (a segment) in the
 * order a breadth-first search visits it, and the vertices with no edge
 * last.
 *
 * Why an order: a product of a graph operator with a block of vectors
 * reads, for each row, the rows of the row's neighbours. In the order a
 * file stores its cells those rows lie anywhere in memory, and the product
 * waits on memory; in a locality order they lie near the row, and the
 * product runs several times faster (developer doc 40, the trajectory's
 * numerics, has the measurements and why this order is the one). Why
 * segments: a component is a graph of its own, whose eigenvectors and
 * shortest paths live on it alone, so a solver works on one contiguous
 * range of rows at a time.
 *
 * The method, each phase one unit:
 *
 * 1. **Components.** A breadth-first search from each vertex not yet
 *    reached, in ascending order, each vertex's neighbours in the order its
 *    row holds them (ascending): a component is found whole, its vertices
 *    listed in the order the search visits them, which is its locality
 *    order. A breadth-first order keeps each vertex's neighbours in its own
 *    level or the next: Cuthill & McKee's order (1969) without its
 *    peripheral start and degree sort, which cost several more searches of
 *    the graph for a product barely faster (developer doc 40, the trajectory's numerics).
 * 2. **Their rank.** Components by size, largest first; equal sizes by
 *    their smallest vertex (the one their search started from).
 * 3. **Their place.** Each component's list copied to its segment's rows.
 *
 * The order depends on the graph alone. Only which vertices are joined is
 * read, not a weight: a graph of distances orders as its weights' graph
 * does.
 *
 * A vertex with an entry or a weight of its own (`selfWeight`, the
 * diagonal a reader hands apart) is in a segment; one with neither is
 * isolated, in no segment, and placed after every segment in ascending
 * order.
 *
 * Outputs: `perm` (position p of the order holds vertex `perm[p]`), `inv`
 * (vertex v lies at `inv[v]`), `label` (each vertex's segment, −1 when
 * isolated), `segStart` (segment s is positions `segStart[s] …
 * segStart[s + 1]`; `segments + 1` of them).
 *
 * @module numerics/programs/graph-order
 */

import { formatCountOf } from '../../utils/format-units.js';
import { orderByKey } from '../order-stats.js';
import { AGAIN, defineProgram } from '../program.js';
import { exampleGraph, patternBuffers, patternShapeOf } from './graph-input.js';

/** Entries and vertices a step of a unit visits, about: a checkpoint follows each step. */
const STEP_WORK = 2 ** 16;

/** Where a unit keeps its place between its steps, in its scratch `cursor`. */
const NEXT = 0;
const HEAD = 1;
const TAIL = 2;
const COUNT = 3;
const RANK = 0;
const CURSOR = 4;

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'graph-order': ${words}`);
}

/**
 * A graph's pattern for an example, from its edges: symmetric, columns
 * ascending, each edge once in each of its two rows.
 *
 * @param {number} n
 * @param {ReadonlyArray<readonly [number, number]>} edges
 * @returns {{indptr: Int32Array, indices: Int32Array}}
 */
export function patternOfEdges(n, edges) {
  /** @type {Array<Set<number>>} */
  const rows = Array.from({ length: n }, () => new Set());
  for (const [i, j] of edges) {
    if (i === j) continue;
    rows[i].add(j);
    rows[j].add(i);
  }
  const indptr = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) indptr[i + 1] = indptr[i] + rows[i].size;
  const indices = new Int32Array(indptr[n]);
  for (let i = 0; i < n; i++) indices.set([...rows[i]].sort((left, right) => left - right), indptr[i]);
  return { indptr, indices };
}

/**
 * The edges of an example: two cliques, a path, a star and a cycle, their
 * vertices dealt out over the graph so that no component lies in a range
 * of its own, and `alone` vertices with no edge among them.
 *
 * @param {{below: (n: number) => number}} rng
 * @param {number} alone
 */
function exampleShapes(rng, alone) {
  const sizes = [7, 7, 9, 6, 8];
  const n = sizes.reduce((sum, size) => sum + size, 0) + alone;
  // A shuffle of the vertices, so each shape's vertices are scattered.
  const at = Int32Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [at[i], at[j]] = [at[j], at[i]];
  }
  /** @type {Array<[number, number]>} */
  const edges = [];
  let first = 0;
  const [clique, other, path, star, cycle] = sizes.map(size => {
    const vertices = Array.from(at.subarray(first, first + size));
    first += size;
    return vertices;
  });
  for (const group of [clique, other]) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) edges.push([group[i], group[j]]);
  for (let i = 1; i < path.length; i++) edges.push([path[i - 1], path[i]]);
  for (let i = 1; i < star.length; i++) edges.push([star[0], star[i]]);
  for (let i = 0; i < cycle.length; i++) edges.push([cycle[i], cycle[(i + 1) % cycle.length]]);
  return { n, edges };
}

export const GRAPH_ORDER = defineProgram({
  id: 'graph-order',
  wasm: false,

  shape(params, lengths) {
    const { n, entriesMost } = patternShapeOf('graph-order', lengths);
    if (lengths.selfWeight !== 0 && lengths.selfWeight !== n) refuse(`selfWeight holds ${formatCountOf(lengths.selfWeight, 'value')}: one a vertex (${n}), or none.`);
    return { n, entriesMost, self: lengths.selfWeight === 0 ? 0 : 1 };
  },

  buffers: S => ({
    ...patternBuffers(S),
    selfWeight: { type: 'f32', length: S.self * S.n, role: 'input' },
    // Each vertex's component: 1 + its index in the order found while they are found, 0 for none; then its segment.
    component: { type: 'i32', length: S.n, role: 'state' },
    // The vertices in the order the components' searches found them: component c is found[foundStart[c] … foundStart[c + 1]).
    found: { type: 'i32', length: S.n, role: 'state' },
    foundStart: { type: 'i32', length: S.n + 1, role: 'state' },
    // The components by rank: the largest first.
    ranked: { type: 'i32', length: S.n, role: 'state' },
    order: { type: 'i32', length: S.n, role: 'state' },
    position: { type: 'i32', length: S.n, role: 'state' },
    segmentFirst: { type: 'i32', length: S.n + 1, role: 'state' },
    label: { type: 'i32', length: S.n, role: 'output', over: 'component' },
    perm: { type: 'i32', length: S.n, role: 'output', over: 'order' },
    inv: { type: 'i32', length: S.n, role: 'output', over: 'position' },
    segStart: { type: 'i32', length: S.n + 1, role: 'output', over: 'segmentFirst' },
    cursor: { type: 'i32', length: CURSOR, role: 'scratch' },
    size: { type: 'i32', length: S.n, role: 'scratch' },
  }),

  phases: {
    // Every component by a breadth-first search, from each vertex not yet reached in ascending order. Answers the
    // components, the isolated vertices and the largest component's size.
    components: {
      units: () => 1,
      scratch: ['cursor'],
      sends: (S, b) => b.component + b.found + b.foundStart,
      writes: (S, a, u, P, into) => {
        into.write('component', 0, S.n);
        into.write('found', 0, S.n);
        into.write('foundStart', 0, S.n + 1);
      },
      partial: 3,
      run(c) {
        const { n, self } = c.S;
        const { indptr, indices, selfWeight, component, found, foundStart, cursor } = c.v;
        if (c.step === 0) cursor.fill(0);
        let next = cursor[NEXT];
        let head = cursor[HEAD];
        let tail = cursor[TAIL];
        let count = cursor[COUNT];
        let budget = STEP_WORK;
        while (budget > 0) {
          if (head < tail) {
            const v = found[head++];
            const end = indptr[v + 1];
            for (let p = indptr[v]; p < end; p++) {
              const w = indices[p];
              if (component[w] !== 0) continue;
              component[w] = count;
              found[tail++] = w;
            }
            budget -= end - indptr[v] + 1;
            if (head === tail && tail - foundStart[count - 1] > c.part[2]) c.part[2] = tail - foundStart[count - 1];
            continue;
          }
          if (next === n) break;
          const v = next++;
          budget--;
          if (component[v] !== 0 || (indptr[v + 1] === indptr[v] && !(self === 1 && selfWeight[v] > 0))) continue;
          foundStart[count++] = tail;
          component[v] = count;
          found[tail++] = v;
        }
        cursor[NEXT] = next;
        cursor[HEAD] = head;
        cursor[TAIL] = tail;
        cursor[COUNT] = count;
        if (head < tail || next < n) return AGAIN;
        foundStart[count] = tail;
        c.part[0] = count;
        c.part[1] = n - tail;
        return undefined;
      },
    },

    // The components ranked by size, the largest first, ties to the one found first (its smallest vertex is the smaller).
    rank: {
      units: () => 1,
      scratch: ['size'],
      sends: (S, b) => b.ranked,
      writes: (S, a, u, P, into) => into.write('ranked', 0, a[0]),
      run(c, u, a) {
        const { foundStart, ranked, size } = c.v;
        const count = a[0];
        for (let listed = 0; listed < count; listed++) {
          ranked[listed] = listed;
          size[listed] = foundStart[listed + 1] - foundStart[listed];
        }
        orderByKey(ranked, 0, count, size, true);
      },
    },

    // Each segment's rows, its component's list copied, a component a turn; the isolated vertices last, ascending.
    place: {
      units: () => 1,
      scratch: ['cursor'],
      sends: (S, b) => b.component + b.order + b.position + b.segmentFirst,
      writes: (S, a, u, P, into) => {
        into.write('component', 0, S.n);
        into.write('order', 0, S.n);
        into.write('position', 0, S.n);
        into.write('segmentFirst', 0, S.n + 1);
      },
      run(c, u, a) {
        const { n } = c.S;
        const { component, found, foundStart, ranked, order, position, segmentFirst, cursor } = c.v;
        const segments = a[0];
        if (c.step === 0) {
          // The isolated vertices (no component found them), before the segments relabel the others.
          let place = n - a[1];
          for (let v = 0; v < n; v++) {
            if (component[v] !== 0) continue;
            order[place] = v;
            position[v] = place++;
            component[v] = -1;
          }
          segmentFirst[0] = 0;
          cursor[RANK] = 0;
        }
        let rank = cursor[RANK];
        for (let budget = STEP_WORK; rank < segments && budget > 0; rank++) {
          const listed = ranked[rank];
          let p = segmentFirst[rank];
          for (let at = foundStart[listed], end = foundStart[listed + 1]; at < end; at++, p++) {
            const v = found[at];
            order[p] = v;
            position[v] = p;
            component[v] = rank;
          }
          budget -= p - segmentFirst[rank] + 1;
          segmentFirst[rank + 1] = p;
        }
        cursor[RANK] = rank;
        return rank < segments ? AGAIN : undefined;
      },
    },
  },

  *plan() {
    const found = yield ['components'];
    // A call's answer is the plan's until its next call: what the plan keeps of it is read now.
    const segments = found[0];
    const isolated = found[1];
    const largest = found[2];
    yield ['rank', segments];
    yield ['place', segments, isolated];
    return { summary: { segments, largest, isolated }, lengths: { segStart: segments + 1 } };
  },

  // In vertices and entries visited: one search of the whole graph to find the components, the ranking of at most a
  // component a vertex, and each vertex placed.
  work: S => [
    { phase: 'components', count: S.n + S.entriesMost, calls: 1 },
    { phase: 'rank', count: S.n, calls: 1 },
    { phase: 'place', count: S.n, calls: 1 },

  ],

  // One worker's nanoseconds for one count of each phase's work (each phase is one unit, so one worker runs it), for a
  // price before this machine has run the program: what Suo's stored graph measured in Chromium, the components' as
  // the page measured them on t-SNE's graph at Suo, the engine's parts a run and a call taken out (developer doc 40, the neighbor search).
  // A phase of one unit computes the same way on either transport. The first run's own rates take their place.
  rates: {
    shared: { components: 2.2, rank: 0.65, place: 5.4 },
    handed: { components: 2.2, rank: 0.65, place: 5.4 },
  },

  examples: [
    {
      name: 'two cliques, a path, a star and a cycle scattered, and vertices with no edge',
      params: {},
      inputs: rng => {
        const { n, edges } = exampleShapes(rng, 5);
        return { ...patternOfEdges(n, edges), selfWeight: new Float32Array(0) };
      },
    },
    {
      name: 'planted groups past a step, entries past the graph, vertices alone and weights of their own',
      params: {},
      inputs: rng => {
        const { indptr, indices } = exampleGraph(rng, { n: 6000, groups: 7, degree: 6, alone: 40, spare: 13 });
        // Some vertices with no edge carry a weight of their own: each is a segment of one.
        const selfWeight = new Float32Array(6000);
        for (let v = 6000 - 40; v < 6000; v += 3) selfWeight[v] = 0.5;
        return { indptr, indices, selfWeight };
      },
    },
    {
      name: 'one vertex with a weight of its own',
      params: {},
      inputs: () => ({ indptr: new Int32Array(2), indices: new Int32Array(0), selfWeight: Float32Array.of(1) }),
    },
    {
      name: 'one vertex with no edge',
      params: {},
      inputs: () => ({ indptr: new Int32Array(2), indices: new Int32Array(0), selfWeight: new Float32Array(0) }),
    },
    {
      name: 'no vertex',
      params: {},
      inputs: () => ({ indptr: new Int32Array(1), indices: new Int32Array(0), selfWeight: new Float32Array(0) }),
    },
  ],
});
