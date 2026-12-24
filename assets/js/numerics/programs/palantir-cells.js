/**
 * @fileoverview The cells Palantir's pseudotime starts from and keeps to,
 * read off its diffusion maps (`app/compute/kernels/palantir.js`): the root,
 * the root's connected part of the multiscale space, and each cell's place
 * among the terminal categories a person named.
 *
 * - **The columns read.** A column holds a pair where its eigenvalue is a
 *   number; past the pairs a graph holds (a scope of fewer cells than the
 *   components asked) `graph-eigen.js` writes the column NaN, eigenvalue and
 *   values, and nothing here reads it. A cell has coordinates where every
 *   column that holds a pair is a number in its row (a cell with no edge has
 *   none); a map that holds no pair places no cell.
 * - **The connected parts.** A diffusion map of a kernel graph of several
 *   connected parts (`graph-eigen.js`, `multiscale-space.js`) holds each
 *   part's stationary column: eigenvalue 1, its values the same on the
 *   part's cells and 0 on every other cell. A cell's part is the first
 *   stationary column it has a value other than 0 in; a cell of no such
 *   column (a cell with no coordinates, a part whose stationary column the
 *   map does not hold) is in none. A map with no stationary column at all
 *   (one written by other software without it) is one part: every cell with
 *   coordinates.
 * - **The root**: a cell named outright, or the earliest cell of a category
 *   by the rule of `../trajectory-rules.js` on those parts and the
 *   map's first diffusion component, as `root-of-category.js` finds it (its
 *   calls are spread into this program: `ROOT_PHASES`).
 * - **The root's part of the multiscale space** (`kept`): the space's rows of
 *   the root's part, every other row not a number. Palantir joins the parts
 *   of its neighbour graph; Cellucid keeps them apart, so a cell of another
 *   part than the root's is no cell of the waypoints, the neighbour graph or
 *   the shortest paths, and has no pseudotime. The space varies on the
 *   root's part where its maps hold a diffusion component of that part
 *   (each part chooses its own columns: `multiscale-space.js`); the other
 *   parts' columns, 0 on it, place none of its cells (`waypoints.js`). A
 *   part of several cells that lies at one point of the space (its maps hold
 *   none of its components) is refused (`root-part-at-one-point`): a
 *   pseudotime there would be 0 throughout; so is a root of no part
 *   (`root-unplaced`: a cell with no coordinates).
 * - **The named terminal categories** (`terminal`): each cell's place in the
 *   list of codes named (`named`, the stored codes of a field's categories,
 *   in the order a person named them), −1 for a cell of none of them; none
 *   where no category is named (the terminal states are found).
 *
 * Inputs: `codes` (i32, n: the root's field's codes), `diffmap` (f32, n ×
 * `width`: `DM_EigenVectors`), `evals` (f64, `width`: `DM_EigenValues`),
 * `ms` (f32, n × `dims`: `DM_EigenVectors_multiscaled`), `terminalCodes`
 * (i32, n where categories are named, else none: the named field's codes).
 * Outputs: `root` (i32, 1), `kept` (f32, n × `dims`), `terminal` (i32, n
 * where categories are named, else none). Summary: `cells`, `root`, `rule`,
 * `column`, `candidates` (`root-of-category.js`'s), `parts` (the map's
 * stationary columns), `outside` (cells with coordinates in another part
 * than the root's), `inside` (the root's part's cells).
 *
 * @module numerics/programs/palantir-cells
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { isDiffusionEigenvalue } from '../trajectory-rules.js';
import { ROOT_PHASES, ROOT_RATES, ROOT_UNIT, chooseRoot, rootBuffers, rootShapeOf, rootWork } from './root-of-category.js';

/** The first scope row of unit `u` of a row call. @param {number} u */
const rowFirst = u => u * ROOT_UNIT;

/** Past the last scope row of unit `u` of a row call. @param {{n: number}} S @param {number} u */
const rowEnd = (S, u) => Math.min(S.n, (u + 1) * ROOT_UNIT);

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'palantir-cells': ${words}`), { code });
}

/**
 * Whether a column of a map holds a pair: its eigenvalue is a number
 * (module overview).
 *
 * @param {number} value
 */
const holdsPair = value => value - value === 0;

/**
 * The stationary columns of a map: those that hold a pair whose eigenvalue
 * is a connected part's own 1 (`isDiffusionEigenvalue`).
 *
 * @param {ArrayLike<number>} evals
 * @param {number} width
 */
function stationaryCount(evals, width) {
  let count = 0;
  for (let j = 0; j < width; j++) if (holdsPair(evals[j]) && !isDiffusionEigenvalue(evals[j])) count++;
  return count;
}

/**
 * The columns of a map that hold a pair.
 *
 * @param {ArrayLike<number>} evals
 * @param {number} width
 */
function pairCount(evals, width) {
  let count = 0;
  for (let j = 0; j < width; j++) if (holdsPair(evals[j])) count++;
  return count;
}

export const PALANTIR_CELLS = defineProgram({
  id: 'palantir-cells',
  wasm: false,

  shape(params, lengths) {
    const { dims, named } = params;
    if (!Number.isSafeInteger(dims) || dims < 1) refuse('palantir-cells-dims', `dims is the multiscale space's columns, 1 or more, not ${String(dims)}.`);
    if (!Array.isArray(named) || !named.every(code => Number.isSafeInteger(code) && code >= 0) || new Set(named).size !== named.length) {
      refuse('palantir-cells-named', 'named is the codes of the terminal categories named, each a code of the field once (none: the terminal states are found).');
    }
    const S = rootShapeOf('palantir-cells', params, { ...lengths, label: lengths.codes });
    if (lengths.ms !== S.n * dims) refuse('palantir-cells-ms-length', `ms holds ${formatCountOf(lengths.ms, 'value')}: ${formatCountOf(S.n, 'row')} of ${dims} were expected.`);
    const terminal = named.length > 0 ? S.n : 0;
    if (lengths.terminalCodes !== terminal) refuse('palantir-cells-terminal-codes-length', `terminalCodes holds ${formatCountOf(lengths.terminalCodes ?? 0, 'code')}: one a cell where categories are named, else none.`);
    return { ...S, dims, named: named.length, terminal };
  },

  buffers: S => ({
    ...rootBuffers(S),
    // Each cell's connected part, read off the map (module overview): what the root's calls read as a graph's parts.
    label: { type: 'i32', length: S.n, role: 'state' },
    ms: { type: 'f32', length: S.n * S.dims, role: 'input', row: S.dims },
    terminalCodes: { type: 'i32', length: S.terminal, role: 'input' },
    root: { type: 'i32', length: 1, role: 'output' },
    kept: { type: 'f32', length: S.n * S.dims, role: 'output', row: S.dims },
    terminal: { type: 'i32', length: S.terminal, role: 'output' },
  }),

  phases: {
    // Each cell's part. Answers the map's stationary columns.
    parts: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.label,
      writes: (S, a, u, P, into) => into.write('label', rowFirst(u), rowEnd(S, u)),
      partial: 1,
      merge(parts, units, out) {
        out[0] = units > 0 ? parts[0] : 0;
      },
      run(c, u) {
        const { width } = c.S;
        const { diffmap, evals, label } = c.v;
        const stationary = stationaryCount(evals, width);
        // A map that holds no pair places no cell.
        const pairs = pairCount(evals, width);
        for (let i = rowFirst(u), end = rowEnd(c.S, u); i < end; i++) {
          const at = i * width;
          let part = -1;
          let placed = pairs > 0;
          for (let j = 0; j < width && placed; j++) {
            if (!holdsPair(evals[j])) continue;
            const x = diffmap[at + j];
            placed = x - x === 0;
            if (placed && part < 0 && !isDiffusionEigenvalue(evals[j]) && x !== 0) part = j;
          }
          // With no stationary column, every cell with coordinates is of the one part.
          label[i] = !placed ? -1 : stationary === 0 ? 0 : part;
        }
        c.part[0] = stationary;
      },
    },

    ...ROOT_PHASES,

    // The root (a[0]), written. Answers its part.
    place: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.root,
      writes: (S, a, u, P, into) => into.write('root', 0, 1),
      partial: 1,
      run(c, u, a) {
        c.v.root[0] = a[0];
        c.part[0] = c.v.label[a[0]];
      },
    },

    // The root's part of the space (a[0] the part, a[1] the root), and each cell's place among the named categories.
    // Answers the cells with coordinates outside the part, the part's cells, and those of them whose row of the space
    // is a number throughout and not the root's.
    keep: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.kept + b.terminal,
      writes: (S, a, u, P, into) => {
        into.write('kept', rowFirst(u) * S.dims, rowEnd(S, u) * S.dims);
        if (S.terminal > 0) into.write('terminal', rowFirst(u), rowEnd(S, u));
      },
      partial: 3,
      run(c, u, a) {
        const { dims, terminal: named } = c.S;
        const { ms, kept, label, terminalCodes, terminal } = c.v;
        const part = a[0];
        const root = a[1] * dims;
        const codes = c.params.named;
        let outside = 0;
        let inside = 0;
        let apart = 0;
        for (let i = rowFirst(u), end = rowEnd(c.S, u); i < end; i++) {
          const at = i * dims;
          if (label[i] === part) {
            inside++;
            let finite = true;
            let differs = false;
            for (let l = 0; l < dims; l++) {
              const x = ms[at + l];
              kept[at + l] = x;
              finite = finite && x - x === 0;
              differs = differs || x !== ms[root + l];
            }
            if (finite && differs) apart++;
          } else {
            if (label[i] >= 0) outside++;
            for (let l = 0; l < dims; l++) kept[at + l] = NaN;
          }
          if (named === 0) continue;
          let place = -1;
          for (let k = 0; k < codes.length && place < 0; k++) if (terminalCodes[i] === codes[k]) place = k;
          terminal[i] = place;
        }
        c.part[0] = outside;
        c.part[1] = inside;
        c.part[2] = apart;
      },
    },
  },

  *plan(S) {
    const parts = (yield ['parts'])[0];
    const { root, rule, column, candidates } = yield* chooseRoot(S);
    const part = (yield ['place', root])[0];
    // What the maps leave nothing to order is refused by a code its method words (`../refusal.js`).
    if (part < 0) throw new KernelRefusal('root-unplaced');
    const [outside, inside, apart] = yield ['keep', part, root];
    if (inside > 1 && apart === 0) throw new KernelRefusal('root-part-at-one-point', { cells: inside });
    return { summary: { cells: S.n, root, rule, column, candidates, parts, outside, inside } };
  },

  work: S => [
    { phase: 'parts', count: S.n * S.width, calls: 1 },
    ...rootWork(S),
    { phase: 'place', count: 1, calls: 1 },
    { phase: 'keep', count: S.n * (S.dims + S.named), calls: 1 },

  ],

  // One worker's nanoseconds for one count of each call, for a price before this machine has run them (developer doc
  // 40, the trajectory's numerics); the root's calls are `root-of-category`'s. A run's own rates take their place.
  rates: {
    shared: { ...ROOT_RATES, parts: 1.5, place: 1000, keep: 1.5 },
    handed: { ...ROOT_RATES, parts: 1.5, place: 1000, keep: 2 },
  },

  examples: [
    {
      name: 'a connected map: the earliest cell of a category, its space kept whole, two categories named',
      params: { category: 0, cell: -1, width: 4, dims: 3, named: [2, 1] },
      inputs: rng => exampleCells(rng, { n: 6000, width: 4, dims: 3, apart: 0, alone: 3, terminal: true }),
    },
    {
      name: 'two parts and cells with no coordinates: the root\'s part kept, the other\'s rows not numbers',
      params: { category: 0, cell: -1, width: 5, dims: 3, named: [] },
      inputs: rng => exampleCells(rng, { n: 700, width: 5, dims: 3, apart: 90, alone: 4, terminal: false }),
    },
    {
      name: 'a cell named outright, in the second part',
      params: { category: 1, cell: 703, width: 5, dims: 3, named: [] },
      inputs: rng => exampleCells(rng, { n: 700, width: 5, dims: 3, apart: 90, alone: 0, terminal: false }),
    },
    {
      name: 'every cell of the root\'s part in its category: the end farther from the category\'s median',
      params: { category: 0, cell: -1, width: 5, dims: 3, named: [] },
      inputs: rng => {
        const made = exampleCells(rng, { n: 300, width: 5, dims: 3, apart: 40, alone: 0, terminal: false });
        made.codes.fill(0, 0, 300);
        return made;
      },
    },
    {
      name: 'fewer cells than the components asked: the columns past the pairs not numbers, eigenvalue and values',
      params: { category: 0, cell: -1, width: 6, dims: 2, named: [1] },
      inputs: rng => {
        const made = exampleCells(rng, { n: 5, width: 6, dims: 2, apart: 0, alone: 0, terminal: true });
        made.evals.fill(NaN, 4);
        for (let cell = 0; cell < 5; cell++) made.diffmap.fill(NaN, cell * 6 + 4, cell * 6 + 6);
        return made;
      },
    },
    {
      name: 'a map with no stationary column: one part',
      params: { category: 0, cell: -1, width: 3, dims: 2, named: [0] },
      inputs: rng => {
        const made = exampleCells(rng, { n: 400, width: 3, dims: 2, apart: 0, alone: 2, terminal: true });
        return { ...made, evals: Float64Array.of(0.99, 0.97, 0.9) };
      },
    },
  ],
});

/**
 * Planted diffusion maps for an example: `n` cells on a line in one part,
 * `apart` in a second part (rows `n …`), `alone` with no coordinates (the
 * last rows). Column 0 is the line's stationary column and column 1 the
 * second part's, each the same on its part and 0 off it; column 2 is the
 * line's first diffusion component (its place on it), and the rest noise.
 * The codes put category 0 at the line's start; the multiscale space is the
 * diffusion columns with noise.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, width: number, dims: number, apart: number, alone: number, terminal: boolean}} of
 */
export function exampleCells(rng, { n, width, dims, apart, alone, terminal }) {
  const total = n + apart + alone;
  const codes = new Int32Array(total);
  const diffmap = new Float32Array(total * width);
  const ms = new Float32Array(total * dims);
  const evals = Float64Array.from({ length: width }, (_, j) => (j < 2 ? 1 : 1 - 0.01 * j));
  for (let cell = 0; cell < total; cell++) {
    const at = cell * width;
    if (cell >= n + apart) {
      codes[cell] = 0;
      diffmap.fill(NaN, at, at + width);
      ms.fill(NaN, cell * dims, (cell + 1) * dims);
      continue;
    }
    const line = cell < n;
    const place = line ? cell / Math.max(1, n - 1) : rng.unit();
    codes[cell] = line ? (place < 1 ? Math.floor(place * 4) : 3) : 1 + rng.below(2);
    diffmap[at] = line ? 0.02 : 0;
    diffmap[at + 1] = line ? 0 : 0.1;
    for (let j = 2; j < width; j++) diffmap[at + j] = j === 2 ? (line ? place - 0.5 + 0.01 * rng.unit() : 0) : 0.1 * (rng.unit() - 0.5);
    for (let l = 0; l < dims; l++) ms[cell * dims + l] = diffmap[at + Math.min(width - 1, 2 + l)] + 0.001 * rng.unit();
  }
  return { codes, diffmap, evals, ms, terminalCodes: terminal ? Int32Array.from(codes) : new Int32Array(0) };
}
