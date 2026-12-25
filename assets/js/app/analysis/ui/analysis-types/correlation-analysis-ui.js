/**
 * Correlation: how two variables move together within each page.
 *
 * The form is the correlation options schema's
 * (`options/correlation-options.js`): the X and Y variables (an obs field or
 * a gene, the same picker Detailed uses), the pages, Run; the method and the
 * coloring under More options. Computed by
 * `MultiVariableAnalysis.correlationAnalysis`, drawn by the `scatterplot`
 * plot type.
 */

import { NO_VALUE, formatCount, formatPValue } from '../../../../utils/format-units.js';
import { createResultTable } from '../../../ui/components/result-table.js';
import { formatDecimal } from '../../../ui/components/display-format.js';
import { FormBasedAnalysisUI } from './base/form-based-analysis.js';
import { coefficientName, correlationResultsToCSV } from '../../shared/analysis-utils.js';
import { createVariableControl } from '../shared/variable-selector.js';
import { PageSelectorComponent } from '../shared/page-selector.js';
import { pageGroupsOf } from '../../data/page-groups.js';
import { CORRELATION_OPTIONS, correlationGenes } from '../../options/correlation-options.js';
import { PLAIN_QUOTE } from '../../../actions/targets/names.js';
import { finiteOrNull, isFiniteNumber } from '../../../utils/number-utils.js';
import { createResultEnvelope, requireNamedGenes } from '../../shared/analysis-result-session.js';
import { correlationVariableProblem, restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { refusedAsSet } from '../../shared/run-refusals.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';
import { PLACES, placePath } from '../../../../words/place-names.js';
import { valuesNoteOfGenes } from '../../../../data/expression-words.js';
import { transformKey } from '../../../../data/expression-transform.js';

function requireCorrelationVariable(variable, label) {
  const problem = correlationVariableProblem(variable, label);
  if (problem !== null) throw new TypeError(problem);
}

function requireReadyPageData(pageData, pageIds, variableKey) {
  if (!Array.isArray(pageData)) {
    throw new TypeError(
      `Correlation readiness for "${variableKey}" must return an array`
    );
  }
  if (pageData.length !== pageIds.length) {
    throw new Error(
      `Correlation readiness for "${variableKey}" returned ${pageData.length} ` +
      `pages instead of ${pageIds.length}`
    );
  }

  const expectedPageIds = new Set(pageIds);
  const seenPageIds = new Set();
  for (const page of pageData) {
    if (
      page === null ||
      typeof page !== 'object' ||
      Array.isArray(page) ||
      typeof page.pageId !== 'string' ||
      !expectedPageIds.has(page.pageId) ||
      page.values === null ||
      typeof page.values !== 'object' ||
      !Number.isSafeInteger(page.values.length) ||
      page.cellIndices === null ||
      typeof page.cellIndices !== 'object' ||
      !Number.isSafeInteger(page.cellIndices.length) ||
      page.values.length !== page.cellIndices.length
    ) {
      throw new TypeError(
        `Correlation readiness for "${variableKey}" returned invalid page data`
      );
    }
    if (seenPageIds.has(page.pageId)) {
      throw new TypeError(
        `Correlation readiness for "${variableKey}" duplicated page "${page.pageId}"`
      );
    }
    seenPageIds.add(page.pageId);
  }
}


/**
 * @typedef {{ type: 'continuous_obs'|'gene_expression', key: string }} CorrelationVariable
 */

/**
 * Why a page's correlation is undefined: a variable constant in its cells
 * (`computeCorrelation`'s `constant`), named.
 *
 * @param {{constant: 'x'|'y'|'both', xLabel: string, yLabel: string}} result - `xLabel`/`yLabel`:
 *   what each axis's values are (`geneValueLabel`)
 * @returns {string}
 */
function constantCorrelationReason(result) {
  if (result.constant === 'both') return 'both variables are constant in these cells';
  return `${result.constant === 'x' ? result.xLabel : result.yLabel} is constant in these cells`;
}

/** The page a correlation is of. */
const pageOf = result => String(result.pageName || 'Page');

/** How strong a correlation is, in words, by its size whichever way it goes. */
function strengthOf(r) {
  const size = Math.abs(r);
  if (size >= 0.8) return 'Very strong';
  if (size >= 0.6) return 'Strong';
  if (size >= 0.4) return 'Moderate';
  return size >= 0.2 ? 'Weak' : 'Very weak or none';
}


/** A correlation's name, the options schema's own. */
const METHOD_LABELS = Object.freeze(Object.fromEntries(CORRELATION_OPTIONS.entry('method').choices.map(choice => [choice.value, choice.label])));

export class CorrelationAnalysisUI extends FormBasedAnalysisUI {
  static getRequirements() {
    return {
      // Correlation has its own page selector.
      minPages: 0,
      maxPages: null,
      description: 'Select pages to analyze'
    };
  }

  _getTitle() {
    return 'Correlation';
  }

  _getClassName() {
    return 'correlation-analysis';
  }

  constructor(options) {
    super(options);
    this._plotContainerIdBase = this._instanceId ? `${this._instanceId}-correlation-analysis-plot` : 'correlation-analysis-plot';
    this._pageSelector = null;
    this._pageSelectContainer = null;
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  _getOptionsSchema() {
    return CORRELATION_OPTIONS;
  }

  _getOptionsContext() {
    return {
      variableExists: (type, key) => this._hasField(type, key),
      categoricalFields: this.dataLayer.getAvailableVariables('categorical_obs').map(variable => ({ key: variable.key })),
      createVariableControl: (entry, value, onChange, onNaming) => this._createVariableControl(entry, value, onChange, onNaming)
    };
  }

  /** The X / Y picker: an obs field or a gene, as in Detailed. */
  _createVariableControl(entry, value, onChange, onNaming) {
    const axis = entry.key === 'variableX' ? 'x' : 'y';
    return createVariableControl({
      dataLayer: this.dataLayer, entry, value, onChange, onNaming,
      idPrefix: this._instanceId ? `${this._instanceId}-correlation-${axis}` : `correlation-${axis}`,
    });
  }

  _getRunBlocker(options) {
    if (options.variableX === null || options.variableY === null) return 'Choose the X and Y variables';
    if (options.variableX.type === options.variableY.type && options.variableX.key === options.variableY.key) {
      return refusedAsSet('X and Y are the same variable');
    }
    if (this.getSelectedPages().length === 0) return 'Select at least one page';
    return null;
  }

  /** Its values line, though it has no "Expression matrix" option: said while an axis is a gene. @override */
  _showsValuesLine() {
    return true;
  }

  /** Of each axis that is a gene: of two modalities, each is in its own values. @override */
  _valuesNote(options) {
    const genes = correlationGenes(options);
    return genes.length === 0 ? null : valuesNoteOfGenes(genes.map(gene => ({ gene, ...this.dataLayer.valuesOfGene(gene) })), placePath(PLACES.dataMapping, PLACES.expressionValues));
  }

  /** Whether an axis is a gene of the mapped matrix. @private */
  _readsMapped(options) {
    return correlationGenes(options).some(key => (this.dataLayer.state.featureNamed?.(key) ?? null) === null);
  }

  /** None of the mapped matrix's where no axis is a gene of it: a feature's are said with it (`_arraysRead`). @override */
  _valuesRead(options) {
    return this._readsMapped(options) ? super._valuesRead(options) : null;
  }

  /** @override */
  _codeOfMatrix(options) {
    return this._readsMapped(options) ? super._codeOfMatrix(options) : '';
  }

  /**
   * With the axes that are features of another modality, whose values the
   * data mapping's roles say nothing of: the matrix they are read from, what
   * it is shown in and the cells it is read for.
   * @override
   */
  _arraysRead(options) {
    const { state } = this.dataLayer;
    const features = correlationGenes(options).flatMap(key => {
      const modality = state.featureNamed?.(key)?.modality ?? null;
      if (modality === null || !this.dataLayer.holdsGene(key)) return [];
      const { expression, log1p } = state.featureMapping(modality);
      const read = [modality, expression, JSON.stringify(log1p), transformKey(this.dataLayer.valuesOfGene(key).transform), this.dataLayer.geneSampleOf([key])?.cells ?? 'every cell'];
      return [{ key, name: key, result: null, made: true, digest: read.join(' '), own: null, among: null, code: '' }];
    });
    return [...super._arraysRead(options), ...features];
  }

  /** @override */
  _geneSampleNow(options) {
    return this.dataLayer.geneSampleOf(correlationGenes(options));
  }

  /** Its genes are its axes'. @override */
  _resultGeneSample(result) {
    const sample = this._geneSampleNow(result?.metadata ?? null);
    return sample === null ? null : { cells: sample.cells, of: sample.of, groups: [] };
  }

  _renderFormLead(wrapper) {
    const pages = this.dataLayer.getPages();
    if (!Array.isArray(pages) || pages.length === 0) return;
    this._pageSelectContainer = document.createElement('div');
    wrapper.appendChild(this._pageSelectContainer);
    this._pageSelector = new PageSelectorComponent({
      dataLayer: this.dataLayer,
      container: this._pageSelectContainer,
      onSelectionChange: pageIds => this._takePersonsPages(pageIds),
      onColorChange: (pageId, color) => this.dataLayer?.setPageColor?.(pageId, color),
      showColorPicker: true,
      showCellCounts: true,
      showSelectAll: true,
      initialSelection: this.getSelectedPages(),
      includeDerivedPages: true,
      getCellCountForPageId: pageId => this.dataLayer.getCellCountForPageId(pageId)
    });
  }

  // ===========================================================================
  // Run
  // ===========================================================================

  /** @override */
  _takesCellSample() {
    return true;
  }

  /** A variable is a gene, read whole, or a column of the cells. @override */
  _runComputes(options) {
    return [options.method, options.variableX?.type, options.variableY?.type].join(', ');
  }

  async _runAnalysisImpl(options, requestId, job, cells) {
    requireCorrelationVariable(options.variableX, 'Correlation X variable');
    requireCorrelationVariable(options.variableY, 'Correlation Y variable');
    // Each page's cells the run takes; a first pass correlates those in its sample.
    const pages = pageGroupsOf(cells, this._comparedPages(options));
    // Every page in its swatch's color, whatever order the pages were picked in.
    const pageColors = new Map(this._pageSelector?.getPageColors?.() || []);
    const colorBy = options.colorBy === '' ? null : options.colorBy;
    const readinessRequests = [
      { type: options.variableX.type, variableKey: options.variableX.key, cellGroups: pages },
      { type: options.variableY.type, variableKey: options.variableY.key, cellGroups: pages },
      ...(colorBy === null ? [] : [{ type: 'categorical_obs', variableKey: colorBy, cellGroups: pages }])
    ];
    // Each variable is read in turn before the computation.
    for (const request of readinessRequests) {
      job?.step(`Reading ${request.variableKey}`);
      const readyPageData = await this.dataLayer.getDataForPages({
        ...request,
        silent: true,
        signal: job?.signal ?? null,
        owner: job?.id ?? null,
        inputs: cells.inputs
      });
      if (!this._isCurrentAnalysisRequest(requestId)) return null;
      requireReadyPageData(readyPageData, pages.groups.map(page => page.id), request.variableKey);
    }
    const correlationResults = await this.multiVariableAnalysis.correlationAnalysis({
      varX: options.variableX,
      varY: options.variableY,
      pages,
      method: options.method,
      colorBy: colorBy === null ? null : { type: 'categorical_obs', key: colorBy },
      inputs: cells.inputs,
      job,
      isCurrent: () => this._isCurrentAnalysisRequest(requestId),
      registerInvalidationCleanup: cleanup => this._registerAnalysisInvalidationCleanup(requestId, cleanup)
    });
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    for (const result of correlationResults) {
      if (result.pageId && pageColors.has(result.pageId)) result.pageColor = pageColors.get(result.pageId);
    }
    if (colorBy !== null) {
      // Each category of the field colored by, in its legend's color and name: the same key on every page.
      const labels = new Set();
      for (const result of correlationResults) for (const label of result.colorValues) labels.add(label);
      const categoryKey = this.dataLayer.categoryKeyOf(colorBy, labels, (await cells.inputs.field(colorBy)).field);
      for (const result of correlationResults) result.categoryKey = categoryKey;
    }
    return this._buildResult(correlationResults, { method: options.method, variableX: options.variableX, variableY: options.variableY, colorBy });
  }

  /** @override */
  colorsDrawn() {
    const { metadata = null, data = [] } = this._lastResult ?? {};
    return metadata === null || metadata.colorBy === null ? [] : [{ field: metadata.colorBy, names: data[0].categoryKey.filter(({ value }) => value !== null).map(({ name }) => name) }];
  }

  /** @override */
  _rebuildForDisplay() {
    const result = this._lastResult;
    return result ? this._buildResult(result.pages, result.metadata) : null;
  }

  /**
   * The result as shown: each page's points and correlation as the run left
   * them, the key of their colors as the legend of their field lists and
   * colors its categories now.
   */
  _buildResult(pages, metadata) {
    const { colorBy } = metadata;
    return {
      type: 'correlation',
      plotType: 'scatterplot',
      data: colorBy === null ? pages : pages.map(page => ({ ...page, colorVariable: colorBy, categoryKey: this.dataLayer.groupsListed(colorBy, page.categoryKey, ({ name }) => name) })),
      options: {
        showTrendline: true,
        showR2: true,
        showConfidenceInterval: true
      },
      title: 'Correlation',
      // What each axis's values are, as read (a gene's with its units).
      subtitle: `${pages[0].xLabel} vs ${pages[0].yLabel}`,
      metadata,
      pages
    };
  }

  // ===========================================================================
  // Custom Result Rendering
  // ===========================================================================

  async _showResult(result, requestId) {
    return this._renderPreviewPlot({
      result,
      requestId,
      containerId: this._plotContainerIdBase,
      expandable: true
    });
  }

  // ===========================================================================
  // Modal Rendering - Overrides from FormBasedAnalysisUI
  // ===========================================================================

  _renderModalStats(container) {
    const results = this._lastResult?.data ?? [];
    const coefficient = coefficientName(this._lastResult?.metadata?.method);
    container.replaceChildren(createResultTable({
      label: 'Correlation of each page',
      columns: [
        { key: 'page', title: 'Page', words: pageOf },
        { key: 'r', title: coefficient, number: result => result.r ?? NaN, text: r => formatDecimal(r, 3) },
        { key: 'r2', title: 'R²', number: result => result.rSquared ?? NaN, text: share => formatDecimal(share, 3) },
        { key: 'p', title: 'p', number: result => result.pValue ?? NaN, text: formatPValue, ascending: true },
        { key: 'n', title: 'n', hint: 'Cells with a value of both', number: result => result.n ?? result.xValues?.length ?? NaN, text: formatCount },
      ],
      rows: results,
      empty: 'No page has a correlation.',
    }).element);
  }

  _renderModalAnnotations(container) {
    const read = (this._lastResult?.data ?? []).filter(result => !result.error && (result.constant || isFiniteNumber(result.r)));
    container.replaceChildren(createResultTable({
      label: 'What each correlation means',
      columns: [
        { key: 'page', title: 'Page', words: pageOf },
        { key: 'direction', title: 'Direction', words: ({ r }) => (!isFiniteNumber(r) ? NO_VALUE : r > 0 ? 'Positive' : r < 0 ? 'Negative' : 'None') },
        // A variable constant in a page: no correlation there to read.
        { key: 'strength', title: 'Strength', words: result => (isFiniteNumber(result.r) ? strengthOf(result.r) : `Undefined: ${constantCorrelationReason(result)}`) },
      ],
      rows: read,
      empty: 'No page has a correlation.',
    }).element);
  }

  /** Every page's correlation: its statistics, the method and the cells. */
  tableFile() {
    const results = this._lastResult?.data;
    if (!Array.isArray(results) || results.length === 0) return null;
    return { name: this._fileNameOf(this._lastResult), csv: correlationResultsToCSV(results, this._lastResult?.metadata || {}) };
  }

  /**
   * The shown result for a session: each page's statistics and plotted
   * points, variables by key.
   * @returns {null|{kind: 'correlation', version: number, payload: unknown}}
   */
  /** @override */
  _runWords({ data, metadata }) {
    return `${PLAIN_QUOTE(data[0].xLabel)} against ${PLAIN_QUOTE(data[0].yLabel)}, ${METHOD_LABELS[metadata.method]} correlation, in ${data.map(page => PLAIN_QUOTE(page.pageName)).join(', ')}`;
  }

  /**
   * One row per page: r, r squared, p and the cells, as an agent reads the
   * result (`describeResult`).
   * @override
   */
  _resultTable(result, top) {
    const pages = Array.isArray(result?.data) ? result.data : [];
    const method = result?.metadata?.method ?? null;
    const cellsOf = page => (Number.isFinite(page.n) ? page.n
      : (Array.isArray(page.xValues) || ArrayBuffer.isView(page.xValues) ? page.xValues.length : null));
    return {
      columns: ['page', 'method', 'r', 'r_squared', 'p_value', 'cells'],
      rows: pages.slice(0, top).map(page => [
        String(page.pageName ?? ''), method, finiteOrNull(page.r),
        Number.isFinite(page.rSquared) ? page.rSquared : (Number.isFinite(page.r) ? page.r * page.r : null),
        finiteOrNull(page.pValue), cellsOf(page)
      ]),
      total: pages.length
    };
  }

  /** @override */
  _keptParts() {
    return ['pages', 'metadata'];
  }

  _exportResult() {
    const { pages, metadata, options } = this._lastResult;
    return createResultEnvelope('correlation', { pages, metadata, options });
  }

  /**
   * Restore a result written by `exportResult()`, with the variables, the
   * color labels and the pages it ran on: the fields and the pages it names
   * are not asked of the dataset. Refused when it names a gene the open
   * dataset lacks.
   * @param {null|Object} envelope
   * @returns {Promise<void>}
   */
  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    const { pages, metadata, options } = restoredResultPayload(envelope, 'correlation');
    const genes = correlationGenes(metadata);
    if (genes.length > 0) await requireNamedGenes(this.dataLayer, genes, 'The correlation result');
    await this._restoreAnalysisResult({ ...this._buildResult(pages, metadata), options }, envelope.provenance);
  }

  destroy() {
    if (this._destroyPromise != null) return this._destroyPromise;
    this._isDestroyed = true;
    try {
      this._pageSelector?.destroy();
    } catch (error) {
      this._notifications.error(`Correlation cleanup failed: ${sayFailure(error)}`, { ...failureDetails(error), category: 'analysis' });
    }
    this._pageSelector = null;
    this._pageSelectContainer = null;
    return super.destroy();
  }

}

export function createCorrelationAnalysisUI(options) {
  const ui = new CorrelationAnalysisUI(options);
  ui.init(options.container);
  return ui;
}
