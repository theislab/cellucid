/**
 * @fileoverview The expression transform: how the values of the mapped
 * expression matrix are shown and analyzed (Session › Data mapping ›
 * Expression values). One setting for the whole app: coloring, legends,
 * filters, highlights by value, the cell card, the agents' reads and every
 * analysis that reads genes follow it; obs fields never do, and a gene field
 * made in the app (a copy) keeps the values it was made with.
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
 * its keys, words and records, and the arrays the page's callers are given.
 *
 * Pseudobulk differential expression is the one exception: it sums each
 * sample's raw counts and normalizes the samples (TMM + log-CPM,
 * `app/analysis/stats/edger-normalization.js`), whatever this setting.
 *
 * @module data/expression-transform
 */

import { transformEntriesInto, transformRowsInto } from '../numerics/expression-values.js';
import { formatCount, formatCountOf } from '../utils/format-units.js';
import { allocateTypedArray } from '../utils/large-arrays.js';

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
 * @typedef {Readonly<{normalize: boolean, log1p: boolean, target: ExpressionTarget}>} ExpressionTransform
 */

/** The fixed target: 10,000 counts per cell. */
export const FIXED_TARGET = Object.freeze({ rule: 'fixed', sum: EXPRESSION_TARGET_SUM, cells: null });

/** The values as stored: the default. */
export const RAW_VALUES = Object.freeze({ normalize: false, log1p: false, target: FIXED_TARGET });

const TRANSFORM_KEYS = Object.freeze(['log1p', 'normalize', 'target']);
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
    throw new TypeError(`${label} is exactly {rule: 'fixed', sum: ${EXPRESSION_TARGET_SUM}, cells: null} or {rule: 'median', sum: a number above 0, cells: a whole number from 1}`);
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
 * A transform checked: exactly `{normalize, log1p, target}`, the switches
 * booleans and the target one `requireExpressionTarget` takes; frozen.
 *
 * @param {unknown} value
 * @param {string} [label]
 * @returns {ExpressionTransform}
 */
export function requireExpressionTransform(value, label = 'An expression transform') {
  if (
    !exactKeys(value, TRANSFORM_KEYS) ||
    typeof (/** @type {any} */ (value)).normalize !== 'boolean' || typeof (/** @type {any} */ (value)).log1p !== 'boolean'
  ) {
    throw new TypeError(`${label} is exactly {normalize: boolean, log1p: boolean, target}`);
  }
  const { normalize, log1p } = /** @type {{normalize: boolean, log1p: boolean}} */ (value);
  const target = requireExpressionTarget(/** @type {any} */ (value).target, `${label}'s target`);
  return !normalize && !log1p && target === FIXED_TARGET
    ? RAW_VALUES
    : Object.freeze({ normalize, log1p, target });
}

/** Whether `transform` leaves the values as stored (the target held changes no value then). */
export function isRawValues(transform) {
  return transform.normalize === false && transform.log1p === false;
}

/**
 * The transform that applies to a matrix: `transform` when it holds counts,
 * else the values as stored.
 *
 * @param {ExpressionTransform} transform
 * @param {boolean} holdsCounts
 * @returns {ExpressionTransform}
 */
export function effectiveTransform(transform, holdsCounts) {
  return holdsCounts ? transform : RAW_VALUES;
}

/**
 * Whether two transforms are the same setting, the target held while not
 * normalized included (`transformKey` compares the values they give).
 *
 * @param {ExpressionTransform} a
 * @param {ExpressionTransform} b
 */
export function sameTransform(a, b) {
  return a.normalize === b.normalize && a.log1p === b.log1p &&
    a.target.rule === b.target.rule && a.target.sum === b.target.sum && a.target.cells === b.target.cells;
}

/**
 * One word for the values a transform gives, the key caches and results
 * keep them by: `raw`, `log1p`, `normalized`, `normalized-log1p` at 10,000;
 * `normalized@<sum>`, `normalized-log1p@<sum>` at any other total (two
 * medians are two sets of values; a median of exactly 10,000 gives the
 * fixed target's values, so it has its key). The target is not in the key
 * when not normalized: it changes no value then.
 */
export function transformKey(transform) {
  if (!transform.normalize) return transform.log1p ? 'log1p' : 'raw';
  const base = transform.log1p ? 'normalized-log1p' : 'normalized';
  return transform.target.sum === EXPRESSION_TARGET_SUM ? base : `${base}@${String(transform.target.sum)}`;
}

const KEY = /^(raw|log1p|normalized|normalized-log1p)(?:@(.+))?$/;

/**
 * The values a key (`transformKey`) names: `{normalize, log1p, median}`
 * (`median` the total of a target other than 10,000, else null); null for
 * text that is not a key.
 *
 * @param {unknown} key
 * @returns {{normalize: boolean, log1p: boolean, median: number|null}|null}
 */
function keyParts(key) {
  const match = typeof key === 'string' ? KEY.exec(key) : null;
  if (match === null) return null;
  const normalize = match[1].startsWith('normalized');
  const log1p = match[1].endsWith('log1p');
  if (match[2] === undefined) return { normalize, log1p, median: null };
  const sum = Number(match[2]);
  if (!normalize || !Number.isFinite(sum) || sum <= 0 || String(sum) !== match[2] || sum === EXPRESSION_TARGET_SUM) return null;
  return { normalize, log1p, median: sum };
}

/**
 * A target's total as a person reads it, exactly the number used: grouped
 * thousands and every decimal it has ("10,000", "2,471.5").
 *
 * @param {number} sum
 */
export function targetSumWords(sum) {
  const text = String(sum);
  if (!Number.isFinite(sum) || sum < 0 || text.includes('e')) return text;
  const dot = text.indexOf('.');
  return dot < 0 ? formatCount(sum) : `${formatCount(Number(text.slice(0, dot)))}${text.slice(dot)}`;
}

/**
 * The words of the values `{normalize, log1p, median}` give (`transformWords`, `transformKeyWords`); `withheld`:
 * a median without its sum ("Normalized to the median · log1p").
 */
function valuesWords({ normalize, log1p, median }, withheld = false) {
  if (!normalize) return log1p ? 'log1p' : 'Raw values';
  const scaled = median === null ? 'Normalized' : `Normalized to the median${withheld ? '' : ` (${targetSumWords(median)})`}`;
  return log1p ? `${scaled} · log1p` : scaled;
}

/**
 * A transform in a person's words: "Raw values", "Normalized", "log1p",
 * "Normalized · log1p", "Normalized to the median (2,471.5) · log1p".
 */
export function transformWords(transform) {
  const median = transform.normalize && transform.target.rule === 'median' ? transform.target.sum : null;
  return valuesWords({ normalize: transform.normalize, log1p: transform.log1p, median });
}

/**
 * A transform in the fewest words: `transformWords` without the target
 * ("Normalized · log1p" for either target), of a known length, for a status
 * line that fits the narrowest panel; the target is said in its detail.
 */
export function transformShortWords(transform) {
  return valuesWords({ normalize: transform.normalize, log1p: transform.log1p, median: null });
}

/**
 * The words of the values a key (`transformKey`) names, as `transformWords`
 * says them; null for text that is not a key (what a result's provenance
 * keeps of its values is a key, `result-provenance.js`). `withheld`: said
 * for an agent while the dataset is set to names and summaries only, a
 * median without its sum (one cell's total, `app/agent/bridge/data-guard.js`).
 *
 * @param {unknown} key
 * @param {{withheld?: boolean}} [options]
 * @returns {string|null}
 */
export function transformKeyWords(key, { withheld = false } = {}) {
  const parts = keyParts(key);
  return parts === null ? null : valuesWords(parts, withheld);
}

/**
 * The units a legend or an axis names values in: `norm.`, `log1p`,
 * `log1p(norm.)`; null for the values as stored.
 */
export function transformUnits(transform) {
  if (transform.normalize) return transform.log1p ? 'log1p(norm.)' : 'norm.';
  return transform.log1p ? 'log1p' : null;
}

/**
 * The one name of a gene's values wherever they are shown, plotted or
 * exported: `label` with the units of the values it names when they are not
 * as stored ("Ins1 · log1p(norm.)", "Mean expression · norm."), else `label`
 * itself. `values` are what the values are in: a transform
 * (`{normalize, log1p}`, the setting shown), a result's record
 * (`valuesRecord`: what the run computed from, so a result keeps its own
 * units whatever the setting is now), or null (as stored: an obs field, a
 * gene made in the app, a matrix the transform does not apply to).
 *
 * Every label of gene values goes through here (the legend, the figure
 * legend, the cell card, Detailed, Correlation, the dot plot, the marker
 * heatmap, the CSV files): `tests/gene-value-labels-contract.test.mjs`.
 *
 * @param {string} label - A gene's name, or what a value of genes is ("Mean expression")
 * @param {{normalize: boolean, log1p: boolean}|null} values
 * @returns {string}
 */
export function geneValueLabel(label, values) {
  if (typeof label !== 'string' || label.length === 0) throw new TypeError('A gene value label names its values');
  if (values === null) return label;
  if (typeof values !== 'object' || typeof values.normalize !== 'boolean' || typeof values.log1p !== 'boolean') {
    throw new TypeError('A gene value label takes a transform {normalize, log1p}, a values record, or null');
  }
  const units = transformUnits(values);
  return units === null ? label : `${label} · ${units}`;
}

/**
 * The per-cell formula: `ln(1 + x · 10,000 / cell total)`,
 * `x · 2,471.5 / cell total` (the target's total), `ln(1 + x)`, `x`;
 * `withheld`: a median without its sum, `x · the median total / cell total`.
 *
 * @param {{normalize: boolean, log1p: boolean, target: {rule?: string, sum: number}|null}} transform - A transform, or a values record
 * @param {{withheld?: boolean}} [options]
 */
export function transformFormula(transform, { withheld = false } = {}) {
  const target = /** @type {{rule?: string, sum: number}} */ (transform.target);
  const total = withheld && target?.rule === 'median' ? 'the median total' : transform.normalize ? targetSumWords(target.sum) : null;
  const scaled = transform.normalize ? `x · ${total} / cell total` : 'x';
  return transform.log1p ? `ln(1 + ${scaled})` : scaled;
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
    throw new TypeError('A transformed gene is a numeric array or its entries {length, indices, values}');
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
 * normalized (`library-sizes.js` `source`). Null: the values as stored.
 *
 * @param {ExpressionTransform} transform
 * @param {{source: string}|null} sizes - The cells' totals (normalized only)
 * @returns {ValuesRecord|null}
 */
export function valuesRecord(transform, sizes) {
  if (isRawValues(transform)) return null;
  if (!transform.normalize) return { normalize: false, log1p: transform.log1p, totals: null, target: null };
  if (sizes === null || typeof sizes?.source !== 'string') {
    throw new TypeError('Normalized values name where the cells\' totals came from');
  }
  const { rule, sum, cells } = transform.target;
  return { normalize: true, log1p: transform.log1p, totals: sizes.source, target: { rule, sum, cells } };
}

/**
 * @typedef {{normalize: boolean, log1p: boolean, totals: string|null,
 *   target: {rule: 'fixed'|'median', sum: number, cells: number|null}|null}} ValuesRecord
 */

/** Whether a saved result's values record is one `valuesRecord` made, or null. */
export function isValuesRecord(record) {
  return record === null || (
    exactKeys(record, ['log1p', 'normalize', 'target', 'totals']) &&
    typeof record.normalize === 'boolean' && typeof record.log1p === 'boolean' &&
    (record.normalize || record.log1p) &&
    (record.normalize
      ? typeof record.totals === 'string' && record.totals.length > 0 && targetOf(record.target) !== null
      : record.totals === null && record.target === null)
  );
}

/**
 * A result's values in words, as its `about` and Statistics say them: the
 * formula with the total used, where the cells' totals came from, and for
 * a median the cells it was taken over. `withheld`: said for an agent while
 * the dataset is set to names and summaries only, a median without its sum
 * (one cell's total, `app/agent/bridge/data-guard.js`); its cells stay.
 *
 * @param {ValuesRecord|null} record - `valuesRecord`
 * @param {{counts?: boolean, withheld?: boolean}} [options] - `counts`: the matrix holds counts
 * @returns {string}
 */
export function describeValues(record, { counts = false, withheld = false } = {}) {
  if (record === null) return counts ? 'raw counts as stored, not normalized' : 'values as stored';
  const formula = transformFormula(record, { withheld });
  if (!record.normalize) return formula;
  if (record.target?.rule !== 'median') return `${formula}, cell totals from ${record.totals}`;
  const cells = formatCountOf(/** @type {number} */ (record.target.cells), 'cell');
  return `${formula}, cell totals from ${record.totals}, ${withheld ? `the median total taken over ${cells}` : `${targetSumWords(record.target.sum)} the median total of ${cells}`}`;
}
