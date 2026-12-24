/**
 * @fileoverview How far each group of cells lies from one reference group,
 * as the energy distance of their latent rows (Székely & Rizzo 2013, as
 * Peidli et al. 2024 take it of perturbation screens), and how often a draw
 * of the reference's own cells lies as far.
 *
 * With `d(x, y)` the Euclidean distance and a mean over every ordered pair,
 * a cell with itself included (as pertpy's `edistance`):
 *
 *   E = 2 · mean d(group, reference) − mean d(group, group)
 *         − mean d(reference, reference)
 *
 * **One null for every group.** Under the null hypothesis a group's cells
 * are the reference's, so what a group of `n` cells is compared with is `n`
 * reference cells drawn without replacement against those left. One random
 * order of the reference, read as growing prefixes, gives that distance for
 * every `n` at once: a permutation costs the pairs of its longest prefix,
 * however many groups there are.
 *
 * Two groups of `n` and `m` cells of one law have an expected `E` of
 * `(1/n + 1/m)` times the mean distance of two cells, and `E` divided by
 * that factor (`spreadOf`) has one law for every size but the smallest. So
 * each distance is compared so divided: a prefix of `n` against the
 * `n_ref − n` left, a group of `n` against all `n_ref`. A prefix is half the
 * reference at most (past it the draw is the smaller side), and
 * `PREFIX_CELLS` at most, past which the law no longer changes with the
 * size; a larger group is compared with the longest prefix.
 *
 * `p = (1 + permutations whose distance is at least E) / (1 + permutations)`,
 * so never under `1 / (1 + permutations)`, adjusted over the groups by
 * Benjamini and Hochberg.
 *
 * Inputs: `latent` (f32, `width` a scope row, of which the first `d` columns
 * are compared), `codes` (i32: the category of each scope row, below 0 none).
 * Params: `d`, `width`, `groupOf` (the group of each category: 0 the
 * reference, which several may be, below 0 none), `sizes` (the rows of each
 * group, the reference first), `permutations`, `seed`, and `level` (the
 * adjusted p a group is counted under; left out, 0.05).
 *
 * A row with a value that is not finite is of no group; a reference of fewer
 * than `REFERENCE_LEAST` other rows leaves no draw to compare with
 * (`reference-too-few`). Outputs, one a group after the reference, the
 * farthest first (equal ones in the groups' order, those of no cell last):
 * `group` (i32: its category, the first of several), `cells` (i32, those
 * compared), `distance`, `pValue`, `adjusted` (f64; NaN for a group of no
 * cell).
 * Summary: `nonFinite` (the rows left out), `reference` (its cells),
 * `compared` (those of the groups), `under` (the groups whose adjusted p is
 * under `level`), `prefix` (the longest).
 *
 * Every sum is one float64 sum in the rows' order, so the numbers depend on
 * no worker; a permutation is drawn by its own number under the seed.
 *
 * @module numerics/programs/pair-distances
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { benjaminiHochbergAscending } from '../multiple-testing.js';
import { rankDescending, sortInPlace } from '../order-stats.js';
import { grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { AGAIN, defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { below, draw, key3 } from '../rng.js';
import { exampleLatent } from './neighbor-exact.js';

/**
 * The longest prefix of the reference a permutation reads. The law of the
 * divided distance settles as a group grows: at this many cells it differs
 * from that of any larger group by less than permutations can tell
 * (developer doc 40, perturbation strength), and a permutation costs the
 * square of it.
 */
export const PREFIX_CELLS = 4096;

/** The fewest cells a reference holds: one drawn, and one left. */
export const REFERENCE_LEAST = 2;

/** Rows a cell is compared with at a time: they stay in a core's second cache while a grain's cells pass over them. */
const STRETCH = 256;

/** Distances a unit measures before it lets its worker look up: some milliseconds. */
const STEP_DISTANCES = 2 ** 20;

/** Permutations of a round: their distances are held until the groups are counted against them. */
const ROUND = 64;

/** Groups a unit counts. */
const GROUP_UNIT = 64;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'pair-distances': ${words}`);
}

/** The sizes of an example of many small groups, the reference first. */
const FEW_EACH = Object.freeze([64, ...Array.from({ length: 90 }, (_, g) => 1 + (g % 5))]);

/** The longest prefix a reference of `cells` is read to: half of it, `PREFIX_CELLS` at most. @param {number} cells */
export const prefixOf = cells => Math.min(PREFIX_CELLS, Math.floor(cells / 2));

/** The pairs of cells a run compares: each cell with the reference and with those of its own group after it. @param {number[]} sizes */
export const pairsOf = ([reference, ...groups]) => reference * reference + groups.reduce((sum, cells) => sum + cells * reference + (cells * (cells - 1)) / 2, 0);

/** The pairs one permutation compares. @param {number[]} sizes */
export const drawnPairsOf = ([reference, ...groups]) => {
  const longest = Math.min(prefixOf(reference), groups.reduce((most, cells) => Math.max(most, cells), 0));
  return (longest * (longest - 1)) / 2;
};

/** What the expected distance of two samples of one law is a multiple of: `1/n + 1/m`. */
const spreadOf = (n, m) => 1 / n + 1 / m;

/** The energy distance from the sums over ordered pairs: between the two, within each. */
const energyOf = (between, within, others, n, m) => (2 * between) / (n * m) - within / (n * n) - others / (m * m);

/** The first group of unit `u` of the groups after the reference, and past its last. */
const unitGroupFirst = u => 1 + u * GROUP_UNIT;
const unitGroupEnd = (S, u) => Math.min(S.groups, unitGroupFirst(u) + GROUP_UNIT);

export const PAIR_DISTANCES = defineProgram({
  id: 'pair-distances',
  wasm: true,

  shape(params, lengths) {
    const { d, width = d, groupOf, sizes, permutations, seed, level = 0.05 } = params;
    if (!Number.isSafeInteger(d) || d < 1) refuse('pair-distances-d', `d is ${String(d)}, not a whole number of 1 or more.`);
    if (!Number.isSafeInteger(width) || width < d) refuse('pair-distances-width', `width is ${String(width)}, not a whole number of ${d} or more.`);
    if (!Array.isArray(sizes) || sizes.length < 2 || !sizes.every(size => Number.isSafeInteger(size) && size >= 0)) {
      refuse('pair-distances-sizes', 'sizes gives the cells of the reference and of each group, one group or more.');
    }
    if (!Array.isArray(groupOf) || !groupOf.every(group => Number.isSafeInteger(group) && group < sizes.length) || new Set(groupOf.filter(group => group >= 0)).size !== sizes.length) {
      refuse('pair-distances-group-of', `groupOf gives each category one of ${formatCountOf(sizes.length, 'group')}, or none below 0, and each group a category.`);
    }
    if (!(level > 0 && level <= 1)) refuse('pair-distances-level', `level is ${String(level)}, not over 0 and 1 at most.`);
    if (!Number.isSafeInteger(permutations) || permutations < 1) refuse('pair-distances-permutations', `permutations is ${String(permutations)}, not a whole number of 1 or more.`);
    if (!Number.isSafeInteger(seed) || seed < 0 || seed >= 2 ** 32) refuse('pair-distances-seed', `seed is ${String(seed)}, not a whole number of 0 to 2^32 − 1.`);
    if (lengths.latent % width !== 0) refuse('pair-distances-latent-length', `the latent holds ${formatCountOf(lengths.latent, 'value')}, not ${width} a cell.`);
    const m = sizes.reduce((sum, size) => sum + size, 0);
    if (lengths.codes !== lengths.latent / width) refuse('pair-distances-codes-length', `codes holds ${formatCountOf(lengths.codes, 'row')}, and the latent ${lengths.latent / width}.`);
    const longest = Math.min(prefixOf(sizes[0]), sizes.reduce((most, size, g) => (g === 0 ? most : Math.max(most, size)), 0));
    return {
      n: m, d, width, scopeRows: lengths.codes, groups: sizes.length, reference: sizes[0], grains: grainsOf(m), permutations, seed, longest,
      // The prefixes the groups are compared with: one a group at most, and one a size.
      prefixes: Math.min(sizes.length - 1, longest), groupUnits: Math.ceil((sizes.length - 1) / GROUP_UNIT),
      round: Math.min(ROUND, permutations),
    };
  },

  buffers: S => ({
    latent: { type: 'f32', length: S.scopeRows * S.width, role: 'input', row: S.width },
    codes: { type: 'i32', length: S.scopeRows, role: 'input' },
    // The rows compared, group after group.
    rows: { type: 'f32', length: S.n * S.d, role: 'state' },
    // Where each group's rows start, how many of them are finite (they come first), and the group of each row.
    start: { type: 'i32', length: S.groups + 1, role: 'state' },
    held: { type: 'i32', length: S.groups, role: 'state' },
    groupOf: { type: 'i32', length: S.n, role: 'state' },
    // Each row's distances to the reference, and to the rows after it of its own group.
    across: { type: 'f64', length: S.n, role: 'state' },
    within: { type: 'f64', length: S.n, role: 'state' },
    // Each group's distance, whole and divided (`spreadOf`), and which prefix it is compared with (−1: none, of a group
    // of no cell); the first of `energy` is the sum over the reference's own pairs.
    energy: { type: 'f64', length: S.groups, role: 'state' },
    divided: { type: 'f64', length: S.groups, role: 'state' },
    prefixAt: { type: 'i32', length: S.groups, role: 'state' },
    // The sizes of the prefixes, ascending; the divided distance of each in every permutation of a round.
    prefixSize: { type: 'i32', length: S.prefixes, role: 'state' },
    drawn: { type: 'f64', length: S.round * S.prefixes, role: 'state' },
    // How many permutations lay as far as each group.
    asFar: { type: 'f64', length: S.groups, role: 'state' },
    near: { type: 'f32', length: Math.max(STRETCH, S.longest), role: 'scratch' },
    // A permutation: the reference's rows as shuffled so far, and the prefix's rows in their order.
    shuffled: { type: 'i32', length: S.reference, role: 'scratch' },
    prefix: { type: 'f32', length: S.longest * S.d, role: 'scratch' },
    ranked: { type: 'f64', length: S.groups, role: 'scratch' },
    byRank: { type: 'f64', length: S.groups, role: 'scratch' },
    strength: { type: 'f64', length: S.groups - 1, role: 'scratch' },
    byStrength: { type: 'i32', length: S.groups - 1, role: 'scratch' },
    category: { type: 'i32', length: S.groups, role: 'scratch' },
    marked: { type: 'i32', length: S.longest + 1, role: 'scratch' },
    group: { type: 'i32', length: S.groups - 1, role: 'output' },
    cells: { type: 'i32', length: S.groups - 1, role: 'output' },
    distance: { type: 'f64', length: S.groups - 1, role: 'output' },
    pValue: { type: 'f64', length: S.groups - 1, role: 'output' },
    adjusted: { type: 'f64', length: S.groups - 1, role: 'output' },
  }),

  phases: {
    // The rows of each group together, the finite ones first. Answers the rows that are not finite, and the reference's
    // that are.
    collect: {
      units: () => 1,
      scratch: [],
      partial: 2,
      sends: (S, b) => b.rows + b.start + b.held + b.groupOf,
      writes: (S, a, u, P, into) => {
        into.write('rows', 0, S.n * S.d);
        into.write('start', 0, S.groups + 1);
        into.write('held', 0, S.groups);
        into.write('groupOf', 0, S.n);
      },
      run(c) {
        const { S, v, params } = c;
        const { latent, codes, rows, start, held, groupOf } = v;
        const { d, width, groups } = S;
        for (let g = 0; g < groups; g++) {
          start[g + 1] = start[g] + params.sizes[g];
          groupOf.fill(g, start[g], start[g + 1]);
        }
        let read = 0;
        for (let row = 0; row < S.scopeRows; row++) {
          const g = codes[row] < 0 ? -1 : params.groupOf[codes[row]];
          if (g < 0) continue;
          read++;
          const at = start[g] + held[g];
          if (at >= start[g + 1]) refuse('pair-distances-sizes', `group ${g} holds more rows than its size, ${params.sizes[g]}.`);
          let finite = true;
          for (let t = 0; t < d; t++) {
            const value = latent[row * width + t];
            if (value - value !== 0) finite = false;
            rows[at * d + t] = value;
          }
          // A row that is not finite leaves its place to the next: nothing past a group's finite rows is read.
          if (finite) held[g]++;
          else c.part[0]++;
        }
        if (read !== S.n) refuse('pair-distances-sizes', `the groups hold ${formatCountOf(read, 'row')}, and their sizes ${S.n}.`);
        c.part[1] = held[0];
      },
    },

    // A grain of rows: each one's distances to the reference's rows, and to those after it in its own group, a stretch
    // of them at a time.
    measure: {
      units: S => S.grains,
      scratch: ['near'],
      sends: (S, b) => b.across + b.within,
      writes: (S, a, u, P, into) => {
        into.write('across', grainFirst(S, u), grainEnd(S, u));
        into.write('within', grainFirst(S, u), grainEnd(S, u));
      },
      run(c, u) {
        const { S, v } = c;
        const { groupOf, start, held, across, within } = v;
        const first = grainFirst(S, u);
        const end = grainEnd(S, u);
        const reference = held[0];
        // The reference's stretches, then as many of the longest group the grain's rows are of.
        const stretches = Math.ceil(reference / STRETCH);
        let longest = 0;
        for (let p = first; p < end; p++) if (groupOf[p] > 0) longest = Math.max(longest, held[groupOf[p]]);
        const all = stretches + Math.ceil(longest / STRETCH);
        const aStep = Math.max(1, Math.floor(STEP_DISTANCES / (STRETCH * (end - first))));
        const until = Math.min(all, (c.step + 1) * aStep);
        for (let s = c.step * aStep; s < until; s++) {
          const own = s >= stretches;
          for (let p = first; p < end; p++) {
            const g = groupOf[p];
            if (p - start[g] >= held[g] || (own && g === 0)) continue;
            const from = own ? start[g] : 0;
            const j0 = Math.max(from + (own ? s - stretches : s) * STRETCH, own ? p + 1 : 0);
            const j1 = Math.min(from + held[own ? g : 0], from + ((own ? s - stretches : s) + 1) * STRETCH);
            if (j0 >= j1) continue;
            (own ? within : across)[p] += distances(c, c.at.rows, p, j0, j1);
          }
        }
        return until < all ? AGAIN : undefined;
      },
    },

    // Each group's distance, and the prefixes the groups are compared with. Answers how many there are and the longest.
    compare: {
      units: () => 1,
      scratch: ['marked'],
      partial: 2,
      sends: (S, b) => b.energy + b.divided + b.prefixAt + b.prefixSize,
      writes: (S, a, u, P, into) => {
        into.write('energy', 0, S.groups);
        into.write('divided', 0, S.groups);
        into.write('prefixAt', 0, S.groups);
        into.write('prefixSize', 0, S.prefixes);
      },
      run(c) {
        const { S, v } = c;
        const { start, held, across, within, energy, divided, prefixAt, prefixSize, marked } = v;
        const reference = held[0];
        const others = sumOf(across, 0, reference);
        energy[0] = others;
        const most = prefixOf(reference);
        marked.fill(0);
        for (let g = 1; g < S.groups; g++) {
          prefixAt[g] = Math.min(held[g], most);
          if (prefixAt[g] > 0) marked[prefixAt[g]] = 1;
        }
        let prefixes = 0;
        for (let size = 1; size <= S.longest; size++) {
          if (marked[size] === 0) continue;
          prefixSize[prefixes] = size;
          marked[size] = prefixes++;
        }
        for (let g = 1; g < S.groups; g++) {
          const cells = held[g];
          if (prefixAt[g] === 0) {
            energy[g] = NaN;
            divided[g] = NaN;
            prefixAt[g] = -1;
            continue;
          }
          energy[g] = energyOf(sumOf(across, start[g], start[g] + cells), 2 * sumOf(within, start[g], start[g] + cells), others, cells, reference);
          divided[g] = energy[g] / spreadOf(cells, reference);
          prefixAt[g] = marked[prefixAt[g]];
        }
        c.part[0] = prefixes;
        c.part[1] = prefixes === 0 ? 0 : prefixSize[prefixes - 1];
      },
    },

    // Permutation a[0] + u, where the run has as many: the reference's rows in a random order as far as the longest
    // prefix, and the divided distance of each prefix to the rows left.
    draw: {
      units: S => S.round,
      scratch: ['near', 'shuffled', 'prefix'],
      sends: (S, b) => b.drawn,
      writes: (S, a, u, P, into) => into.write('drawn', u * S.prefixes, (u + 1) * S.prefixes),
      run(c, u, a) {
        const { S, v } = c;
        if (a[0] + u >= S.permutations) return;
        const { d } = S;
        const { rows, held, across, energy, prefixSize, drawn, shuffled, prefix } = v;
        const reference = held[0];
        const others = energy[0];
        const key = key3(S.seed, a[0] + u, 0);
        for (let i = 0; i < reference; i++) shuffled[i] = i;
        // The sums over ordered pairs of the prefix's rows, and of them with every reference row.
        let inside = 0;
        let toAll = 0;
        for (let i = 0, next = 0; next < a[1]; i++) {
          const at = i + below(draw(key, i), reference - i);
          const row = shuffled[at];
          shuffled[at] = shuffled[i];
          for (let t = 0; t < d; t++) prefix[i * d + t] = rows[row * d + t];
          toAll += across[row];
          if (i > 0) inside += 2 * distances(c, c.at.prefix, i, 0, i);
          const n = i + 1;
          if (n !== prefixSize[next]) continue;
          const between = toAll - inside;
          drawn[u * S.prefixes + next++] = energyOf(between, inside, others - toAll - between, n, reference - n) / spreadOf(n, reference - n);
        }
      },
    },

    // A unit of groups: how many of the round's a[0] permutations lie as far as each.
    count: {
      units: S => S.groupUnits,
      scratch: [],
      sends: (S, b) => b.asFar,
      writes: (S, a, u, P, into) => into.write('asFar', unitGroupFirst(u), unitGroupEnd(S, u)),
      run(c, u, a) {
        const { S, v } = c;
        const { divided, prefixAt, drawn, asFar } = v;
        for (let g = unitGroupFirst(u); g < unitGroupEnd(S, u); g++) {
          if (prefixAt[g] < 0) continue;
          for (let r = 0; r < a[0]; r++) if (drawn[r * S.prefixes + prefixAt[g]] >= divided[g]) asFar[g]++;
        }
      },
    },

    // What is said of each group. Answers the cells of them all, and how many of them have an adjusted p under the level.
    finish: {
      units: () => 1,
      scratch: ['ranked', 'byRank', 'strength', 'byStrength', 'category'],
      partial: 2,
      sends: (S, b) => b.group + b.cells + b.distance + b.pValue + b.adjusted,
      writes: (S, a, u, P, into) => {
        into.write('group', 0, S.groups - 1);
        into.write('cells', 0, S.groups - 1);
        into.write('distance', 0, S.groups - 1);
        into.write('pValue', 0, S.groups - 1);
        into.write('adjusted', 0, S.groups - 1);
      },
      run(c) {
        const { S, v, params: { groupOf: groups, level = 0.05 } } = c;
        const { held, energy, prefixAt, asFar, ranked, byRank, strength, byStrength, category, group, cells, distance, pValue, adjusted } = v;
        for (let code = groups.length - 1; code >= 0; code--) if (groups[code] >= 0) category[groups[code]] = code;
        // Ranked by their counts, whole numbers: groups of one p-value have one adjusted value.
        let tested = 0;
        for (let g = 1; g < S.groups; g++) if (prefixAt[g] >= 0) ranked[tested++] = asFar[g];
        sortInPlace(ranked, 0, tested);
        for (let i = 0; i < tested; i++) byRank[i] = (1 + ranked[i]) / (1 + S.permutations);
        benjaminiHochbergAscending(byRank, tested, byRank);
        for (let g = 1; g < S.groups; g++) strength[g - 1] = energy[g];
        rankDescending(strength, S.groups - 1, byStrength);
        for (let row = 0; row < S.groups - 1; row++) {
          const g = 1 + byStrength[row];
          const compared = prefixAt[g] >= 0;
          group[row] = category[g];
          cells[row] = held[g];
          distance[row] = energy[g];
          pValue[row] = compared ? (1 + asFar[g]) / (1 + S.permutations) : NaN;
          adjusted[row] = compared ? byRank[placeOf(ranked, tested, asFar[g])] : NaN;
          c.part[0] += held[g];
          if (adjusted[row] < level) c.part[1]++;
        }
      },
    },
  },

  *plan(S) {
    const collected = yield ['collect'];
    const nonFinite = collected[0];
    const reference = collected[1];
    if (reference < REFERENCE_LEAST) throw new KernelRefusal('reference-too-few', { cells: reference, least: REFERENCE_LEAST });
    yield ['measure'];
    const compared = yield ['compare'];
    const prefixes = compared[0];
    const longest = compared[1];
    if (prefixes > 0) {
      for (let from = 0; from < S.permutations; from += S.round) {
        yield ['draw', from, prefixes];
        yield ['count', Math.min(S.round, S.permutations - from)];
      }
    }
    const [told, under] = yield ['finish'];
    return { summary: { nonFinite, reference, compared: told, under, prefix: longest } };
  },

  work: (S, { sizes }) => {
    const rounds = Math.ceil(S.permutations / S.round);
    return [
      { phase: 'collect', count: S.scopeRows * S.d, calls: 1 },
      { phase: 'measure', count: pairsOf(sizes) * S.d, calls: 1 },
      { phase: 'compare', count: S.n + S.longest, calls: 1 },
      { phase: 'draw', count: S.permutations * (drawnPairsOf(sizes) * S.d + S.reference), calls: rounds },
      { phase: 'count', count: S.permutations * (S.groups - 1), calls: rounds },
      { phase: 'finish', count: S.groups * Math.log2(S.groups + 1), calls: 1 },
    ];
  },
  rates: {
    shared: { collect: 2, measure: 0.3, compare: 8, draw: 0.33, count: 100, finish: 300 },
    handed: { collect: 3, measure: 0.31, compare: 14, draw: 0.37, count: 100, finish: 300 },
  },

  examples: [
    {
      name: 'groups of many sizes, one of three cells, one larger than half the reference, one of none, rows that are not finite',
      // Two categories are the reference, one is of no group.
      params: { d: 5, width: 7, groupOf: [1, 0, 2, 3, 0, 4, -1, 5, 6], sizes: [120, 70, 3, 0, 41, 200, 41], permutations: 70, seed: 3 },
      inputs: rng => {
        const cells = 500;
        const latent = exampleLatent(rng, cells, 7);
        const codes = codesOf(rng, [70, 80, 3, 0, 40, 41, 10, 200, 41], cells);
        // One group lies apart; a row of the reference and one of a group hold values that are not finite.
        codes.forEach((code, row) => {
          if (code === 0) latent[row * 7 + 1] += 4;
        });
        latent[codes.indexOf(4) * 7 + 2] = NaN;
        latent[codes.indexOf(7) * 7] = Infinity;
        return { latent, codes };
      },
    },
    {
      name: 'a reference of two cells: one drawn, and one left',
      params: { d: 2, groupOf: [1, 0], sizes: [2, 4], permutations: 10, seed: 0 },
      inputs: rng => ({ latent: exampleLatent(rng, 6, 2), codes: Int32Array.of(0, 0, 0, 0, 1, 1) }),
    },
    {
      name: 'more groups than a unit counts, of a few cells each',
      params: { d: 3, groupOf: Array.from({ length: 91 }, (_, code) => code), sizes: FEW_EACH, permutations: 40, seed: 11 },
      inputs: rng => ({ latent: exampleLatent(rng, 334, 3), codes: codesOf(rng, FEW_EACH, 334) }),
    },
  ],
});

/** The sum of the distances of row `i` of `rows` to its rows `[j0, j1)`, in their order. */
function distances(c, rows, i, j0, j1) {
  const { near } = c.v;
  c.x.row_distances(rows, c.S.d, i, j0, j1, c.at.near);
  let sum = 0;
  for (let j = 0; j < j1 - j0; j++) sum += Math.sqrt(near[j]);
  return sum;
}

/** The sum of `values[from, to)`, in their order. */
function sumOf(values, from, to) {
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i];
  return sum;
}

/** The first place of `value` among `count` ascending `values`, which hold it. */
function placeOf(values, count, value) {
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The categories of an example's rows, as many of each as `sizes` says and the rest none, in an order drawn. */
function codesOf(rng, sizes, cells) {
  const codes = new Int32Array(cells).fill(-1);
  codes.set(sizes.flatMap((size, code) => new Array(size).fill(code)));
  for (let i = cells - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [codes[i], codes[j]] = [codes[j], codes[i]];
  }
  return codes;
}
