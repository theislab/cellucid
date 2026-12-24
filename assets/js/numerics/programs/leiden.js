/**
 * @fileoverview Leiden clusters of a weighted graph (Traag, Waltman & van
 * Eck 2019, "From Louvain to Leiden: guaranteeing well-connected
 * communities"), for modularity with a resolution (Reichardt & Bornholdt's
 * configuration model):
 *
 *     Q = 1/2m · Σ_ij (A_ij − γ · k_i · k_j / 2m) · δ(c_i, c_j)
 *
 * Written from the paper, with the structure of the authors' Java package
 * `networkanalysis` (CWTS, MIT license; no code of it is used). One
 * iteration, level after level until a level merges nothing:
 *
 * 1. **Fast local moving.** Vertices wait in a queue, in a random order.
 *    The one in front moves to the cluster of a neighbour (or to an empty
 *    one) where the quality gains most, and the neighbours it left behind
 *    in other clusters wait again. A move must gain: a vertex stays where
 *    staying is as good, and of two clusters as good the one of the
 *    neighbour of smaller index is taken.
 * 2. **Refinement.** Inside each cluster every vertex starts alone again
 *    and, in a random order, a vertex still alone and well connected to its
 *    cluster joins one of the well-connected groups it gains from joining,
 *    drawn with chances `exp(gain / randomness)`.
 * 3. **Aggregation.** The refined groups become the vertices of the next
 *    level, which starts from the clusters of step 1. A level whose
 *    refinement joined nothing is aggregated by its clusters instead.
 *
 * What makes the result one result: a fixed number of iterations, said in
 * the parameters; `det-math.js`'s `exp`; draws from a stream keyed by the
 * seed, the resolution's own value and the iteration, so a resolution gives
 * the same clusters alone and in a ladder of several; a level's rows summed
 * in one order, from the level under it or from the graph by a rule on
 * their sizes alone.
 *
 * - **A ladder.** Each resolution is a unit of its own: a ladder runs one
 *   resolution a worker.
 * - **The clustering is shared** (`clusteringShapeOf`, `clusteringBuffers`,
 *   `leidenPhases`) with a program that clusters at resolutions of its own
 *   choosing (`leiden-search.js`): each unit at the resolution that program
 *   gives it, the same labels a run of `leiden` at it alone makes.
 * - **A subset** (`params.subset`, the input `subset`: vertices, ascending).
 *   The clusters are of the subgraph the subset induces; the output has one
 *   label a vertex of the subset, in its order.
 * - **A vertex with no edge** inside what is clustered is in no cluster: its
 *   label is −1, and the summary counts such vertices. (In a subset it
 *   keeps whatever it was; the caller says what that is.) Where no vertex has
 *   one there is nothing to cluster: refused from the plan (`no-neighbors`).
 * - **A vertex's own weight** (the input `selfWeight`: a graph's diagonal,
 *   handed over apart from its rows) counts in the vertex's strength and in
 *   the quality, and no move is made for it.
 * - **Labels** are 0, 1, … by falling size, equal sizes by the smaller first
 *   vertex.
 *
 * The graph is as `graph-input.js` says. The summary holds, for each
 * resolution `i` of the ladder, `clusters<i>` and `quality<i>` (Q above).
 *
 * @module numerics/programs/leiden
 */

import { formatCountOf } from '../../utils/format-units.js';
import { exp } from '../det-math.js';
import { AGAIN, defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { below, draw, fmix32, key3, unit } from '../rng.js';
import { exampleGraph, graphBuffers, graphShapeOf } from './graph-input.js';

/** The numbers `finish` keeps of each resolution in `stats`, in this order: clusters, quality, vertices with no edge. */
export const CLUSTERING_STATS = 3;

/** `iterate`'s stated rate (`../program.js` `StatedRate`): a worker alone, and what each other worker of a ladder beside it adds. */
const ITERATE_NS = Object.freeze({ alone: 205, perOther: 26 });

/** The bytes a processor's last cache holds, as the measured ones have it. */
const CACHE_BYTES = 2 ** 25;
/** What an iteration reads and writes of a vertex beside its row's entries: its places in the level's arrays. */
const VERTEX_BYTES = 134;
/** A graph's entry: a neighbor and its weight. */
const ENTRY_BYTES = 8;
/** How much longer than one in the cache an entry whose neighbor is found in memory takes. */
const FAR_ENTRY = 0.8;

/**
 * The entries an iteration walks, each counted as what it takes: the
 * vertices are visited in a random order and their neighbors lie anywhere,
 * so of a graph the processor's cache does not hold with its working memory
 * (`CACHE_BYTES`), the share of them past it is read from memory, each
 * `FAR_ENTRY` longer. Developer doc 40, the ladder, has the measurement.
 *
 * @param {number} entries - Of the vertices clustered
 * @param {number} vertices
 * @returns {number}
 */
export function walkedEntries(entries, vertices) {
  const bytes = entries * ENTRY_BYTES + vertices * VERTEX_BYTES;
  return entries * (1 + FAR_ENTRY * Math.max(0, 1 - CACHE_BYTES / bytes));
}

/**
 * Where an iteration (`iterate`) stands between its steps, in its scratch
 * `progress`, by these places: the stage its next step runs (`MOVE`,
 * `REFINE`, `LEVEL_UP`), whether its level is above the graph, the level's
 * vertices and the range of their ids, which of the two net arrays the last
 * level was gathered into, where its entries begin and how many, the draws
 * taken, the vertices clustered and their total strength, and a level's
 * clusters and groups once it is refined.
 */
const AT_STAGE = 0;
const AT_UPPER = 1;
const AT_VERTICES = 2;
const AT_RANGE = 3;
const AT_TURN = 4;
const AT_NET = 5;
const AT_NET_ENTRIES = 6;
const AT_DRAWN = 7;
const AT_COUNT = 8;
const AT_TOTAL = 9;
const AT_CLUSTERS = 10;
const AT_GROUPS = 11;
const PROGRESS = 12;

/** The stages of a level, a step each: the moves, the refinement, the next level gathered. */
const MOVE = 0;
const REFINE = 1;
const LEVEL_UP = 2;

/** @returns {never} */
function refuse(id, code, words) {
  throw Object.assign(new RangeError(`Program '${id}': ${words}`), { code });
}

const BITS = new DataView(new ArrayBuffer(8));

/**
 * The key of the draws of one iteration at one resolution: keyed by the
 * resolution's value, not by its place in a ladder. Its draws are taken one
 * after another, `draw(key, drawn)` for `drawn` 1, 2, …: the sequential
 * stream `rng.js` `makeStream` makes of the same seed, counted in a number
 * the unit keeps, so a run makes no stream.
 */
function streamKeyOf(seed, resolution, iteration) {
  BITS.setFloat64(0, resolution, true);
  return fmix32(key3(seed ^ BITS.getUint32(0, true), BITS.getUint32(4, true), iteration) >>> 0);
}

/**
 * `count` vertices (those of `list`, or 0 … count − 1) into `into`, in a
 * random order: the draws after the `drawn` already taken of `key`'s
 * stream. Answers how many it has taken then.
 */
function shuffled(into, list, count, key, drawn) {
  for (let i = 0; i < count; i++) into[i] = list === null ? i : list[i];
  for (let i = count - 1; i > 0; i--) {
    const j = below(draw(key, ++drawn), i + 1);
    const kept = into[i];
    into[i] = into[j];
    into[j] = kept;
  }
  return drawn;
}

/**
 * The ids `of[vertex]` of a level's vertices renumbered 0, 1, … in the
 * order the vertices meet them; answers how many there are. `seen` is
 * scratch over the ids' range `[0, range)`.
 */
function renumbered(of, list, count, range, seen) {
  seen.fill(-1, 0, range);
  let ids = 0;
  for (let i = 0; i < count; i++) {
    const vertex = list === null ? i : list[i];
    const id = of[vertex];
    if (seen[id] < 0) seen[id] = ids++;
    of[vertex] = seen[id];
  }
  return ids;
}

/**
 * The loops over a level's entries, for one kind of level. The first
 * level reads the graph's float32 weights and the levels above it float64
 * sums; each kind has its own copy of the loops, so an engine compiles each
 * for the one kind of array it sees.
 *
 * A level is `start`, `index`, `weight` (its rows) and `strength`; its
 * vertices and its cluster ids are of `[0, range)`. `s.cluster[k]` is −1 for
 * a vertex of the first level that is not clustered.
 */
function levelLoops() {
  /**
   * Fast local moving. `s.queue` holds the level's `count` vertices in the
   * order they first wait; `s.cluster` their clusters, changed in place.
   */
  function move(count, range, start, index, weight, strength, s, perStrength) {
    const { queue, cluster, groupWeight, groupSize, spare: unused, stable, edgeWeight, neighbour } = s;
    groupWeight.fill(0, 0, range);
    groupSize.fill(0, 0, range);
    stable.fill(0, 0, range);
    for (let i = 0; i < count; i++) {
      const vertex = queue[i];
      groupWeight[cluster[vertex]] += strength[vertex];
      groupSize[cluster[vertex]]++;
    }
    // Clusters no vertex is in: one of them is always among a vertex's choices.
    let free = 0;
    for (let id = range - 1; id >= 0; id--) {
      if (groupSize[id] === 0) unused[free++] = id;
    }
    let head = 0;
    let waiting = count;
    while (waiting > 0) {
      const vertex = queue[head];
      head = head + 1 === count ? 0 : head + 1;
      waiting--;
      const from = cluster[vertex];
      const own = strength[vertex];
      groupWeight[from] -= own;
      groupSize[from]--;
      if (groupSize[from] === 0) unused[free++] = from;
      let found = 0;
      neighbour[found++] = unused[free - 1];
      const rowEnd = start[vertex + 1];
      for (let e = start[vertex]; e < rowEnd; e++) {
        const id = cluster[index[e]];
        if (id < 0) continue;
        if (edgeWeight[id] === 0) neighbour[found++] = id;
        edgeWeight[id] += weight[e];
      }
      let best = from;
      let gain = edgeWeight[from] - own * groupWeight[from] * perStrength;
      for (let i = 0; i < found; i++) {
        const id = neighbour[i];
        const there = edgeWeight[id] - own * groupWeight[id] * perStrength;
        if (there > gain) {
          best = id;
          gain = there;
        }
        edgeWeight[id] = 0;
      }
      edgeWeight[from] = 0;
      groupWeight[best] += own;
      groupSize[best]++;
      if (best === unused[free - 1]) free--;
      stable[vertex] = 1;
      if (best === from) continue;
      cluster[vertex] = best;
      // Its neighbours in other clusters may now gain from a move: they wait again.
      for (let e = start[vertex]; e < rowEnd; e++) {
        const other = index[e];
        if (stable[other] === 1 && cluster[other] !== best) {
          stable[other] = 0;
          let at = head + waiting;
          if (at >= count) at -= count;
          queue[at] = other;
          waiting++;
        }
      }
    }
  }

  /**
   * Refinement. `s.queue` holds the level's `count` vertices in the order
   * they are visited; `s.refined` is left holding each vertex's group, a
   * vertex id of the level. Its draws are the ones after the `drawn` already
   * taken of `key`'s stream (`streamKeyOf`); answers how many are taken then.
   */
  function refine(count, clusters, start, index, weight, strength, s, perStrength, randomness, key, drawn) {
    const { queue, cluster, refined, refinedWeight, groupWeight: clusterWeight, toOwn, toRest, joined, edgeWeight, neighbour, chance, cumulative } = s;
    clusterWeight.fill(0, 0, clusters);
    for (let i = 0; i < count; i++) {
      const vertex = queue[i];
      const own = cluster[vertex];
      refined[vertex] = vertex;
      refinedWeight[vertex] = strength[vertex];
      clusterWeight[own] += strength[vertex];
      joined[vertex] = 0;
      // What ties the vertex to the rest of its cluster.
      let sum = 0;
      for (let e = start[vertex], rowEnd = start[vertex + 1]; e < rowEnd; e++) {
        if (cluster[index[e]] === own) sum += weight[e];
      }
      toOwn[vertex] = sum;
      toRest[vertex] = sum;
    }
    for (let i = 0; i < count; i++) {
      const vertex = queue[i];
      // A vertex others have joined stays where it is; so does one not well connected to its cluster.
      if (joined[vertex] === 1) continue;
      const own = cluster[vertex];
      const mine = strength[vertex];
      const whole = clusterWeight[own];
      if (toRest[vertex] < mine * (whole - mine) * perStrength) continue;
      refinedWeight[vertex] = 0;
      toRest[vertex] = 0;
      let found = 0;
      neighbour[found++] = vertex;
      for (let e = start[vertex], rowEnd = start[vertex + 1]; e < rowEnd; e++) {
        const other = index[e];
        if (cluster[other] !== own) continue;
        const group = refined[other];
        if (edgeWeight[group] === 0) neighbour[found++] = group;
        edgeWeight[group] += weight[e];
      }
      // The gain of joining each well-connected group; staying alone gains 0.
      let most = 0;
      for (let at = 0; at < found; at++) {
        const group = neighbour[at];
        if (toRest[group] >= refinedWeight[group] * (whole - refinedWeight[group]) * perStrength) {
          const gain = edgeWeight[group] - mine * refinedWeight[group] * perStrength;
          chance[at] = gain;
          if (gain > most) most = gain;
        } else {
          chance[at] = -1;
        }
      }
      let total = 0;
      for (let at = 0; at < found; at++) {
        if (chance[at] >= 0) total += exp((chance[at] - most) / randomness);
        cumulative[at] = total;
      }
      const point = unit(draw(key, ++drawn)) * total;
      let chosen = 0;
      while (chosen < found - 1 && !(chance[chosen] >= 0 && cumulative[chosen] > point)) chosen++;
      const group = neighbour[chosen];
      refined[vertex] = group;
      refinedWeight[group] += mine;
      toRest[group] = toRest[group] + toOwn[vertex] - 2 * edgeWeight[group];
      if (group !== vertex) joined[group] = 1;
      for (let at = 0; at < found; at++) edgeWeight[neighbour[at]] = 0;
    }
    return drawn;
  }

  /**
   * The next level: its vertices are the groups `groupOf[vertex]` (−1: a
   * vertex that is not clustered) of this level's `count` vertices (those
   * of `list`, or 0 … count − 1), `groups` of them. Its rows are written to
   * `s.netIndex` and `s.netWeight` from entry `out` on, its row pointers to
   * `intoStart` and its strengths to `intoStrength`; weights inside a group
   * count in its strength alone. Answers where its entries end.
   */
  function gather(count, list, groupOf, groups, start, index, weight, strength, s, intoStart, intoStrength, out) {
    const { spare: memberStart, queue: members, neighbour: lastRow, carry: slot, netIndex, netWeight } = s;
    memberStart.fill(0, 0, groups + 1);
    for (let i = 0; i < count; i++) memberStart[groupOf[list === null ? i : list[i]] + 1]++;
    for (let group = 0; group < groups; group++) memberStart[group + 1] += memberStart[group];
    for (let i = 0; i < count; i++) {
      const vertex = list === null ? i : list[i];
      members[memberStart[groupOf[vertex]]++] = vertex;
    }
    // Each start was moved to its group's end: the end of the group before is the start.
    lastRow.fill(-1, 0, groups);
    for (let group = 0; group < groups; group++) {
      intoStart[group] = out;
      let sum = 0;
      for (let at = group === 0 ? 0 : memberStart[group - 1], end = memberStart[group]; at < end; at++) {
        const vertex = members[at];
        sum += strength[vertex];
        for (let e = start[vertex], rowEnd = start[vertex + 1]; e < rowEnd; e++) {
          const other = groupOf[index[e]];
          if (other < 0 || other === group) continue;
          if (lastRow[other] !== group) {
            lastRow[other] = group;
            slot[other] = out;
            netIndex[out] = other;
            netWeight[out++] = 0;
          }
          netWeight[slot[other]] += weight[e];
        }
      }
      intoStrength[group] = sum;
    }
    intoStart[groups] = out;
    return out;
  }

  return { move, refine, gather };
}

const FIRST_LEVEL = levelLoops();
const UPPER_LEVELS = levelLoops();

/**
 * What is clustered: marks `s.cluster` (0 for a vertex with an edge inside
 * the scope, else −1), lists those vertices in `s.active` with their
 * strengths in `s.strength`, and marks the others −1 in `labels` (one a
 * vertex of the scope, from `base`). Answers how many are clustered; their
 * total strength is `totalStrengthOf`.
 */
function scopeOf(c, labels, base) {
  const { n, m, restricted, self } = c.S;
  const { indptr, indices, data, selfWeight, subset } = c.v;
  const { cluster, active, strength } = c.v;
  cluster.fill(-1, 0, n);
  for (let p = 0; p < m; p++) cluster[restricted === 1 ? subset[p] : p] = 0;
  let count = 0;
  for (let p = 0; p < m; p++) {
    const vertex = restricted === 1 ? subset[p] : p;
    let sum = 0;
    let edges = 0;
    for (let e = indptr[vertex], rowEnd = indptr[vertex + 1]; e < rowEnd; e++) {
      if (cluster[indices[e]] < 0) continue;
      sum += data[e];
      edges++;
    }
    if (edges === 0) {
      // No vertex of the scope has it as a neighbour either: unmarking it changes no later row.
      cluster[vertex] = -1;
      labels[base + p] = -1;
      continue;
    }
    if (self === 1) sum += selfWeight[vertex];
    strength[vertex] = sum;
    active[count++] = vertex;
  }
  return count;
}

/** The strengths of the `count` clustered vertices (`scopeOf`) summed in their order. */
function totalStrengthOf(c, count) {
  const { active, strength } = c.v;
  let total = 0;
  for (let i = 0; i < count; i++) total += strength[active[i]];
  return total;
}

/**
 * The shape of a clustering at `units` resolutions, a unit each: the
 * clustering's own parameters (`iterations`, `randomness`, `seed`,
 * `subset`) and the graph's, the vertex weights' and the subset's lengths
 * checked, for program `id` (`leiden`, `leiden-search`).
 *
 * @param {string} id
 * @param {{iterations: number, randomness: number, seed: number, subset: boolean}} params
 * @param {Record<string, number>} lengths
 * @param {number} units
 */
export function clusteringShapeOf(id, params, lengths, units) {
  const { iterations, randomness, seed, subset } = params;
  if (!Number.isSafeInteger(iterations) || iterations < 1) refuse(id, 'leiden-iterations', `iterations is ${String(iterations)}, not a whole number of 1 or more.`);
  if (!(randomness > 0) || !Number.isFinite(randomness)) refuse(id, 'leiden-randomness', `randomness is ${String(randomness)}, not a number above 0.`);
  if (!Number.isSafeInteger(seed) || seed < 0) refuse(id, 'leiden-seed', `seed is ${String(seed)}, not a whole number of 0 or more.`);
  if (typeof subset !== 'boolean') refuse(id, 'leiden-subset-flag', 'subset says whether the clusters are of a subset of the vertices: true or false.');
  const { n, entriesMost } = graphShapeOf(id, lengths);
  if (lengths.selfWeight !== 0 && lengths.selfWeight !== n) refuse(id, 'leiden-self-weight-length', `selfWeight holds ${formatCountOf(lengths.selfWeight, 'value')}: one a vertex (${n}), or none.`);
  if (!subset && lengths.subset !== 0) refuse(id, 'leiden-subset-length', `subset holds ${formatCountOf(lengths.subset, 'vertex', 'vertices')}, and the parameters say every vertex is clustered.`);
  if (lengths.subset > n) refuse(id, 'leiden-subset-outside', `subset holds ${formatCountOf(lengths.subset, 'vertex', 'vertices')} of a graph of ${n}.`);
  return {
    n, entriesMost, iterations,
    resolutions: units,
    restricted: subset ? 1 : 0,
    self: lengths.selfWeight === 0 ? 0 : 1,
    m: subset ? lengths.subset : n,
  };
}

/**
 * The buffers of a clustering of shape `S` (`clusteringShapeOf`): the
 * graph, the vertex weights and the subset; each resolution's clusters
 * (`membership`) and numbers (`stats`); and one worker's working memory.
 *
 * @param {{n: number, entriesMost: number} & Record<string, number>} S
 */
export function clusteringBuffers(S) {
  return {
    ...graphBuffers(S),
    selfWeight: { type: 'f32', length: S.self * S.n, role: 'input' },
    subset: { type: 'i32', length: S.restricted * S.m, role: 'input' },
    // Each resolution's clusters of the scope's vertices, between iterations; in the end their labels (`finish`).
    membership: { type: 'i32', length: S.resolutions * S.m, role: 'state' },
    stats: { type: 'f64', length: S.resolutions * CLUSTERING_STATS, role: 'state' },

    // One worker's working memory, for whichever resolution it runs. By vertex of the graph or of a level:
    cluster: { type: 'i32', length: S.n, role: 'scratch' },
    active: { type: 'i32', length: S.n, role: 'scratch' },
    queue: { type: 'i32', length: S.n, role: 'scratch' },
    spare: { type: 'i32', length: S.n + 1, role: 'scratch' },
    neighbour: { type: 'i32', length: S.n + 1, role: 'scratch' },
    refined: { type: 'i32', length: S.n, role: 'scratch' },
    top: { type: 'i32', length: S.n, role: 'scratch' },
    carry: { type: 'i32', length: S.n, role: 'scratch' },
    groupSize: { type: 'i32', length: S.n, role: 'scratch' },
    stable: { type: 'u8', length: S.n, role: 'scratch' },
    joined: { type: 'u8', length: S.n, role: 'scratch' },
    strength: { type: 'f64', length: S.n, role: 'scratch' },
    groupWeight: { type: 'f64', length: S.n, role: 'scratch' },
    edgeWeight: { type: 'f64', length: S.n, role: 'scratch' },
    refinedWeight: { type: 'f64', length: S.n, role: 'scratch' },
    toOwn: { type: 'f64', length: S.n, role: 'scratch' },
    toRest: { type: 'f64', length: S.n, role: 'scratch' },
    chance: { type: 'f64', length: S.n + 1, role: 'scratch' },
    cumulative: { type: 'f64', length: S.n + 1, role: 'scratch' },
    // The levels above the graph. A level has fewer vertices and no more entries than the one under it, so
    // the entries of two levels at once (the one being summed and the one it is summed from) fit where the
    // graph's would, or the new one is summed from the graph instead; their pointers and strengths take turns.
    netStart0: { type: 'i32', length: S.n + 1, role: 'scratch' },
    netStart1: { type: 'i32', length: S.n + 1, role: 'scratch' },
    netStrength0: { type: 'f64', length: S.n, role: 'scratch' },
    netStrength1: { type: 'f64', length: S.n, role: 'scratch' },
    netIndex: { type: 'i32', length: S.entriesMost, role: 'scratch' },
    netWeight: { type: 'f64', length: S.entriesMost, role: 'scratch' },
    // Where an iteration stands between its steps (`PROGRESS`).
    progress: { type: 'f64', length: PROGRESS, role: 'scratch' },
  };
}

/**
 * The phases of a clustering, each unit at the resolution `resolutionOf(c,
 * u)` gives it (a unit given none above 0 does nothing in that call):
 * `iterate` (`a`: the iteration) and `finish` (each resolution's clusters
 * named by falling size, and its numbers in `stats`: clusters, quality,
 * vertices with no edge). The program clustering at several resolutions
 * yields `iterate` once an iteration, then `finish`.
 *
 * @param {(c: import('../program.js').UnitContext, u: number) => number} resolutionOf
 */
export function leidenPhases(resolutionOf) {
  return {
    // One iteration of one resolution: `a` is the iteration.
    iterate: {
      units: S => S.resolutions,
      scratch: ['active', 'carry', 'chance', 'cluster', 'cumulative', 'edgeWeight', 'groupSize', 'groupWeight', 'joined', 'neighbour', 'netIndex', 'netStart0', 'netStart1', 'netStrength0', 'netStrength1', 'netWeight', 'progress', 'queue', 'refined', 'refinedWeight', 'spare', 'stable', 'strength', 'toOwn', 'toRest', 'top'],
      sends: (S, b) => b.membership,
      writes: (S, a, u, P, into) => into.write('membership', u * S.m, (u + 1) * S.m),
      // A stage of a level a step: its moves, its refinement, the next level (`PROGRESS` holds the rest between steps).
      run(c, u, a) {
        const resolution = resolutionOf(c, u);
        if (!(resolution > 0)) return undefined;
        const iteration = a[0];
        const { n, m, restricted } = c.S;
        const s = c.v;
        const { indptr, indices, data, subset, membership, cluster, active, queue, spare, refined, top, carry, strength, netIndex, netWeight, progress } = s;
        const base = u * m;
        if (c.step === 0) {
          const clustered = scopeOf(c, membership, base);
          if (clustered === 0) return undefined;
          progress[AT_COUNT] = clustered;
          progress[AT_TOTAL] = totalStrengthOf(c, clustered);
          // The first iteration starts from every vertex alone; a later one from the clusters of the one before.
          for (let p = 0; p < m; p++) {
            const vertex = restricted === 1 ? subset[p] : p;
            if (cluster[vertex] >= 0) cluster[vertex] = iteration === 0 ? vertex : membership[base + p];
          }
          top.fill(-1, 0, n);
          // The first level: the graph's vertices, a list of them, and its rows.
          progress[AT_STAGE] = MOVE;
          progress[AT_UPPER] = 0;
          progress[AT_VERTICES] = clustered;
          progress[AT_RANGE] = n;
          progress[AT_TURN] = 0;
          progress[AT_NET] = 0;
          progress[AT_NET_ENTRIES] = 0;
          progress[AT_DRAWN] = 0;
        }
        const count = progress[AT_COUNT];
        const perStrength = resolution / progress[AT_TOTAL];
        const key = streamKeyOf(c.params.seed, resolution, iteration);
        // The level: its loops, its vertices (a list of the graph's, or all of 0 … vertices − 1), its rows (the graph's,
        // or those gathered into the net arrays of the turn before this one).
        const upper = progress[AT_UPPER] === 1;
        const loops = upper ? UPPER_LEVELS : FIRST_LEVEL;
        const list = upper ? null : active;
        const vertices = progress[AT_VERTICES];
        const range = progress[AT_RANGE];
        const turn = progress[AT_TURN];
        const start = upper ? (turn === 1 ? s.netStart0 : s.netStart1) : indptr;
        const index = upper ? netIndex : indices;
        /** @type {Float32Array|Float64Array} */
        const weight = upper ? netWeight : data;
        const strengths = upper ? (turn === 1 ? s.netStrength0 : s.netStrength1) : strength;
        if (progress[AT_STAGE] === MOVE) {
          progress[AT_DRAWN] = shuffled(queue, list, vertices, key, progress[AT_DRAWN]);
          loops.move(vertices, range, start, index, weight, strengths, s, perStrength);
          progress[AT_STAGE] = REFINE;
          return AGAIN;
        }
        if (progress[AT_STAGE] === REFINE) {
          const clusters = renumbered(cluster, list, vertices, range, spare);
          if (clusters === vertices) {
            for (let p = 0; p < m; p++) {
              if (membership[base + p] < 0) continue;
              const vertex = restricted === 1 ? subset[p] : p;
              membership[base + p] = list === null ? cluster[top[vertex]] : cluster[vertex];
            }
            return undefined;
          }
          let drawn = shuffled(queue, list, vertices, key, progress[AT_DRAWN]);
          drawn = loops.refine(vertices, clusters, start, index, weight, strengths, s, perStrength, c.params.randomness, key, drawn);
          progress[AT_DRAWN] = drawn;
          progress[AT_CLUSTERS] = clusters;
          progress[AT_GROUPS] = renumbered(refined, list, vertices, range, spare);
          progress[AT_STAGE] = LEVEL_UP;
          return AGAIN;
        }
        let groups = progress[AT_GROUPS];
        if (groups === vertices) {
          // The refinement joined nothing: the clusters themselves become the next level's vertices.
          for (let i = 0; i < vertices; i++) {
            const vertex = list === null ? i : list[i];
            refined[vertex] = cluster[vertex];
          }
          groups = progress[AT_CLUSTERS];
        }
        // The next level's vertices start in the clusters their members are in.
        for (let i = 0; i < vertices; i++) {
          const vertex = list === null ? i : list[i];
          carry[refined[vertex]] = cluster[vertex];
        }
        for (let i = 0; i < count; i++) top[active[i]] = refined[list === null ? top[active[i]] : active[i]];
        for (let group = 0; group < groups; group++) cluster[group] = carry[group];
        // The next level is summed from this one where both fit the room of the entries side by side
        // (it holds no more entries than this one), else from the graph, over this one.
        const intoStart = turn === 0 ? s.netStart0 : s.netStart1;
        const intoStrength = turn === 0 ? s.netStrength0 : s.netStrength1;
        const netAt = progress[AT_NET];
        const beside = list === null && (netAt > 0 || 2 * progress[AT_NET_ENTRIES] <= netIndex.length);
        const into = beside && netAt === 0 ? progress[AT_NET_ENTRIES] : 0;
        const end = beside
          ? loops.gather(vertices, null, refined, groups, start, index, weight, strengths, s, intoStart, intoStrength, into)
          : FIRST_LEVEL.gather(count, active, top, groups, indptr, indices, data, strength, s, intoStart, intoStrength, into);
        progress[AT_UPPER] = 1;
        progress[AT_VERTICES] = groups;
        progress[AT_RANGE] = groups;
        progress[AT_NET] = into;
        progress[AT_NET_ENTRIES] = end - into;
        progress[AT_TURN] = 1 - turn;
        progress[AT_STAGE] = MOVE;
        return AGAIN;
      },
    },

    // A resolution's clusters named by falling size, and their quality.
    finish: {
      units: S => S.resolutions,
      scratch: ['active', 'cluster', 'groupSize', 'groupWeight', 'neighbour', 'spare', 'strength', 'top'],
      sends: (S, b) => b.membership + b.stats,
      writes: (S, a, u, P, into) => {
        into.write('membership', u * S.m, (u + 1) * S.m);
        into.write('stats', u * CLUSTERING_STATS, (u + 1) * CLUSTERING_STATS);
      },
      run(c, u) {
        const resolution = resolutionOf(c, u);
        if (!(resolution > 0)) return;
        const { m, restricted, self } = c.S;
        const { indptr, indices, data, selfWeight, subset, membership, stats, cluster, strength, groupSize, spare: first, groupWeight } = c.v;
        const { neighbour: atSize, top: label } = c.v;
        const base = u * m;
        const count = scopeOf(c, membership, base);
        const total = totalStrengthOf(c, count);
        let clusters = 0;
        for (let p = 0; p < m; p++) clusters = Math.max(clusters, membership[base + p] + 1);
        groupSize.fill(0, 0, clusters);
        first.fill(m, 0, clusters);
        for (let p = m - 1; p >= 0; p--) {
          const id = membership[base + p];
          if (id < 0) continue;
          groupSize[id]++;
          first[id] = p;
        }
        // Each cluster's label, its rank by falling size and equal sizes by the smaller first vertex: a counting sort
        // by size of the clusters taken in the order of their first vertices (`atSize[m − size]`: where the next
        // cluster of that size goes). A cluster no vertex is in would rank after every other; nothing reads its label.
        atSize.fill(0, 0, m + 1);
        for (let id = 0; id < clusters; id++) if (groupSize[id] > 0) atSize[m - groupSize[id] + 1]++;
        for (let place = 1; place <= m; place++) atSize[place] += atSize[place - 1];
        for (let p = 0; p < m; p++) {
          const id = membership[base + p];
          if (id >= 0 && first[id] === p) label[id] = atSize[m - groupSize[id]]++;
        }

        // Q of the labels: the weight inside the clusters against what their strengths would give by chance.
        groupWeight.fill(0, 0, clusters);
        let inside = 0;
        for (let p = 0; p < m; p++) {
          if (membership[base + p] < 0) continue;
          const vertex = restricted === 1 ? subset[p] : p;
          const own = label[membership[base + p]];
          membership[base + p] = own;
          cluster[vertex] = own;
          groupWeight[own] += strength[vertex];
          if (self === 1) inside += selfWeight[vertex];
        }
        for (let p = 0; p < m; p++) {
          const own = membership[base + p];
          if (own < 0) continue;
          const vertex = restricted === 1 ? subset[p] : p;
          for (let e = indptr[vertex], rowEnd = indptr[vertex + 1]; e < rowEnd; e++) {
            if (cluster[indices[e]] === own) inside += data[e];
          }
        }
        let byChance = 0;
        for (let id = 0; id < clusters; id++) byChance += groupWeight[id] * groupWeight[id];
        stats[u * CLUSTERING_STATS] = clusters;
        stats[u * CLUSTERING_STATS + 1] = total > 0 ? (inside - (resolution * byChance) / total) / total : 0;
        stats[u * CLUSTERING_STATS + 2] = m - count;
      },
    },
  };
}

export const LEIDEN = defineProgram({
  id: 'leiden',
  wasm: false,

  shape(params, lengths) {
    const { resolutions } = params;
    if (!Array.isArray(resolutions) || resolutions.length === 0 || !resolutions.every(value => value > 0 && Number.isFinite(value))) {
      refuse('leiden', 'leiden-resolutions', 'resolutions is a list of one or more numbers above 0.');
    }
    return clusteringShapeOf('leiden', params, lengths, resolutions.length);
  },

  buffers: S => ({
    ...clusteringBuffers(S),
    labels: { type: 'i32', length: S.resolutions * S.m, role: 'output', over: 'membership' },
  }),

  phases: {
    ...leidenPhases((c, u) => c.params.resolutions[u]),

    // One unit: resolution `a`'s numbers, for the plan.
    report: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: CLUSTERING_STATS,
      run(c, u, a) {
        for (let i = 0; i < CLUSTERING_STATS; i++) c.part[i] = c.v.stats[a[0] * CLUSTERING_STATS + i];
      },
    },
  },

  *plan(S) {
    for (let iteration = 0; iteration < S.iterations; iteration++) {
      yield ['round', iteration + 1];
      yield ['iterate', iteration];
    }
    yield ['finish'];
    /** @type {Record<string, number>} */
    const summary = { vertices: S.m, iterations: S.iterations, resolutions: S.resolutions, edgeless: 0 };
    for (let resolution = 0; resolution < S.resolutions; resolution++) {
      const [clusters, quality, edgeless] = yield ['report', resolution];
      summary[`clusters${resolution}`] = clusters;
      summary[`quality${resolution}`] = quality;
      summary.edgeless = edgeless;
    }
    if (summary.edgeless === S.m) throw new KernelRefusal('no-neighbors', { cells: S.m });
    return { summary };
  },

  // A resolution is one worker's work from its first move to its last: more workers than resolutions would wait.
  workers: (transport, poolSize, S) => Math.min(poolSize, S.resolutions),

  // In graph entries: each iteration of each resolution walks those of its scope a few times (`walkedEntries`). How
  // many entries a subset holds is known only once it is read: its share of the vertices is taken for it.
  work: S => {
    const entries = S.n === 0 ? 0 : (S.entriesMost * S.m) / S.n;
    return [
      { phase: 'iterate', count: S.iterations * S.resolutions * walkedEntries(entries, S.m), calls: S.iterations },
      { phase: 'finish', count: S.resolutions * entries, calls: 1 },
      { phase: 'report', count: S.resolutions * S.m, calls: S.resolutions },

    ];
  },

  // One worker's nanoseconds for one count of each phase's work, for a price before this machine has run the
  // program: the geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes,
  // measured in Chromium, so the first price of either is off by the same factor at most; a phase only one of them
  // reaches, its own (developer doc 40, the numeric library). The first run's own rates take their place.
  // `iterate` is stated for an entry in the processor's cache (`walkedEntries` counts the longer one past it), in the
  // middle between the processors measured. A ladder's resolutions run at once, one a worker, and each walks its graph
  // through memory the others walk too: it is stated alone and slowed by each other worker beside it (developer doc
  // 40, the ladder).
  // A resolution runs on one worker, so the transport changes nothing of it: `report`, under the handed-over
  // worker's clock step on the PBMC, is stated as on shared memory.
  rates: {
    shared: { iterate: ITERATE_NS, finish: 11, report: 0.7 },
    handed: { iterate: ITERATE_NS, finish: 11, report: 0.7 },
  },

  rounds: { word: 'iteration', most: S => S.iterations },

  examples: [
    {
      name: 'a ladder of three resolutions on groups, spare room after the entries',
      params: { resolutions: [0.3, 1, 2.5], iterations: 2, randomness: 0.01, seed: 0, subset: false },
      inputs: rng => ({ ...exampleGraph(rng, { n: 420, groups: 5, degree: 6, spare: 9 }), selfWeight: new Float32Array(0), subset: new Int32Array(0) }),
    },
    {
      name: 'a subset, with vertices of it that have no edge inside it, and weights of their own',
      params: { resolutions: [1, 0.5], iterations: 2, randomness: 0.01, seed: 3, subset: true },
      inputs: rng => {
        const graph = exampleGraph(rng, { n: 300, groups: 3, degree: 3, alone: 4 });
        const subset = Int32Array.from({ length: 300 }, (_, vertex) => vertex).filter(vertex => vertex % 3 !== 1 || vertex > 280);
        return { ...graph, selfWeight: Float32Array.from({ length: 300 }, () => (rng.below(4) === 0 ? rng.unit() * 3 : 0)), subset };
      },
    },
    {
      name: 'vertices with no edge, three iterations, one resolution',
      params: { resolutions: [1], iterations: 3, randomness: 0.01, seed: 11, subset: false },
      inputs: rng => ({ ...exampleGraph(rng, { n: 150, groups: 2, degree: 4, alone: 9, weightMost: 12 }), selfWeight: new Float32Array(0), subset: new Int32Array(0) }),
    },
  ],
});
