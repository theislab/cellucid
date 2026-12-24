/**
 * Genes Panel Controller
 *
 * Turns the marker options (`options/marker-options.js`) into a run: the
 * groups of the field in the cell scope, which are tested and against what
 * (the small-group policy decides, never an error), the genes tested, the
 * fold-change mode; then runs marker discovery, or answers from the cache.
 * Filters, ranking and the number shown are the UI's, applied to the full
 * statistics a run returns (`marker-selection.js`). The heatmap's groups,
 * clustered, take the order and tree of their field's dendrogram when it
 * has one whose leaves are its categories (`shared/dendrogram-order.js`),
 * and are clustered by the genes shown otherwise.
 *
 * @module genes-panel/genes-panel-controller
 */

import { MarkerDiscoveryEngine, describeMarkerRun } from './marker-discovery-engine.js';
import { ClusteringEngine } from './clustering-engine.js';
import { markerGroupName } from './expression-matrix-builder.js';
import { MarkerCache } from './marker-cache.js';
import { computeCategoryGroupingDigest } from '../data/data-layer.js';
import { isCategoricalCodes } from '../../../data/categorical-storage-contract.js';
import { ANALYSIS_PHASES } from './constants.js';
import { getDataSourceManager } from '../../../data/data-source-manager.js';
import { residencyBudgetBytes } from '../../../data/memory-budget.js';
import { createGeneIndex, filterGenes, resolveGenes } from '../shared/gene-sets.js';
import { ONLY_HIGHLY_VARIABLE } from '../options/marker-options.js';
import { DEFAULT_P_CONVENTION } from '../shared/scanpy-names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { READ_MORE, categoriesUnread, describeGroupsUnread, geneSampleUse } from '../shared/gene-sample-cells.js';
import { matrixReadOf } from '../shared/result-provenance.js';
import { runRefusal } from '../shared/run-refusals.js';
import { otherModalityOf } from '../../utils/other-modality.js';
import { cellScope, cellsByCategory, countCategories } from '../shared/run-cells.js';
import { groupIndexOf, groupsPresent, planMarkerGroups } from './marker-groups.js';
import { throwIfAborted } from '../../../utils/abort.js';
import { sameJson } from '../../utils/same-json.js';
import { dendrogramOrderOf, readGroupingOfField } from '../shared/dendrogram-order.js';
import { inputsNow } from '../shared/held-cells.js';
import { ContractError } from '../../../utils/errors.js';

/** The pooled small groups, as a column of the result reads. */
const POOLED_GROUP = Object.freeze({ name: n => `Other small groups (${n})`, color: '#9e9e9e' });

/** Why a marker run cannot start, said (`marker-groups.js` `MarkerBlocker`). */
export const BLOCKER_SENTENCES = Object.freeze({
  'too-few-groups': n => `Too few groups to compare. At least 2 with cells are needed, and there ${n === 1 ? 'is' : 'are'} ${n}: choose another field (Group by), or more cells.`,
  'no-reference': () => 'Choose the reference group',
  'small-reference': n => `The reference group is too small. It has fewer than ${formatCountOf(n, 'cell')}: choose another.`,
  'none-chosen': () => 'Choose groups to test',
  'reference-unread': () => 'The reference group is not read.',
  'none-large-enough': n => `Every group to test is too small. None has ${formatCountOf(n, 'cell')} or more: lower Min cells per group, or test the small ones (Small groups).`,
});

/** A short digest of a cell scope (null: every cell). */
function scopeDigest(scope) {
  if (scope === null) return 'all';
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  let count = 0;
  for (let i = 0; i < scope.length; i++) {
    if (scope[i] === 0) continue;
    count++;
    h1 = Math.imul(h1 ^ i, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (i >>> 3), 0x5bd1e995) >>> 0;
  }
  return `${count}:${h1.toString(16)}:${h2.toString(16)}`;
}

/**
 * Each column of a run, as a result says it used the gene sample
 * (`geneSampleUse`): its cells among the cells genes are read for (`count`)
 * of its cells in the scope's every open cell (`whole`, `describeGroups`;
 * a pooled column's members summed).
 *
 * @param {ReadonlyArray<{groupName: unknown, count: number, members: number[]}>} columns
 * @param {ReadonlyArray<{code: number, count: number}>} whole
 * @returns {Array<{name: string, used: number, of: number}>}
 */
export function groupsInGeneSample(columns, whole) {
  const of = new Map(whole.map(group => [group.code, group.count]));
  return columns.map(column => ({
    name: markerGroupName(column),
    used: column.count,
    of: column.members.reduce((sum, code) => sum + (of.get(code) ?? 0), 0),
  }));
}

export class GenesPanelController {
  /**
   * @param {Object} options
   * @param {Object} options.dataLayer - DataLayer instance
   * @param {() => ({readUns: import('../../../data/anndata/dendrogram-record.js').UnsReader, value: () => Object}|null)} [options.records] - The reader of the dataset
   *   shown's `uns` and the computed value it presents (`ComparisonModule.computedResults`), which a dendrogram of
   *   the groups is read through; null while there is none
   */
  constructor({ dataLayer, records = () => null }) {
    if (!dataLayer) throw Object.assign(new Error('[GenesPanelController] dataLayer is required'), { code: 'genes-panel-data-layer' });
    this.dataLayer = dataLayer;
    this._records = records;
    this._engine = new MarkerDiscoveryEngine({ dataLayer });
    this._clusteringEngine = new ClusteringEngine();
    this._cache = new MarkerCache({ identity: this._getCacheIdentity() });
    this._closed = false;
  }

  _assertOpen() {
    if (this._closed) throw Object.assign(new Error('[GenesPanelController] controller is closed'), { code: 'genes-panel-closed' });
  }

  // ===========================================================================
  // Groups
  // ===========================================================================

  /**
   * The cells a "Cells" choice scopes a run to: null for every cell, else one
   * byte a cell.
   * @param {string} chosen - The cells it is chosen among, as a run takes them (`shared/run-cells.js` `cellScope`)
   * @param {import('../shared/held-cells.js').HeldCells} cells - Those the run holds
   * @param {{cells: number}|null} sample - Genes are read for a sample of the
   *   open cells (`DataLayer.geneCellsOf`): the scope is its cells among them
   *   (`shared/gene-sample-cells.js`); null for the scope's every open cell
   * @returns {Uint8Array|null}
   */
  scopeOf(chosen, cells, sample) {
    return cellScope(chosen, cells, cells.pointCount, sample);
  }

  /**
   * The categories of a field with their cells in a scope, largest first,
   * each in the color the view draws it in.
   *
   * With `read`, the cells a run takes are those genes are read for: the
   * groups are of these, `whole` of the scope's every open cell, and a
   * category with open cells of which none is read is in neither the tests
   * nor the rest, so it is told by itself (`unread`), never left out of the
   * number of groups there are.
   *
   * @param {string} field
   * @param {Uint8Array|null} scope
   * @param {{sample: {cells: number}, scope: Uint8Array}|null} [read] - The cells genes are read for, and those of the scope among them
   * @param {import('../shared/held-cells.js').Inputs} [inputs] - A run's
   * @returns {Promise<{field: any, codes: Uint8Array|Uint16Array|Uint32Array, categories: Array, groups: DescribedGroup[],
   *   whole: DescribedGroup[], unread: DescribedGroup[], sample: {cells: number}|null}>}
   * @typedef {{groupId: string, optionId: string, groupName: unknown, code: number, count: number, color: string}} DescribedGroup
   */
  async describeGroups(field, scope = null, read = null, inputs = inputsNow(this.dataLayer)) {
    this._assertOpen();
    const fieldData = await inputs.field(field, { silent: true });
    if (fieldData === null || typeof fieldData !== 'object' || fieldData.kind !== 'category') {
      throw runRefusal('analysis-not-categorical', { field });
    }
    const { codes, categories, categoryCss } = fieldData;
    if (!isCategoricalCodes(codes) || codes.length === 0 || !Array.isArray(categories)) {
      throw runRefusal('analysis-not-categorical', { field });
    }
    // Each in the color the view draws its category in.
    const present = counts => groupsPresent(categories, counts).map(group => ({ ...group, color: categoryCss(group.code) }));
    const open = countCategories(codes, categories.length, scope);
    const whole = present(open);
    const about = { field: fieldData.field, codes, categories, whole };
    if (read === null) return { ...about, groups: whole, unread: [], sample: null };
    const among = countCategories(codes, categories.length, read.scope);
    const unread = new Set(categoriesUnread(open, among));
    return { ...about, groups: present(among), unread: whole.filter(({ code }) => unread.has(code)), sample: read.sample };
  }

  /**
   * Who is tested against what, by the options (`planMarkerGroups`), with
   * the groups asked for that no cell is read of, and the sentence of why
   * nothing can run (`blocker`), which `asSet` says is of choices all made
   * (`shared/run-refusals.js` `refusedAsSet`), not of one still to make.
   *
   * @param {Object} options - The marker options record
   * @param {Awaited<ReturnType<GenesPanelController['describeGroups']>>} described
   */
  plan(options, described) {
    const { blocker, ...plan } = planMarkerGroups(options, described.groups, POOLED_GROUP);
    const isReference = group => options.compareAgainst !== 'rest' && group.optionId === options.referenceGroup;
    const unread = described.unread.filter(group => options.testGroups.mode === 'all' || options.testGroups.ids.includes(group.optionId) || isReference(group));
    if (blocker === null) return { ...plan, unread, blocker: null, asSet: false };
    const code = blocker.code === 'no-reference' && unread.some(isReference) ? 'reference-unread' : blocker.code;
    const why = unread.length === 0 || code === 'none-chosen' ? '' : ` ${describeGroupsUnread(unread.map(({ groupName }) => String(groupName)), described.sample)} ${READ_MORE}.`;
    return { ...plan, unread, blocker: `${BLOCKER_SENTENCES[code](blocker.n)}${why}`, asSet: code !== 'none-chosen' && code !== 'no-reference' };
  }

  // ===========================================================================
  // Genes
  // ===========================================================================

  /**
   * The genes a run tests, by the gene filters: those of its expression
   * matrix, named on that matrix's axis (`options.matrix`).
   * @param {Object} options
   * @param {string} title - What tests them, as a refusal names it
   * @param {import('../shared/held-cells.js').Inputs} [inputs] - A run's
   * @returns {Promise<string[]>}
   */
  async genesToTest(options, title, inputs = inputsNow(this.dataLayer)) {
    const all = await this.dataLayer.getGeneKeys(options.matrix);
    if (all.length === 0) throw runRefusal('analysis-no-genes', { matrix: this.dataLayer.resolveExpressionMatrix(options.matrix).label });
    const identities = await this.dataLayer.getGeneIdentities(options.matrix);
    let only = null;
    if (options.onlyGenes === ONLY_HIGHLY_VARIABLE) {
      const hvg = await inputs.highlyVariable();
      only = new Set(Array.isArray(hvg) ? hvg.map(identities.shownAs) : []);
    } else if (options.onlyGenes === 'list') {
      // A list keeps genes in the test: every gene of a name it holds, not the first of them alone.
      const { resolved, unmatched, shared } = resolveGenes(options.onlyGenesList.genes, createGeneIndex(all, identities));
      if (resolved.length === 0 && unmatched.length > 0) {
        const { state } = this.dataLayer;
        await state.otherFeatures?.();
        const other = otherModalityOf(state, unmatched, { title });
        if (other.features.length > 0) throw runRefusal('genes-of-another-modality', other);
      }
      only = new Set([...resolved, ...shared.flatMap(({ genes }) => genes)]);
    }
    return filterGenes(all, { exclude: options.excludeGenes, pattern: options.excludePattern, only, givenOf: identities.givenOf });
  }

  // ===========================================================================
  // Run
  // ===========================================================================

  /**
   * Run marker discovery for an options record.
   *
   * @param {Object} params
   * @param {Object} params.options - The marker options record
   * @param {import('../shared/held-cells.js').HeldCells} params.cells - The cells it runs on; of a first pass, their
   *   `sample`'s (`shared/progressive-cells.js`)
   * @param {import('../../jobs/cancellable-job.js').CancellableJob|null} [params.job]
   * @param {AbortSignal|null} [params.signal]
   * @param {boolean} [params.keptOnly=false] - Answer from the results kept
   *   (the cache) only: null when this run is not kept, and no gene read
   * @returns {Promise<{stats: Object, plan: Object, metadata: Object}|null>}
   */
  async runAnalysis({ options, cells, job = null, signal = job?.signal ?? null, keptOnly = false }) {
    this._assertOpen();
    this._cache.setIdentity(this._getCacheIdentity());
    const startTime = performance.now();
    job?.step(ANALYSIS_PHASES.INIT);
    // Genes read for a sample of the open cells: the run takes the scope's
    // cells among them, and says of how many they are (`geneSampleUse`), why
    // a group is skipped and which it is without.
    const geneSample = await this.dataLayer.geneCellsOf(options.matrix);
    throwIfAborted(signal);
    const { sample, inputs } = cells;
    const ofPass = of => (sample === null ? of : sample.mask(of));
    const open = ofPass(this.scopeOf(options.cells, cells, null));
    const scope = geneSample === null ? open : ofPass(this.scopeOf(options.cells, cells, geneSample));
    const described = await this.describeGroups(options.groupBy, open, geneSample === null ? null : { sample: geneSample, scope }, inputs);
    const grouping = await readGroupingOfField(this.dataLayer.state, described.field);
    throwIfAborted(signal);
    const plan = this.plan(options, described);
    if (plan.blocker !== null) throw runRefusal('analysis-run-blocked', { reason: plan.blocker });
    const genes = await this.genesToTest(options, 'Marker genes', inputs);
    if (genes.length === 0) throw runRefusal('analysis-no-genes-to-test');
    // The run's values (a test's: counts normalized and log1p,
    // `DataLayer.testTransformOf`): each cell's library size read before
    // the genes are tested (an obs total, else one pass over the matrix).
    const holdsCounts = this.dataLayer.matrixHoldsCounts(options.matrix);
    const values = await this.dataLayer.runValues(options.matrix, { readTo: geneSample?.cells ?? null, signal, job, test: true, held: inputs.transform });
    throwIfAborted(signal);
    const foldChange = this.dataLayer.foldChangeOf(options.foldChange, options.matrix, values.transform);
    const matrix = this.dataLayer.resolveExpressionMatrix(options.matrix);
    const allGenes = await this.dataLayer.getGeneKeys(options.matrix);

    const { columns } = plan;
    const method = options.method;
    const pConvention = method === 'wilcox' ? options.pConvention : DEFAULT_P_CONVENTION;

    const cacheParams = {
      field: options.groupBy,
      grouping: computeCategoryGroupingDigest(described.codes),
      scope: scopeDigest(scope),
      columns: columns.map(group => [group.groupId, group.tested, group.members]),
      reference: plan.referenceIndex,
      minCellsPerSide: plan.minCellsPerSide,
      method,
      pConvention,
      correction: options.correction,
      // The numbers follow what is undone, not what says so.
      foldChange: { mode: foldChange.mode, base: foldChange.base },
      matrix: matrix.read ?? 'mapped',
      values: [values.key, values.sizes?.source ?? null, values.sizes?.readTo ?? null],
      genes: genes.length === allGenes.length ? 'all' : genes
    };
    job?.setPlan(describeMarkerRun({ geneCount: genes.length, testedCount: plan.testedCount, groupCount: columns.length }));

    const groups = columns.map(group => ({
      groupId: group.groupId,
      groupName: group.groupName,
      cellCount: group.count,
      color: group.color,
      tested: group.tested,
      small: group.small,
      smallFate: group.smallFate,
      reference: plan.referenceIndex >= 0 && columns[plan.referenceIndex] === group
    }));
    let stats = this._cache.get(cacheParams);
    const cached = stats !== null;
    if (!cached && keptOnly) return null;
    if (!cached) {
      stats = await this._engine.discoverMarkers({
        grouping: {
          codes: described.codes,
          ...groupIndexOf(columns, described.categories.length),
          reference: plan.referenceIndex,
          scope
        },
        genes,
        method,
        pConvention,
        correction: options.correction,
        foldChange,
        minCellsPerSide: plan.minCellsPerSide,
        job,
        signal,
        matrix: options.matrix,
        values,
      });
      stats.groups = groups;
      this._cache.set(cacheParams, stats);
    } else if (!sameJson(stats.groups, groups) || stats.genes.some((gene, at) => gene !== genes[at])) {
      // The numbers kept, under the names and colors of now: a gene, a category or its color may have changed since.
      stats = { ...stats, genes: [...genes], groups };
      this._cache.set(cacheParams, stats);
    }
    // The donors of each group's cells (the small groups pooled are no group of theirs).
    const cellsOf = cellsByCategory(described.codes, described.categories.length, open);
    const donors = await this.dataLayer.readDonorsOfGroups(columns.filter(group => group.members.length === 1).map(group => cellsOf[group.members[0]]), { sample: geneSample, signal, inputs });
    throwIfAborted(signal);

    return {
      stats,
      plan,
      metadata: {
        groupBy: options.groupBy,
        matrix: options.matrix,
        matrixLabel: matrix.label,
        matrixRead: matrixReadOf(this.dataLayer, options.matrix),
        counts: holdsCounts,
        values: values.record,
        // The cells genes are read for, when a sample (the scope is within
        // it), and each group's cells among them of its cells in the scope.
        geneSample: geneSampleUse(geneSample, geneSample === null ? [] : groupsInGeneSample(columns, described.whole)),
        method,
        pConvention,
        correction: options.correction,
        foldChange,
        minCellsPerSide: plan.minCellsPerSide,
        geneCount: genes.length,
        groupCount: columns.length,
        // What a dendrogram of the field is matched to and a saved AnnData names the groups by
        // (`shared/dendrogram-order.js`): the field's columns and categories, and each group's category
        // (-1 for the small groups pooled).
        grouping,
        groupCategories: columns.map(group => (group.members.length === 1 ? group.members[0] : -1)),
        testedCount: plan.testedCount,
        // The groups asked for with open cells of which none is read: in no test, and not in the rest.
        unreadGroups: plan.unread.map(group => ({ name: String(group.groupName), cells: group.count })),
        skippedGroups: plan.skipped.map(group => ({ name: markerGroupName(group), cells: group.count })),
        pooledGroups: plan.pooled.map(group => ({ name: markerGroupName(group), cells: group.count })),
        donors,
        lowNGroups: plan.lowN.map(group => ({ name: markerGroupName(group), cells: group.count })),
        cached,
        durationMs: Math.round(performance.now() - startTime),
        tuning: cached ? null : stats.tuning
      }
    };
  }

  /**
   * Cluster a heatmap matrix: its groups, when clustered, by their field's
   * dendrogram when it orders them (`shared/dendrogram-order.js`), else by
   * the genes shown. The answer says which (`groupOrder`: the order the
   * dendrogram gave, or why it gave none; null when the field has none or
   * the groups are not clustered).
   * @param {Object} matrix
   * @param {{distance: string, linkage: string, clusterGenes: boolean, clusterGroups: boolean, signal?: AbortSignal|null,
   *   groups?: {grouping: import('../shared/dendrogram-order.js').Grouping, categories: ArrayLike<number>}|null}} options
   *   `signal` stops the clustering's worker tasks and the dendrogram's read (a superseded run or redraw); `groups`:
   *   the field of the matrix's columns and each column's category (-1 for several together), from the run's metadata
   * @returns {Promise<import('./constants.js').ClusteringResult & {groupOrder: import('../shared/dendrogram-order.js').DendrogramOrder|null}>}
   */
  async cluster(matrix, { distance, linkage, clusterGenes, clusterGroups, signal = null, groups = null }) {
    this._assertOpen();
    const records = clusterGroups && groups !== null ? this._records() : null;
    const groupOrder = records === null
      ? null
      : await dendrogramOrderOf(groups.grouping, groups.categories, { readUns: records.readUns, computed: records.value(), ownGroups: records.ownGroups, signal });
    throwIfAborted(signal);
    this._assertOpen();
    const clustering = await this._clusteringEngine.clusterMatrix({
      matrix,
      distance,
      linkage,
      clusterGenes,
      clusterGroups,
      colTree: groupOrder?.problem === null ? groupOrder : null,
      signal,
      memoryBudgetBytes: Math.max(1, Math.floor(residencyBudgetBytes('analysis')))
    });
    return { ...clustering, groupOrder };
  }

  /** Apply a clustering's order to its matrix. */
  applyOrdering(matrix, clustering) {
    return this._clusteringEngine.applyOrdering(matrix, clustering);
  }

  /** Forget cached runs. */
  clearCache() {
    this._cache.clear();
  }

  close() {
    if (this._closed) return Promise.resolve();
    this._closed = true;
    this._cache.close();
    return Promise.resolve();
  }

  // ===========================================================================
  // Identity
  // ===========================================================================

  _getCacheIdentity() {
    const manager = getDataSourceManager();
    const datasetId = manager.getCurrentDatasetId();
    if (typeof datasetId !== 'string' || datasetId.trim().length === 0) {
      throw new ContractError('marker-dataset-id', 'An exact active datasetId is required for marker analysis');
    }
    const revision = manager.getCurrentSelectionRevision();
    const mapping = this.dataLayer.state?.getDataMapping?.();
    if (mapping === null || typeof mapping !== 'object' || typeof mapping.geneNames !== 'string') {
      throw new ContractError('marker-data-mapping', 'Marker analysis requires the data mapping of the open dataset');
    }
    return {
      key: JSON.stringify(['load', datasetId, revision, mapping.expression ?? null, mapping.geneNames])
    };
  }
}
