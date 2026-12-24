/**
 * Dot plot: how much, and in how many cells, each listed gene is expressed
 * in each group (scanpy `pl.dotplot` / `pl.matrixplot`), and beside the
 * genes, or alone, numeric columns of the cells: QC metrics, scores,
 * activities, one's own numbers. A field is a row as a gene is: summed by the
 * same operation, from its values as stored (no normalization, no log1p),
 * after the genes (`summary.genes`, then `summary.fields`). What has more than
 * one unit is not one color scale, so the automatic color scales each row
 * then (`operations/dotplot-summary.js` `scaleDrawnOf`).
 *
 * Genes of several modalities (`CD3E` and the surface protein `prot:CD3`) are
 * blocks beside each other, genes first (`summary.blocks`,
 * `dotplot-blocks.js`): each modality's own matrix is read in its own values
 * and summed over the same groups, above a cutoff of its own, and drawn on a
 * color scale of its own. A name no gene of the mapped matrix has is looked
 * for among the features of the other modalities; an action records, and the
 * gene set editor holds, the name that says which was taken (`prot:PDL1`).
 *
 * Only the listed genes are read. The groups of the cells (all, the visible
 * ones, or a page; all groups or a chosen few) are held by every worker
 * (`GROUP_SUMMARY_SET_CONTEXT`), and each gene is summed per group in one
 * pass over its non-zero entries (`GROUP_SUMMARY_COMPUTE_GENES`,
 * `operations/group-expression-summary.js`). Split by a second field, a
 * group's cells of each of its categories are summed as a group of their own,
 * a row of the plot (`summary.split.rows`); its groups are ordered as the
 * whole groups are. How the sums are shown — the
 * scaling, the mean of expressing cells, dot or matrix, the axes, the group
 * order, the colors — is applied to the sums on this thread without reading
 * again. Ordered by a dendrogram, the groups take the order of their field's
 * dendrogram when it has one whose leaves are its categories, a file's own or
 * one Compute made (`shared/dendrogram-order.js`, read again at each
 * drawing so a dendrogram computed since is taken); otherwise they are
 * clustered by the plotted genes' means (without genes, the fields' z-scored
 * means), and the result line says why.
 *
 * @module analysis-types/dotplot-ui
 */

import { FormBasedAnalysisUI } from './base/form-based-analysis.js';
import { dotplotOptions, DOTPLOT_DISPLAY_OPTIONS } from '../../options/dotplot-options.js';
import { resolveGenes, sharedNamesFact } from '../../shared/gene-sets.js';
import { matrixOfModality, modalityOfMatrix, nounOf } from '../../data/named-gene.js';
import { countsAntibodies } from '../../../../data/modality-roles.js';
import { columnNameWithin, modalityKey } from '../../../../data/anndata/element-slots.js';
import { transformKey } from '../../../../data/expression-transform.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { toCSVCell } from '../../operations/csv-export.js';
import { PLAIN_QUOTE, categoryDisplayName, plainSentence, quoteName } from '../../../actions/targets/names.js';
import { PLACES, placePath } from '../../../../words/place-names.js';
import { groupSummaryValues, scaleByGene } from '../../operations/group-expression-summary.js';
import { VIOLIN_BINS, cutoffOf, geneSummaryOf, plottedRows, scaleDrawnOf, summaryOfRows } from '../../operations/dotplot-summary.js';
import { aboveDsbThreshold, blockCounts, blockNoun, blocksDrawn, cutoffFacts, cutoffWords, plottedWords, saysModalities } from './dotplot-blocks.js';
import { papersOfCutoff } from '../../stats/test-papers.js';
import { dendrogramOrderFact, dendrogramOrderOf, groupingOfField } from '../../shared/dendrogram-order.js';
import { createRunTunerFor, runGeneStream, taskGenes } from '../../shared/gene-stream-runner.js';
import { GeneRoute } from '../../data/gene-route.js';
import { createResultEnvelope, requireDatasetGenes } from '../../shared/analysis-result-session.js';
import { refusedAsSet, runRefusal } from '../../shared/run-refusals.js';
import { restoredResultPayload } from '../../shared/analysis-result-checks.js';
import { countNoun, formatCount, formatCountOf, formatNames } from '../../../../utils/format-units.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { createFieldGroups } from './field-groups.js';
import { ClusteringEngine } from '../../genes-panel/clustering-engine.js';
import { residencyBudgetBytes } from '../../../../data/memory-budget.js';
import '../../plots/types/dotplot.js';
import { cellScopeParts } from '../../shared/cell-scope.js';
import { cellScope, codesChosen, countCategories } from '../../shared/run-cells.js';
import { READ_MORE, categoriesUnread, describeGroupsUnread, geneSampleUse } from '../../shared/gene-sample-cells.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';
import { buttonClassName, createFactList } from '../../../ui/components/controls.js';
import { createTableNote } from '../../../ui/components/result-table.js';
import { runScale, taskTransform, withCellScale } from '../../operations/task-values.js';
import { describeValues, geneValueLabel, valuesNoteOfGenes } from '../../../../data/expression-words.js';

let groupSummaryRun = 0;

/**
 * The cells of a dot plot's groups that hold no value of a gene or a field (a
 * modality that did not measure them: NaN), left out of its means, shares and
 * violins: the genes and the fields that have any, in words, and the most
 * cells one of them lacks. Null where every cell has every value.
 *
 * @param {{blocks: ReadonlyArray<import('./dotplot-blocks.js').DotplotBlock>, genes: string[], fields: string[], sizes: number[], measured: Uint32Array}} summary
 * @returns {{of: string, cells: string}|null}
 */
function unmeasuredCells({ blocks, genes, fields, sizes, measured }) {
  const groupCount = sizes.length;
  const cells = sizes.reduce((total, size) => total + size, 0);
  let most = 0;
  const lacks = row => {
    const from = row * groupCount;
    const missing = cells - measured.subarray(from, from + groupCount).reduce((total, count) => total + count, 0);
    most = Math.max(most, missing);
    return missing > 0;
  };
  const of = plottedWords(blockCounts({ blocks }, lacks), fields.filter((_, at) => lacks(genes.length + at)).length, ' and ');
  return most === 0 ? null : { of, cells: formatCountOf(most, 'cell') };
}

/** What the result line says orders the groups when their field's dendrogram does not. */
const clusteredInstead = ({ blocks }) => `The groups are clustered by the plotted ${blocks.length > 0 ? nounOf(blocks[0].modality) : 'field'}s' means instead.`;

/** What a summary plots, in words: "8 genes", "8 genes · 2 proteins · 3 fields" (`apart` them). */
const plottedIn = (summary, apart) => plottedWords(blockCounts(summary), summary.fields.length, apart);

/** How many groups a plot has: "10", or, where no cell is read of some, "10 of 47". */
const groupsCounted = ({ groups, unreadGroups }) => (unreadGroups.length === 0 ? formatCount(groups.length) : `${formatCount(groups.length)} of ${formatCount(groups.length + unreadGroups.length)}`);

/** The same in words: "9 groups", "10 of 47 groups". */
const groupsDrawn = summary => `${groupsCounted(summary)} ${countNoun(summary.groups.length + summary.unreadGroups.length, 'group')}`;

/** The groups with what splits them: "9 groups × 2" by a field of two categories. */
const groupWords = summary => `${groupsDrawn(summary)}${summary.split === null ? '' : ` × ${formatCount(summary.split.categories.length)}`}`;

/**
 * What a plot is without because genes are read for none of its cells, each
 * a sentence: groups, and of a split plot the parts of a group.
 *
 * @param {Object} summary
 * @param {(names: string[]) => string} [listed] - How they are named: the first few, or every one
 * @returns {string[]}
 */
const unreadWords = ({ unreadGroups, split, geneSample }, listed) => [
  ...(unreadGroups.length === 0 ? [] : [describeGroupsUnread(unreadGroups, geneSample, { listed })]),
  ...((split?.unread ?? []).length === 0 ? [] : [describeGroupsUnread(split.unread.map(({ group, category }) => `${group} · ${category}`), geneSample, { listed, noun: 'part of a group', nouns: 'parts of groups' })]),
];

/** @typedef {Pick<ReturnType<typeof plottedRows>, 'sizes'|'groupCodes'|'splitCodes'|'rows'>} PlottedRows */

/**
 * What the cells genes are read for leave of the rows every open cell would
 * give: a group, or a part of one, with open cells and none read is told,
 * never left out unsaid.
 *
 * @param {PlottedRows} open - Of every open cell
 * @param {PlottedRows} read - Of those genes are read for
 * @returns {{groups: number[], parts: Array<[number, number]>, cells: Array<{code: number, used: number, of: number}>}} By their
 *   categories' codes: the groups with no cell read, the parts of the others with none, and each group's cells read, of its open ones
 */
function rowsUnread(open, read) {
  const cellsOf = ({ sizes, groupCodes, rows }) => {
    const cells = new Map(groupCodes.map(code => [code, 0]));
    rows.forEach(([group], row) => cells.set(groupCodes[group], cells.get(groupCodes[group]) + sizes[row]));
    return cells;
  };
  const partsOf = ({ groupCodes, splitCodes, rows }) => rows.filter(([, part]) => part >= 0).map(([group, part]) => [groupCodes[group], splitCodes[part]]);
  const [cells, used] = [cellsOf(open), cellsOf(read)];
  const drawn = new Set(partsOf(read).map(String));
  return {
    groups: open.groupCodes.filter(code => !used.has(code)),
    parts: partsOf(open).filter(part => used.has(part[0]) && !drawn.has(String(part))),
    cells: [...cells].map(([code, of]) => ({ code, used: used.get(code) ?? 0, of })),
  };
}

/** A summary's rows: its groups, or each group's cells of each category of the field they are split by. @returns {ReadonlyArray<readonly [group: number, category: number|null]>} */
const rowsOf = ({ groups, split }) => (split === null ? groups.map((_, group) => /** @type {const} */ ([group, null])) : split.rows);

/**
 * The sums of a summary's whole groups, whatever they are split by: what
 * orders them.
 *
 * @param {{groups: string[], split: Object|null, sizes: number[], sum: Float64Array, measured: Uint32Array}} summary
 * @returns {{sizes: number[], sum: Float64Array, measured: Uint32Array}}
 */
function wholeGroups(summary) {
  const { groups, split, sizes, sum, measured } = summary;
  if (split === null) return { sizes, sum, measured };
  const rows = split.rows.length;
  const count = groups.length;
  const whole = { sizes: new Array(count).fill(0), sum: new Float64Array(sum.length / rows * count), measured: new Uint32Array(sum.length / rows * count) };
  split.rows.forEach(([group], row) => {
    whole.sizes[group] += sizes[row];
    for (let gene = 0; gene * rows < sum.length; gene += 1) {
      whole.sum[gene * count + group] += sum[gene * rows + row];
      whole.measured[gene * count + group] += measured[gene * rows + row];
    }
  });
  return whole;
}

/**
 * The plot's rows: the groups in their order, and in each the categories it
 * is split by in theirs.
 *
 * @param {{groups: string[], split: Object|null}} summary
 * @param {ReadonlyArray<number>} groups - The summary's groups in plot order (`dotplotGroupOrder`)
 * @param {ReadonlyArray<number>} categories - The categories of `summary.split`, as their field's legend lists them
 * @returns {ReadonlyArray<number>} Each plotted row's index in the summary
 */
function dotplotRowOrder({ split }, groups, categories) {
  if (split === null) return groups;
  const placeOf = order => { const places = []; order.forEach((each, at) => { places[each] = at; }); return places; };
  const [groupPlace, categoryPlace] = [placeOf(groups), placeOf(categories)];
  const [groupOf, categoryOf] = [0, 1].map(of => row => split.rows[row][of]);
  return split.rows.map((_, row) => row).sort((a, b) => groupPlace[groupOf(a)] - groupPlace[groupOf(b)] || categoryPlace[categoryOf(a)] - categoryPlace[categoryOf(b)]);
}

/**
 * The fields' names on the plot: their keys, or, of the named columns of one
 * matrix, the columns (`collectri_ulm[Neurog3]` is Neurog3 under a bracket
 * that names the matrix). A numbered column keeps its key.
 */
function fieldNames({ fields, fieldMatrix }) {
  const inside = key => (fieldMatrix !== null && key.startsWith(`${fieldMatrix}[`) && key.endsWith(']') ? key.slice(fieldMatrix.length + 1, -1) : key);
  const columns = fields.map(inside);
  return columns.some(column => /^\d*$/.test(column)) ? [...fields] : columns;
}

/**
 * The matrix every one of `fields` is a column of (`obsm`), or null: none of
 * them, or columns of several.
 *
 * @param {ReadonlyArray<{obsm: {key: string}|null}>} fields
 * @returns {string|null}
 */
function matrixOfFields(fields) {
  const matrix = fields[0]?.obsm?.key ?? null;
  return matrix !== null && fields.every(field => field.obsm?.key === matrix) ? matrix : null;
}

/**
 * The order of a summary's groups for the plot: as their field's legend
 * lists them (`listed`), by their cells, or by the dendrogram, the order
 * its field's dendrogram gives them when it gives one (`dendrogram`,
 * `shared/dendrogram-order.js`), else a clustering of the plotted genes'
 * means (of the first block's alone, which are of one unit; of the fields', each z-scored over the groups, where no gene is
 * plotted: in their own units the largest numbers alone would order the
 * groups): correlation distance between the groups' mean profiles, average
 * linkage, on the analysis workers by the Genes panel's clustering
 * (`genes-panel/clustering-engine.js`, its heatmap's arithmetic), never on
 * this thread, which thousands of groups held for most of a second.
 *
 * Groups that are split are ordered as whole ones are (`wholeGroups`).
 *
 * @param {{groups: string[], split: Object|null, sizes: number[], blocks: ReadonlyArray<{end: number}>, genes: string[], fields: string[], sum: Float64Array, measured: Uint32Array}} summary
 * @param {{groupOrder: 'field'|'size'|'dendrogram'}} display
 * @param {import('../../shared/dendrogram-order.js').DendrogramOrder|null} dendrogram
 * @param {ReadonlyArray<number>} listed - The groups as their field's legend lists them (`DataLayer.placesOf`)
 * @param {AbortSignal|null} [signal] - Stops the clustering's worker tasks
 * @returns {Promise<ReadonlyArray<number>>} Each plotted group's index in the summary, in plot order
 */
export async function dotplotGroupOrder(summary, { groupOrder }, dendrogram, listed, signal = null) {
  const clustered = summary.blocks[0]?.end ?? 0;
  const groupCount = summary.groups.length;
  if (groupOrder === 'field' || groupCount < 2) return listed;
  const whole = wholeGroups(summary);
  const { sizes } = whole;
  if (groupOrder === 'size') return [...listed].sort((a, b) => sizes[b] - sizes[a]);
  if (groupOrder !== 'dendrogram') throw new RangeError(`Unknown group order "${groupOrder}"`);
  if (dendrogram !== null && dendrogram.problem === null) return Array.from(dendrogram.order);
  // The means of `groupSummaryValues`, gene-major (a row a gene, a column a group): the sums over the measured cells,
  // which the workers divide (a group none of whose cells has a value of a gene counts as 0 there) and read by
  // column, so the page's thread makes no pass over the groups × genes.
  const { colOrder } = await new ClusteringEngine().clusterMatrix({
    matrix: clustered > 0
      ? { values: whole.sum.subarray(0, clustered * groupCount), counts: whole.measured.subarray(0, clustered * groupCount), nRows: clustered, nCols: groupCount }
      : standardizedMatrix({ ...summary, ...whole }),
    clusterGenes: false,
    clusterGroups: true,
    distance: 'correlation',
    linkage: 'average',
    memoryBudgetBytes: Math.max(1, Math.floor(residencyBudgetBytes('analysis'))),
    signal
  });
  return colOrder;
}

/** The fields' standardized means as the clustering takes a matrix. */
function standardizedMatrix(summary) {
  const values = standardizedFields(summary, summary.groups.length);
  return {
    values: values.map(value => (Number.isNaN(value) ? 0 : value)),
    counts: Uint32Array.from(values, value => (Number.isNaN(value) ? 0 : 1)),
    nRows: summary.fields.length,
    nCols: summary.groups.length,
  };
}

/** The fields' means, each field z-scored over the `count` groups or rows of the sums (row-major, NaN where one has no value): numbers of one unit. */
function standardizedFields({ genes, fields, sum, measured }, count) {
  const from = genes.length * count;
  const means = Float64Array.from({ length: fields.length * count }, (_, at) => (measured[from + at] > 0 ? sum[from + at] / measured[from + at] : NaN));
  return scaleByGene(means, fields.length, count, 'z');
}

/**
 * The plot data from a summary and the display options: color values,
 * fractions and means in the plot's group order.
 *
 * @param {Object} summary - `result.summary`
 * @param {Object} display - The options record
 * @param {ReadonlyArray<number>} order - The summary's rows in plot order (`dotplotRowOrder`)
 */
export function dotplotPlotData(summary, display, order) {
  const { genes, fields, groups, split, sizes, sum, expressing, sumExpressing, measured } = summary;
  const rows = rowsOf(summary);
  // A field is a row as a gene is, after the genes.
  const geneCount = genes.length + fields.length;
  const groupCount = rows.length;
  const values = groupSummaryValues({ sum, expressing, sumExpressing, measured, geneCount, groupCount });
  const source = display.meanOnlyExpressing ? values.meanExpressing : values.mean;
  const drawn = blocksDrawn(summary, display, fieldNames(summary));
  // Each part's rows by the scale that colors it.
  const color = new Float64Array(source.length);
  for (const { start, end, scale } of drawn.parts) {
    color.set(scaleByGene(source.subarray(start * groupCount, end * groupCount), end - start, groupCount, scaleDrawnOf(summary, display, scale)), start * groupCount);
  }
  // Each gene's distribution per row, in plot order, as fractions of the
  // row's measured cells per bin.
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
    // What its colors are, with the units of the values the run read
    // ("Mean expression · log1p(norm.)"), and which cells its dots count.
    ...drawn,
    groups: order.map(row => groups[rows[row][0]]),
    splits: split === null ? null : order.map(row => split.categories[rows[row][1]]),
    cellCounts: order.map(index => sizes[index]),
    measured: reorder(measured),
    color: reorder(color),
    fraction: reorder(values.fraction),
    mean: reorder(source),
    maxDotSize: display.maxDotSize,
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
      description: 'Choose the groups, and the genes or numeric fields',
      geneExpression: true
    };
  }

  constructor(options) {
    super(options);
    this._plotContainerIdBase = this._instanceId ? `${this._instanceId}-dotplot` : 'dotplot';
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

  /** A changed option is the next try at groups that could not be read. @override */
  _handleOptionsChanged(key) {
    this._fieldGroups.askAgain();
    super._handleOptionsChanged(key);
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
    // Genes, or where the dataset has none, a numeric field to draw.
    const base = super.validateDataRequirements();
    if (!base.valid && (base.noDataset === true || base.pending === true || this._numericFields().length === 0)) return base;
    if (this.dataLayer.getAvailableVariables('categorical_obs').length === 0) {
      return { valid: false, error: 'Requires a categorical field to group the cells by.' };
    }
    return { valid: true };
  }

  /** The keys of the numeric columns of the cells, as the form offers them. */
  _numericFields() {
    return this.dataLayer.getAvailableVariables('continuous_obs').map(info => info.key);
  }

  _getOptionsContext() {
    const numericFields = this._numericFields();
    const numeric = new Set(numericFields);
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
      groupsFor: (_entry, record) => this._fieldGroups.groups(record.groupBy, this._cellsToCount(this._optionsTaken(record))),
      numericFields: () => numericFields,
      variableExists: (type, key) => type === 'continuous_obs' && numeric.has(key),
      expressionMatrices: this.dataLayer.getExpressionMatrices(),
      measuresProteins: this.dataLayer.state?.measuresAntibodies?.() === true,
    };
  }

  /** It draws the genes of every modality, each in a block of its own. @override */
  _takesFeatures() {
    return true;
  }

  // ------------------------------------------------- Genes of several modalities

  /**
   * The features of other modalities among the genes these options list: by
   * the name every action takes one by (`prot:CD3`), or by its own where no
   * gene of the matrix read has it, once the names are read
   * (`_readListedNames`). A published set names genes, so none of its names
   * is taken for a protein's.
   *
   * @param {{geneSets: ReadonlyArray<{genes: string[], library?: Object}>, matrix: string}} options
   * @returns {Array<import('../../../utils/other-modality.js').OtherFeature>}
   * @private
   */
  _featuresListed({ geneSets, matrix }) {
    const { state } = this.dataLayer;
    if ((state?.featureModalities?.() ?? []).length === 0) return [];
    const index = this.dataLayer.geneIndexRead(matrix);
    const listed = geneSets.flatMap(({ genes, library }) => (library === undefined && index !== null ? genes : genes.filter(name => state.featureNamed(name) !== null)));
    return listed.length === 0 ? [] : state.featuresAmong(index === null ? listed : resolveGenes(listed, index).unmatched);
  }

  /** The matrices a run of these options reads its genes from, as the data layer takes them: the "Expression matrix" where a gene of the mapped modality is listed, and that of each other modality listed. @private */
  _matricesRead(options) {
    const features = this._featuresListed(options);
    const elsewhere = new Set(features.map(({ asked }) => asked));
    const own = features.length === 0 || options.geneSets.some(({ genes }) => genes.some(name => !elsewhere.has(name)));
    return [...(own ? [options.matrix] : []), ...new Set(features.map(({ modality }) => matrixOfModality(modality)))];
  }

  /** The least of what genes are read for in several matrices, each null for every open cell. @private */
  _fewestCells(samples) {
    return samples.filter(sample => sample != null).reduce((least, sample) => (least === null || sample.cells < least.cells ? sample : least), null);
  }

  /** The names of the other modalities are read before a run says what it reads. @override */
  _whenMatricesKnown(options, signal = null) {
    const known = super._whenMatricesKnown(options, signal);
    const { state } = this.dataLayer;
    const names = this._genesValues(options) === null || (state?.featureModalities?.() ?? []).length === 0 ? null : this._readListedNames(options.matrix);
    return known === null && names === null ? null : Promise.all([known, names]).then(() => {});
  }

  /** @override */
  _geneCells(options) {
    if (this._genesValues(options) === null) return null;
    const onKnown = () => { if (!this._isDestroyed) this._refreshOptionsContext(); };
    return this._fewestCells(this._matricesRead(options).map(matrix => this.dataLayer.geneCellsNow(matrix, onKnown)));
  }

  /** @override */
  _geneSampleNow(options) {
    if (options === null) return super._geneSampleNow(options);
    return this._fewestCells(this._matricesRead(options).map(matrix => (modalityOfMatrix(matrix) === null ? super._geneSampleNow(options) : this.dataLayer.geneCellsNow(matrix, () => { void this._updateStale(); }))));
  }

  /** As the run recorded it: null where it read every cell. @override */
  _resultGeneSample(result) {
    return result?.summary?.geneSample ?? null;
  }

  /** None of the mapped modality's where every gene is of another: theirs are said with them (`_arraysRead`). @override */
  _valuesRead(options) {
    return modalityOfMatrix(this._matricesRead(options)[0]) === null ? super._valuesRead(options) : null;
  }

  /** @override */
  _codeOfMatrix(options) {
    return modalityOfMatrix(this._matricesRead(options)[0]) === null ? super._codeOfMatrix(options) : '';
  }

  /**
   * With the matrix of each other modality it reads, of which the data
   * mapping's roles say nothing: which it is, the values it is read in and
   * the cells it is read for.
   * @override
   */
  _arraysRead(options) {
    const { state } = this.dataLayer;
    const others = this._matricesRead(options).filter(matrix => modalityOfMatrix(matrix) !== null).map(matrix => {
      const modality = modalityOfMatrix(matrix);
      const { expression, log1p } = state.featureMapping(modality);
      const read = [expression, JSON.stringify(log1p), transformKey(this.dataLayer.testTransformOf(matrix))];
      return { key: modality, name: modality, result: null, made: true, digest: read.join(' '), own: null, among: null, code: '' };
    });
    return [...super._arraysRead(options), ...others];
  }

  /** Each modality in its own values. @override */
  _valuesNote(options) {
    const matrices = this._matricesRead(options);
    if (this._genesValues(options) === null || matrices.every(matrix => modalityOfMatrix(matrix) === null)) return super._valuesNote(options);
    return valuesNoteOfGenes(matrices.map(matrix => ({
      gene: modalityOfMatrix(matrix) ?? this.dataLayer.state.getDataMapping()?.modality ?? 'the mapped matrix',
      transform: this.dataLayer.testTransformOf(matrix), counts: this.dataLayer.matrixHoldsCounts(matrix), mixed: this.dataLayer.matrixMixes(matrix),
    })), placePath(PLACES.dataMapping, PLACES.expressionValues));
  }

  /**
   * A published set's names that a protein has and no gene, left out as every
   * gene the data lack is, with how each is drawn.
   * @override
   */
  _notFoundFacts(names, left) {
    const features = this.dataLayer.state?.featuresAmong?.(names) ?? [];
    const elsewhere = new Set(features.map(({ asked }) => asked));
    return [
      ...super._notFoundFacts(names.filter(name => !elsewhere.has(name)), left),
      ...(features.length === 0 ? [] : [{
        label: `${formatCountOf(features.length, 'name')} of another modality`,
        value: plainSentence(`No gene of the mapped matrix is called ${formatNames(features.map(({ asked }) => quoteName(asked)))}: add ${formatNames(features.map(({ name }) => quoteName(name)))} to draw what another modality measured.`),
        tone: /** @type {'warning'} */ ('warning'),
      }]),
    ];
  }

  /**
   * How many of the groups chosen a plot would have, where some have open
   * cells and genes are read for none of them: it warns, and names them.
   * Counted once for the cells and the groups asked; nothing while the field
   * is being read. @override
   */
  _getRunNotice(options) {
    const sample = this._geneCells(options);
    const field = sample === null || options.groupBy === '' ? null : this.dataLayer.obsFieldOf(options.groupBy);
    if (field?.codes == null || !Array.isArray(field.categories)) return null;
    const key = JSON.stringify([options.groupBy, options.groups, options.cells, cellScopeParts(options.cells).named === null ? null : this._highlightRevision, cellScopeParts(options.cells).among === 'visible' ? this._visibleCellsRevision() : null, sample.cells]);
    if (this._groupsRead?.key !== key || this._groupsRead.codes !== field.codes) {
      const cells = this._cellsNow(options);
      const kept = codesChosen(field.categories, options.groups.mode === 'subset' ? new Set(options.groups.ids) : null);
      const [open, read] = [null, sample].map(of => countCategories(field.codes, field.categories.length, cellScope(options.cells, cells, cells.pointCount, of)).map((count, code) => count * kept[code]));
      this._groupsRead = { key, codes: field.codes, open, unread: categoriesUnread(open, read).map(code => categoryDisplayName(field.categories[code])) };
    }
    const { open, unread } = this._groupsRead;
    if (unread.length === 0) return null;
    const present = open.filter(count => count > 0).length;
    return {
      text: `${formatCount(present - unread.length)} of ${formatCountOf(present, 'group')} can be drawn`,
      warning: `${describeGroupsUnread(unread, sample)} The plot would be without them. ${READ_MORE} first.`,
    };
  }

  _getRunBlocker(options) {
    if (options.groupBy === '') return 'Choose the field to group the cells by';
    const requested = options.geneSets.flatMap(set => set.genes);
    if (options.fields.length === 0 && requested.length === 0) {
      if (this._numericFields().length === 0) return 'Add the genes to plot';
      return this._geneNames().length === 0 ? 'Choose the numeric fields to plot' : 'Add genes or numeric fields to plot';
    }
    // Another matrix's genes are read when it runs: its result line's (i)
    // names those it lacks.
    if (options.fields.length === 0 && options.matrix === 'mapped' && resolveGenes(requested, this.dataLayer.mappedGeneIndex()).resolved.length === 0) {
      this._readFeatureNames();
      if (this._featuresListed(options).length === 0) return refusedAsSet('None of the genes is in this dataset');
    }
    if (options.groups.mode === 'subset' && options.groups.ids.length === 0) {
      return 'Choose at least one group';
    }
    return null;
  }

  _isDisplayOption(key) {
    return DOTPLOT_DISPLAY_OPTIONS.includes(key);
  }

  async _rebuildForDisplay(options) {
    const summary = this._lastResult?.summary;
    return summary ? this._buildResult(summary, options) : null;
  }

  /** The result as shown: the run's sums, drawn by the display options, its rows in the order the legends of its fields list their categories now, or its groups in that of their dendrogram. */
  async _buildResult(summary, options, signal = null) {
    const dendrogram = await this._dendrogramOrder(summary, options, signal);
    const order = this._rowOrder(summary, await dotplotGroupOrder(summary, options, dendrogram, this._listed(summary), signal));
    return {
      type: 'dotplot',
      plotType: 'dotplot',
      title: 'Dot plot',
      subtitle: this._subtitleOf(summary),
      options: {},
      data: dotplotPlotData(summary, options, order),
      summary,
      dendrogram
    };
  }

  /** @private */
  _subtitleOf(summary) {
    return `${plottedIn(summary, ' and ')} by ${summary.groupBy}${summary.split === null ? '' : ` and ${summary.split.field}`}`;
  }

  /** The places of a summary's groups as the legend of their field lists them now. */
  _listed(summary) {
    return this.dataLayer.placesOf(summary.groupBy, summary.groups);
  }

  /** A summary's rows with its groups in this order, the categories they are split by as their field's legend lists them now. */
  _rowOrder(summary, groups) {
    const { split } = summary;
    return dotplotRowOrder(summary, groups, split === null ? [] : this.dataLayer.placesOf(split.field, split.categories));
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
    return dendrogramOrderOf(summary.grouping, summary.groupCategories, { readUns: link.readUns, computed: link.value(), ownGroups: link.ownGroups, signal });
  }

  /** @override */
  _takesCellSample() {
    return true;
  }

  /** Its genes and numeric fields, each read once. @override */
  _getRunUnits(options) {
    return Math.max(1, new Set(options.geneSets.flatMap(set => set.genes)).size + options.fields.length);
  }

  /** Violins shape each cell's values where dots and the matrix sum them. @override */
  _runComputes(options) {
    return options.plot === 'violin' ? 'violins' : 'sums';
  }

  /**
   * Each gene's sums over the groups the workers hold for the run
   * (`contextId`): read from its matrix in the run's values and sent to them,
   * over a gene route when they are workers.
   *
   * @param {string[]} genes - Each once, as the matrix names them
   * @param {{matrix: string, modality: string|null, values: import('../../data/data-layer.js').RunValues, cutoff: number}} read
   * @param {{contextId: string, job: Object, isCurrent: () => boolean}} run
   * @returns {Promise<Map<string, ReturnType<typeof geneSummaryOf>>>}
   * @private
   */
  async _sumGenes(genes, { matrix, modality, values, cutoff }, { contextId, job, isCurrent }) {
    const noun = `${nounOf(modality)}s`;
    job.step(`Reading ${noun}`).items(0, genes.length, noun);
    const { signal } = job;
    const computeManager = getComputeManager();
    const backend = computeManager.selectBackend(OperationType.GROUP_SUMMARY_COMPUTE_GENES);
    const poolSize = backend === 'worker' ? computeManager.getStatus().worker.stats.poolSize : 1;
    const tuner = createRunTunerFor(this.dataLayer, poolSize, genes.length);
    const route = backend === 'worker'
      ? await GeneRoute.open({ dataLayer: this.dataLayer, pool: computeManager.workerPool(), signal })
      : null;
    const sums = new Map();
    try {
      await withCellScale(computeManager, { scale: runScale(values), backend, signal }, scaleId => runGeneStream({
        dataLayer: this.dataLayer,
        genes,
        tuner,
        route,
        matrix,
        values,
        job,
        // A few genes the user is waiting to see, not one of a long run's.
        priority: 'normal',
        signal,
        isCurrent,
        dispatch: (task, onTiming) => computeManager.execute(
          OperationType.GROUP_SUMMARY_COMPUTE_GENES,
          { contextId, ...taskGenes(task, taskTransform(values, scaleId)), cutoff, bins: VIOLIN_BINS },
          { ...(task.worker === null ? { backend } : { backend, worker: task.worker }), transfer: true, signal, onTiming }
        ),
        onResult: (task, summary) => {
          task.genes.forEach((gene, k) => sums.set(gene, geneSummaryOf(summary, k)));
          job.items(sums.size, genes.length, noun);
        }
      }));
    } finally {
      if (route !== null) {
        void route.close().catch(error => console.warn('[DotPlot] Closing the gene route failed:', error));
      }
    }
    return sums;
  }

  /**
   * Each field's sums over the groups the workers hold for the run, from its
   * values as they are: the page's own, which the worker pool copies as it
   * sends them.
   *
   * @param {string[]} fields
   * @param {{contextId: string, options: Object, job: Object, inputs: import('../../shared/held-cells.js').Inputs}} run
   * @returns {Promise<Array<ReturnType<typeof geneSummaryOf>>>}
   * @private
   */
  _sumFields(fields, { contextId, options, job, inputs }) {
    job.step('Reading fields');
    const { signal } = job;
    let done = 0;
    return Promise.all(fields.map(async key => {
      const { values } = await inputs.field(key, { signal });
      const summary = await getComputeManager().execute(
        OperationType.GROUP_SUMMARY_COMPUTE_GENES,
        { contextId, columns: [values], cutoff: options.cutoff, bins: VIOLIN_BINS },
        { transfer: false, signal }
      );
      done += 1;
      job.items(done, fields.length, 'fields');
      return geneSummaryOf(summary, 0);
    }));
  }

  /**
   * The genes a run draws, as the dataset names them, each set's in its
   * order; a gene in two sets is a column in each, as in scanpy. By modality:
   * genes, the mapped ones first, then proteins and hashtags.
   *
   * @param {Object} options
   * @returns {Promise<{blocks: Array<{modality: string|null, matrix: string, sets: Array<{name: string, genes: string[]}>}>, unmatched: string[], shared: import('../../../../data/gene-names.js').SharedName[]}>}
   *   A block's `genes` by the names its matrix lists them under
   * @private
   */
  async _genesAsked(options) {
    const { state } = this.dataLayer;
    // Another matrix's genes, named on its own axis (raw has its own).
    const geneIndex = await this.dataLayer.geneIndexOf(options.matrix);
    const mapped = state?.getDataMapping?.()?.modality ?? null;
    const unmatched = [];
    /** Names that several genes have, each once. @type {Map<string, import('../../../../data/gene-names.js').SharedName>} */
    const shared = new Map();
    /** @type {Map<string|null, {modality: string|null, matrix: string, sets: Array<{name: string, genes: string[]}>}>} */
    const blocks = new Map([[mapped, { modality: mapped, matrix: options.matrix, sets: [] }]]);
    for (const set of options.geneSets) {
      const resolution = resolveGenes(set.genes, geneIndex);
      if (resolution.unmatched.length > 0) await this._readFeatureNames();
      // Those of another modality, by their names there; a published set's are genes.
      const features = new Map(this._featuresListed({ geneSets: [{ ...set, genes: resolution.unmatched }], matrix: options.matrix }).map(feature => [feature.asked, feature]));
      /** @type {Map<string, string[]>} */
      const elsewhere = new Map();
      // Appended one at a time: a pasted gene set as long as a genome's
      // gene list, spread as arguments, would exceed the call stack.
      for (const gene of resolution.unmatched) {
        const feature = features.get(gene);
        if (feature === undefined) {
          unmatched.push(gene);
          continue;
        }
        const listed = elsewhere.get(feature.modality);
        const own = columnNameWithin(feature.name, feature.modality) ?? feature.name;
        if (listed === undefined) elsewhere.set(feature.modality, [own]);
        else if (!listed.includes(own)) listed.push(own);
      }
      for (const entry of resolution.ambiguous) unmatched.push(entry.requested);
      for (const name of resolution.shared) shared.set(name.genes[0], name);
      for (const [modality, genes] of [[mapped, resolution.resolved], ...elsewhere]) {
        if (genes.length === 0) continue;
        if (!blocks.has(modality)) blocks.set(modality, { modality, matrix: matrixOfModality(modality), sets: [] });
        blocks.get(modality).sets.push({ name: set.name, genes });
      }
    }
    const drawn = [...blocks.values()].filter(({ sets }) => sets.length > 0);
    return { blocks: [...drawn.filter(({ modality }) => !countsAntibodies(modality)), ...drawn.filter(({ modality }) => countsAntibodies(modality))], unmatched, shared: [...shared.values()] };
  }

  async _runAnalysisImpl(options, requestId, job, cells) {
    const signal = job.signal;
    const { sample, inputs } = cells;
    const asked = await this._genesAsked(options);
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const { fields } = options;
    /** Each modality's genes, once each. */
    const read = asked.blocks.map(block => ({ ...block, genes: [...new Set(block.sets.flatMap(set => set.genes))] }));
    if (read.length === 0 && fields.length === 0) {
      throw runRefusal('analysis-genes-not-in-matrix', { matrix: this.dataLayer.resolveExpressionMatrix(options.matrix).label });
    }
    job.setPlan(`Reads ${plottedWords(read.map(({ modality, genes }) => ({ modality, count: genes.length })), fields.length, ' and ')}`);

    job.step('Grouping cells');
    const field = await inputs.field(options.groupBy, { signal });
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const splitField = options.splitBy === '' ? null : await inputs.field(options.splitBy, { signal });
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const cellCount = field.codes.length;
    // Genes are read for a sample of the open cells (`genes`): the scope is
    // its cells among them (`shared/gene-sample-cells.js`), and every row's,
    // so a field beside genes is of the cells they are, and of two modalities
    // the fewer; fields alone are of every open cell. A first pass
    // (`shared/progressive-cells.js`): the scope's cells in its sample.
    const geneSample = this._fewestCells(await Promise.all(read.map(({ matrix }) => this.dataLayer.geneCellsOf(matrix))));
    if (!this._isCurrentAnalysisRequest(requestId)) return null;
    const grouped = { codes: field.codes, kept: codesChosen(field.categories, options.groups.mode === 'subset' ? new Set(options.groups.ids) : null) };
    const splitBy = splitField === null ? null : { codes: splitField.codes, categoryCount: splitField.categories.length };
    const rowsAmong = of => {
      const chosen = cellScope(options.cells, cells, cellCount, of);
      return plottedRows(grouped, splitBy, sample === null ? chosen : sample.mask(chosen));
    };
    const { cellRow, sizes, groupCodes, splitCodes, rows } = rowsAmong(geneSample);
    const unread = geneSample === null ? null : rowsUnread(rowsAmong(null), { sizes, groupCodes, splitCodes, rows });
    const groupName = code => categoryDisplayName(field.categories[code]);
    const unreadGroups = unread === null ? [] : unread.groups.map(groupName);
    if (rows.length === 0) throw runRefusal('analysis-groups-empty', { field: options.groupBy, unread: unreadGroups, sample: geneSample });

    // The run's values (Data mapping › Expression values), of each modality
    // its own: each cell's library size before the genes are read when they
    // are normalized. A field is read as it is.
    const reads = [];
    for (const { modality, matrix, genes } of read) {
      const values = await this.dataLayer.runValues(matrix, { readTo: geneSample?.cells ?? null, signal, job, test: true, held: inputs.transform });
      if (!this._isCurrentAnalysisRequest(requestId)) return null;
      reads.push({ modality, matrix, genes, values, cutoff: cutoffOf(modality, values.transform, options) });
    }

    const computeManager = getComputeManager();
    const contextId = `group-summary-${++groupSummaryRun}`;
    /** Each block's genes' sums over the groups, by name, and each field's, in the fields' order. */
    const geneSums = [];
    let fieldSums = [];
    // Set inside the try: a cancel during the broadcast leaves the context in
    // the workers that already took it, so the clear is owed once it is sent.
    try {
      await computeManager.broadcast(
        OperationType.GROUP_SUMMARY_SET_CONTEXT,
        () => ({ contextId, cellGroup: cellRow.slice(), groupCount: rows.length }),
        { signal, retainAs: contextId }
      );
      const run = { contextId, options, job, inputs, isCurrent: () => this._isCurrentAnalysisRequest(requestId) };
      for (const block of reads) {
        if (run.isCurrent()) geneSums.push(await this._sumGenes(block.genes, block, run));
      }
      if (run.isCurrent() && fields.length > 0) fieldSums = await this._sumFields(fields, run);
    } finally {
      await computeManager.broadcast(
        OperationType.GROUP_SUMMARY_CLEAR_CONTEXT,
        () => ({ contextId }),
        { releases: contextId }
      );
    }
    if (!this._isCurrentAnalysisRequest(requestId)) return null;

    /** Every gene by the name an action takes it by, block by block, and the sets and blocks they stand in. */
    const genes = [];
    const geneSets = [];
    const parts = [];
    const blocks = asked.blocks.map(({ modality, matrix, sets }, block) => {
      const start = genes.length;
      for (const set of sets) {
        geneSets.push({ name: set.name, start: genes.length, end: genes.length + set.genes.length });
        for (const gene of set.genes) {
          genes.push(modalityOfMatrix(matrix) === null ? gene : modalityKey(modality, gene));
          parts.push(geneSums[block].get(gene));
        }
      }
      const { label, corrected } = this.dataLayer.resolveExpressionMatrix(matrix);
      const { values, cutoff } = reads[block];
      return { modality, matrix, matrixLabel: label, corrected: corrected === true, counts: this.dataLayer.matrixHoldsCounts(matrix), values: values.record ?? null, cutoff, start, end: genes.length };
    });
    const { range, histogram, sum, expressing, sumExpressing, measured } = summaryOfRows([...parts, ...fieldSums], rows.length, VIOLIN_BINS);
    if (measured.every(cells => cells === 0)) throw runRefusal('analysis-no-values', { field: options.groupBy, genes: genes.length > 0, fields: fields.length > 0 });
    const summary = {
      groupBy: options.groupBy,
      blocks,
      geneSample: geneSampleUse(geneSample, unread === null ? [] : unread.cells.map(({ code, ...held }) => ({ name: groupName(code), ...held }))),
      unreadGroups,
      bins: VIOLIN_BINS,
      range,
      histogram,
      cells: options.cells,
      cutoff: options.cutoff,
      genes,
      geneSets,
      fields: [...fields],
      fieldMatrix: matrixOfFields(fields.map(key => inputs.available('continuous_obs').find(info => info.key === key))),
      // Named as shown (`(empty)`, `(blank)` for a category with no name).
      groups: groupCodes.map(groupName),
      // The rows of a split plot: each a group's (by its place in `groups`) cells of one category (its place in `categories`).
      split: splitField === null ? null : {
        field: options.splitBy,
        categories: splitCodes.map(code => categoryDisplayName(splitField.categories[code])),
        rows,
        unread: unread === null ? [] : unread.parts.map(([group, category]) => ({ group: groupName(group), category: categoryDisplayName(splitField.categories[category]) })),
      },
      sizes,
      // What a dendrogram of the field is matched to: the field's columns and categories, each group's category (`shared/dendrogram-order.js`).
      grouping: groupingOfField(this.dataLayer.state, field.field),
      groupCategories: groupCodes,
      sum,
      expressing,
      sumExpressing,
      measured,
      unmatched: [...new Set(asked.unmatched)],
      shared: await this.dataLayer.countedSharedNames(asked.shared, options.matrix)
    };
    const result = await this._buildResult(summary, options, signal);
    return this._isCurrentAnalysisRequest(requestId) ? result : null;
  }

  _getOutcome(result = this._lastResult) {
    const summary = result?.summary;
    return summary ? { line: `${plottedIn(summary, ' and ')} in ${groupWords(summary)}` } : null;
  }

  async _showResult(result, requestId) {
    const rendered = await this._renderPreviewPlot({ result, requestId, containerId: this._plotContainerIdBase, expandable: true });
    if (rendered === null || !this._isCurrentAnalysisRequest(requestId)) return rendered;
    this._showResultSummary(this._resultSay(result));
    return rendered;
  }

  /**
   * What the result line says of a dot plot: what was drawn, in words of a
   * known length that fit the narrowest panel; behind its (i), the groups
   * with open cells genes are read for none of, the genes asked for that are
   * not in the dataset, the cells without a value left out, and the order the
   * groups took from their field's dendrogram, or why they took none. The field grouped by
   * and the cells are the Expand view's table (`_renderModalStats`).
   * @param {Object} result
   * @returns {import('../components/result-line.js').ResultSay}
   */
  _resultSay(result) {
    const summary = result.summary;
    const facts = [];
    const unread = unreadWords(summary);
    if (unread.length > 0) facts.push({ label: 'Not read', value: `${unread.join(' ')} They are not in the plot.`, tone: 'warning' });
    facts.push(...this._notFoundFacts(summary.unmatched, 'left out'));
    if (summary.shared.length > 0) facts.push(sharedNamesFact(summary.shared));
    const unmeasured = unmeasuredCells(summary);
    if (unmeasured !== null) {
      facts.push({
        label: 'Cells without a value',
        value: `Cells without a value (not measured) of ${unmeasured.of}, up to ${unmeasured.cells} each: they are left out of the means, the shares and the violins, as differential expression leaves them out. Hover a dot for its group's cells with a value.`,
        tone: 'info',
      });
    }
    facts.push(...cutoffFacts(summary));
    if (summary.blocks.some(({ corrected, cutoff }) => corrected && cutoff === 0)) {
      facts.push({ label: 'Corrected counts', value: 'A corrected count is never 0, so a dot is as large as with the counts: compare the colors, or raise Expressed above under More options.', tone: 'info' });
    }
    const ordered = dendrogramOrderFact(result.dendrogram ?? null, clusteredInstead(summary));
    if (ordered !== null) facts.push(ordered);
    return {
      text: `${plottedIn(summary)} · ${groupWords(summary)}`,
      facts,
    };
  }

  /** @override */
  _renderModalStats(container) {
    const summary = this._lastResult?.summary;
    if (!summary) return;
    const rows = [
      ['Group by', summary.groupBy],
      ['Groups', groupsCounted(summary)],
      ...(summary.split === null ? [] : [['Split by', `${summary.split.field}: ${summary.split.categories.join(', ')}`]]),
      ...unreadWords(summary, names => names.join(', ')).map(words => ['Not read', words]),
      ...summary.blocks.flatMap(block => {
        const { modality, matrixLabel, values, counts, start, end } = block;
        const of = summary.blocks.length > 1 ? `, ${modality}` : '';
        return [
          [`${blockNoun(block)}${of}`, formatCount(end - start)],
          [`Expression matrix${of}`, matrixLabel],
          [`Values${of}`, describeValues(values, { counts })],
          ...(saysModalities(summary) ? [[`Cells counted${of}`, cutoffWords(block)]] : []),
        ];
      }),
      ...(summary.fields.length === 0 ? [] : [['Fields', summary.fields.join(', ')]]),
      ['Cells', formatCount(summary.sizes.reduce((total, size) => total + size, 0))],
      ...(summary.fields.length > 0 ? [[saysModalities(summary) ? 'Fields counted above' : 'Counted above', String(summary.cutoff)]] : saysModalities(summary) ? [] : [['Expressed above', String(summary.blocks[0].cutoff)]])
    ];
    const unmeasured = unmeasuredCells(summary);
    if (unmeasured !== null) rows.push(['Cells without a value (left out)', `${unmeasured.of}, up to ${unmeasured.cells} each`]);
    if (summary.unmatched.length > 0) rows.push(['Not found', summary.unmatched.join(', ')]);
    if (summary.shared.length > 0) rows.push(Object.values(sharedNamesFact(summary.shared)));
    // What a dot says is read with the numbers; nothing here is tested, so the view offers no statistical analysis.
    container.replaceChildren(createFactList(rows.map(([label, value]) => ({ label, value }))), createTableNote(summary.blocks.length > 1
      ? "Dot color: mean in the group, each modality on a scale of its own. Dot size: share of the group's cells above the modality's cutoff."
      : summary.fields.length > 0 || saysModalities(summary)
      ? "Dot color: mean in the group. Dot size: share of the group's cells above the cutoff."
      : "Dot color: mean expression in the group. Dot size: share of the group's cells expressing the gene."));
  }

  /** The long table, unscaled: one row per group and gene or field (the CSV, the agent's read). */
  _longTable(result) {
    const data = dotplotPlotData(result.summary, { ...this._requireOptions(), scale: 'none', meanOnlyExpressing: false }, this._rowOrder(result.summary, this._listed(result.summary)));
    return PlotRegistry.get('dotplot').exportCSV(data);
  }

  /** @override */
  _runWords({ summary }) {
    const said = saysModalities(summary);
    const read = summary.blocks.map(block => `; ${block.matrixLabel}: ${describeValues(block.values, { counts: block.counts, withheld: true })}${said ? `, shares of cells ${cutoffWords(block)}` : ''}`).join('');
    return `${plottedIn(summary, ' and ')} over ${groupsDrawn(summary)} of ${PLAIN_QUOTE(summary.groupBy)}${summary.split === null ? '' : `, split by ${PLAIN_QUOTE(summary.split.field)}`}${read}`;
  }

  /** The paper of a cutoff that is one's threshold. @override */
  resultCitation() {
    return papersOfCutoff({ dsb: this._lastResult?.summary?.blocks.some(aboveDsbThreshold) === true });
  }

  /**
   * Each row's (a group's, or its part's) top `top` genes of each modality by mean, and its top `top` fields
   * by how far their mean stands above the other rows' (each in its own
   * unit: the largest mean says nothing), from the long table, as an agent
   * reads the result (`describeResult`).
   * @override
   */
  _resultTable(result, top, { withheld }) {
    const summary = result.summary;
    const { genes, fields } = summary;
    const { columns, rows } = this._longTable(result);
    const order = this._rowOrder(summary, this._listed(summary));
    const standing = standardizedFields(summary, order.length);
    const highest = value => (Number.isFinite(value) ? value : -Infinity);
    const width = genes.length + fields.length;
    const unread = unreadWords(summary, names => names.join(', '));
    // The table has the rows in the legends' order, the sums in the fields'.
    const chosen = order.flatMap((row, place) => {
      const own = rows.slice(place * width, (place + 1) * width);
      const above = at => highest(standing[at * order.length + row]);
      return [
        ...summary.blocks.flatMap(({ start, end }) => own.slice(start, end).sort((a, b) => highest(b.mean) - highest(a.mean)).slice(0, top)),
        ...fields.map((_field, at) => at).sort((a, b) => above(b) - above(a)).slice(0, top).map(at => own[genes.length + at]),
      ];
    });
    const orders = [
      ...summary.blocks.map(({ modality }) => `${summary.blocks.length > 1 ? `${modality} ` : ''}${nounOf(modality)}s by mean, highest first`),
      ...(fields.length > 0 ? ['fields by how far their mean stands above the other groups\', furthest first'] : []),
    ];
    return {
      columns,
      rows: chosen.map(row => columns.map(column => (typeof row[column] === 'number' && !Number.isFinite(row[column]) ? null : row[column]))),
      total: rows.length,
      // What a mean is of: a mean of raw counts is not an expression level.
      about: {
        group_by: summary.groupBy,
        ...(summary.split === null ? {} : { split_by: summary.split.field }),
        ...(unread.length === 0 ? {} : { groups_drawn: groupsDrawn(summary), groups_not_read: `${unread.join(' ')} ${READ_MORE}, then run again.` }),
        ...(genes.length === 0 ? {} : summary.blocks.length === 1
          ? { expression_matrix: summary.blocks[0].matrixLabel, values: describeValues(summary.blocks[0].values, { counts: summary.blocks[0].counts, withheld }) }
          : {
            expression_matrix: summary.blocks.map(({ modality, matrixLabel }) => `${modality}: ${matrixLabel}`).join('; '),
            values: `${summary.blocks.map(({ modality, values, counts }) => `${modality}: ${describeValues(values, { counts, withheld })}`).join('; ')}; the means of one modality say nothing against another's`,
          }),
        ...(saysModalities(summary) ? { cells_counted: summary.blocks.map(block => `${block.modality}: ${cutoffWords(block)}`).join('; ') } : {}),
        ...(fields.length === 0 ? {} : { field_values: 'as stored' }),
        rows: `each group's${summary.split === null ? '' : ' and split category\'s'} ${orders.join(', then its ')}`
      }
    };
  }

  tableFile() {
    const result = this._lastResult;
    if (!result) return null;
    const csv = this._longTable(result);
    // One CSV cell rule (`toCSVCell`): a missing value is an empty cell, as in every CSV the app writes.
    const cell = toCSVCell;
    // The means' column names the values the run read ("mean · log1p(norm.)"), where every row has them.
    const { blocks, fields } = result.summary;
    const units = fields.length === 0 && blocks.length === 1 ? blocks[0].values : null;
    const header = csv.columns.map(column => cell(column === 'mean' ? geneValueLabel(column, units) : column));
    // A group none of whose cells genes were read for has no row: every row says of how many groups it is one.
    const drawn = result.summary.unreadGroups.length === 0 ? [] : [cell(groupsDrawn(result.summary))];
    if (drawn.length > 0) header.push('groups_drawn');
    const lines = [header.join(','), ...csv.rows.map(row => [...csv.columns.map(column => cell(row[column])), ...drawn].join(','))];
    return { name: this._fileNameOf(this._lastResult), csv: lines.join('\n') };
  }

  /** The plotted genes a signature can score, those of the mapped modality: a signature reads one. @private */
  _setsToScore({ blocks, geneSets, genes }) {
    const mapped = blocks.find(({ matrix }) => modalityOfMatrix(matrix) === null);
    return mapped === undefined ? [] : geneSets.filter(({ start }) => start >= mapped.start && start < mapped.end).map(({ name, start, end }) => ({ name, genes: genes.slice(start, end) }));
  }

  /** "Score as signature": the plotted genes, one signature per gene set, by the plot's field on its cells. */
  async scoreAsSignature() {
    const summary = this._lastResult?.summary;
    if (!summary) return;
    await this._goOnIn('signature', { groupBy: summary.groupBy, geneSets: this._setsToScore(summary) });
  }

  _renderPreviewExpandAction(result) {
    const expand = super._renderPreviewExpandAction(result);
    // Beside Expand once: a result landing keeps the row's buttons. Fields alone are no signature.
    const kept = expand.parentElement.querySelector('.dotplot-score-signature');
    const none = this._setsToScore(result.summary).length === 0;
    if (none) kept?.remove();
    if (kept !== null || none) return expand;
    const score = document.createElement('button');
    score.type = 'button';
    score.className = `${buttonClassName('quiet')} dotplot-score-signature`;
    score.textContent = 'Score as signature';
    score.addEventListener('click', () => this._trackInteractiveTask(this.scoreAsSignature(), 'Score as signature'));
    expand.parentElement.appendChild(score);
    return expand;
  }

  // ---------------------------------------------------------------- Sessions

  /** @override */
  _keptParts() {
    return ['summary'];
  }

  _exportResult() {
    const { summary, options } = this._lastResult;
    return createResultEnvelope('dotplot', { summary, options });
  }

  async importResult(envelope) {
    if (envelope === null) {
      await this._discardFormResult();
      return;
    }
    // Checked as the data it is (`shared/analysis-result-checks.js`). Its groups are the ones it ran on
    // (`summary.groups`): the field it grouped by is not asked for.
    const { summary, options } = restoredResultPayload(envelope, 'dotplot');
    const { blocks, genes } = summary;
    for (const { modality, matrix, start, end } of blocks) {
      const own = modalityOfMatrix(matrix) === null ? genes.slice(start, end) : genes.slice(start, end).map(gene => columnNameWithin(gene, modality) ?? gene);
      await requireDatasetGenes(this.dataLayer, own, 'The dot plot result', matrix);
    }
    await this._restoreAnalysisResult({ ...await this._buildResult(summary, this._requireOptions()), options }, envelope.provenance);
  }
}

export function createDotplotUI(options) {
  const ui = new DotplotUI(options);
  ui.init(options.container);
  return ui;
}
