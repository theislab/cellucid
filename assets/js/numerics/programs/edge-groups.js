/**
 * @fileoverview Which types lie beside which, section by section: the edges
 * of a graph between every two types counted in each section by itself,
 * against what chance gives there (`./edge-types.js`, which counts every
 * section together and says how far from chance they are).
 *
 * It answers one of two things. With no `groups`, in how many sections a
 * pair is told (chance gives it `least` edges or more there) and in how many
 * of those it lies together more than chance. With `groups`, each section is
 * of one (`groupOf`, −1 for none), and the edges seen and those chance gives
 * are summed over the sections of each group: a value a sample, whatever
 * number of sections it has, and a section given twice doubles both.
 *
 * An edge counts where both its cells have a type and are in one section.
 * Chance deals the types of a section out again among its cells: of `S0`
 * edges, `S0 · n_a · n_b / n(n − 1)` go from `a` to `b`, and
 * `S0 · n_a(n_a − 1) / n(n − 1)` from `a` to `a`.
 *
 * A unit of work is a group, or a range of sections, and what it counts is
 * of whole sections in their order: any number of workers gives the same
 * bytes.
 *
 * Inputs: `labels` (i32, a cell's type, −1 for none), `codes` and `within`
 * (its section, as `./section-grid.js` numbers one; both empty for one
 * section, `codes` 0), the graph's pattern, and `groupOf` (i32, a section's
 * group; empty with no groups). Params: `types`, `codes`, `withins`,
 * `groups`, `least`. Outputs, of pairs in rows of the type an edge starts
 * from: `told` and `above` (i32, sections; with groups, empty), or `count`
 * (i32), `mean` (f64), `groups × types × types`, and `cells` (i32,
 * `groups × types`). Summary: `labeled` (cells), `edges` (counted), `across`
 * (between sections, left out), `sections` and `present` (those and the
 * types with a cell).
 *
 * Refuses `one-type` and `no-typed-edge`, as `./edge-types.js`.
 *
 * @module numerics/programs/edge-groups
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { exampleEdges } from './edge-types.js';
import { patternBuffers, patternShapeOf } from './graph-input.js';
import { sectionOf } from './section-grid.js';

/** The most ranges of sections, and how many counts they hold together at most a cell: a cut of the data, not of the workers. */
const RANGES = 64;
const COUNTS_A_CELL = 4;

/** The ranges of cells whose section is looked up. */
const CELL_UNITS = 64;

/** The first cell of unit `u` of the cells. */
const cellFirst = (S, u) => Math.floor((u * S.n) / CELL_UNITS);

export const EDGE_GROUPS = defineProgram({
  id: 'edge-groups',
  wasm: false,

  shape(params, lengths) {
    const refuse = (code, words) => {
      throw Object.assign(new RangeError(`Program 'edge-groups': ${words}`), { code });
    };
    const { types, codes, withins, groups, least } = params;
    for (const [name, value, lowest] of /** @type {Array<[string, number, number]>} */ ([['types', types, 0], ['codes', codes, 0], ['withins', withins, 1], ['groups', groups, 0]])) {
      if (!Number.isSafeInteger(value) || value < lowest) refuse('edge-groups-categories', `${name} is ${String(value)}, not a whole number of ${lowest} or more.`);
    }
    if (!(least >= 0)) refuse('edge-groups-least', `least is ${String(least)}, not a number of 0 or more.`);
    const { n, entriesMost } = patternShapeOf('edge-groups', lengths);
    const counted = lengths.within > 0 ? 1 : 0;
    const sections = codes > 0 ? codes * withins : 1;
    for (const [name, length] of /** @type {Array<[string, number]>} */ ([['labels', n], ['codes', codes > 0 ? n : 0], ['within', counted * n], ['groupOf', groups > 0 ? sections : 0]])) {
      if (lengths[name] !== length) refuse('edge-groups-length', `${name} holds ${formatCountOf(lengths[name], 'code')}, not ${length}.`);
    }
    const pairs = types * types;
    const apart = groups > 0 ? 0 : 1;
    return {
      n, entriesMost, types, pairs, codes, withins, counted, sections, groups, apart,
      sectioned: codes > 0 ? 1 : 0,
      ranges: groups > 0 ? groups : Math.max(1, Math.min(RANGES, sections, Math.floor((COUNTS_A_CELL * n) / Math.max(1, pairs)))),
    };
  },

  buffers: S => ({
    labels: { type: 'i32', length: S.n, role: 'input' },
    codes: { type: 'i32', length: S.sectioned * S.n, role: 'input' },
    within: { type: 'i32', length: S.counted * S.n, role: 'input' },
    ...patternBuffers(S),
    groupOf: { type: 'i32', length: (1 - S.apart) * S.sections, role: 'input' },
    // The section of each cell that is counted, −1 of any other.
    section: { type: 'i32', length: S.n, role: 'state' },
    // The sections in turn, those of a group together; where each one's cells begin in `rows`; the first of each range.
    turn: { type: 'i32', length: S.sections, role: 'state' },
    starts: { type: 'i32', length: S.sections + 1, role: 'state' },
    rows: { type: 'i32', length: S.n, role: 'state' },
    bounds: { type: 'i32', length: S.ranges + 1, role: 'state' },
    // Of a section, by its number: its cells, then where its next one goes.
    sized: { type: 'i32', length: S.sections, role: 'scratch' },
    typed: { type: 'i32', length: S.types, role: 'scratch' },
    // Of the section under way: its edges by the types they join.
    seen: { type: 'i32', length: S.pairs, role: 'scratch' },
    rangeTold: { type: 'i32', length: S.apart * S.ranges * S.pairs, role: 'state' },
    rangeAbove: { type: 'i32', length: S.apart * S.ranges * S.pairs, role: 'state' },
    told: { type: 'i32', length: S.apart * S.pairs, role: 'output' },
    above: { type: 'i32', length: S.apart * S.pairs, role: 'output' },
    count: { type: 'i32', length: S.groups * S.pairs, role: 'output' },
    mean: { type: 'f64', length: S.groups * S.pairs, role: 'output' },
    cells: { type: 'i32', length: S.groups * S.types, role: 'output' },
  }),

  phases: {
    place: {
      units: () => CELL_UNITS,
      scratch: [],
      sends: (S, b) => b.section,
      writes: (S, a, u, P, into) => into.write('section', cellFirst(S, u), cellFirst(S, u + 1)),
      run(c, u) {
        const { S, v } = c;
        const { labels, codes, within, groupOf, section } = v;
        for (let i = cellFirst(S, u), end = cellFirst(S, u + 1); i < end; i++) {
          const label = labels[i];
          const s = label < 0 || label >= S.types ? -1 : S.sectioned === 0 ? 0 : sectionOf(S, codes, within, i);
          section[i] = s >= 0 && S.groups > 0 && !(groupOf[s] >= 0 && groupOf[s] < S.groups) ? -1 : s;
        }
      },
    },

    // The cells section by section, the sections of a group beside each other. Answers the cells, and the sections and the types with one.
    order: {
      units: () => 1,
      scratch: ['sized', 'typed'],
      sends: (S, b) => b.turn + b.starts + b.rows + b.bounds,
      writes(S, a, u, P, into) {
        into.write('turn', 0, S.sections);
        into.write('starts', 0, S.sections + 1);
        into.write('rows', 0, S.n);
        into.write('bounds', 0, S.ranges + 1);
      },
      partial: 3,
      run(c) {
        const { S, v, part } = c;
        const { labels, groupOf, section, turn, starts, rows, bounds, sized, typed } = v;
        sized.fill(0);
        typed.fill(0);
        for (let i = 0; i < S.n; i++) {
          if (section[i] < 0) continue;
          part[0]++;
          sized[section[i]]++;
          typed[labels[i]]++;
        }
        for (let s = 0; s < S.sections; s++) if (sized[s] > 0) part[1]++;
        for (let type = 0; type < S.types; type++) if (typed[type] > 0) part[2]++;
        // A group's sections in turn; with no groups each section is its own, and a range ends where its share of the cells does.
        let at = 0;
        let cells = 0;
        for (let u = 0; u < S.ranges; u++) {
          bounds[u] = at;
          if (S.groups > 0) {
            for (let s = 0; s < S.sections; s++) if (groupOf[s] === u) turn[at++] = s;
            continue;
          }
          const share = (part[0] * (u + 1)) / S.ranges;
          while (at < S.sections && (cells < share || u === S.ranges - 1)) {
            cells += sized[at];
            turn[at] = at;
            at++;
          }
        }
        bounds[S.ranges] = at;
        let first = 0;
        for (let t = 0; t < at; t++) {
          starts[t] = first;
          first += sized[turn[t]];
          sized[turn[t]] = starts[t];
        }
        starts.fill(first, at);
        turn.fill(-1, at);
        for (let i = 0; i < S.n; i++) if (section[i] >= 0) rows[sized[section[i]]++] = i;
      },
    },

    // Each section of a range by itself. Answers its edges, and those that leave the section they start in.
    count: {
      units: S => S.ranges,
      scratch: ['typed', 'seen'],
      sends: (S, b) => b.rangeTold + b.rangeAbove + b.count + b.mean + b.cells,
      writes(S, a, u, P, into) {
        if (S.groups > 0) {
          into.write('count', u * S.pairs, (u + 1) * S.pairs);
          into.write('mean', u * S.pairs, (u + 1) * S.pairs);
          into.write('cells', u * S.types, (u + 1) * S.types);
          return;
        }
        into.write('rangeTold', u * S.pairs, (u + 1) * S.pairs);
        into.write('rangeAbove', u * S.pairs, (u + 1) * S.pairs);
      },
      partial: 2,
      run(c, u) {
        const { S, params, v, part } = c;
        const { labels, indptr, indices, section, turn, starts, rows, bounds, typed, seen, rangeTold, rangeAbove, count, mean, cells } = v;
        const { types } = S;
        const to = u * S.pairs;
        const grouped = S.groups > 0;
        if (grouped) {
          count.fill(0, to, to + S.pairs);
          mean.fill(0, to, to + S.pairs);
          cells.fill(0, u * types, (u + 1) * types);
        } else {
          rangeTold.fill(0, to, to + S.pairs);
          rangeAbove.fill(0, to, to + S.pairs);
        }
        for (let t = bounds[u]; t < bounds[u + 1]; t++) {
          const s = turn[t];
          const size = starts[t + 1] - starts[t];
          if (size === 0) continue;
          typed.fill(0);
          seen.fill(0);
          let edges = 0;
          for (let r = starts[t]; r < starts[t + 1]; r++) {
            const i = rows[r];
            const row = labels[i] * types;
            typed[labels[i]]++;
            for (let e = indptr[i], last = indptr[i + 1]; e < last; e++) {
              const j = indices[e];
              if (j === i) continue;
              if (section[j] !== s) {
                if (section[j] >= 0) part[1]++;
                continue;
              }
              seen[row + labels[j]]++;
              edges++;
            }
          }
          part[0] += edges;
          const drawn = size * (size - 1);
          for (let a = 0; a < types; a++) {
            if (typed[a] === 0) continue;
            if (grouped) cells[u * types + a] += typed[a];
            if (edges === 0) continue;
            for (let b = 0; b < types; b++) {
              if (typed[b] === 0) continue;
              const at = a * types + b;
              const expected = edges * ((typed[a] * (a === b ? typed[b] - 1 : typed[b])) / drawn);
              if (grouped) {
                count[to + at] += seen[at];
                mean[to + at] += expected;
              } else if (expected >= params.least) {
                rangeTold[to + at]++;
                if (seen[at] > expected) rangeAbove[to + at]++;
              }
            }
          }
        }
      },
    },

    // The ranges' sections together.
    together: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.told + b.above,
      writes(S, a, u, P, into) {
        into.write('told', 0, S.pairs);
        into.write('above', 0, S.pairs);
      },
      run(c) {
        const { S, v } = c;
        const { rangeTold, rangeAbove, told, above } = v;
        told.fill(0);
        above.fill(0);
        for (let u = 0, at = 0; u < S.ranges; u++) {
          for (let pair = 0; pair < S.pairs; pair++, at++) {
            told[pair] += rangeTold[at];
            above[pair] += rangeAbove[at];
          }
        }
      },
    },
  },

  *plan(S) {
    yield ['place'];
    const [labeled, sections, present] = yield ['order'];
    if (present < 2) throw new KernelRefusal('one-type', { cells: labeled, types: present });
    const [edges, across] = yield ['count'];
    if (edges === 0) throw new KernelRefusal('no-typed-edge', { cells: labeled, sections, across });
    if (S.apart === 1) yield ['together'];
    return { summary: { labeled, edges, across, sections, present } };
  },

  work: S => [
    { phase: 'place', count: S.n, calls: 1 },
    { phase: 'order', count: S.n + S.sections * Math.max(1, S.groups), calls: 1 },
    { phase: 'count', count: S.n + S.entriesMost, calls: 1 },
    ...(S.apart === 1 ? [{ phase: 'together', count: S.ranges * S.pairs, calls: 1 }] : []),
  ],

  rates: {
    shared: { place: 4, order: 10, count: 12, together: 2 },
    handed: { place: 6, order: 12, count: 12, together: 2 },
  },

  examples: [
    {
      name: 'in how many sections of three donors a pair is above chance, cells of no type and of no section, an edge between sections',
      params: { types: 6, codes: 3, withins: 3, groups: 0, least: 5 },
      inputs: rng => ({ ...exampleEdges(rng, { n: 900, types: 6, codes: 3, withins: 3, degree: 5, spare: 7 }), groupOf: new Int32Array(0) }),
    },
    {
      name: 'a value a group of sections, a group with none and sections of no group',
      params: { types: 5, codes: 12, withins: 1, groups: 4, least: 5 },
      inputs: rng => ({ ...exampleEdges(rng, { n: 1100, types: 5, codes: 12, withins: 1, degree: 6 }), groupOf: Int32Array.from({ length: 12 }, (_, section) => (section % 5 === 4 ? -1 : [3, 0, 1, 0][section % 4])) }),
    },
    {
      name: 'one section, more types than cells',
      params: { types: 60, codes: 0, withins: 1, groups: 0, least: 0 },
      inputs: rng => ({ ...exampleEdges(rng, { n: 40, types: 60, codes: 0, withins: 1, degree: 3 }), groupOf: new Int32Array(0) }),
    },
    {
      name: 'sections of a cell or two, and sections with none',
      params: { types: 9, codes: 90, withins: 1, groups: 0, least: 0.5 },
      inputs: rng => ({ ...exampleEdges(rng, { n: 160, types: 7, codes: 80, withins: 1, degree: 4 }), groupOf: new Int32Array(0) }),
    },
  ],
});
