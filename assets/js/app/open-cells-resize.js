/**
 * @fileoverview The open cells of the dataset shown, grown or cut in place:
 * Apply with a larger or smaller share of the same method and seed (Open
 * data, Cells to open), and a progressive opening's steps toward the share
 * it was asked for.
 *
 * A subsample of the `uniform` or `blocks` method opens in priority order,
 * so a larger one with the same seed is the smaller one and more, and a
 * priority-ordered file opened whole is its prefixes and more
 * (`data/cell-identity.js`, `sharedOpenCells`). When the reader worker opens
 * the new cells (`AnnDataFileSource.reopenCells`, `resized`), nothing shown
 * is read again:
 *
 * 0. **Settle**: work on the open cells under way (a field, gene,
 *    embedding or vector field being loaded, an analysis run, outlier
 *    quantiles: `data/open-cells-work.js`) ends on them first; an analysis
 *    run's result arrives, and is marked stale once the cells change. From
 *    here until the commit, work about to start waits, then starts on the
 *    cells after it (a field picked meanwhile is loaded on them).
 * 1. **Read** (nothing on screen changes; Cancel, a newer change or a
 *    failure leaves the dataset as it was, the worker reopened at the
 *    earlier cells with their own request): the cells added -- rows
 *    `[from, to)` -- of every resident layout's positions, in the frame the
 *    cells are shown in, of every loaded obs field and every loaded gene
 *    (`loadCoordinateRows`, the loaders' `readRows`; the reader reads only
 *    what those rows need). Cutting reads nothing. Everything the commit
 *    needs is checked before it changes anything.
 * 2. **Commit**, synchronously, all or nothing: kept views are retired (made
 *    again from their record after; the renderer sizes them by the count),
 *    a selection under way is retired when cells are cut (it may name cells
 *    no longer open; growing keeps it), the dimension manager's layouts and
 *    the state's per-cell arrays grow or are cut
 *    (`DimensionManager.resizeCells`, `DataState.resizeOpenCells`), the
 *    runtime stage takes the new count, the viewer the new points with the
 *    camera where it was (`resizeLiveCells`), and the field shown, its
 *    filters, colors, centroids and highlights are made again from them.
 *    An embedding the added cells make unusable (a value that cannot be
 *    drawn) is let go, as an opening of those cells would refuse it; when it
 *    is the one shown, Apply shows the new cells as a new reading (a
 *    progressive opening stops at the cells open, and says why).
 * 3. **After**: the neighbor graph is read again on the new cells if it is
 *    shown, the vector field overlay likewise, outlier filters in use get
 *    their quantiles, the field shown is loaded again if it had to be
 *    released, analyses mark their results stale (their inputs changed),
 *    the notebook hears the cells now open, and the Dataset box the count.
 *    Then the surfaces of the view in focus are drawn again
 *    (`refreshView`: the legend, the Color by menus): the state colors the
 *    view and tells no control, so its legend counts the cells open now and
 *    names the field shown again before the resize ends, as `color.by`
 *    draws them.
 *
 * A new set of cells (another method or seed, or cells not first in the
 * open order) is shown as a new reading by the caller (`resize` answers
 * `{inPlace: false}`).
 *
 * Progressive opening (`grow`): a dataset whose reader opened a first view
 * smaller than the cells it was asked for (`cellSubset.growth`, decided in
 * the reader worker from the measured cost of reading) grows in place,
 * step by step, to them, in the background; each step is a sample of the
 * cells asked for, so every view, filter and analysis meanwhile is one. A
 * step waits for the work under way on the cells open now (step 0); Apply,
 * another dataset or a session's cells stop the growth. From its start until
 * the last step it is said in one place (`data/opening-rest.js`), where what
 * needs every cell waits for its end; one that failed is said there too, with
 * why, until the cells are read again.
 *
 * Every reading names its own cells (a cell subset request,
 * `cell-subset-policy.js`): a step, an Apply and the earlier cells read back
 * after a canceled one never take each other's.
 *
 * @module open-cells-resize
 */

import { requestOfOpenCells } from '../data/cell-subset-policy.js';
import { cellPriorityOf, requireCellPriority } from '../data/cell-priority.js';
import { EmbeddingLoadError } from '../data/data-mapping-candidates.js';
import { beginCellsChangeOnceSettled } from '../data/open-cells-work.js';
import { setOpeningGrowth } from '../data/opening-rest.js';
import { formatCount, formatCountOf } from '../utils/format-units.js';
import { cancel, isCancellation, onAbort, throwIfAborted } from '../utils/abort.js';
import { failureDetails, joinFailure, sayFailure } from '../utils/errors.js';
import { isChangedOnHost } from '../data/data-source.js';
import { untilGraphicsBack } from '../rendering/graphics-return.js';
import { genesRead } from './state/managers/field/genes-read.js';
import { resetRangesWords } from './state/managers/carried-choices.js';
import { beginViewsChange } from './state/managers/views-change.js';
import { fieldIdentity, isDatasetField, isModalityFeature } from './utils/field-identity.js';

/**
 * Where each open cell of `after` was open in `before` (the same cells in
 * another order): `order[j]` is the earlier position of open cell `j`.
 * Every cell open (`kept` null) is such a set too: a dataset opened whole
 * in its file's order, then asked for every cell in priority order (a
 * session saved after Apply grew a subsample back to every cell).
 */
export function reorderOf(before, after) {
  const n = after.n;
  if (before.n !== n || before.digest !== after.digest) throw Object.assign(new Error('The cells read again are not the cells shown.'), { code: 'resize-other-cells' });
  const originals = new Uint32Array(n);
  for (let j = 0; j < n; j++) originals[j] = after.originalAt(j);
  const earlier = before.openPositionsOf(originals);
  const order = new Uint32Array(n);
  for (let j = 0; j < n; j++) {
    if (earlier[j] < 0) throw Object.assign(new Error('The cells read again are not the cells shown.'), { code: 'resize-other-cells' });
    order[j] = earlier[j];
  }
  return order;
}

/**
 * Check every added row read against the cells added, before the commit
 * changes anything (`resizeCells`, `resizeOpenCells` and the loaders would
 * refuse a wrong length half way). @private
 */
function requireAddedRows(read, added, dimensionOf) {
  for (const [layoutKey, { positions }] of read.positions) {
    const want = added * dimensionOf(layoutKey);
    if (!(positions instanceof Float32Array) || positions.length !== want) {
      throw Object.assign(new RangeError(`The cells added to embedding "${layoutKey}" hold ${formatCountOf(positions?.length ?? 0, 'value')}, not ${formatCount(want)}.`), { code: 'resize-embedding-length' });
    }
  }
  for (const [label, rows] of [['field', read.obs], ['gene', read.genes]]) {
    for (const [key, row] of rows) {
      const array = row.codes ?? row.values;
      if (!ArrayBuffer.isView(array) || array.length !== added) {
        throw Object.assign(new RangeError(`The cells added to ${label} "${key}" hold ${formatCountOf(array?.length ?? 0, 'value')}, not ${formatCount(added)}.`), { code: 'resize-values-length' });
      }
    }
  }
}

/**
 * @param {{
 *   state: object,
 *   viewer: object,
 *   runtime: {
 *     readPositionRows: (options: {path: string, dimension: number, rows: [number, number], signal: AbortSignal|null}) => Promise<{positions: Float32Array, bounds: Object|null, unplacedCount: number, unplacedNames: string[]}>,
 *     loadGeneration: (options: {expectedIdentityId: string, signal: AbortSignal|null}) => Promise<Object>,
 *     stage: () => object|null,
 *     adoptStage: (stage: object) => void,
 *     retireKeptViews: () => void,
 *     retireSelections: () => void,
 *     keptViews: {capture: () => object, restore: (record: object) => Promise<string[]>}|null,
 *     connectivity: {getConnectivityGraph: () => {summary: Object|null, url: string|null}, replaceConnectivityGraph: (graph: Object) => void, retireGraphKeepingChoices: () => void, loadSummary: (url: string, signal: AbortSignal|null) => Promise<Object>},
 *     invalidateAnalysisData: () => void,
 *     loadMappingCandidates: (signal: AbortSignal|null) => Promise<Object>,
 *     completeMappingCandidates: () => void,
 *     adoptMetadata: (metadata: Object) => void,
 *     afterResize: () => Promise<void>,
 *     refreshView: () => void,
 *   },
 *   notify?: (text: string, options?: {level?: 'info'|'warning', action?: {label: string, run: () => void}, details?: string}) => void,
 *   onProgress?: (progress: {cells: number, target: number, chunked: boolean}|null) => void,
 * }} options
 */
export function createOpenCellsResize({ state, viewer, runtime, notify = () => {}, onProgress = () => {} }) {
  let tail = Promise.resolve();
  let growth = null;

  /** Run `work` after every resize before it (one at a time). */
  function serialized(work) {
    const run = tail.then(work, work);
    tail = run.catch(() => {});
    return run;
  }

  /**
   * The added rows of every resident layout and loaded field, read for
   * cells `[from, to)`. A layout whose added rows hold a value that cannot
   * be drawn is `unusable` (its reason), as an opening of those cells would
   * find it. @private
   */
  async function readAddedRows(from, to, signal) {
    const rows = [from, to];
    const dimensionManager = state.getDimensionManager();
    const positions = new Map();
    const unusable = new Map();
    const obs = new Map();
    const genes = new Map();
    const reads = [];
    for (const { layoutKey, dimension, path } of dimensionManager.residentLayouts()) {
      if (path === null) continue;
      reads.push(runtime.readPositionRows({ path, dimension, rows, signal }).then(
        payload => {
          const { positions: added, bounds, unplacedCount, unplacedNames } = payload;
          positions.set(layoutKey, { positions: added, bounds, unplacedCount, unplacedNames });
        },
        error => {
          if (!(error instanceof EmbeddingLoadError)) throw error;
          unusable.set(layoutKey, error.reason);
        }
      ));
    }
    const obsFields = state.obsData?.fields ?? [];
    obsFields.forEach((field, index) => {
      if (field?._isUserDefined === true || field?.loaded !== true) return;
      const key = fieldIdentity(field);
      // Codes are read under the categories the file names (its dictionary,
      // or the ones a text column's first load found), never the names
      // shown (a category may have been renamed).
      const descriptor = state._obsFieldDescriptors?.[index] ?? null;
      const categories = field.kind !== 'category'
        ? null
        : Array.isArray(descriptor?.categories) ? descriptor.categories : state._fieldDataCache.get(key)?.categories ?? null;
      const loaderField = descriptor ?? field;
      reads.push(state.fieldLoader.readRows(loaderField, rows, { signal, categories }).then(result => {
        // A text column's added cells may hold labels it had not shown: its
        // grown categories come with them (`category-growth.js`).
        obs.set(key, result.kind === 'category'
          ? { codes: result.codes, ...(Array.isArray(result.categories) ? { categories: result.categories, palette: result.palette } : {}) }
          : { values: result.values });
      }));
    });
    genesRead(state.varData).forEach(({ field, index }) => {
      if (field?.loaded !== true) return;
      const key = fieldIdentity(field);
      if (isModalityFeature(field)) {
        reads.push(state.readingOfFeature(field)
          .then(({ loader, descriptor }) => loader.readRows(descriptor, rows, { signal }))
          .then(values => genes.set(key, { values })));
        return;
      }
      if (!isDatasetField(field) || state.varFieldLoader === null) return;
      const descriptor = state._varFieldDescriptors?.[index] ?? field;
      reads.push(state.varFieldLoader.readRows(descriptor, rows, { signal }).then(values => genes.set(key, { values })));
    });
    await Promise.all(reads);
    return { positions, unusable, obs, genes };
  }

  /**
   * Read the open dataset again with the cells `cellSubset` asks for, in
   * place when they are the open ones grown or cut (module doc).
   *
   * @param {{annData: object, cellSubset: Object, signal?: AbortSignal|null, quiet?: boolean, step?: string, growing?: boolean, capacity?: number|null}} options
   *   `growing`: a progressive opening's step, which must grow in place;
   *   `capacity`: the cells its growth reaches (the GPU stores are made for them once)
   * @returns {Promise<{inPlace: boolean, from?: number, to?: number}>}
   */
  async function resizeOnce({ annData, cellSubset, signal = null, quiet = false, step = undefined, growing = false, capacity = null }) {
    const stage = runtime.stage();
    if (stage === null || stage.runtimeKind !== 'dataset') throw Object.assign(new Error('No dataset is shown to read again.'), { code: 'resize-no-dataset' });
    // Step 0: the work under way on the open cells ends on them (a session
    // being saved, an export: `useOpenCells`); from here until the commit,
    // work about to start waits for it.
    const end = await beginCellsChangeOnceSettled(signal);
    // From the commit until its coloring, its edges and the kept views are back, a view is not whole.
    let endViewsChange = () => {};
    const committing = () => { endViewsChange = beginViewsChange(); };
    try {
      let change;
      try {
        change = await readAndCommit({ stage, annData, cellSubset, signal, quiet, step, growing, capacity, committing });
      } finally {
        end();
      }
      if (change.inPlace !== true) return change;
      return await finish(change, signal, endViewsChange);
    } finally {
      endViewsChange();
    }
  }

  /** Steps 1 and 2 (module doc); `committing` is called as step 2 begins. @private */
  async function readAndCommit({ stage, annData, cellSubset, signal, quiet, step, growing, capacity, committing }) {
    // The earlier cells, read back when this reading does not land: their
    // own request, never the caller's.
    const previous = requestOfOpenCells(annData.getCellSubset());
    const restore = () => annData.reopenCells({ cellSubset: previous, quiet: true }).catch(restoreFailure => {
      // Stopped (the page left, the dataset closed), it has nothing to put back.
      if (!isCancellation(restoreFailure)) console.error('[OpenCellsResize] The cells open before could not be read again:', restoreFailure);
    });
    const before = annData.getCellIdentity();
    const { metadata, resized, reordered } = await annData.reopenCells({ cellSubset, signal, quiet, ...(step === undefined ? {} : { step }) });
    if (reordered === true) return reorder({ stage, annData, metadata, before, signal, restore, committing });
    if (resized === null) {
      // Other cells: shown as a new reading by the caller; a progressive
      // opening's step must grow what is shown.
      if (!growing) return { inPlace: false };
      await restore();
      throw Object.assign(new Error('A progressive opening step read other cells than the ones shown and more.'), { code: 'resize-step-other-cells' });
    }
    const { from, to } = resized;
    const started = performance.now();
    const dimensionManager = state.getDimensionManager();
    const liveLayout = state.getViewLayoutKey('live');
    let read;
    let generation;
    let candidates;
    let identity;
    let priority;
    // The live map's positions, made before the commit: the order its cells
    // are drawn in is made of them.
    const made = new Map();
    try {
      if (from !== state.pointCount) {
        throw Object.assign(new Error(`The dataset shows ${formatCountOf(state.pointCount, 'cell')}, not the ${formatCount(from)} its reader grew from.`), { code: 'resize-state-count' });
      }
      priority = requireCellPriority(cellPriorityOf(annData.getCellSubset()), to);
      [read, generation, candidates] = await Promise.all([
        to > from
          ? readAddedRows(from, to, signal)
          : { positions: new Map(), unusable: new Map(), obs: new Map(), genes: new Map() },
        runtime.loadGeneration({ expectedIdentityId: stage.generation.identity.id, signal }),
        runtime.loadMappingCandidates(signal),
      ]);
      await untilGraphicsBack(signal);
      throwIfAborted(signal);
      // Everything the commit needs, checked before it changes anything.
      identity = annData.getCellIdentity();
      if (identity?.n !== to) throw Object.assign(new Error(`The reader opened ${formatCountOf(identity?.n ?? 0, 'cell')}, not the ${formatCount(to)} it grew to.`), { code: 'resize-reader-count' });
      if (read.unusable.has(liveLayout)) {
        const why = `the embedding shown, "${liveLayout}", ${read.unusable.get(liveLayout)} among the cells added`;
        // An opening of these cells refuses that embedding and shows
        // another: Apply shows them as a new reading.
        if (!growing) return { inPlace: false };
        throw Object.assign(new Error(why), { code: 'resize-views-refused' });
      }
      // With no layout shown, the cells have no positions to resize.
      const held = liveLayout === null || (to > from
        ? read.positions.has(liveLayout)
        : dimensionManager.residentLayouts().some(layout => layout.layoutKey === liveLayout));
      if (!held) throw Object.assign(new Error(`The live view's embedding "${liveLayout}" is not loaded.`), { code: 'resize-layout-not-loaded' });
      requireAddedRows(read, to - from, layoutKey => dimensionManager.getLayout(layoutKey).dimension);
      if (liveLayout !== null) {
        await putInDrawOrder(liveLayout, dimensionManager.resizedPositions(liveLayout, to, read.positions.get(liveLayout) ?? null), priority, signal, made);
      }
    } catch (error) {
      // The dataset on screen stays: its reader opens its cells again (what
      // they share is carried, nothing is fetched).
      await restore();
      throw error;
    }
    const readMs = performance.now() - started;

    // Step 2, the commit: one synchronous step.
    const committedAt = performance.now();
    committing();
    const keptViews = viewer.hasSnapshots() && runtime.keptViews !== null ? runtime.keptViews.capture() : null;
    if (viewer.hasSnapshots()) runtime.retireKeptViews();
    // A selection under way names cells of the earlier count: growing keeps
    // every one of them open, cutting may not.
    if (to < from) runtime.retireSelections();
    const graph = runtime.connectivity.getConnectivityGraph();
    // The graph is of the earlier cells: the viewer drops it with them, and
    // so does the page, here, before anything of the commit asks for edges
    // (the person's choices stay; the graph is read again in step 3).
    runtime.connectivity.retireGraphKeepingChoices();
    viewer.resetVectorFieldOverlay?.();
    const layouts = dimensionManager.resizeCells(to, read.positions, made);
    const positions = liveLayout === null ? null : layouts.get(liveLayout);
    const outcome = state.resizeOpenCells({
      n: to,
      identity,
      priority,
      positions,
      obs: read.obs,
      var: read.genes,
    });
    // The loaders check every read against the open cells: the same
    // loaders (the same routes, the same mapping) for the new count.
    const fieldLoader = state.fieldLoader.resized(to);
    const varFieldLoader = state.varFieldLoader === null ? null : state.varFieldLoader.resized(to);
    state.setFieldLoader(fieldLoader);
    state.setVarFieldLoader(varFieldLoader);
    state.resizeFeatureLists(to);
    runtime.adoptStage(Object.freeze({
      ...stage,
      generation,
      positions,
      cellIdentity: identity,
      cellPriority: state.cellPriority,
      fieldLoader: stage.fieldLoader === null ? null : stage.fieldLoader.resized(to),
      varFieldLoader: stage.varFieldLoader === null ? null : stage.varFieldLoader.resized(to),
    }));
    runtime.invalidateAnalysisData();
    state.publishResizedCells({ layoutKey: liveLayout, from, capacity });
    // The data mapping's choices, listed at the cells open now, then
    // completed with what the matrices' values tell (off this path).
    state.adoptMappingCandidates(candidates);
    runtime.completeMappingCandidates();
    runtime.adoptMetadata(metadata);
    const commitMs = performance.now() - committedAt;
    // Not a measure of what showing a cell costs on an opening
    // (`data/opening-cost.js`): the GPU keeps the cells kept and takes only
    // those added, while their colors and filters are made again for every
    // open cell.
    console.log(`[OpenCellsResize] ${formatCount(from)} → ${formatCountOf(to, 'cell')} in place: read ${readMs.toFixed(0)} ms, shown ${commitMs.toFixed(0)} ms`);
    return { inPlace: true, from, to, readMs, commitMs, outcome, graph, keptViews, unusable: read.unusable };
  }

  /**
   * Wait for the order the live map's cells are drawn in once they are the
   * ones at `positions`, and keep those for the commit (`made`): the commit
   * shows the cells in it at once. @private
   */
  async function putInDrawOrder(layoutKey, positions, priority, signal, made) {
    await viewer.prepareDrawOrder(positions, state.getDimensionManager().getLayout(layoutKey).dimension, priority);
    await untilGraphicsBack(signal);
    throwIfAborted(signal);
    made.set(layoutKey, positions);
  }

  /**
   * The same cells in another order (a subsample grown from few chunks put
   * in priority order, `progressive-open.js`): nothing is read; every
   * per-cell array moves with its cell (`DimensionManager.reorderCells`,
   * `DataState.reorderOpenCells`), checked whole first. @private
   */
  async function reorder({ stage, annData, metadata, before, signal, restore, committing }) {
    const started = performance.now();
    const dimensionManager = state.getDimensionManager();
    const liveLayout = state.getViewLayoutKey('live');
    const n = state.pointCount;
    let identity;
    let priority;
    let order;
    let generation;
    let candidates;
    // As in a resize.
    const made = new Map();
    try {
      [generation, candidates] = await Promise.all([
        runtime.loadGeneration({ expectedIdentityId: stage.generation.identity.id, signal }),
        runtime.loadMappingCandidates(signal),
      ]);
      await untilGraphicsBack(signal);
      throwIfAborted(signal);
      identity = annData.getCellIdentity();
      if (identity?.n !== n || before?.n !== n) throw Object.assign(new Error(`The reader reopened ${formatCountOf(identity?.n ?? 0, 'cell')}, and ${formatCount(n)} are shown.`), { code: 'resize-reopened-count' });
      priority = requireCellPriority(cellPriorityOf(annData.getCellSubset()), n);
      order = reorderOf(before, identity);
      if (liveLayout !== null && !dimensionManager.residentLayouts().some(layout => layout.layoutKey === liveLayout)) {
        throw Object.assign(new Error(`The live view's embedding "${liveLayout}" is not loaded.`), { code: 'resize-layout-not-loaded' });
      }
      if (liveLayout !== null) await putInDrawOrder(liveLayout, dimensionManager.reorderedPositions(liveLayout, order), priority, signal, made);
    } catch (error) {
      await restore();
      throw error;
    }
    const readMs = performance.now() - started;
    const committedAt = performance.now();
    committing();
    const keptViews = viewer.hasSnapshots() && runtime.keptViews !== null ? runtime.keptViews.capture() : null;
    if (viewer.hasSnapshots()) runtime.retireKeptViews();
    // A selection under way names cells at their earlier positions.
    runtime.retireSelections();
    const graph = runtime.connectivity.getConnectivityGraph();
    // As in a resize: the graph goes with the cells' earlier order.
    runtime.connectivity.retireGraphKeepingChoices();
    viewer.resetVectorFieldOverlay?.();
    const reordered = dimensionManager.reorderCells(order, made);
    const positions = liveLayout === null ? null : reordered.get(liveLayout);
    const outcome = state.reorderOpenCells({ identity, priority, positions, order });
    runtime.adoptStage(Object.freeze({ ...stage, generation, positions, cellIdentity: identity, cellPriority: state.cellPriority }));
    runtime.invalidateAnalysisData();
    state.publishResizedCells({ layoutKey: liveLayout, from: n });
    state.adoptMappingCandidates(candidates);
    runtime.completeMappingCandidates();
    runtime.adoptMetadata(metadata);
    const commitMs = performance.now() - committedAt;
    console.log(`[OpenCellsResize] ${formatCountOf(n, 'cell')} put in priority order in place: ${commitMs.toFixed(0)} ms`);
    return { inPlace: true, from: n, to: n, readMs, commitMs, outcome, graph, keptViews, unusable: new Map() };
  }

  /** Step 3 (module doc); `endViewsChange` is called once the views show all they showed. @private */
  async function finish({ from, to, readMs, commitMs, outcome, graph, keptViews, unusable }, signal, endViewsChange) {
    const followUps = [];
    if (graph.url !== null) {
      followUps.push(runtime.connectivity.loadSummary(graph.url, signal).then(
        summary => runtime.connectivity.replaceConnectivityGraph({ summary, url: graph.url }),
        error => { if (!isCancellation(error)) notify(`${joinFailure(`The neighbor graph could not be read on the new cells`, sayFailure(error))}`, { level: 'warning', ...failureDetails(error) }); }
      ));
    }
    if (outcome.resumeActive !== null) followUps.push(resumeActiveField(outcome.resumeActive));
    // The vector field overlay draws the shown field again on the new cells
    // (`velocity-overlay-controls.js`); its load is work on the open cells
    // a next change waits for.
    state.emit('vectorFields:cells-changed');
    const refreshed = runtime.afterResize().catch(error => console.error('[OpenCellsResize] Refreshing after the resize failed:', error));
    if (keptViews !== null) {
      followUps.push(runtime.keptViews.restore(keptViews).then(lost => {
        for (const reason of lost ?? []) notify(`Not kept after the cells changed — ${reason}`);
      }));
    }
    await Promise.all([Promise.all(followUps).finally(endViewsChange), refreshed]).finally(() => runtime.refreshView());
    for (const [layoutKey, reason] of unusable) {
      notify(`The embedding "${layoutKey}" ${reason} among the cells added: it cannot be shown on the cells open now.`);
    }
    const said = describeOutcome(outcome);
    if (said !== '') notify(said);
    return { inPlace: true, from, to, readMs, commitMs };
  }

  /** Load the field shown again (it was released by the resize) and show it. @private */
  async function resumeActiveField({ source, index }) {
    try {
      if (source === 'var') {
        await state.ensureVarFieldLoaded(index);
        if (state.activeFieldSource === null) state.setActiveVarField(index);
      } else {
        await state.ensureFieldLoaded(index);
        if (state.activeFieldSource === null) state.setActiveField(index);
      }
    } catch (error) {
      if (!isCancellation(error)) notify(`${joinFailure(`The field shown could not be read on the new cells`, sayFailure(error))}`, { level: 'warning', ...failureDetails(error) });
    }
  }

  /** Stop a progressive opening's growth under way. */
  function stopGrowth() {
    if (growth === null) return;
    cancel(growth.controller, 'superseded', 'The open cells were changed.');
    growthEnded();
  }

  /** The growth is over: `stopped`, why it ended before the cells asked for were open. @private */
  function growthEnded(stopped = null) {
    growth = null;
    setOpeningGrowth(stopped);
    onProgress(null);
  }

  /**
   * Grow a progressive opening to the cells asked for (`cellSubset.growth`
   * of its reader: the counts of its steps, the request of the last and the
   * request of the others), in the background, one step after another;
   * `signal` (the dataset's publication) stops it.
   *
   * @param {object} annData
   * @param {AbortSignal} signal
   */
  function grow(annData, signal) {
    const plan = annData.getCellSubset()?.growth ?? null;
    if (plan === null) return Promise.resolve();
    stopGrowth();
    const controller = new AbortController();
    const stop = AbortSignal.any([signal, controller.signal]);
    growth = { controller };
    setOpeningGrowth({ to: plan.target, stopped: null });
    // A step's request: the cells of the first k of priority order, or,
    // grown from few chunks, the cells of the chunks that hold the first k
    // of chunk order (then put in priority order: `plan.final`).
    const requestOf = k => (plan.chunked
      ? { ...plan.step, chunks: { ...plan.step.chunks, cells: k } }
      : k === plan.target ? plan.final : { ...plan.step, k });
    const run = (async () => {
      for (const k of plan.steps) {
        if (stop.aborted) return;
        if (k <= state.pointCount) continue;
        onProgress({ cells: state.pointCount, target: plan.target, chunked: plan.chunked === true });
        await serialized(() => {
          if (stop.aborted) return null;
          return resizeOnce({
            annData,
            cellSubset: requestOf(k),
            signal: stop,
            quiet: true,
            step: `Reading more cells: ${formatCount(k)} of ${formatCount(plan.target)}`,
            growing: true,
            // The GPU stores are made once for the cells the growth reaches.
            capacity: plan.target,
          });
        });
      }
      if (plan.chunked && !stop.aborted) {
        onProgress({ cells: state.pointCount, target: plan.target, chunked: true });
        await serialized(() => (stop.aborted ? null : resizeOnce({
          annData,
          cellSubset: plan.final,
          signal: stop,
          quiet: true,
          step: `Putting the ${formatCountOf(plan.target, 'cell')} in their order`,
          growing: true,
        })));
      }
    })();
    return run.then(
      () => {
        if (growth?.controller === controller) growthEnded();
      },
      error => {
        const failed = !isCancellation(error) && !stop.aborted;
        const why = failed ? sayFailure(error).replace(/\.$/, '') : null;
        if (growth?.controller === controller) {
          growthEnded(failed ? { to: plan.target, stopped: `${why}.` } : null);
          // Said until the cells are read again, or another dataset is open.
          if (failed) onAbort(signal, () => { if (growth === null) setOpeningGrowth(null); });
        }
        if (failed) {
          console.error('[OpenCellsResize] Progressive opening stopped:', error);
          // The view is left incomplete: a warning, with the way to go on.
          // A store changed on its host gives the same answer however often it is asked.
          notify(`Reading the rest of the cells stopped: ${why}. ${formatCountOf(state.pointCount, 'cell')} are open.`, {
            level: 'warning',
            ...failureDetails(error),
            ...(isChangedOnHost(error) ? {} : { action: { label: 'Read the rest', run: () => void grow(annData, signal) } }),
          });
        }
      }
    );
  }

  return Object.freeze({
    /**
     * Read the open dataset again with the cells `cellSubset` asks for: in
     * place when they are the open ones grown or cut, one resize at a time;
     * a progressive opening's growth stops first.
     *
     * @param {{annData: object, cellSubset: Object, signal?: AbortSignal|null}} options
     */
    async resize({ annData, cellSubset, signal = null }) {
      stopGrowth();
      const resized = await serialized(() => resizeOnce({ annData, cellSubset, signal }));
      // The cells open are those asked for now, whatever stopped an earlier growth.
      if (resized.inPlace === true && growth === null) setOpeningGrowth(null);
      return resized;
    },
    grow,
    /** Whether a progressive opening is growing. */
    get growing() {
      return growth !== null;
    },
  });
}

/**
 * What a resize could not keep as it was, in sentences, or ''.
 *
 * @param {{extended: string[], resetRanges: string[], resetFilters?: string[]}} outcome
 * @returns {string}
 */
export function describeOutcome({ resetRanges, resetFilters = [], extended }) {
  const parts = [];
  if (resetRanges.length > 0) {
    parts.push(resetRangesWords(resetRanges));
  }
  if (resetFilters.length > 0) {
    parts.push(`The filter of ${resetFilters.map(key => `"${key}"`).join(', ')} could not be kept on the cells added and shows every category again.`);
  }
  if (extended.length > 0) {
    parts.push(`The cells added hold categories ${extended.map(key => `"${key}"`).join(', ')} had not shown: shown beside the others, which keep their colors.`);
  }
  return parts.join(' ');
}
