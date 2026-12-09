/**
 * Marker genes: the genes that mark each category of a field.
 *
 * The form is the marker options schema's (`options/marker-options.js`):
 * Group by, Compare against (the rest or one group), Run; groups and cells,
 * test, filters and ranking under More options. A small group is skipped,
 * pooled or tested and flagged by its policy, never an error. The result
 * keeps every gene's statistics for every group, so the filters, ranking and
 * the number shown re-apply at once without testing again
 * (`genes-panel/marker-selection.js`). It shows as a ranked list or a
 * heatmap (clustered or not; its groups, clustered, take their field's
 * dendrogram when it orders them, `shared/dendrogram-order.js`); its one
 * result line says what was compared, and its (i) the groups not tested,
 * pooled or tested on few cells, each with why, the dendrogram the groups
 * took or why they took none, and a cached answer with Recompute.
 *
 * @module ui/analysis-types/genes-panel-ui
 */

import { FormBasedAnalysisUI, figureOf as resultFigureOf } from './base/form-based-analysis.js';
import { payloadOf } from '../../plots/plot-picture.js';
import { GenesPanelController } from '../../genes-panel/genes-panel-controller.js';
import { markerMatrix } from '../../genes-panel/expression-matrix-builder.js';
import { MARKER_DISPLAY_KEYS, markerDisplayOf, rankGroupGenes, selectMarkers } from '../../genes-panel/marker-selection.js';
import { HoverContext } from '../components/hover-context.js';
import { downloadCSV } from '../../shared/analysis-utils.js';
import { downloadBlob } from '../../../utils/download.js';
import { geneNameColumns, toCSVCell } from '../../operations/csv-export.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { DEFAULTS } from '../../genes-panel/constants.js';
import { CORRECTION_LABELS, MARKER_OPTIONS, TEST_METHOD_LABELS } from '../../options/marker-options.js';
import { HEATMAP_VIEW_CHOICES, HEATMAP_VIEW_KEYS, HEATMAP_VIEW_SWITCHES, MARKER_SHOW_CHOICES } from '../../options/analysis-views.js';
import { listNames, namedError, quoteName } from '../../../actions/targets/names.js';
import { countGeneFamilies, formatGmt, geneIdentities } from '../../shared/gene-sets.js';
import { buttonClassName, createSegmented } from '../../../ui/components/controls.js';
import { createResultEnvelope, requireDatasetGenes } from '../../shared/analysis-result-session.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { formatBytes, formatDuration, formatCount, formatCountOf, formatPValue } from '../../../../utils/format-units.js';
import { MARKER_RESULT_BYTES_PER_GROUP_GENE } from '../../genes-panel/marker-discovery-engine.js';
import { residencyBudgetBytes } from '../../../../data/memory-budget.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';
import { GENES_READ_PLACE } from '../../../../data/gene-read-plan.js';
import { describeValues } from '../../../../data/expression-transform.js';
import { dendrogramOrderFact } from '../../shared/dendrogram-order.js';
import { copyText } from '../../../utils/clipboard.js';
import { loadAppCode } from '../../../app-code.js';

/**
 * The heatmap of a shown marker result (its means of the shown markers by
 * group, ordered by the clustering it was built with); null when no gene
 * passes the filters, which draws no plot.
 *
 * @param {{data: {matrix: Object|null}}} result - A shown result
 * @returns {import('../../plots/plot-picture.js').FigureDrawing|null}
 */
function figureOf(result) {
  return result.data.matrix === null ? null : resultFigureOf(/** @type {any} */ (result));
}

/** The description of a marker gene set, in a GMT file and to a notebook. */
const MARKER_GENE_SET_DESCRIPTION = 'Cellucid marker genes';

/** The Wilcoxon p-value conventions as the form names them. */
const P_CONVENTION_NAMES = Object.freeze(Object.fromEntries(
  MARKER_OPTIONS.entry('pConvention').choices.map(choice => [choice.value, choice.label])
));

/** The labels the sentences of a marker result name its settings by: the options schema's own. */
const MIN_CELLS_LABEL = MARKER_OPTIONS.entry('minCells').label;
const SMALL_GROUPS = MARKER_OPTIONS.entry('smallGroups');
const SMALL_GROUP_LABELS = Object.freeze(Object.fromEntries(SMALL_GROUPS.choices.map(choice => [choice.value, choice.label])));
const GROUPS_AND_CELLS = MARKER_OPTIONS.groups.find(group => group.id === SMALL_GROUPS.group).title;

/** Every one of several phrases, in a sentence: "a", "a and b", "a, b and c". */
const inWords = phrases => (phrases.length === 1 ? phrases[0] : `${phrases.slice(0, -1).join(', ')} and ${phrases.at(-1)}`);

/** "tiny (4 cells)", or among a gene sample "ionocyte (3 of 1,523 cells)". */
const groupWithCells = (group, whole) => (whole.has(group.name)
  ? `${group.name} (${formatCount(group.cells)} of ${formatCountOf(whole.get(group.name), 'cell')})`
  : `${group.name} (${formatCountOf(group.cells, 'cell')})`);

/**
 * The groups a marker run did not test, as its notification (`text`) and
 * its result line's (i) (`title`) say them: null when none was. A group is
 * not tested for having fewer cells than the run's minimum (`minCells`: Min
 * cells per group, or the 2 cells a test needs when small groups are tested
 * anyway); its cells stay in the rest. When genes are read for a sample of
 * the open cells (`metadata.geneSample`), its cells are those among the
 * sample, and a group the minimum would test on every open cell is said to
 * be skipped for too few sampled cells, with Genes read for (Session ›
 * Subsampling) as the way to test it.
 *
 * @param {{skippedGroups: ReadonlyArray<{name: string, cells: number}>, geneSample?: {cells: number, of: number, groups?: ReadonlyArray<{name: string, used: number, of: number}>}|null}} metadata
 * @param {number} minCells - The fewest cells the run tested a group with
 * @param {number|null} [minCellsOption] - Min cells per group as set, when it is the run's minimum
 * @returns {{text: string, title: string}|null}
 */
export function describeSkippedGroups(metadata, minCells, minCellsOption = minCells) {
  const skipped = metadata.skippedGroups;
  if (skipped.length === 0) return null;
  const sample = metadata.geneSample ?? null;
  const whole = new Map((sample?.groups ?? []).map(group => [group.name, group.of]));
  const bySample = skipped.filter(group => (whole.get(group.name) ?? 0) >= minCells).length;
  const count = formatCount(skipped.length);
  const text = bySample === 0
    ? `${count} skipped`
    : bySample === skipped.length
      ? `${count} skipped: too few sampled cells`
      : `${count} skipped (${formatCount(bySample)} for too few sampled cells)`;
  const one = skipped.length === 1;
  const listed = inWords(skipped.map(group => groupWithCells(group, whole)));
  // Under Min cells per group as set, or under the cells any test needs (small groups tested anyway).
  const bySetting = minCells === minCellsOption;
  const least = bySetting
    ? `a group needs at least ${formatCountOf(minCells, 'cell')} to be tested (${MIN_CELLS_LABEL})`
    : `a test needs at least ${formatCountOf(minCells, 'cell')} in a group`;
  const among = sample === null ? '' : ` among the ${formatCount(sample.cells)} of ${formatCountOf(sample.of, 'open cell')} that genes are read for`;
  const them = one ? 'it' : 'them';
  const where = `${SMALL_GROUPS.label} (More options › ${GROUPS_AND_CELLS})`;
  const remedy = bySample > 0
    ? `Read genes for more cells (${GENES_READ_PLACE}), then run again to test ${them} on more cells.`
    : bySetting
      ? `To test ${them}, choose ${SMALL_GROUP_LABELS.pool} or ${SMALL_GROUP_LABELS.test} in ${where}, or lower ${MIN_CELLS_LABEL}.`
      : `To test ${them} with the other small groups, choose ${SMALL_GROUP_LABELS.pool} in ${where}.`;
  const title = `${listed} ${one ? 'was' : 'were'} not tested: ${least}, and ${one ? 'it has' : 'each has'} fewer${among}. `
    + `${one ? 'Its cells stay' : 'Their cells stay'} in the rest. ${remedy}`;
  return { text, title };
}

/** A finite number, or null (JSON has no NaN). */
const finiteOrNull = value => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export class GenesPanelUI extends FormBasedAnalysisUI {
  static getRequirements() {
    return {
      minPages: 0,
      maxPages: null,
      description: 'Discover and visualize marker genes across cell groups',
      geneExpression: true
    };
  }

  constructor(options) {
    super(options);
    /** @type {GenesPanelController|null} */
    this._controller = null;
    /** The groups of the chosen field in the chosen cells, for the picker and Run. */
    this._groupState = { key: null, described: null, pending: null };
    /** Highly variable genes: unknown until the file is asked. */
    this._familyCounts = null;
    /** Viewer state: how the result shows, which group the table lists, the heatmap's look. */
    this._show = 'heatmap';
    this._selectedGroupId = null;
    this._heatmap = {
      transform: DEFAULTS.transform,
      colorscale: DEFAULTS.colorscale,
      clusterRows: DEFAULTS.clusterRows,
      clusterCols: DEFAULTS.clusterCols,
      distance: DEFAULTS.distance,
      linkage: DEFAULTS.linkage
    };
    /** @type {Map<HTMLElement, {context: HoverContext, binding: Object}>} */
    this._hoverOwners = new Map();
  }

  _getTitle() {
    return 'Marker genes';
  }

  _getClassName() {
    return 'genes-panel';
  }

  _getSuccessMessage(result) {
    const meta = result?.metadata;
    if (!meta) return 'Marker genes complete';
    const skipped = describeSkippedGroups(meta, meta.minCellsPerSide, this._options?.minCells ?? meta.minCellsPerSide);
    return skipped === null
      ? `Marker genes: ${formatCountOf(meta.testedCount, 'group')} tested`
      : `Marker genes: ${formatCountOf(meta.testedCount, 'group')} tested, ${skipped.text} ` +
        `(${meta.skippedGroups.map(group => group.name).join(', ')})`;
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  _getOptionsSchema() {
    return MARKER_OPTIONS;
  }

  _getOptionsContext() {
    const categoricalFields = this.dataLayer.getAvailableVariables('categorical_obs')
      .filter(variable => (variable.categoryCount ?? variable.categories?.length ?? 2) >= 2)
      .map(variable => ({ key: variable.key, categoryCount: variable.categoryCount ?? variable.categories?.length ?? null, obsm: variable.obsm ?? null }));
    const genes = this.dataLayer.getAvailableVariables('gene_expression');
    if (this._familyCounts?.of !== genes) {
      this._familyCounts = { of: genes, counts: countGeneFamilies(genes.map(gene => gene.key)) };
    }
    const groupsOf = record => {
      const described = this._groupState.key === this._groupKey(record) ? this._groupState.described : null;
      if (described === null) this._loadGroups(record);
      return (described?.groups ?? []).map(group => ({
        id: group.optionId,
        name: String(group.groupName),
        count: group.count,
        color: group.color
      }));
    };
    return {
      categoricalFields,
      colorField: this.dataLayer.getColoringCategoricalField(),
      groupsFor: (entry, record) => groupsOf(record),
      // While the field's categories are read, a saved group is kept, not refused.
      groupsKnown: record => {
        groupsOf(record);
        return this._groupState.key === this._groupKey(record) && this._groupState.described !== null;
      },
      minCellsFor: (entry, record) => record.minCells,
      pages: this.dataLayer.getPages()
        .filter(page => this.dataLayer.getCellCountForPageId(page.id) > 0)
        .map(page => ({ id: page.id, name: page.name })),
      geneFamilyCounts: this._familyCounts.counts,
      hasHighlyVariable: this._highlyVariableAvailable(),
      expressionMatrices: this.dataLayer.getExpressionMatrices()
    };
  }

  _isDisplayOption(key) {
    return MARKER_DISPLAY_KEYS.includes(key);
  }

  _getRunNoun() {
    return 'marker genes';
  }

  /**
   * What the described groups depend on: the field and the cells, and the
   * highlights only when the cells are a page's (the filters when they are
   * the visible cells). With all cells, a highlight change keeps the groups
   * (no re-read, no "Reading the groups…" flash).
   */
  _groupKey(record) {
    const revision = record.cells === 'all'
      ? ''
      : record.cells === 'visible' ? `v${this._visibleCellsRevision()}` : this._highlightRevision;
    return `${record.groupBy}|${record.cells}|${revision}`;
  }

  /** Describe the groups of the chosen field in the chosen cells (async), then redraw. */
  _loadGroups(record) {
    const key = this._groupKey(record);
    // A field the dataset no longer holds has no groups to read (Run says it is gone, `_goneReason`).
    if (this._groupState.pending === key || record.groupBy === '' || !this._datasetHolds('obs', record.groupBy)) return;
    // A read that failed for these groups is not retried on every redraw (it
    // posted its error each time): the next option, cells or highlight
    // change reads again (`_handleOptionsChanged`).
    if (this._groupState.key === key && this._groupState.error != null) return;
    this._groupState = { key, described: null, pending: key };
    const controller = this._ensureController();
    this._groupRead = Promise.resolve()
      .then(() => controller.describeGroups(record.groupBy, controller.scopeOf(record.cells)))
      .then(described => {
        if (this._isDestroyed || this._groupState.pending !== key) return;
        this._groupState = { key, described, pending: null };
        this._refreshOptionsContext();
      })
      .catch(error => {
        if (this._isDestroyed || this._groupState.pending !== key) return;
        this._groupState = { key, described: null, pending: null, error };
        this._notifications.error(`Marker genes groups: ${sayFailure(error)}`, { ...failureDetails(error), category: 'analysis' });
        this._refreshOptionsContext();
      });
  }

  /**
   * A changed option is the user's next try at groups that could not be read.
   * @override
   */
  _handleOptionsChanged(key) {
    if (this._groupState.error != null) this._groupState = { key: null, described: null, pending: null };
    super._handleOptionsChanged(key);
  }

  /** @override */
  _runInputsRead() {
    return this._groupState.pending === null ? null : this._groupRead;
  }

  _getRunBlocker(options) {
    if (options.groupBy === '') return 'This dataset has no categorical field to group by';
    const current = this._groupState.key === this._groupKey(options);
    if (current && this._groupState.error != null) {
      return `The groups could not be read: ${this._groupState.error.message}`;
    }
    const described = current ? this._groupState.described : null;
    if (described === null) {
      this._loadGroups(options);
      return 'Reading the groups…';
    }
    return this._ensureController().plan(options, described).blocker;
  }

  /**
   * The memory a run's result holds, said before Run when it exceeds this
   * device's share for analyses: one value of each statistic per tested
   * group and gene, so a high-cardinality field can be narrowed to fewer
   * groups. No limit: the run goes ahead if asked. @override
   */
  _getRunNotice(options) {
    const current = this._groupState.key === this._groupKey(options);
    const described = current ? this._groupState.described : null;
    if (described === null) return null;
    const { testedCount } = this._ensureController().plan(options, described);
    const geneCount = this.dataLayer.state?.varData?.fields?.length ?? 0;
    const bytes = testedCount * geneCount * MARKER_RESULT_BYTES_PER_GROUP_GENE;
    const share = residencyBudgetBytes('analysis');
    if (bytes <= share) return null;
    return `${formatCountOf(testedCount, 'group')} × ${formatCountOf(geneCount, 'gene')} hold about ${formatBytes(bytes)} of results, ` +
      `more than this device keeps for analyses (${formatBytes(share)}). Test fewer groups or genes to need less.`;
  }

  /** Another set of open cells: the groups are described again on them. @override */
  _onOpenCellsChanged() {
    this._groupState = { key: null, described: null, pending: null };
  }

  onHighlightChanged() {
    super.onHighlightChanged();
    if (this._options !== null && this._options.cells !== 'all') this._loadGroups(this._options);
  }

  // ===========================================================================
  // Run
  // ===========================================================================

  _ensureController() {
    if (this._controller === null) {
      this._controller = new GenesPanelController({ dataLayer: this.dataLayer, records: () => this.comparisonModule?.computedResults?.() ?? null });
    }
    return this._controller;
  }

  /** Every run reads genes (every gene it tests, whatever its options name). @override */
  _readsGenes() {
    return true;
  }

  /** @override */
  _takesCellSample() {
    return true;
  }

  /** Its genes: a run reads every gene it tests (about the matrix's). @override */
  _getRunUnits() {
    return Math.max(1, this.dataLayer.state?.varData?.fields?.length ?? 1);
  }

  async _runAnalysisImpl(options, requestId, job, sample = null) {
    const controller = this._ensureController();
    const run = await controller.runAnalysis({ options, job, sample });
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    return this._buildResult(run.stats, run.metadata, options, job?.signal ?? null);
  }

  /** The drawn result: the shown markers, the heatmap and its clustering. */
  async _buildResult(stats, metadata, options, signal = null) {
    const display = markerDisplayOf(options);
    const selection = selectMarkers(stats, display);
    const testedIndices = stats.groups.map((group, index) => (group.tested ? index : -1)).filter(index => index >= 0);
    let matrix = null;
    let clustering = null;
    if (selection.shownGenes.length > 0 && testedIndices.length > 0) {
      matrix = markerMatrix(stats, {
        genes: selection.shownGenes,
        groupIndices: testedIndices,
        transform: this._heatmap.transform
      });
      if (this._show === 'clustered' && (this._heatmap.clusterRows || this._heatmap.clusterCols)) {
        const clusterable = this._clusterable(matrix);
        if (clusterable) {
          // The columns' categories, which their field's dendrogram orders them by.
          const groups = { grouping: metadata.grouping, categories: testedIndices.map(index => metadata.groupCategories[index]) };
          clustering = await this._ensureController().cluster(matrix, { ...this._heatmap, signal, groups });
          matrix = this._ensureController().applyOrdering(matrix, clustering);
        }
      }
    }
    return {
      type: 'genes_panel',
      plotType: 'gene-heatmap',
      // `values`: what the heatmap's means are in (the run's, `metadata.values`).
      data: { matrix, clustering, values: metadata.values ?? null },
      stats,
      selection,
      options: {
        transform: this._heatmap.transform,
        colorscale: this._heatmap.colorscale,
        hasClustering: this._show === 'clustered',
        clusterRows: this._heatmap.clusterRows,
        clusterCols: this._heatmap.clusterCols,
        distance: this._heatmap.distance,
        linkage: this._heatmap.linkage,
        showValues: false,
        reverseColorscale: true
      },
      title: 'Marker genes',
      subtitle: metadata.groupBy,
      metadata: { ...metadata, display }
    };
  }

  /** A heatmap clusters when every value is finite and an axis has two or more. */
  _clusterable(matrix) {
    if (matrix.nRows < 2 && matrix.nCols < 2) return false;
    for (let i = 0; i < matrix.values.length; i++) if (!Number.isFinite(matrix.values[i])) return false;
    return true;
  }

  /** Redraw the shown result for new display options; a newer redraw stops this one's clustering. */
  _rebuildForDisplay(options) {
    const result = this._lastResult;
    if (!result?.stats) return null;
    this._displayRebuild?.abort();
    const rebuild = new AbortController();
    this._displayRebuild = rebuild;
    // A superseded redraw draws nothing (its token is no longer current).
    return this._buildResult(result.stats, result.metadata, options, rebuild.signal).catch(error => {
      if (rebuild.signal.aborted) return null;
      throw error;
    });
  }

  // ===========================================================================
  // Result view
  // ===========================================================================

  async _showResult(result, requestId) {
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    this._teardownHoverContext();
    const container = this._resultContainer;
    const header = this._renderResultHeader(result);
    if (this._show === 'list' || result.data.matrix === null) {
      if (this._previewPlotSlot != null) {
        await this._previewPlotSlot.destroy();
        this._previewPlotSlot = null;
        this._previewPlotHost = null;
      }
      container.replaceChildren(header, this._renderRankedPreview(result));
      container.hidden = false;
      this._renderPreviewExpandAction(result);
      return container;
    }
    await loadAppCode(() => import('../../plots/types/gene-heatmap.js'));
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const containerId = `genes-panel-plot-${this._instanceId || 'default'}`;
    const rendered = await this._renderPreviewPlot({
      result,
      requestId,
      containerId,
      expandable: true,
      height: Math.min(560, 140 + 14 * result.data.matrix.nRows),
      onRendered: candidate => this._setupHoverContext(candidate, result)
    });
    if (rendered !== null && this._isCurrentAnalysisRequest(requestId)) {
      container.querySelector(':scope > .analysis-result-header')?.remove();
      container.prepend(header);
    }
    return rendered;
  }

  /**
   * What the result line says of a marker result (`_showResultSummary`):
   * what was compared, in words of a known length that fit the narrowest
   * panel ("23 groups vs the rest", "23 of 24 groups tested" when a group
   * was not tested), amber when a group was not tested or was tested on
   * fewer cells than the minimum; behind its (i), each group not tested,
   * pooled or tested on few cells with why and what to do, and an answer
   * from memory with Recompute. The reference group's name, the test, the
   * matrix, the values and the genes are the Expand view's table
   * (`_renderModalStats`).
   * @param {Object} result
   * @returns {import('../components/result-line.js').ResultSay}
   */
  _resultSay(result) {
    const { metadata, stats } = result;
    const reference = stats.groups.find(group => group.reference) ?? null;
    const skipped = describeSkippedGroups(metadata, metadata.minCellsPerSide, this._options?.minCells ?? metadata.minCellsPerSide);
    const tested = formatCountOf(metadata.testedCount, 'group');
    const facts = [{
      label: 'Compared',
      value: `${tested}, each against ${reference === null ? 'the rest of the cells' : `the group ${reference.groupName}`}.`,
    }];
    if (skipped !== null) facts.push({ label: 'Not tested', value: skipped.title });
    if (metadata.pooledGroups.length > 0) {
      facts.push({
        label: 'Pooled',
        value: `${inWords(metadata.pooledGroups.map(group => groupWithCells(group, new Map())))}, each under ${MIN_CELLS_LABEL}, are tested together as one group (${SMALL_GROUPS.label}: ${SMALL_GROUP_LABELS.pool}).`,
      });
    }
    if (metadata.lowNGroups.length > 0) {
      facts.push({
        label: 'Few cells',
        value: `${inWords(metadata.lowNGroups.map(group => groupWithCells(group, new Map())))} ${metadata.lowNGroups.length === 1 ? 'is' : 'are'} tested with fewer cells than ${MIN_CELLS_LABEL} (${SMALL_GROUPS.label}: ${SMALL_GROUP_LABELS.test}), so ${metadata.lowNGroups.length === 1 ? 'its' : 'their'} markers are less certain.`,
      });
    }
    const ordered = dendrogramOrderFact(result.data?.clustering?.groupOrder ?? null, 'The groups are clustered by the genes shown instead.');
    if (ordered !== null) facts.push(ordered);
    const actions = [];
    if (metadata.cached) {
      facts.push({ label: 'From memory', value: 'The same run was answered from memory. Recompute tests again.' });
      actions.push({ label: 'Recompute', onClick: () => { this._controller?.clearCache(); this._runAgain(); } });
    }
    return {
      text: skipped === null
        ? `${tested} vs ${reference === null ? 'the rest' : 'a reference'}`
        : `${formatCount(metadata.testedCount)} of ${formatCountOf(metadata.testedCount + metadata.skippedGroups.length, 'group')} tested`,
      tone: skipped !== null || metadata.lowNGroups.length > 0 || (result.data?.clustering?.groupOrder?.problem ?? null) !== null ? 'warning' : 'muted',
      facts,
      actions,
    };
  }

  /**
   * The Show switch and the hand-offs above a result; what the result is and
   * what the run decided are its line's (`_resultSay`).
   */
  _renderResultHeader(result) {
    const { metadata } = result;
    this._showResultSummary(this._resultSay(result));
    const header = document.createElement('div');
    header.className = 'analysis-result-header';

    const controls = document.createElement('div');
    controls.className = 'analysis-result-controls';
    const show = createSegmented({
      label: 'Show',
      options: [
        { value: 'list', label: 'List' },
        { value: 'heatmap', label: 'Heatmap' },
        { value: 'clustered', label: 'Clustered' }
      ],
      value: this._show,
      onChange: next => {
        this._show = next;
        this._recordPersonChange('view', { view: { show: next } });
        this._trackInteractiveTask(this._redrawForDisplay(), 'Marker genes view');
      }
    });
    controls.appendChild(show.root);
    const sendTo = document.createElement('span');
    sendTo.className = 'analysis-send-to';
    const sendButton = (label, mode, presetOf) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = buttonClassName('quiet');
      button.textContent = label;
      button.addEventListener('click', () => {
        const preset = presetOf();
        void this._trackInteractiveTask(
          Promise.resolve(this.comparisonModule?.openAnalysis?.(mode, preset)),
          `Send to ${label.toLowerCase()}`
        );
      });
      sendTo.appendChild(button);
    };
    if (typeof this.comparisonModule?.openAnalysis === 'function') {
      sendButton('Score as signature', 'signature', () => ({ options: { geneSets: this.getMarkerGeneSets() } }));
      sendButton('Dot plot', 'dotplot', () => ({ options: { groupBy: metadata.groupBy, geneSets: this.getMarkerGeneSets() } }));
      controls.appendChild(sendTo);
    }
    header.appendChild(controls);
    return header;
  }

  /** The ranked list: each tested group and its markers, compact. */
  _renderRankedPreview(result) {
    const { selection } = result;
    const list = document.createElement('div');
    list.className = 'marker-ranked-preview';
    const tested = selection.groups.filter(entry => entry.group.tested);
    if (selection.shownGenes.length === 0) {
      list.appendChild(this._noGenesPass(result));
      return list;
    }
    for (const { group, markers, passing } of tested) {
      const row = document.createElement('div');
      row.className = 'marker-ranked-row';
      const name = document.createElement('span');
      name.className = 'marker-ranked-group';
      const swatch = document.createElement('span');
      swatch.className = 'group-picker-swatch';
      swatch.style.background = group.color;
      name.append(swatch, String(group.groupName));
      if (group.smallFate === null && group.small) name.title = 'Fewer cells than the minimum (low n)';
      const genes = document.createElement('span');
      genes.className = 'marker-ranked-genes';
      if (markers.length === 0) {
        genes.textContent = '—';
      } else {
        markers.forEach((marker, index) => {
          if (index > 0) genes.append(', ');
          genes.appendChild(this._createGeneButton(marker.gene));
        });
      }
      genes.title = `${formatCountOf(passing, 'gene')} pass the filters`;
      row.append(name, genes);
      list.appendChild(row);
    }
    return list;
  }

  /**
   * No gene passes the filters: how many were tested, and Relax filters. The
   * one empty state of a result, in the panel and in the expanded view, each
   * with a way on (not only "No genes pass the filters.").
   */
  _noGenesPass(result) {
    const { stats, metadata } = result;
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const genesTested = Math.max(0, ...stats.genesTestedByGroup);
    empty.textContent = `No genes pass the filters (${formatCountOf(genesTested, 'gene')} tested in ${formatCountOf(metadata.testedCount, 'group')}).`;
    const relax = document.createElement('button');
    relax.type = 'button';
    relax.className = buttonClassName('quiet');
    relax.textContent = 'Relax filters';
    relax.addEventListener('click', () => this._relaxFilters());
    empty.appendChild(relax);
    return empty;
  }

  /** Show every tested gene ranked by score: the filters that hid them relaxed. */
  _relaxFilters() {
    const before = this._requireOptions();
    this._setOptions({ ...this._options, direction: 'both', maxAdjP: 1, minLog2FC: 0, minPctIn: 0, maxPctRef: 100 });
    this._recordOptionsChange(before);
  }

  // ===========================================================================
  // Expanded view
  // ===========================================================================

  async _renderModalPlot(container, { isCurrent = () => true, modal = this._modal, result = this._lastResult } = {}) {
    if (!result) return null;
    const slot = this._ensureModalPlotSlot(modal);
    await loadAppCode(() => import('../../plots/types/gene-heatmap.js'));
    const figure = this._figureOf(result);
    // No gene passes: the panel's own empty state, Relax filters included.
    if (figure === null) {
      return slot.render({
        render: candidate => {
          candidate.replaceChildren(this._noGenesPass(result));
          return null;
        },
        onRendered: () => {}
      }, { isCurrent });
    }
    return slot.render(payloadOf({ ...figure, onRendered: candidate => this._setupHoverContext(candidate, result) }), { isCurrent });
  }

  /** @override */
  _figureOf(result) {
    return figureOf(result);
  }

  /** Heatmap options; clustering ones re-cluster, the rest re-draw. */
  _handlePlotOptionChange(key, value) {
    // Every other plot option is recorded as the expanded view's `plot` (the base).
    if (!HEATMAP_VIEW_KEYS.includes(key)) return super._handlePlotOptionChange(key, value);
    const task = this._applyPlotOptionChange(key, value);
    // The heatmap's look is part of how the result is shown: a step (`analysis.view.set`).
    this._recordPersonChange('view', { view: { heatmap: { [key]: value } } });
    return task;
  }

  _applyPlotOptionChange(key, value) {
    if (HEATMAP_VIEW_KEYS.includes(key)) this._heatmap = { ...this._heatmap, [key]: value };
    if (['transform', 'clusterRows', 'clusterCols', 'distance', 'linkage'].includes(key)) {
      return this._trackInteractiveTask(this._redrawForDisplay(), 'Marker heatmap update');
    }
    return super._applyPlotOptionChange(key, value);
  }

  _renderModalStats(container) {
    const result = this._lastResult;
    if (!result?.metadata) return;
    const { metadata } = result;
    container.innerHTML = '';
    const table = document.createElement('table');
    table.className = 'analysis-stats-table';
    const tbody = document.createElement('tbody');
    table.appendChild(tbody);
    const addRow = (label, value) => {
      const tr = document.createElement('tr');
      const tdLabel = document.createElement('td');
      tdLabel.textContent = label;
      const tdValue = document.createElement('td');
      tdValue.textContent = String(value);
      tr.append(tdLabel, tdValue);
      tbody.appendChild(tr);
    };
    const reference = result.stats.groups.find(group => group.reference);
    addRow('Group by', metadata.groupBy);
    addRow('Groups tested', `${formatCount(metadata.testedCount)} of ${formatCount(metadata.groupCount)}`);
    addRow('Compared against', reference ? String(reference.groupName) : 'The rest of the cells');
    addRow('Method', TEST_METHOD_LABELS[metadata.method]);
    if (metadata.method === 'wilcox') addRow('p-values', P_CONVENTION_NAMES[metadata.pConvention]);
    addRow('Multiple testing', CORRECTION_LABELS[metadata.correction]);
    addRow('Expression matrix', metadata.matrixLabel);
    addRow('Values', describeValues(metadata.values, { counts: metadata.counts }));
    addRow('Fold change', metadata.foldChange.mode === 'log1p' ? 'Undo log1p' : 'As stored');
    addRow('Genes tested', formatCount(metadata.geneCount));
    addRow('Duration', metadata.cached ? 'Cached' : formatDuration(metadata.durationMs));
    container.appendChild(table);
  }

  /** The ranked table of one group, sortable, with copy and exports. */
  _renderModalAnnotations(container) {
    const result = this._lastResult;
    container.innerHTML = '';
    if (!result?.stats) return;
    const { stats } = result;
    const testedGroups = stats.groups.filter(group => group.tested);
    if (testedGroups.length === 0) return;
    // The group listed: the one chosen, else the first tested (drawing it chooses nothing).
    const listedId = testedGroups.some(group => group.groupId === this._selectedGroupId)
      ? this._selectedGroupId
      : testedGroups[0].groupId;
    const header = document.createElement('div');
    header.className = 'de-modal-genes-header';
    const groupSelect = document.createElement('select');
    groupSelect.className = 'obs-select';
    groupSelect.setAttribute('aria-label', 'Group');
    for (const group of testedGroups) {
      const option = document.createElement('option');
      option.value = group.groupId;
      option.textContent = String(group.groupName);
      option.selected = group.groupId === listedId;
      groupSelect.appendChild(option);
    }
    groupSelect.addEventListener('change', () => {
      this._selectedGroupId = groupSelect.value;
      this._recordPersonChange('view', { view: { group: this._groupNameOf(groupSelect.value) } });
      this._renderModalAnnotations(container);
    });
    header.appendChild(groupSelect);
    const groupIndex = stats.groups.findIndex(group => group.groupId === listedId);
    const order = rankGroupGenes(stats, groupIndex, markerDisplayOf(this._options));
    const shown = Array.from(order.subarray(0, Math.min(order.length, this._options.topN)));

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = buttonClassName('quiet');
    copy.textContent = 'Copy genes';
    copy.addEventListener('click', () => {
      // Said either way, copied or not.
      void copyText(shown.map(i => stats.genes[i]).join('\n'), {
        what: formatCountOf(shown.length, 'gene'),
        success: `Copied ${formatCountOf(shown.length, 'gene')}.`,
        category: 'analysis',
      });
    });
    const allCsv = document.createElement('button');
    allCsv.type = 'button';
    allCsv.className = buttonClassName('quiet');
    allCsv.textContent = 'All genes CSV';
    allCsv.title = 'Every gene of every group, with scanpy rank_genes_groups_df column names';
    allCsv.addEventListener('click', () => this._trackInteractiveTask(this._exportAllGenesCSV(), 'CSV export'));
    const gmt = document.createElement('button');
    gmt.type = 'button';
    gmt.className = buttonClassName('quiet');
    gmt.textContent = 'GMT';
    gmt.title = 'The shown markers of each group as gene sets';
    gmt.addEventListener('click', () => this._trackInteractiveTask(this._exportGMT(), 'GMT export'));
    header.append(copy, allCsv, gmt);
    container.appendChild(header);

    const summary = document.createElement('p');
    summary.className = 'analysis-run-reason';
    summary.textContent = `${formatCount(order.length)} of ${formatCount(stats.genesTestedByGroup[groupIndex])} tested genes pass the filters`;
    container.appendChild(summary);

    const columns = /** @type {const} */ ([
      ['Gene', i => stats.genes[i], null],
      ['Score', i => stats.scoresByGroup[groupIndex][i], 2],
      ['log2FC', i => stats.log2FoldChangeByGroup[groupIndex][i], 2],
      ['adj p', i => stats.adjustedPValuesByGroup[groupIndex][i], 'p'],
      ['% in', i => stats.pctInByGroup[groupIndex][i], 0],
      ['% ref', i => stats.pctRefByGroup[groupIndex][i], 0],
      ['AUROC', i => stats.aurocByGroup[groupIndex][i], 3]
    ]);
    const table = document.createElement('table');
    table.className = 'de-genes-table modal-de-genes';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    let sortColumn = -1;
    let sortAscending = false;
    const tbody = document.createElement('tbody');
    const format = (value, digits) => {
      if (typeof value === 'string') return value;
      if (!Number.isFinite(value)) return '—';
      if (digits === 'p') return formatPValue(value);
      return value.toFixed(digits);
    };
    const renderRows = () => {
      const rows = shown.slice();
      if (sortColumn >= 0) {
        const read = columns[sortColumn][1];
        rows.sort((a, b) => {
          const x = read(a);
          const y = read(b);
          const order = typeof x === 'string' ? x.localeCompare(y) : (x - y);
          return sortAscending ? order : -order;
        });
      }
      this._renderTableRows(tbody, rows, i => {
        const tr = document.createElement('tr');
        tr.className = stats.scoresByGroup[groupIndex][i] > 0 ? 'up' : 'down';
        for (const [, read, digits] of columns) {
          const td = document.createElement('td');
          if (digits === null) td.appendChild(this._createGeneButton(read(i)));
          else td.textContent = format(read(i), digits);
          tr.appendChild(td);
        }
        return tr;
      }, { chunked: rows.length > 500 });
    };
    columns.forEach(([label], index) => {
      const th = document.createElement('th');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'analysis-sort-btn';
      button.textContent = label;
      button.addEventListener('click', () => {
        sortAscending = sortColumn === index ? !sortAscending : index === 0;
        sortColumn = index;
        for (const cell of headRow.children) cell.removeAttribute('aria-sort');
        th.setAttribute('aria-sort', sortAscending ? 'ascending' : 'descending');
        renderRows();
      });
      th.appendChild(button);
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.append(thead, tbody);
    container.appendChild(table);
    renderRows();
  }

  // ===========================================================================
  // Exports
  // ===========================================================================

  /**
   * The shown markers: one line per group and marker, scanpy's column names;
   * with `all`, every gene of every group (the All genes CSV).
   */
  async tableFile({ all = false } = {}) {
    if (all) return this._allGenesFile();
    const result = this._lastResult;
    if (!result?.selection) return null;
    // Genes by identifier, the shown name beside it (`geneNameColumns`).
    const { idOf } = geneIdentities(this.dataLayer.state?.varData);
    const shown = result.selection.groups.flatMap(({ markers }) => markers.map(marker => marker.gene));
    const columns = geneNameColumns(shown, shown.map(gene => idOf(gene)));
    const lines = [`group,rank,${columns.header},scores,logfoldchanges,pvals,pvals_adj,pct_nz_group,pct_nz_reference,auroc,small_group`];
    let at = 0;
    for (const { group, markers } of result.selection.groups) {
      for (const marker of markers) {
        lines.push([
          toCSVCell(String(group.groupName)),
          marker.rank,
          columns.cells(at++),
          toCSVCell(marker.score),
          toCSVCell(marker.log2FoldChange),
          toCSVCell(marker.pValue),
          toCSVCell(marker.adjustedPValue),
          toCSVCell(marker.percentInGroup / 100),
          toCSVCell(marker.percentOutGroup / 100),
          toCSVCell(marker.auroc),
          group.small ? 'true' : 'false'
        ].join(','));
      }
    }
    return { name: 'marker_genes', csv: lines.join('\n') };
  }

  /** The All genes CSV button: every gene of every group. */
  async _exportAllGenesCSV() {
    if (await this._refuseStaleExport('CSV')) return;
    try {
      const file = await this._allGenesFile();
      if (file !== null) downloadCSV(file.csv, file.name, this._notifications);
    } catch (error) {
      this._notifications.error(`CSV export failed: ${sayFailure(error)}`, { ...failureDetails(error), category: 'download' });
    }
  }

  /** Every gene of every group (long), written by the analysis workers; null with no result. */
  async _allGenesFile() {
    const stats = this._lastResult?.stats;
    if (!stats) return null;
    // The lanes move to the worker as copies; the groups not tested share
    // one lane of each statistic, copied once.
    const copies = new Map();
    const copied = lanes => lanes.map(lane => {
      if (!copies.has(lane)) copies.set(lane, lane.slice());
      return copies.get(lane);
    });
    const { rows } = await getComputeManager().execute(
      OperationType.COMPUTE_CSV_EXPORT,
      {
        layout: 'marker-statistics',
        markers: {
          genes: stats.genes,
          ids: stats.genes.map(gene => geneIdentities(this.dataLayer.state?.varData).idOf(gene)),
          groups: stats.groups.map(group => ({ name: String(group.groupName), tested: group.tested, small: group.small })),
          scores: copied(stats.scoresByGroup),
          logfoldchanges: copied(stats.log2FoldChangeByGroup),
          pvals: copied(stats.pValuesByGroup),
          pvalsAdj: copied(stats.adjustedPValuesByGroup),
          pctIn: copied(stats.pctInByGroup),
          pctRef: copied(stats.pctRefByGroup),
          auroc: copied(stats.aurocByGroup)
        }
      },
      { transfer: true }
    );
    return { name: 'marker_genes_all', csv: rows };
  }

  /** The shown markers of each group as a GMT file. */
  async _exportGMT() {
    if (await this._refuseStaleExport('GMT')) return;
    const sets = this.getMarkerGeneSets();
    // Genes leave by their identifier (the var index), as every boundary names them.
    const { idOf } = geneIdentities(this.dataLayer.state?.varData);
    try {
      downloadBlob(
        new Blob([formatGmt(sets.map(set => ({
          ...set,
          genes: set.genes.map(gene => idOf(gene)),
          description: MARKER_GENE_SET_DESCRIPTION,
        })))], { type: 'text/plain' }),
        'marker_genes.gmt'
      );
    } catch (error) {
      this._notifications.error(`GMT export failed: ${sayFailure(error)}`, { ...failureDetails(error), category: 'download' });
    }
  }

  /** The shown markers reach the dataset's derived results (and a notebook) as gene sets. */
  _publishDerivedResults(result) {
    const state = this.dataLayer?.state;
    if (state === null || state === undefined) return;
    const geneSets = result === null
      ? []
      : this.getMarkerGeneSets().map(set => ({ ...set, description: MARKER_GENE_SET_DESCRIPTION }));
    state.getDerivedResults().replaceOwned('markers', { geneSets });
  }

  /**
   * One gene set per tested group of the shown result: its shown markers in
   * rank order, named after the group (Dot plot's and Gene signature's
   * "From markers"). Empty when no result is shown.
   * @returns {Array<{name: string, genes: string[]}>}
   */
  getMarkerGeneSets() {
    const selection = this._lastResult?.selection;
    if (!selection) return [];
    return selection.groups
      .filter(({ group, markers }) => group.tested && markers.length > 0)
      .map(({ group, markers }) => ({ name: String(group.groupName), genes: markers.map(marker => marker.gene) }));
  }

  // ===========================================================================
  // Hover
  // ===========================================================================

  _setupHoverContext(plotContainer, result) {
    if (typeof plotContainer?.on !== 'function' || result?.data?.matrix === null) return null;
    this._teardownHoverContext(plotContainer);
    const { matrix } = result.data;
    const { genes, groupIds, groupNames } = matrix;
    const stats = result.stats;
    const geneIndex = new Map(stats.genes.map((gene, index) => [gene, index]));
    const groupIndex = new Map(stats.groups.map((group, index) => [group.groupId, index]));
    const hoverContext = new HoverContext({ container: plotContainer.ownerDocument.body, offset: 10 });
    const hoverHandler = data => {
      const point = data?.points?.[0];
      if (!point || !Array.isArray(point.pointNumber)) return;
      const [col, row] = point.pointNumber;
      const gene = genes[row];
      const g = groupIndex.get(groupIds[col]);
      const i = geneIndex.get(gene);
      const markerInfo = g === undefined || i === undefined ? null : {
        pValue: stats.pValuesByGroup[g][i],
        adjustedPValue: stats.adjustedPValuesByGroup[g][i],
        log2FoldChange: stats.log2FoldChangeByGroup[g][i],
        percentInGroup: stats.pctInByGroup[g][i],
        rank: null
      };
      hoverContext.show({
        gene,
        group: groupNames[col],
        value: point.z,
        position: { x: data.event.clientX, y: data.event.clientY },
        markerInfo: markerInfo !== null && Number.isFinite(markerInfo.pValue) ? markerInfo : null
      });
    };
    const unhoverHandler = () => hoverContext.hide(100);
    plotContainer.on('plotly_hover', hoverHandler);
    plotContainer.on('plotly_unhover', unhoverHandler);
    this._hoverOwners.set(plotContainer, { context: hoverContext, binding: { hoverHandler, unhoverHandler } });
    return () => this._teardownHoverContext(plotContainer);
  }

  _teardownHoverContext(plotContainer = null) {
    const owners = plotContainer === null ? [...this._hoverOwners] : [[plotContainer, this._hoverOwners.get(plotContainer)]];
    for (const [container, owner] of owners) {
      if (!owner) continue;
      container.removeListener?.('plotly_hover', owner.binding.hoverHandler);
      container.removeListener?.('plotly_unhover', owner.binding.unhoverHandler);
      owner.context.destroy();
      this._hoverOwners.delete(container);
    }
  }

  // ===========================================================================
  // Sessions
  // ===========================================================================

  _exportViewState() {
    return {
      show: this._show,
      selectedGroupId: this._selectedGroupId,
      heatmap: { ...this._heatmap }
    };
  }

  _importViewState(view) {
    const keys = Object.keys(view).sort().join(',');
    if (keys !== 'heatmap,selectedGroupId,show') {
      throw new TypeError('Marker genes view must hold exactly show, selectedGroupId and heatmap');
    }
    if (!MARKER_SHOW_CHOICES.includes(view.show)) throw new TypeError(`Marker genes view show "${view.show}" is unknown`);
    if (view.selectedGroupId !== null && typeof view.selectedGroupId !== 'string') {
      throw new TypeError('Marker genes view selectedGroupId must be a string or null');
    }
    const heatmap = view.heatmap;
    if (
      heatmap === null || typeof heatmap !== 'object' ||
      Object.keys(heatmap).sort().join(',') !== 'clusterCols,clusterRows,colorscale,distance,linkage,transform'
    ) {
      throw new TypeError('Marker genes view heatmap must hold its transform, colors and clustering');
    }
    this._show = view.show;
    this._selectedGroupId = view.selectedGroupId;
    this._heatmap = { ...heatmap };
  }

  /** A group of the result by its id, named as the result names it (null when there is none). */
  _groupNameOf(groupId) {
    if (groupId === null) return null;
    const group = this._lastResult?.stats?.groups?.find(candidate => candidate.groupId === groupId);
    return group === undefined ? null : String(group.groupName);
  }

  /** What the result shows, by name: list or heatmap, the group listed, the heatmap's look. @override */
  _viewParams() {
    return { show: this._show, group: this._groupNameOf(this._selectedGroupId), heatmap: { ...this._heatmap } };
  }

  /** @override */
  _prepareViewParams(rest) {
    for (const key of Object.keys(rest)) {
      if (!['show', 'group', 'heatmap'].includes(key)) {
        throw new TypeError(`Marker genes has no view "${key}"; it takes "more", "groups", "plot", "show", "group" and "heatmap".`);
      }
    }
    if (rest.show !== undefined && !MARKER_SHOW_CHOICES.includes(rest.show)) {
      throw namedError(RangeError, `Marker genes shows ${listNames(MARKER_SHOW_CHOICES)}, not ${quoteName(rest.show)}.`);
    }
    let groupId;
    if (rest.group !== undefined && rest.group !== null) {
      const tested = this._lastResult?.stats?.groups?.filter(group => group.tested) ?? null;
      if (tested === null) throw new RangeError('Marker genes has no result yet: run it, then choose the group its table lists.');
      const match = tested.find(group => String(group.groupName) === rest.group);
      if (match === undefined) {
        throw namedError(RangeError, `There is no tested group ${quoteName(rest.group)} in the marker genes result; its groups are ${listNames(tested.map(group => String(group.groupName)))}.`);
      }
      groupId = match.groupId;
    } else if (rest.group === null) {
      groupId = null;
    }
    if (rest.heatmap !== undefined) {
      for (const [key, value] of Object.entries(rest.heatmap)) {
        if (HEATMAP_VIEW_SWITCHES.includes(key)) {
          if (typeof value !== 'boolean') throw new TypeError(`The marker heatmap's "${key}" is true or false.`);
        } else if (Object.hasOwn(HEATMAP_VIEW_CHOICES, key)) {
          if (!HEATMAP_VIEW_CHOICES[key].includes(value)) {
            throw namedError(RangeError, `The marker heatmap's ${key} is one of ${listNames(HEATMAP_VIEW_CHOICES[key])}, not ${quoteName(value)}.`);
          }
        } else {
          throw namedError(TypeError, `The marker heatmap has no ${quoteName(key)}; it takes ${listNames(HEATMAP_VIEW_KEYS)}.`);
        }
      }
    }
    return () => {
      let changed = false;
      let redraw = false;
      if (rest.show !== undefined && rest.show !== this._show) {
        this._show = rest.show;
        changed = redraw = true;
      }
      if (rest.group !== undefined && groupId !== this._selectedGroupId) {
        this._selectedGroupId = groupId;
        changed = true;
        if (this._modal?._annotationsContent) this._renderModalAnnotations(this._modal._annotationsContent);
      }
      if (rest.heatmap !== undefined) {
        const next = { ...this._heatmap, ...rest.heatmap };
        if (JSON.stringify(next) !== JSON.stringify(this._heatmap)) {
          this._heatmap = next;
          changed = redraw = true;
        }
      }
      if (redraw) void this._trackInteractiveTask(this._redrawForDisplay(), 'Marker genes view');
      return changed;
    };
  }

  /**
   * The top `top` markers of each group, as an agent reads the result
   * (`describeResult`).
   * @override
   */
  _resultTable(result, top, { withheld }) {
    const groups = result?.selection?.groups ?? [];
    const rows = [];
    let total = 0;
    for (const { group, markers } of groups) {
      total += markers.length;
      for (const marker of markers.slice(0, top)) {
        rows.push([String(group.groupName), marker.rank, marker.gene, finiteOrNull(marker.score),
          finiteOrNull(marker.log2FoldChange), finiteOrNull(marker.adjustedPValue),
          finiteOrNull(marker.percentInGroup), finiteOrNull(marker.percentOutGroup), finiteOrNull(marker.auroc)]);
      }
    }
    return {
      columns: ['group', 'rank', 'gene', 'score', 'log2_fold_change', 'p_adjusted', 'percent_in_group', 'percent_rest', 'auroc'],
      rows,
      total,
      about: this._resultAbout(result, top, withheld)
    };
  }

  /**
   * How the markers were tested, as the expanded view's Statistics say it,
   * with each tested group's cells (the weight of a marker's evidence) and
   * what each group is compared with.
   */
  _resultAbout(result, top, withheld) {
    const metadata = result?.metadata;
    const groups = result?.stats?.groups;
    if (!metadata || !Array.isArray(groups)) return null;
    const reference = groups.find(group => group.reference) ?? null;
    return {
      group_by: metadata.groupBy,
      cells_per_group: groups.filter(group => group.tested).map(group => ({ name: String(group.groupName), cells: group.cellCount })),
      compared_with: reference === null
        ? 'the rest: the run\'s other cells (Rest includes)'
        : `${String(reference.groupName)} (${formatCountOf(reference.cellCount, 'cell')})`,
      groups_tested: `${metadata.testedCount} of ${metadata.groupCount}`,
      test: `${TEST_METHOD_LABELS[metadata.method]}, cells as observations${metadata.method === 'wilcox' ? ` (${P_CONVENTION_NAMES[metadata.pConvention]})` : ''}`,
      multiple_testing: CORRECTION_LABELS[metadata.correction],
      expression_matrix: metadata.matrixLabel,
      values: describeValues(metadata.values, { counts: metadata.counts, withheld }),
      fold_change: metadata.foldChange.mode === 'log1p' ? 'of the means after undoing log1p' : 'of the means as stored (log2 of their ratio; of log-scale values, such as log1p, a ratio of means is no fold change of expression)',
      genes_tested: metadata.geneCount,
      rows: `each group's top ${top} shown markers, best first (its filters and Rank by): top counts each group`
    };
  }

  /**
   * The shown result for a session: the run's full statistics (typed
   * columns) with its groups as the run named them, and its metadata. The
   * shown markers, heatmap and clustering are rebuilt from them. Nothing is
   * read from the column: the result is the groups it ran on.
   */
  _exportResult() {
    const result = this._lastResult;
    if (!result?.stats) return null;
    const { stats, metadata } = result;
    const { tuning: _tuning, ...kept } = stats;
    return createResultEnvelope('markers', { stats: kept, metadata });
  }

  /**
   * Restore a result written by `exportResult()`, with the groups it ran
   * on: the column it grouped by is not asked for. Refused when its payload
   * breaks the rules of `shared/analysis-result-checks.js`, or names a gene
   * the open dataset lacks.
   * @param {null|Object} envelope
   * @returns {Promise<void>}
   */
  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    const { stats, metadata } = restoredResultPayload(envelope, 'markers');
    await requireDatasetGenes(this.dataLayer, stats.genes, 'The marker genes result', metadata.matrix);
    const result = await this._buildResult(stats, metadata, this._requireOptions());
    await this._restoreAnalysisResult(result, envelope.provenance);
  }

  // ===========================================================================
  // Cleanup
  // ===========================================================================

  destroy() {
    if (this._destroyPromise != null) return this._destroyPromise;
    try {
      this._teardownHoverContext();
    } catch {
      // Hover listeners on a plot already gone.
    }
    this._displayRebuild?.abort();
    const controller = this._controller;
    this._controller = null;
    if (controller !== null) this._registerFormDestroyTask(controller.close());
    return super.destroy();
  }
}

/**
 * Create a GenesPanelUI instance
 * @param {Object} options - Same options as GenesPanelUI constructor
 * @returns {GenesPanelUI}
 */
export function createGenesPanelUI(options) {
  const ui = new GenesPanelUI(options);
  ui.init(options.container);
  return ui;
}
