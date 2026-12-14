/**
 * @fileoverview The `expression` state domain: the expression values the
 * genes are shown and analyzed in (Session › Data mapping › Expression
 * values, `data/expression-transform.js`).
 *
 * Value: `{normalize, log1p, target}`, the transform asked (both switches
 * false: the values as stored, the default) and the total normalizing
 * scales to (`{rule: 'fixed', sum: 10000, cells: null}`, the default, or a
 * median `{rule: 'median', sum, cells}` taken once and frozen). A matrix
 * that does not take it (not counts, or `log1p` already) shows its values
 * as stored while the value is kept (`DataState.expressionTransformOffer`).
 * A session or history without it holds the values as stored.
 *
 * Restored right after the data mapping (`app/actions/domains.js`): the
 * matrix the mapping names is the one it applies to, and the views,
 * colors and filters restored after it read the genes in its values. A
 * mapping restored with these values beside it shows its matrix in them at
 * once (`mapping.js`), so a matrix is never summed for values the restore
 * does not end on. Restoring a normalized value reads the cells' totals
 * first (an obs column, else every gene once), asked for as heavy work by
 * the restoring action's `heavy`. A restore puts the saved median back as
 * its number, onto any subsample: only choosing the median again takes it
 * anew. A saved state without the field means the values as stored
 * (`absent`).
 *
 * **The part a computation reads** (`partRead`, `part`): a Compute step
 * whose values normalize reads only the target, the number it scales each
 * cell to (Compute normalizes to the target whatever the switches show). So
 * turning normalize or log1p on or off leaves it up to date, and another
 * target makes it out of date. A Compute step on the cells the view in
 * focus shows while a gene's range filter hides cells reads the values that
 * gene is shown in as well, the whole value: a switch turned moves the
 * cells the range keeps (`app/compute/resolve.js` records the domain as read
 * only in these two cases). A highlight of the visible cells reads it only
 * where a gene's values decide what it took (`expressionPartRead`). Every
 * other step that reads the domain reads it whole.
 *
 * @module app/state/domains/expression
 */

import {
  EXPRESSION_TARGET_SUM, FIXED_TARGET, RAW_VALUES, isRawValues, requireExpressionTransform, sameTransform, targetSumWords, transformWords,
} from '../../../data/expression-transform.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { tookVisibleCells, visibleCellsByGene } from '../../actions/definitions/params.js';

/**
 * The action types of the Compute methods begin with this
 * (`app/compute/methods/define-method.js` `actionTypeOf`; held to it by
 * `tests/expression-transform.test.mjs`).
 */
const COMPUTE_ACTION = 'compute.';

/**
 * Whether a step is a computation's (`compute.<method>`), whose values are
 * the matrix's as its source stores them, normalized to the target alone.
 * @param {string|null} type
 */
export function isComputationStep(type) {
  return typeof type === 'string' && type.startsWith(COMPUTE_ACTION);
}

/**
 * Which part of the expression value a step read:
 * - a computation's step: the target, unless it took the visible cells while
 *   a gene's range filter hid cells (`params.js` `visibleCellsByGene`): then
 *   the whole value, which the gene's values are shown in;
 * - a step that says nothing it followed of the data mapping and took the
 *   visible cells (a highlight of them): the whole value when a gene's values
 *   decide what it took (a gene its parameters name, or a gene's range
 *   filter), else none of it (`{part: 'none'}`);
 * - any other: undefined, the whole value.
 * @param {{type: string|null, outcome?: {followed?: unknown}|null, found: (domain: string) => any, genes?: string[]}} of
 */
export function expressionPartRead(of) {
  if (isComputationStep(of.type)) return visibleCellsByGene(of.found) ? undefined : { part: 'target' };
  if (typeof of.outcome?.followed === 'string' || !tookVisibleCells(of.found)) return undefined;
  return (of.genes ?? []).length > 0 || visibleCellsByGene(of.found) ? undefined : { part: 'none' };
}

/**
 * That part of an expression value: the target's total (undefined for no
 * value), or nothing (`none`: null, whatever the value).
 * @param {{target?: {sum: number}}|null|undefined} value
 * @param {{part: 'target'|'none'}} which
 */
export function expressionPart(value, which) {
  if (which.part === 'none') return null;
  if (which.part !== 'target') throw new RangeError(`The expression values have no part '${String(which.part)}'.`);
  return value?.target?.sum;
}

/**
 * A transform in the words of the history, its line of the expression
 * domain (a step's details) and a step's sentence: "normalized to the median (2,471.5, of
 * 40,000 cells) · log1p", "normalized to 10,000 · log1p", "log1p", "raw
 * values", and a median kept while the values are not normalized "raw
 * values, to be normalized to the median (2,471.5, of 40,000 cells)". The
 * total is the number every value is scaled to (`targetSumWords`, exactly);
 * a median's sum withheld (null: the data guard's, a median is one cell's
 * total) leaves its cells: "normalized to the median (of 40,000 cells)".
 *
 * @param {{normalize: boolean, log1p: boolean, target: {rule: string, sum: number|null, cells: number|null}}} transform
 */
export function transformLineWords(transform) {
  const { normalize, log1p, target } = transform;
  const known = [typeof target.sum === 'number' ? targetSumWords(target.sum) : null, typeof target.cells === 'number' ? `of ${formatCountOf(target.cells, 'cell')}` : null]
    .filter(part => part !== null);
  const total = target.rule === 'median' ? `the median${known.length === 0 ? '' : ` (${known.join(', ')})`}` : targetSumWords(EXPRESSION_TARGET_SUM);
  if (normalize) return `normalized to ${total}${log1p ? ' · log1p' : ''}`;
  // Not normalized, the target changes no value; a median taken is kept, and said, for when the values are.
  const switches = transformWords({ normalize, log1p, target: FIXED_TARGET }).toLowerCase();
  return target.rule === 'median' ? `${switches}, to be normalized to ${total}` : switches;
}

/** `transform` with a median's sum withheld (null), as `transformLineWords` says it without the number. */
function withoutMedianSum(transform) {
  return transform.target.rule === 'median' ? { ...transform, target: { ...transform.target, sum: null } } : transform;
}

/**
 * What `expression.transform.set` answers of the value it set: the
 * switches, the target's rule, and for a median its sum and cells
 * (`target_sum`, `target_cells`: the number every value is scaled to); and
 * what the matrix shows of it (`shown`, in words). The data guard withholds
 * a median's sum and the words that say it from an agent under names and
 * summaries only (`app/agent/bridge/data-guard.js`).
 *
 * @param {import('../../../data/expression-transform.js').ExpressionTransform} value - The value set
 * @param {import('../../../data/expression-transform.js').ExpressionTransform} shown - What the mapped matrix shows of it
 */
export function transformOutcome(value, shown) {
  const { normalize, log1p, target } = value;
  return {
    normalize, log1p, target: target.rule,
    ...(target.rule === 'median' ? { target_sum: target.sum, target_cells: target.cells } : {}),
    shown: transformWords(shown).toLowerCase(),
  };
}

/**
 * The value an outcome of `expression.transform.set` names
 * (`transformOutcome`), its median's sum null where it is withheld; null
 * for an outcome that names none (a step of an older version, nothing
 * changed).
 *
 * @param {Record<string, unknown>|null|undefined} outcome
 */
export function transformOfOutcome(outcome) {
  if (typeof outcome?.normalize !== 'boolean' || typeof outcome.log1p !== 'boolean' || !['fixed', 'median'].includes(/** @type {string} */ (outcome.target))) return null;
  const target = outcome.target === 'median'
    ? { rule: 'median', sum: typeof outcome.target_sum === 'number' ? outcome.target_sum : null, cells: typeof outcome.target_cells === 'number' ? outcome.target_cells : null }
    : FIXED_TARGET;
  return { normalize: outcome.normalize, log1p: outcome.log1p, target };
}

/**
 * @param {{state: object, refreshUi: () => void}} options
 */
export function createExpressionDomain({ state, refreshUi }) {
  return {
    partRead: expressionPartRead,
    part: expressionPart,
    capture() {
      const asked = state.getExpressionTransform?.() ?? RAW_VALUES;
      const { rule, sum, cells } = asked.target;
      return { normalize: asked.normalize, log1p: asked.log1p, target: { rule, sum, cells } };
    },
    // A saved state without the field means the values as stored:
    // restored onto an open dataset, it puts them back (`history.js` `readSaved`).
    absent() {
      const { rule, sum, cells } = RAW_VALUES.target;
      return { normalize: false, log1p: false, target: { rule, sum, cells } };
    },
    // `heavy`: the running action's `ctx.heavy` (an agent's history move or
    // saved state opened): asked before the cells' totals are summed.
    async restore(value, { signal = null, heavy = null } = {}) {
      const asked = requireExpressionTransform(value, 'The expression values to restore');
      if (sameTransform(asked, state.getExpressionTransform())) return;
      await state.setExpressionTransform(asked, { signal, heavy });
      refreshUi();
    },
    // `withheld`: said for an agent while the dataset is set to names and summaries only, a median without its sum
    // (one cell's total, `app/agent/bridge/data-guard.js`); its cells stay.
    describe(a, b, { withheld = false } = {}) {
      const said = value => transformLineWords(withheld ? withoutMedianSum(value) : value);
      const before = requireExpressionTransform(a);
      const after = requireExpressionTransform(b);
      return [`Expression values: ${said(after)}${isRawValues(before) ? '' : ` (was ${said(before)})`}`];
    },
  };
}
