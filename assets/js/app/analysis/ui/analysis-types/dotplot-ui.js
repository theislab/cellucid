/**
 * Dot plot: how much, and in how many cells, each listed gene is expressed
 * in each group (scanpy `pl.dotplot` / `pl.matrixplot`).
 *
 * Only the listed genes are read. The groups of the cells (all, the visible
 * ones, or a page; all groups or a chosen few) are held by every worker
 * (`GROUP_SUMMARY_SET_CONTEXT`), and each gene is summed per group in one
 * pass over its non-zero entries (`GROUP_SUMMARY_COMPUTE_GENES`,
 * `operations/group-expression-summary.js`). How the sums are shown — the
 * scaling, the mean of expressing cells, dot or matrix, the axes, the group
 * order, the colors — is applied to the sums on this thread without reading
 * again. Ordered by a dendrogram, the groups take the order of their field's
 * dendrogram when it has one whose leaves are its categories, a file's own or
 * one Compute made (`shared/dendrogram-order.js`, read again at each
 * drawing so a dendrogram computed since is taken); otherwise they are
 * clustered by the plotted genes' means, and the result line says why.
 *
 * @module analysis-types/dotplot-ui
 */

import { FormBasedAnalysisUI } from './base/form-based-analysis.js';
import { dotplotOptions, DOTPLOT_DISPLAY_OPTIONS } from '../../options/dotplot-options.js';
import { createGeneIndex, geneIdentities, notebookGeneSets, resolveGenes } from '../../shared/gene-sets.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { toCSVCell } from '../../operations/csv-export.js';
import { categoryDisplayName } from '../../../actions/targets/names.js';
import { groupSummaryValues, scaleByGene } from '../../operations/group-expression-summary.js';
import { dendrogramOrderFact, dendrogramOrderOf, groupingOfField } from '../../shared/dendrogram-order.js';
import { createRunTunerFor, runGeneStream, taskGenes } from '../../shared/gene-stream-runner.js';
import { GeneRoute } from '../../data/gene-route.js';
import { createResultEnvelope, requireDatasetGenes } from '../../shared/analysis-result-session.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { createFieldGroups } from './field-groups.js';
import { ClusteringEngine } from '../../genes-panel/clustering-engine.js';
import { residencyBudgetBytes } from '../../../../data/memory-budget.js';
import { missingCategoryCode } from '../../../../data/categorical-storage-contract.js';
import { dotplotMinimumHeight, dotplotMinimumWidth } from '../../plots/types/dotplot.js';
import { maskReadFor } from '../../shared/gene-sample-cells.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';
import { buttonClassName } from '../../../ui/components/controls.js';
import { runScale, taskTransform, withCellScale } from '../../operations/task-values.js';
import { describeValues, geneValueLabel } from '../../../../data/expression-transform.js';

let groupSummaryRun = 0;

/**
 * The cells of a dot plot's groups that hold no value of a gene (a modality
 * that did not measure them: NaN), left out of its means, shares and
 * violins: how many genes have any, and the most cells one gene lacks.
 *
 * @param {{genes: string[], sizes: number[], measured: Uint32Array}} summary
 * @returns {{genes: number, cells: number}}
 */
function unmeasuredCells(summary) {
  const groupCount = summary.sizes.length;
  const cells = summary.sizes.reduce((total, size) => total + size, 0);
  let genes = 0;
  let most = 0;
  for (let gene = 0; gene < summary.genes.length; gene++) {
    let measured = 0;
    for (let group = 0; group < groupCount; group++) measured += summary.measured[gene * groupCount + group];
    if (measured < cells) {
      genes += 1;
      most = Math.max(most, cells - measured);
    }
  }
  return { genes, cells: most };
}

/**
 * Bins of each gene's distribution per group, for the stacked violin: as
 * fine as a violin a row high can show.
 */
const VIOLIN_BINS = 40;

/**
 * Gene `k`'s part of a batch's summary (`GROUP_SUMMARY_COMPUTE_GENES`,
 * gene-major), as views.
 */
function geneSummaryOf(summary, k) {
  const { groupCount, bins } = summary;
  return {
    sum: summary.sum.subarray(k * groupCount, (k + 1) * groupCount),
    expressing: summary.expressing.subarray(k * groupCount, (k + 1) * groupCount),
    sumExpressing: summary.sumExpressing.subarray(k * groupCount, (k + 1) * groupCount),
    measured: summary.measured.subarray(k * groupCount, (k + 1) * groupCount),
    range: summary.range.subarray(2 * k, 2 * k + 2),
    histogram: summary.histogram.subarray(k * groupCount * bins, (k + 1) * groupCount * bins)
  };
}

/** What the result line says orders the groups when their field's dendrogram does not. */
const CLUSTERED_INSTEAD = 'The groups are clustered by the plotted genes\' means instead.';

/** The groups in their field's order. */
const fieldOrderOf = count => Array.from({ length: count }, (_, index) => index);

/**
 * The order of a summary's groups for the plot: by the dendrogram, the order
 * its field's dendrogram gives them when it gives one (`dendrogram`,
 * `shared/dendrogram-order.js`), else a clustering of the plotted genes'
 * means: correlation distance between the groups' mean profiles, average
 * linkage, on the analysis workers by the Genes panel's clustering
 * (`genes-panel/clustering-engine.js`, its heatmap's arithmetic), never on
 * this thread, which thousands of groups held for most of a second.
 *
 * @param {{sizes: number[], genes: string[], sum: Float64Array, measured: Uint32Array}} summary
 * @param {{groupOrder: 'field'|'size'|'dendrogram'}} display
 * @param {import('../../shared/dendrogram-order.js').DendrogramOrder|null} dendrogram
 * @param {AbortSignal|null} [signal] - Stops the clustering's worker tasks
 * @returns {Promise<number[]>} Each plotted group's index in the summary, in plot order
 */
export async function dotplotGroupOrder(summary, { groupOrder }, dendrogram, signal = null) {
  const { sizes, genes, sum, measured } = summary;
  const groupCount = sizes.length;
  const identity = fieldOrderOf(groupCount);
  if (groupOrder === 'field' || groupCount < 2) return identity;
  if (groupOrder === 'size') return identity.sort((a, b) => sizes[b] - sizes[a] || a - b);
  if (groupOrder !== 'dendrogram') throw new RangeError(`Unknown group order "${groupOrder}"`);
  if (dendrogram !== null && dendrogram.problem === null) return Array.from(dendrogram.order);
  // The means of `groupSummaryValues`, gene-major (a row a gene, a column a group): the sums over the measured cells,
  // which the workers divide (a group none of whose cells has a value of a gene counts as 0 there) and read by
  // column, so the page's thread makes no pass over the groups × genes.
  const { colOrder } = await new ClusteringEngine().clusterMatrix({
    matrix: { values: sum, counts: measured, nRows: genes.length, nCols: groupCount },
    clusterRows: false,
    clusterCols: true,
    distance: 'correlation',
    linkage: 'average',
    memoryBudgetBytes: Math.max(1, Math.floor(residencyBudgetBytes('analysis'))),
    signal
  });
  return colOrder;
}

/**
 * The dot plot of a shown result drawn at `size` (the expanded view, a
 * picture): the largest dot scaled to the room one gene and one group get
 * there, the plot laid out for that size by its type.
 *
 * @param {{data: Object, options?: Object}} result - A shown result
 * @param {{width: number, height: number}} size - In CSS px; an unmeasured side counts as 800 × 500
 * @returns {import('../../plots/plot-picture.js').FigureDrawing}
 */
function figureOf(result, { width, height }) {
  const { data } = result;
  const across = data.swap ? data.groups.length : data.genes.length;
  const down = data.swap ? data.genes.length : data.groups.length;
  const room = Math.min((width || 800) * 0.8 / Math.max(1, across), (height || 500) * 0.8 / Math.max(1, down));
  return { plotType: 'dotplot', pageData: { ...data, cellSizePx: room }, options: result.options ?? {} };
}

/**
 * The plot data from a summary and the display options: color values,
 * fractions and means in the plot's group order.
 *
 * @param {Object} summary - `result.summary`
 * @param {Object} display - The options record
 * @param {number} cellSizePx
 * @param {ReadonlyArray<number>} order - The summary's groups in plot order (`dotplotGroupOrder`)
 */
export function dotplotPlotData(summary, display, cellSizePx, order) {
  const { genes, geneSets, groups, sizes, sum, expressing, sumExpressing, measured } = summary;
  const geneCount = genes.length;
  const groupCount = groups.length;
  const values = groupSummaryValues({ sum, expressing, sumExpressing, measured, geneCount, groupCount });
  const source = display.meanOnlyExpressing ? values.meanExpressing : values.mean;
  const color = scaleByGene(source, geneCount, groupCount, display.scale);
  // Each gene's distribution per group, in plot order, as fractions of the
  // group's measured cells per bin.
  const bins = summary.bins;
  const density = new Float64Array(geneCount * groupCount * bins);
  for (let gene = 0; gene < geneCount; gene++) {
    order.forEach((group, position) => {
      const from = (gene * groupCount + group) * bins;
      const to = (gene * groupCount + position) * bins;
      const n = measured[gene * groupCount + group];
      for (let bin = 0; bin < bins; bin++) {
        density[to + bin] = n > 0 ? summary.histogram[from + bin] / n : 0;
      }
    });
  }
  const reorder = array => {
    const out = new Float64Array(array.length);
    for (let gene = 0; gene < geneCount; gene++) {
      order.forEach((group, position) => {
        out[gene * groupCount + position] = array[gene * groupCount + group];
      });
    }
    return out;
  };
  return {
    genes,
    geneSets,
    groups: order.map(index => groups[index]),
    cellCounts: order.map(index => sizes[index]),
    measured: reorder(measured),
    color: reorder(color),
    fraction: reorder(values.fraction),
    mean: reorder(source),
    // What the colors are, with the units of the values the run read
    // ("Mean expression · log1p(norm.)", `summary.values`).
    colorLabel: geneValueLabel({
      none: display.meanOnlyExpressing ? 'Mean in expressing cells' : 'Mean expression',
      var: 'Mean, scaled per gene',
      z: 'Mean, z per gene'
    }[display.scale], summary.values),
    colorMap: display.colorMap,
    maxDotSize: display.maxDotSize,
    cellSizePx,
    layout: display.plot,
    bins,
    range: summary.range,
    density,
    swap: display.swapAxes,
    showSingleSetName: true
  };
}

export class DotplotUI extends FormBasedAnalysisUI {
  static getRequirements() {
    return {
      minPages: 0,
      maxPages: null,
      description: 'Choose the groups and the genes',
      geneExpression: true
    };
  }

  constructor(options) {
    super(options);
    this._plotContainerIdBase = this._instanceId ? `${this._instanceId}-dotplot` : 'dotplot';
    this._geneIndex = null;
    this._fieldGroups = createFieldGroups({
      dataLayer: this.dataLayer,
      onReady: () => this._refreshOptionsContext(),
      onError: error => this._notifications.error(`Dot plot groups: ${sayFailure(error)}`, { ...failureDetails(error), category: 'analysis' })
    });
  }

  /** Another set of open cells: the categories' counts are counted again on them. @override */
  _onOpenCellsChanged() {
    this._fieldGroups.reset();
  }

  _getTitle() {
    return 'Dot plot';
  }

  _getClassName() {
    return 'dotplot';
  }

  _getOptionsSchema() {
    return dotplotOptions;
  }

  _getRunNoun() {
    return 'dot plot';
  }

  validateDataRequirements() {
    const base = super.validateDataRequirements();
    if (!base.valid) return base;
    if (this.dataLayer.getAvailableVariables('categorical_obs').length === 0) {
      return { valid: false, error: 'Requires a categorical field to group the cells by.' };
    }
    return { valid: true };
  }

  _geneNames() {
    return this.dataLayer.getAvailableVariables('gene_expression').map(info => info.key);
  }

  _getOptionsContext() {
    const categoricalFields = this.dataLayer.getAvailableVariables('categorical_obs').map(info => ({
      key: info.key,
      name: info.name ?? info.key,
      // Null until the field is read: its categories are not known yet.
      categoryCount: Array.isArray(info.categories) ? info.categories.length : (info.categoryCount ?? null),
      obsm: info.obsm ?? null
    }));
    return {
      categoricalFields,
      colorField: this.dataLayer.getColoringCategoricalField(),
      pages: this.dataLayer.getPages().map(page => ({ id: page.id, name: page.name })),
      groupsFor: (_entry, record) => this._fieldGroups.groups(record.groupBy),
      getGenes: () => this._geneNames(),
      getGeneIdentities: () => geneIdentities(this.dataLayer.state?.varData),
      // Marker genes made in the panel, read without making its analysis (a read makes no state).
      getMarkerSets: () => this.comparisonModule.getUIManager().peekUI('genesPanel')?.getMarkerGeneSets() ?? null,
      getNotebookSets: () => notebookGeneSets(this.dataLayer.state),
      expressionMatrices: this.dataLayer.getExpressionMatrices()
    };
  }

  _getRunBlocker(options) {
    if (options.groupBy === '') return 'Choose the field to group the cells by';
    const requested = options.geneSets.flatMap(set => set.genes);
    if (requested.length === 0) return 'Add the genes to plot';
    this._geneIndex ??= createGeneIndex(this._geneNames(), geneIdentities(this.dataLayer.state?.varData));
    // Another matrix's genes are read when it runs: its result line's (i)
    // names those it lacks.
    if (options.matrix === 'mapped' && resolveGenes(requested, this._geneIndex).resolved.length === 0) {
      return 'None of the genes is in this dataset';
    }
    if (options.groups.mode === 'subset' && options.groups.ids.length === 0) {
      return 'Choose at least one group';
    }
    return null;
  }

  _refreshOptionsContext() {
    this._geneIndex = null;
    super._refreshOptionsContext();
  }

  _isDisplayOption(key) {
    return DOTPLOT_DISPLAY_OPTIONS.includes(key);
  }

  async _rebuildForDisplay(options) {
    const result = this._lastResult;
    if (!result) return null;
    const dendrogram = await this._dendrogramOrder(result.summary, options, null);
    const order = await dotplotGroupOrder(result.summary, options, dendrogram);
    return { ...result, dendrogram, data: dotplotPlotData(result.summary, options, this._cellSizePx(result.summary), order) };
  }

  /**
   * The order the groups of a summary take from their field's dendrogram
   * (`shared/dendrogram-order.js`), when the options order them by one;
   * null otherwise, and when the field has none or no dataset is shown to
   * read one of.
   * @param {Object} summary
   * @param {Object} options
   * @param {AbortSignal|null} signal
   * @returns {Promise<import('../../shared/dendrogram-order.js').DendrogramOrder|null>}
   */
  async _dendrogramOrder(summary, options, signal) {
    if (options.groupOrder !== 'dendrogram') return null;
    const link = this.comparisonModule?.computedResults?.() ?? null;
    if (link === null) return null;
    return dendrogramOrderOf(summary.grouping, summary.groupCategories, { readUns: link.readUns, computed: link.value(), signal });
  }

  /**
   * The preview's height: 22 px a row up to 640 px, and never so short that
   * one name runs down onto the next (`dotplotMinimumHeight`).
   */
  _previewHeight(data) {
    const rows = data.swap ? data.genes.length : data.groups.length;
    const width = this._resultContainer?.clientWidth || 300;
    return Math.max(220, Math.min(rows * 22 + 140, 640), dotplotMinimumHeight(data, width));
  }

  /** The room one row gets in the preview: its height over the rows. */
  _cellSizePx(summary) {
    const width = this._resultContainer?.clientWidth || 300;
    const across = summary.genes.length;
    const down = summary.groups.length;
    return Math.max(6, Math.min(width * 0.75 / Math.max(1, across), 240 / Math.max(1, down) + 8));
  }

  _scopeMask(cells, cellCount) {
    // Genes are read for a sample of the open cells (`genes`): the scope is
    // its cells among them (`shared/gene-sample-cells.js`).
    const sample = this.dataLayer.state?.getGeneSample?.() ?? null;
    if (cells === 'all') {
      if (sample === null) return null;
      const mask = new Uint8Array(cellCount);
      mask.fill(1, 0, sample.cells);
      return mask;
    }
    if (cells === 'visible') return maskReadFor(this.dataLayer.getVisibleCellMask(), sample);
    if (!cells.startsWith('page:')) throw new RangeError(`Unknown cell scope "${cells}"`);
    const mask = new Uint8Array(cellCount);
    for (const index of this.dataLayer.getCellIndicesForPage(cells.slice('page:'.length))) mask[index] = 1;
    return maskReadFor(mask, sample);
  }

  /** @override */
  _takesCellSample() {
    return true;
  }

  async _runAnalysisImpl(options, requestId, job, sample = null) {
    const signal = job.signal;
    // Genes: each set's genes as the dataset names them, in order; a gene in
    // two sets is a column in each, as in scanpy.
    this._geneIndex ??= createGeneIndex(this._geneNames(), geneIdentities(this.dataLayer.state?.varData));
    // Another matrix's genes, named on its own axis (raw has its own).
    const geneIndex = options.matrix === 'mapped'
      ? this._geneIndex
      : createGeneIndex(await this.dataLayer.getGeneKeys(options.matrix));
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const genes = [];
    const geneSets = [];
    const unmatched = [];
    for (const set of options.geneSets) {
      const resolution = resolveGenes(set.genes, geneIndex);
      // Appended one at a time: a pasted gene set as long as a genome's
      // gene list, spread as arguments, would exceed the call stack.
      for (const gene of resolution.unmatched) unmatched.push(gene);
      for (const entry of resolution.ambiguous) unmatched.push(entry.requested);
      if (resolution.resolved.length === 0) continue;
      geneSets.push({ name: set.name, start: genes.length, end: genes.length + resolution.resolved.length });
      for (const gene of resolution.resolved) genes.push(gene);
    }
    const uniqueGenes = [...new Set(genes)];
    if (uniqueGenes.length === 0) {
      throw new Error(`None of the genes is in ${this.dataLayer.resolveExpressionMatrix(options.matrix).label}`);
    }
    job.setPlan(`Reads ${formatCountOf(uniqueGenes.length, 'gene')}`);

    job.step('Grouping cells');
    const field = await this.dataLayer.ensureObsFieldLoaded(options.groupBy, { signal });
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const categories = field.categories.map(String);
    const shown = options.groups.mode === 'subset' ? new Set(options.groups.ids) : null;
    const groupOfCode = new Int32Array(Math.max(1, categories.length)).fill(-1);
    const groups = [];
    // Each group's category, as a dendrogram of the field orders it (`shared/dendrogram-order.js`).
    const categoryOfGroup = [];
    categories.forEach((name, code) => {
      if (shown !== null && !shown.has(name)) return;
      groupOfCode[code] = groups.length;
      categoryOfGroup.push(code);
      // Named as shown (`(empty)`, `(blank)` for a category with no name).
      groups.push(categoryDisplayName(field.categories[code]));
    });
    const cellCount = field.codes.length;
    // A first pass (`shared/progressive-cells.js`): the scope's cells in the sample.
    const scope = sample === null ? this._scopeMask(options.cells, cellCount) : sample.mask(this._scopeMask(options.cells, cellCount));
    const cellGroup = groups.length <= 0x7fff ? new Int16Array(cellCount) : new Int32Array(cellCount);
    const missing = missingCategoryCode(field.codes);
    for (let cell = 0; cell < cellCount; cell++) {
      const code = field.codes[cell];
      cellGroup[cell] = (scope !== null && scope[cell] === 0) || code === missing || code >= groupOfCode.length
        ? -1
        : groupOfCode[code];
    }
    const sizes = new Array(groups.length).fill(0);
    for (const group of cellGroup) if (group >= 0) sizes[group] += 1;
    // Groups with no cell in scope are left out of the plot.
    if (sizes.every(size => size === 0)) throw new Error('No cells of the chosen groups are in the chosen cells');

    // The run's values (Data mapping › Expression values): each cell's
    // library size before the genes are read when they are normalized.
    const holdsCounts = this.dataLayer.matrixHoldsCounts(options.matrix);
    const values = await this.dataLayer.runValues(options.matrix, {
      readTo: (await this.dataLayer.geneCellsOf(options.matrix))?.cells ?? null, signal, owner: job.id
    });
    if (!this._isCurrentAnalysisRequest(requestId)) return null;

    const computeManager = getComputeManager();
    const contextId = `group-summary-${++groupSummaryRun}`;
    const geneSums = new Map();
    let route = null;
    // Set inside the try: a cancel during the broadcast leaves the context in
    // the workers that already took it, so the clear is owed once it is sent.
    try {
      await computeManager.broadcast(
        OperationType.GROUP_SUMMARY_SET_CONTEXT,
        () => ({ contextId, cellGroup: cellGroup.slice(), groupCount: groups.length }),
        { signal, retainAs: contextId }
      );
      job.step('Reading genes');
      const backend = computeManager.selectBackend(OperationType.GROUP_SUMMARY_COMPUTE_GENES);
      const poolSize = backend === 'worker' ? computeManager.getStatus().worker.stats.poolSize : 1;
      const tuner = createRunTunerFor(this.dataLayer, poolSize, uniqueGenes.length);
      // Computing in the workers, the genes go to them over a gene route.
      route = backend === 'worker'
        ? await GeneRoute.open({ dataLayer: this.dataLayer, pool: computeManager.workerPool(), signal })
        : null;
      let done = 0;
      await withCellScale(computeManager, { scale: runScale(values), backend, signal }, scaleId => runGeneStream({
        dataLayer: this.dataLayer,
        genes: uniqueGenes,
        tuner,
        route,
        matrix: options.matrix,
        values,
        owner: job.id,
        // A few genes the user is waiting to see, not one of a long run's.
        priority: 'normal',
        signal,
        isCurrent: () => this._isCurrentAnalysisRequest(requestId),
        dispatch: (task, onTiming) => computeManager.execute(
          OperationType.GROUP_SUMMARY_COMPUTE_GENES,
          { contextId, ...taskGenes(task, taskTransform(values, scaleId)), cutoff: options.cutoff, bins: VIOLIN_BINS },
          { ...(task.worker === null ? { backend } : { backend, worker: task.worker }), transfer: true, signal, onTiming }
        ),
        onResult: (task, summary) => {
          task.genes.forEach((gene, k) => geneSums.set(gene, geneSummaryOf(summary, k)));
          done += task.genes.length;
          job.items(done, uniqueGenes.length, 'genes');
        }
      }));
    } finally {
      if (route !== null) {
        void route.close().catch(error => console.warn('[DotPlot] Closing the gene route failed:', error));
      }
      await computeManager.broadcast(
        OperationType.GROUP_SUMMARY_CLEAR_CONTEXT,
        () => ({ contextId }),
        { releases: contextId }
      );
    }
    if (!this._isCurrentAnalysisRequest(requestId)) return null;

    // Gene-major sums over the plot's genes (a gene in two sets twice).
    const groupCount = groups.length;
    const sum = new Float64Array(genes.length * groupCount);
    const expressing = new Uint32Array(genes.length * groupCount);
    const sumExpressing = new Float64Array(genes.length * groupCount);
    const measured = new Uint32Array(genes.length * groupCount);
    genes.forEach((gene, row) => {
      const part = geneSums.get(gene);
      sum.set(part.sum, row * groupCount);
      expressing.set(part.expressing, row * groupCount);
      sumExpressing.set(part.sumExpressing, row * groupCount);
      measured.set(part.measured, row * groupCount);
    });
    // Leave out the groups with no cells in scope.
    const keep = groups.map((_, index) => index).filter(index => sizes[index] > 0);
    const pick = (array, Type) => {
      const out = new Type(genes.length * keep.length);
      for (let gene = 0; gene < genes.length; gene++) {
        keep.forEach((group, position) => { out[gene * keep.length + position] = array[gene * groupCount + group]; });
      }
      return out;
    };
    const histogram = new Uint32Array(genes.length * keep.length * VIOLIN_BINS);
    const range = new Float64Array(genes.length * 2);
    genes.forEach((gene, row) => {
      const part = geneSums.get(gene);
      range.set(part.range, row * 2);
      keep.forEach((group, position) => {
        histogram.set(
          part.histogram.subarray(group * VIOLIN_BINS, (group + 1) * VIOLIN_BINS),
          (row * keep.length + position) * VIOLIN_BINS
        );
      });
    });
    const summary = {
      groupBy: options.groupBy,
      matrix: options.matrix,
      matrixLabel: this.dataLayer.resolveExpressionMatrix(options.matrix).label,
      counts: holdsCounts,
      values: values.record,
      bins: VIOLIN_BINS,
      range,
      histogram,
      cells: options.cells,
      cutoff: options.cutoff,
      genes,
      geneSets,
      groups: keep.map(index => groups[index]),
      sizes: keep.map(index => sizes[index]),
      // What a dendrogram of the field is matched to: the field's columns and categories, each group's category.
      grouping: groupingOfField(this.dataLayer.state, field.fieldIndex),
      groupCategories: keep.map(index => categoryOfGroup[index]),
      sum: pick(sum, Float64Array),
      expressing: pick(expressing, Uint32Array),
      sumExpressing: pick(sumExpressing, Float64Array),
      // Each gene's cells with a value per group: a cell a modality did not
      // measure (NaN) is out of the gene's mean, share and violin.
      measured: pick(measured, Uint32Array),
      unmatched: [...new Set(unmatched)]
    };
    const dendrogram = await this._dendrogramOrder(summary, options, signal);
    const order = await dotplotGroupOrder(summary, options, dendrogram, signal);
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    return {
      type: 'dotplot',
      plotType: 'dotplot',
      title: 'Dot plot',
      subtitle: `${formatCountOf(genes.length, 'gene')} by ${options.groupBy}`,
      options: {},
      data: dotplotPlotData(summary, options, this._cellSizePx(summary), order),
      summary,
      dendrogram
    };
  }

  _getSuccessMessage(result = this._lastResult) {
    const summary = result?.summary;
    return summary
      ? `Dot plot: ${formatCountOf(summary.genes.length, 'gene')} in ${formatCountOf(summary.groups.length, 'group')}`
      : 'Dot plot complete';
  }

  async _showResult(result, requestId) {
    const height = this._previewHeight(result.data);
    const rendered = await this._renderPreviewPlot({
      result,
      requestId,
      containerId: this._plotContainerIdBase,
      expandable: true,
      height,
      // Every gene and group is named: a panel too narrow for them scrolls.
      minWidth: dotplotMinimumWidth(result.data, height)
    });
    if (rendered === null || !this._isCurrentAnalysisRequest(requestId)) return rendered;
    this._showResultSummary(this._resultSay(result));
    return rendered;
  }

  /**
   * What the result line says of a dot plot: what was drawn, in words of a
   * known length that fit the narrowest panel, amber when a gene asked for
   * is not in the dataset; behind its (i), the genes not found, the cells
   * without a value left out, and the order the groups took from their
   * field's dendrogram, or why they took none (amber). The field grouped by
   * and the cells are the Expand view's table (`_renderModalStats`).
   * @param {Object} result
   * @returns {import('../components/result-line.js').ResultSay}
   */
  _resultSay(result) {
    const summary = result.summary;
    const facts = [];
    if (summary.unmatched.length > 0) {
      facts.push({ label: `${formatCount(summary.unmatched.length)} not found`, value: `Not in this dataset, left out: ${summary.unmatched.join(', ')}.` });
    }
    const unmeasured = unmeasuredCells(summary);
    if (unmeasured.genes > 0) {
      facts.push({
        label: 'Cells without a value',
        value: `Cells without a value (not measured) of ${formatCountOf(unmeasured.genes, 'gene')}, up to ${formatCountOf(unmeasured.cells, 'cell')} a gene: they are left out of the means, the shares expressing and the violins, as differential expression leaves them out. Hover a dot for its group's cells with a value.`,
      });
    }
    const ordered = dendrogramOrderFact(result.dendrogram ?? null, CLUSTERED_INSTEAD);
    if (ordered !== null) facts.push(ordered);
    return {
      text: `${formatCountOf(summary.genes.length, 'gene')} · ${formatCountOf(summary.groups.length, 'group')}`,
      tone: summary.unmatched.length > 0 || (result.dendrogram?.problem ?? null) !== null ? 'warning' : 'muted',
      facts,
    };
  }

  /**
   * The expanded view draws at its own size: dots scale to its cells. A
   * window too small to name every gene and group draws the plot as large as
   * they need, and its plot section scrolls.
   */
  async _renderModalPlot(container, context = {}) {
    const result = context.result ?? this._lastResult;
    const minHeight = dotplotMinimumHeight(result.data, container.clientWidth || 800);
    container.style.minHeight = `${minHeight}px`;
    container.style.minWidth = `${dotplotMinimumWidth(result.data, Math.max(minHeight, container.clientHeight))}px`;
    return super._renderModalPlot(container, { ...context, result });
  }

  /** @override */
  _figureOf(result, size) {
    return figureOf(result, size);
  }

  _renderModalStats(container) {
    const summary = this._lastResult?.summary;
    if (!summary) return;
    const rows = [
      ['Group by', summary.groupBy],
      ['Groups', formatCount(summary.groups.length)],
      ['Genes', formatCount(summary.genes.length)],
      ['Expression matrix', summary.matrixLabel],
      ['Values', describeValues(summary.values, { counts: summary.counts })],
      ['Cells', formatCount(summary.sizes.reduce((total, size) => total + size, 0))],
      ['Expressed above', String(summary.cutoff)]
    ];
    const unmeasured = unmeasuredCells(summary);
    if (unmeasured.genes > 0) {
      rows.push(['Cells without a value (left out)', `${formatCountOf(unmeasured.genes, 'gene')}, up to ${formatCountOf(unmeasured.cells, 'cell')} each`]);
    }
    if (summary.unmatched.length > 0) rows.push(['Not found', summary.unmatched.join(', ')]);
    container.innerHTML = `<table class="analysis-stats-table">${rows.map(([label, value]) => `<tr><td>${escapeHtml(label)}</td><td><strong>${escapeHtml(value)}</strong></td></tr>`).join('')}</table>`;
  }

  _renderModalAnnotations(container) {
    container.innerHTML = '<p class="empty-state">Dot color: mean expression in the group. Dot size: share of the group\'s cells expressing the gene.</p>';
  }

  /** The long table, unscaled: one row per group and gene (the CSV, the agent's read). */
  _longTable(result) {
    const data = dotplotPlotData(result.summary, { ...this._requireOptions(), scale: 'none', meanOnlyExpressing: false }, 1, fieldOrderOf(result.summary.groups.length));
    return PlotRegistry.get('dotplot').exportCSV(data);
  }

  /**
   * Each group's top `top` genes by mean expression, from the long table,
   * as an agent reads the result (`describeResult`).
   * @override
   */
  _resultTable(result, top, { withheld }) {
    const { columns, rows } = this._longTable(result);
    const byGroup = new Map();
    for (const row of rows) {
      if (!byGroup.has(row.group)) byGroup.set(row.group, []);
      byGroup.get(row.group).push(row);
    }
    const mean = row => (Number.isFinite(row.mean) ? row.mean : -Infinity);
    const chosen = [...byGroup.values()].flatMap(group => [...group].sort((a, b) => mean(b) - mean(a)).slice(0, top));
    const summary = result.summary;
    return {
      columns,
      rows: chosen.map(row => columns.map(column => (typeof row[column] === 'number' && !Number.isFinite(row[column]) ? null : row[column]))),
      total: rows.length,
      // What a mean is of: a mean of raw counts is not an expression level.
      about: {
        group_by: summary.groupBy,
        expression_matrix: summary.matrixLabel,
        values: describeValues(summary.values, { counts: summary.counts, withheld }),
        rows: 'each group\'s genes by mean, highest first'
      }
    };
  }

  tableFile() {
    const result = this._lastResult;
    if (!result) return null;
    const csv = this._longTable(result);
    // One CSV cell rule (`toCSVCell`): a missing value is an empty cell, as in every CSV the app writes.
    const cell = toCSVCell;
    // The means' column names the values the run read ("mean · log1p(norm.)").
    const header = csv.columns.map(column => cell(column === 'mean' ? geneValueLabel(column, result.summary.values) : column));
    const lines = [header.join(','), ...csv.rows.map(row => csv.columns.map(column => cell(row[column])).join(','))];
    return { name: 'dot_plot', csv: lines.join('\n') };
  }

  /** "Score as signature": the plotted genes, one signature per gene set. */
  async scoreAsSignature() {
    const summary = this._lastResult?.summary;
    if (!summary) return;
    await this.comparisonModule.openAnalysis('signature', {
      options: {
        geneSets: summary.geneSets.map(set => ({ name: set.name, genes: summary.genes.slice(set.start, set.end) }))
      }
    });
  }

  _renderPreviewExpandAction(result) {
    const expand = super._renderPreviewExpandAction(result);
    // Beside Expand once: a result landing keeps the row's buttons.
    if (expand.parentElement.querySelector('.dotplot-score-signature') !== null) return expand;
    const score = document.createElement('button');
    score.type = 'button';
    score.className = `${buttonClassName('quiet')} dotplot-score-signature`;
    score.textContent = 'Score as signature';
    score.addEventListener('click', () => this._trackInteractiveTask(this.scoreAsSignature(), 'Score as signature'));
    expand.parentElement.appendChild(score);
    return expand;
  }

  // ---------------------------------------------------------------- Sessions

  _exportResult() {
    if (this._lastResult === null || this._lastResult === undefined) return null;
    return createResultEnvelope('dotplot', this._lastResult);
  }

  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    // Checked as the data it is (`shared/analysis-result-checks.js`). Its groups are the ones it ran on
    // (`summary.groups`): the field it grouped by is not asked for.
    const result = restoredResultPayload(envelope, 'dotplot');
    await requireDatasetGenes(this.dataLayer, result.summary.genes, 'The dot plot result', result.summary.matrix);
    await this._restoreAnalysisResult(result, envelope.provenance);
  }
}

export function createDotplotUI(options) {
  const ui = new DotplotUI(options);
  ui.init(options.container);
  return ui;
}
