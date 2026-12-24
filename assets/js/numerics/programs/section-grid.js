/**
 * @fileoverview The sections of a dataset laid side by side: every cell of a
 * section moved by one shift, so that no two sections' boxes meet and the
 * places within a section stay as they are.
 *
 * A **section** is a code of `codes`, or a pair of it and one of `within`
 * (slice 1 of a donor is not slice 1 of another): the pairs in the order of
 * `within`, then of `codes`, those that hold no cell passed over. The order
 * of each is the codes `first` (`firstWithin`) names, then the others
 * ascending. A cell of
 * no section, or at a place that is not finite, has no place (NaN).
 *
 * 1. `boxes`: each unit of rows, the box and the cells of each section in
 *    it. A unit holds eight rows or more a section, so the boxes of every
 *    unit together take less than the coordinates do.
 * 2. `lay` (one unit): the sections' boxes, and the grid they stand in, as
 *    square as it goes: each in the middle of its field, the fields as large
 *    as the widest and the tallest section, `gap` of the larger of the two
 *    apart. Its columns grow with x and its rows with y, from 0.
 * 3. `move`: each cell's coordinates and its section's shift, summed as
 *    float64 and kept as float32. A third coordinate stays as it is.
 *
 * Inputs (at scope rows): `places` (f32, `dims` a row), `codes` (i32, −1 for
 * none), `within` (i32, or none). Params: `dims` (2 or 3), `codes`, `withins`
 * (the categories of each, 1 for no `within`), `gap`, `first` and
 * `firstWithin` (lists of codes, each once; left out: ascending). Outputs: `laid` (f32,
 * `dims` a row), and one a section laid, in their order: `section` (its pair
 * as one number, `within * codes + code`) and `shift` (f64, x and y).
 * Summary: `cells` (placed), `sections`, `columns`, `rows`.
 *
 * Refuses, with the facts a sentence needs (`refusal.js`): `no-cell-placed`
 * (`cells`: those of the run) where no cell has a section and a finite place,
 * and `sections-at-one-point` (`cells`, `sections`: those placed) where no
 * section has an extent, so side by side they would lie on top of each other.
 *
 * @module numerics/programs/section-grid
 */

import { formatCountOf } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';

/** The least rows of a unit: a scheduling choice, the same on any workers. */
const UNIT_ROWS = 4096;

/** The least rows of a unit of `boxes` for each section, so the units' boxes stay smaller than the cells. */
const ROWS_A_SECTION = 8;

/** The numbers of a box: the least and the largest x, those of y, and the cells. */
const BOX = 5;

/** The section of row `i`, or −1. */
export function sectionOf(S, codes, within, i) {
  const code = codes[i];
  if (code < 0 || code >= S.codes) return -1;
  if (S.counted === 0) return code;
  const of = within[i];
  return of < 0 || of >= S.withins ? -1 : of * S.codes + code;
}

/** No code named to come first. */
const NONE = Object.freeze(/** @type {number[]} */ ([]));

/** Write into `order`, from `at`, the codes 0 to `count` − 1: those of `first`, then the others ascending. */
function orderCodes(order, at, count, first, named) {
  named.fill(0, 0, count);
  let to = at;
  for (let i = 0; i < first.length; i++) {
    named[first[i]] = 1;
    order[to++] = first[i];
  }
  for (let code = 0; code < count; code++) if (named[code] === 0) order[to++] = code;
}

/** Whether every coordinate of row `i` is finite. */
function placedAt(S, places, i) {
  let sum = 0;
  for (let at = i * S.dims, end = at + S.dims; at < end; at++) sum += places[at] - places[at];
  return sum === 0;
}

/**
 * The columns of the grid nearest a square: those of the smallest longer
 * side, the fewest of equal ones.
 *
 * @param {number} count
 * @param {number} width - of a field with its gap
 * @param {number} height
 * @returns {number}
 */
export function gridColumns(count, width, height) {
  let best = 1;
  let least = Infinity;
  for (let columns = 1; columns <= count; columns++) {
    const side = Math.max(columns * width, Math.ceil(count / columns) * height);
    if (side < least) {
      least = side;
      best = columns;
    }
    // More columns are only wider from here.
    if (columns * width >= least) break;
  }
  return best;
}

export const SECTION_GRID = defineProgram({
  id: 'section-grid',
  wasm: false,

  shape(params, lengths) {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'section-grid': ${message}`);
    };
    const { dims, codes, withins } = params;
    if (dims !== 2 && dims !== 3) refuse('section-grid-dims', `dims is the coordinates of a cell, 2 or 3, not ${String(dims)}.`);
    for (const [name, value] of Object.entries({ codes, withins })) {
      if (!Number.isSafeInteger(value) || value < 1) refuse('section-grid-categories', `${name} is how many categories there are, 1 or more, not ${String(value)}.`);
    }
    for (const [name, value, count] of [['first', params.first ?? NONE, codes], ['firstWithin', params.firstWithin ?? NONE, withins]]) {
      if (!Array.isArray(value) || value.some(code => !Number.isSafeInteger(code) || code < 0 || code >= count) || new Set(value).size !== value.length) {
        refuse('section-grid-first', `${name} is a list of codes under ${count}, each once.`);
      }
    }
    const n = lengths.codes;
    if (lengths.places !== n * dims) refuse('section-grid-places-length', `places holds ${formatCountOf(lengths.places, 'value')}: ${formatCountOf(n, 'row')} of ${dims} were expected.`);
    if (lengths.within !== n && (lengths.within !== 0 || withins !== 1)) refuse('section-grid-within-length', `within holds ${formatCountOf(lengths.within, 'code')}: one a cell, or none and one category.`);
    const sections = codes * withins;
    if (!Number.isSafeInteger(sections)) refuse('section-grid-sections', `The sections of codes ${codes} and withins ${withins} are more than a number counts exactly.`);
    const boxRows = Math.max(UNIT_ROWS, ROWS_A_SECTION * sections);
    // At most a section a cell holds one.
    return { n, dims, codes, withins, counted: lengths.within > 0 ? 1 : 0, sections, laid: Math.min(sections, n), boxRows, boxUnits: Math.max(1, Math.ceil(n / boxRows)), rowUnits: Math.ceil(n / UNIT_ROWS) };
  },

  buffers: S => ({
    places: { type: 'f32', length: S.n * S.dims, role: 'input', row: S.dims },
    codes: { type: 'i32', length: S.n, role: 'input' },
    within: { type: 'i32', length: S.counted * S.n, role: 'input' },
    box: { type: 'f64', length: S.boxUnits * S.sections * BOX, role: 'state' },
    // The shift of each section, laid or not, x and y.
    shiftOf: { type: 'f64', length: S.sections * 2, role: 'state' },
    // The codes in the order they are laid in, then those of `within`; and which of them `first` names.
    order: { type: 'i32', length: S.codes + S.withins, role: 'scratch' },
    named: { type: 'u8', length: Math.max(S.codes, S.withins), role: 'scratch' },
    laid: { type: 'f32', length: S.n * S.dims, role: 'output', row: S.dims },
    section: { type: 'f64', length: S.laid, role: 'output' },
    shift: { type: 'f64', length: S.laid * 2, role: 'output', row: 2 },
  }),

  phases: {
    boxes: {
      units: S => S.boxUnits,
      scratch: [],
      sends: (S, b) => b.box,
      writes: (S, a, u, P, into) => into.write('box', u * S.sections * BOX, (u + 1) * S.sections * BOX),
      run(c, u) {
        const { S, v } = c;
        const { places, codes, within, box } = v;
        const from = u * S.sections * BOX;
        for (let s = 0; s < S.sections; s++) {
          const at = from + s * BOX;
          box[at] = Infinity;
          box[at + 1] = -Infinity;
          box[at + 2] = Infinity;
          box[at + 3] = -Infinity;
          box[at + 4] = 0;
        }
        for (let i = u * S.boxRows, end = Math.min(S.n, i + S.boxRows); i < end; i++) {
          const s = sectionOf(S, codes, within, i);
          if (s < 0 || !placedAt(S, places, i)) continue;
          const at = from + s * BOX;
          const x = places[i * S.dims];
          const y = places[i * S.dims + 1];
          if (x < box[at]) box[at] = x;
          if (x > box[at + 1]) box[at + 1] = x;
          if (y < box[at + 2]) box[at + 2] = y;
          if (y > box[at + 3]) box[at + 3] = y;
          box[at + 4]++;
        }
      },
    },

    lay: {
      units: () => 1,
      scratch: ['order', 'named'],
      sends: (S, b) => b.box + b.shiftOf + b.section + b.shift,
      writes: (S, a, u, P, into) => {
        // The first unit's boxes become the sections'.
        into.write('box', 0, S.sections * BOX);
        into.write('shiftOf', 0, S.sections * 2);
        into.write('section', 0, S.laid);
        into.write('shift', 0, S.laid * 2);
      },
      // The cells placed, the sections, the columns, the rows and the largest section's longer side.
      partial: 5,
      // a: the gap.
      run(c, u, a) {
        const { S, v } = c;
        const { box, shiftOf, section, shift, order, named } = v;
        let count = 0;
        let cells = 0;
        let width = 0;
        let height = 0;
        for (let s = 0; s < S.sections; s++) {
          const at = s * BOX;
          for (let other = 1; other < S.boxUnits; other++) {
            const from = other * S.sections * BOX + at;
            if (box[from] < box[at]) box[at] = box[from];
            if (box[from + 1] > box[at + 1]) box[at + 1] = box[from + 1];
            if (box[from + 2] < box[at + 2]) box[at + 2] = box[from + 2];
            if (box[from + 3] > box[at + 3]) box[at + 3] = box[from + 3];
            box[at + 4] += box[from + 4];
          }
          if (box[at + 4] === 0) continue;
          count++;
          cells += box[at + 4];
          width = Math.max(width, box[at + 1] - box[at]);
          height = Math.max(height, box[at + 3] - box[at + 2]);
        }
        const longest = Math.max(width, height);
        const gap = a[0] * longest;
        const columns = gridColumns(count, width + gap, height + gap);
        orderCodes(order, 0, S.codes, c.params.first ?? NONE, named);
        orderCodes(order, S.codes, S.withins, c.params.firstWithin ?? NONE, named);
        let place = 0;
        for (let pair = 0; pair < S.sections; pair++) {
          const own = pair % S.codes;
          const s = order[S.codes + (pair - own) / S.codes] * S.codes + order[own];
          const at = s * BOX;
          if (box[at + 4] === 0) continue;
          const column = place % columns;
          const row = (place - column) / columns;
          const x = column * (width + gap) + (width - (box[at + 1] - box[at])) / 2 - box[at];
          const y = row * (height + gap) + (height - (box[at + 3] - box[at + 2])) / 2 - box[at + 2];
          shiftOf[s * 2] = x;
          shiftOf[s * 2 + 1] = y;
          section[place] = s;
          shift[place * 2] = x;
          shift[place * 2 + 1] = y;
          place++;
        }
        c.part[0] = cells;
        c.part[1] = count;
        c.part[2] = columns;
        c.part[3] = Math.ceil(count / columns);
        c.part[4] = longest;
      },
    },

    move: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.laid,
      writes: (S, a, u, P, into) => into.write('laid', u * UNIT_ROWS * S.dims, Math.min(S.n, (u + 1) * UNIT_ROWS) * S.dims),
      run(c, u) {
        const { S, v } = c;
        const { places, codes, within, shiftOf, laid } = v;
        for (let i = u * UNIT_ROWS, end = Math.min(S.n, i + UNIT_ROWS); i < end; i++) {
          const at = i * S.dims;
          const s = sectionOf(S, codes, within, i);
          if (s < 0 || !placedAt(S, places, i)) {
            for (let axis = 0; axis < S.dims; axis++) laid[at + axis] = NaN;
            continue;
          }
          laid[at] = places[at] + shiftOf[s * 2];
          laid[at + 1] = places[at + 1] + shiftOf[s * 2 + 1];
          if (S.dims === 3) laid[at + 2] = places[at + 2];
        }
      },
    },
  },

  *plan(S, params) {
    yield ['boxes'];
    const answer = yield ['lay', params.gap];
    const [cells, sections, columns, rows, longest] = answer;
    if (cells === 0) throw new KernelRefusal('no-cell-placed', { cells: S.n });
    if (longest === 0) throw new KernelRefusal('sections-at-one-point', { cells, sections });
    yield ['move'];
    return { summary: { cells, sections, columns, rows }, lengths: { section: sections, shift: sections * 2 } };
  },

  work: S => [
    { phase: 'boxes', count: S.n + S.boxUnits * S.sections, calls: 1 },
    { phase: 'lay', count: S.boxUnits * S.sections, calls: 1 },
    { phase: 'move', count: S.n, calls: 1 },
  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of 8, for a price before this machine
  // has run the program; the first run's own rates take their place. Where they were measured: the decision record,
  // "The sections side by side".
  rates: {
    shared: { boxes: 26, lay: 10, move: 35 },
    handed: { boxes: 32, lay: 10, move: 46 },
  },

  examples: [
    {
      name: 'sections of one origin, one of no cell, cells of none and a place that is not finite',
      params: { dims: 2, codes: 5, withins: 1, gap: 0.05 },
      inputs: rng => exampleSections(rng, { n: 9000, dims: 2, codes: 5, withins: 1 }),
    },
    {
      name: 'slices of the same names in several donors, three coordinates, some of both first',
      params: { dims: 3, codes: 3, withins: 4, gap: 0.05, first: [2, 0], firstWithin: [3] },
      inputs: rng => exampleSections(rng, { n: 700, dims: 3, codes: 3, withins: 4 }),
    },
    {
      name: 'one section',
      params: { dims: 2, codes: 1, withins: 1, gap: 0.05 },
      inputs: rng => exampleSections(rng, { n: 40, dims: 2, codes: 1, withins: 1 }),
    },
  ],
});

/**
 * Cells of sections that lie on top of each other, each of its own size:
 * every eleventh cell of none, the last category of no cell where there are
 * more than four, and a place that is not finite.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, dims: number, codes: number, withins: number}} of
 * @returns {{places: Float32Array, codes: Int32Array, within: Int32Array}}
 */
export function exampleSections(rng, { n, dims, codes, withins }) {
  const held = codes > 4 ? codes - 1 : codes;
  const code = Int32Array.from({ length: n }, (_, cell) => (cell % 11 === 10 ? -1 : rng.below(held)));
  const within = withins === 1 ? new Int32Array(0) : Int32Array.from({ length: n }, (_, cell) => (cell % 13 === 12 ? -1 : rng.below(withins)));
  const places = Float32Array.from({ length: n * dims }, (_, at) => {
    const cell = Math.floor(at / dims);
    const size = 1000 + 400 * Math.max(0, code[cell]);
    return 5000 + size * rng.unit() * (at % dims === 1 ? 2 : 1);
  });
  if (n > 3) places[3 * dims] = NaN;
  return { places, codes: code, within };
}
