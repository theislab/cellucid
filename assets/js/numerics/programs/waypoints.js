/**
 * @fileoverview Palantir's space and its waypoints (Setty et al. 2019,
 * "Characterization of cell fate probabilities in single-cell data with
 * Palantir", Supplementary Note 1, eqs. 6–10): the multiscale space scaled
 * column by column to [0, 1], the cells at its edges, the start of the
 * pseudotime, each named terminal category's cell, and the cells sampled to
 * stand for every part of the space, whose shortest paths
 * (`shortest-paths.js`) the pseudotime and the fates are made from
 * (`palantir-order.js`, `palantir-fates.js`).
 *
 * The details the paper leaves open are taken as Palantir 1.4.6 settles them
 * (`palantir.core.run_palantir`, `_start_cells`, `_max_min_sampling`, and
 * `palantir.utils.early_cell` with `find_terminal_states`, read as a
 * reference; GPL, and nothing of it is copied):
 *
 * - **The space** is each column's values less its smallest, over its range
 *   (scikit-learn's `minmax_scale`, which Palantir applies before anything
 *   else); a column with one value is 0. Every later distance (the
 *   neighbour graph's, the start's, the chain's) is in this space, which is
 *   an output (`space`) for the neighbour search to read.
 * - **The boundary cells** are each column's smallest and largest cell,
 *   by the multiscale space's own values (Palantir's `idxmin` and `idxmax`
 *   of the scaled space, which orders each column as the unscaled one does;
 *   in float32 two values close to a column's end can scale to one, and
 *   the unscaled values still tell them apart).
 * - **A named terminal category's cell** (`endCells`) is Palantir's
 *   `early_cell` rule on the multiscale space: the columns in order, each
 *   column's largest cell before its smallest, the first of them that is a
 *   cell of the category. It is a boundary cell, so a waypoint, and the
 *   shortest paths start from it as from every waypoint (Palantir adds its
 *   terminal cells to the waypoints). A category no column ends in has
 *   none (−1), where Palantir's helper raises `CellNotFoundException` and
 *   skips the category; `palantir-fates.js` then takes the category's
 *   latest cell.
 * - **The start** is the boundary cell nearest the root in the space
 *   (Euclidean), or the root itself (`useEarlyCellAsStart`).
 * - **Max–min sampling**, column by column: `⌊W / L⌋` cells a column (`W`
 *   at least `max(3, L)`), the first drawn at random, each next the cell
 *   farthest, along that column alone, from the column's cells chosen so
 *   far (the largest of the least distances, Gonzalez's farthest-point
 *   rule). Each round's farthest cell is the next round's input, so a
 *   column's rounds follow one another, and no column reads another's: a
 *   call of the gang (`pick`) makes a round of up to `COLUMNS_A_CALL`
 *   columns at once, the units' farthest cells merged in unit order. On a
 *   sample of one unit it makes every round of them: the one unit knows
 *   each round's farthest cell itself. Each cell's least distances, and
 *   whether it is chosen, are its unit's own (`owned`), so a round hands
 *   back each column's farthest cell and nothing else.
 * - **A column of one value** over the cells places none of them: it has
 *   no boundary cells and samples none, and `L` counts only the columns
 *   that vary. Palantir's own space has none (each diffusion component of a
 *   connected graph varies); a space kept to one connected part of a map
 *   has the other parts' columns, 0 on it (`multiscale-space.js`,
 *   `palantir-cells.js`), and its waypoints are then those of the part's
 *   own columns alone, as Palantir's on that part's graph. A space where no
 *   column varies (one cell) has the start alone.
 * - **The waypoints** are the start, then the sampled and boundary cells
 *   but the start, each once.
 *
 * Where Cellucid's arithmetic says more: the first cell of a column is
 * `below(draw(key3(seed, column, 0), 0), n)`, or the first cell with
 * coordinates at or after it; every tie (a column's smallest or largest
 * value, the farthest cell, the nearest boundary) goes to the smaller row,
 * as numpy's `argmax` and `argmin` take the first;
 * the waypoints after the start ascend by scope row. A row with a value
 * that is not finite is no cell: its row of the space is NaN, and it is no
 * boundary and never sampled. A distance along one column is the exact
 * difference of two float32 values, so the sampling is the same however it
 * is cut.
 *
 * Inputs: `ms` (f32, n × `dims`: the multiscale space), `early` (i32, 1: the
 * root's scope row, `root-of-category`'s), `terminal` (i32, n where `named`
 * categories are named, else none: each cell's place among them, −1 for
 * none; `palantir-cells.js`'s). Outputs: `space` (f32, n × `dims`),
 * `waypoints` (i32: scope rows, the start first; the plan says how many),
 * `endCells` (i32, `named`: each named category's cell, −1 for none).
 * Summary: `cells`, `placed` (cells with coordinates), `waypoints`, `start`,
 * `boundaries` (distinct boundary cells), `columns` (the columns that vary),
 * `noEndCell` (named categories no column ends in).
 *
 * @module numerics/programs/waypoints
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { below, draw, key3 } from '../rng.js';

/** Rows of a unit of a row call: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

/** The fewest waypoints Palantir samples, at least one a column. */
const WAYPOINTS_FEWEST = 3;

/**
 * The columns one call samples at most: a cut of the data, as wide as what a
 * unit hands back for them (two numbers a column) is let be. A space of more
 * columns samples them in as many calls a round as they take.
 */
const COLUMNS_A_CALL = 16;

/** A cell's least distance where it is no cell: below every distance, so never the farthest. */
const NO_CELL = -1;

/** The first row of unit `u`. @param {number} u */
const unitFirst = u => u * ROWS_A_UNIT;

/** Past the last row of unit `u`. @param {{n: number}} S @param {number} u */
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'waypoints': ${words}`), { code });
}

/**
 * Whether row `i` of `values` (rows of `width`) is a cell: every value of
 * it a number.
 *
 * @param {ArrayLike<number>} values
 * @param {number} i
 * @param {number} width
 */
function isCell(values, i, width) {
  for (let l = 0, at = i * width; l < width; l++, at++) {
    if (!(values[at] - values[at] === 0)) return false;
  }
  return true;
}

/**
 * The waypoints a column samples (`⌊W / L⌋`, `W` at least `max(3, L)`):
 * Palantir's count, and the rounds of max–min sampling a column makes.
 *
 * @param {number} waypoints - W
 * @param {number} dims - L
 */
function waypointsAColumn(waypoints, dims) {
  return Math.floor(Math.max(waypoints, WAYPOINTS_FEWEST, dims) / dims);
}

/**
 * One round of max–min sampling along `column` over the rows `[first, end)`
 * of a unit (module overview): cell `cell` chosen where it is one of them,
 * and, unless the round is the column's `last`, each row's least distance to
 * the column's chosen cells. The column's `opening` round takes a row's
 * distance to `cell` alone, and marks the column's boundary cells as chosen:
 * they are waypoints, but no distance is measured to them. Answers in
 * `c.part[2 · at]` and `c.part[2 · at + 1]` the farthest row's least distance
 * and the row (the smaller row of equal distances), −∞ and −1 where the round
 * measures none.
 *
 * @param {import('../program.js').UnitContext} c
 * @param {number} column
 * @param {number} at - The column's place among those the call samples
 * @param {number} cell
 * @param {boolean} opening
 * @param {boolean} last
 * @param {number} first
 * @param {number} end
 */
function pickRound(c, column, at, cell, opening, last, first, end) {
  const { dims, width } = c.S;
  const { scaled, least, chosen, boundary } = c.v;
  if (cell >= first && cell < end) chosen[cell - c.from.chosen] = 1;
  if (opening) {
    for (let b = 2 * column; b < 2 * column + 2; b++) {
      if (boundary[b] >= first && boundary[b] < end) chosen[boundary[b] - c.from.chosen] = 1;
    }
  }
  let farthest = -Infinity;
  let farthestRow = -1;
  if (!last) {
    const from = scaled[cell * dims + column];
    // A unit's least distances lie column after column, its rows in order.
    const own = first * width + at * (end - first) - c.from.least;
    for (let i = first; i < end; i++) {
      // A row of the space is a cell's, every value a number, or none's, every value NaN (`scale`).
      const value = scaled[i * dims + column];
      let distance = NO_CELL;
      if (value - value === 0) {
        // The exact difference of two float32 values.
        distance = Math.abs(value - from);
        const before = least[own + i - first];
        if (!opening && before < distance) distance = before;
      }
      least[own + i - first] = distance;
      if (distance > farthest) {
        farthest = distance;
        farthestRow = i;
      }
    }
  }
  c.part[2 * at] = farthest;
  c.part[2 * at + 1] = farthestRow;
}

export const WAYPOINTS = defineProgram({
  id: 'waypoints',
  wasm: false,

  shape(params, lengths) {
    const { dims, waypoints, seed, useEarlyCellAsStart, named } = params;
    if (!Number.isSafeInteger(dims) || dims < 1) refuse('waypoints-dims', `dims is the multiscale space's columns, 1 or more, not ${String(dims)}.`);
    if (!Number.isSafeInteger(waypoints) || waypoints < 1) refuse('waypoints-waypoints', `waypoints is how many cells are sampled, 1 or more, not ${String(waypoints)}.`);
    if (!Number.isSafeInteger(seed)) refuse('waypoints-seed', `seed is a whole number, not ${String(seed)}.`);
    if (typeof useEarlyCellAsStart !== 'boolean') refuse('waypoints-early-cell-flag', 'useEarlyCellAsStart says whether the root is the start: true or false.');
    if (!Number.isSafeInteger(named) || named < 0) refuse('waypoints-named', `named is how many terminal categories are named, 0 (found later) or more, not ${String(named)}.`);
    if (lengths.ms % dims !== 0) refuse('waypoints-ms-length', `ms holds ${formatCountOf(lengths.ms, 'value')}, not whole rows of ${dims}.`);
    if (lengths.early !== 1) refuse('waypoints-early-length', `early holds ${formatCountOf(lengths.early ?? 0, 'cell')}: the root, one.`);
    const n = lengths.ms / dims;
    if (lengths.terminal !== (named > 0 ? n : 0)) refuse('waypoints-terminal-length', `terminal holds ${formatCountOf(lengths.terminal ?? 0, 'value')}: one a cell where categories are named, else none.`);
    return {
      n,
      dims,
      named,
      // The rounds of every column together, at most (`L · ⌊max(W, 3, L) / L⌋` for the L columns that vary): what the
      // work is stated by.
      roundsMost: Math.max(waypoints, WAYPOINTS_FEWEST, dims),
      // The start, the sampled cells (`L · ⌊max(W, 3, L) / L⌋`, at most `max(W, 3, dims)` for the L columns that vary)
      // and the boundaries, each once: no more than the cells.
      capacity: Math.min(n, 1 + Math.max(waypoints, WAYPOINTS_FEWEST, dims) + 2 * dims),
      units: Math.ceil(n / ROWS_A_UNIT),
      // The rows of a unit's part of what is its own, and the columns a call samples.
      unitRows: Math.max(1, Math.min(n, ROWS_A_UNIT)),
      width: Math.min(dims, COLUMNS_A_CALL),
    };
  },

  buffers: S => ({
    ms: { type: 'f32', length: S.n * S.dims, role: 'input', row: S.dims },
    early: { type: 'i32', length: 1, role: 'input' },
    terminal: { type: 'i32', length: S.named > 0 ? S.n : 0, role: 'input' },
    // Each unit's smallest and largest value of each column over its cells, their rows, and its cells (`bounds`); then
    // each column's smallest, range, and smallest and largest cell (the boundary cells).
    unitBounds: { type: 'f64', length: S.units * (4 * S.dims + 1), role: 'state' },
    lower: { type: 'f64', length: S.dims, role: 'state' },
    span: { type: 'f64', length: S.dims, role: 'state' },
    boundary: { type: 'i32', length: 2 * S.dims, role: 'state' },
    scaled: { type: 'f32', length: S.n * S.dims, role: 'state' },
    // A unit's cells': the least distance, along each column being sampled, to the column's cells chosen so far; and
    // whether it is a sampled or a boundary cell, which the first worker takes of every unit for the list.
    least: { type: 'f64', length: S.units * S.unitRows * S.width, role: 'state', owned: { by: S.units, row: S.unitRows * S.width } },
    chosen: { type: 'u8', length: S.units * S.unitRows, role: 'state', owned: { by: S.units, row: S.unitRows } },
    space: { type: 'f32', length: S.n * S.dims, role: 'output', row: S.dims, over: 'scaled' },
    waypoints: { type: 'i32', length: S.capacity, role: 'output' },
    endCells: { type: 'i32', length: S.named, role: 'output' },
  }),

  phases: {
    // Each unit's smallest and largest value of each column over its cells, with their rows (the smaller row of equal
    // values), and its cells.
    bounds: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.unitBounds,
      writes: (S, a, u, P, into) => into.write('unitBounds', u * (4 * S.dims + 1), (u + 1) * (4 * S.dims + 1)),
      run(c, u) {
        const { dims } = c.S;
        const { ms, unitBounds } = c.v;
        const at = u * (4 * dims + 1);
        for (let l = 0; l < dims; l++) {
          unitBounds[at + l] = Infinity;
          unitBounds[at + dims + l] = -Infinity;
          unitBounds[at + 2 * dims + l] = -1;
          unitBounds[at + 3 * dims + l] = -1;
        }
        let cells = 0;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          if (!isCell(ms, i, dims)) continue;
          cells++;
          for (let l = 0, from = i * dims; l < dims; l++, from++) {
            const value = ms[from];
            if (value < unitBounds[at + l]) {
              unitBounds[at + l] = value;
              unitBounds[at + 2 * dims + l] = i;
            }
            if (value > unitBounds[at + dims + l]) {
              unitBounds[at + dims + l] = value;
              unitBounds[at + 3 * dims + l] = i;
            }
          }
        }
        unitBounds[at + 4 * dims] = cells;
      },
    },

    // Each column's smallest value and range over the units, and its boundary cells (the smaller row of equal values,
    // the units folded in order; none, −1, of a column of one value). Answers the cells, the columns that vary and how
    // many distinct cells the boundary cells are.
    scaling: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.lower + b.span + b.boundary,
      writes: (S, a, u, P, into) => {
        into.write('lower', 0, S.dims);
        into.write('span', 0, S.dims);
        into.write('boundary', 0, 2 * S.dims);
      },
      partial: 3,
      run(c) {
        const { dims, units } = c.S;
        const { unitBounds, lower, span, boundary } = c.v;
        let cells = 0;
        let varying = 0;
        for (let l = 0; l < dims; l++) {
          let least = Infinity;
          let most = -Infinity;
          let smallest = -1;
          let largest = -1;
          for (let u = 0; u < units; u++) {
            const at = u * (4 * dims + 1);
            if (unitBounds[at + l] < least) {
              least = unitBounds[at + l];
              smallest = unitBounds[at + 2 * dims + l];
            }
            if (unitBounds[at + dims + l] > most) {
              most = unitBounds[at + dims + l];
              largest = unitBounds[at + 3 * dims + l];
            }
          }
          lower[l] = least;
          // The exact difference of two float32 values.
          span[l] = most - least;
          const varies = span[l] > 0;
          if (varies) varying++;
          boundary[2 * l] = varies ? smallest : -1;
          boundary[2 * l + 1] = varies ? largest : -1;
        }
        for (let u = 0; u < units; u++) cells += unitBounds[u * (4 * dims + 1) + 4 * dims];
        let distinct = 0;
        for (let b = 0; b < 2 * dims; b++) {
          if (boundary[b] < 0) continue;
          let seen = false;
          for (let before = 0; before < b && !seen; before++) seen = boundary[before] === boundary[b];
          if (!seen) distinct++;
        }
        c.part[0] = cells;
        c.part[1] = varying;
        c.part[2] = distinct;
      },
    },

    // The space.
    scale: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.scaled,
      writes: (S, a, u, P, into) => into.write('scaled', unitFirst(u) * S.dims, unitEnd(S, u) * S.dims),
      run(c, u) {
        const { dims } = c.S;
        const { ms, scaled, lower, span } = c.v;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          const at = i * dims;
          if (!isCell(ms, i, dims)) {
            for (let l = 0; l < dims; l++) scaled[at + l] = NaN;
            continue;
          }
          for (let l = 0; l < dims; l++) scaled[at + l] = Math.fround(span[l] > 0 ? (ms[at + l] - lower[l]) / span[l] : 0);
        }
      },
    },

    // The start, a[0] 1 where the root is the start: else the boundary cell nearest the root (the smaller row of equal
    // distances). Answers it.
    start: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      run(c, u, a) {
        const { n, dims } = c.S;
        const { scaled, early, boundary } = c.v;
        const root = early[0];
        if (!(Number.isSafeInteger(root) && root >= 0 && root < n)) refuse('waypoints-root-outside', `the root is cell ${root}, and the space holds ${formatCountOf(n, 'cell')}.`);
        if (!isCell(scaled, root, dims)) refuse('waypoints-root-unplaced', `the root (cell ${root}) has no coordinates in the space.`);
        let start = root;
        if (a[0] === 0) {
          let nearest = Infinity;
          for (let b = 0; b < 2 * dims; b++) {
            const cell = boundary[b];
            if (cell < 0) continue;
            let sum = 0;
            for (let l = 0; l < dims; l++) {
              const step = scaled[cell * dims + l] - scaled[root * dims + l];
              sum += step * step;
            }
            if (sum < nearest || (sum === nearest && cell < start)) {
              nearest = sum;
              start = cell;
            }
          }
        }
        c.part[0] = start;
      },
    },

    // The first cell of each of the columns from a[0] on, up to `COLUMNS_A_CALL` of them: row a[k + 1], or the first
    // cell after it (past the last row, from the first); −1 of a column that does not vary over the cells, which
    // samples none.
    first: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: COLUMNS_A_CALL,
      run(c, u, a) {
        const { n, dims } = c.S;
        for (let k = 0; k + 1 < a.length; k++) {
          let row = -1;
          if (c.v.span[a[0] + k] > 0) {
            row = a[k + 1];
            while (!isCell(c.v.scaled, row, dims)) row = row + 1 === n ? 0 : row + 1;
          }
          c.part[k] = row;
        }
      },
    },

    // The rounds a[0] up to a[1] of the a[2] each column makes, along every column the call names: from a[3] on, each
    // column and the cell its round a[0] chooses. Answers each column's farthest cell after the last of them, its least
    // distance and its row, the smaller row of equal distances: what the next round chooses. Over several units a call
    // makes one round (a unit knows its own rows' farthest alone).
    pick: {
      units: S => S.units,
      owns: ['least', 'chosen'],
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        into.write('least', u * S.unitRows * S.width, (u + 1) * S.unitRows * S.width);
        into.write('chosen', u * S.unitRows, (u + 1) * S.unitRows);
      },
      partial: 2 * COLUMNS_A_CALL,
      merged: 2 * COLUMNS_A_CALL,
      merge(parts, units, out) {
        const width = 2 * COLUMNS_A_CALL;
        for (let k = 0; k < width; k += 2) {
          out[k] = -Infinity;
          out[k + 1] = -1;
          for (let u = 0; u < units; u++) {
            if (parts[u * width + k] > out[k]) {
              out[k] = parts[u * width + k];
              out[k + 1] = parts[u * width + k + 1];
            }
          }
        }
      },
      run(c, u, a) {
        const first = unitFirst(u);
        const end = unitEnd(c.S, u);
        for (let at = 0, k = 3; k < a.length; k += 2, at++) {
          let cell = a[k + 1];
          for (let round = a[0]; round < a[1]; round++) {
            pickRound(c, a[k], at, cell, round === 0, round === a[2] - 1, first, end);
            cell = c.part[2 * at + 1];
          }
        }
      },
    },

    // Each named category's cell (module overview): the first boundary cell of the category, the columns in order and
    // each column's largest before its smallest; −1 where none is. Answers the categories with none.
    terminals: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.endCells,
      writes: (S, a, u, P, into) => into.write('endCells', 0, S.named),
      partial: 1,
      run(c) {
        const { dims, named } = c.S;
        const { terminal, boundary, endCells } = c.v;
        let none = 0;
        for (let j = 0; j < named; j++) {
          let cell = -1;
          for (let b = 0; b < 2 * dims && cell < 0; b++) {
            // b = 2l + 0 is column l's largest cell, 2l + 1 its smallest: `boundary` holds the smallest first.
            const end = boundary[b ^ 1];
            if (end >= 0 && terminal[end] === j) cell = end;
          }
          endCells[j] = cell;
          if (cell < 0) none++;
        }
        c.part[0] = none;
      },
    },

    // The waypoints: the start (a[0]), then every sampled and boundary cell but it, ascending, on the first worker,
    // which the plan gathered them on. Answers how many.
    list: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      partial: 1,
      run(c, u, a) {
        const { chosen, waypoints } = c.v;
        const start = a[0];
        waypoints[0] = start;
        let count = 1;
        for (let i = 0; i < c.S.n; i++) {
          if (chosen[i] === 1 && i !== start) waypoints[count++] = i;
        }
        c.part[0] = count;
      },
    },
  },

  *plan(S, params) {
    const { dims, n } = S;
    if (n === 0) return { summary: { cells: 0, placed: 0, waypoints: 0, start: -1, boundaries: 0, columns: 0, noEndCell: 0 }, lengths: { waypoints: 0 } };
    yield ['bounds'];
    // A call's answer is the plan's until its next call: what is kept of it is read now.
    const [placed, columns, boundaries] = yield ['scaling'];
    if (placed === 0) refuse('waypoints-no-placed-cell', `no cell of the ${formatCountOf(n, 'cell')} has coordinates in the space.`);
    const rounds = columns === 0 ? 0 : waypointsAColumn(params.waypoints, columns);
    yield ['scale'];
    const noEndCell = S.named > 0 ? (yield ['terminals'])[0] : 0;
    const start = (yield ['start', params.useEarlyCellAsStart ? 1 : 0])[0];
    // A call makes every round where one unit holds every row, else one (`pick`).
    const roundsACall = S.units === 1 ? rounds : 1;
    /** The columns a call samples, each with the cell its next round chooses. @type {number[]} */
    const sampled = [];
    const drawn = [];
    for (let from = 0; from < dims; from += S.width) {
      drawn.length = 0;
      for (let l = from; l < Math.min(dims, from + S.width); l++) drawn.push(below(draw(key3(params.seed, l, 0), 0), n));
      const firsts = yield ['first', from, ...drawn];
      sampled.length = 0;
      for (let k = 0; k < drawn.length; k++) if (firsts[k] >= 0) sampled.push(from + k, firsts[k]);
      if (sampled.length === 0) continue;
      for (let round = 0; round < rounds; round += roundsACall) {
        const farthest = yield ['pick', round, round + roundsACall, rounds, ...sampled];
        for (let k = 0; k < sampled.length; k += 2) sampled[k + 1] = farthest[k + 1];
      }
    }
    yield ['gather', 'chosen'];
    const listed = (yield ['list', start])[0];
    return {
      summary: { cells: n, placed, waypoints: listed, start, boundaries, columns, noEndCell },
      lengths: { waypoints: listed },
    };
  },

  // In values read: the bounds and the scaling one a value of the space, their folds one a unit's column with the
  // boundary cells compared pairwise, each named category's look at each boundary cell, each column's round of sampling
  // one a cell, the start's distances, a column's first cell, the list one a cell. Over several units the sampling is a
  // call a round of the columns a call takes: which columns vary the data decide, and the fewer do the more rounds each
  // makes, so the calls stated are the most (`atMost`, one column's); handed a run's summary (`done`), those it made.
  work: (S, params, done) => {
    // A run of no cell calls nothing.
    const once = S.n === 0 ? 0 : 1;
    const batches = Math.ceil(S.dims / S.width);
    let calls = S.units === 1 ? batches : S.roundsMost;
    let rounds = S.roundsMost;
    if (done !== undefined) {
      const each = done.columns === 0 ? 0 : waypointsAColumn(params.waypoints, done.columns);
      rounds = each * done.columns;
      if (S.units > 1) calls = Math.min(batches, done.columns) * each;
    }
    return [
      { phase: 'bounds', count: S.n * S.dims, calls: once },
      { phase: 'scaling', count: S.units * S.dims + 4 * S.dims * S.dims, calls: once },
      { phase: 'scale', count: S.n * S.dims, calls: once },
      { phase: 'terminals', count: 2 * S.dims * S.named, calls: S.named > 0 ? once : 0 },
      { phase: 'start', count: 2 * S.dims * S.dims, calls: once },
      { phase: 'first', count: S.dims, calls: once * batches },
      { phase: 'pick', count: rounds * S.n, calls: once * calls, ...(done === undefined && S.units > 1 ? { atMost: true } : {}) },
      { phase: 'list', count: S.n, calls: once },
      { exchange: 'gather', buffer: 'chosen', count: once },
    ];
  },


  // One worker's nanoseconds for one count of each phase's work, as one of a gang of the pool, for a price before this
  // machine has run the program: what 120,000 cells of 8 columns measured through the page's pool; `scaling` and
  // `terminals` a one-unit call's cost of the same measurement spread over their counts; the pick's, one look at a cell
  // along a column, what a sample of 3,696 cells measured on either transport (developer doc 40, the trajectory's
  // numerics). The first run's own rates take their place.
  rates: {
    shared: { bounds: 3.5, scaling: 715, scale: 7, terminals: 1550, start: 1610, first: 84900, pick: 2.8, list: 5 },
    handed: { bounds: 6.2, scaling: 943, scale: 6.7, terminals: 1240, start: 2110, first: 337000, pick: 3.4, list: 10.2 },
  },

  examples: [
    {
      name: 'a space of five columns over several units, rows with no coordinates, a column of one value',
      params: { dims: 5, waypoints: 60, seed: 3, useEarlyCellAsStart: false, named: 0 },
      inputs: rng => exampleSpace(rng, { n: 9000, dims: 5, empty: [0, 4096, 8999], flat: 4, root: 17 }),
    },
    {
      name: 'three terminal categories named: one at a column\'s largest cell past a float32 tie the scaled space makes, one only at a smallest, one at no end',
      params: { dims: 3, waypoints: 30, seed: 5, useEarlyCellAsStart: false, named: 3 },
      inputs: rng => exampleNamed(rng, 2000),
    },
    {
      name: 'evenly spaced values on a line: the ends, then halves',
      params: { dims: 1, waypoints: 9, seed: 0, useEarlyCellAsStart: true, named: 0 },
      inputs: () => ({ ms: Float32Array.from({ length: 257 }, (_, i) => i / 256), early: Int32Array.of(100), terminal: new Int32Array(0) }),
    },
    {
      name: 'duplicated cells and more waypoints than cells',
      params: { dims: 2, waypoints: 40, seed: 11, useEarlyCellAsStart: false, named: 0 },
      inputs: rng => {
        const ms = new Float32Array(24 * 2);
        for (let i = 0; i < 24; i++) {
          ms[2 * i] = Math.fround((i % 6) / 5);
          ms[2 * i + 1] = Math.fround(rng.below(3) / 2);
        }
        return { ms, early: Int32Array.of(5), terminal: new Int32Array(0) };
      },
    },
    {
      name: 'one cell',
      params: { dims: 3, waypoints: 1200, seed: 1, useEarlyCellAsStart: false, named: 0 },
      inputs: () => ({ ms: Float32Array.of(0.5, -1, 2), early: Int32Array.of(0), terminal: new Int32Array(0) }),
    },
  ],
});

/**
 * The Chebyshev polynomial `T_degree(x)`, `degree` 1 or more, by its
 * recurrence: on [−1, 1] a curve between −1 and 1 with `degree` zeros, from
 * `+ − ×` alone, so an example built on it is the same bits in every engine.
 *
 * @param {number} degree
 * @param {number} x
 */
function chebyshev(degree, x) {
  let before = 1;
  let at = x;
  for (let d = 1; d < degree; d++) {
    const next = 2 * x * at - before;
    before = at;
    at = next;
  }
  return at;
}

/**
 * An example's space: `n` cells along a curve with noise, `dims` columns
 * (column `l` the Chebyshev polynomial of degree `l + 2` over the cells,
 * scaled so that with its noise it stays within [−0.95, 1)), the rows
 * `empty` NaN, column `flat` one value (unless −1), the root given.
 *
 * @param {{unit: () => number}} rng
 * @param {{n: number, dims: number, empty?: number[], flat?: number, root: number}} of
 */
function exampleSpace(rng, { n, dims, empty = [], flat = -1, root }) {
  const ms = new Float32Array(n * dims);
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1);
    for (let l = 0; l < dims; l++) ms[i * dims + l] = l === flat ? 0.25 : Math.fround(0.95 * chebyshev(l + 2, 2 * t - 1) + 0.05 * rng.unit());
  }
  for (const row of empty) ms.fill(NaN, row * dims, (row + 1) * dims);
  return { ms, early: Int32Array.of(root), terminal: new Int32Array(0) };
}

/**
 * An example's space with three terminal categories named: `n` cells along
 * a curve (`exampleSpace`, the root its first). Column 0's largest value is
 * 1 at row `n − 3`, one float32 step below it is row `n − 4`, and its
 * smallest is −8 at row 5, so the scaled space holds the two largest as one
 * value and only the unscaled values tell them apart. Category 0 is row
 * `n − 4` and column 1's largest cell (its cell); category 1 is every
 * seventh cell and column 2's smallest (its cell, at a smallest only);
 * category 2 two cells at no end (none).
 *
 * @param {{unit: () => number}} rng
 * @param {number} n
 */
function exampleNamed(rng, n) {
  const dims = 3;
  const { ms } = exampleSpace(rng, { n, dims, root: 0 });
  ms[(n - 3) * dims] = 1;
  ms[(n - 4) * dims] = Math.fround(1 - 2 ** -24);
  ms[5 * dims] = -8;
  const end = (l, sign) => {
    let best = 0;
    for (let i = 1; i < n; i++) if (sign * ms[i * dims + l] > sign * ms[best * dims + l]) best = i;
    return best;
  };
  const terminal = Int32Array.from({ length: n }, (_, i) => (i % 7 === 3 ? 1 : -1));
  terminal[n - 3] = -1;
  terminal[n - 4] = 0;
  terminal[end(1, 1)] = 0;
  terminal[end(2, -1)] = 1;
  terminal[n / 10] = 2;
  terminal[n / 10 + 1] = 2;
  return { ms, early: Int32Array.of(0), terminal };
}
