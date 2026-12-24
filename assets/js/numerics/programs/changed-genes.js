/**
 * @fileoverview The genes each group of cells changes against its reference
 * cells: the Wilcoxon rank-sum test of every gene, its p-values adjusted
 * over the genes, and the fold change, as scanpy's `rank_genes_groups`
 * (`method='wilcoxon'`, `reference=…`) gives them (`../rank-test.js`), for
 * thousands of groups that share one reference (the knockouts of a screen
 * and its control cells).
 *
 * **The reference is ordered once a gene**, however many groups there are:
 * a cell of a group is then placed among its values by a table of where each
 * stretch of them starts, and adds how many of them it is over and half of
 * those it equals. That sum over a group's cells is the test's `U`: an exact
 * sum of halves, whatever the order of the cells. A cell with no entry holds
 * a zero, and all of a group's zeros are placed at once.
 *
 * A gene is **changed** in a group where its adjusted p (Benjamini and
 * Hochberg over every gene of the stream) is under `level` and its log2 fold
 * change is `leastFold` or more either way.
 *
 * **Sets.** With `sets` over 1 every cell is of one set (a replicate), each
 * group is told apart by set and compared with the reference cells of the
 * same set: group `target · sets + set`, so `groups = targets · sets`.
 *
 * Read **by genes**, a unit reads a gene whole: the reference's values are
 * ordered in memory of its own, then the groups' are placed. Read **by
 * cells**, the reference's values are held: counted a gene on a first
 * traversal, gathered and ordered on a second, and the groups' placed on a
 * third. Where the genes of one run hold more of them than it has room for,
 * those past it wait for a round of two traversals of their own. The groups
 * are taken `groupsAPart` at a time where `room` does not hold a number for
 * each gene in each of them, a traversal a part. No number depends on
 * either.
 *
 * Inputs: `scopeRow` and `totals` (`../pass/stream.js`, `../pass/values.js`);
 * `codes` (i32 at scope rows: a cell's category, below 0 none), `setOf` (i32
 * at scope rows: its set, below 0 none; no element where `sets` is 1).
 * Params: `groupOf` (one a category: 0 the reference, which several may be,
 * `1 + target` a target, below 0 neither), `targets`, `sets`, `reference`
 * (how many cells the reference holds, at most), `level`, `leastFold`,
 * `room` (the bytes it may take beside the stream) and the values
 * (`../pass/values.js`).
 *
 * Outputs: `changed` (u32, `ceil(genes / 32)` words a group, bit `g & 31` of
 * word `g >> 5` set where the group changes gene `g` of the stream) and
 * `counts` (f64, a row a group: its cells, the reference cells of its set,
 * the genes it changes). A group of no cell, or whose set holds no reference
 * cell, changes none. Summary: `nonFinite` and `negative` (the entries of
 * cells compared that are not finite, which no sum counts, or below zero),
 * for the caller to refuse.
 *
 * @module numerics/programs/changed-genes
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { benjaminiHochbergAscending } from '../multiple-testing.js';
import { sortInPlace } from '../order-stats.js';
import { exampleCounts, firstAtOrAfter, inMemoryMatrix, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst } from '../pass/grain.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { FACTORS_PHASE, TRANSFORMED_ENTRY, factorsWork, passValueOf, valuesBuffers, valuesShape } from '../pass/values.js';
import { defineProgram } from '../program.js';
import { log2RatioOfLogged, rankSumZ, twoSidedNormalP } from '../rank-test.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'changed-genes': ${words}`);
}

/** What a row of `counts` holds, in its order. */
const CHANGED_COUNTS = Object.freeze(['cells', 'reference', 'genes']);

/** The counters the units that read the entries hand back: those that are not finite, and those below zero. */
const NON_FINITE = 0;
const NEGATIVE = 1;

/** Where a unit that reads both the groups' entries and the reference's hands back the reference's counters. */
const REFERENCE_COUNTERS = 2;

/** A row's role: its group (0 and up), a reference cell of set `s` (`REFERENCE − s`), or `NO_ROLE`. */
const NO_ROLE = -1;
const REFERENCE = -2;

/** What placing an entry among the reference's values costs beside reading it, in entries read as stored. */
const PLACED_ENTRY = 9;

/** Groups a unit adjusts: a cache line of their p-values. */
const GROUP_UNIT = 16;

/** What is held of a set's values for a gene, by cells: how many, how many are below zero, where they start, and the round they are held in. */
const HELD_WIDTH = 4;

/** What the reference's values take where there is room for it, though their share of the entries is less: most runs then hold every value they could. */
const HELD_BYTES = 256 * 1024 * 1024;

/** What a held value takes: itself and its stretch of the table. */
const HELD_VALUE_BYTES = Float32Array.BYTES_PER_ELEMENT + Int32Array.BYTES_PER_ELEMENT;

/**
 * Order `values[from, from + count)` ascending, and fill their table: `table[from + b]` is the first of them, counted
 * from `from`, whose value is in stretch `b` of their range or a later one, of as many equal stretches as there are
 * values.
 */
function orderValues(values, table, from, count) {
  if (count === 0) return;
  sortInPlace(values, from, from + count);
  const low = values[from];
  const scale = scaleOf(low, values[from + count - 1], count);
  let next = 0;
  for (let i = 0; i < count; i++) {
    const own = stretchOf(values[from + i], low, scale, count);
    while (next <= own) table[from + next++] = i;
  }
  while (next < count) table[from + next++] = count;
}

/** The stretches in a unit of value: 0 where every value is one. */
const scaleOf = (low, high, stretches) => (high > low ? stretches / (high - low) : 0);

/** The stretch of a value at or over `low`. */
const stretchOf = (value, low, scale, stretches) => Math.min(stretches - 1, Math.floor((value - low) * scale));

/**
 * Twice the pairs `value`, which is not zero, wins of the reference: of its `count` values ordered from `from`
 * (`orderValues`), 2 for each one under it and 1 for each it equals, and of its `zeros`, 2 for each where it is above
 * zero. The values of one stretch are searched by halves, so neither many equal values nor one far from the rest makes
 * a search long.
 */
function twiceWon(value, values, table, from, count, zeros) {
  const ofZeros = value > 0 ? 2 * zeros : 0;
  if (count === 0) return ofZeros;
  const low = values[from];
  const high = values[from + count - 1];
  if (value < low) return ofZeros;
  if (value > high) return ofZeros + 2 * count;
  const stretch = stretchOf(value, low, scaleOf(low, high, count), count);
  const end = stretch + 1 < count ? from + table[from + stretch + 1] : from + count;
  // The first value of the stretch that is not under it, then the first past those it equals.
  let first = from + table[from + stretch];
  let past = end;
  while (first < past) {
    const middle = (first + past) >>> 1;
    if (values[middle] < value) first = middle + 1;
    else past = middle;
  }
  if (first === end || values[first] !== value) return ofZeros + 2 * (first - from);
  past = first + 1;
  let over = end;
  while (past < over) {
    const middle = (past + over) >>> 1;
    if (values[middle] === value) past = middle + 1;
    else over = middle;
  }
  return ofZeros + 2 * (first - from) + past - first;
}

/** Twice the pairs a cell that holds a zero wins of the reference: 2 for each value `below` zero, 1 for each other zero. */
const twiceWonByZero = (below, zeros) => 2 * below + zeros;

/**
 * The p-value of a gene in a group as it is kept: that of the test, below
 * zero (or −0) where the fold change is too small for the gene to count as
 * changed. 1 for a group with nothing to compare.
 *
 * @param {number} twice - `2 U`
 */
function keptP(twice, sum, cells, referenceSum, reference, leastFold) {
  if (cells === 0 || reference === 0) return 1;
  const p = twoSidedNormalP(rankSumZ(twice / 2, cells, reference));
  // scanpy stores a fold change in single precision, and pertpy compares it as stored.
  return Math.abs(Math.fround(log2RatioOfLogged(sum / cells, referenceSum / reference))) >= leastFold ? p : -p;
}

/** Whether a kept p-value is that of a gene whose fold change is large enough (`keptP`). */
const isStrong = kept => kept > 0 || Object.is(kept, 0);

/** The times a run by cells of `rounds` rounds holds the reference's values anew: once where one round holds them, else every round of every part. */
const holdingsOf = (S, rounds) => (rounds === 1 ? 1 : S.groupParts * rounds);

/** The groups of part `g`: from `g · groupsAPart`, and past the last. */
const partGroupFirst = (S, g) => g * S.groupsAPart;
const partGroupEnd = (S, g) => Math.min(S.groups, (g + 1) * S.groupsAPart);

/** A state a gene run owns by cells, `width` elements a gene; none by genes. */
const runState = (S, type, width) => {
  if (S.orientation !== BY_CELLS) return { type, length: 0, role: 'state' };
  const row = S.genesAUnit * width;
  return { type, length: S.geneUnits * row, role: 'state', owned: { by: S.geneUnits, row } };
};

/** What a gene run holds of the reference's values, by cells. */
const heldState = (S, type) => ({ type, length: S.orientation === BY_CELLS ? S.geneUnits * S.heldRow : 0, role: 'state', ...(S.orientation === BY_CELLS ? { owned: { by: S.geneUnits, row: S.heldRow } } : {}) });

/** What a unit of one gene keeps in memory of its own, by genes. */
const geneScratch = (S, type, length) => ({ type, length: S.orientation === BY_CELLS ? 0 : length, role: 'scratch' });

const GENE_SCRATCH = Object.freeze(['ownValues', 'ownTable', 'ownHeld', 'ownBelow', 'ownReferenceSum', 'ownTwice', 'ownSum']);

export const CHANGED_GENES = defineProgram({
  id: 'changed-genes',
  wasm: false,
  streams: {
    X: {
      // By cells: the reference's values counted; then in each part of the groups and each round of its genes, the
      // reference's gathered (once where one round holds them all) and the groups' placed.
      traversals: S => (S.orientation === BY_CELLS ? 1 + holdingsOf(S, S.roundsMost) + S.groupParts * S.roundsMost : S.groupParts),
      fewest: S => (S.orientation === BY_CELLS ? 2 + S.groupParts : S.groupParts),
    },
  },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    const read = valuesShape(params, X, lengths, refuse);
    const { groupOf, targets, sets, reference, level, leastFold, room } = params;
    if (!Number.isSafeInteger(targets) || targets < 1) refuse('changed-genes-targets', `targets is ${String(targets)}, not a whole number of 1 or more.`);
    if (!Number.isSafeInteger(sets) || sets < 1) refuse('changed-genes-sets', `sets is ${String(sets)}, not a whole number of 1 or more.`);
    if (!Array.isArray(groupOf) || !groupOf.every(group => Number.isSafeInteger(group) && group <= targets)) refuse('changed-genes-group-of', `groupOf gives each category 0 (the reference), one of the ${targets} targets from 1, or none below 0.`);
    if (!(level > 0 && level <= 1)) refuse('changed-genes-level', `level is ${String(level)}, not over 0 and 1 at most.`);
    if (!(leastFold >= 0)) refuse('changed-genes-least-fold', `leastFold is ${String(leastFold)}, not 0 or more.`);
    if (!(room > 0)) refuse('changed-genes-room', `room is the bytes the run may take beside the stream, above 0, not ${String(room)}.`);
    if (!Number.isSafeInteger(reference) || reference < 0 || reference > X.rows) refuse('changed-genes-reference', `reference is how many cells are the reference's, 0 to ${X.rows}, not ${String(reference)}.`);
    if (lengths.codes !== X.rows) refuse('changed-genes-codes-length', `codes holds ${formatCountOf(lengths.codes, 'value')}: one a cell (${X.rows}).`);
    if (lengths.setOf !== (sets > 1 ? X.rows : 0)) refuse('changed-genes-set-of-length', `setOf holds ${formatCountOf(lengths.setOf, 'value')}: ${sets > 1 ? `one a cell (${X.rows})` : 'none, of one set'}.`);
    const groups = targets * sets;
    const byCells = X.orientation === BY_CELLS;
    // What each gene takes for a group: its p-value, and by cells the two sums it is made of.
    const pairBytes = Float32Array.BYTES_PER_ELEMENT + (byCells ? 2 * Float64Array.BYTES_PER_ELEMENT : 0);
    const fits = Math.max(1, Math.floor(room / 2 / (pairBytes * Math.max(1, X.genes))));
    const groupsAPart = Math.min(groups, Math.ceil(fits / GROUP_UNIT) * GROUP_UNIT);
    // By cells a run of genes holds a gene of every reference cell at least, and twice its even share of the reference's
    // entries, or as many as `HELD_BYTES` gives it. Two rounds that follow one another hold more than that together.
    const most = Math.min(reference * pass.genesAUnit, X.entries);
    const share = X.rows === 0 ? 0 : (X.entries * reference) / X.rows / pass.geneUnits;
    const heldRow = byCells ? Math.max(1, Math.min(most, Math.max(reference, Math.ceil(2 * share), Math.floor(Math.min(HELD_BYTES, room / 4) / HELD_VALUE_BYTES / pass.geneUnits)))) : 0;
    const roundsMost = !byCells ? 0 : most <= heldRow ? 1 : Math.min(pass.genesAUnit, Math.ceil((2 * most) / heldRow), Math.ceil(most / (heldRow - Math.min(heldRow, reference) + 1)));
    return {
      ...pass, ...read, groups, sets, reference,
      groupsAPart, groupParts: Math.ceil(groups / groupsAPart), groupUnits: Math.ceil(groupsAPart / GROUP_UNIT),
      heldRow, roundsMost,
      words: Math.ceil(X.genes / 32),
    };
  },

  buffers: S => ({
    changed: { type: 'u32', length: S.groups * S.words, role: 'output' },
    counts: { type: 'f64', length: S.groups * CHANGED_COUNTS.length, role: 'output' },
    ...streamBuffers(S, 'X'),
    ...valuesBuffers(S),
    codes: { type: 'i32', length: S.n, role: 'input' },
    setOf: { type: 'i32', length: S.sets > 1 ? S.n : 0, role: 'input' },
    // By pass row: its group, or that it is of the reference (`REFERENCE`), or neither.
    role: { type: 'i32', length: S.n, role: 'state' },
    // The cells of each group, and the reference's of each set.
    cells: { type: 'i32', length: S.groups, role: 'state' },
    referenceCells: { type: 'i32', length: S.sets, role: 'state' },
    // Where each set's reference values start in a gene's own memory.
    setStart: { type: 'i32', length: S.sets + 1, role: 'state' },
    // By gene and group of the part: the p-value, below zero where the fold change is too small (`keptP`).
    kept: { type: 'f32', length: S.G * S.groupsAPart, role: 'state' },

    // By cells, by gene and set: what is held of the reference (`HELD_WIDTH`), its sum; how many of those are in place.
    held: runState(S, 'i32', S.sets * HELD_WIDTH),
    referenceSum: runState(S, 'f64', S.sets),
    filled: runState(S, 'i32', S.sets),
    // By cells, a run of genes after another: the reference's values of the genes of a round, a gene and set after another,
    // and their tables (`orderValues`).
    values: heldState(S, 'f32'),
    table: heldState(S, 'i32'),
    // By cells, by gene and group of the part: twice the pairs its values win over what its zeros would, and their sum.
    twice: runState(S, 'f64', S.groupsAPart),
    sum: runState(S, 'f64', S.groupsAPart),

    // By genes, of the gene a unit is at: the reference's values, a set after a set, with their table; how many each set
    // holds, how many of them are below zero, their sum; the groups' sums.
    ownValues: geneScratch(S, 'f32', S.reference),
    ownTable: geneScratch(S, 'i32', S.reference),
    ownHeld: geneScratch(S, 'i32', S.sets),
    ownBelow: geneScratch(S, 'i32', S.sets),
    ownReferenceSum: geneScratch(S, 'f64', S.sets),
    ownTwice: geneScratch(S, 'f64', S.groupsAPart),
    ownSum: geneScratch(S, 'f64', S.groupsAPart),

    ordered: { type: 'f64', length: S.G, role: 'scratch' },
    adjusted: { type: 'f64', length: S.G, role: 'scratch' },
  }),

  phases: {
    factors: FACTORS_PHASE,

    // Each pass row's role, and the cells of each group and of the reference in each set.
    roles: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.role + b.cells + b.referenceCells + b.setStart,
      writes: (S, a, u, P, into) => {
        into.write('role', 0, S.n);
        into.write('cells', 0, S.groups);
        into.write('referenceCells', 0, S.sets);
        into.write('setStart', 0, S.sets + 1);
      },
      run(c) {
        const { S, params, v } = c;
        const { codes, setOf, scopeRow, role, cells, referenceCells, setStart } = v;
        let reference = 0;
        for (let row = 0; row < S.n; row++) {
          const at = scopeRowOf(S, scopeRow, row);
          const group = codes[at] < 0 ? NO_ROLE : params.groupOf[codes[at]];
          const set = S.sets > 1 ? setOf[at] : 0;
          if (group < 0 || set < 0 || group === undefined) role[row] = NO_ROLE;
          else if (group === 0) {
            role[row] = REFERENCE - set;
            referenceCells[set]++;
            reference++;
          } else {
            role[row] = (group - 1) * S.sets + set;
            cells[role[row]]++;
          }
        }
        if (reference > S.reference) refuse('changed-genes-reference', `the reference holds ${formatCountOf(reference, 'cell')}, and its size says ${S.reference}.`);
        for (let set = 0; set < S.sets; set++) setStart[set + 1] = setStart[set] + referenceCells[set];
      },
    },

    // By genes: unit u walks the genes of its gene unit: the reference's values ordered, then the entries of the groups
    // of part a[1] placed among them.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: GENE_SCRATCH,
      partial: 4,
      sends: (S, b) => Math.min(b.kept, S.blockMajors * S.groupsAPart * Float32Array.BYTES_PER_ELEMENT),
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('kept', geneUnitFirst(P.X, j, u) * S.groupsAPart, geneUnitEnd(P.X, j, u) * S.groupsAPart);
      },
      run(c, u, a) {
        const { S, v } = c;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const end = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < end; gene++) testGene(c, gene, v.ptr[gene - v.head[0]], v.ptr[gene - v.head[0] + 1], a[1]);
      },
    },

    // By cells: how many values the reference holds of each gene in each set, how many below zero, and their sum.
    count: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      owns: ['held', 'referenceSum'],
      units: S => S.geneUnits,
      scratch: [],
      partial: 2,
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        writeRun(into, S, 'held', u, S.sets * HELD_WIDTH);
        writeRun(into, S, 'referenceSum', u, S.sets);
      },
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, role, held, referenceSum } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const heldFrom = c.from.held;
        const sumFrom = c.from.referenceSum;
        for (let row = head[0]; row < head[1]; row++) {
          if (role[row] > REFERENCE) continue;
          const set = REFERENCE - role[row];
          const end = ptr[row - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[row - head[0]], end, low); e < end && minor[e] < high; e++) {
            const value = countedValue(c, e, row);
            if (value === 0) continue;
            const at = minor[e] * S.sets + set;
            held[at * HELD_WIDTH - heldFrom]++;
            if (value < 0) held[at * HELD_WIDTH + 1 - heldFrom]++;
            referenceSum[at - sumFrom] += value;
          }
        }
      },
    },

    // By cells: where the reference's values of each gene lie, as many genes a round as its run has room for. Answers the
    // rounds of the run that takes the most.
    lay: {
      owns: ['held'],
      units: S => S.geneUnits,
      scratch: [],
      partial: 1,
      merged: 1,
      merge: (parts, units, out) => {
        for (let u = 0; u < units; u++) out[0] = Math.max(out[0], parts[u]);
      },
      sends: () => 0,
      writes: (S, a, u, P, into) => writeRun(into, S, 'held', u, S.sets * HELD_WIDTH),
      run(c, u) {
        const { S, v } = c;
        const { held } = v;
        const end = geneRunEnd(S, u);
        const from = c.from.held;
        const width = S.sets * HELD_WIDTH;
        let round = 0;
        let filled = 0;
        for (let gene = geneRunFirst(S, u); gene < end; gene++) {
          let own = 0;
          for (let at = gene * width - from; at < (gene + 1) * width - from; at += HELD_WIDTH) own += held[at];
          if (filled + own > S.heldRow) {
            round++;
            filled = 0;
          }
          for (let at = gene * width - from; at < (gene + 1) * width - from; at += HELD_WIDTH) {
            held[at + 2] = filled;
            held[at + 3] = round;
            filled += held[at];
          }
        }
        c.part[0] = round + 1;
      },
    },

    // By cells: the reference's values of the genes of round a[1], each at the next place of its gene and set.
    hold: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      owns: ['held', 'filled', 'values'],
      units: S => S.geneUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        writeRun(into, S, 'filled', u, S.sets);
        into.write('values', u * S.heldRow, (u + 1) * S.heldRow);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, role, held, filled, values } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const heldFrom = c.from.held;
        const filledFrom = c.from.filled;
        const at0 = u * S.heldRow - c.from.values;
        for (let row = head[0]; row < head[1]; row++) {
          if (role[row] > REFERENCE) continue;
          const set = REFERENCE - role[row];
          const end = ptr[row - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[row - head[0]], end, low); e < end && minor[e] < high; e++) {
            const at = minor[e] * S.sets + set;
            const own = at * HELD_WIDTH - heldFrom;
            if (held[own + 3] !== a[1]) continue;
            const value = passValueOf(c, e, row);
            if (value === 0 || value - value !== 0) continue;
            values[at0 + held[own + 2] + filled[at - filledFrom]++] = value;
          }
        }
      },
    },

    // By cells: the values held of round a[0], ordered, with their tables; the places are as they were for a round
    // that holds them again.
    order: {
      owns: ['held', 'filled', 'values', 'table'],
      units: S => S.geneUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        writeRun(into, S, 'filled', u, S.sets);
        into.write('values', u * S.heldRow, (u + 1) * S.heldRow);
        into.write('table', u * S.heldRow, (u + 1) * S.heldRow);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { held, filled, values, table } = v;
        // The values and their tables are cut alike: the same first element.
        const at0 = u * S.heldRow - c.from.values;
        const end = geneRunEnd(S, u) * S.sets;
        for (let at = geneRunFirst(S, u) * S.sets; at < end; at++) {
          filled[at - c.from.filled] = 0;
          const own = at * HELD_WIDTH - c.from.held;
          if (held[own + 3] === a[0]) orderValues(values, table, at0 + held[own + 2], held[own]);
        }
      },
    },

    // By cells: the entries of the groups of part a[1], of the genes of round a[2], placed among the reference's values.
    rank: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      owns: ['held', 'values', 'table', 'twice', 'sum'],
      units: S => S.geneUnits,
      scratch: [],
      partial: 2,
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        writeRun(into, S, 'twice', u, S.groupsAPart);
        writeRun(into, S, 'sum', u, S.groupsAPart);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, role, referenceCells, held, values, table, twice, sum } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const first = partGroupFirst(S, a[1]);
        const last = partGroupEnd(S, a[1]);
        const heldFrom = c.from.held;
        const twiceFrom = c.from.twice;
        const sumFrom = c.from.sum;
        const at0 = u * S.heldRow - c.from.values;
        for (let row = head[0]; row < head[1]; row++) {
          const group = role[row];
          if (group < first || group >= last) continue;
          const set = group % S.sets;
          const end = ptr[row - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[row - head[0]], end, low); e < end && minor[e] < high; e++) {
            const own = (minor[e] * S.sets + set) * HELD_WIDTH - heldFrom;
            if (held[own + 3] !== a[2]) continue;
            const value = countedValue(c, e, row);
            if (value === 0) continue;
            const count = held[own];
            const zeros = referenceCells[set] - count;
            const at = minor[e] * S.groupsAPart + group - first;
            twice[at - twiceFrom] += twiceWon(value, values, table, at0 + held[own + 2], count, zeros) - twiceWonByZero(held[own + 1], zeros);
            sum[at - sumFrom] += value;
          }
        }
      },
    },

    // By cells: the p-values of the groups of part a[0], of the sums of their entries, which are zero again for the next.
    test: {
      owns: ['held', 'referenceSum', 'twice', 'sum'],
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.kept,
      writes: (S, a, u, P, into) => {
        writeRun(into, S, 'kept', u, S.groupsAPart);
        writeRun(into, S, 'twice', u, S.groupsAPart);
        writeRun(into, S, 'sum', u, S.groupsAPart);
      },
      run(c, u, a) {
        const { S, params, v } = c;
        const { cells, referenceCells, held, referenceSum, twice, sum, kept } = v;
        const first = partGroupFirst(S, a[0]);
        const last = partGroupEnd(S, a[0]);
        for (let gene = geneRunFirst(S, u); gene < geneRunEnd(S, u); gene++) {
          for (let group = first; group < last; group++) {
            const set = group % S.sets;
            const own = (gene * S.sets + set) * HELD_WIDTH - c.from.held;
            const at = gene * S.groupsAPart + group - first;
            // Every cell as if it held a zero, then what those that do not add.
            const won = cells[group] * twiceWonByZero(held[own + 1], referenceCells[set] - held[own]) + twice[at - c.from.twice];
            kept[at] = keptP(won, sum[at - c.from.sum], cells[group], referenceSum[gene * S.sets + set - c.from.referenceSum], referenceCells[set], params.leastFold);
            twice[at - c.from.twice] = 0;
            sum[at - c.from.sum] = 0;
          }
        }
      },
    },

    // Sixteen groups of part a[0]: each one's p-values adjusted over the genes, and the genes it changes.
    adjust: {
      units: S => S.groupUnits,
      scratch: ['ordered', 'adjusted'],
      sends: (S, b) => b.changed + b.counts,
      writes: (S, a, u, P, into) => {
        const first = Math.min(partGroupEnd(S, a[0]), partGroupFirst(S, a[0]) + u * GROUP_UNIT);
        const last = Math.min(partGroupEnd(S, a[0]), first + GROUP_UNIT);
        into.write('changed', first * S.words, last * S.words);
        into.write('counts', first * CHANGED_COUNTS.length, last * CHANGED_COUNTS.length);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { cells, referenceCells, counts } = v;
        const part = partGroupFirst(S, a[0]);
        const first = Math.min(partGroupEnd(S, a[0]), part + u * GROUP_UNIT);
        const last = Math.min(partGroupEnd(S, a[0]), first + GROUP_UNIT);
        for (let group = first; group < last; group++) {
          const at = group * CHANGED_COUNTS.length;
          counts[at] = cells[group];
          counts[at + 1] = referenceCells[group % S.sets];
          counts[at + 2] = counts[at] === 0 || counts[at + 1] === 0 ? 0 : markChanged(c, group, group - part);
        }
      },
    },
  },

  *plan(S) {
    if (S.normalize === 1) yield ['factors'];
    yield ['roles'];
    let nonFinite = 0;
    let negative = 0;
    const counted = answer => {
      nonFinite += answer[NON_FINITE];
      negative += answer[NEGATIVE];
    };
    const byCells = S.orientation === BY_CELLS;
    let traversal = 0;
    const block = j => traversal * S.blocks + j;
    let rounds = 0;
    if (byCells) {
      for (let j = 0; j < S.blocks; j++) counted(yield ['count', block(j)]);
      traversal++;
      [rounds] = yield ['lay'];
    }
    for (let part = 0; part < S.groupParts; part++) {
      if (!byCells) {
        for (let j = 0; j < S.blocks; j++) {
          const answer = yield ['genes', block(j), part];
          counted(answer);
          // Every part reads the reference's entries again, which count once.
          if (part > 0) continue;
          nonFinite += answer[REFERENCE_COUNTERS + NON_FINITE];
          negative += answer[REFERENCE_COUNTERS + NEGATIVE];
        }
        traversal++;
      }
      for (let round = 0; round < rounds; round++) {
        // Where one round holds them all, they stay for every part.
        if (part === 0 || rounds > 1) {
          for (let j = 0; j < S.blocks; j++) yield ['hold', block(j), round];
          traversal++;
          yield ['order', round];
        }
        for (let j = 0; j < S.blocks; j++) counted(yield ['rank', block(j), part, round]);
        traversal++;
      }
      if (byCells) yield ['test', part];
      yield ['adjust', part];
    }
    return { summary: { nonFinite, negative } };
  },

  work: (S, params, done) => {
    // An entry placed among the reference's values costs as many read as stored beside the one it is.
    const placed = PLACED_ENTRY + (S.transform === 1 ? TRANSFORMED_ENTRY : 1);
    const tests = { count: S.G * S.groups, calls: S.groupParts };
    const reference = S.n === 0 ? 0 : (S.entries * S.reference) / S.n;
    if (S.orientation !== BY_CELLS) {
      return [
        factorsWork(S), { phase: 'roles', count: S.n, calls: 1 },
        // Each part reads the reference's entries again; a gene's tests are made with its entries.
        { phase: 'genes', count: (S.entries + reference * (S.groupParts - 1)) * placed, calls: S.blocks * S.groupParts },
        { phase: 'test', count: tests.count, by: 'genes' },
        { phase: 'adjust', ...tests },
      ];
    }
    // The rounds are known once the reference's values are counted. One holds them all in most runs, and a run is measured as one.
    const rounds = done === undefined ? S.roundsMost : 1;
    const holdings = holdingsOf(S, rounds);
    const decided = done === undefined && rounds > 1 ? { atMost: true } : {};
    const once = count => (Object.keys(decided).length === 0 ? {} : { expected: count });
    return [
      factorsWork(S), { phase: 'roles', count: S.n, calls: 1 },
      // The entries of every cell are gone through, or handed over, for the reference's.
      { phase: 'count', count: S.entries, calls: S.blocks },
      { phase: 'lay', count: S.G * S.sets, calls: 1 },
      { phase: 'hold', count: S.entries * holdings, calls: S.blocks * holdings, ...decided, ...once(S.entries) },
      { phase: 'order', count: reference * (rounds > 1 ? S.groupParts : 1), calls: holdings, ...decided, ...once(reference) },
      { phase: 'rank', count: (S.entries - reference) * placed, calls: S.blocks * S.groupParts * rounds, ...decided },
      { phase: 'test', ...tests },
      { phase: 'adjust', ...tests },
    ];
  },
  // One worker's nanoseconds for one count of each phase, for a price before this machine has run the program; the first
  // run's own rates take their place (developer doc 40, perturbation screens).
  rates: {
    shared: { factors: 75, roles: 80, count: 8, lay: 60, hold: 9, order: 60, rank: 12.5, test: 500, genes: 10, adjust: 120 },
    handed: { factors: 150, roles: 400, count: 45, lay: 450, hold: 45, order: 45, rank: 16, test: 450, genes: 12.5, adjust: 120 },
  },

  examples: [
    {
      name: 'targets of a screen with two controls, a target of no cell, cells of no category, an empty gene, normalised values',
      params: { groupOf: [1, 0, 2, 3, 0, 4, 5, -1], targets: 5, sets: 1, reference: 100, level: 0.5, leastFold: 0.1, room: 1e6, values: 'normalized_log1p', targetSum: 100 },
      inputs: rng => screenExample(rng, {
        matrix: exampleCounts(rng, { rows: 330, genes: 40, density: 0.35, dropGenes: [9] }), categories: 8, controls: [1, 4], missing: 5, reference: 100, normalize: true,
        cut: { slotEntries: 900, unitEntries: 120 },
      }),
    },
    {
      name: 'three sets, one with no reference cell, a shuffled scope, more targets than are taken at once',
      params: { groupOf: [0, ...Array.from({ length: 17 }, (_, target) => target + 1)], targets: 17, sets: 3, reference: 60, level: 0.9, leastFold: 0, room: 400, values: 'log1p' },
      inputs: rng => screenExample(rng, { matrix: exampleCounts(rng, { rows: 260, genes: 21, density: 0.4 }), categories: 18, controls: [0], reference: 60, sets: 3, permuted: true }),
    },
    {
      name: 'values below zero and not finite',
      params: { groupOf: [0, 1, 2], targets: 2, sets: 1, reference: 20, level: 0.05, leastFold: 0.25, room: 1e6, values: 'stored' },
      inputs: rng => screenExample(rng, { matrix: exampleCounts(rng, { rows: 64, genes: 5, density: 0.6, values: { 2: -3, 5: NaN, 8: Infinity, 11: -0.5, 40: -3 } }), categories: 3, controls: [0], reference: 20 }),
    },
    {
      name: 'a few genes hold every value, so their run holds the reference in rounds',
      params: { groupOf: [0, ...Array.from({ length: 20 }, (_, target) => target + 1)], targets: 20, sets: 1, reference: 90, level: 0.5, leastFold: 0, room: 400, values: 'stored' },
      inputs: rng => screenExample(rng, { matrix: exampleCounts(rng, { rows: 200, genes: 200, density: 0.9, dropGenes: Array.from({ length: 192 }, (_, gene) => gene + 8) }), categories: 21, controls: [0], reference: 90 }),
    },
  ],
});

/** Tell `into` that a unit writes what its run of genes holds of `name`, `width` elements a gene. */
function writeRun(into, S, name, u, width) {
  into.write(name, geneRunFirst(S, u) * width, geneRunEnd(S, u) * width);
}

/** The value of entry `e`, counted where it is below zero or not finite: one that is not finite is read as no entry. */
function countedValue(c, e, row, at = 0) {
  const value = passValueOf(c, e, row);
  if (value - value !== 0) {
    c.part[at + NON_FINITE]++;
    return 0;
  }
  if (value < 0) c.part[at + NEGATIVE]++;
  return value;
}

/** By genes, gene `gene`, whose entries are `[from, to)` of the block: its p-values in the groups of part `part`. */
function testGene(c, gene, from, to, part) {
  const { S, params, v } = c;
  const { minor, role, cells, referenceCells, setStart, kept, ownValues, ownTable, ownHeld, ownBelow, ownReferenceSum, ownTwice, ownSum } = v;
  const first = partGroupFirst(S, part);
  const last = partGroupEnd(S, part);
  for (let set = 0; set < S.sets; set++) {
    ownHeld[set] = 0;
    ownBelow[set] = 0;
    ownReferenceSum[set] = 0;
  }
  for (let at = 0; at < last - first; at++) {
    ownTwice[at] = 0;
    ownSum[at] = 0;
  }
  for (let e = from; e < to; e++) {
    if (role[minor[e]] > REFERENCE) continue;
    const set = REFERENCE - role[minor[e]];
    const value = countedValue(c, e, minor[e], REFERENCE_COUNTERS);
    if (value === 0) continue;
    if (value < 0) ownBelow[set]++;
    ownReferenceSum[set] += value;
    ownValues[setStart[set] + ownHeld[set]++] = value;
  }
  for (let set = 0; set < S.sets; set++) {
    orderValues(ownValues, ownTable, setStart[set], ownHeld[set]);
  }
  for (let e = from; e < to; e++) {
    const group = role[minor[e]];
    if (group < first || group >= last) continue;
    const value = countedValue(c, e, minor[e]);
    if (value === 0) continue;
    const set = group % S.sets;
    const zeros = referenceCells[set] - ownHeld[set];
    ownTwice[group - first] += twiceWon(value, ownValues, ownTable, setStart[set], ownHeld[set], zeros) - twiceWonByZero(ownBelow[set], zeros);
    ownSum[group - first] += value;
  }
  for (let group = first; group < last; group++) {
    const set = group % S.sets;
    // Every cell as if it held a zero, then what those that do not add.
    const won = cells[group] * twiceWonByZero(ownBelow[set], referenceCells[set] - ownHeld[set]) + ownTwice[group - first];
    kept[gene * S.groupsAPart + group - first] = keptP(won, ownSum[group - first], cells[group], ownReferenceSum[set], referenceCells[set], params.leastFold);
  }
}

/** The genes group `group` changes, at `at` of its part, marked in its words of `changed`: how many. */
function markChanged(c, group, at) {
  const { S, params, v } = c;
  const { kept, ordered, adjusted, changed } = v;
  for (let gene = 0; gene < S.G; gene++) ordered[gene] = Math.abs(kept[gene * S.groupsAPart + at]);
  ordered.sort();
  benjaminiHochbergAscending(ordered, S.G, adjusted);
  let under = 0;
  while (under < S.G && adjusted[under] < params.level) under++;
  if (under === 0) return 0;
  const most = ordered[under - 1];
  let genes = 0;
  for (let gene = 0; gene < S.G; gene++) {
    const own = kept[gene * S.groupsAPart + at];
    if (!isStrong(own) || own > most) continue;
    changed[group * S.words + (gene >>> 5)] |= 1 << (gene & 31);
    genes++;
  }
  return genes;
}

/**
 * An example's screen: the first `reference` cells of a shuffled order are
 * the controls, of the categories `controls`; every thirteenth of the others
 * is of no category (−1), the rest take the other categories in turn but
 * `missing`, which holds no cell. The matrix is `matrix`'s counts
 * (`../pass/blocks.js` `exampleCounts`), its first genes higher in the later
 * categories.
 */
function screenExample(rng, { matrix, categories, controls, reference, missing = -1, sets = 1, normalize = false, permuted = false, cut = {} }) {
  const { rows } = matrix;
  const order = Uint32Array.from({ length: rows }, (_, row) => row);
  for (let i = rows - 1; i > 0; i--) {
    const k = rng.below(i + 1);
    [order[i], order[k]] = [order[k], order[i]];
  }
  const targets = Array.from({ length: categories }, (_, code) => code).filter(code => !controls.includes(code) && code !== missing);
  const code = new Int32Array(rows);
  order.forEach((row, at) => {
    code[row] = at < reference ? controls[at % controls.length] : at % 13 === 5 ? -1 : targets[at % targets.length];
  });
  const { indptr, indices, values: data } = matrix.byRows;
  const raised = Float32Array.from(data);
  for (let row = 0; row < rows; row++) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) if (indices[e] < 6 && raised[e] > 0) raised[e] *= 1 + Math.max(0, code[row]);
  }
  // The last set holds cells of targets alone, so no reference cell; some cells are of no set.
  const setAt = row => (row % 17 === 3 ? -1 : row % 11 === 2 && !controls.includes(code[row]) ? sets - 1 : row % (sets - 1));
  const scope = permuted ? order : Uint32Array.from({ length: rows }, (_, row) => row);
  return {
    X: streamOfMatrix(inMemoryMatrix({ format: 'csr', shape: [rows, matrix.genes], indptr, indices, data: raised }), { ...(permuted ? { scope } : {}), ...cut }),
    scopeRow: permuted ? passOrderOf(scope).scopeRow : new Uint32Array(0),
    totals: normalize ? Float64Array.from(scope, row => 40 + (row % 9)) : new Float64Array(0),
    codes: Int32Array.from(scope, row => code[row]),
    setOf: sets > 1 ? Int32Array.from(scope, setAt) : new Int32Array(0),
  };
}
