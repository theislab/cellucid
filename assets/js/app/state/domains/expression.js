/**
 * @fileoverview The `expression` state domain: the expression values the
 * genes are shown and analyzed in (Session › Data mapping › Expression
 * values, `data/expression-transform.js`).
 *
 * Value: `{normalize, log1p, target, proteins}`, the genes' transform (both
 * switches false: the values as stored, the default), the total normalizing
 * scales to (`{rule: 'fixed', sum: 10000, cells: null}`, the default, or a
 * median `{rule: 'median', sum, cells}` taken once and frozen) and the values
 * of the proteins (`'raw'`, the default, `'clr'` or `'dsb'`). A matrix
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
 * only in these two cases). An analysis reads the part its options read genes
 * in (`analysis.js` `genesValuesRead`): the target for one that tests counts
 * normalized and log1p whatever is shown (Marker genes, Dot plot), nothing
 * for one that reads them as stored or reads no gene (replicates,
 * Composition), the genes' part or the proteins' for one that reads them as
 * shown (Correlation), by the modality of each gene it chose (the mapped
 * one's, or a feature of another: `prot:CD3`), the whole value for one of
 * each, and the whole value for any on
 * visible cells that a gene's range decides. A computation or a test on
 * proteins reads none of it: their counts are read as their centered log
 * ratio whatever is shown. A
 * highlight of the visible cells reads it only
 * where a gene's values decide what it took (`expressionPartRead`). Every
 * other step that reads the domain reads it whole.
 *
 * @module app/state/domains/expression
 */

import { EXPRESSION_TARGET_SUM, FIXED_TARGET, PROTEIN_VALUES, STORED_SETTING, isStoredSetting, requireExpressionSetting, sameSetting } from '../../../data/expression-transform.js';
import { PROTEIN_WORDS, targetSumWords, transformWords } from '../../../data/expression-words.js';
import { countsAntibodies, roleOfFeature } from '../../../data/modality-roles.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { followsVisibleCells, visibleCellsByGene } from '../../actions/definitions/params.js';
import { genesChosen, genesValuesRead } from './analysis.js';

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
 * - a computation's step: the target;
 * - an analysis's step, by the values its options read genes in
 *   (`genesValuesRead`): the target for a test's, none of it for values as
 *   stored, no gene or a test of proteins, and for values as shown the
 *   part of the modality of the genes it chose (`genesChosen`: `genes`,
 *   `proteins`), the whole value for both;
 * - a step that says nothing it followed of the data mapping and follows the
 *   visible cells (a highlight of them): the whole value when a gene's values
 *   decide what it took (a gene its parameters name, or a gene's range
 *   filter, `params.js` `visibleCellsByGene`), else none of it
 *   (`{part: 'none'}`);
 * - any other: undefined, the whole value.
 * @param {{type: string|null, params?: any, outcome?: {followed?: unknown}|null, found: (domain: string) => any, left?: (domain: string) => any, genes?: string[], captures: readonly string[]}} of
 */
export function expressionPartRead(of) {
  if (isComputationStep(of.type)) return { part: 'target' };
  const values = genesValuesRead(of);
  if (values !== undefined) {
    const proteins = countsAntibodies(of.found('mapping')?.modality ?? null);
    if (values === 'shown') {
      const kinds = new Set(genesChosen(of).map(name => (roleOfFeature(name) === null ? proteins : roleOfFeature(name) !== 'genes')));
      return kinds.size > 1 ? undefined : { part: kinds.has(true) ? 'proteins' : 'genes' };
    }
    return { part: values === 'test' && !proteins ? 'target' : 'none' };
  }
  if (typeof of.outcome?.followed === 'string' || !followsVisibleCells(of)) return undefined;
  return (of.genes ?? []).length > 0 || visibleCellsByGene(of) ? undefined : { part: 'none' };
}

/**
 * That part of an expression value: the target's total, the genes'
 * transform or the proteins' values (each undefined for no value), or
 * nothing (`none`: null, whatever the value).
 * @param {{normalize?: boolean, log1p?: boolean, target?: {sum: number}, proteins?: string}|null|undefined} value
 * @param {{part: 'target'|'genes'|'proteins'|'none'}} which
 */
export function expressionPart(value, which) {
  if (which.part === 'none') return null;
  if (which.part === 'proteins') return value == null ? undefined : value.proteins ?? STORED_SETTING.proteins;
  if (which.part === 'genes') return value == null ? undefined : { normalize: value.normalize, log1p: value.log1p, target: value.target };
  if (which.part !== 'target') throw new RangeError(`The expression values have no part '${String(which.part)}'.`);
  return value?.target?.sum;
}

/**
 * A setting in the words of the history: the genes' transform
 * (`genesLineWords`), and the proteins' values where they are not as stored:
 * "raw values; proteins CLR".
 *
 * @param {{normalize: boolean, log1p: boolean, target: {rule: string, sum: number|null, cells: number|null}, proteins: string}} setting
 */
export function transformLineWords(setting) {
  const words = genesLineWords(setting);
  return setting.proteins === STORED_SETTING.proteins ? words : `${words}; proteins ${PROTEIN_WORDS[setting.proteins]}`;
}

/**
 * A transform in words, for the line of the expression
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
function genesLineWords(transform) {
  const { normalize, log1p, target } = transform;
  const known = [typeof target.sum === 'number' ? targetSumWords(target.sum) : null, typeof target.cells === 'number' ? `of ${formatCountOf(target.cells, 'cell')}` : null]
    .filter(part => part !== null);
  const total = target.rule === 'median' ? `the median${known.length === 0 ? '' : ` (${known.join(', ')})`}` : targetSumWords(EXPRESSION_TARGET_SUM);
  if (normalize) return `normalized to ${total}${log1p ? ' · log1p' : ''}`;
  // Not normalized, the target changes no value; a median taken is kept, and said, for when the values are.
  const switches = transformWords({ normalize, log1p, target: FIXED_TARGET }).toLowerCase();
  return target.rule === 'median' ? `${switches}, to be normalized to ${total}` : switches;
}

/** `transform` with a median's sum withheld (null), as `genesLineWords` says it without the number. */
function withoutMedianSum(transform) {
  return transform.target.rule === 'median' ? { ...transform, target: { ...transform.target, sum: null } } : transform;
}

/**
 * What `expression.transform.set` answers of the value it set: the
 * switches, the target's rule, and for a median its sum and cells
 * (`target_sum`, `target_cells`: the number every value is scaled to), the
 * proteins' values; and what the matrix shows of it (`shown`, in words). The data guard withholds
 * a median's sum and the words that say it from an agent under names and
 * summaries only (`app/agent/bridge/data-guard.js`).
 *
 * @param {import('../../../data/expression-transform.js').ExpressionSetting} value - The value set
 * @param {import('../../../data/expression-transform.js').ExpressionTransform} shown - What the mapped matrix shows of it
 */
export function transformOutcome(value, shown) {
  const { normalize, log1p, target, proteins } = value;
  return {
    normalize, log1p, target: target.rule, proteins,
    ...(target.rule === 'median' ? { target_sum: target.sum, target_cells: target.cells } : {}),
    shown: transformWords(shown).toLowerCase(),
  };
}

/**
 * The value an outcome of `expression.transform.set` names
 * (`transformOutcome`), its median's sum null where it is withheld; null
 * for an outcome that names none (nothing changed).
 *
 * @param {Record<string, unknown>|null|undefined} outcome
 */
export function transformOfOutcome(outcome) {
  if (typeof outcome?.normalize !== 'boolean' || typeof outcome.log1p !== 'boolean' || !['fixed', 'median'].includes(/** @type {string} */ (outcome.target))
    || !PROTEIN_VALUES.includes(/** @type {any} */ (outcome.proteins))) return null;
  const target = outcome.target === 'median'
    ? { rule: 'median', sum: typeof outcome.target_sum === 'number' ? outcome.target_sum : null, cells: typeof outcome.target_cells === 'number' ? outcome.target_cells : null }
    : FIXED_TARGET;
  return { normalize: outcome.normalize, log1p: outcome.log1p, target, proteins: /** @type {string} */ (outcome.proteins) };
}

/** A setting as the domain's value, an object of its own. */
function valueOf({ normalize, log1p, target: { rule, sum, cells }, proteins }) {
  return { normalize, log1p, target: { rule, sum, cells }, proteins };
}

/**
 * @param {{state: object, refreshUi: () => void}} options
 */
export function createExpressionDomain({ state, refreshUi }) {
  return {
    partRead: expressionPartRead,
    part: expressionPart,
    capture() {
      return valueOf(state.getExpressionTransform?.() ?? STORED_SETTING);
    },
    // A saved state without the field means the values as stored:
    // restored onto an open dataset, it puts them back (`history.js` `readSaved`).
    absent() {
      return valueOf(STORED_SETTING);
    },
    // `heavy`: the running action's `ctx.heavy` (an agent's history move or
    // saved state opened): asked before the cells' totals are summed.
    async restore(value, { signal = null, heavy = null } = {}) {
      const asked = requireExpressionSetting(value, 'The expression values to restore');
      if (sameSetting(asked, state.getExpressionTransform())) return;
      await state.setExpressionTransform(asked, { signal, heavy, origin: 'session' });
      refreshUi();
    },
    // `withheld`: said for an agent while the dataset is set to names and summaries only, a median without its sum
    // (one cell's total, `app/agent/bridge/data-guard.js`); its cells stay.
    describe(a, b, { withheld = false } = {}) {
      const said = value => transformLineWords(withheld ? withoutMedianSum(value) : value);
      const before = requireExpressionSetting(a);
      const after = requireExpressionSetting(b);
      return [`Expression values: ${said(after)}${isStoredSetting(before) ? '' : ` (was ${said(before)})`}`];
    },
  };
}
