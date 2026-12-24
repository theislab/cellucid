/**
 * @fileoverview What a program that reads a matrix pass declares of it and
 * how it finds its way in a block: the one block form (`blocks.js`) as a
 * program's stream, the shape the cut hands it, which block of a traversal
 * a call reads, which grain or gene unit of that block a unit owns, what a
 * unit of each kind reads of a block (a phase's `reads`, by which a member
 * on handed-over buffers is delivered only that: `engine/share.js`), and
 * where a pass row is in the scope, and a scope row in the pass. Every pass program uses these, so a
 * change to the block form or the cut is made here once.
 *
 * @module numerics/pass/stream
 */

import { formatCountOf } from '../../utils/format-units.js';
import { BY_CELLS, BY_GENES } from './cuts.js';
import { CELL_GRAIN, geneRunEnd, geneRunFirst, geneRunsOf, grainEnd, grainFirst, rowUnitEnd, rowUnitFirst } from './grain.js';

/**
 * The integers every pass program's shape holds of its stream's cut
 * (`cuts.js` `PassCut`): `n` pass rows, `G` selected genes, the cut's
 * `orientation`, `entries` and `entriesMost`, `blocks` of a traversal, `blockMajors`,
 * `slotEntries`, `blockUnits`, `rowUnit` and `rowUnits`; the runs of genes
 * a by-cells call over genes is cut into (`geneUnits` of `genesAUnit`
 * genes, `grain.js` `geneRunsOf`); `fractional`, 1 where the matrix's counts
 * need not be whole numbers; and `permuted`, 1 where the run is
 * handed where each pass row is in the scope (`scopeRow`, one a pass row),
 * 0 where pass rows are the scope's order (no `scopeRow`). A `scopeRow` of
 * any other length is refused.
 *
 * @param {Readonly<Record<string, number>>} X - The stream's integers, as `shape` is handed them
 * @param {Readonly<Record<string, number>>} lengths - The run's input lengths
 * @param {(code: string, message: string) => never} refuse - The program's refusal, naming it, by the rule's code
 * @returns {{n: number, G: number, orientation: number, entries: number, entriesMost: number, blocks: number, blockMajors: number,
 *   slotEntries: number, blockUnits: number, rowUnit: number, rowUnits: number, geneUnits: number, genesAUnit: number,
 *   permuted: number, fractional: number}}
 */
export function streamShape(X, lengths, refuse) {
  if (lengths.scopeRow !== 0 && lengths.scopeRow !== X.rows) refuse('stream-scope-row-length', `scopeRow holds ${formatCountOf(lengths.scopeRow, 'row')}: one a pass row (${X.rows}), or none.`);
  const { units: geneUnits, genesAUnit } = geneRunsOf(X.genes);
  return {
    n: X.rows, G: X.genes, orientation: X.orientation, entries: X.entries, entriesMost: X.entriesMost, blocks: X.blocks, blockMajors: X.blockMajors,
    slotEntries: X.slotEntries, blockUnits: X.blockUnits, rowUnit: X.rowUnit, rowUnits: X.rowUnits, geneUnits, genesAUnit,
    permuted: lengths.scopeRow === 0 ? 0 : 1, fractional: X.fractional,
  };
}

/**
 * The buffers a pass program declares of its stream `name`: the block's
 * parts (`head`: first major, end major, entries, traversal; `ptr`, each
 * major's first entry and the end; `minor`; `val`, the canonical value) in
 * every slot, and the `scopeRow` input where the pass is permuted.
 *
 * @param {{blockMajors: number, slotEntries: number, permuted: number, n: number}} S - A shape made by `streamShape`
 * @param {string} name - The stream
 */
export function streamBuffers(S, name) {
  return {
    head: { type: 'i32', length: 4, role: 'stream', stream: name },
    ptr: { type: 'i32', length: S.blockMajors + 1, role: 'stream', stream: name },
    minor: { type: 'i32', length: S.slotEntries, role: 'stream', stream: name },
    val: { type: 'f32', length: S.slotEntries, role: 'stream', stream: name },
    scopeRow: { type: 'u32', length: S.permuted * S.n, role: 'input' },
  };
}

/**
 * The scope row of pass row `row`: itself where pass rows are the scope's
 * order, else where `scopeRow` says it is.
 *
 * @param {{permuted: number}} S
 * @param {Uint32Array} scopeRow
 * @param {number} row
 * @returns {number}
 */
export const scopeRowOf = (S, scopeRow, row) => (S.permuted === 1 ? scopeRow[row] : row);

/**
 * The pass row of the cell at scope row `cell`: `scopeRowOf` the other way,
 * for a sum over the cells that is made in the scope's order whatever order
 * the pass has them in. `passRow` is made by `PASS_ROWS_PHASE`.
 *
 * @param {{permuted: number}} S
 * @param {Int32Array} passRow
 * @param {number} cell
 * @returns {number}
 */
export const passRowOf = (S, passRow, cell) => (S.permuted === 1 ? passRow[cell] : cell);

/** The buffer `passRowOf` reads, as a program declares it: empty where pass rows are the scope's order. @param {{permuted: number, n: number}} S */
export const passRowsBuffer = S => ({ passRow: { type: 'i32', length: S.permuted * S.n, role: 'state' } });

/** The phase that makes it, one call where the pass is permuted (`S.permuted`), none elsewhere. */
export const PASS_ROWS_PHASE = Object.freeze({
  units: () => 1,
  scratch: [],
  sends: (S, b) => b.passRow,
  writes: (S, a, u, P, into) => into.write('passRow', 0, S.n),
  run(c) {
    const { scopeRow, passRow } = c.v;
    for (let row = 0; row < c.S.n; row++) passRow[scopeRow[row]] = row;
  },
});

/** `PASS_ROWS_PHASE`'s work (`work`), under the name a program gives the phase. */
export const passRowsWork = S => ({ phase: 'passRows', count: S.permuted * S.n, calls: S.permuted });

/**
 * Block `b`'s place within its traversal (blocks are numbered `traversal ×
 * blocks + block`): which of the cut's blocks a call naming `b` reads.
 *
 * @param {{blocks: number}} S
 * @param {number} b
 * @returns {number}
 */
export const blockOf = (S, b) => b % S.blocks;

/**
 * By cells: the grain unit `u` of block `j` covers (the cut's `cuts` are in
 * grains), or −1 past the block's grains.
 *
 * @param {{cuts: Int32Array}} plan - The stream's plan arrays (`P.X`, `c.streams.X`)
 * @param {number} j - The block within its traversal (`blockOf`)
 * @param {number} u
 * @returns {number}
 */
export function grainOf(plan, j, u) {
  const grain = plan.cuts[j] + u;
  return grain < plan.cuts[j + 1] ? grain : -1;
}

/**
 * By cells: the first pass row block `j` covers.
 *
 * @param {{cuts: Int32Array}} plan - The stream's plan arrays
 * @param {number} j - The block within its traversal (`blockOf`)
 * @returns {number}
 */
export const blockFirstRow = (plan, j) => plan.cuts[j] * CELL_GRAIN;

/**
 * By cells: past the last pass row block `j` covers (`blockFirstRow`).
 *
 * @param {{n: number}} S
 * @param {{cuts: Int32Array}} plan - The stream's plan arrays
 * @param {number} j - The block within its traversal (`blockOf`)
 * @returns {number}
 */
export const blockEndRow = (S, plan, j) => Math.min(S.n, plan.cuts[j + 1] * CELL_GRAIN);

/**
 * By genes: how many gene units block `j` holds; unit `u` of a call over
 * it covers genes (`geneUnitFirst`, `geneUnitEnd`) only where `u` is under
 * it.
 *
 * @param {{unitFirst?: Int32Array}} plan - The stream's plan arrays
 * @param {number} j - The block within its traversal (`blockOf`)
 * @returns {number}
 */
export function geneUnitsOf(plan, j) {
  const unitFirst = /** @type {Int32Array} */ (plan.unitFirst);
  return unitFirst[j + 1] - unitFirst[j];
}

/**
 * The first selected gene of gene unit `u` of block `j`, one of the block's
 * units (`geneUnitsOf`).
 *
 * @param {{unitFirst?: Int32Array, unitCuts?: Int32Array}} plan
 * @param {number} j
 * @param {number} u
 * @returns {number}
 */
export function geneUnitFirst(plan, j, u) {
  return /** @type {Int32Array} */ (plan.unitCuts)[/** @type {Int32Array} */ (plan.unitFirst)[j] + u];
}

/**
 * Past the last selected gene of gene unit `u` of block `j`, one of the
 * block's units (`geneUnitsOf`).
 *
 * @param {{unitFirst?: Int32Array, unitCuts?: Int32Array}} plan
 * @param {number} j
 * @param {number} u
 * @returns {number}
 */
export function geneUnitEnd(plan, j, u) {
  return /** @type {Int32Array} */ (plan.unitCuts)[/** @type {Int32Array} */ (plan.unitFirst)[j] + u + 1];
}

// What a unit of each kind reads of block `a[0]`, told as a phase's `reads` tells it (`../program.js` `UnitRead`): by
// cells the majors are pass rows and the minors selected genes, by genes the other way round. Each tells nothing in the
// other orientation, so a program whose phases of both orientations read one stream says what each reads, and only
// those of its cut's orientation read anything.

/**
 * By cells, a unit of a block's grains (`grainOf`): every entry of its
 * grain's pass rows.
 *
 * @param {{orientation: number, n: number, blocks: number}} S
 * @param {readonly number[]} a
 * @param {number} u
 * @param {{cuts: Int32Array}} plan - The stream's plan arrays
 * @param {import('../program.js').UnitRead} into
 */
export function grainReads(S, a, u, plan, into) {
  if (S.orientation !== BY_CELLS) return;
  const grain = grainOf(plan, blockOf(S, a[0]), u);
  if (grain >= 0) into.majors(grainFirst(S, grain), grainEnd(S, grain));
}

/**
 * By cells, a row unit (`grain.js` `rowUnitFirst`): every entry of its pass
 * rows that block `a[0]` holds.
 *
 * @param {{orientation: number, n: number, blocks: number, rowUnit: number}} S
 * @param {readonly number[]} a
 * @param {number} u
 * @param {{cuts: Int32Array}} plan - The stream's plan arrays
 * @param {import('../program.js').UnitRead} into
 */
export function blockRowsReads(S, a, u, plan, into) {
  if (S.orientation !== BY_CELLS) return;
  const j = blockOf(S, a[0]);
  const from = Math.max(rowUnitFirst(S, u), blockFirstRow(plan, j));
  const to = Math.min(rowUnitEnd(S, u), blockEndRow(S, plan, j));
  if (from < to) into.majors(from, to);
}

/**
 * By cells, a unit of the runs of genes (`grain.js` `geneRunFirst`): every
 * row's entries of its genes.
 *
 * @param {{orientation: number, G: number, genesAUnit: number}} S
 * @param {number} u
 * @param {import('../program.js').UnitRead} into
 */
export function geneRunReads(S, u, into) {
  if (S.orientation === BY_CELLS) into.minors(geneRunFirst(S, u), geneRunEnd(S, u));
}

/**
 * By genes, a unit of a block's gene units (`geneUnitsOf`): every entry of
 * its genes.
 *
 * @param {{orientation: number, blocks: number}} S
 * @param {readonly number[]} a
 * @param {number} u
 * @param {{unitFirst?: Int32Array, unitCuts?: Int32Array}} plan - The stream's plan arrays
 * @param {import('../program.js').UnitRead} into
 */
export function geneUnitReads(S, a, u, plan, into) {
  if (S.orientation !== BY_GENES) return;
  const j = blockOf(S, a[0]);
  if (u < geneUnitsOf(plan, j)) into.majors(geneUnitFirst(plan, j, u), geneUnitEnd(plan, j, u));
}

/**
 * By genes, a row unit (`grain.js` `rowUnitFirst`): every gene's entries of
 * its pass rows.
 *
 * @param {{orientation: number, n: number, rowUnit: number}} S
 * @param {number} u
 * @param {import('../program.js').UnitRead} into
 */
export function rowUnitReads(S, u, into) {
  if (S.orientation === BY_GENES) into.minors(rowUnitFirst(S, u), rowUnitEnd(S, u));
}
