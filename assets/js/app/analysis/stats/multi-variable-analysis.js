/**
 * Multi-Variable Analysis Module
 *
 * Provides advanced analysis capabilities for comparing multiple variables:
 * - Correlation analysis between two continuous variables
 * - Differential expression analysis between pages
 * - Gene signature: gene sets' scores compared across groups of cells
 *
 * Designed for scientists who need deeper insights beyond single-variable comparisons.
 */

import { getComputeManager } from '../operations/compute-manager.js';
import { OperationType } from '../operations/operations.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { createSlicedYield, finishStepsInSlices } from '../shared/concurrency-utils.js';
import { GeneRoute } from '../data/gene-route.js';
import { testAcrossSamples } from './across-samples.js';
import { createDifferentialProgress, genesReported, requireCorrectionAndMinimum, requireDisjointGroups, UNTESTED_SENTENCES } from './differential-run.js';
import { correctedAndRanked, requireDifferentialBatch, rowOfBatch, rowOfCells } from './differential-rows.js';
import { basicStatistics, scoresAtCells } from './signature-statistics.js';
import { alignedPairs } from '../operations/correlation.js';
import { selectSortedSteps } from '../operations/math-utils.js';
import { P_CONVENTIONS, TEST_METHODS } from '../operations/gene-statistics.js';
import { DEFAULT_P_CONVENTION } from '../shared/scanpy-names.js';
import { requireCurrentPredicate, resolveRequestOwnership } from '../shared/request-ownership.js';
import { matrixReadOf } from '../shared/result-provenance.js';
import { geneSampleUse } from '../shared/gene-sample-cells.js';
import { cellsReadFor, twoGroupSubset, twoGroupsOfCells } from '../shared/run-cells.js';
import { runRefusal } from '../shared/run-refusals.js';
import { runScale, taskTransform, withCellScale } from '../operations/task-values.js';
import { createRunTunerFor, runGeneStream, taskGenes } from '../shared/gene-stream-runner.js';
import { ANALYSIS_CONTEXT_BYTES_PER_CELL } from '../../worker-pool/worker-pool.js';
import { startMemoryTracking } from '../shared/memory-tracker.js';
import { cancel } from '../../../utils/abort.js';
import { geneValueLabel } from '../../../data/expression-words.js';
import { ContractError } from '../../../utils/errors.js';

/** What an axis's values are, as read: a gene's with its units ("Ins1 · log1p(norm.)", "Ins1 · raw counts"). */
const axisLabel = ({ name, values = null, counts = false }) => geneValueLabel(name, values, { counts });
/**
 * Finite values from which an order statistic is selected by an analysis
 * worker instead of on this thread.
 */
const ORDER_STATISTICS_WORKER_MIN = 500_000;

/** Names the two-group context of each differential expression run. */
let differentialContextCounter = 0;

export class MultiVariableAnalysis {
  /**
   * @param {import('../data/data-layer.js').DataLayer} dataLayer - Analysis data layer
   */
  constructor(dataLayer) {
    this.dataLayer = dataLayer;
    this._computeManager = null;
  }

  /**
   * Get the exact-backend compute manager, initialized for this run.
   *
   * `init()` is awaited on every call: it returns immediately while the
   * backends are healthy and discovers a fresh worker pool after a terminal
   * worker failure retired the previous one.
   */
  async _getComputeManager() {
    if (!this._computeManager) {
      this._computeManager = getComputeManager();
    }
    await this._computeManager.init();
    return this._computeManager;
  }

  // =========================================================================
  // Correlation Analysis
  // =========================================================================

  /**
   * Compute correlation between two continuous variables
   *
   * @param {Object} options
   * @param {Object} options.varX - { type: 'continuous_obs'|'gene_expression', key: string }
   * @param {Object} options.varY - { type: 'continuous_obs'|'gene_expression', key: string }
   * @param {import('../data/page-groups.js').PageGroups} options.pages - The pages, each as the cells taken of it
   * @param {string} [options.method='pearson'] - 'pearson' or 'spearman'
   * @param {import('../../jobs/cancellable-job.js').CancellableJob|null} [options.job] -
   *   The run's job: told each step; its signal stops the reads and tasks
   * @param {import('../shared/held-cells.js').Inputs|null} [options.inputs] - What the run holds of what it reads
   * @returns {Promise<Object[]>} Correlation results per page
  */
  async correlationAnalysis(options) {
    const memScope = startMemoryTracking('Correlation', 'correlationAnalysis');
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('correlation-options', 'Correlation analysis options are required');
    }
    const {
      varX,
      varY,
      pages,
      method = 'pearson',
      colorBy = null,
      job = null,
      inputs = null
    } = options;
    const { isCurrent } = resolveRequestOwnership(
      options,
      'Correlation analysis'
    );

    const allowedTypes = new Set([
      'categorical_obs',
      'continuous_obs',
      'gene_expression',
    ]);
    const requireVariable = (variable, owner) => {
      if (
        !variable ||
        typeof variable !== 'object' ||
        Array.isArray(variable) ||
        !allowedTypes.has(variable.type) ||
        typeof variable.key !== 'string' ||
        variable.key.length === 0
      ) {
        throw new ContractError('correlation-variable',
          `${owner} must contain one exact data type and non-empty key`
        );
      }
    };
    try {
      requireVariable(varX, 'varX');
      requireVariable(varY, 'varY');
      // A categorical page holds category codes, which are not quantities.
      for (const [variable, owner] of [[varX, 'varX'], [varY, 'varY']]) {
        if (variable.type === 'categorical_obs') {
          throw new ContractError('correlation-variable-not-numeric', `Correlation ${owner} must be a continuous variable or a gene`);
        }
      }
      const pageIds = pages?.groups?.map(page => page.id);
      if (
        !Array.isArray(pageIds) ||
        pageIds.length === 0 ||
        pageIds.some(
          pageId =>
            typeof pageId !== 'string' ||
            pageId.length === 0 ||
            pageId !== pageId.trim()
        ) ||
        new Set(pageIds).size !== pageIds.length
      ) {
        throw new ContractError('correlation-pages',
          'Correlation pages must be named by unique non-empty strings'
        );
      }
      if (!['pearson', 'spearman'].includes(method)) {
        throw new ContractError('correlation-method', `Unknown correlation method: ${String(method)}`);
      }
      if (colorBy !== null) requireVariable(colorBy, 'colorBy');
      if (!isCurrent()) {
        memScope.end({ stale: true });
        return null;
      }
    } catch (error) {
      memScope.end({ error: 'Invalid options' });
      throw error;
    }

    const ownedVarX = { type: varX.type, key: varX.key };
    const ownedVarY = { type: varY.type, key: varY.key };
    const ownedColorBy = colorBy === null
      ? null
      : { type: colorBy.type, key: colorBy.key };
    const ownedPages = { key: pages.key, groups: [...pages.groups] };
    const signal = job?.signal ?? null;
    if (!isCurrent()) {
      memScope.end({ method, stale: true });
      return null;
    }

    try {
      // Fetch data for variables in parallel (including colorBy if specified)
      job?.step('Reading the variables');
      const fetchPromises = [
        this.dataLayer.getDataForPages({
          type: ownedVarX.type,
          variableKey: ownedVarX.key,
          cellGroups: ownedPages,
          silent: true,
          signal,
          owner: job?.id ?? null,
          inputs,
        }),
        this.dataLayer.getDataForPages({
          type: ownedVarY.type,
          variableKey: ownedVarY.key,
          cellGroups: ownedPages,
          silent: true,
          signal,
          owner: job?.id ?? null,
          inputs,
        })
      ];

      // Fetch color variable if specified
      if (ownedColorBy !== null) {
        fetchPromises.push(
          this.dataLayer.getDataForPages({
            type: ownedColorBy.type,
            variableKey: ownedColorBy.key,
            cellGroups: ownedPages,
            silent: true,
            signal,
            owner: job?.id ?? null,
            inputs,
          })
        );
      }

      const [dataX, dataY, dataColor] = await Promise.all(fetchPromises);
      job?.step('Computing the correlation');
      if (!isCurrent()) {
        memScope.end({ method, stale: true });
        return null;
      }

      const results = [];
      const computeManager = await this._getComputeManager();
      if (!isCurrent()) {
        memScope.end({ method, stale: true });
        return null;
      }

      // Each page is aligned here and its correlation started on a worker
      // before the next page is aligned, so the pages compute at the same time.
      const pending = [];
      try {
        for (const { id: pageId } of ownedPages.groups) {
          if (!isCurrent()) {
                memScope.end({ method, stale: true });
            return null;
          }
          const pageX = dataX.find(d => d.pageId === pageId);
          const pageY = dataY.find(d => d.pageId === pageId);
          const pageColor = dataColor?.find(d => d.pageId === pageId);

          if (!pageX || !pageY) {
            throw Object.assign(new Error(
              `Correlation page "${pageId}" is missing one or both selected variables`
            ), { code: 'correlation-variables-missing' });
          }
          if (ownedColorBy !== null && !pageColor) {
            throw Object.assign(new Error(
              `Correlation page "${pageId}" is missing the selected color variable`
            ), { code: 'correlation-color-missing' });
          }

          // Align values by cell index (including color if available)
          const { xAligned, yAligned, colorAligned } = await alignedPairs(
            pageX.cellIndices, pageX.values,
            pageY.cellIndices, pageY.values,
            createSlicedYield(),
            {
              colorIndices: pageColor?.cellIndices,
              colorValues: pageColor?.values,
              // A categorical color page holds codes: the plot is colored by
              // their labels (null for a missing category).
              colorCategories: pageColor?.categories,
              colorMissingCode: pageColor?.missingCode
            }
          );

          if (xAligned.length < 3) {
            // Said by the page's name, as the person sees it.
            throw runRefusal('correlation-too-few-cells', { page: pageX.pageName, cells: xAligned.length });
          }

          // The pairs are drawn and kept with the result too: the worker is
          // given a copy.
          pending.push({
            pageId,
            pageName: pageX.pageName,
            xAligned,
            yAligned,
            colorAligned,
            correlation: computeManager.execute(
              OperationType.COMPUTE_CORRELATION,
              { xValues: xAligned, yValues: yAligned, method },
              { transfer: false, signal }
            )
          });
        }

        const correlations = await Promise.all(pending.map(page => page.correlation));
        if (!isCurrent()) {
            memScope.end({ method, stale: true });
          return null;
        }
        for (const [index, page] of pending.entries()) {
          const result = {
            pageId: page.pageId,
            pageName: page.pageName,
            ...correlations[index],
            xValues: page.xAligned,
            yValues: page.yAligned,
            xVariable: ownedVarX.key,
            yVariable: ownedVarY.key,
            xLabel: axisLabel(dataX[0].variableInfo),
            yLabel: axisLabel(dataY[0].variableInfo)
          };

          // Include color data if available
          if (ownedColorBy !== null) {
            result.colorValues = page.colorAligned;
            result.colorVariable = ownedColorBy.key;
          }

          results.push(result);
        }
      } finally {
        // A page that failed before every computation was awaited leaves the
        // others observed.
        void Promise.allSettled(pending.map(page => page.correlation));
      }

      memScope.end({ pages: ownedPages.groups.length, method });
      return results;

    } catch (error) {
      if (!isCurrent()) {
        memScope.end({ method, stale: true });
        return null;
      }
      memScope.end({ method, error: error.message });
      throw error;
    }
  }

  // =========================================================================
  // Differential Expression Analysis
  // =========================================================================

  /**
   * Differential expression across samples (`stats/across-samples.js`).
   *
   * @param {import('./across-samples.js').AcrossSamplesOptions} options
   */
  differentialAcrossSamples(options) {
    return testAcrossSamples({ dataLayer: this.dataLayer, getComputeManager: () => this._getComputeManager() }, options);
  }

  /**
   * Differential expression of every gene between two groups of cells, each
   * cell an observation.
   *
   * The groups are disjoint sets of cells (pages, categories, either within
   * a scope: the UI resolves them). A group under `minCells`
   * is tested all the same and flagged (`summary.lowN`); a gene is tested
   * when both groups hold at least two cells with a measured value. Genes
   * read by cell when that reads less (a few thousand cells of a large
   * dataset), else streamed by column to the analysis workers, as many in
   * flight as the run's tuner says (`shared/run-tuner.js`).
   *
   * @param {Object} options
   * @param {{name: string, cells: Uint32Array}} options.groupA
   * @param {{name: string, cells: Uint32Array}} options.groupB
   * @param {string|null} [options.compared=null] - The field the groups are categories of (null: pages)
   * @param {string[]|null} [options.geneList] - Genes to test (null: every gene)
   * @param {'wilcox'|'ttest'|'ttest_overestim_var'} [options.method='wilcox']
   * @param {'exact'|'normal'|'normal_tie'} [options.pConvention] - `DEFAULT_P_CONVENTION` (scanpy's) when omitted
   * @param {'bh'|'bonferroni'} [options.correction='bh']
   * @param {import('../operations/gene-statistics.js').FoldChange} [options.foldChange]
   * @param {string} [options.matrix='mapped'] - The expression matrix read
   *   (`DataLayer.getExpressionMatrices`); `geneList` names its genes
   * @param {import('./replicate-checks.js').GroupDonors|null} [options.donors=null] - The donors the groups' cells are
   *   of (`DataLayer.readDonorsOfGroups`), kept with the result
   * @param {import('../shared/held-cells.js').Inputs['transform']} [options.held=null] - The expression transform as the
   *   run holds it; null: as it is now
   * @param {number} [options.minCells=10] - Below it a group is flagged low n
   * @param {Function} [options.onProgress]
   * @param {Function} [options.isCurrent]
   * @param {Function} [options.registerInvalidationCleanup]
   * @param {import('../../jobs/cancellable-job.js').CancellableJob|null} [options.job]
   * @returns {Promise<Object|null>}
   */
  async differentialExpression(options) {
    const memScope = startMemoryTracking('DE', 'differentialExpression');
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('de-options', 'Differential expression options are required');
    }
    const {
      groupA: askedA,
      groupB: askedB,
      geneList: requestedGeneList = null,
      method = 'wilcox',
      pConvention = DEFAULT_P_CONVENTION,
      correction = 'bh',
      foldChange = { mode: 'stored', base: null, by: null },
      matrix = 'mapped',
      compared = null,
      within = null,
      donors = null,
      held = null,
      minCells = 10,
      onProgress,
      job = null
    } = options;
    const signal = job?.signal ?? null;
    const { isCurrent, registerInvalidationCleanup } = resolveRequestOwnership(options, 'Differential expression');
    const pointCount = this.dataLayer?.state?.pointCount;
    requireDisjointGroups([askedA, askedB], pointCount);
    if (!TEST_METHODS.includes(method)) {
      throw new ContractError('de-method', `Unknown differential expression method: ${String(method)}`);
    }
    if (!P_CONVENTIONS.includes(pConvention)) {
      throw new ContractError('de-p-convention', `Unknown p-value convention: ${String(pConvention)}`);
    }
    requireCorrectionAndMinimum(correction, minCells);
    if (onProgress !== undefined && typeof onProgress !== 'function') {
      throw new ContractError('de-progress-callback', 'onProgress must be a function when provided');
    }
    // Genes are read for a sample of the open cells (`genes`): each group is
    // its cells among them, and the result says so (`geneSample`). Both
    // branches below (by cell, by column) follow the groups.
    const geneSample = await this.dataLayer.geneCellsOf(matrix);
    const groupA = { ...askedA, cells: cellsReadFor(askedA.cells, geneSample) };
    const groupB = { ...askedB, cells: cellsReadFor(askedB.cells, geneSample) };
    if (groupA.cells.length < 2 || groupB.cells.length < 2) {
      const short = [[askedA, groupA], [askedB, groupB]]
        .map(([asked, group]) => ({ name: asked.name, used: group.cells.length, of: asked.cells.length }))
        .filter(({ used }) => used < 2);
      // Short in the gene sample alone: which group, and how much of it was read.
      throw runRefusal('de-too-few-cells', { short, sample: short.every(({ used, of }) => used === of) ? null : geneSample });
    }
    // The run's values (a test's: counts normalized and log1p,
    // `DataLayer.runValues` `test`): each cell's library size read before
    // any gene is tested when they are normalized; genes read here come in them and
    // the workers put delivered genes in them.
    const holdsCounts = this.dataLayer.matrixHoldsCounts(matrix);
    const values = await this.dataLayer.runValues(matrix, { readTo: geneSample?.cells ?? null, signal, job, test: true, held });
    if (!isCurrent()) {
      memScope.end({ method, stale: true });
      return null;
    }
    const matrixLabel = this.dataLayer.resolveExpressionMatrix(matrix).label;
    const geneKeys = genesReported(await this.dataLayer.getGeneKeys(matrix), requestedGeneList, matrixLabel);
    if (!isCurrent()) {
      memScope.end({ method, stale: true });
      return null;
    }

    const startTime = performance.now();
    const groupASize = groupA.cells.length;
    const groupBSize = groupB.cells.length;
    const lowN = [groupA, groupB].filter(group => group.cells.length < minCells).map(group => group.name);
    const testOptions = { pConvention, foldChange };

    const progressTracker = createDifferentialProgress({ total: geneKeys.length, onProgress, isCurrent, job });
    job?.setPlan(
      `${formatCountOf(geneKeys.length, 'gene')} in ${groupA.name} (${formatCountOf(groupASize, 'cell')}) vs ` +
      `${groupB.name} (${formatCountOf(groupBSize, 'cell')})`
    );
    progressTracker.start();

    let computeManager = null;
    let route = null;
    // Ends the run's reads at once when the request stops being current.
    const invalidated = new AbortController();
    if (registerInvalidationCleanup !== undefined) {
      let claimed = false;
      registerInvalidationCleanup(() => {
        if (claimed) return;
        claimed = true;
        progressTracker.stop();
        cancel(invalidated, 'superseded', 'The analysis request is no longer current.');
      });
    }
    const stale = () => {
      progressTracker.stop();
      memScope.end({ method, stale: true });
      return null;
    };

    try {
      computeManager = await this._getComputeManager();
      if (!isCurrent()) return stale();
      const backend = computeManager.selectBackend(OperationType.COMPUTE_DIFFERENTIAL);
      const poolSize = backend === 'worker' ? computeManager.getStatus().worker.stats.poolSize : 1;
      // Computing in the workers, the genes go to them over a gene route:
      // their values never cross this thread.
      route = backend === 'worker'
        ? await GeneRoute.open({ dataLayer: this.dataLayer, pool: computeManager.workerPool(), signal })
        : null;
      if (!isCurrent()) return stale();
      const onWorker = task => (task.worker === null ? { backend } : { backend, worker: task.worker });

      /** @type {Array<Object|null>} */
      const resultsByIndex = new Array(geneKeys.length).fill(null);
      const how = { method, sizeA: groupASize, sizeB: groupBSize };
      /** Keep a gene's row; why it was not tested is said. */
      const acceptResult = (gene, index, found) => {
        const { untested, ...row } = rowOfCells(gene, found, how);
        resultsByIndex[index] = untested === null ? row : { ...row, error: UNTESTED_SENTENCES[untested](row) };
      };
      /** Accept a batch of genes' results (`COMPUTE_DIFFERENTIAL_OF_*`: one entry a gene). */
      const acceptBatch = (genes, indices, batch) => {
        requireDifferentialBatch(batch, genes);
        for (let k = 0; k < genes.length; k++) acceptResult(genes[k], indices[k], rowOfBatch(batch, k));
      };

      // Two groups are read in their cells only, a block of genes at a time
      // (`runGeneStream`'s `cells`: as many genes a read as the run's memory
      // holds, each read by cell or by gene, whichever the reader finds costs
      // less), when every gene is read from the source and the source reads
      // cell subsets.
      const bySubset =
        (route !== null || (typeof this.dataLayer.readsGeneCellSubsets === 'function' && this.dataLayer.readsGeneCellSubsets(matrix))) &&
        geneKeys.every(gene => this.dataLayer.isGeneDeliverable(gene, matrix));
      const subset = bySubset ? twoGroupSubset(groupA.cells, groupB.cells) : null;
      // Sized once the run's context is held, from what it leaves (`analysisRunBudgetBytes`).
      let tuner = null;
      if (subset !== null) {
        // The groups (each position of the subset's) are held once per
        // thread, counted with the positions each worker builds from them
        // (`ANALYSIS_CONTEXT_BYTES_PER_CELL` a cell); the run's tuner sizes
        // its genes in what they leave. Set inside the try: a cancel during
        // the broadcast leaves the context in the workers that already took
        // it.
        const contextId = `de-${++differentialContextCounter}`;
        try {
          await computeManager.broadcast(
            OperationType.SET_TWO_GROUP_CONTEXT,
            () => ({ contextId, groupOfCell: subset.groupOfPosition.slice() }),
            backend === 'worker'
              ? { backend, signal, retainAs: contextId, heldBytes: subset.cells.length * ANALYSIS_CONTEXT_BYTES_PER_CELL }
              : { backend, signal }
          );
          tuner = createRunTunerFor(this.dataLayer, poolSize, geneKeys.length, { cells: subset.cells });
          // The genes come as blocks over the subset's positions: the
          // factors of those cells, by position.
          const completed = await withCellScale(computeManager, { scale: runScale(values, subset.cells), backend, signal }, scaleId => runGeneStream({
            dataLayer: this.dataLayer,
            genes: geneKeys,
            tuner,
            route,
            cells: subset.cells,
            matrix,
            values,
            job,
            signal,
            stop: invalidated.signal,
            isCurrent,
            dispatch: (task, onTiming) => computeManager.execute(
              OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET,
              { contextId, ...taskGenes(task, taskTransform(values, scaleId)), method, ...testOptions },
              { ...onWorker(task), transfer: true, signal, onTiming }
            ),
            onResult: (task, batch) => {
              acceptBatch(task.genes, task.indices, batch);
              progressTracker.itemComplete(task.genes.length);
            }
          }));
          if (!completed) return stale();
        } finally {
          await computeManager.broadcast(
            OperationType.CLEAR_TWO_GROUP_CONTEXT,
            () => ({ contextId }),
            backend === 'worker' ? { backend, releases: contextId } : { backend }
          );
        }
      } else {
        // Genes read by column are split into the two groups where they are
        // tested: the groups cross to the compute threads once, one byte a
        // cell, and each gene as its column alone.
        const groupOfCell = twoGroupsOfCells(groupA.cells, groupB.cells, pointCount);
        const contextId = `de-${++differentialContextCounter}`;
        try {
          await computeManager.broadcast(
            OperationType.SET_TWO_GROUP_CONTEXT,
            () => ({ contextId, groupOfCell: groupOfCell.slice() }),
            backend === 'worker'
              ? { backend, signal, retainAs: contextId, heldBytes: pointCount * ANALYSIS_CONTEXT_BYTES_PER_CELL }
              : { backend, signal }
          );
          tuner = createRunTunerFor(this.dataLayer, poolSize, geneKeys.length);
          const completed = await withCellScale(computeManager, { scale: runScale(values), backend, signal }, scaleId => runGeneStream({
            dataLayer: this.dataLayer,
            genes: geneKeys,
            tuner,
            route,
            matrix,
            values,
            job,
            signal,
            stop: invalidated.signal,
            isCurrent,
            dispatch: (task, onTiming) => computeManager.execute(
              OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS,
              { contextId, ...taskGenes(task, taskTransform(values, scaleId)), method, ...testOptions },
              { ...onWorker(task), transfer: true, signal, onTiming }
            ),
            onResult: (task, batch) => {
              acceptBatch(task.genes, task.indices, batch);
              progressTracker.itemComplete(task.genes.length);
            }
          }));
          if (!completed) return stale();
        } finally {
          await computeManager.broadcast(
            OperationType.CLEAR_TWO_GROUP_CONTEXT,
            () => ({ contextId }),
            backend === 'worker' ? { backend, releases: contextId } : { backend }
          );
        }
      }
      if (!isCurrent()) return stale();
      if (resultsByIndex.some(result => result === null)) {
        throw Object.assign(new Error('Differential expression completed without a result for every gene'), { code: 'de-result-incomplete' });
      }

      progressTracker.nextPhase();
      const { results, testedCount, untestableCount } = correctedAndRanked(resultsByIndex, correction);
      if (testedCount === 0) throw runRefusal('analysis-no-gene-tested');

      const duration = performance.now() - startTime;
      progressTracker.stop();
      memScope.end({ genes: results.length, method, groupASize, groupBSize, durationMs: Math.round(duration) });
      return {
        results,
        summary: {
          question: 'groups',
          compared,
          within,
          number: null,
          // genesTested is the multiple-testing family; genesUntestable never
          // produced a p-value (a group held fewer than 2 measured cells).
          genesTested: testedCount,
          genesUntestable: untestableCount,
          minCells,
          lowN,
          method,
          pConvention,
          correction,
          foldChange,
          matrix,
          matrixLabel,
          matrixRead: matrixReadOf(this.dataLayer, matrix),
          donors,
          replicates: null,
          counts: holdsCounts,
          // The cells' values tested (null: as stored).
          values: values.record,
          // The cells genes are read for, and each group's share of them.
          geneSample: geneSampleUse(geneSample, [
            { name: groupA.name, used: groupA.cells.length, of: askedA.cells.length },
            { name: groupB.name, used: groupB.cells.length, of: askedB.cells.length },
          ]),
          groupAName: groupA.name,
          groupBName: groupB.name,
          groupASize,
          groupBSize,
          duration
        },
        metadata: {
          tuning: tuner.snapshot()
        }
      };
    } catch (error) {
      if (!isCurrent()) return stale();
      progressTracker.stop();
      memScope.end({ method, error: error.message });
      throw error;
    } finally {
      // Queued on each worker behind the run's tasks.
      if (route !== null) {
        void route.close().catch(error => console.warn('[DifferentialExpression] Closing the gene route failed:', error));
      }
    }
  }

  // =========================================================================
  // Gene Signature
  // =========================================================================

  /**
   * Each gene set's scores at each group's cells, with their statistics:
   * what Gene signature compares. The scores are Compute's (the method
   * `score-genes`, one field a set over every open cell); here they are
   * read at each group's cells, in the group's order, and summarized
   * (`_computeBasicStats`).
   *
   * @param {Object} options
   * @param {Array<{name: string, genes: string[], controlGenes: string[], constantGenes: string[], scores: ArrayLike<number>}>} options.sets -
   *   Each set's score of every open cell (a field's values), and what it was scored by
   * @param {Array<{pageId: string, pageName: string, cellIndices: Uint32Array}>} options.groups - The pages or the
   *   categories of a field compared, each its cells ascending
   * @param {AbortSignal|null} [options.signal]
   * @param {() => boolean} [options.isCurrent]
   * @returns {Promise<{sets: Array<{name: string, genes: string[], controlGenes: string[], constantGenes: string[],
   *   pages: Array<{pageId: string, pageName: string, scores: Float32Array, cellIndices: Uint32Array, statistics: Object}>}>}|null>}
   */
  async signatureOfScores(options) {
    const { sets, groups, signal = null } = options;
    const isCurrent = requireCurrentPredicate(options.isCurrent, 'Gene signature');
    if (!Array.isArray(sets) || sets.length === 0 || sets.some(set => typeof set?.name !== 'string' || !Number.isSafeInteger(set.scores?.length))) {
      throw new ContractError('signature-scores', 'Gene signature reads one score a cell of each of its sets');
    }
    if (!Array.isArray(groups) || groups.length === 0 || groups.some(group => typeof group?.pageId !== 'string' || typeof group.pageName !== 'string' ||
      group.pageName.length === 0 || !(group.cellIndices instanceof Uint32Array)) || new Set(groups.map(group => group.pageId)).size !== groups.length) {
      throw new ContractError('signature-groups', 'Gene signature groups must each have a distinct id, a name and their cells');
    }
    // One slice over every group: many small groups hold the thread as one large one would.
    const pause = createSlicedYield();
    const out = [];
    for (const set of sets) {
      const pages = [];
      for (const { pageId, pageName, cellIndices } of groups) {
        const scores = await scoresAtCells(set.scores, cellIndices, pageName, pause);
        const statistics = await this._computeBasicStats(scores, signal, pause);
        if (!isCurrent()) return null;
        pages.push({ pageId, pageName, scores, cellIndices, statistics });
      }
      out.push({ name: set.name, genes: [...set.genes], controlGenes: [...set.controlGenes], constantGenes: [...set.constantGenes], pages });
    }
    return { sets: out };
  }

  /**
   * The statistics of signature scores (`signature-statistics.js`), the
   * median of a large page selected by an analysis worker from a
   * transferred copy of the finite scores.
   *
   * @param {ArrayLike<number>} values
   * @param {AbortSignal|null} signal - Cancels the worker selection
   * @param {() => (Promise<void>|undefined)} pause - The slice the caller's other values share
   */
  _computeBasicStats(values, signal, pause) {
    return basicStatistics(values, pause, async (finite, positions) => {
      if (finite.length < ORDER_STATISTICS_WORKER_MIN) {
        return finishStepsInSlices(selectSortedSteps(finite, positions), { yieldIfSliceSpent: pause, signal });
      }
      const computeManager = await this._getComputeManager();
      const { selected } = await computeManager.execute(
        OperationType.COMPUTE_ORDER_STATISTICS,
        { values: finite, positions },
        { transfer: true, signal }
      );
      return selected;
    });
  }
}

/**
 * Create a multi-variable analysis instance
 */
export function createMultiVariableAnalysis(dataLayer) {
  return new MultiVariableAnalysis(dataLayer);
}
