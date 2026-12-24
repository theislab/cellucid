/**
 * @fileoverview The expression transform: how the values of the mapped
 * expression matrix are shown and analyzed (Session › Data mapping ›
 * Expression values). One setting for the whole app: coloring, legends,
 * filters, highlights by value, the cell card, the agents' reads and the
 * analyses that read genes follow it (tests of counts excepted, below), and
 * so does a copy a person makes of a gene; obs fields never do.
 *
 * Two switches, both off by default (nothing more is read for a simple
 * look), and the total normalizing scales to:
 *
 * - **normalize** — each cell's values scaled to a common total,
 *   `x · L / t` (`t` the cell's total count, its library size:
 *   `data/library-sizes.js`; `L` the target); scanpy
 *   `sc.pp.normalize_total(adata, target_sum=L)`, Seurat
 *   `NormalizeData(scale.factor = L)`.
 * - **log1p** — `ln(1 + x)`, after the normalization when both are on
 *   (scanpy `sc.pp.log1p`; with normalize, Seurat's `LogNormalize`).
 * - **target** — `L`: 10,000 (`FIXED_TARGET`, the default), or the median
 *   of the cells' totals, a number taken once when chosen and frozen with
 *   the cells it was taken over (`{rule: 'median', sum, cells}`,
 *   `app/state/managers/expression-values.js` `medianTarget`). A median
 *   taken again on every change would move with the open cells (a
 *   subsample, the cells genes are read for), so one value would mean
 *   another thing whatever is open; frozen, it does not, and a state put
 *   back onto another subsample keeps its number. The target is held while
 *   normalize is off (the choice survives switching it off and on) and
 *   changes no value then.
 *
 * **Proteins have a setting of their own** (`proteins`): their counts as
 * stored (`raw`, the default), their centered log ratio within each cell
 * (`clr`, `CLR_VALUES`), or their values normalized by dsb (`dsb`). The
 * ratio is `ln(1 + x / g)`, `g` the exponential of the mean of
 * `ln(1 + x)` over the cell's proteins (Seurat `NormalizeData(
 * normalization.method = "CLR", margin = 2)`). A panel holds the few
 * proteins somebody chose, so a cell's total of them says which of them it
 * has, not how deep it was read: they are never normalized to a total. The
 * ratio is a transform like the others, with `g` in the place of the cell's
 * total and 1 of the target (`CLR_TARGET`), so whatever reads a transform
 * reads it. The values of dsb are no transform of a count alone: they are a
 * matrix of their own, computed or stored, which the proteins are then read
 * from (`app/state/managers/expression-values.js`) and shown as it holds them
 * (`DSB_VALUES`). Which setting a matrix takes is said by what its modality
 * measures (`modality-roles.js`: proteins and hashtags).
 *
 * Offered for a matrix of counts only (`DataLayer.matrixHoldsCounts`,
 * the Data mapping's `counts`): a matrix that is not counts is shown as
 * stored, whatever the setting (`effectiveTransform`).
 *
 * A zero stays zero (ln 1 = 0, 0 · f = 0), so a sparse gene stays sparse;
 * a cell whose total is 0 holds only zeros; a cell with no total (not read)
 * has no value (NaN) where it has a count. Values are rounded to float32,
 * as a gene's values are held (scanpy keeps a float32 matrix float32). The
 * arithmetic (each cell's factor, a value in the transform) is
 * `numerics/expression-values.js`, with the app's own logarithm
 * (`numerics/det-math.js`), which every engine computes to the same bits,
 * so a transformed value is one value on every machine and a kernel that
 * reads it reads the same input everywhere. This module keeps the setting,
 * its keys and records, and the arrays the page's callers are given; what is
 * said of them is `expression-words.js`.
 *
 * A cell-level test of counts reads normalized log1p values, and of protein
 * counts their centered log ratio, whatever this setting shows
 * (`testTransform`), and pseudobulk differential expression
 * sums each sample's raw counts and normalizes the samples (TMM + log-CPM,
 * `numerics/linear-models/edger.js`).
 *
 * @module data/expression-transform
 */

import { transformEntriesInto, transformRowsInto } from '../numerics/expression-values.js';
import { countsAntibodies } from './modality-roles.js';
import { allocateTypedArray } from '../utils/large-arrays.js';
import { ContractError } from '../utils/errors.js';

/** The common total each cell is scaled to by default (scanpy `target_sum`, Seurat `scale.factor`). */
export const EXPRESSION_TARGET_SUM = 10_000;

/**
 * The total normalized values are scaled to: the fixed 10,000, or the
 * median of the cells' totals as taken (`sum`, over `cells` cells).
 *
 * @typedef {Readonly<{rule: 'fixed', sum: number, cells: null}> |
 *   Readonly<{rule: 'median', sum: number, cells: number}>} ExpressionTarget
 */

/**
 * What the values of one matrix are in: the setting it takes, a target of
 * the centered log ratio or of dsb for proteins.
 *
 * @typedef {Readonly<{normalize: boolean, log1p: boolean, target: ExpressionTarget|Readonly<{rule: 'clr'|'dsb', sum: 1, cells: null}>}>} ExpressionTransform
 */

/**
 * The setting: the transform the genes take, and the values the proteins
 * are in.
 *
 * @typedef {Readonly<{normalize: boolean, log1p: boolean, target: ExpressionTarget, proteins: ProteinValues}>} ExpressionSetting
 */

/** @typedef {'raw'|'clr'|'dsb'} ProteinValues */

/** The values proteins can be shown in, the default first. @type {readonly ProteinValues[]} */
export const PROTEIN_VALUES = Object.freeze(['raw', 'clr', 'dsb']);

/** The fixed target: 10,000 counts per cell. */
export const FIXED_TARGET = Object.freeze({ rule: 'fixed', sum: EXPRESSION_TARGET_SUM, cells: null });

/** The values as stored: the default. */
export const RAW_VALUES = Object.freeze({ normalize: false, log1p: false, target: FIXED_TARGET });

/** The setting of a dataset just opened: every value as stored. @type {ExpressionSetting} */
export const STORED_SETTING = Object.freeze({ ...RAW_VALUES, proteins: PROTEIN_VALUES[0] });

/** The target of the centered log ratio: each cell's proteins divided by its own `clrSize`. */
const CLR_TARGET = Object.freeze({ rule: 'clr', sum: 1, cells: null });

/** The centered log ratio of a cell's proteins, as a transform. */
export const CLR_VALUES = Object.freeze({ normalize: true, log1p: true, target: CLR_TARGET });

/** A matrix of proteins normalized by dsb: its values as stored, called what they are. */
export const DSB_VALUES = Object.freeze({ normalize: false, log1p: false, target: Object.freeze({ rule: 'dsb', sum: 1, cells: null }) });

/** The values of `PROTEIN_VALUES` a transform shows proteins in. @param {ExpressionTransform} transform @returns {ProteinValues} */
export function proteinValuesOf({ target }) {
  return target.rule === 'clr' || target.rule === 'dsb' ? target.rule : 'raw';
}

const SETTING_KEYS = Object.freeze(['log1p', 'normalize', 'proteins', 'target']);
const TARGET_KEYS = Object.freeze(['cells', 'rule', 'sum']);

const exactKeys = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === keys.join(',');

/**
 * A target checked: exactly the fixed target, or `{rule: 'median', sum,
 * cells}` with `sum` finite and above 0 and `cells` a whole number from 1;
 * frozen. Null when `value` is neither.
 *
 * @param {unknown} value
 * @returns {ExpressionTarget|null}
 */
function targetOf(value) {
  if (!exactKeys(value, TARGET_KEYS)) return null;
  const { rule, sum, cells } = /** @type {{rule: unknown, sum: unknown, cells: unknown}} */ (value);
  if (rule === 'fixed') return sum === EXPRESSION_TARGET_SUM && cells === null ? FIXED_TARGET : null;
  if (rule !== 'median' || typeof sum !== 'number' || !Number.isFinite(sum) || sum <= 0 || !Number.isSafeInteger(cells) || /** @type {number} */ (cells) < 1) {
    return null;
  }
  return Object.freeze({ rule: 'median', sum, cells: /** @type {number} */ (cells) });
}

/**
 * A target checked (`targetOf`), or a TypeError naming `label`.
 *
 * @param {unknown} value
 * @param {string} [label]
 * @returns {ExpressionTarget}
 */
function requireExpressionTarget(value, label = 'An expression target') {
  const target = targetOf(value);
  if (target === null) {
    throw new ContractError('expression-target', `${label} is exactly {rule: 'fixed', sum: ${EXPRESSION_TARGET_SUM}, cells: null} or {rule: 'median', sum: a number above 0, cells: a whole number from 1}`);
  }
  return target;
}

/**
 * The median target of `sum` over `cells` cells, checked.
 *
 * @param {number} sum
 * @param {number} cells
 * @returns {ExpressionTarget}
 */
export function medianTargetOf(sum, cells) {
  return requireExpressionTarget({ rule: 'median', sum, cells }, 'A median target');
}

/**
 * A setting checked: exactly `{normalize, log1p, target, proteins}`, the
 * switches booleans, the target one `requireExpressionTarget` takes and
 * `proteins` one of `PROTEIN_VALUES`; frozen.
 *
 * @param {unknown} value
 * @param {string} [label]
 * @returns {ExpressionSetting}
 */
export function requireExpressionSetting(value, label = 'An expression setting') {
  if (
    !exactKeys(value, SETTING_KEYS) ||
    typeof (/** @type {any} */ (value)).normalize !== 'boolean' || typeof (/** @type {any} */ (value)).log1p !== 'boolean' ||
    !PROTEIN_VALUES.includes(/** @type {any} */ (value).proteins)
  ) {
    throw new ContractError('expression-transform', `${label} is exactly {normalize: boolean, log1p: boolean, target, proteins: ${PROTEIN_VALUES.map(each => `'${each}'`).join(' or ')}}`);
  }
  const { normalize, log1p, proteins } = /** @type {ExpressionSetting} */ (value);
  const target = requireExpressionTarget(/** @type {any} */ (value).target, `${label}'s target`);
  return !normalize && !log1p && target === FIXED_TARGET && proteins === STORED_SETTING.proteins
    ? STORED_SETTING
    : Object.freeze({ normalize, log1p, target, proteins });
}

/** Whether `setting` leaves every matrix's values as stored. */
export function isStoredSetting(setting) {
  return isRawValues(setting) && setting.proteins === STORED_SETTING.proteins;
}

/** Whether `transform` leaves the values as stored (the target held changes no value then). */
export function isRawValues(transform) {
  return transform.normalize === false && transform.log1p === false;
}

/**
 * The transform a matrix of `modality` takes of `setting`: the genes' or the
 * proteins' part of it when the matrix holds counts, else the values as
 * stored.
 *
 * @param {ExpressionSetting} setting
 * @param {{holdsCounts: boolean, modality: string|null}} matrix - `modality`: null for a dataset of one feature space
 * @returns {ExpressionTransform}
 */
export function effectiveTransform(setting, { holdsCounts, modality }) {
  if (!holdsCounts) return RAW_VALUES;
  if (countsAntibodies(modality)) return setting.proteins === 'clr' ? CLR_VALUES : RAW_VALUES;
  const { normalize, log1p, target } = setting;
  return !normalize && !log1p && target === FIXED_TARGET ? RAW_VALUES : Object.freeze({ normalize, log1p, target });
}

/**
 * The transform a cell-level test computes from (Marker genes, Differential
 * expression of cells, the dot plot, a gene signature's scores): on a matrix
 * the transform applies to (counts, not log1p already: `holdsCounts`),
 * normalized and log1p whatever `setting` (the one asked) shows, as scanpy's, Seurat's and the
 * best-practices tests read counts; to `setting`'s target (10,000 unless
 * the person chose the median, held while normalize is off), the target a
 * Compute method normalizing counts takes too (`compute/resolve.js`). The
 * proteins' counts are tested as their centered log ratio. A
 * matrix that is not counts is tested as stored. A test's fold change is
 * then of means of normalized values, never of raw counts.
 *
 * @param {ExpressionSetting} setting
 * @param {{holdsCounts: boolean, modality: string|null}} matrix
 * @returns {ExpressionTransform}
 */
export function testTransform(setting, { holdsCounts, modality }) {
  if (!holdsCounts) return RAW_VALUES;
  if (countsAntibodies(modality)) return CLR_VALUES;
  return Object.freeze({ normalize: true, log1p: true, target: setting.target });
}

/**
 * Whether two settings are the same, the target held while not
 * normalized included (`transformKey` compares the values they give).
 *
 * @param {ExpressionSetting} a
 * @param {ExpressionSetting} b
 */
export function sameSetting(a, b) {
  return a.normalize === b.normalize && a.log1p === b.log1p && a.proteins === b.proteins &&
    a.target.rule === b.target.rule && a.target.sum === b.target.sum && a.target.cells === b.target.cells;
}

/**
 * One word for the values a transform gives, the key caches and results
 * keep them by: `raw`, `log1p`, `normalized`, `normalized-log1p` at 10,000;
 * `normalized@<sum>`, `normalized-log1p@<sum>` at any other total (two
 * medians are two sets of values; a median of exactly 10,000 gives the
 * fixed target's values, so it has its key); `clr` the centered log ratio
 * of proteins, `dsb` those of a matrix of dsb's. The target is not in the key
 * when not normalized: it changes no value then.
 */
export function transformKey(transform) {
  if (transform.target?.rule === 'clr' || transform.target?.rule === 'dsb') return transform.target.rule;
  if (!transform.normalize) return transform.log1p ? 'log1p' : 'raw';
  const base = transform.log1p ? 'normalized-log1p' : 'normalized';
  return transform.target.sum === EXPRESSION_TARGET_SUM ? base : `${base}@${String(transform.target.sum)}`;
}

const KEY = /^(raw|log1p|normalized|normalized-log1p)(?:@(.+))?$/;

/**
 * The values a key (`transformKey`) names: `{normalize, log1p, median, clr,
 * dsb}` (`median` the total of a target other than 10,000, else null; `clr`
 * for the centered log ratio, `dsb` for values by dsb); null for text that is
 * not a key.
 *
 * @param {unknown} key
 * @returns {{normalize: boolean, log1p: boolean, median: number|null, clr: boolean, dsb: boolean}|null}
 */
export function keyParts(key) {
  if (key === 'clr' || key === 'dsb') return { normalize: key === 'clr', log1p: key === 'clr', median: null, clr: key === 'clr', dsb: key === 'dsb' };
  const match = typeof key === 'string' ? KEY.exec(key) : null;
  if (match === null) return null;
  const normalize = match[1].startsWith('normalized');
  const log1p = match[1].endsWith('log1p');
  if (match[2] === undefined) return { normalize, log1p, median: null, clr: false, dsb: false };
  const sum = Number(match[2]);
  if (!normalize || !Number.isFinite(sum) || sum <= 0 || String(sum) !== match[2] || sum === EXPRESSION_TARGET_SUM) return null;
  return { normalize, log1p, median: sum, clr: false, dsb: false };
}

// ============================================================================
// Values (the arithmetic is `numerics/expression-values.js`; here the
// arrays are allocated through the memory model, and the forms a gene
// comes in are told apart)
// ============================================================================

/** Whether `column` is a gene's non-zero entries `{length, indices, values}`. */
function isEntries(column) {
  return column !== null && typeof column === 'object' && !ArrayBuffer.isView(column) && !Array.isArray(column) &&
    Number.isSafeInteger(column.length) && column.indices instanceof Uint32Array && ArrayBuffer.isView(column.values);
}

/**
 * A gene transformed, in the form it came in: a dense column (one value a
 * position) as a new Float32Array, a gene's non-zero entries
 * `{length, indices, values}` as new entries with the same indices (the
 * input is never written: it may be shared). Position `p` is scaled by
 * `factors[p]` (null: not normalized).
 *
 * @template {ArrayLike<number>|{length: number, indices: Uint32Array, values: ArrayLike<number>}} T
 * @param {T} column
 * @param {Float32Array|null} factors
 * @param {boolean} log1p
 * @returns {T}
 */
export function transformColumn(column, factors, log1p) {
  if (isEntries(column)) {
    const { indices, values } = column;
    const out = allocateTypedArray(Float32Array, values.length, 'A transformed gene');
    return { length: column.length, indices, values: transformEntriesInto(values, indices, factors, log1p, out) };
  }
  if (!ArrayBuffer.isView(column) && !Array.isArray(column)) {
    throw new ContractError('transformed-gene-values', 'A transformed gene is a numeric array or its entries {length, indices, values}');
  }
  return transformRows(column, 0, factors, log1p);
}

/**
 * Rows `[from, from + rows.length)` of a gene transformed (a gene read for
 * more cells: `factors` are of every position, the rows' from `from`).
 *
 * @param {ArrayLike<number>} rows
 * @param {number} from
 * @param {Float32Array|null} factors
 * @param {boolean} log1p
 * @returns {Float32Array}
 */
export function transformRows(rows, from, factors, log1p) {
  const out = allocateTypedArray(Float32Array, rows.length, 'A transformed gene');
  return transformRowsInto(rows, from, factors, log1p, out);
}

/**
 * A block of genes read in a cell subset (`{pointers, positions|cellIndex,
 * values}`, `data/gene-delivery.js`), its values transformed by position
 * (`factors[p]`: the factor of the subset's `p`-th cell).
 *
 * @param {{values: Float32Array, positions?: ArrayLike<number>, cellIndex?: ArrayLike<number>}} block
 * @param {Float32Array|null} factors
 * @param {boolean} log1p
 */
export function transformBlock(block, factors, log1p) {
  const out = allocateTypedArray(Float32Array, block.values.length, 'A transformed gene');
  return { ...block, values: transformEntriesInto(block.values, block.positions ?? block.cellIndex, factors, log1p, out) };
}

/**
 * The factors of a cell subset, by position (`factors[cells[p]]`).
 *
 * @param {Float32Array} factors
 * @param {ArrayLike<number>} cells
 * @returns {Float32Array}
 */
export function factorsOfCells(factors, cells) {
  const out = allocateTypedArray(Float32Array, cells.length, 'The factors of a cell subset');
  for (let p = 0; p < cells.length; p++) out[p] = factors[cells[p]];
  return out;
}

// ============================================================================
// What a result keeps
// ============================================================================

/**
 * What a result keeps of the values it computed from: the transform, the
 * target normalized to and where the cells' totals came from when
 * normalized (`library-sizes.js` `source`, in words, and `field`, the obs
 * column they were read from; null when summed over the matrix, as scanpy's
 * `normalize_total` sums it). A centered log ratio says what each cell was
 * divided by in the same places. Proteins normalized by dsb are stored so, and
 * said to be by their target. Null: any other values as stored.
 *
 * @param {ExpressionTransform} transform
 * @param {{source: string, field: string|null}|null} sizes - The cells' totals (normalized only)
 * @returns {ValuesRecord|null}
 */
export function valuesRecord(transform, sizes) {
  if (transform.target?.rule === 'dsb') return { normalize: false, log1p: false, totals: null, field: null, target: { ...DSB_VALUES.target } };
  if (isRawValues(transform)) return null;
  if (!transform.normalize) return { normalize: false, log1p: transform.log1p, totals: null, field: null, target: null };
  if (typeof sizes?.source !== 'string' || !(sizes.field === null || typeof sizes.field === 'string')) {
    throw new ContractError('normalized-totals-source', 'Normalized values name where the cells\' totals came from');
  }
  const { rule, sum, cells } = transform.target;
  return { normalize: true, log1p: transform.log1p, totals: sizes.source, field: sizes.field, target: { rule, sum, cells } };
}

/**
 * @typedef {{normalize: boolean, log1p: boolean, totals: string|null, field: string|null,
 *   target: {rule: 'fixed'|'median'|'clr'|'dsb', sum: number, cells: number|null}|null}} ValuesRecord
 */

/** Whether a record's `{normalize, log1p, target}` is of a normalization the app makes. */
function isNormalization({ log1p, target }) {
  return targetOf(target) !== null || (log1p === true && exactKeys(target, TARGET_KEYS) && target.rule === 'clr' && target.sum === 1 && target.cells === null);
}

/** Whether a record is of proteins normalized by dsb, as their matrix holds them. */
function isDsbRecord({ normalize, log1p, totals, field, target }) {
  return normalize === false && log1p === false && totals === null && field === null &&
    exactKeys(target, TARGET_KEYS) && target.rule === 'dsb' && target.sum === 1 && target.cells === null;
}

/** Whether a saved result's values record is one `valuesRecord` made, or null. */
export function isValuesRecord(record) {
  return record === null || (exactKeys(record, ['field', 'log1p', 'normalize', 'target', 'totals']) && isDsbRecord(record)) || (
    exactKeys(record, ['field', 'log1p', 'normalize', 'target', 'totals']) &&
    typeof record.normalize === 'boolean' && typeof record.log1p === 'boolean' &&
    (record.normalize || record.log1p) &&
    (record.normalize
      ? typeof record.totals === 'string' && record.totals.length > 0 && isNormalization(record)
        && (record.field === null || (typeof record.field === 'string' && record.field.length > 0))
      : record.totals === null && record.field === null && record.target === null)
  );
}
