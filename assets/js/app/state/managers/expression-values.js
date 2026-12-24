/**
 * @fileoverview The expression transform of the open dataset (Session › Data
 * mapping › Expression values, `data/expression-transform.js`): the one
 * setting coloring, legends, filters, highlights by value, the cell card,
 * the agents' reads and every analysis that reads genes follow.
 *
 * - **What is asked** (`getExpressionTransform`): the `expression` state
 *   domain's value, `{normalize, log1p, target, proteins}`, off, at 10,000
 *   and with the proteins as stored for a dataset just opened. A median target is a number taken once
 *   (`medianTarget`) and frozen: nothing that changes later (the open
 *   cells, the cells genes are read for) moves it.
 * - **What is shown** (`getShownExpressionTransform`): what asked is to the
 *   mapped matrix — the genes' transform, or for a modality of proteins theirs
 *   (`effectiveTransform`), when it holds counts and no `log1p` of its own,
 *   else its values as stored (`expressionTransformOffer` says why).
 * - **The gene loader** of the mapped matrix (`varFieldLoader`) is the
 *   matrix's own loader wrapped by the transform shown (`shownVarLoader`):
 *   a gene loaded (and its partial answers while its index is built), and
 *   its rows read for cells added (`readRows`), come transformed, so every
 *   loaded gene's values — what coloring, filters and reads take — are in
 *   it. Everything an analysis reads passes through raw (`readSparseColumn`,
 *   `readCellSubset`, the gene routes, the gene sample, `readPlan`,
 *   `log1p`, `highlyVariableGenes`): an analysis transforms what it reads
 *   by the run's values (`app/analysis/data/data-layer.js` `runValues`).
 *   The values as stored install the matrix's loader itself.
 * - **Cells' totals** (`data/library-sizes.js`) are kept with a lineage, one
 *   per matrix (modality and matrix) of the dataset open: the open cells
 *   grown or cut in place keep them (`resized`), a matrix mapped again finds
 *   its own again, and a new dataset or the open cells put in another order
 *   drop them all (`resetCellTotals`). A matrix of proteins keeps in their
 *   place what each cell's centered log ratio divides by (`clr`).
 * - **Summing them is heavy work, asked for by what needs it.** Every change
 *   that needs totals not kept yet (normalizing, `setExpressionTransform`; a
 *   mapping onto another counts matrix while normalized, `mapping-groups.js`
 *   `genes`; genes read for more cells, `prepareCellTotals`; a restore of
 *   any of these) reads them before anything shown changes, through
 *   `cellTotalsForChange`: priced first (`cellTotalsCostOf`, the link as
 *   measured) and asked as heavy work by the action's `heavy` (an agent's
 *   heavy-work permission, `actions/dispatcher.js` `ctx.heavy`); the person
 *   sees the same price before they act (Data mapping's lines). A gene read
 *   later finds them kept, so no read outside such a change sums the matrix.
 * - **A change** (`setExpressionTransform`) reads the cells' totals first
 *   when it normalizes (the heavy part, with its signal), then replaces the
 *   gene list with the same one under the new loader
 *   (`stageVarAxisReplacement`, `unitsChanged`): a view colored by a gene
 *   keeps it and reads it again; every gene's color range and filter are
 *   dropped, being in the other units, and said (`carried-choices.js`).
 *   `expression:changed` is emitted after.
 *
 * @module state/managers/expression-values
 */

import { DSB_VALUES, RAW_VALUES, STORED_SETTING, medianTargetOf, proteinValuesOf, requireExpressionSetting, effectiveTransform, isRawValues, isStoredSetting, sameSetting, transformKey, transformColumn, transformRows, valuesRecord } from '../../../data/expression-transform.js';
import { areTotals, cellLibrarySizes, factorsOf, keptLibrarySizes, refusedTotals, rowLibrarySizes, totalsFieldsOf } from '../../../data/library-sizes.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { cellFactorsInto, transformEntriesInto } from '../../../numerics/expression-values.js';
import { expressionMatrixName } from '../../../data/data-mapping.js';
import { valuesHeldWords } from '../../../data/expression-words.js';
import { modalityNames, modalityScope } from '../../../data/data-mapping-candidates.js';
import { matrixRef, matrixValue } from '../../../data/anndata/element-slots.js';
import { isDsbLayer } from '../../../data/anndata/normalized-layers.js';
import { countsAntibodies } from '../../../data/modality-roles.js';
import { columnFormOf, isColumnForm, noteColumnForm } from '../../../data/column-forms.js';
import { librarySizeFields } from '../../utils/field-roles.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { medianInPlace } from '../../../numerics/order-stats.js';
import { useOpenCells } from '../../../data/open-cells-work.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { ContractError } from '../../../utils/errors.js';
import { sayLosses } from './carried-choices.js';

const SHOWN = Symbol('expression transform shown by a gene loader');

/**
 * Where the cells' totals of a matrix would come from, before they are read.
 * @typedef {Object} CellTotalsPlan
 * @property {string|null} field - The obs field, or null when every gene is summed
 * @property {'all genes'|'source panel'|'stored genes'|null} over - What the field covers, as the file says
 * @property {number} genes - The genes a sum reads (0 from a field)
 * @property {ReadonlyArray<import('../../../data/library-sizes.js').RefusedTotals>} refused - The fields named like a total that are not these cells'
 * @property {string|null} unasked - A field named like a total whose agreement with the matrix is not known: the source is not either
 */

/** @returns {CellTotalsPlan} */
const totalsPlan = ({ field = null, over = null, genes, refused = [], unasked = null }) => ({ field, over, genes, refused, unasked });

/**
 * What the file answered of each obs field named like a total (`_namedTotalsAgree`), by the lineage of its matrix.
 * @type {WeakMap<Object, Map<string, import('../../../data/library-sizes.js').TotalsAgreement>>}
 */
const agreements = new WeakMap();

const AGREES = Object.freeze({ agrees: /** @type {const} */ (true) });

/**
 * The cells' totals pass as a progress line says it while it runs:
 * a load that finds it (a session file, a saved state, a replay) names it
 * on its own line, with its Cancel (`session-serializer.js`).
 */
export const CELL_TOTALS_DOING = 'Summing each cell\'s counts for normalized values';

/** The same pass over the proteins, for their centered log ratio. */
const CELL_MEANS_DOING = 'Reading each cell\'s proteins for their CLR';

/** Why the proteins cannot be shown in the values of dsb. */
const NO_DSB = `The proteins have no values by DSB yet: run ${PLACES.compute.name} › Prepare › DSB, which reads the raw droplets of the run.`;

/** The key of a matrix's lineage of cells' totals: its modality and its name. */
function matrixKey(mapping) {
  return JSON.stringify([mapping?.modality ?? null, mapping?.expression ?? null]);
}

/**
 * What a gene loader shows: `{base, transform, lineage}` for one the
 * transform wraps, null for a matrix's own loader (its values as stored).
 *
 * @param {Function|null} loader
 * @returns {{base: Function, transform: import('../../../data/expression-transform.js').ExpressionTransform, lineage: Object}|null}
 */
export function shownLoaderParts(loader) {
  return loader?.[SHOWN] ?? null;
}

/** The matrix's own loader under a shown one (itself when not wrapped). */
export function baseVarLoader(loader) {
  return shownLoaderParts(loader)?.base ?? loader;
}

/** The transform a gene loader shows (the values as stored when not wrapped). */
export function shownTransformOf(loader) {
  return shownLoaderParts(loader)?.transform ?? RAW_VALUES;
}

/**
 * A column's values transformed, in the form it came in: a column form
 * (`data/column-forms.js`, a partial answer) as a form, a dense column as a
 * dense column with its form transformed beside it (so coloring still reads
 * the form, and only the form's entries are transformed).
 */
function shownColumn(column, factors, log1p) {
  if (isColumnForm(column)) return { ...column, values: transformColumn(column, factors, log1p).values };
  const form = columnFormOf(column);
  if (form === null) return transformColumn(column, factors, log1p);
  const out = new Float32Array(column.length);
  out.fill(NaN, form.readRows);
  const values = transformEntriesInto(form.values, form.indices, factors, log1p, new Float32Array(form.values.length));
  for (let k = 0; k < values.length; k++) out[form.indices[k]] = values[k];
  noteColumnForm(out, { ...form, values });
  return out;
}

/** Rows of a gene transformed, their form beside them as `shownColumn`. */
function shownRows(rows, factors, log1p) {
  const out = transformRows(rows, 0, factors, log1p);
  const form = columnFormOf(rows);
  if (form !== null) {
    noteColumnForm(out, { ...form, values: Float32Array.from(form.indices, cell => out[cell]) });
  }
  return out;
}

export class DataStateExpressionMethods {
  /**
   * The expression values asked (the `expression` state domain): the genes' transform and the proteins' values.
   * @this {import('../core/data-state.js').DataState}
   * @returns {import('../../../data/expression-transform.js').ExpressionSetting}
   */
  getExpressionTransform() {
    return this._expressionTransform ?? STORED_SETTING;
  }

  /**
   * The transform the mapped matrix's values are shown in now: what is
   * asked, when the matrix takes it, else the values as stored.
   * @this {import('../core/data-state.js').DataState}
   */
  getShownExpressionTransform() {
    const shown = shownTransformOf(this.varFieldLoader);
    return isRawValues(shown) && this.readsDsb(this.dataMapping) ? DSB_VALUES : shown;
  }

  /**
   * Whether `mapping` reads proteins from a matrix that holds them normalized by dsb.
   * @this {import('../core/data-state.js').DataState}
   * @param {Object|null} mapping
   */
  readsDsb(mapping) {
    if (!countsAntibodies(mapping?.modality ?? null) || mapping.expression === null) return false;
    const { slot, key } = matrixRef(mapping.expression);
    return slot === 'layers' && isDsbLayer(key) && this.mappingMatrixHoldsCounts(mapping) !== true;
  }

  /**
   * The matrix of `modality` that holds its proteins normalized by dsb, as
   * the data mapping names it: the last of them the dataset lists, a computed
   * one or the file's own; null where it has none.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} modality
   * @returns {string|null}
   */
  dsbMatrixOf(modality) {
    return this._dsbMatrices(modality).at(-1) ?? null;
  }

  /** Every matrix of `modality` that holds its proteins normalized by dsb, in the dataset's order. @this {import('../core/data-state.js').DataState} @returns {string[]} */
  _dsbMatrices(modality) {
    const layers = modalityScope(this.getMappingCandidates(), modality)?.scope.layers ?? [];
    return layers.filter(({ usable }) => usable).map(({ key }) => matrixValue({ slot: 'layers', key })).filter(expression => this.readsDsb({ modality, expression }));
  }

  /**
   * The matrix the proteins of `modality` are read from in the values
   * `asked` of them, in place of `expression`: the one that holds them
   * normalized by dsb (their counts while there is none), and for the values
   * made of their counts these, where `expression` is that one. `expression`
   * itself for genes, and where it is the one.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{modality: string|null, expression: string|null}} mapping
   * @param {import('../../../data/expression-transform.js').ExpressionSetting} [asked]
   * @returns {string|null}
   */
  matrixOfValues({ modality, expression }, asked = this.getExpressionTransform()) {
    if (expression === null || !countsAntibodies(modality)) return expression;
    if (asked.proteins === 'dsb') return this.dsbMatrixOf(/** @type {string} */ (modality)) ?? expression;
    return this.readsDsb({ modality, expression }) ? this._proteinCounts(/** @type {string} */ (modality)) ?? expression : expression;
  }

  /** The matrix of a modality's counts, the one it opens with first; null where none is known to hold counts. @this {import('../core/data-state.js').DataState} */
  _proteinCounts(modality) {
    const scope = modalityScope(this.getMappingCandidates(), modality)?.scope;
    const matrices = [this.defaultModalityGroups(modality).expression, ...(scope?.X == null ? [] : ['X']), ...(scope?.raw?.X == null ? [] : ['raw']),
      ...(scope?.layers ?? []).filter(({ usable }) => usable).map(({ key }) => matrixValue({ slot: 'layers', key }))];
    return matrices.find(expression => expression !== null && this.mappingMatrixHoldsCounts({ modality, expression }) === true) ?? null;
  }

  /**
   * The Expression values asked once the computed matrices `matrices` leave
   * the dataset: proteins shown by dsb go back to their counts with the
   * matrix mapped, and beside the genes with the last that holds them so.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<{expression: string, modality: string|null}>} matrices
   * @returns {import('../../../data/expression-transform.js').ExpressionSetting}
   */
  valuesWithout(matrices) {
    const asked = this.getExpressionTransform();
    const leaves = modality => {
      const shown = this.readsDsb(this.dataMapping) && this.dataMapping.modality === modality ? [this.dataMapping.expression] : this._dsbMatrices(modality);
      return shown.length > 0 && shown.every(expression => matrices.some(matrix => matrix.modality === modality && matrix.expression === expression));
    };
    return asked.proteins === 'dsb' && this._modalityNames().some(modality => countsAntibodies(modality) && leaves(modality))
      ? requireExpressionSetting({ ...asked, proteins: STORED_SETTING.proteins }) : asked;
  }

  /**
   * Read again the features of the modalities not mapped that are read from a
   * computed matrix that changed, as `rebindMappedArrays` does for the mapped
   * one: a matrix made anew holds other values under its name, one that left
   * moved the place of the others in the dataset's list, and one that joined
   * may be the values of dsb the proteins are shown in from now on. A feature
   * in use keeps its filter where its new values do.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Record<'added'|'removed'|'replaced', ReadonlyArray<{expression: string, modality: string|null}>>} matrices
   * @param {{heavy?: ((estimate: Object) => Promise<void>)|null}} [options]
   */
  async rebindFeatures({ added, removed, replaced }, { heavy = null } = {}) {
    if (added.length + removed.length + replaced.length === 0 || this.varFieldLoader == null) return;
    const mapping = this.dataMapping;
    const again = [...new Set(this.openedFeatures().map(field => this.featureOf(field)._sourceField.modality))].filter(modality => {
      const { expression } = this.featureMapping(modality);
      if (modality === mapping.modality || expression === null || matrixRef(expression).slot !== 'layers') return false;
      return [...removed, ...replaced].some(matrix => matrix.modality === modality) || added.some(matrix => matrix.modality === modality && matrix.expression === expression);
    });
    if (again.length === 0) return;
    const step = await this.stageVarAxisReplacement({
      geneList: this._varGeneList, varFieldLoader: baseVarLoader(this.varFieldLoader), sameAxis: true, sameMatrix: true,
      transform: this.getShownExpressionTransform(), lineage: this._shownLineage(), heavy, again,
    });
    // Another mapping was applied meanwhile: it read its own.
    if (this.dataMapping === mapping) step.commit();
  }

  /** The data mapping with the mapped proteins read from the matrix of the values `asked` of them (`matrixOfValues`); the one shown where it reads that. @this {import('../core/data-state.js').DataState} */
  _mappingOfValues(asked) {
    const mapping = this.dataMapping;
    if (mapping === null) return mapping;
    const expression = this.matrixOfValues(mapping, asked);
    return expression === mapping.expression ? mapping : this.followMappingChanges(mapping, { expression });
  }

  /**
   * Whether the expression transform applies to the matrix `mapping` maps
   * (the current one by default), and why not: no matrix, a matrix whose
   * values are `log1p` already (Data mapping › Genes › Values), or one that
   * does not hold counts.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object|null} [mapping]
   * @returns {{offered: boolean, reason: string|null}}
   */
  expressionTransformOffer(mapping = this.dataMapping) {
    const expression = mapping?.expression ?? null;
    if (expression === null) return { offered: false, reason: 'This dataset has no expression matrix.' };
    const name = expressionMatrixName(expression);
    if (mapping.log1p?.[expression] !== undefined) {
      const how = this.getLog1pReading({ mapping }).by === 'assumed' ? 'is taken for log1p values, though the file does not say it' : 'holds log1p values already';
      return { offered: false, reason: `${name} ${how} (${placePath(PLACES.dataMapping)} › Genes › Values).` };
    }
    const counts = this.mappingMatrixHoldsCounts?.(mapping) ?? null;
    if (counts === null) {
      return { offered: false, reason: `Whether ${name} holds counts is not known yet: its values are shown as stored until it is.` };
    }
    const mixed = this.mappingMatrixMixes?.(mapping) ?? null;
    if (mixed !== null) return { offered: false, reason: `${name} is not of one kind (${valuesHeldWords(mixed)}): its values are shown as stored.` };
    if (!counts) {
      return { offered: false, reason: `${name} does not hold counts: its values are shown as stored.` };
    }
    return { offered: true, reason: null };
  }

  /**
   * The transform the matrix `mapping` maps is shown in: its modality's part
   * of `asked` (the one asked now by default) when the matrix takes it.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object|null} mapping
   * @param {import('../../../data/expression-transform.js').ExpressionSetting} [asked]
   */
  shownTransformFor(mapping, asked = this.getExpressionTransform()) {
    if (this.readsDsb(mapping)) return DSB_VALUES;
    return effectiveTransform(asked, { holdsCounts: this.expressionTransformOffer(mapping).offered, modality: mapping?.modality ?? null });
  }

  /**
   * Whether the genes' part of the Expression values can be changed now, and
   * why not: it is the mapped matrix's, so not while proteins are mapped,
   * whose values are a part of their own.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{offered: boolean, reason: string|null}}
   */
  geneValuesOffer() {
    const modality = this.dataMapping?.modality ?? null;
    if (!countsAntibodies(modality)) return this.expressionTransformOffer();
    return { offered: false, reason: `The proteins of ${modality} are mapped, and these are the genes' values: map the genes first (${placePath(PLACES.dataMapping)} › Modality), or choose the proteins' values.` };
  }

  /**
   * Whether the proteins' part of the Expression values can be changed now,
   * and why not: a modality of proteins or hashtags, the one mapped first,
   * holds counts. `modality`: the one it is about, null for a dataset of none;
   * `now`: the values it is shown in; `dsb`: why its values of dsb are not
   * there to show, null where they are.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{offered: boolean, reason: string|null, modality: string|null, now: import('../../../data/expression-transform.js').ProteinValues, dsb: string|null}}
   */
  proteinValuesOffer() {
    const mapped = this.dataMapping?.modality ?? null;
    const offers = [mapped, ...this.featureModalities()].filter(countsAntibodies).map(modality => this.proteinValuesOf(/** @type {string} */ (modality)));
    return offers.find(({ offered }) => offered) ?? offers[0]
      ?? { offered: false, reason: 'This dataset has no protein counts beside its genes (a modality of antibody capture).', modality: null, now: 'raw', dsb: NO_DSB };
  }

  /**
   * `proteinValuesOffer` of one modality of proteins or hashtags.
   * @this {import('../core/data-state.js').DataState}
   * @param {string} modality
   */
  proteinValuesOf(modality) {
    const mapping = this.featureMapping(modality);
    const counts = { ...mapping, expression: this.readsDsb(mapping) ? this._proteinCounts(modality) ?? mapping.expression : mapping.expression };
    return {
      ...this.expressionTransformOffer(counts), modality, now: proteinValuesOf(this.shownTransformFor(mapping)),
      dsb: this.dsbMatrixOf(modality) === null ? NO_DSB : null,
    };
  }

  /**
   * The obs field the file names as the mapped matrix's cells' totals
   * (`uns['cellucid']['totalCounts']`, for the mapped modality), or null.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{field: string, over: 'all genes'|'source panel'|'stored genes'}|null}
   */
  storedCellTotals() {
    return this._storedTotalsOf(baseVarLoader(this.varFieldLoader), this.dataMapping?.modality ?? null);
  }

  /**
   * The obs field a matrix's own loader names as its cells' totals for `modality`, or null.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _storedTotalsOf(base, modality) {
    const records = base?.storedTotals?.() ?? null;
    if (records === null) return null;
    return records.get(modality ?? null) ?? null;
  }

  /**
   * Where the mapped matrix's cells' totals would come from, before they
   * are read (the section's source line, `dataset.summary`): the obs field
   * the file names, else one named like a total that agrees with the matrix
   * (`refused`: those that do not), else every gene summed. `unasked`: a
   * field so named the file was not asked about yet, so nothing is said of
   * the source; `settledTotalsPlan` asks.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {CellTotalsPlan}
   */
  cellTotalsPlan() {
    const loader = this.varFieldLoader ?? null;
    if (loader === null) return totalsPlan({ genes: 0 });
    return this._cellTotalsPlanOf(baseVarLoader(loader), this._shownLineage());
  }

  /**
   * `cellTotalsPlan` once the file was asked about every field it rests on
   * (`anndata/reader/named-totals.js`: some cells or genes read, once a
   * matrix). Where that made the plan known, a view colored by a gene is
   * told, whose legend offers to normalize by a field.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<CellTotalsPlan>}
   */
  async settledTotalsPlan({ signal = null } = {}) {
    const loader = this.varFieldLoader ?? null;
    if (loader === null || this.cellTotalsPlan().unasked === null) return this.cellTotalsPlan();
    const plan = await this._settledPlanOf(baseVarLoader(loader), this._shownLineage(), signal);
    if (this.varFieldLoader === loader) this.redrawForTotalsKnown();
    return plan;
  }

  /** `settledTotalsPlan` of a matrix: its own loader, its lineage. @this {import('../core/data-state.js').DataState} @private */
  async _settledPlanOf(base, lineage, signal = null) {
    let plan = this._cellTotalsPlanOf(base, lineage);
    while (plan.unasked !== null) {
      await this._namedTotalsAgree(base, lineage, plan.unasked, signal);
      plan = this._cellTotalsPlanOf(base, lineage);
    }
    return plan;
  }

  /**
   * Whether the obs field `key`, named like a total, agrees with the matrix
   * of a lineage; the answer is kept with it, for the plan.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  async _namedTotalsAgree(base, lineage, key, signal = null) {
    const answer = await this.scheduleLoaderRead({
      priority: 'bulk', signal, start: downloadSignal => base.namedTotalsAgree(lineage.genes[0], key, { signal: downloadSignal }),
    });
    agreements.set(lineage, new Map(agreements.get(lineage)).set(key, answer));
    return answer;
  }

  /**
   * Whether the obs field `key`, named like a total, agrees with the mapped matrix (`totalsSourceOf`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} key
   * @param {{signal?: AbortSignal|null}} [options]
   */
  namedTotalsAgree(key, { signal = null } = {}) {
    return this._namedTotalsAgree(baseVarLoader(this.varFieldLoader), this._shownLineage(), key, signal);
  }

  /**
   * `cellTotalsPlan` of a matrix: its own loader, its lineage.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _cellTotalsPlanOf(base, lineage) {
    const sizes = keptLibrarySizes(lineage);
    if (sizes !== null) return totalsPlan({ field: sizes.field, over: sizes.over, genes: sizes.genes, refused: sizes.refused });
    const genes = lineage.genes.length;
    if (lineage.clr || genes === 0) return totalsPlan({ genes });
    const { positions, candidates } = this.libraryTotalCandidates(lineage.modality);
    const refused = [];
    for (const { key, over, named } of totalsFieldsOf({ mapped: true, ownTotals: lineage.ownTotals }, { stored: this._storedTotalsOf(base, lineage.modality), candidates })) {
      if (!positions.has(key)) continue;
      if (!named) {
        // The file's own, not read yet, is taken at its word (`_readRecordedTotals` reads it).
        const values = this.obsData.fields[positions.get(key)].values ?? null;
        if (values !== null && values.length === this.pointCount && !areTotals(values)) continue;
      }
      const answer = named ? agreements.get(lineage)?.get(key) ?? null : AGREES;
      if (answer === null) return totalsPlan({ genes, unasked: key });
      if (answer.agrees) return totalsPlan({ field: key, over, genes: 0, refused });
      refused.push(refusedTotals(key, answer));
    }
    return totalsPlan({ genes, refused });
  }

  /**
   * The obs field the file names as a matrix's totals, read where it is
   * not: a cell without one is known only by its values, and what then sums
   * the matrix (`_cellTotalsPlanOf`) is asked about before a gene is read.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  async _readRecordedTotals(base, lineage, signal = null) {
    if (lineage.clr || keptLibrarySizes(lineage) !== null) return;
    const { positions } = this.libraryTotalCandidates(lineage.modality);
    const [recorded] = totalsFieldsOf({ mapped: true, ownTotals: lineage.ownTotals }, { stored: this._storedTotalsOf(base, lineage.modality), candidates: [] });
    const index = positions.get(recorded?.key ?? '') ?? null;
    if (index !== null) await this.ensureFieldLoaded(index, { silent: true, signal });
  }

  /**
   * What a result keeps of the mapped matrix's values as shown
   * (`valuesRecord`), or of those of one gene field, which may be of another
   * modality (`modality-features.js`): the transform and where the cells'
   * totals came from; null for the values as stored.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object|null} [field]
   * @returns {import('../../../data/expression-transform.js').ValuesRecord|null}
   */
  shownValuesRecord(field = null) {
    const shown = field === null ? this.getShownExpressionTransform() : this.valuesShownOf(field);
    if (isRawValues(shown)) return valuesRecord(shown, null);
    const lineage = (field === null ? null : this.featureLineageOf(field)) ?? shownLoaderParts(this.varFieldLoader)?.lineage ?? null;
    const sizes = shown.normalize && lineage !== null ? keptLibrarySizes(lineage) : null;
    return valuesRecord(shown, sizes ?? { source: 'the cells\' totals (not read yet)', field: null });
  }

  /**
   * The obs fields that may hold the cells' totals of a matrix: the
   * continuous fields of the file, by the key the file gives them, to their
   * position (`positions`), and those named like a total of the genes of
   * `modality` (the mapped one by default), best first (`candidates`,
   * `field-roles.js` `librarySizeFields`). A column of an
   * `obsm` element is none (`n[counts]` reads as `n_counts`): the totals
   * are a column of `obs`, as the file names them. Neither a field
   * of a person's own nor a computed column is one: a computed
   * `total_counts` (QC metrics) taken as the totals the transform divides
   * by would feed what normalizes back into what it is normalized by. The one
   * computed column among the positions is each cell's total of a matrix the
   * same result made (`computedTotalsOf`, `divides`), which that matrix alone
   * is divided by: named like no total, it is no candidate. The
   * one rule of the shown transform's totals, every run's
   * (`DataLayer.librarySizes`, `storedCellTotals`) and a computation's
   * (`app/compute/resolve.js`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string|null} [modality]
   * @returns {{positions: Map<string, number>, candidates: string[]}}
   */
  libraryTotalCandidates(modality = this.dataMapping?.modality ?? null) {
    const positions = new Map();
    const divides = new Set((this._computedTotals ?? []).filter(each => each.divides).map(each => each.key));
    (this.obsData?.fields ?? []).forEach((field, index) => {
      if (field?.kind !== 'continuous' || field._isUserDefined === true || (field.obsm ?? null) !== null) return;
      const key = field._originalKey ?? field.key;
      if (this.isComputedArray?.('obs', key) !== true || divides.has(key)) positions.set(key, index);
    });
    const catalog = this.getMappingCandidates?.() ?? null;
    return { positions, candidates: librarySizeFields([...positions.keys()].filter(key => !divides.has(key)).map(key => ({ key })), { modality, modalities: catalog === null ? null : modalityNames(catalog) }) };
  }

  /**
   * A lineage of cells' totals: the gene list (descriptors) of a matrix, its
   * name and the field of its own totals where it holds corrected counts, the holder `data/library-sizes.js` keeps the totals with, or,
   * of proteins (`clr`), what their centered log ratios divide by.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _cellTotalsLineage(genes, mapping) {
    return Object.freeze({
      genes: Object.freeze(genes.filter(field => field?._isUserDefined !== true)),
      matrixLabel: expressionMatrixName(mapping?.expression ?? 'X'),
      modality: mapping?.modality ?? null,
      clr: countsAntibodies(mapping?.modality ?? null),
      ownTotals: this.mappingOwnTotals?.(mapping) ?? null,
    });
  }

  /**
   * The lineage of cells' totals of the matrix `mapping` maps, in the
   * dataset open: one per matrix (its modality and name), so the totals of
   * a matrix mapped again, or shown as stored and then normalized, are read
   * once. `genes`: its gene list's descriptors, for a lineage made now.
   * @this {import('../core/data-state.js').DataState}
   */
  matrixLineage(mapping, genes) {
    this._cellTotalLineages ??= new Map();
    const key = matrixKey(mapping);
    let lineage = this._cellTotalLineages.get(key);
    if (lineage === undefined) {
      lineage = this._cellTotalsLineage(genes, mapping);
      this._cellTotalLineages.set(key, lineage);
    }
    return lineage;
  }

  /**
   * Drop every matrix's cells' totals, and with them the loaders of the
   * features shown over them (`modality-features.js`): another dataset
   * published, or the open cells put in another order (totals by position no
   * longer apply).
   * @this {import('../core/data-state.js').DataState}
   */
  resetCellTotals() {
    this._cellTotalLineages = new Map();
    this.dropFeatureLists();
  }

  /**
   * The computed matrices `matrices` name left, or are other ones under
   * their names now: their cells' totals are dropped, and whoever keeps
   * something read of a matrix by its name lets it go (`'matrix:changed'`).
   * The mapped one is then read again (`rebindMappedArrays`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<{expression: string, modality: string|null}>} matrices
   */
  computedMatricesChanged(matrices) {
    if (matrices.length === 0) return;
    for (const matrix of matrices) this._cellTotalLineages?.delete(matrixKey(matrix));
    // The feature lists of its modality's matrices, whose places in the dataset's list may have moved.
    this.dropFeatureLists(({ mapping: { modality, expression } }) => matrixRef(expression).slot === 'layers' && matrices.some(matrix => matrix.modality === modality));
    this.emit('matrix:changed', { matrices });
  }

  /**
   * The cells' totals of a lineage read through `base`, for open cells
   * `[0, readTo)` (`data/library-sizes.js` `cellLibrarySizes`). `cells`: how
   * many cells the reader has open, more than the page while a change of them
   * reads the cells it adds (`open-cells-resize.js`). The features of a
   * modality not mapped take theirs so too (`modality-features.js`).
   * @this {import('../core/data-state.js').DataState}
   */
  _lineageLibrarySizes(base, lineage, { readTo, cells = this.pointCount, signal = null, owner = null, onGenes = null }) {
    const { positions, candidates } = this.libraryTotalCandidates(lineage.modality);
    const schedule = (start, readSignal) => this.scheduleLoaderRead({ priority: 'bulk', signal: readSignal, start });
    return cellLibrarySizes({
      holder: lineage,
      // Every lineage is of a matrix the data mapping maps (or one a change maps).
      mapped: true,
      ownTotals: lineage.ownTotals,
      pointCount: cells,
      readTo,
      matrixLabel: lineage.matrixLabel,
      stored: this._storedTotalsOf(base, lineage.modality),
      candidates,
      readObs: async (key, readSignal) => {
        const index = positions.get(key);
        if (index === undefined) return null;
        return (await this.ensureFieldLoaded(index, { silent: true, signal: readSignal }))?.values ?? null;
      },
      agrees: (key, readSignal) => this._namedTotalsAgree(base, lineage, key, readSignal),
      geneCount: lineage.genes.length,
      readGene: (gene, readSignal) => schedule(downloadSignal => base.readSparseColumn(lineage.genes[gene], { signal: downloadSignal, owner }), readSignal),
      readGenesInCells: typeof base.readCellSubset === 'function'
        ? (genes, cells, readSignal) => schedule(downloadSignal => base.readCellSubset(genes.map(gene => lineage.genes[gene]), cells, { signal: downloadSignal, owner }), readSignal)
        : null,
      clr: lineage.clr,
      signal,
      onGenes,
    });
  }

  /**
   * The open cells genes of the mapped matrix are read for: `[0, readTo)` (of `open` cells, the open ones by default).
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _geneReadTo(open = this.pointCount) {
    return Math.min(open, this.getGeneSample?.()?.cells ?? open);
  }

  /**
   * Each open cell's library size of the mapped matrix, for open cells
   * `[0, readTo)` (the cells genes are read for by default): what a run
   * normalizing its genes divides by. Kept with the matrix's lineage, so
   * the shown values and every run share one pass.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{readTo?: number, signal?: AbortSignal|null, owner?: string|null, onGenes?: import('../../../data/library-sizes.js').GenesSummed|null}} [options]
   * @returns {Promise<import('../../../data/library-sizes.js').LibrarySizes>}
   */
  mappedLibrarySizes({ readTo = this._geneReadTo(), signal = null, owner = null, onGenes = null } = {}) {
    const loader = this.varFieldLoader ?? null;
    if (loader === null) throw Object.assign(new Error('This dataset has no expression matrix to take the cells\' totals of.'), { code: 'expression-matrix-missing' });
    return this._lineageLibrarySizes(baseVarLoader(loader), this._shownLineage(), { readTo, signal, owner, onGenes });
  }

  /**
   * The lineage of the mapped matrix: the shown loader's, else the matrix's
   * own (values shown as stored: a run normalizing its genes, or turning
   * normalization on later, shares its pass).
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _shownLineage() {
    return shownLoaderParts(this.varFieldLoader)?.lineage ?? this.matrixLineage(this.dataMapping, this._varFieldDescriptors ?? []);
  }

  /**
   * The gene loader that shows `transform` over a matrix's own loader
   * `base` (`base` itself for the values as stored). `lineage`: the cells'
   * totals it shares (a resized loader's is its predecessor's); a new one of
   * `genes` (the gene list's descriptors) when null.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Function|null} base
   * @param {import('../../../data/expression-transform.js').ExpressionTransform} transform
   * @param {{lineage: Object}} options - The cells' totals it shares (`matrixLineage`)
   * @returns {Function|null}
   */
  shownVarLoader(base, transform, { lineage }) {
    if (base === null) return null;
    if (shownLoaderParts(base) !== null) throw new ContractError('gene-loader-wrapped', 'A gene loader is wrapped once, over the matrix\'s own loader.');
    if (isRawValues(transform)) return base;
    if (lineage === null || typeof lineage !== 'object' || !Array.isArray(lineage.genes)) {
      throw new ContractError('gene-loader-lineage', 'A gene loader that shows a transform shares a matrix\'s lineage of cells\' totals.');
    }
    const own = lineage;
    const { normalize, log1p } = transform;
    const sum = transform.target.sum;
    const state = this;
    // The cells' totals for `[0, readTo)`, and for rows past them.
    const totals = (readTo, signal, cells = state.pointCount) => state._lineageLibrarySizes(base, own, { readTo, cells, signal });
    const factorsOfSizes = sizes => (sizes === null ? null : factorsOf(sizes, sum));
    const factorsOfRows = async (from, to, signal) => {
      let sizes = keptLibrarySizes(own);
      // Rows that start or follow on from the totals kept: the totals taken
      // up to them, one pass however many genes ask for the same rows at once
      // (a growth fills every loaded gene's rows together; `cellLibrarySizes`
      // shares a pass by the cells it reaches). Rows of cells being added are
      // read before the page has them: their totals are summed beside them, or
      // read by row where an obs column holds them (`rowLibrarySizes`).
      const added = to > state.pointCount;
      if (sizes === null) sizes = await totals(added ? state.pointCount : to, signal);
      if (from <= sizes.readTo && to > sizes.readTo && (!added || sizes.field === null)) sizes = await totals(to, signal, Math.max(to, state.pointCount));
      if (to <= sizes.readTo && to <= sizes.totals.length) return factorsOfSizes(sizes).subarray(from, to);
      const scheduleRead = (start, readSignal) => state.scheduleLoaderRead({ priority: 'bulk', signal: readSignal, start });
      const rows = await rowLibrarySizes({
        holder: own,
        sizes,
        from,
        to,
        readObsRows: async (field, rowFrom, rowTo, readSignal) => {
          const index = state.libraryTotalCandidates().positions.get(field);
          const descriptor = index === undefined ? null : (state._obsFieldDescriptors?.[index] ?? state.obsData.fields[index]);
          if (descriptor === null) throw Object.assign(new Error(`obs['${field}'] is no longer a field of this dataset`), { code: 'obs-field-not-found' });
          return (await state.fieldLoader.readRows(descriptor, [rowFrom, rowTo], { signal: readSignal })).values;
        },
        geneCount: own.genes.length,
        readGenesInCells: (genes, cells, readSignal) => scheduleRead(
          downloadSignal => base.readCellSubset(genes.map(gene => own.genes[gene]), cells, { signal: downloadSignal }), readSignal
        ),
        matrixLabel: own.matrixLabel,
        clr: own.clr,
        signal,
      });
      return cellFactorsInto(rows, sum, allocateTypedArray(Float32Array, rows.length, 'The factors of the cells added'));
    };
    const shown = async (field, { aside = wait => wait(), ...options } = {}) => {
      const signal = options.signal ?? null;
      // Totals not kept yet are summed over the matrix, in downloads of
      // their own: the gene's waits for them aside (`fetch-scheduler.js`).
      const sizesTo = readTo => ((keptLibrarySizes(own)?.readTo ?? -1) >= readTo ? totals(readTo, signal) : aside(() => totals(readTo, signal)));
      let sizes = normalize ? await sizesTo(state._geneReadTo()) : null;
      const asked = options.onPartial ?? null;
      const onPartial = asked === null ? null : (column, cells) => asked(shownColumn(column, factorsOfSizes(sizes), log1p), cells);
      const loaded = await base(field, { ...options, onPartial });
      if (loaded === null || typeof loaded !== 'object' || !ArrayBuffer.isView(loaded.values)) return loaded;
      // A gene read for more cells than the totals were taken for (the
      // cells genes are read for grew meanwhile): their totals first.
      const readTo = loaded.geneSample?.cells ?? loaded.values.length;
      if (normalize && sizes.readTo < readTo) sizes = await sizesTo(readTo);
      return { ...loaded, values: shownColumn(loaded.values, factorsOfSizes(sizes), log1p) };
    };
    for (const key of Object.keys(base)) shown[key] = base[key];
    // The cells' totals a gene's values need, read before the gene takes its turn (`field/loading.js`): they are
    // read in the background's turns, which wait for every gene that is being read.
    if (normalize) shown.prepare = async ({ signal = null } = {}) => { await totals(state._geneReadTo(), signal); };
    shown.readRows = async (field, rows, options = {}) => {
      const values = await base.readRows(field, rows, options);
      const factors = normalize ? await factorsOfRows(rows[0], rows[1], options.signal ?? null) : null;
      return shownRows(values, factors, log1p);
    };
    // The open cells grown or cut in place keep their positions: the same
    // totals, the cells added totaled on their own.
    shown.resized = n => state.shownVarLoader(base.resized(n), transform, { lineage: own });
    shown[SHOWN] = Object.freeze({ base, transform, lineage: own });
    return shown;
  }

  /**
   * The highly variable genes' column the mapping names is another one now
   * (a computed selection made again under its key): the gene loader reads
   * it again when next asked (`data-loaders.js` `highlyVariableGenes`), as
   * a loader made for a changed mapping would, and whoever offers what it
   * marks asks again (`'highly-variable:changed'`).
   * @this {import('../core/data-state.js').DataState}
   */
  highlyVariableGenesChanged() {
    this.varFieldLoader?.forgetHighlyVariableGenes?.();
    this.emit?.('highly-variable:changed', {});
  }

  /**
   * The gene loader of the current one put back over new totals (the open
   * cells put in another order: totals by position no longer apply).
   * @this {import('../core/data-state.js').DataState}
   */
  renewShownVarLoader() {
    const parts = shownLoaderParts(this.varFieldLoader);
    this.resetCellTotals();
    if (parts === null) return;
    this.setVarFieldLoader(this.shownVarLoader(parts.base, parts.transform, {
      lineage: this.matrixLineage(this.dataMapping, parts.lineage.genes),
    }));
  }

  /**
   * What reading the cells' totals of a matrix for open cells `[0, readTo)`
   * would read now: null when nothing (an obs column of totals, or totals
   * kept that reach `readTo`); else `{ms, bytes, genes, cells, what}`, each
   * of `ms`/`bytes` null when not known, priced at the link as measured now
   * (the gene's read plan): the whole pass over every gene, or, totals kept
   * for fewer cells, every gene in the cells past them (`added`: cells not
   * open yet, priced the same way, the open cells grown). A share of cells is
   * priced as that share of the pass.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{base: Function, lineage: Object, readTo?: number, added?: number}} matrix
   * @returns {Promise<{ms: number|null, bytes: number|null, genes: number, cells: number, what: string}|null>}
   */
  async cellTotalsCostOf({ base, lineage, readTo = this._geneReadTo(), added = 0 }) {
    await this._readRecordedTotals(base, lineage);
    const plan = await this._settledPlanOf(base, lineage);
    const kept = keptLibrarySizes(lineage);
    // From an obs column (kept or not): its rows, no gene read.
    if (plan.field !== null) return null;
    const known = kept === null ? 0 : Math.min(kept.readTo, readTo);
    const cells = Math.max(0, readTo - known) + Math.max(0, added);
    if (cells === 0) return null;
    const genes = lineage.genes.length;
    const descriptor = lineage.genes[0] ?? null;
    let readPlan = null;
    try {
      readPlan = descriptor === null ? null : (await base.readPlan?.(descriptor)) ?? null;
    } catch {
      readPlan = null;
    }
    // A matrix stored cell by cell reads itself once (its index), then every
    // gene from it; one stored gene by gene reads each gene's entries. Fewer
    // cells than the open ones read that share of it.
    const stored = readPlan?.scan != null
      ? (readPlan.scan.fetchBytes ?? readPlan.scan.storedBytes ?? null)
      : Number.isFinite(readPlan?.entries) ? readPlan.entries * 8 : null;
    const whole = known === 0 && added === 0;
    const share = whole ? 1 : cells / Math.max(1, this.pointCount);
    const bytes = stored === null ? null : Math.round(stored * share);
    const ms = bytes !== null && readPlan?.bytesPerSecond > 0 ? (bytes * 1000) / readPlan.bytesPerSecond : null;
    const [features, size, sizes] = lineage.clr ? ['protein', 'mean (CLR)', 'means (CLR)'] : ['gene', 'total (normalized values)', 'totals (normalized values)'];
    const read = `${lineage.clr ? 'Reads' : 'Sums'} all ${formatCountOf(genes, features)} of ${lineage.matrixLabel}`;
    const what = whole
      ? `${read} once for each cell's ${size}`
      : `${read} in ${formatCountOf(cells, 'cell')}${known === 0 ? '' : ' more'} for their ${sizes}`;
    return { ms, bytes, genes, cells, what, doing: lineage.clr ? CELL_MEANS_DOING : CELL_TOTALS_DOING };
  }

  /**
   * What changing the expression values by `change` would read
   * (`cellTotalsCostOf` of the mapped matrix): null when it reads nothing
   * more (no normalization and no median to take, an obs column of totals,
   * totals already kept or a computed total over more cells). `change`
   * names any of the switches and the proteins' values, merged over the
   * setting now, and `target` as the action takes it (`'fixed'`,
   * `'median'`: the median is taken from the cells' totals, `medianTarget`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{normalize?: boolean, log1p?: boolean, target?: 'fixed'|'median', proteins?: import('../../../data/expression-transform.js').ProteinValues}} change
   * @returns {Promise<{ms: number|null, bytes: number|null, genes: number, cells: number, what: string}|null>}
   */
  async expressionTransformCost(change) {
    const now = this.getExpressionTransform();
    const asked = requireExpressionSetting({
      normalize: change.normalize ?? now.normalize, log1p: change.log1p ?? now.log1p, target: now.target, proteins: change.proteins ?? now.proteins,
    });
    // The mapped proteins may be read from another matrix for them.
    const mapping = change.proteins === undefined ? this.dataMapping : this._mappingOfValues(asked);
    if (mapping !== this.dataMapping) return this.mappingTotalsCost(mapping, asked);
    const shown = this.shownTransformFor(this.dataMapping, asked);
    const loader = this.varFieldLoader ?? null;
    if (loader === null) return null;
    await this.settledTotalsPlan();
    if (change.target === 'median') await this._readRecordedTotals(baseVarLoader(loader), this._shownLineage());
    const median = change.target === 'median' && this._medianSource().from === 'open';
    if (!shown.normalize && !median) return null;
    return this.cellTotalsCostOf({ base: baseVarLoader(loader), lineage: this._shownLineage() });
  }

  /**
   * Where a median target taken now would take the cells' totals from, the
   * first that applies (`medianTarget`): the obs field of totals the
   * transform reads, over every cell of the file (`file`, when the file can
   * be read past the open cells); else a computed total of the mapped
   * matrix over more cells than the transform's totals reach (`computed`:
   * QC metrics' `total_counts`, `adoptComputedTotals`, read over the file;
   * a frozen median of it is no library size, so it feeds nothing back);
   * else the cells' totals the transform reads or sums, over the open cells
   * genes are read for (`open`). `cells`: how many cells that is, before
   * zero totals are left out; `key`: the column read over the file.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {{from: 'file'|'computed'|'open', key: string|null, cells: number}}
   * @private
   */
  _medianSource() {
    const plan = this.cellTotalsPlan();
    const fileReads = typeof this._fileObsValues === 'function';
    if (plan.field !== null && fileReads) return { from: 'file', key: plan.field, cells: this.cellIdentity?.nOriginal ?? this.pointCount };
    const kept = keptLibrarySizes(this._shownLineage());
    const known = Math.min(kept?.readTo ?? this._geneReadTo(), this.pointCount);
    const mapping = this.dataMapping ?? null;
    const computed = !fileReads || mapping?.expression == null ? [] : (this._computedTotals ?? [])
      .filter(each => each.expression === mapping.expression && each.modality === (mapping.modality ?? null) && each.cells > known)
      .sort((a, b) => b.cells - a.cells);
    if (computed.length > 0) return { from: 'computed', key: computed[0].key, cells: computed[0].cells };
    return { from: 'open', key: null, cells: known };
  }

  /**
   * How many cells a median taken now would be taken over (before zero
   * totals are left out): what the (i) of a median compares with the cells
   * it was taken over, to offer taking it again.
   *
   * @this {import('../core/data-state.js').DataState}
   * @returns {number}
   */
  medianCellsNow() {
    return this._medianSource().cells;
  }

  /**
   * The median of the cells' totals of the mapped matrix, frozen as a target
   * (`{rule: 'median', sum, cells}`): taken over the cells whose totals are
   * known now (`_medianSource`), their finite totals above 0 (a cell of no
   * count says nothing of the cells' size), `cells` their count. Summing the
   * totals is heavy work, asked for by `heavy` first (`cellTotalsForChange`).
   * Refused when no cell has a total above 0.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{signal?: AbortSignal|null, heavy?: ((estimate: Object) => Promise<void>)|null}} [options]
   * @returns {Promise<import('../../../data/expression-transform.js').ExpressionTarget>}
   */
  async medianTarget({ signal = null, heavy = null } = {}) {
    if ((this.varFieldLoader ?? null) === null) throw Object.assign(new RangeError('This dataset has no expression matrix to take the median of its cells\' totals.'), { code: 'expression-matrix-missing' });
    await this.settledTotalsPlan({ signal });
    await this._readRecordedTotals(baseVarLoader(this.varFieldLoader), this._shownLineage(), signal);
    // Of the open cells' totals: once genes are read for some.
    const held = this._medianSource().from === 'open' ? this.whenGenesHeld?.(signal) ?? null : null;
    if (held !== null) await held;
    return useOpenCells(() => this._medianTargetOfOpenCells({ signal, heavy }), signal);
  }

  /**
   * `medianTarget`, the open cells in use.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  async _medianTargetOfOpenCells({ signal, heavy }) {
    const source = this._medianSource();
    let totals;
    let length;
    if (source.from === 'open') {
      const sizes = await this.cellTotalsForChange({ base: baseVarLoader(this.varFieldLoader), lineage: this._shownLineage(), signal, heavy });
      totals = sizes.totals;
      length = Math.min(sizes.readTo, totals.length);
    } else {
      totals = await this._fileObsValues(/** @type {string} */ (source.key), signal);
      length = totals.length;
    }
    const values = allocateTypedArray(Float64Array, length, 'The cells\' totals a median is taken over');
    let cells = 0;
    for (let i = 0; i < length; i++) {
      const total = totals[i];
      if (Number.isFinite(total) && total > 0) values[cells++] = total;
    }
    if (cells === 0) throw Object.assign(new RangeError('No cell has a total count above 0, so the cells\' totals have no median.'), { code: 'cell-totals-no-median' });
    return medianTargetOf(medianInPlace(values, cells), cells);
  }

  /**
   * How an obs column is read over every cell of the file, past the open
   * cells (`app/compute/computed-data.js` gives it: the reader's
   * `fillObsValues` with no scope): what a median of a stored or computed
   * total is taken over. Null: only the open cells can be read.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {((key: string, signal: AbortSignal|null) => Promise<Float64Array>)|null} read
   */
  provideFileObsValues(read) {
    this._fileObsValues = read;
  }

  /**
   * The computed columns of the cells' totals of a matrix (QC metrics'
   * `total_counts`), told after every mount (`app/compute/computed-data.js`):
   * each by its key, the matrix it sums (`expression` as the data mapping
   * names it, `modality`) and the cells it was computed on. A median target
   * may be taken over one (`_medianSource`); the transform divides by none
   * but one that `divides` a matrix made with it (`libraryTotalCandidates`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {ReadonlyArray<{key: string, expression: string, modality: string|null, cells: number, divides: boolean}>} totals
   */
  adoptComputedTotals(totals) {
    this._computedTotals = Object.freeze([...totals]);
  }

  /**
   * What applying the data mapping `mapping` would read for the cells'
   * totals: null unless the expression values it shows are normalized and
   * its matrix's totals are to be summed (another matrix than now, or the
   * same one now taking the transform). Reads the other matrix's gene list
   * to price it (`mappingVarLoaderOf`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Object} mapping
   * @param {import('../../../data/expression-transform.js').ExpressionSetting} [asked] - The Expression values asked with it
   * @returns {Promise<{ms: number|null, bytes: number|null, genes: number, cells: number, what: string}|null>}
   */
  async mappingTotalsCost(mapping, asked = this.getExpressionTransform()) {
    if (mapping?.expression == null || !this.shownTransformFor(mapping, asked).normalize) return null;
    const sameMatrix = matrixKey(mapping) === matrixKey(this.dataMapping) && this.varFieldLoader != null;
    if (sameMatrix) return this.cellTotalsCostOf({ base: baseVarLoader(this.varFieldLoader), lineage: this._shownLineage() });
    const known = this._cellTotalLineages?.get(matrixKey(mapping)) ?? null;
    const { geneList, varFieldLoader } = await this.mappingVarLoaderOf(mapping);
    // A lineage made here for pricing only is not kept: the change makes its own.
    const lineage = known ?? this._cellTotalsLineage(geneList.fields, mapping);
    return this.cellTotalsCostOf({ base: varFieldLoader, lineage });
  }

  /**
   * The cells' totals a change needs, read now, before anything shown
   * changes: priced first and asked for as heavy work by `heavy` (the
   * action's `ctx.heavy`; null: the person acting, who saw the price), then
   * read (`signal` stops it). Every change that needs totals not kept yet
   * reads them here.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{base: Function, lineage: Object, readTo?: number, signal?: AbortSignal|null,
   *   heavy?: ((estimate: Object) => Promise<void>)|null}} change
   * @returns {Promise<import('../../../data/library-sizes.js').LibrarySizes>}
   */
  async cellTotalsForChange({ base, lineage, readTo = this._geneReadTo(), signal = null, heavy = null }) {
    if (heavy !== null) {
      const cost = await this.cellTotalsCostOf({ base, lineage, readTo });
      if (cost !== null) await heavy({ ms: cost.ms, bytes: cost.bytes, what: cost.what, doing: cost.doing });
    }
    return this._lineageLibrarySizes(base, lineage, { readTo, signal });
  }

  /**
   * What the cells' totals of the values shown would read for genes read
   * for open cells `[0, readTo)` (the gene sample grown: `gene-sample.js`
   * `geneSampleCost` adds it), or for `cells` cells read again
   * (`reread`: `cells.open`, whose new reading sums them anew, or, grown in
   * place, for the cells added); null when the values shown are not
   * normalized or their totals come from an obs column.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{readTo?: number, reread?: number|null}} [options]
   */
  async shownCellTotalsCost({ readTo = this._geneReadTo(), reread = null } = {}) {
    const parts = shownLoaderParts(this.varFieldLoader);
    if (parts === null || !parts.transform.normalize) return null;
    if (reread === null) return this.cellTotalsCostOf({ base: parts.base, lineage: parts.lineage, readTo });
    // A new reading drops every kept total: a lineage of its own, none kept.
    const fresh = this._cellTotalsLineage(parts.lineage.genes, this.dataMapping);
    return this.cellTotalsCostOf({ base: parts.base, lineage: fresh, readTo: 0, added: this._geneReadTo(reread) });
  }

  /**
   * The cells' totals the values shown need for the open cells genes are
   * read for (`readTo`, by default the gene sample's), read now when they
   * are summed over the matrix and do not reach them yet (genes read for
   * more cells, the open cells grown): what the change that adds the cells
   * reads, asked for by its `heavy`, so no later read sums the matrix.
   * Nothing when the values shown are not normalized.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{readTo?: number, signal?: AbortSignal|null, heavy?: ((estimate: Object) => Promise<void>)|null}} [options]
   */
  async prepareCellTotals({ readTo = this._geneReadTo(), signal = null, heavy = null } = {}) {
    const parts = shownLoaderParts(this.varFieldLoader);
    if (parts === null || !parts.transform.normalize) return;
    const kept = keptLibrarySizes(parts.lineage);
    if (kept !== null && kept.readTo >= readTo) return;
    await this.cellTotalsForChange({ base: parts.base, lineage: parts.lineage, readTo, signal, heavy });
  }

  /**
   * Whether a feature of another modality that was opened, shown now or not,
   * takes other values under `asked` than now, of its matrix or of another:
   * it may where the mapped matrix does not, and holds the ones it was read in.
   * @this {import('../core/data-state.js').DataState}
   * @param {import('../../../data/expression-transform.js').ExpressionSetting} asked
   */
  featureValuesChange(asked) {
    const read = (field, values) => {
      const mapping = this.featureMapping(this.featureOf(field)._sourceField.modality, this.dataMapping, values);
      return `${mapping.expression} ${transformKey(this.shownTransformFor(mapping, values))}`;
    };
    return this.openedFeatures().some(field => read(field, asked) !== read(field, this.getExpressionTransform()));
  }

  /**
   * Change the expression values. Normalizing reads the cells' totals
   * first (an obs total, else every gene once), and the proteins' centered
   * log ratio every protein once; then the genes of each matrix whose values
   * change are shown in the new ones: a view colored by a gene keeps it,
   * read again, and its color range and filter are dropped (they
   * were in the other units) and said in one line, unless `origin` is
   * `session`: a state put back, whose own filters and colors follow. Asked of a matrix that does not take it, the setting is kept
   * as asked and its values stay as stored (`offered` false), unless the part
   * of it is among `requireOffered`, which refuses. `heavy`: asks for the
   * totals' pass as heavy work (`cellTotalsForChange`). `followProteins`:
   * proteins mapped are read from the matrix that holds the values asked of
   * them (`matrixOfValues`), the data mapping's changed with the setting; a
   * state put back has a mapping of its own.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {import('../../../data/expression-transform.js').ExpressionSetting} next
   * @param {{signal?: AbortSignal|null, requireOffered?: Array<'genes'|'proteins'|'dsb'>, heavy?: ((estimate: Object) => Promise<void>)|null,
   *   origin?: 'session'|'user', followProteins?: boolean}} [options]
   * @returns {Promise<{changed: boolean, shown: Object, dropped: import('./carried-choices.js').DroppedChoice[]}>}
   */
  async setExpressionTransform(next, { signal = null, requireOffered = [], heavy = null, origin = 'user', followProteins = false } = {}) {
    const asked = requireExpressionSetting(next);
    await this.whenGenesListed?.();
    // It reads the open cells over several turns: after a change of them under way, and the next one after it.
    return useOpenCells(() => this._changeExpressionTransform(asked, { signal, requireOffered, heavy, origin, followProteins }), signal);
  }

  /**
   * `setExpressionTransform`, the open cells in use.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  async _changeExpressionTransform(asked, { signal, requireOffered, heavy, origin, followProteins }) {
    // Whether a matrix takes it is read from its values once it is open, and again after each change of the open cells.
    if (!isStoredSetting(asked)) await this.whenMappingCompleted?.(signal);
    for (const part of requireOffered) {
      const offer = part === 'genes' ? this.geneValuesOffer() : this.proteinValuesOffer();
      // The values of dsb are offered where they are, the others where the counts are.
      const refused = part === 'dsb' ? /** @type {{modality: string|null, dsb: string}} */ (offer).modality === null ? offer.reason : /** @type {{dsb: string|null}} */ (offer).dsb : offer.offered ? null : offer.reason;
      if (refused !== null) throw Object.assign(new RangeError(/** @type {string} */ (refused)), { code: 'expression-values-not-offered' });
    }
    const mapping = followProteins ? this._mappingOfValues(asked) : this.dataMapping;
    if (mapping !== this.dataMapping) {
      const { dropped } = await this.applyDataMapping(mapping, { origin, heavy, expression: asked, signal });
      return { changed: true, shown: this.getShownExpressionTransform(), dropped };
    }
    const shown = this.shownTransformFor(this.dataMapping, asked);
    const before = this.getShownExpressionTransform();
    // The target held while not normalized is part of the setting, though it changes no value then.
    const sameAsked = sameSetting(asked, this.getExpressionTransform());
    const featuresChange = this.featureValuesChange(asked);
    const sameShown = transformKey(shown) === transformKey(before);
    if (sameShown && !featuresChange) {
      this._expressionTransform = asked;
      if (!sameAsked) this.emit('expression:changed', { asked, shown });
      return { changed: !sameAsked, shown, dropped: [] };
    }
    const current = this.varFieldLoader ?? null;
    if (current === null || this._varGeneList == null) {
      this._expressionTransform = asked;
      this.emit('expression:changed', { asked, shown });
      return { changed: true, shown, dropped: [] };
    }
    const base = baseVarLoader(current);
    const lineage = this._shownLineage();
    // The heavy part first, asked for and cancellable, before anything shown changes.
    if (shown.normalize) await this.cellTotalsForChange({ base, lineage, signal, heavy });
    const step = await this.stageVarAxisReplacement({
      geneList: this._varGeneList,
      varFieldLoader: base,
      sameAxis: true,
      sameMatrix: sameShown,
      transform: shown,
      lineage,
      unitsChanged: !sameShown,
      asked,
      heavy,
    });
    step.commit();
    this._expressionTransform = asked;
    this.emit('expression:changed', { asked, shown });
    if (origin !== 'session') sayLosses(step.dropped);
    return { changed: true, shown, dropped: step.dropped };
  }
}
