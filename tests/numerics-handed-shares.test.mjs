/**
 * Handed over, the members of a gang share each call's work evenly, also when the call covers less than the shape's
 * largest. A phase whose units are cut for the largest call it can be given (every row of a graph, the most
 * neighbourhoods, the largest grid) runs a smaller call on the units within it, and the units past it do nothing. Each
 * unit weighs its part of the call (`Phase.weight`), and the handed transport deals units by weight (`engine/share.js`
 * `unitRunsOf`), so every member gets a share of what the call covers, not just a run of units. Shared memory takes
 * units from a counter and reads no weight.
 *
 * Each case walks a program's plan at a shape of a dataset's size, answered as such a run answers it. Each call of the
 * phases named is dealt to six members as the handed transport deals it, and each member holds what its units cover
 * of the call, as the phase declares it (the rows it writes within the call). Each member holds the call's mean share
 * within the most one unit covers, the closest runs of whole units come to it (`layout.js` `assignedRuns`), and some
 * call of each phase leaves units with nothing to cover. `numerics-doublets` holds the
 * doublets' samples to the same.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { unitRunsOf } from '../assets/js/numerics/engine/share.js';
import { checkedStreams, rowsCut, shapeOf, unitsOf } from '../assets/js/numerics/program.js';
import { ABUNDANCE_TEST } from '../assets/js/numerics/programs/abundance-test.js';
import { GRAPH_EIGEN } from '../assets/js/numerics/programs/graph-eigen.js';
import { GRID_CONVOLUTION } from '../assets/js/numerics/programs/grid-convolution.js';
import { NEIGHBOR_SEARCH } from '../assets/js/numerics/programs/neighbor-search.js';
import { NEIGHBORHOODS } from '../assets/js/numerics/programs/neighborhoods.js';
import { NHOOD_COUNTS } from '../assets/js/numerics/programs/nhood-counts.js';
import { PALANTIR_FATES } from '../assets/js/numerics/programs/palantir-fates.js';
import { PCA_KRYLOV } from '../assets/js/numerics/programs/pca-krylov.js';
import { SHORTEST_PATHS } from '../assets/js/numerics/programs/shortest-paths.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { cutsOf } from './helpers/compare-program.mjs';
import { twin } from './helpers/numerics-twin.mjs';

const MEMBERS = 6;

/** The elements of `buffer` (any buffer where null) a unit of a call declares it writes, below element `end`. */
function declared(program, name, S, a, u, buffer = null, end = Infinity) {
  let count = 0;
  program.phases[name].writes(S, a, u, {}, {
    write: (written, from, to) => {
      if (buffer === null || written === buffer) count += Math.max(0, Math.min(to, end) - from);
    },
  });
  return count;
}

/** A plan's calls at shape `S`, each answered by `answers[phase]` (zeros where it names none). */
function plannedCalls(program, S, params, answers = {}) {
  const calls = [];
  const plan = program.plan(S, params);
  for (let step = plan.next(); !step.done;) {
    const [name, ...a] = step.value;
    calls.push([name, a]);
    step = plan.next(Float64Array.from(answers[name]?.(a) ?? new Float64Array(16)));
  }
  return calls;
}

/**
 * Each call of each phase `covers` names, dealt to `MEMBERS` as the handed transport deals it: each member holds the
 * mean share of what the call covers (`covers[phase](S, a, u)`, a unit's part) within one unit's most, and some call
 * of each phase leaves units with nothing.
 */
function assertSharedEvenly(program, S, calls, covers) {
  for (const [name, cover] of Object.entries(covers)) {
    const called = calls.filter(([phase]) => phase === name).map(([, a]) => a);
    assert.ok(called.length > 0, `${program.id}.${name}: the plan calls it`);
    let smaller = 0;
    for (const a of called) {
      const parts = Array.from({ length: unitsOf(program, name, S) }, (_, u) => cover(S, a, u));
      if (parts.includes(0)) smaller++;
      const bounds = unitRunsOf(program, name, S, a, {}, MEMBERS);
      const held = Array.from({ length: MEMBERS }, (_, m) => parts.slice(bounds[m], bounds[m + 1]).reduce((sum, part) => sum + part, 0));
      const unitMost = Math.max(...parts);
      const mean = parts.reduce((sum, part) => sum + part, 0) / MEMBERS;
      assert.ok(held.every(share => Math.abs(share - mean) <= unitMost), `${program.id}.${name} (${a.slice(0, 4).join(', ')}): ${held.join(', ')} a member, ${mean} each, ${unitMost} a unit at most`);
    }
    assert.ok(smaller > 0, `${program.id}.${name}: a call leaves units past it`);
  }
}

/** A run's shape for a program that reads or writes stream `D`, cut as `cut` says. */
const streamedShape = (program, params, lengths, cut) => shapeOf(program, params, lengths, checkedStreams(program, { D: rowsCut(cut) }), { D: 1 });

test('graph-eigen: each segment of a graph of several parts is shared evenly, the smaller ones too', () => {
  // A diffusion map's recipe (`app/compute/kernels/diffmap.js`) on a graph of four parts, each a segment iterated.
  const params = { normalise: 'density', k: 15, block: 24, degree: 20, rounds: 8, seed: 0, smallSegment: 160 };
  const sizes = [12_000, 5000, 2500, 500];
  const n = sizes.reduce((sum, size) => sum + size, 0);
  const S = shapeOf(GRAPH_EIGEN, params, { rowStart: n + 1, column: n * 15, weight: n * 15, rowSelf: 0, perm: n, inv: n, label: n, segStart: n + 1 });
  const starts = sizes.reduce((at, size) => [...at, at.at(-1) + size], [0]);
  const calls = plannedCalls(GRAPH_EIGEN, S, params, {
    count: () => [sizes.length, n, sizes.length],
    segment: a => [starts[a[0]], starts[a[0] + 1]],
    fold: () => [1],
    ritz: () => [0.5],
    choose: () => [params.k, 0],
  });
  // A unit's rows of the segment `[a[0], a[1])`: those it scales of the trivial vector.
  const segmentRows = (S, a, u) => declared(GRAPH_EIGEN, 'trivialScale', S, [a[0], a[1], 1], u, 'trivial');
  const phases = ['trivialNorm', 'trivialScale', 'start', 'project', 'deflate', 'gram', 'rotate', 'product', 'combine', 'largest', 'keep'];
  assertSharedEvenly(GRAPH_EIGEN, S, calls, Object.fromEntries(phases.map(name => [name, segmentRows])));
});

test('abundance-test: the trend\'s and the fits\' rows of the kept neighbourhoods are shared evenly, fewer than the counts hold', () => {
  // Suo's 25 samples, and its neighbourhoods: the counts are made for the most drawn, the test runs on those kept.
  const params = { mode: 'test', groups: 25, columns: 2 };
  const m = 56_195;
  const S = shapeOf(ABUNDANCE_TEST, params, { counts: m * 25, nhoods: 1, kth: m, totals: 25, design: 50 });
  const kept = 51_000;
  const calls = plannedCalls(ABUNDANCE_TEST, S, params, {
    census: () => [51_395, 25, 12, 13, kept, 2, 1],
    collect: () => [0, 49_000],
    trend: () => [0.05],
    test: () => [kept, 4],
  });
  const ql = name => (S, a, u) => declared(ABUNDANCE_TEST, name, S, a, u, 'ql');
  assertSharedEvenly(ABUNDANCE_TEST, S, calls, { profiles: ql('profiles'), fits: ql('fits') });
});

test('palantir-fates: the states\' neighbours and chain are shared evenly when the named categories end at waypoints', () => {
  // States are the waypoints and each named category's end cell that is no waypoint: here every end is one.
  const params = { dims: 10, knn: 30, named: 200 };
  const n = 20_000;
  const waypoints = 1200;
  const S = streamedShape(PALANTIR_FATES, params, { pseudotime: n, sources: waypoints, space: n * 10, nearest: n, bandwidth: 1, terminal: n, endCells: 200 }, { rows: waypoints, row: n });
  const calls = plannedCalls(PALANTIR_FATES, S, params, { states: () => [waypoints, 0, 0] });
  assertSharedEvenly(PALANTIR_FATES, S, calls, {
    neighbors: (S, a, u) => declared(PALANTIR_FATES, 'neighbors', S, a, u, 'scale'),
    chain: (S, a, u) => declared(PALANTIR_FATES, 'chain', S, a, u, 'edge'),
  });
});

test('neighborhoods: the drawn cells and the neighbourhoods are shared evenly, fewer than the most drawn', () => {
  // A tenth of the cells drawn where a tenth have no finite latent row; the neighbourhoods are the distinct refined cells.
  const params = { d: 30, prop: 0.1, seed: 0 };
  const n = 500_000;
  const S = shapeOf(NEIGHBORHOODS, params, { latent: n * 30, distancesIndptr: n + 1, distancesIndices: n * 15, distancesData: n * 15 });
  const calls = plannedCalls(NEIGHBORHOODS, S, params, { place: () => [450_000], mark: () => [41_000], kth: () => [41_000] });
  // A unit declares its cells of the most drawn; it runs those of the call's `a[0]`.
  const within = name => (S, a, u) => declared(NEIGHBORHOODS, name, S, a, u, null, a[0]);
  assertSharedEvenly(NEIGHBORHOODS, S, calls, { refine: within('refine'), kth: within('kth') });
});

test('nhood-counts: the neighbourhoods are shared evenly, fewer than their index holds', () => {
  // Suo's neighbourhoods by 25 samples: the index is as long as the cells drawn, and some refine to the same cell.
  const n = 561_947;
  const m = 56_194;
  const made = 41_000;
  const S = shapeOf(NHOOD_COUNTS, { groups: 25 }, { indptr: n + 1, indices: n * 20, index: m, nhoods: 1, groupOf: n });
  const calls = plannedCalls(NHOOD_COUNTS, S, {}, { totals: () => [n, made], count: () => [made, made * 21] });
  // A unit declares its neighbourhoods of the index's length; it counts those the index holds.
  assertSharedEvenly(NHOOD_COUNTS, S, calls, { count: (S, a, u) => declared(NHOOD_COUNTS, 'count', S, a, u, 'size', made) });
});

test('grid-convolution: each pass and copy of a growing grid is shared evenly, as t-SNE grows it', () => {
  // The whole kernel (FIt-SNE's) on a 2D grid of three fields that grows to its largest.
  const calls = [24, 60, 120, 216].map(points => ({ signal: [points, points], radius: [points - 1, points - 1] }));
  const params = { dims: 2, fields: 3, calls };
  const signal = calls.reduce((sum, call) => sum + 3 * call.signal[0] * call.signal[1], 0);
  const kernel = calls.reduce((sum, call) => sum + (call.radius[0] + 1) * (call.radius[1] + 1), 0);
  const S = shapeOf(GRID_CONVOLUTION, params, { signal, kernel });
  const planned = plannedCalls(GRID_CONVOLUTION, S, params);
  const phases = [...new Set(planned.map(([name]) => name))].filter(name => name !== 'convTables' && unitsOf(GRID_CONVOLUTION, name, S) > 1);
  assertSharedEvenly(GRID_CONVOLUTION, S, planned, Object.fromEntries(phases.map(name => [name, (S, a, u) => declared(GRID_CONVOLUTION, name, S, a, u)])));
});

test('shortest-paths: the last block\'s sources are shared evenly, fewer than a block holds', () => {
  const n = 30_000;
  const sources = 25 * 48 + 20;
  const S = streamedShape(SHORTEST_PATHS, {}, { rowStart: n + 1, column: n * 15, weight: n * 15, inv: n, sources }, { rows: sources, row: n, blockRows: 48 });
  const calls = plannedCalls(SHORTEST_PATHS, S, {}, { weights: () => [0.5, 4, 0] });
  assertSharedEvenly(SHORTEST_PATHS, S, calls, { paths: (S, a, u) => declared(SHORTEST_PATHS, 'paths', S, a, u, 'rowStats') });
});

test('neighbor-search: the finite rows, the last batch\'s trees and the recall\'s sample are shared evenly', () => {
  const params = { d: 13, k: 6, kappa: 9, join: 9, trees: 20, leafSize: 12, rounds: 12, delta: 0.001, seed: 7 };
  // A unit's rows among the `m` finite ones, which come first: those it settles of them.
  const finiteRows = (S, m, u) => declared(NEIGHBOR_SEARCH, 'settle', S, [m], u, 'indices0', m * S.kappa) / S.kappa;
  const covers = {
    trees: (S, a, u) => (a[0] + u < S.trees ? 1 : 0),
    init: (S, a, u) => finiteRows(S, a[2], u),
    // A range of the finite rows reads every finite row's list.
    reverse: (S, a, u) => (declared(NEIGHBOR_SEARCH, 'reverse', S, a, u, 'reverseIndices', a[1] * S.join) > 0 ? a[1] : 0),
    join: (S, a, u) => finiteRows(S, a[1], u),
    settle: (S, a, u) => finiteRows(S, a[0], u),
  };
  const answers = finite => ({ finite: () => [finite, 0], apart: () => [1], join: () => [0, 0] });
  // Two fifths of the rows not finite (a modality's cells left out of a joint latent).
  const n = 100_000;
  const S = shapeOf(NEIGHBOR_SEARCH, params, { latent: n * 13 });
  assertSharedEvenly(NEIGHBOR_SEARCH, S, plannedCalls(NEIGHBOR_SEARCH, S, params, answers(60_000)), covers);
  // Fewer finite rows than the recall samples: each unit samples its stretch of them (one cell of each).
  const few = shapeOf(NEIGHBOR_SEARCH, params, { latent: 10_000 * 13 });
  const sampled = (S, a, u) => Math.max(0, Math.min(S.sample, a[0], (u + 1) * (S.sample / S.sampleUnits)) - u * (S.sample / S.sampleUnits));
  assertSharedEvenly(NEIGHBOR_SEARCH, few, plannedCalls(NEIGHBOR_SEARCH, few, params, answers(1200)), { recall: sampled });
});

test('pca-krylov: each group\'s fold of the basis is shared evenly, the first blocks\' fewer columns too', () => {
  // Three groups of their own genes, nine blocks of the Krylov basis: block i folds (i + 1)·l of its rows.
  const example = PCA_KRYLOV.examples.find(({ params }) => params.values === 'norm' && params.groups !== undefined);
  const params = { ...example.params, q: 8 };
  const [cut] = cutsOf(PCA_KRYLOV, example.params, example.inputs(makeStream(1)));
  const calls = [];
  let S = null;
  const fold = PCA_KRYLOV.phases.foldP;
  const watched = Object.freeze({
    ...PCA_KRYLOV,
    phases: Object.freeze({
      ...PCA_KRYLOV.phases,
      foldP: Object.freeze({
        ...fold,
        run(c, u, a, t) {
          S = c.S;
          if (u === 0) calls.push(['foldP', Array.from(a)]);
          return fold.run(c, u, a, t);
        },
      }),
    }),
  });
  runInline(watched, { params, inputs: cut.inputs, slots: cut.slots, kernels: twin });
  assertSharedEvenly(PCA_KRYLOV, S, calls, { foldP: (S, a, u) => declared(PCA_KRYLOV, 'foldP', S, a, u, 'P') });
});
