/**
 * @fileoverview Where a walk on a graph ends: from every cell, the chance
 * that it arrives in each of several sets of cells before any other
 * (absorption probabilities of a Markov chain; CellRank's
 * `compute_fate_probabilities`).
 *
 * The walk leaves a cell along its row of `K` (a weight an edge, each over
 * the row's sum) and stays where it arrives in an end. With the chance 1 on
 * an end's own cells and 0 on the others', those of the rest solve
 * `x = K·x`: a system a set, `WIDTH` sets at once, by BiCGSTAB (van der
 * Vorst 1992).
 *
 * **Parts the walk seldom leaves.** A walk that stays among the same
 * hundreds of thousands of cells for thousands of steps is settled inside
 * long before the level it settles at is, and steps from cell to cell move
 * that level hardly at all. So each step also moves the level of every
 * **lump** (places next to each other in the walked order): what is left of
 * the equations, summed over each lump, solves the walk between the lumps
 * (`coarse`, inverted once), and that is added to every cell of a lump
 * (an additive two-level preconditioner). Without it a million cells take
 * four times the steps.
 *
 * **What is held to.** A set is done once what its answer leaves of its own
 * equations is at most `least` of what it began with, taken anew from the
 * answer and never from the recurrence: where the recurrence said so too
 * early, or broke down, the solve starts again from the answer. It ends when
 * every set is done, after `most` steps, or when starting again wins nothing,
 * and says the largest residual left. The vectors are float64: in float32
 * the walk of a million cells never settles.
 *
 * **Cells that reach no end** (a part of the graph that holds none, a cell
 * of no edge) are found first, along the edges, and are in no system: their
 * row is NaN.
 *
 * Inputs: the walk in the walked order (`rowStart`, `column`, `weight`),
 * `perm` (the cell at each place) and `endCells` (i32, `room` a set: its
 * cells at scope rows, −1 past them). Params: `ends` (how many sets),
 * `least`, `most`. Output: `fates` (f32, `ends` a cell at scope rows).
 * Summary: `rounds` (of the search for the cells that reach an end),
 * `steps`, `starts` (how many times the solves started), `residual` (the
 * largest left, a share of its beginning), `unreached` (the cells of no
 * end).
 *
 * Every number is a sum in the order of a row's edges, or over the rows of
 * a unit folded in unit order: the same bits on any gang.
 *
 * @module numerics/programs/absorption
 */

import { formatCountOf } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';
import { AGAIN, defineProgram } from '../program.js';
import { exampleGraph } from './graph-input.js';

/** The sets solved at once: each walk of the graph serves them all, and its loops name each. Past the last set, systems of zeros. */
const WIDTH = 4;

/** Rows of a unit: a cut of the data, of whole lumps. */
const ROWS_A_UNIT = 2 ** 12;

/**
 * Places of a lump, doubled until there are at most `LUMPS_MOST`, whose walk is inverted in the time of a few steps, and
 * until that walk, a value for every two lumps, holds at most `LUMPS_A_CELL` values a cell: past that a step would spend
 * its time between the lumps, and fewer cells would take longer than more.
 */
const LUMP_LEAST = 2 ** 4;
const LUMPS_MOST = 2 ** 9;
const LUMPS_A_CELL = 2;

/** A lump that leaves for others or an end with less than this, all its cells' chances together, is moved with no other: a rounding error would say where to. */
const LEAVES_LEAST = 1e-9;

/** Lumps eliminated before a stop is noticed. */
const LUMPS_A_STEP = 16;

/** How many times starting again may leave more than half of the least left before the solve says so. */
const STALLS = 3;

/** What is left of a set's equations, a share of its beginning, that is a recurrence broken down. */
const GROWN = 1e8;

/** The most times a solve starts: each start after the first halves the least left, until `least`, or is a stall. */
const startsMost = least => 1 + Math.ceil(Math.log2(1 / least)) + STALLS;

/** The rounds most searches take, the steps of most solves, and their starts: what a price allows for beside the most. */
const ROUNDS_EXPECTED = 6;
const STEPS_EXPECTED = 200;
const STARTS_EXPECTED = 2;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'absorption': ${words}`);
}

const rowFirst = (S, u) => Math.min(S.n, u * S.rows);
const lumpFirst = (S, u) => Math.min(S.lumps, u * S.lumpsAUnit);

/** The rows a unit is about: what it reads of the walk. */
const rowsOf = (S, u) => [rowFirst(S, u), rowFirst(S, u + 1)];

/** How many values of a vector unit `u`'s rows have. */
const valuesOf = (S, u) => (rowFirst(S, u + 1) - rowFirst(S, u)) * WIDTH;

/** Where unit `u`'s values of the owned vector `name` begin. */
const ownAt = (c, name, u) => u * c.S.rows * WIDTH - c.from[name];

/** What a phase writes for unit `u`: its values of an owned vector, of the vector by place, its lumps' sums. */
const writeOwned = (S, u, into, name) => into.write(name, u * S.rows * WIDTH, (u + 1) * S.rows * WIDTH);
const writeShown = (S, u, into) => into.write('shown', rowFirst(S, u) * WIDTH, rowFirst(S, u + 1) * WIDTH);
const writeSums = (S, u, into) => into.write('sums', lumpFirst(S, u) * WIDTH, lumpFirst(S, u + 1) * WIDTH);

/**
 * `shown − K·shown` of unit `u`'s places into `into` (its owned part, from
 * `start`), a value a set; 0 at an end's cell and at one that reaches none.
 */
function lessWalked({ S, v, from }, u, into, start) {
  const { rowStart, column, weight, end, reaches, shown } = v;
  const columnFrom = from.column;
  const weightFrom = from.weight;
  const last = rowFirst(S, u + 1);
  for (let p = rowFirst(S, u), at = start; p < last; p++, at += WIDTH) {
    let x0 = 0;
    let x1 = 0;
    let x2 = 0;
    let x3 = 0;
    if (end[p] < 0 && reaches[p] === 1) {
      let sum = 0;
      for (let e = rowStart[p], stop = rowStart[p + 1]; e < stop; e++) {
        const other = column[e - columnFrom] * WIDTH;
        const w = weight[e - weightFrom];
        sum += w;
        x0 += w * shown[other];
        x1 += w * shown[other + 1];
        x2 += w * shown[other + 2];
        x3 += w * shown[other + 3];
      }
      const own = p * WIDTH;
      x0 = shown[own] - x0 / sum;
      x1 = shown[own + 1] - x1 / sum;
      x2 = shown[own + 2] - x2 / sum;
      x3 = shown[own + 3] - x3 / sum;
    }
    into[at] = x0;
    into[at + 1] = x1;
    into[at + 2] = x2;
    into[at + 3] = x3;
  }
}

/** The products of two of unit `u`'s owned vectors, a set, into the unit's numbers from `into` on. */
function addProducts(c, u, one, oneAt, other, otherAt, into) {
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  for (let i = 0, last = valuesOf(c.S, u); i < last; i += WIDTH) {
    s0 += one[oneAt + i] * other[otherAt + i];
    s1 += one[oneAt + i + 1] * other[otherAt + i + 1];
    s2 += one[oneAt + i + 2] * other[otherAt + i + 2];
    s3 += one[oneAt + i + 3] * other[otherAt + i + 3];
  }
  c.part[into] = s0;
  c.part[into + 1] = s1;
  c.part[into + 2] = s2;
  c.part[into + 3] = s3;
}

/** Unit `u`'s answer a[set] further along what is shown, and its rest less as much of the product of that. */
function takeStep(c, u, a, product, productAt) {
  const { shown, answer, rest } = c.v;
  const at = ownAt(c, 'answer', u);
  const restAt = ownAt(c, 'rest', u);
  const from = rowFirst(c.S, u) * WIDTH;
  const a0 = a[0];
  const a1 = a[1];
  const a2 = a[2];
  const a3 = a[3];
  for (let i = 0, last = valuesOf(c.S, u); i < last; i += WIDTH) {
    answer[at + i] += a0 * shown[from + i];
    answer[at + i + 1] += a1 * shown[from + i + 1];
    answer[at + i + 2] += a2 * shown[from + i + 2];
    answer[at + i + 3] += a3 * shown[from + i + 3];
    rest[restAt + i] -= a0 * product[productAt + i];
    rest[restAt + i + 1] -= a1 * product[productAt + i + 1];
    rest[restAt + i + 2] -= a2 * product[productAt + i + 2];
    rest[restAt + i + 3] -= a3 * product[productAt + i + 3];
  }
}

/** Each of unit `u`'s lumps' sum of an owned vector, a set. */
function addLumps(c, u, vector, start) {
  const { sums } = c.v;
  const stop = start + valuesOf(c.S, u);
  const first = lumpFirst(c.S, u);
  for (let l = first; l < lumpFirst(c.S, u + 1); l++) {
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let s3 = 0;
    for (let i = start + (l - first) * c.S.lump * WIDTH, last = Math.min(stop, i + c.S.lump * WIDTH); i < last; i += WIDTH) {
      s0 += vector[i];
      s1 += vector[i + 1];
      s2 += vector[i + 2];
      s3 += vector[i + 3];
    }
    const at = l * WIDTH;
    sums[at] = s0;
    sums[at + 1] = s1;
    sums[at + 2] = s2;
    sums[at + 3] = s3;
  }
}

/** The numbers of a call's answer from `from` on, one a set solved. */
const setsOf = (answer, from = 0) => SETS.map(k => answer[from + k]);
const SETS = Object.freeze(Array.from({ length: WIDTH }, (_, k) => k));
const NONE = Object.freeze(SETS.map(() => 0));

/** `above / below`, or 0 where that is no number: a recurrence broken down, which the plan then ends. */
const shareOf = (above, below) => (Number.isFinite(above / below) ? above / below : 0);

/**
 * The calls that solve the sets begun: rounds of BiCGSTAB from the answer's
 * own residual, until every set is held to it. Answers the steps, how many
 * times it started and the largest residual left, a share of its beginning.
 */
function* solve(least, most) {
  /** @type {number[]|null} */
  let began = null;
  let lowest = Infinity;
  let stalls = 0;
  let steps = 0;
  let starts = 0;
  for (;;) {
    yield ['show'];
    const squares = setsOf(yield ['residual']);
    const start = began ?? squares.map(Math.sqrt);
    began = start;
    const isOpen = SETS.map(k => Math.sqrt(squares[k]) > least * start[k]);
    const left = Math.max(...SETS.map(k => (start[k] > 0 ? Math.sqrt(squares[k]) / start[k] : 0)));
    starts++;
    if (left > lowest / 2) stalls++;
    lowest = Math.min(lowest, left);
    if (!isOpen.includes(true) || steps >= most || stalls === STALLS) return { steps, starts, left };
    let rho = squares;
    let beta = NONE;
    let omega = NONE;
    while (steps < most && isOpen.includes(true)) {
      steps++;
      yield ['turn', ...beta, ...omega];
      yield ['lift', 0];
      const along = setsOf(yield ['along']);
      const alpha = SETS.map(k => (isOpen[k] ? shareOf(rho[k], along[k]) : 0));
      yield ['halve', ...alpha];
      yield ['lift', 1];
      const across = Array.from(yield ['across']);
      omega = SETS.map(k => (isOpen[k] ? shareOf(across[k], across[WIDTH + k]) : 0));
      const next = Array.from(yield ['advance', ...omega]);
      beta = SETS.map(k => {
        const share = Math.sqrt(next[WIDTH + k]) / start[k];
        const onward = shareOf(next[k] * alpha[k], rho[k] * omega[k]);
        // Done, as the recurrence has it, or broken down: what the answer leaves says which.
        if (isOpen[k] && share > least && share < GROWN && onward !== 0) return onward;
        isOpen[k] = false;
        return 0;
      });
      rho = setsOf(next);
    }
  }
}

export const ABSORPTION = defineProgram({
  id: 'absorption',
  wasm: false,

  shape({ ends, least, most }, lengths) {
    if (!Number.isSafeInteger(ends) || ends < 1) refuse('absorption-ends', `ends is how many sets of cells the walk may end in, 1 or more, not ${String(ends)}.`);
    if (!(least > 0 && least < 1)) refuse('absorption-least', `least is the share of its beginning a residual may be left at, between 0 and 1, not ${String(least)}.`);
    if (!Number.isSafeInteger(most) || most < 1) refuse('absorption-most', `most is the steps taken at most, 1 or more, not ${String(most)}.`);
    if (!(lengths.rowStart >= 1)) refuse('absorption-graph', `the walk in its order has ${formatCountOf(lengths.rowStart ?? 0, 'row start')}; a walk on n cells has n + 1.`);
    const n = lengths.rowStart - 1;
    if (lengths.weight !== lengths.column) refuse('absorption-weights', `the walk has a weight an edge, not ${lengths.weight} for ${lengths.column}.`);
    if (lengths.perm !== n) refuse('absorption-cells', `perm holds one a cell (${n}), not ${lengths.perm}.`);
    if (!(lengths.endCells >= ends) || lengths.endCells % ends !== 0) refuse('absorption-end-cells', `endCells holds as many places a set, at least one, not ${String(lengths.endCells)} for ${formatCountOf(ends, 'set')}.`);
    let lump = LUMP_LEAST;
    while (n > lump * LUMPS_MOST || Math.ceil(n / lump) ** 2 > LUMPS_A_CELL * n) lump *= 2;
    const rows = Math.max(ROWS_A_UNIT, lump);
    const units = Math.ceil(n / rows);
    return { n, ends, solves: Math.ceil(ends / WIDTH), edges: lengths.column, placed: lengths.endCells, room: lengths.endCells / ends, lump, rows, units, lumpsAUnit: rows / lump, lumps: Math.ceil(n / lump) };
  },

  buffers: S => {
    const owned = { type: 'f64', length: S.units * S.rows * WIDTH, role: 'state', owned: { by: S.units, row: S.rows * WIDTH } };
    return {
      rowStart: { type: 'i32', length: S.n + 1, role: 'input' },
      column: { type: 'i32', length: S.edges, role: 'input', held: { entries: 'rowStart' } },
      weight: { type: 'f32', length: S.edges, role: 'input', held: { entries: 'rowStart' } },
      perm: { type: 'i32', length: S.n, role: 'input' },
      endCells: { type: 'i32', length: S.placed, role: 'input' },
      setOf: { type: 'i32', length: S.n, role: 'scratch' },
      // By place: the set each cell is of, whether it reaches one (and by unit, as a round finds it), and the vector the walk
      // is taken of.
      end: { type: 'i32', length: S.n, role: 'state' },
      reaches: { type: 'u8', length: S.n, role: 'state' },
      found: { type: 'u8', length: S.units * S.rows, role: 'state', owned: { by: S.units, row: S.rows } },
      shown: { type: 'f64', length: S.n * WIDTH, role: 'state' },
      // The walk between the lumps, then its inverse; and each lump's sum of a vector.
      coarse: { type: 'f64', length: S.lumps * S.lumps, role: 'state' },
      sums: { type: 'f64', length: S.lumps * WIDTH, role: 'state' },
      // By unit: the answer, what it leaves of the equations, what that was when the solve started, the way a step goes,
      // and both products.
      answer: owned,
      rest: owned,
      shadow: owned,
      way: owned,
      along: owned,
      across: owned,
      fates: { type: 'f32', length: S.n * S.ends, role: 'output', row: S.ends },
    };
  },

  phases: {
    // Each place's set; how many are of one.
    place: {
      units: () => 1,
      scratch: ['setOf'],
      sends: (S, b) => b.end + b.reaches,
      partial: 1,
      writes(S, a, u, P, into) {
        into.write('end', 0, S.n);
        into.write('reaches', 0, S.n);
      },
      run(c) {
        const { perm, endCells, setOf, end, reaches } = c.v;
        setOf.fill(-1);
        for (let at = 0; at < c.S.placed; at++) if (endCells[at] >= 0) setOf[endCells[at]] = Math.floor(at / c.S.room);
        for (let p = 0; p < c.S.n; p++) {
          end[p] = setOf[perm[p]];
          reaches[p] = end[p] >= 0 ? 1 : 0;
          c.part[0] += reaches[p];
        }
      },
    },
    // A round of the search for the cells that reach an end: those of the unit from which an edge of some weight leads to one
    // that does, and so on inside the unit; how many are new.
    spread: {
      units: S => S.units,
      rows: rowsOf,
      owns: ['found'],
      scratch: [],
      sends: () => 0,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('found', u * S.rows, (u + 1) * S.rows),
      run(c, u) {
        const { rowStart, column, weight, reaches, found } = c.v;
        const low = rowFirst(c.S, u);
        const high = rowFirst(c.S, u + 1);
        const at = u * c.S.rows - c.from.found - low;
        for (let p = low; p < high; p++) found[at + p] = reaches[p];
        const leads = p => {
          for (let e = rowStart[p]; e < rowStart[p + 1]; e++) {
            const other = column[e - c.from.column];
            if ((other >= low && other < high ? found[at + other] : reaches[other]) === 1 && weight[e - c.from.weight] > 0) return true;
          }
          return false;
        };
        for (let before = -1; before < c.part[0];) {
          before = c.part[0];
          for (let p = low; p < high; p++) {
            if (found[at + p] === 1 || !leads(p)) continue;
            found[at + p] = 1;
            c.part[0]++;
          }
        }
      },
    },
    // What a round found, where every unit reads it.
    tell: {
      units: S => S.units,
      owns: ['found'],
      scratch: [],
      sends: (S, b) => b.reaches,
      writes: (S, a, u, P, into) => into.write('reaches', rowFirst(S, u), rowFirst(S, u + 1)),
      run(c, u) {
        const low = rowFirst(c.S, u);
        const at = u * c.S.rows - c.from.found - low;
        for (let p = low; p < rowFirst(c.S, u + 1); p++) c.v.reaches[p] = c.v.found[at + p];
      },
    },
    // The walk between the lumps, less where it stays: a row a lump, summed over its cells that the systems hold.
    couple: {
      units: S => S.units,
      rows: rowsOf,
      scratch: [],
      sends: (S, b) => b.coarse,
      writes: (S, a, u, P, into) => into.write('coarse', lumpFirst(S, u) * S.lumps, lumpFirst(S, u + 1) * S.lumps),
      run(c, u) {
        const { lump, lumps } = c.S;
        const { rowStart, column, weight, end, reaches, coarse } = c.v;
        coarse.fill(0, lumpFirst(c.S, u) * lumps, lumpFirst(c.S, u + 1) * lumps);
        for (let p = rowFirst(c.S, u); p < rowFirst(c.S, u + 1); p++) {
          if (end[p] >= 0 || reaches[p] === 0) continue;
          const own = Math.floor(p / lump);
          const row = own * lumps;
          let sum = 0;
          for (let e = rowStart[p]; e < rowStart[p + 1]; e++) sum += weight[e - c.from.weight];
          coarse[row + own] += 1;
          for (let e = rowStart[p]; e < rowStart[p + 1]; e++) {
            const other = column[e - c.from.column];
            if (end[other] < 0 && reaches[other] === 1) coarse[row + Math.floor(other / lump)] -= weight[e - c.from.weight] / sum;
          }
        }
      },
    },
    // Its inverse in its place, a lump eliminated at a time (Gauss–Jordan; of such a matrix no row need be exchanged). A
    // lump that holds none of the systems' cells, or that nothing leaves, is left out: zeros.
    invert: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.coarse,
      writes: (S, a, u, P, into) => into.write('coarse', 0, S.lumps * S.lumps),
      run(c) {
        const { lumps } = c.S;
        const { coarse } = c.v;
        const last = Math.min(lumps, (c.step + 1) * LUMPS_A_STEP);
        for (let j = c.step * LUMPS_A_STEP; j < last; j++) {
          const row = j * lumps;
          const pivot = coarse[row + j];
          if (!(pivot > LEAVES_LEAST)) {
            for (let k = 0; k < lumps; k++) {
              coarse[row + k] = 0;
              coarse[k * lumps + j] = 0;
            }
            continue;
          }
          for (let k = 0; k < lumps; k++) coarse[row + k] /= pivot;
          coarse[row + j] = 1 / pivot;
          for (let i = 0; i < lumps; i++) {
            const at = i * lumps;
            const share = coarse[at + j];
            if (i === j || share === 0) continue;
            coarse[at + j] = 0;
            for (let k = 0; k < lumps; k++) coarse[at + k] -= share * coarse[row + k];
          }
        }
        return last < lumps ? AGAIN : undefined;
      },
    },
    // The answer begins as the own cells of the sets from a[0] on.
    begin: {
      units: S => S.units,
      owns: ['answer', 'way', 'along'],
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => ['answer', 'way', 'along'].forEach(name => writeOwned(S, u, into, name)),
      run(c, u, a) {
        const { end, answer, way, along } = c.v;
        const values = c.S.rows * WIDTH;
        const start = ownAt(c, 'answer', u);
        answer.fill(0, start, start + values);
        way.fill(0, ownAt(c, 'way', u), ownAt(c, 'way', u) + values);
        along.fill(0, ownAt(c, 'along', u), ownAt(c, 'along', u) + values);
        for (let p = rowFirst(c.S, u), at = start; p < rowFirst(c.S, u + 1); p++, at += WIDTH) {
          const set = end[p] - a[0];
          if (end[p] >= 0 && set >= 0 && set < WIDTH) answer[at + set] = 1;
        }
      },
    },
    // The answer where every unit reads it.
    show: {
      units: S => S.units,
      owns: ['answer'],
      scratch: [],
      sends: (S, b) => b.shown,
      writes: (S, a, u, P, into) => writeShown(S, u, into),
      run(c, u) {
        const { answer, shown } = c.v;
        const low = rowFirst(c.S, u) * WIDTH;
        const from = ownAt(c, 'answer', u) - low;
        for (let i = low, last = rowFirst(c.S, u + 1) * WIDTH; i < last; i++) shown[i] = answer[from + i];
      },
    },
    // What the answer leaves of the equations; its squares a set. The solve starts from it.
    residual: {
      units: S => S.units,
      rows: rowsOf,
      owns: ['rest', 'shadow'],
      scratch: [],
      sends: () => 0,
      partial: WIDTH,
      writes(S, a, u, P, into) {
        writeOwned(S, u, into, 'rest');
        writeOwned(S, u, into, 'shadow');
      },
      run(c, u) {
        const { rest, shadow } = c.v;
        const at = ownAt(c, 'rest', u);
        const kept = ownAt(c, 'shadow', u);
        lessWalked(c, u, rest, at);
        for (let i = 0, last = valuesOf(c.S, u); i < last; i++) {
          rest[at + i] = -rest[at + i];
          shadow[kept + i] = rest[at + i];
        }
        addProducts(c, u, rest, at, rest, at, 0);
      },
    },
    // The way a step goes: the rest, and a[set] of the last way less a[WIDTH + set] of its product; its sum a lump.
    turn: {
      units: S => S.units,
      owns: ['rest', 'along', 'way'],
      scratch: [],
      sends: (S, b) => b.sums,
      writes(S, a, u, P, into) {
        writeOwned(S, u, into, 'way');
        writeSums(S, u, into);
      },
      run(c, u, a) {
        const { rest, along, way } = c.v;
        const from = ownAt(c, 'rest', u);
        const alongAt = ownAt(c, 'along', u);
        const at = ownAt(c, 'way', u);
        const b0 = a[0];
        const b1 = a[1];
        const b2 = a[2];
        const b3 = a[3];
        const w0 = b0 * a[WIDTH];
        const w1 = b1 * a[WIDTH + 1];
        const w2 = b2 * a[WIDTH + 2];
        const w3 = b3 * a[WIDTH + 3];
        for (let i = 0, last = valuesOf(c.S, u); i < last; i += WIDTH) {
          way[at + i] = rest[from + i] + b0 * way[at + i] - w0 * along[alongAt + i];
          way[at + i + 1] = rest[from + i + 1] + b1 * way[at + i + 1] - w1 * along[alongAt + i + 1];
          way[at + i + 2] = rest[from + i + 2] + b2 * way[at + i + 2] - w2 * along[alongAt + i + 2];
          way[at + i + 3] = rest[from + i + 3] + b3 * way[at + i + 3] - w3 * along[alongAt + i + 3];
        }
        addLumps(c, u, way, at);
      },
    },
    // The way (a[0] is 0) or the rest (1) where every unit reads it, each lump moved by what the walk between them says.
    lift: {
      units: S => S.units,
      owns: ['way', 'rest'],
      scratch: [],
      sends: (S, b) => b.shown,
      writes: (S, a, u, P, into) => writeShown(S, u, into),
      run(c, u, a) {
        const { lump, lumps } = c.S;
        const { end, reaches, coarse, sums, shown } = c.v;
        const vector = a[0] === 0 ? c.v.way : c.v.rest;
        const from = ownAt(c, a[0] === 0 ? 'way' : 'rest', u) - u * c.S.rows * WIDTH;
        for (let l = lumpFirst(c.S, u); l < lumpFirst(c.S, u + 1); l++) {
          let y0 = 0;
          let y1 = 0;
          let y2 = 0;
          let y3 = 0;
          for (let j = 0, row = l * lumps; j < lumps; j++) {
            const share = coarse[row + j];
            y0 += share * sums[j * WIDTH];
            y1 += share * sums[j * WIDTH + 1];
            y2 += share * sums[j * WIDTH + 2];
            y3 += share * sums[j * WIDTH + 3];
          }
          for (let p = Math.min(c.S.n, l * lump), last = Math.min(c.S.n, (l + 1) * lump); p < last; p++) {
            const i = p * WIDTH;
            const isHeld = end[p] < 0 && reaches[p] === 1;
            shown[i] = isHeld ? vector[from + i] + y0 : 0;
            shown[i + 1] = isHeld ? vector[from + i + 1] + y1 : 0;
            shown[i + 2] = isHeld ? vector[from + i + 2] + y2 : 0;
            shown[i + 3] = isHeld ? vector[from + i + 3] + y3 : 0;
          }
        }
      },
    },
    // The way as shown less the walk of it; its product with the shadow, a set.
    along: {
      units: S => S.units,
      rows: rowsOf,
      owns: ['shadow', 'along'],
      scratch: [],
      sends: () => 0,
      partial: WIDTH,
      writes: (S, a, u, P, into) => writeOwned(S, u, into, 'along'),
      run(c, u) {
        const { shadow, along } = c.v;
        const at = ownAt(c, 'along', u);
        lessWalked(c, u, along, at);
        addProducts(c, u, shadow, ownAt(c, 'shadow', u), along, at, 0);
      },
    },
    // Half a step taken: a[set] along the way as shown, and the rest less as much of its product; the rest's sum a lump.
    halve: {
      units: S => S.units,
      owns: ['answer', 'rest', 'along'],
      scratch: [],
      sends: (S, b) => b.sums,
      writes(S, a, u, P, into) {
        writeOwned(S, u, into, 'answer');
        writeOwned(S, u, into, 'rest');
        writeSums(S, u, into);
      },
      run(c, u, a) {
        takeStep(c, u, a, c.v.along, ownAt(c, 'along', u));
        addLumps(c, u, c.v.rest, ownAt(c, 'rest', u));
      },
    },
    // The rest as shown less the walk of it; its product with the rest and with itself, a set.
    across: {
      units: S => S.units,
      rows: rowsOf,
      owns: ['rest', 'across'],
      scratch: [],
      sends: () => 0,
      partial: 2 * WIDTH,
      writes: (S, a, u, P, into) => writeOwned(S, u, into, 'across'),
      run(c, u) {
        const { rest, across } = c.v;
        const at = ownAt(c, 'across', u);
        lessWalked(c, u, across, at);
        addProducts(c, u, rest, ownAt(c, 'rest', u), across, at, 0);
        addProducts(c, u, across, at, across, at, WIDTH);
      },
    },
    // The other half: a[set] along the rest as shown; what is left's product with the shadow and with itself.
    advance: {
      units: S => S.units,
      owns: ['answer', 'rest', 'shadow', 'across'],
      scratch: [],
      sends: () => 0,
      partial: 2 * WIDTH,
      writes(S, a, u, P, into) {
        writeOwned(S, u, into, 'answer');
        writeOwned(S, u, into, 'rest');
      },
      run(c, u, a) {
        const { rest, shadow } = c.v;
        const at = ownAt(c, 'rest', u);
        takeStep(c, u, a, c.v.across, ownAt(c, 'across', u));
        addProducts(c, u, shadow, ownAt(c, 'shadow', u), rest, at, 0);
        addProducts(c, u, rest, at, rest, at, WIDTH);
      },
    },
    // The chances of the sets from a[0] on, at each cell's scope row; no number for a cell that reaches no end.
    write: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c, u, a) {
        const { n, ends } = c.S;
        const { perm, reaches, shown, fates } = c.v;
        const first = a[0] | 0;
        const sets = Math.min(WIDTH, ends - first);
        for (let p = 0; p < n; p++) {
          for (let k = 0; k < sets; k++) fates[perm[p] * ends + first + k] = reaches[p] === 1 ? Math.min(1, Math.max(0, shown[p * WIDTH + k])) : NaN;
        }
      },
    },
  },

  *plan(S, { least, most }) {
    let [reached] = yield ['place'];
    let rounds = 0;
    // As many rounds as a solve may take steps: a cell farther from every end than that would not settle either.
    for (let more = 1; more > 0 && rounds < most;) {
      rounds++;
      [more] = yield ['spread'];
      reached += more;
      if (more > 0) yield ['tell'];
    }
    yield ['couple'];
    yield ['invert'];
    let steps = 0;
    let starts = 0;
    let residual = 0;
    for (let first = 0; first < S.ends; first += WIDTH) {
      yield ['begin', first];
      const solved = yield* solve(least, most);
      steps += solved.steps;
      starts += solved.starts;
      residual = Math.max(residual, solved.left);
      yield ['write', first];
    }
    return { summary: { rounds, steps, starts, residual, unreached: S.n - reached } };
  },

  // A step walks the graph's edges twice, a value a set each, goes over every cell's values and takes the lumps' walk
  // twice. How many rounds and steps the data decide, so the work before a run is the most (`atMost`), with what most runs take
  // beside it; handed a run's summary (`done`), that run's.
  work(S, { least, most }, done) {
    const values = S.n * WIDTH;
    const walked = (S.edges + S.n) * WIDTH;
    const counted = (phase, count, actual, mostly, expected) => (done === undefined
      ? { phase, count: mostly * count, calls: mostly, atMost: true, expected: Math.min(mostly, expected) * count }
      : { phase, count: actual * count, calls: actual });
    const round = (phase, count) => counted(phase, count, done?.rounds, most, ROUNDS_EXPECTED);
    const start = (phase, count) => counted(phase, count, done?.starts, S.solves * startsMost(least), S.solves * STARTS_EXPECTED);
    const step = (phase, count, times = 1) => counted(phase, count, times * done?.steps, times * S.solves * most, times * S.solves * STEPS_EXPECTED);
    return [
      { phase: 'place', count: S.n + S.placed, calls: 1 },
      round('spread', S.edges + S.n),
      round('tell', S.n),
      { phase: 'couple', count: S.edges + S.n, calls: 1 },
      { phase: 'invert', count: S.lumps ** 3, calls: 1 },
      { phase: 'begin', count: S.solves * values, calls: S.solves },
      start('show', values),
      start('residual', walked),
      step('turn', values),
      step('lift', values + S.lumps * S.lumps * WIDTH, 2),
      step('along', walked),
      step('halve', values),
      step('across', walked),
      step('advance', values),
      { phase: 'write', count: S.n * S.ends, calls: S.solves },
    ];
  },

  rates: {
    shared: { place: 5, spread: 6, tell: 2, couple: 10, invert: 0.5, begin: 6, show: 2.5, residual: 2, turn: 2.2, lift: 2, along: 1.5, halve: 2.6, across: 1.5, advance: 3.6, write: 8 },
    handed: { place: 5, spread: 6, tell: 2, couple: 10, invert: 0.5, begin: 6, show: 2.5, residual: 2, turn: 2.2, lift: 2, along: 1.5, halve: 2.6, across: 1.5, advance: 3.6, write: 8 },
  },

  examples: [
    { name: 'three ends, a part of the graph that holds none and a cell of no edge', params: { ends: 3, least: 1e-10, most: 500 }, inputs: rng => exampleWalk(rng, { n: 90, ends: 3, apart: 12, alone: 1 }) },
    { name: 'more ends than are solved at once', params: { ends: 10, least: 1e-10, most: 500 }, inputs: rng => exampleWalk(rng, { n: 80, ends: 10 }) },
    { name: 'over more cells than a unit holds', params: { ends: 2, least: 1e-10, most: 500 }, inputs: rng => exampleWalk(rng, { n: 2 * ROWS_A_UNIT + 700, ends: 2, apart: 40 }) },
    { name: 'stopped before it settles', params: { ends: 2, least: 1e-10, most: 2 }, inputs: rng => exampleWalk(rng, { n: 60, ends: 2 }) },
  ],
});

/** An example's walk (each row's weights of sum 1, more along one way than back) and its ends, two cells each and one of the last; `apart` cells are joined among themselves alone. */
function exampleWalk(rng, { n, ends, apart = 0, alone = 0 }) {
  const one = exampleGraph(rng, { n: n - apart, groups: 3, degree: 5, alone });
  const other = exampleGraph(rng, { n: apart, groups: 1, degree: 4 });
  const entries = one.indices.length;
  const rowStart = Int32Array.from([...one.indptr, ...Array.from(other.indptr.subarray(1), at => at + entries)]);
  const column = Int32Array.from([...one.indices, ...Array.from(other.indices, cell => cell + n - apart)]);
  const weight = new Float32Array(column.length);
  for (let p = 0; p < n; p++) {
    let sum = 0;
    for (let e = rowStart[p]; e < rowStart[p + 1]; e++) sum += column[e] > p ? 3 : 1;
    for (let e = rowStart[p]; e < rowStart[p + 1]; e++) weight[e] = (column[e] > p ? 3 : 1) / sum;
  }
  const endCells = Int32Array.from({ length: 2 * ends }, (_, at) => (at === 2 * ends - 1 ? -1 : 3 * at + 1));
  return { rowStart, column, weight, perm: Int32Array.from({ length: n }, (_, p) => (p * 7) % n), endCells };
}
