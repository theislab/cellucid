/**
 * @fileoverview The ForceAtlas2 layout: positions in two or three
 * dimensions for the vertices of a weighted graph (Jacomy, Venturini,
 * Heymann & Bastian 2014, "ForceAtlas2, a continuous graph layout algorithm
 * for handy network visualization designed for the Gephi software", PLoS ONE
 * 9(6): e98679, doi:10.1371/journal.pone.0098679), written from the paper:
 * scanpy's `tl.draw_graph` with `layout='fa'`.
 *
 * **The forces** on a vertex `n` of degree `deg(n)` (its graph entries), the
 * paper's equation each, summed in this order:
 * - repulsion from every other vertex, `k_r (deg(n) + 1)(deg(m) + 1) / d`
 *   along their direction (Eq. 2; `k_r` the scaling, scanpy's
 *   `scalingRatio` 2), by the Barnes-Hut sum over a tree made again from
 *   every iteration's positions (`../space-tree.js`, `space-tree.js`: θ on
 *   the side of the least cell a node's points share);
 * - gravity towards the origin, `k_g (deg(n) + 1)` (Eq. 4; scanpy's
 *   `gravity` 1);
 * - linear attraction along each edge, `w d` (Eq. 1 and 6, with the edge
 *   weight's influence δ = 1: the graph's connectivities are the weights),
 *   by the vertex's entries in order.
 *
 * Two vertices at one place push nothing, nor pull: a direction of no
 * length is none.
 *
 * **The speeds.** Each vertex's swinging `swg(n) = |F_t(n) − F_{t−1}(n)|` and
 * traction `tra(n) = |F_t(n) + F_{t−1}(n)| / 2` (Eq. 8, 12; the force before
 * the first iteration is 0), summed weighted by `deg + 1` into the graph's
 * (Eq. 11, 13), set the global speed: `τ tra(G) / swg(G)` (Eq. 14, `τ` the
 * tolerance, scanpy's `jitterTolerance` 1), which rises by at most half of
 * the step before's (the paper's note under Eq. 14). The paper leaves the
 * rest of the rule to its implementation (Gephi's, which `fa2_modified`,
 * scanpy's, ports); what is here was chosen by measurement against
 * `fa2_modified`'s first steps (developer doc 40, ForceAtlas2: the printed
 * Eq. 9 and 10 miss them by twice the layout's size, this rule matches them
 * to the float32 they are stored in):
 * - the first global speed is 1;
 * - τ is multiplied by `0.05 √N · tra(G) / N²` (`N` the vertices with a
 *   place), taken no lower than `√(0.05 √N)` and, above that, no higher
 *   than 10;
 * - an efficiency (first 1) multiplies the target: it halves, and the
 *   tolerance is at least `τ`, where the swinging is over twice the
 *   traction; it falls by 0.7 where the swinging is over the tolerated
 *   share of the traction, and rises by 1.3 elsewhere while the speed is
 *   under 1000; it falls no further once at or under 0.05;
 * - a vertex moves by `F_t(n) · s / (1 + √(s · (deg(n) + 1) · swg(n)))`
 *   (the local speed of Eq. 9; `s` the global speed).
 *
 * **Snapshots.** An iteration reads every position of the snapshot the
 * iteration before wrote and writes the other one, so it is a function of
 * that snapshot alone: the tree, every force, then the speed, then the
 * steps. The forces are kept for the next iteration's swinging in the other
 * of two buffers. The graph's sums go through the partials, in unit order.
 *
 * **Rows with no place.** A row of the start with a value that is not
 * finite has no place: it is NaN throughout, is in no tree, and neither
 * pushes, pulls nor is pulled; its degree is still its graph entries.
 * A row is finite throughout or NaN throughout, so one coordinate says
 * which. Forces whose swinging or traction pass what a double holds (a
 * scaling far past any layout's) are refused (`forces-past-double`, with the
 * iteration), never laid out as infinities; so are a graph that joins no two
 * vertices (`no-neighbors`), which would be laid out by repulsion alone, and
 * a start with fewer than two rows that have a place (`too-few-placed`) or
 * with all of them at one (`start-at-one-place`).
 *
 * **Movement.** Each iteration's mean step over the vertices with a place,
 * relative to the layout's size (the root mean square of their distances to
 * the origin, after the step): `movement` by iteration, the diagnostic of
 * whether the iterations were enough. A layout that did not move moved 0.
 *
 * Inputs: `start` (f32, n rows of `dim`; `latent-start`, `spectral-start`
 * or `paga-start` makes it, in its own units), the graph (`graph-input.js`).
 * Outputs: `positions` (f32, n rows of `dim`; NaN for a row with no place)
 * and `movement` (f64, one an iteration). Summary: `vertices`, `placed`,
 * `nonFinite`, `iterations`, `movement` (the last), `speed` (the last global
 * speed), `visits` (the walks' nodes and points, `barnesHutSums`').
 *
 * @module numerics/programs/forceatlas2
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { TREE_LEAF_POINTS, TREE_LEVELS, barnesHutSums } from '../space-tree.js';
import { exampleGraph, graphBuffers, graphShapeOf } from './graph-input.js';
import { exampleLatent, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';
import { TREE_RATES, TREE_SUM_RATES, buildTree, treeBuffers, treePhases, treeShapeOf, treeWork, walkFirst, walkUnitsOf } from './space-tree.js';

/** The first global speed and efficiency: the rule's start (the module overview). */
const FIRST_SPEED = 1;
const FIRST_EFFICIENCY = 1;
/** The paper's note under its Eq. 14: the global speed rises by at most this share of the step before's. */
const SPEED_RISE_MOST = 0.5;
/** The tolerance's estimate from the graph: this times √N, its bounds, the efficiency's steps and least. */
const TOLERANCE_PER_ROOT = 0.05;
const TOLERANCE_MOST = 10;
const SWINGING_ERRATIC = 2;
const EFFICIENCY_ERRATIC = 0.5;
const EFFICIENCY_FALL = 0.7;
const EFFICIENCY_RISE = 1.3;
const EFFICIENCY_LEAST = 0.05;
const SPEED_RISING_BELOW = 1000;

/** The two snapshots of the positions and of the forces, by an iteration's parity. */
const POSITIONS = Object.freeze(['pos0', 'pos1']);
const FORCES = Object.freeze(['force0', 'force1']);

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'forceatlas2': ${words}`), { code });
}

/**
 * The tolerance an iteration's speed is set by (the module overview): `τ`
 * scaled by the estimate from the graph's `placed` vertices and its
 * `traction`, and at least `τ` where the layout swings `erratic`ally.
 *
 * @param {number} traction
 * @param {number} placed
 * @param {number} tolerance - τ
 * @param {boolean} erratic
 * @returns {number}
 */
function toleratedOf(traction, placed, tolerance, erratic) {
  const estimate = TOLERANCE_PER_ROOT * Math.sqrt(placed);
  const tolerated = tolerance * Math.max(Math.sqrt(estimate), Math.min(TOLERANCE_MOST, (estimate * traction) / (placed * placed)));
  return erratic ? Math.max(tolerated, tolerance) : tolerated;
}

/**
 * The visits (a node or a point looked at) a vertex's walk makes, for a
 * price: all the rows at θ = 0 (the direct sum), else
 * `VISITS_AT_ONE[dim] · θ^−VISITS_POWER[dim]` for a large layout, less on a
 * small one, `rows / (rows + VISITS_HALF[dim])` of it (the walk's visits
 * grow with the layout and level off), never more than the rows. Fitted to
 * the walks' own counts (the run's `visits`) on the page, Suo's cells drawn
 * at 3,700 to 150,000 and Pancreas in 2D, Suo and Pancreas in 3D (developer
 * doc 40, ForceAtlas2).
 */
const VISITS_AT_ONE = Object.freeze({ 2: 142, 3: 251 });
const VISITS_POWER = Object.freeze({ 2: 1.7, 3: 2.1 });
const VISITS_HALF = Object.freeze({ 2: 2900, 3: 7740 });
const visitsOf = (rows, dim, theta) => (theta > 0 ? Math.min(rows, (VISITS_AT_ONE[dim] * theta ** -VISITS_POWER[dim] * rows) / (rows + VISITS_HALF[dim])) : rows);

/**
 * A visit's time, in the time of a visit in 2D: an octree's node holds
 * eight children where a quadtree's holds four, and a point three
 * coordinates (developer doc 40, ForceAtlas2).
 */
const VISIT_TIME = Object.freeze({ 2: 1, 3: 1.1 });

export const FORCEATLAS2 = defineProgram({
  id: 'forceatlas2',
  wasm: false,

  shape(params, lengths) {
    const { dim, iterations, scaling, gravity, tolerance, theta, levels, leafPoints } = params;
    if (dim !== 2 && dim !== 3) refuse('forceatlas2-dimensions', `a layout has 2 or 3 dimensions, not ${String(dim)}.`);
    if (!Number.isSafeInteger(iterations) || iterations < 1) refuse('forceatlas2-iterations', `iterations is ${String(iterations)}, not a whole number of 1 or more.`);
    if (!(scaling > 0) || !Number.isFinite(scaling)) refuse('forceatlas2-scaling', `scaling is ${String(scaling)}, not a number above 0.`);
    if (!(gravity >= 0) || !Number.isFinite(gravity)) refuse('forceatlas2-gravity', `gravity is ${String(gravity)}, not a number of 0 or more.`);
    if (!(tolerance > 0) || !Number.isFinite(tolerance)) refuse('forceatlas2-tolerance', `tolerance is ${String(tolerance)}, not a number above 0.`);
    if (!(theta >= 0) || !Number.isFinite(theta)) refuse('forceatlas2-theta', `theta is ${String(theta)}, not a number of 0 or more.`);
    const { n, entriesMost } = graphShapeOf('forceatlas2', lengths);
    if (lengths.start !== n * dim) refuse('forceatlas2-start-length', `the start holds ${formatCountOf(lengths.start ?? 0, 'value')}, not ${dim} for each of the graph's ${formatCountOf(n, 'vertex', 'vertices')}.`);
    const rowUnit = rowUnitOf(n);
    return {
      n, dim, iterations, entriesMost,
      rowUnit, rowUnits: Math.ceil(n / rowUnit),
      ...treeShapeOf('forceatlas2', { rows: n, dim, levels, leafPoints, weighed: true }),
    };
  },

  buffers: S => ({
    start: { type: 'f32', length: S.n * S.dim, role: 'input', row: S.dim },
    ...graphBuffers(S),
    pos0: { type: 'f64', length: S.n * S.dim, role: 'state' },
    pos1: { type: 'f64', length: S.n * S.dim, role: 'state' },
    mass: { type: 'f64', length: S.n, role: 'state' },
    force0: { type: 'f64', length: S.n * S.dim, role: 'state' },
    force1: { type: 'f64', length: S.n * S.dim, role: 'state' },
    // Each placed vertex's Barnes-Hut sum, in the tree's order.
    repulsion: { type: 'f64', length: S.n * S.dim, role: 'state' },
    ...treeBuffers(S),
    positions: { type: 'f32', length: S.n * S.dim, role: 'output', row: S.dim },
    movement: { type: 'f64', length: S.iterations, role: 'output' },
  }),

  phases: {
    ...treePhases({ positions: POSITIONS, masses: 'mass' }),

    // A range of rows: the start as the first snapshot (NaN throughout where a value is not finite), and each
    // vertex's degree plus one, the mass every force weighs it by. Answers the rows' entries.
    begin: {
      units: S => S.rowUnits,
      scratch: [],
      partial: 1,
      sends: (S, bytes) => bytes.pos0 + bytes.mass,
      writes(S, a, u, P, into) {
        into.write('pos0', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim);
        into.write('mass', unitRowFirst(S, u), unitRowEnd(S, u));
      },
      run(c, u) {
        const { dim } = c.S;
        const { start, pos0, mass, indptr } = c.v;
        for (let i = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); i < to; i++) {
          let finite = 0;
          for (let axis = 0; axis < dim; axis++) finite += start[i * dim + axis] - start[i * dim + axis];
          for (let axis = 0; axis < dim; axis++) pos0[i * dim + axis] = finite === 0 ? start[i * dim + axis] : NaN;
          mass[i] = 1 + indptr[i + 1] - indptr[i];
          c.part[0] += indptr[i + 1] - indptr[i];
        }
      },
    },

    // The Barnes-Hut sums at a range of the order's positions: a is the tree's root and its points.
    repel: {
      units: S => walkUnitsOf(S.treeRows),
      scratch: [],
      sends: (S, bytes) => bytes.repulsion,
      writes: (S, a, u, P, into) => into.write('repulsion', walkFirst(a[1], u) * S.treeDim, walkFirst(a[1], u + 1) * S.treeDim),
      partial: 1,
      run(c, u, a) {
        const { treeNodes, treeLinks, treePoints, treeMasses, repulsion } = c.v;
        c.part[0] = barnesHutSums(treeNodes, treeLinks, a[0], treePoints, treeMasses, c.S.treeDim, c.params.theta, walkFirst(a[1], u), walkFirst(a[1], u + 1), repulsion);
      },
    },

    // A range of rows' forces from snapshot a[0], into the force buffer of its parity, and their swinging and
    // traction against the forces before, weighed by the mass. Unit 0 also keeps the last iteration's movement, a[2],
    // at a[1] (none where a[1] is −1).
    force: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, bytes) => bytes.force0 + 8,
      writes(S, a, u, P, into) {
        into.write(FORCES[a[0]], unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim);
        if (u === 0 && a[1] >= 0) into.write('movement', a[1], a[1] + 1);
      },
      partial: 2,
      run(c, u, a) {
        const { dim } = c.S;
        const { scaling, gravity } = c.params;
        const { indptr, indices, data, mass, repulsion, treePlace, movement } = c.v;
        const at = c.v[POSITIONS[a[0]]];
        const now = c.v[FORCES[a[0]]];
        const before = c.v[FORCES[1 - a[0]]];
        if (u === 0 && a[1] >= 0) movement[a[1] | 0] = a[2];
        const three = dim === 3;
        let swinging = 0;
        let traction = 0;
        for (let i = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); i < to; i++) {
          const own = i * dim;
          const place = treePlace[i];
          if (place < 0) {
            for (let axis = 0; axis < dim; axis++) now[own + axis] = 0;
            continue;
          }
          const m = mass[i];
          const x = at[own];
          const y = at[own + 1];
          const z = three ? at[own + 2] : 0;
          // Repulsion (Eq. 2): the tree's sum of the others' masses over their distances, times k_r and this mass.
          const push = scaling * m;
          let fx = push * repulsion[place * dim];
          let fy = push * repulsion[place * dim + 1];
          let fz = three ? push * repulsion[place * dim + 2] : 0;
          // Gravity (Eq. 4) towards the origin.
          const r = Math.sqrt(x * x + y * y + z * z);
          if (r > 0) {
            const pull = (gravity * m) / r;
            fx -= pull * x;
            fy -= pull * y;
            fz -= pull * z;
          }
          // Attraction (Eq. 1, 6): each edge's weight times the distance, towards the other end.
          // A neighbour with no place is NaN throughout (`begin`, `step`): its first coordinate says so.
          for (let e = indptr[i], end = indptr[i + 1]; e < end; e++) {
            const there = indices[e] * dim;
            const dx = at[there] - x;
            if (dx !== dx) continue;
            const w = data[e];
            fx += w * dx;
            fy += w * (at[there + 1] - y);
            if (three) fz += w * (at[there + 2] - z);
          }
          now[own] = fx;
          now[own + 1] = fy;
          if (three) now[own + 2] = fz;
          // Swinging and traction (Eq. 8, 12), weighed (Eq. 11, 13).
          const sx = fx - before[own];
          const sy = fy - before[own + 1];
          const sz = three ? fz - before[own + 2] : 0;
          const tx = fx + before[own];
          const ty = fy + before[own + 1];
          const tz = three ? fz + before[own + 2] : 0;
          swinging += m * Math.sqrt(sx * sx + sy * sy + sz * sz);
          traction += (m * Math.sqrt(tx * tx + ty * ty + tz * tz)) / 2;
        }
        c.part[0] = swinging;
        c.part[1] = traction;
      },
    },

    // A range of rows' steps from snapshot a[0] into the other at the global speed a[1]: the steps' lengths and the
    // squared distances to the origin after them.
    step: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, bytes) => bytes.pos0,
      writes: (S, a, u, P, into) => into.write(POSITIONS[1 - a[0]], unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
      partial: 2,
      run(c, u, a) {
        const { dim } = c.S;
        const { mass, treePlace } = c.v;
        const at = c.v[POSITIONS[a[0]]];
        const into = c.v[POSITIONS[1 - a[0]]];
        const now = c.v[FORCES[a[0]]];
        const before = c.v[FORCES[1 - a[0]]];
        const speed = a[1];
        let steps = 0;
        let squares = 0;
        for (let i = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); i < to; i++) {
          const own = i * dim;
          if (treePlace[i] < 0) {
            for (let axis = 0; axis < dim; axis++) into[own + axis] = NaN;
            continue;
          }
          let swing2 = 0;
          let force2 = 0;
          for (let axis = 0; axis < dim; axis++) {
            const swing = now[own + axis] - before[own + axis];
            swing2 += swing * swing;
            force2 += now[own + axis] * now[own + axis];
          }
          // The local speed (Eq. 9, the module overview).
          const factor = speed / (1 + Math.sqrt(speed * mass[i] * Math.sqrt(swing2)));
          steps += factor * Math.sqrt(force2);
          for (let axis = 0; axis < dim; axis++) {
            const value = at[own + axis] + factor * now[own + axis];
            into[own + axis] = value;
            squares += value * value;
          }
        }
        c.part[0] = steps;
        c.part[1] = squares;
      },
    },

    // A range of rows of the last snapshot, a[0], as float32; unit 0 keeps the last movement, a[2], at a[1].
    answer: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, bytes) => bytes.positions + 8,
      writes(S, a, u, P, into) {
        into.write('positions', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim);
        if (u === 0) into.write('movement', a[1], a[1] + 1);
      },
      run(c, u, a) {
        const { dim } = c.S;
        const { positions, movement } = c.v;
        const at = c.v[POSITIONS[a[0]]];
        if (u === 0) movement[a[1] | 0] = a[2];
        for (let t = unitRowFirst(c.S, u) * dim, to = unitRowEnd(c.S, u) * dim; t < to; t++) positions[t] = at[t];
      },
    },
  },

  *plan(S, params) {
    const [entries] = yield ['begin'];
    if (entries === 0) throw new KernelRefusal('no-neighbors', { cells: S.n });
    let speed = FIRST_SPEED;
    let efficiency = FIRST_EFFICIENCY;
    let placed = 0;
    let visits = 0;
    let movement = 0;
    let leafPoints = S.treeLeafPoints;
    for (let iteration = 0; iteration < S.iterations; iteration++) {
      yield ['round', iteration + 1];
      const which = iteration & 1;
      const tree = yield* buildTree(S, which, leafPoints);
      ({ placed, leafPoints } = tree);
      if (placed < 2) throw new KernelRefusal('too-few-placed', { cells: S.n });
      // Two vertices at one place have no direction to push or pull along: they would stay there.
      if (iteration === 0 && tree.side === 0) throw new KernelRefusal('start-at-one-place', { cells: placed });
      visits += (yield ['repel', tree.root, placed])[0];
      const forces = yield ['force', which, iteration - 1, movement];
      // The global speed (Eq. 11, 13, 14 and the module overview's rule), in plain numbers: the plan keeps nothing.
      const swinging = forces[0];
      const traction = forces[1];
      if (swinging - swinging + traction - traction !== 0) throw new KernelRefusal('forces-past-double', { iteration });
      const erratic = traction > 0 && swinging / traction > SWINGING_ERRATIC;
      const tolerated = toleratedOf(traction, placed, params.tolerance, erratic);
      if (erratic && efficiency > EFFICIENCY_LEAST) efficiency *= EFFICIENCY_ERRATIC;
      // No swinging tolerates any speed, so the rise's limit sets it.
      const target = swinging === 0 ? Infinity : (tolerated * efficiency * traction) / swinging;
      if (swinging > tolerated * traction) {
        if (efficiency > EFFICIENCY_LEAST) efficiency *= EFFICIENCY_FALL;
      } else if (speed < SPEED_RISING_BELOW) efficiency *= EFFICIENCY_RISE;
      speed += Math.min(target - speed, SPEED_RISE_MOST * speed);
      const steps = yield ['step', which, speed];
      // The mean step over the layout's root mean square distance to the origin; nothing moved, 0.
      movement = steps[0] === 0 ? 0 : steps[0] / placed / Math.sqrt(steps[1] / placed);
    }
    yield ['answer', S.iterations & 1, S.iterations - 1, movement];
    return { summary: { vertices: S.n, placed, nonFinite: S.n - placed, iterations: S.iterations, movement, speed, visits } };
  },

  // The rows, the graph's entries and the walks' visits, each iteration, a visit in the time of one in 2D
  // (`VISIT_TIME`): before a run as a walk makes them (`visitsOf`); handed a run's summary (`done`), the visits its
  // walks made, so what a run measured is the time of a visit, whichever the layout's dimensions.
  work: (S, params, done) => [
    { phase: 'begin', count: S.n, calls: 1 },
    ...treeWork(S, S.iterations),
    { phase: 'repel', count: VISIT_TIME[S.dim] * (done === undefined ? S.iterations * S.n * visitsOf(S.n, S.dim, params.theta) : done.visits), calls: S.iterations },
    { phase: 'force', count: S.iterations * (S.n + S.entriesMost), calls: S.iterations },
    { phase: 'step', count: S.iterations * S.n, calls: S.iterations },
    { phase: 'answer', count: S.n, calls: 1 },

  ],

  // One worker's nanoseconds for one count of each phase, as one of a gang of every worker the pool runs takes it,
  // for a price before this machine has run the program, the engine's parts a run and a call taken out, the walks' at
  // their own visits: sharing memory, the mean of 2D and 3D at Suo in the page, on gangs of 8; handed over, between
  // Lung (He) and Suo in 2D, on gangs of 14 (developer doc 40, ForceAtlas2). The first run's own rates take their
  // place.
  rates: {
    shared: { ...TREE_RATES.shared, ...TREE_SUM_RATES.shared, begin: 85, repel: 5.5, force: 9.5, step: 15, answer: 16 },
    handed: { ...TREE_RATES.handed, ...TREE_SUM_RATES.handed, begin: 89, repel: 7.4, force: 20, step: 80, answer: 20 },
  },

  rounds: { word: 'iteration', most: S => S.iterations, behind: (S, params, iteration) => (iteration - 1) / S.iterations },

  examples: [
    {
      name: 'groups in 2D, rows with no place, vertices with no edge, spare room after the entries',
      params: { dim: 2, iterations: 7, scaling: 2, gravity: 1, tolerance: 1, theta: 1.2, levels: TREE_LEVELS[2], leafPoints: TREE_LEAF_POINTS },
      inputs: rng => {
        const start = exampleLatent(rng, 420, 2);
        start[17 * 2 + 1] = NaN;
        start[300 * 2] = -Infinity;
        return { start, ...exampleGraph(rng, { n: 420, degree: 5, alone: 6, spare: 11 }) };
      },
    },
    {
      name: '3D, a finer θ, fewer points in a leaf, weights that are not of [0, 1]',
      params: { dim: 3, iterations: 5, scaling: 1.5, gravity: 0.5, tolerance: 1, theta: 0.8, levels: TREE_LEVELS[3], leafPoints: 2 },
      inputs: rng => ({ start: exampleLatent(rng, 300, 3), ...exampleGraph(rng, { n: 300, degree: 4, weightMost: 37.5 }) }),
    },
    {
      name: 'the direct sum, few levels, no gravity, a looser tolerance',
      params: { dim: 2, iterations: 4, scaling: 2, gravity: 0, tolerance: 10, theta: 0, levels: 3, leafPoints: 4 },
      inputs: rng => ({ start: exampleLatent(rng, 200, 2), ...exampleGraph(rng, { n: 200, degree: 6 }) }),
    },
  ],
});
