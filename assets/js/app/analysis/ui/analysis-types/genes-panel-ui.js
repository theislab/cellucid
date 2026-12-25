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
import { GenesPanelController } from '../../genes-panel/genes-panel-controller.js';
import { markerFacts, markerGroupName, markerMatrix } from '../../genes-panel/expression-matrix-builder.js';
import { cellScopeParts } from '../../shared/cell-scope.js';
import { MARKER_DISPLAY_KEYS, markerDisplayOf, namedMarkerColumns, namedMarkerRows, rankGroupGenes, selectMarkers } from '../../genes-panel/marker-selection.js';
import { downloadCSV } from '../../shared/analysis-utils.js';
import { foldOfLog2 } from '../../shared/number-utils.js';
import { finiteOrNull } from '../../../utils/number-utils.js';
import { downloadBlob } from '../../../utils/download.js';
import { geneNameColumns, toCSVCell } from '../../operations/csv-export.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { DEFAULTS } from '../../genes-panel/constants.js';
import { CORRECTION_LABELS, MARKER_OPTIONS, P_CONVENTION_LABELS, TEST_METHOD_LABELS } from '../../options/marker-options.js';
import { GROUPS_LISTED_BY, HEATMAP_VIEW_CHOICES, HEATMAP_VIEW_KEYS, HEATMAP_VIEW_SWITCHES, MARKER_SHOW_CHOICES } from '../../options/analysis-views.js';
import { PLAIN_QUOTE, categoryDisplayName, listNames, namedError, quoteName } from '../../../actions/targets/names.js';
import { formatGmt } from '../../../../data/gene-sets/gmt.js';
import { countGeneFamilies, geneIdentities } from '../../shared/gene-sets.js';
import { buttonClassName, createFactList, createGroupSwatch, createSegmented } from '../../../ui/components/controls.js';
import { bindListKeys } from '../../../ui/components/list-keys.js';
import { createResultTable, createTableNote } from '../../../ui/components/result-table.js';
import { formatDecimal } from '../../../ui/components/display-format.js';
import { createResultEnvelope, requireDatasetGenes } from '../../shared/analysis-result-session.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { cellsOfDonorsCaution } from '../../stats/replicate-words.js';
import { aboutChange, changeCaution, changeName, changeNames, changeTaken } from '../../stats/differential-words.js';
import { formatBytes, formatDuration, formatCount, formatCountOf, formatNames, formatPValue, jsonNumber } from '../../../../utils/format-units.js';
import { MARKER_RESULT_BYTES_PER_GROUP_GENE } from '../../genes-panel/marker-discovery-engine.js';
import { residencyBudgetBytes } from '../../../../data/memory-budget.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';
import { READ_MORE, describeGroupsUnread } from '../../shared/gene-sample-cells.js';
import { describeValues } from '../../../../data/expression-words.js';
import { dendrogramOrderFact } from '../../shared/dendrogram-order.js';
import { nameInResult } from '../../shared/result-names.js';
import { refusedAsSet } from '../../shared/run-refusals.js';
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
    ? `${READ_MORE}, then run again to test ${them} on more cells.`
    : bySetting
      ? `To test ${them}, choose ${SMALL_GROUP_LABELS.pool} or ${SMALL_GROUP_LABELS.test} in ${where}, or lower ${MIN_CELLS_LABEL}.`
      : `To test ${them} with the other small groups, choose ${SMALL_GROUP_LABELS.pool} in ${where}.`;
  const title = `${listed} ${one ? 'was' : 'were'} not tested: ${least}, and ${one ? 'it has' : 'each has'} fewer${among}. `
    + `${one ? 'Its cells stay' : 'Their cells stay'} in the rest. ${remedy}`;
  return { text, title };
}

/** How many groups a marker run was asked to test: those tested, those too small and those no cell is read of. */
const groupsAsked = ({ testedCount, skippedGroups, unreadGroups }) => testedCount + skippedGroups.length + unreadGroups.length;

/** "3 groups" of a marker run, or "3 of 47 groups" where no cell is read of some. */
const groupsTested = metadata => (metadata.unreadGroups.length === 0 ? formatCountOf(metadata.testedCount, 'group')
  : `${formatCount(metadata.testedCount)} of ${formatCountOf(groupsAsked(metadata), 'group')}`);

/** The same for its files, whose every row says it: null where every group's cells are read. */
const groupsTestedInFile = metadata => (metadata.unreadGroups.length === 0 ? null : groupsTested(metadata));

/**
 * The genes each group's correction is over: those with a p-value for it, the
 * most of any group (a gene no cell of a group was measured for has none there).
 */
const mostGenesTested = stats => Math.max(0, ...stats.genesTestedByGroup);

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
      clusterGenes: DEFAULTS.clusterGenes,
      clusterGroups: DEFAULTS.clusterGroups,
      distance: DEFAULTS.distance,
      linkage: DEFAULTS.linkage
    };
  }

  _getTitle() {
    return 'Marker genes';
  }

  _getClassName() {
    return 'genes-panel';
  }

  _getOutcome(result) {
    const meta = result?.metadata;
    if (!meta) return null;
    const skipped = describeSkippedGroups(meta, meta.minCellsPerSide, this._options?.minCells ?? meta.minCellsPerSide);
    const unread = meta.unreadGroups.map(group => group.name);
    const line = `${groupsTested(meta)} tested`;
    const left = [
      ...(skipped === null ? [] : [`${skipped.text} (${meta.skippedGroups.map(group => group.name).join(', ')})`]),
      ...(unread.length === 0 ? [] : [`${formatCount(unread.length)} not read (${unread.join(', ')})`]),
    ];
    return { line, ...(left.length === 0 ? {} : { message: `${line}, ${left.join(', ')}` }) };
  }

  // ===========================================================================
  // Options
  // ===========================================================================

  _getOptionsSchema() {
    return MARKER_OPTIONS;
  }

  _getOptionsContext() {
    const categoricalFields = this._groupFields();
    const genes = this.dataLayer.getAvailableVariables('gene_expression');
    if (this._familyCounts?.of !== genes) {
      const { givenOf } = geneIdentities(this.dataLayer.state?.varData);
      this._familyCounts = { of: genes, counts: countGeneFamilies(genes.map(gene => givenOf(gene.key))) };
    }
    const groupsOf = record => {
      const described = this._groupState.key === this._groupKey(record) ? this._groupState.described : null;
      if (described === null) this._loadGroups(record);
      // Every group with open cells can be chosen, with the cells of it a run takes: one with none read is said to be so once asked for.
      const taken = new Map(described?.groups.map(group => [group.code, group.count]));
      return this.dataLayer.groupsListed(record.groupBy, described?.whole ?? [], markerGroupName).map(group => ({
        id: group.optionId, name: markerGroupName(group), count: taken.get(group.code) ?? 0, color: group.color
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
      pages: this.dataLayer.getPages().map(page => ({ id: page.id, name: page.name })),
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
   * What the described groups depend on: the field and the cells a run takes,
   * those genes are read for among them,
   * and the highlights only when those are a page's, the filters only when
   * they are visible ones. With all cells, a highlight change keeps the
   * groups (no re-read, no "Reading the groups…" flash).
   */
  _groupKey(record) {
    const { groupBy, cells } = this._optionsTaken(record);
    const { named, among } = cellScopeParts(cells);
    return `${groupBy}|${cells}|${named === null ? '' : this._highlightRevision}|${among === 'visible' ? this._visibleCellsRevision() : ''}|${this._geneCells(record)?.cells ?? 'every'}`;
  }

  /** Describe the groups of the chosen field in the chosen cells (async), then redraw. */
  _loadGroups(record) {
    const key = this._groupKey(record);
    // A field the dataset no longer holds has no groups to read, nor has a page deleted (Run says it is gone, `_goneReason`).
    if (this._groupState.pending === key || record.groupBy === '' || !this._datasetHolds('obs', record.groupBy) || this._pageGone(record)) return;
    // A read that failed for these groups is not retried on every redraw (it
    // posted its error each time): the next option, cells or highlight
    // change reads again (`_handleOptionsChanged`).
    if (this._groupState.key === key && this._groupState.error != null) return;
    this._groupState = { key, described: null, pending: key };
    const controller = this._ensureController();
    const options = this._optionsTaken(record);
    const cells = this._cellsNow(options);
    // Counted on every open cell while genes are read for none yet (a matrix read after its map): a run waits for them (`_whenGenesHeld`).
    const sample = this._geneCells(options);
    this._groupRead = Promise.resolve()
      .then(() => controller.describeGroups(options.groupBy, controller.scopeOf(options.cells, cells, null), sample === null ? null : { sample, scope: controller.scopeOf(options.cells, cells, sample) }))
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
    if (options.groupBy === '') return refusedAsSet('No field to group by. This dataset has no field of categories.');
    const current = this._groupState.key === this._groupKey(options);
    if (current && this._groupState.error != null) {
      return refusedAsSet(`The groups could not be read. ${this._groupState.error.message}`);
    }
    const described = current ? this._groupState.described : null;
    if (described === null) {
      this._loadGroups(options);
      return 'Reading the groups…';
    }
    const { blocker, asSet } = this._ensureController().plan(options, described);
    return asSet ? refusedAsSet(blocker) : blocker;
  }

  /**
   * How many of the groups asked for a run would test, where genes are read
   * for too few of the open cells of some: with none they would be in no test
   * and not in the rest, with fewer than a test needs in the rest only.
   *
   * Else the memory a run's result holds, said before Run when it exceeds this
   * device's share for analyses: one value of each statistic per tested
   * group and gene, so a high-cardinality field can be narrowed to fewer
   * groups. No limit: the run goes ahead if asked. @override
   */
  _getRunNotice(options) {
    const current = this._groupState.key === this._groupKey(options);
    const described = current ? this._groupState.described : null;
    if (described === null) return null;
    const { testedCount, skipped, unread, minCellsPerSide } = this._ensureController().plan(options, described);
    const whole = new Map(described.whole.map(({ groupName, count }) => [String(groupName), count]));
    const thin = described.sample === null ? [] : skipped.map(({ groupName, count }) => ({ name: String(groupName), cells: count })).filter(({ name }) => whole.get(name) >= minCellsPerSide);
    if (unread.length + thin.length > 0) {
      const lacks = [
        ...(unread.length === 0 ? [] : [`${describeGroupsUnread(unread.map(({ groupName }) => String(groupName)), described.sample)} They would be in no test, and not in the rest.`]),
        ...(thin.length === 0 ? [] : [`${formatCountOf(thin.length, 'group')} read for too few cells: ${formatNames(thin.map(group => groupWithCells(group, whole)))}. A test needs ${formatCount(minCellsPerSide)}, so they would be in the rest only.`]),
      ];
      return {
        text: `${formatCount(testedCount)} of ${formatCountOf(testedCount + skipped.length + unread.length, 'group')} can be tested`,
        warning: `${lacks.join(' ')} ${READ_MORE} first.`,
      };
    }
    const geneCount = this.dataLayer.state?.varData?.fields?.length ?? 0;
    const bytes = testedCount * geneCount * MARKER_RESULT_BYTES_PER_GROUP_GENE;
    const share = residencyBudgetBytes('analysis');
    if (bytes <= share) return null;
    return {
      text: `This is a large result. ${formatCountOf(testedCount, 'group')} × ${formatCountOf(geneCount, 'gene')} hold about ${formatBytes(bytes)} of results, ` +
        `more than this device keeps for analyses (${formatBytes(share)}). Test fewer groups or genes to need less.`,
      warning: null,
    };
  }

  /** Another set of open cells: the groups are described again on them. @override */
  _onOpenCellsChanged() {
    this._groupState = { key: null, described: null, pending: null };
  }

  onHighlightChanged() {
    super.onHighlightChanged();
    if (this._options !== null && this._groupKey(this._options) !== this._groupState.key) this._loadGroups(this._options);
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

  /** @override */
  _takesCellSample() {
    return true;
  }

  /** @override */
  _foldChangeOf(options, transform) {
    return this.dataLayer.foldChangeOf(options.foldChange, this._matrixOf(options), transform);
  }

  /** Its genes: a run reads every gene it tests (about the matrix's). @override */
  _getRunUnits() {
    return Math.max(1, this.dataLayer.state?.varData?.fields?.length ?? 1);
  }

  /** @override */
  _runComputes(options) {
    return options.method;
  }

  async _runAnalysisImpl(options, requestId, job, cells) {
    const controller = this._ensureController();
    const run = await controller.runAnalysis({ options, cells, job });
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    return this._buildResult(run.stats, run.metadata, options, job?.signal ?? null);
  }

  /** A run on every open cell the marker cache keeps, drawn as a run's; null when it keeps none. @override */
  async _knownResult(options, requestId, job, cells) {
    const run = await this._ensureController().runAnalysis({ options, cells, job, keptOnly: true });
    if (run === null || !this._isCurrentAnalysisRequest(requestId)) return null;
    return this._buildResult(run.stats, run.metadata, options, job?.signal ?? null);
  }

  /** The drawn result: the shown markers, the heatmap and its clustering. */
  async _buildResult(kept, metadata, options, signal = null) {
    const display = markerDisplayOf(options);
    // The groups, and the genes under them, as their field's legend lists and colors them.
    const names = kept.groups.map(markerGroupName);
    const listed = this.dataLayer.placesOf(metadata.groupBy, names);
    const colors = this.dataLayer.colorsOf(metadata.groupBy, names, kept.groups.map(({ color }) => color));
    // The same numbers stay the same object, by which Enrichment knows the result it read (`resultKey`).
    const stats = kept.groups.every(({ color }, index) => color === colors[index]) ? kept
      : { ...kept, groups: kept.groups.map((group, index) => ({ ...group, color: colors[index] })) };
    const selection = selectMarkers(stats, display, listed);
    const testedIndices = listed.filter(index => stats.groups[index].tested);
    let matrix = null;
    let clustering = null;
    if (selection.shownGenes.length > 0 && testedIndices.length > 0) {
      matrix = markerMatrix(stats, {
        genes: selection.shownGenes,
        groupIndices: testedIndices,
        transform: this._heatmap.transform
      });
      if (this._show === 'clustered' && (this._heatmap.clusterGenes || this._heatmap.clusterGroups)) {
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
      // `values`: what the heatmap's means are in (the run's, `metadata.values`); `facts`: what a square says when pointed at.
      data: { matrix, clustering, values: metadata.values ?? null, facts: matrix === null ? null : markerFacts(stats, matrix, metadata.foldChange) },
      stats,
      selection,
      options: {
        transform: this._heatmap.transform,
        colorscale: this._heatmap.colorscale,
        hasClustering: this._show === 'clustered',
        clusterGenes: this._heatmap.clusterGenes,
        clusterGroups: this._heatmap.clusterGroups,
        distance: this._heatmap.distance,
        linkage: this._heatmap.linkage,
        showValues: false,
        reverseColorscale: false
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
    const container = this._resultContainer;
    const header = this._renderResultHeader(result);
    if (this._show === 'list' || result.data.matrix === null) {
      if (this._plotPanel.hasPreview) {
        await this._plotPanel.dropPreview();
        if (!this._isCurrentAnalysisRequest(requestId)) return null;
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
      height: Math.min(560, 140 + 14 * result.data.matrix.nRows)
    });
    if (rendered !== null && this._isCurrentAnalysisRequest(requestId)) {
      container.querySelector(':scope > .analysis-result-header')?.remove();
      container.prepend(header);
    }
    return rendered;
  }

  /**
   * What its p-values take for granted where no donor has cells in two of the
   * groups (`stats/replicate-words.js`): each group's markers are then its
   * donors' as well. Groups that share their donors, as cell types do, have
   * none.
   */
  _cautionOf({ metadata, stats }) {
    const caution = cellsOfDonorsCaution(metadata.donors, {
      names: stats.groups.filter((_, index) => metadata.groupCategories[index] !== -1).map(markerGroupName), compare: null,
    });
    return caution?.tone === 'warning' ? caution : null;
  }

  /** What is said of a run's p-values (`_cautionOf`) and of its change (`changeCaution`). */
  _cautionsOf(result) {
    return [this._cautionOf(result), changeCaution(result.metadata)].filter(caution => caution !== null);
  }

  /**
   * What the result line says of a marker result (`_showResultSummary`):
   * what was compared, in words of a known length that fit the narrowest
   * panel ("23 groups vs the rest", "23 of 24 groups tested" when a group
   * was not tested); behind its (i), each group not read, not tested,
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
      value: `${tested}, each against ${reference === null ? 'the cells of the other groups' : `the group ${markerGroupName(reference)}`}.`,
    }];
    const unread = metadata.unreadGroups.map(({ name }) => name);
    if (unread.length > 0) facts.push({ label: 'Not read', value: `${describeGroupsUnread(unread, metadata.geneSample)} They are in no test, and not in the rest.`, tone: 'warning' });
    if (skipped !== null) facts.push({ label: 'Not tested', value: skipped.title, tone: 'warning' });
    if (metadata.pooledGroups.length > 0) {
      facts.push({
        label: 'Pooled',
        value: `${inWords(metadata.pooledGroups.map(group => groupWithCells(group, new Map())))}, each under ${MIN_CELLS_LABEL}, are tested together as one group (${SMALL_GROUPS.label}: ${SMALL_GROUP_LABELS.pool}).`,
        tone: 'info',
      });
    }
    if (metadata.lowNGroups.length > 0) {
      facts.push({
        label: 'Few cells',
        value: `${inWords(metadata.lowNGroups.map(group => groupWithCells(group, new Map())))} ${metadata.lowNGroups.length === 1 ? 'is' : 'are'} tested with fewer cells than ${MIN_CELLS_LABEL} (${SMALL_GROUPS.label}: ${SMALL_GROUP_LABELS.test}), so ${metadata.lowNGroups.length === 1 ? 'its' : 'their'} markers are less certain.`,
        tone: 'warning',
      });
    }
    const ordered = dendrogramOrderFact(result.data?.clustering?.groupOrder ?? null, 'The groups are clustered by the genes shown instead.');
    if (ordered !== null) facts.push(ordered);
    facts.push(...this._cautionsSay(this._cautionsOf(result)).facts);
    const actions = [];
    if (metadata.cached) {
      facts.push({ label: 'From memory', value: 'The same run was answered from memory. Recompute tests again.' });
      actions.push({ label: 'Recompute', onClick: () => { this._controller?.clearCache(); this._pressRun(); } });
    }
    return {
      text: skipped === null && unread.length === 0
        ? `${tested} vs ${reference === null ? 'the rest' : 'a reference'}`
        : `${formatCount(metadata.testedCount)} of ${formatCountOf(groupsAsked(metadata), 'group')} tested`,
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
    const sendButton = (label, mode) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = buttonClassName('quiet');
      button.textContent = label;
      button.addEventListener('click', () => {
        void this._trackInteractiveTask(
          this._goOnIn(mode, { geneSets: this.getMarkerGeneSets(), groupBy: metadata.groupBy }),
          `Send to ${label.toLowerCase()}`
        );
      });
      sendTo.appendChild(button);
    };
    if (typeof this.comparisonModule?.openAnalysis === 'function') {
      sendButton('Score as signature', 'signature');
      sendButton('Dot plot', 'dotplot');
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
      name.append(createGroupSwatch(group.color), markerGroupName(group));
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
    // A group with no marker has nothing to focus: the arrows pass it.
    bindListKeys(list, { row: '.marker-ranked-row:has(button)' });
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
    empty.textContent = `No genes pass the filters (${formatCountOf(mostGenesTested(stats), 'gene')} tested in ${formatCountOf(metadata.testedCount, 'group')}).`;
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
    this.setOptions({ direction: 'both', maxAdjP: 1, minLog2FC: 0, minPctIn: 0, maxPctRef: 100 });
    this._recordOptionsChange(before);
  }

  // ===========================================================================
  // Expanded view
  // ===========================================================================

  /** @override */
  async _renderModalPlot(container, { isCurrent = () => true, result = this._lastResult, options = result?.options } = {}) {
    if (!result) return null;
    await loadAppCode(() => import('../../plots/types/gene-heatmap.js'));
    if (!isCurrent()) return null;
    if (this._figureOf(result) !== null) return super._renderModalPlot(container, { isCurrent, result, options });
    // No gene passes: the panel's own empty state, Relax filters included.
    return this._plotPanel.slotOf('expanded').render({
      render: candidate => {
        candidate.replaceChildren(this._noGenesPass(result));
        return null;
      },
      onRendered: () => {}
    }, { isCurrent });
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

  /** @override The heatmap's look (`_heatmap`), which the history and a session keep as the view's. */
  _holdsPlotOption(key) {
    return HEATMAP_VIEW_KEYS.includes(key);
  }

  _applyPlotOptionChange(key, value) {
    if (HEATMAP_VIEW_KEYS.includes(key)) this._heatmap = { ...this._heatmap, [key]: value };
    if (['transform', 'clusterGenes', 'clusterGroups', 'distance', 'linkage'].includes(key)) {
      return this._trackInteractiveTask(this._redrawForDisplay(), 'Marker heatmap update');
    }
    return super._applyPlotOptionChange(key, value);
  }

  _renderModalStats(container) {
    const result = this._lastResult;
    if (!result?.metadata) return;
    const { metadata } = result;
    const reference = result.stats.groups.find(group => group.reference);
    container.replaceChildren(createFactList([
      { label: 'Group by', value: metadata.groupBy },
      { label: 'Groups tested', value: `${formatCount(metadata.testedCount)} of ${formatCount(metadata.groupCount + metadata.unreadGroups.length)}` },
      ...(metadata.unreadGroups.length === 0 ? [] : [{ label: 'Not read', value: describeGroupsUnread(metadata.unreadGroups.map(({ name }) => name), metadata.geneSample, { listed: names => names.join(', ') }) }]),
      { label: 'Compared against', value: reference ? markerGroupName(reference) : 'The cells of the other groups' },
      { label: 'Method', value: TEST_METHOD_LABELS[metadata.method] },
      ...(metadata.method === 'wilcox' ? [{ label: 'p-values', value: P_CONVENTION_LABELS[metadata.pConvention] }] : []),
      { label: 'Multiple testing', value: CORRECTION_LABELS[metadata.correction] },
      { label: 'Expression matrix', value: metadata.matrixLabel },
      { label: 'Values', value: describeValues(metadata.values, { counts: metadata.counts }) },
      { label: 'Fold change', value: changeName(metadata.foldChange) },
      { label: 'Genes tested', value: formatCount(mostGenesTested(result.stats)) },
      { label: 'Duration', value: metadata.cached ? 'Cached' : formatDuration(metadata.durationMs) },
    ]));
  }

  /** The ranked table of one group, sortable, with copy and exports. */
  _renderModalAnnotations(container) {
    const result = this._lastResult;
    container.replaceChildren();
    if (!result?.stats) return;
    const { stats } = result;
    const testedGroups = result.selection.groups.map(entry => entry.group).filter(group => group.tested);
    if (testedGroups.length === 0) return;
    // The group listed: the one chosen, else the first tested (drawing it chooses nothing).
    const listedId = testedGroups.some(group => group.groupId === this._selectedGroupId)
      ? this._selectedGroupId
      : testedGroups[0].groupId;
    const header = document.createElement('div');
    header.className = 'data-table-tools';
    const groupSelect = document.createElement('select');
    groupSelect.className = 'obs-select';
    groupSelect.setAttribute('aria-label', 'Group');
    for (const group of testedGroups) {
      const option = document.createElement('option');
      option.value = group.groupId;
      option.textContent = markerGroupName(group);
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

    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = buttonClassName('quiet');
    copyButton.textContent = 'Copy genes';
    copyButton.addEventListener('click', () => {
      void copyText(shown.map(i => stats.genes[i]).join('\n'), { what: formatCountOf(shown.length, 'gene'), button: copyButton, category: 'analysis' });
    });
    const files = this._fileRow([
      { label: 'All genes CSV', title: 'Every gene of every group, with scanpy rank_genes_groups_df column names', format: 'CSV', write: () => this._writeAllGenes() },
      { label: 'GMT', title: 'The shown markers of each group as gene sets', format: 'GMT', write: () => this._writeGmt() },
    ]);
    header.append(copyButton, files.root);
    container.appendChild(header);

    const read = values => i => values[groupIndex][i];
    container.append(createTableNote(`${formatCount(order.length)} of ${formatCount(stats.genesTestedByGroup[groupIndex])} tested genes pass the filters`));
    copyButton.disabled = shown.length === 0;
    if (shown.length === 0) return;
    container.append(createResultTable({
      label: `Marker genes of ${markerGroupName(stats.groups[groupIndex])}`,
      columns: [
        { key: 'gene', title: 'Gene', words: i => stats.genes[i], cell: i => this._createGeneButton(stats.genes[i], files.line) },
        { key: 'score', title: 'Score', number: read(stats.scoresByGroup), text: value => formatDecimal(value, 2) },
        { key: 'log2fc', title: changeNames(this._lastResult.metadata.foldChange).short, number: read(stats.log2FoldChangeByGroup), text: value => formatDecimal(value, 2) },
        { key: 'adjusted', title: 'Adj. p', number: read(stats.adjustedPValuesByGroup), text: formatPValue, ascending: true },
        { key: 'in', title: '% in', hint: 'Percent of the group\'s cells expressing the gene', number: read(stats.pctInByGroup), text: value => formatDecimal(value, 0) },
        { key: 'ref', title: '% ref', hint: 'Percent of the cells compared against expressing the gene', number: read(stats.pctRefByGroup), text: value => formatDecimal(value, 0) },
        { key: 'auroc', title: 'AUROC', number: read(stats.aurocByGroup), text: value => formatDecimal(value, 3) },
      ],
      rows: shown,
      tone: i => (stats.scoresByGroup[groupIndex][i] > 0 ? 'up' : 'down'),
    }).element);
  }

  // ===========================================================================
  // Exports
  // ===========================================================================

  /**
   * The shown markers: one line per group and marker, scanpy's column names;
   * with `all`, every gene of every group (the All genes CSV). A group none
   * of whose cells genes were read for has no line: `groups_tested` counts it.
   */
  async tableFile({ all = false } = {}) {
    if (all) return this._allGenesFile();
    const result = this._lastResult;
    if (!result?.selection) return null;
    // Genes by identifier, the shown name beside it (`geneNameColumns`).
    const { idOf } = geneIdentities(this.dataLayer.state?.varData);
    const shown = result.selection.groups.flatMap(({ markers }) => markers.map(marker => marker.gene));
    const columns = geneNameColumns(shown, shown.map(gene => idOf(gene)));
    const tested = groupsTestedInFile(result.metadata);
    const lines = [`group,rank,${columns.header},scores,${changeNames(result.metadata.foldChange).file},pvals,pvals_adj,pct_nz_group,pct_nz_reference,auroc,small_group${tested === null ? '' : ',groups_tested'}`];
    let at = 0;
    for (const { group, markers } of result.selection.groups) {
      for (const marker of markers) {
        lines.push([
          toCSVCell(markerGroupName(group)),
          marker.rank,
          columns.cells(at++),
          toCSVCell(marker.score),
          toCSVCell(marker.log2FoldChange),
          toCSVCell(marker.pValue),
          toCSVCell(marker.adjustedPValue),
          toCSVCell(marker.percentInGroup / 100),
          toCSVCell(marker.percentOutGroup / 100),
          toCSVCell(marker.auroc),
          group.small ? 'true' : 'false',
          ...(tested === null ? [] : [toCSVCell(tested)])
        ].join(','));
      }
    }
    return { name: this._fileNameOf(result), csv: lines.join('\n') };
  }

  /** The All genes CSV button: every gene of every group. @private */
  async _writeAllGenes() {
    const file = await this._allGenesFile();
    if (file === null) return null;
    downloadCSV(file.csv, file.name);
    return [];
  }

  /**
   * Every gene of every group (long), the groups as their field's legend lists
   * them, written by the analysis workers; null with no result.
   */
  async _allGenesFile() {
    const stats = this._lastResult?.stats;
    if (!stats) return null;
    const listed = this.dataLayer.placesOf(this._lastResult.metadata.groupBy, stats.groups.map(markerGroupName));
    // The lanes move to the worker as copies; the groups not tested share
    // one lane of each statistic, copied once.
    const copies = new Map();
    const copied = lanes => listed.map(place => {
      const lane = lanes[place];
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
          groups: listed.map(place => stats.groups[place]).map(group => ({ name: markerGroupName(group), tested: group.tested, small: group.small })),
          scores: copied(stats.scoresByGroup),
          change: { name: changeNames(this._lastResult.metadata.foldChange).file, values: copied(stats.log2FoldChangeByGroup) },
          pvals: copied(stats.pValuesByGroup),
          pvalsAdj: copied(stats.adjustedPValuesByGroup),
          pctIn: copied(stats.pctInByGroup),
          pctRef: copied(stats.pctRefByGroup),
          auroc: copied(stats.aurocByGroup),
          groupsTested: groupsTestedInFile(this._lastResult.metadata)
        }
      },
      { transfer: true }
    );
    return { name: this._fileNameOf(this._lastResult, 'all genes'), csv: rows };
  }

  /** The shown markers of each group as a GMT file. @private */
  _writeGmt() {
    const sets = this.getMarkerGeneSets();
    // Genes leave by their identifier (the var index), as every boundary names them.
    const { idOf } = geneIdentities(this.dataLayer.state?.varData);
    const other = this.otherVersion();
    const description = other === null ? MARKER_GENE_SET_DESCRIPTION : `${MARKER_GENE_SET_DESCRIPTION}. ${other.words}.`;
    downloadBlob(
      new Blob([formatGmt(sets.map(set => ({
        ...set,
        genes: set.genes.map(gene => idOf(gene)),
        description,
      })))], { type: 'text/plain' }),
      `${this._fileNameOf(this._lastResult)}.gmt`
    );
    return [];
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
   * rank order, named as the group is shown (Dot plot's and Gene signature's
   * "From markers"). Empty when no result is shown.
   * @returns {Array<{name: string, genes: string[]}>}
   */
  getMarkerGeneSets() {
    const selection = this._lastResult?.selection;
    if (!selection) return [];
    return selection.groups
      .filter(({ group, markers }) => group.tested && markers.length > 0)
      .map(({ group, markers }) => ({ name: markerGroupName(group), genes: markers.map(marker => marker.gene) }));
  }

  /** Every gene tested in every group (Enrichment ranks them). @override */
  testedGenes() {
    const result = this._lastResult;
    if (!result?.stats) return null;
    const { stats, metadata } = result;
    return { analysis: 'markers', result: { stats, metadata }, options: this._resultInputs?.options ?? this._requireOptions(), matrix: metadata.matrix };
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
      Object.keys(heatmap).sort().join(',') !== 'clusterGenes,clusterGroups,colorscale,distance,linkage,transform'
    ) {
      throw new TypeError('Marker genes view heatmap must hold its transform, colors and clustering');
    }
    this._show = view.show;
    this._selectedGroupId = view.selectedGroupId;
    this._heatmap = { ...heatmap };
  }

  /** @override */
  _followInView(before, after) {
    const at = before.stats.groups.findIndex(({ groupId }) => groupId === this._selectedGroupId);
    if (at >= 0) this._selectedGroupId = after.stats.groups[at].groupId;
  }

  /** A group of the result by its id, named as the result names it (null when there is none). */
  _groupNameOf(groupId) {
    if (groupId === null) return null;
    const group = this._lastResult?.stats?.groups?.find(candidate => candidate.groupId === groupId);
    return group === undefined ? null : markerGroupName(group);
  }

  /** What the result shows, by name: list or heatmap, the group listed, the heatmap's look. @override */
  _viewParams() {
    return { show: this._show, group: this._groupNameOf(this._selectedGroupId), heatmap: { ...this._heatmap } };
  }

  /** @override */
  _prepareViewParams(rest) {
    this._refuseOtherViews(rest, ['show', 'group', 'heatmap']);
    if (rest.show !== undefined && !MARKER_SHOW_CHOICES.includes(rest.show)) {
      throw namedError(RangeError, 'marker-view-unknown', `Marker genes shows ${listNames(MARKER_SHOW_CHOICES)}, not ${quoteName(rest.show)}.`);
    }
    let groupId;
    if (rest.group !== undefined && rest.group !== null) {
      const tested = this._lastResult?.stats?.groups?.filter(group => group.tested) ?? null;
      if (tested === null) throw namedError(RangeError, 'analysis-no-result', 'Marker genes has no result yet: run it, then choose the group its table lists.');
      const names = tested.map(markerGroupName);
      const match = tested[names.indexOf(nameInResult(this._resultInputs?.provenance?.names, this._lastResult.metadata.groupBy, names, categoryDisplayName(rest.group)))];
      if (match === undefined) {
        throw namedError(RangeError, 'marker-group-unknown', `There is no tested group ${quoteName(rest.group)} in the marker genes result; its groups are ${listNames(names)}.`,
          this._groupMissing(rest.group, GROUPS_LISTED_BY.markers.group));
      }
      groupId = match.groupId;
    } else if (rest.group === null) {
      groupId = null;
    }
    if (rest.heatmap !== undefined) {
      for (const [key, value] of Object.entries(rest.heatmap)) {
        if (HEATMAP_VIEW_SWITCHES.includes(key)) {
          if (typeof value !== 'boolean') throw namedError(RangeError, 'marker-heatmap-switch', `The marker heatmap's ${quoteName(key)} is true or false.`);
        } else if (Object.hasOwn(HEATMAP_VIEW_CHOICES, key)) {
          if (!HEATMAP_VIEW_CHOICES[key].includes(value)) {
            throw namedError(RangeError, 'marker-heatmap-choice-unknown', `The marker heatmap's ${key} is one of ${listNames(HEATMAP_VIEW_CHOICES[key])}, not ${quoteName(value)}.`);
          }
        } else {
          throw namedError(RangeError, 'marker-heatmap-option-unknown', `The marker heatmap has no ${quoteName(key)}; it takes ${listNames(HEATMAP_VIEW_KEYS)}.`);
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
        const modal = this._modal;
        if (modal?._annotationsContent) void this._trackInteractiveTask(this._drawBesidePlot(modal, () => this._modal === modal), 'Marker genes view');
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
    // The fold itself stands beside its log2; a ratio of the means as stored is no fold change.
    const change = changeNames(result.metadata.foldChange).row;
    const isFold = change === 'log2_fold_change';
    const rows = [];
    let total = 0;
    for (const { group, markers } of groups) {
      total += markers.length;
      for (const marker of markers.slice(0, top)) {
        rows.push([markerGroupName(group), marker.rank, marker.gene, jsonNumber(marker.score),
          finiteOrNull(marker.log2FoldChange), ...(isFold ? [finiteOrNull(foldOfLog2(marker.log2FoldChange))] : []), finiteOrNull(marker.adjustedPValue),
          finiteOrNull(marker.percentInGroup), finiteOrNull(marker.percentOutGroup), finiteOrNull(marker.auroc)]);
      }
    }
    return {
      columns: ['group', 'rank', 'gene', 'score', ...(isFold ? [change, 'fold_change'] : [change]), 'p_adjusted', 'percent_in_group', 'percent_rest', 'auroc'],
      rows,
      total,
      about: this._resultAbout(result, `each group's top ${top} shown markers, best first (its filters and Rank by): top counts each group`, withheld)
    };
  }

  /** @override */
  _runWords({ metadata, stats }) {
    const reference = stats.groups.find(group => group.reference) ?? null;
    const cells = stats.groups.filter(group => group.tested).reduce((sum, group) => sum + group.cellCount, 0);
    return [
      `${groupsTested(metadata)} of ${PLAIN_QUOTE(metadata.groupBy)} with ${formatCountOf(cells, 'cell')}, each against ${reference === null ? 'the rest' : PLAIN_QUOTE(markerGroupName(reference))}`,
      `${this._testWords(metadata)}, ${CORRECTION_LABELS[metadata.correction]} over ${formatCountOf(mostGenesTested(stats), 'gene')}`,
      `${metadata.matrixLabel}: ${describeValues(metadata.values, { counts: metadata.counts, withheld: true })}`,
      ...changeTaken(metadata.foldChange),
    ].join('; ');
  }

  /** The run's test, as its `about` and its step say it. */
  _testWords(metadata) {
    return `${TEST_METHOD_LABELS[metadata.method]}, cells as observations${metadata.method === 'wilcox' ? ` (${P_CONVENTION_LABELS[metadata.pConvention]})` : ''}`;
  }

  /**
   * How the markers were tested, as the expanded view's Statistics say it,
   * with each tested group's cells (the weight of a marker's evidence) and
   * what each group is compared with.
   */
  _resultAbout(result, rows, withheld) {
    const metadata = result?.metadata;
    const groups = result?.stats?.groups;
    if (!metadata || !Array.isArray(groups)) return null;
    const reference = groups.find(group => group.reference) ?? null;
    return {
      group_by: metadata.groupBy,
      cells_per_group: groups.filter(group => group.tested).map(group => ({ name: markerGroupName(group), cells: group.cellCount })),
      compared_with: reference === null
        ? 'the rest: the run\'s cells of other groups (Rest includes); a cell without a category is in none'
        : `${markerGroupName(reference)} (${formatCountOf(reference.cellCount, 'cell')})`,
      groups_tested: `${metadata.testedCount} of ${metadata.groupCount + metadata.unreadGroups.length}`,
      ...(metadata.unreadGroups.length === 0 ? {} : { groups_not_read: `${describeGroupsUnread(metadata.unreadGroups.map(({ name }) => name), metadata.geneSample, { listed: names => names.join(', ') })} ${READ_MORE}, then run again.` }),
      test: this._testWords(metadata),
      multiple_testing: CORRECTION_LABELS[metadata.correction],
      expression_matrix: metadata.matrixLabel,
      values: describeValues(metadata.values, { counts: metadata.counts, withheld }),
      fold_change: aboutChange(metadata.foldChange),
      genes_tested: mostGenesTested(result.stats),
      rows
    };
  }

  /** Named genes in every group tested, whatever the filters show. @override */
  _namedTable(result, genes, { withheld }) {
    const { stats, metadata } = result;
    const rows = namedMarkerRows(stats, genes);
    return {
      columns: namedMarkerColumns(changeNames(metadata.foldChange).row), rows, total: rows.length,
      about: {
        ...this._resultAbout(result, 'each gene named, in every group tested, whatever the filters; one with not_tested_because has no test there, which is not "no change"', withheld),
        ...(metadata.skippedGroups.length === 0 ? {} : { nothing_tested_in: metadata.skippedGroups.map(({ name, cells }) => ({ name, because: `Too few cells (${formatCount(cells)})` })) }),
      },
    };
  }

  /** @override */
  _matrixOfResult() {
    return this._lastResult?.metadata.matrix ?? null;
  }

  /** @override */
  _keptParts() {
    return ['stats', 'metadata'];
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
