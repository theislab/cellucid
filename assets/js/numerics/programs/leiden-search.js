/**
 * @fileoverview The lowest resolution at which Leiden splits two sides of
 * what it clusters apart cleanly: the search behind the plot's Cut and
 * Separate gestures (`app/compute/search.js`).
 *
 * The clustering is Leiden's own (`leiden.js` `leidenPhases`): each rung of
 * a ladder is a unit, clustered at its resolution exactly as a run of
 * `leiden` at that resolution alone clusters it (its draws are keyed by the
 * resolution's value), so a step that computes the resolution found makes
 * the very labels the search judged.
 *
 * **The judge.** Of each side (`left`, `right`: vertices of the graph,
 * ascending, each among those clustered), its majority label among a rung's
 * labels (a vertex with no edge in what is clustered counts as one label,
 * −1; of two labels held as often, the smaller) and the share of the side
 * that holds it. A rung **splits the sides cleanly** where their majority
 * labels differ and each holds at least `share` of its side.
 *
 * **Two ladders.** First `ladder` (ascending), every rung at once. The
 * lowest rung that splits cleanly is the bracket's top. Where a rung lies
 * below it, `refine` rungs lie evenly inside the bracket from that rung
 * (`refineRungs`), every one at once. The answer (`found`) is the lowest
 * rung of the second ladder that splits cleanly, else the bracket's top;
 * the first ladder's lowest rung where that one splits cleanly already; NaN
 * where no rung does. Whether the sides split is not monotone in the
 * resolution (a side's majority comes back as its clusters split further),
 * so the search never halves a bracket: it tests fixed rungs and takes the
 * lowest.
 *
 * The summary: `found`, `tested` (the rungs tested, the first ladder's,
 * then the second's), and of each tested rung `i` its `resolution<i>`,
 * `clusters<i>`, `left<i>` and `right<i>` (the share of each side its
 * majority holds) and `clean<i>` (1 where it splits the sides cleanly).
 *
 * @module numerics/programs/leiden-search
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { exampleGraph } from './graph-input.js';
import { CLUSTERING_STATS, LEIDEN, clusteringBuffers, clusteringShapeOf, leidenPhases, walkedEntries } from './leiden.js';

/** What `judge` keeps of a rung in `judged`: each side's majority label and the share of the side that holds it. */
const JUDGED = 4;

/** What `report` hands the plan of a rung: its resolution, clusters, each side's share and whether it splits cleanly. */
const REPORTED = 5;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'leiden-search': ${words}`), { code });
}

/**
 * `count` resolutions evenly inside `(lo, hi)` into `into` (from 0 on),
 * each rounded to the fewest significant digits that keep them apart and
 * inside: a resolution a person reads (0.19, not 0.18888888888888888), the
 * same in every engine (a number's shortest form at a precision is exactly
 * defined). Makes no array: a unit calls it.
 *
 * @param {number} lo
 * @param {number} hi
 * @param {number} count
 * @param {Float64Array|number[]} into
 */
export function refineRungs(lo, hi, count, into) {
  const at = k => lo + ((hi - lo) * (k + 1)) / (count + 1);
  for (let digits = 1; digits <= 17; digits++) {
    let apart = true;
    for (let k = 0; k < count && apart; k++) {
      into[k] = Number(at(k).toPrecision(digits));
      apart = into[k] > lo && into[k] < hi && (k === 0 || into[k] > into[k - 1]);
    }
    if (apart) return;
  }
  for (let k = 0; k < count; k++) into[k] = at(k);
}

/**
 * The positions among those clustered of a side's vertices (`rows`,
 * ascending), into `into`: themselves where every vertex is clustered, else
 * their places in the subset (ascending as well).
 */
function placeSide(rows, count, subset, restricted, m, into) {
  let at = 0;
  for (let i = 0; i < count; i++) {
    const vertex = rows[i];
    if (restricted === 0) {
      if (vertex < 0 || vertex >= m) refuse('leiden-search-side-vertex-outside', `a side holds the vertex ${vertex}, and the graph has ${formatCountOf(m, 'vertex', 'vertices')}.`);
      into[i] = vertex;
      continue;
    }
    while (at < m && subset[at] < vertex) at++;
    if (at === m || subset[at] !== vertex) refuse('leiden-search-side-vertex-unclustered', `a side holds the vertex ${vertex}, which is not among those clustered.`);
    into[i] = at;
  }
}

/**
 * The majority label of a side (its positions `at`) among `labels`, from
 * `base` on, and how many of the side hold it: a label each is counted in
 * `tally` (at the label + 1, so −1 is counted too), which is left zero.
 */
function majorityOf(labels, base, at, count, tally) {
  for (let i = 0; i < count; i++) tally[labels[base + at[i]] + 1]++;
  let label = 0;
  let most = -1;
  for (let i = 0; i < count; i++) {
    const each = labels[base + at[i]];
    const held = tally[each + 1];
    if (held > most || (held === most && each < label)) {
      label = each;
      most = held;
    }
  }
  for (let i = 0; i < count; i++) tally[labels[base + at[i]] + 1] = 0;
  return { label, most };
}

/**
 * Whether a rung splits the sides cleanly (module overview, "The judge"):
 * their majority labels differ and each holds at least `share` of its side.
 */
function cleanSplit(leftLabel, leftShare, rightLabel, rightShare, share) {
  return leftLabel !== rightLabel && leftShare >= share && rightShare >= share;
}

/**
 * The judge of a rung (module overview) on labels already made: each
 * side's labels in a list of its own (a vertex with no label −1), as a page
 * holds a rung of a ladder computed before (the plot's Separate reads a
 * mounted ladder so). The same rule, and the same answer, as `judge` and
 * `report` give the rung computed here.
 *
 * @param {Int32Array} left - A label a vertex of the left side
 * @param {Int32Array} right
 * @param {number} share
 * @returns {boolean}
 */
export function splitsCleanly(left, right, share) {
  if (left.length === 0 || right.length === 0) refuse('leiden-search-side-empty', 'a side holds no vertex.');
  const judged = [left, right].map(labels => {
    let largest = -1;
    for (let i = 0; i < labels.length; i++) largest = Math.max(largest, labels[i]);
    const at = Int32Array.from({ length: labels.length }, (_, i) => i);
    const { label, most } = majorityOf(labels, 0, at, labels.length, new Int32Array(largest + 2));
    return { label, share: most / labels.length };
  });
  return cleanSplit(judged[0].label, judged[0].share, judged[1].label, judged[1].share, share);
}

const CLUSTERING = leidenPhases((c, u) => c.v.rung[u]);

export const LEIDEN_SEARCH = defineProgram({
  id: 'leiden-search',
  wasm: false,

  shape(params, lengths) {
    const { ladder, refine, share } = params;
    if (!Array.isArray(ladder) || ladder.length === 0 || !ladder.every((value, k) => value > 0 && Number.isFinite(value) && (k === 0 || value > ladder[k - 1]))) {
      refuse('leiden-search-ladder', 'ladder is a list of one or more rising numbers above 0.');
    }
    if (!Number.isSafeInteger(refine) || refine < 0) refuse('leiden-search-refine', `refine is ${String(refine)}, not a whole number of 0 or more.`);
    if (!(share > 0 && share <= 1)) refuse('leiden-search-share', `share is ${String(share)}, not a number above 0 and at most 1.`);
    if (!(lengths.left > 0) || !(lengths.right > 0)) refuse('leiden-search-side-empty', 'each side holds one vertex or more.');
    const S = clusteringShapeOf('leiden-search', params, lengths, Math.max(ladder.length, refine));
    if (S.m === 0) refuse('leiden-search-subset-empty', 'nothing is clustered: the subset holds no vertex.');
    return { ...S, ladder: ladder.length, refine, left: lengths.left, right: lengths.right };
  },

  buffers: S => ({
    ...clusteringBuffers(S),
    left: { type: 'i32', length: S.left, role: 'input' },
    right: { type: 'i32', length: S.right, role: 'input' },
    // Each side's positions among the vertices clustered (`sides`).
    leftAt: { type: 'i32', length: S.left, role: 'state' },
    rightAt: { type: 'i32', length: S.right, role: 'state' },
    // The resolution of each unit in the ladder under way (none above 0: no rung).
    rung: { type: 'f64', length: S.resolutions, role: 'state' },
    judged: { type: 'f64', length: S.resolutions * JUDGED, role: 'state' },
    // A count a label of what is clustered, −1 included.
    tally: { type: 'i32', length: S.m + 1, role: 'scratch' },
  }),

  phases: {
    // One unit: the sides placed among the vertices clustered.
    sides: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.leftAt + b.rightAt,
      writes: (S, a, u, P, into) => {
        into.write('leftAt', 0, S.left);
        into.write('rightAt', 0, S.right);
      },
      run(c) {
        const { m, restricted } = c.S;
        const { left, right, subset, leftAt, rightAt } = c.v;
        placeSide(left, c.S.left, subset, restricted, m, leftAt);
        placeSide(right, c.S.right, subset, restricted, m, rightAt);
      },
    },

    // One unit: the resolutions of a ladder, `a` = [ladder (0: the first, 1: the second), the bracket's bottom and top].
    rungs: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.rung,
      writes: (S, a, u, P, into) => into.write('rung', 0, S.resolutions),
      run(c, u, a) {
        const { rung } = c.v;
        rung.fill(0);
        if (a[0] === 0) {
          for (let k = 0; k < c.params.ladder.length; k++) rung[k] = c.params.ladder[k];
        } else {
          refineRungs(a[1], a[2], c.params.refine, rung);
        }
      },
    },

    ...CLUSTERING,

    // A rung's sides judged: each one's majority label and its share.
    judge: {
      units: S => S.resolutions,
      scratch: ['tally'],
      sends: (S, b) => b.judged,
      writes: (S, a, u, P, into) => into.write('judged', u * JUDGED, (u + 1) * JUDGED),
      run(c, u) {
        if (!(c.v.rung[u] > 0)) return;
        const { m } = c.S;
        const { membership, leftAt, rightAt, judged, tally } = c.v;
        const left = majorityOf(membership, u * m, leftAt, c.S.left, tally);
        const right = majorityOf(membership, u * m, rightAt, c.S.right, tally);
        judged[u * JUDGED] = left.label;
        judged[u * JUDGED + 1] = left.most / c.S.left;
        judged[u * JUDGED + 2] = right.label;
        judged[u * JUDGED + 3] = right.most / c.S.right;
      },
    },

    // One unit: rung `a`'s numbers, for the plan.
    report: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: REPORTED,
      run(c, u, a) {
        const rung = a[0];
        const { judged, stats } = c.v;
        const at = rung * JUDGED;
        const clean = cleanSplit(judged[at], judged[at + 1], judged[at + 2], judged[at + 3], c.params.share);
        c.part[0] = c.v.rung[rung];
        c.part[1] = stats[rung * CLUSTERING_STATS];
        c.part[2] = judged[at + 1];
        c.part[3] = judged[at + 3];
        c.part[4] = clean ? 1 : 0;
      },
    },
  },

  *plan(S) {
    yield ['sides'];
    /** The rungs tested, in order, each as plain numbers. @type {Array<{resolution: number, clusters: number, left: number, right: number, clean: number}>} */
    const tested = [];
    /** Every rung of one ladder clustered and judged; answers the index in `tested` of its lowest clean rung, or −1. */
    function* ladder(which, lo, hi, count) {
      yield ['rungs', which, lo, hi];
      for (let iteration = 0; iteration < S.iterations; iteration++) yield ['iterate', iteration];
      yield ['finish'];
      yield ['judge'];
      let lowest = -1;
      for (let rung = 0; rung < count; rung++) {
        const [resolution, clusters, left, right, clean] = yield ['report', rung];
        if (clean === 1 && lowest < 0) lowest = tested.length;
        tested.push({ resolution, clusters, left, right, clean });
      }
      return lowest;
    }
    const top = yield* ladder(0, 0, 0, S.ladder);
    let found = top < 0 ? Number.NaN : tested[top].resolution;
    if (top > 0 && S.refine > 0) {
      const inside = yield* ladder(1, tested[top - 1].resolution, tested[top].resolution, S.refine);
      if (inside >= 0) found = tested[inside].resolution;
    }
    /** @type {Record<string, number>} */
    const summary = { vertices: S.m, iterations: S.iterations, found, tested: tested.length };
    tested.forEach(({ resolution, clusters, left, right, clean }, i) => {
      summary[`resolution${i}`] = resolution;
      summary[`clusters${i}`] = clusters;
      summary[`left${i}`] = left;
      summary[`right${i}`] = right;
      summary[`clean${i}`] = clean;
    });
    return { summary };
  },

  // A rung is one worker's work from its first move to its last: more workers than rungs would wait.
  workers: (transport, poolSize, S) => Math.min(poolSize, S.resolutions),

  // As Leiden's: in graph entries of the scope, by its share of the vertices; both ladders at most.
  work: S => {
    const entries = S.n === 0 ? 0 : (S.entriesMost * S.m) / S.n;
    const rungs = S.ladder + S.refine;
    const ladders = S.refine === 0 ? 1 : 2;
    return [
      { phase: 'sides', count: S.left + S.right, calls: 1 },
      { phase: 'rungs', count: S.resolutions, calls: ladders },
      { phase: 'iterate', count: S.iterations * rungs * walkedEntries(entries, S.m), calls: ladders * S.iterations },
      { phase: 'finish', count: rungs * entries, calls: ladders },
      { phase: 'judge', count: rungs * (S.left + S.right), calls: ladders },
      { phase: 'report', count: rungs, calls: rungs },
    ];
  },

  // The clustering's phases are Leiden's, at its rates. The others were measured in one thread beside Leiden's
  // `finish` on a cut of Suo and are stated at Leiden's Chromium `finish` rate times their ratio to it (developer
  // doc 40, drawing on the plot). A rung runs on one worker, so the transport changes nothing.
  rates: {
    shared: { sides: 115, rungs: 7000, iterate: LEIDEN.rates.shared.iterate, finish: LEIDEN.rates.shared.finish, judge: 12, report: 2000 },
    handed: { sides: 115, rungs: 7000, iterate: LEIDEN.rates.handed.iterate, finish: LEIDEN.rates.handed.finish, judge: 12, report: 2000 },
  },

  examples: [
    {
      name: 'a cut: two groups of a subset, the sides one in each, two ladders',
      params: { ladder: [0.005, 0.05, 0.3, 1, 3], refine: 4, share: 0.6, iterations: 2, randomness: 0.01, seed: 0, subset: true },
      inputs: rng => {
        const graph = exampleGraph(rng, { n: 360, groups: 6, degree: 6 });
        // Groups 1 and 4 (vertex % 6), the sides the first 20 of each.
        const subset = Int32Array.from({ length: 360 }, (_, vertex) => vertex).filter(vertex => vertex % 6 === 1 || vertex % 6 === 4);
        return {
          ...graph, selfWeight: new Float32Array(0), subset,
          left: subset.filter(vertex => vertex % 6 === 1).slice(0, 20), right: subset.filter(vertex => vertex % 6 === 4).slice(0, 20),
        };
      },
    },
    {
      name: 'separate: every vertex, sides of one vertex each and of vertices with no edge, one ladder',
      params: { ladder: [0.1, 1, 2], refine: 0, share: 0.6, iterations: 2, randomness: 0.01, seed: 7, subset: false },
      inputs: rng => {
        const graph = exampleGraph(rng, { n: 200, groups: 4, degree: 5, alone: 6 });
        return { ...graph, selfWeight: new Float32Array(0), subset: new Int32Array(0), left: Int32Array.of(0), right: Int32Array.of(196, 197, 198, 199) };
      },
    },
    {
      name: 'sides that never split cleanly: both in one group, vertex weights of their own',
      params: { ladder: [0.5, 1], refine: 3, share: 0.6, iterations: 2, randomness: 0.01, seed: 2, subset: true },
      inputs: rng => {
        const graph = exampleGraph(rng, { n: 150, groups: 3, degree: 6 });
        const subset = Int32Array.from({ length: 150 }, (_, vertex) => vertex).filter(vertex => vertex % 3 === 0);
        return {
          ...graph, selfWeight: Float32Array.from({ length: 150 }, () => (rng.below(5) === 0 ? rng.unit() : 0)), subset,
          left: subset.slice(0, 10), right: subset.slice(10, 20),
        };
      },
    },
  ],
});
