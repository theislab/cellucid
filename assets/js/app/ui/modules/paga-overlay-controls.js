/**
 * @fileoverview The PAGA graph's controls (Visualization, after Vector
 * field) and what they draw: which PAGA results the dataset has, the one
 * shown, and each view's plan of it (`rendering/overlays/paga/paga-plan.js`)
 * handed to the viewer.
 *
 * **Sources.** Every graph of groups the dataset has, each by its `uns`
 * key: the file's own (`reader/compute-reads.js` `listAbstractions`, listed
 * once when the dataset is staged, `app/dataset/publication.js`) and every
 * computed PAGA mounted now (the `computed` domain's value: a result with
 * an `uns.abstraction` element), read with that result's own sizes key. The
 * block is hidden while there is none. The result select lists them by key
 * and groups ("paga · clusters") after Automatic (its empty value: the
 * first listed), and shows only with two or more. Both lists are known the
 * moment a dataset is shown and after every mount, so a restore finds the
 * value it sets among the choices; Automatic is always one, so a state
 * saved before any PAGA existed restores while one is still mounted (a move
 * mounts both its states' results before it settles). A choice whose result
 * left falls back to Automatic.
 *
 * **What is drawn.** Only a PAGA whose groups are still the categories it
 * was computed on (`paga-record.js` `pagaAligned`, the apply's rule): one
 * that is not draws nothing, and the status line says why. One computed by a
 * field of the person's own is drawn by that field while it says the same of
 * the cells, under the names it and its categories have now
 * (`app/compute/own-groups.js`). Its nodes sit
 * at its groups' centroids in the embedding each view shows, computed by
 * the one function the centroid labels use, over the cells it was computed
 * on (every open cell, or its scope's), sliced so no task holds the main
 * thread; its colors are the groups field's legend's; a group a view hides
 * every one of those cells of is drawn hollow, counted from the view's own
 * visibility.
 * The settings are page-wide: every view draws its own plan with them.
 *
 * **When.** A plan is made again when the setting, the source, the
 * computed results, a view's embedding, the views, the groups field's
 * categories or colors, or the visibility change. Reads are kept until the
 * dataset or its results change; centroids and each view's counts while
 * the arrays they are made from stay, and the counts until the visibility
 * changes (`createPagaPlacements`), so a slider moved makes no read and no
 * pass over the cells, and nothing kept holds an array of the cells the
 * memory model lets go. The newest draw owns the outcome: one superseded
 * ends without touching anything.
 *
 * **The settings are the person's.** The switch, the result, the edges and
 * the sliders are settings (the `settings` domain records them), so only
 * the person, an agent, a restore or a computation's Show when done changes
 * them. A source that cannot be read, and a draw the viewer could not make
 * (`setPagaOverlayFailureHandler`), draw nothing and say why on the status
 * line and in a notice; the switch stays on, as it is set (a draw that did
 * not happen is no step). That failure holds until a control of the graph
 * or the results change, which try again: what only moves the graph (a view,
 * the coloring, the visible cells) does not, so one failure is said once.
 *
 * **Figures.** A figure draws the plans the screen draws: `planFor(viewId)`
 * answers a view's plan as it was handed to the viewer, once the draw under
 * way or asked for has ended, with what names it (the result and its groups'
 * categories), so a figure exported right after a setting changed draws the
 * graph the screen draws with that setting.
 *
 * @module ui/modules/paga-overlay-controls
 */

import { notices } from '../../../utils/notices.js';
import { awaitWithSignal, cancel, isCancellation, onAbort } from '../../../utils/abort.js';
import { failureDetails, joinFailure, sayFailure } from '../../../utils/errors.js';
import { formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';
import { categoricalStorageForCodes } from '../../../data/categorical-storage-contract.js';
import { presentedRef } from '../../../data/anndata/element-slots.js';
import { computeCentroidsForDimensionInSlices } from '../../registries/user-defined-fields/centroids.js';
import { tallyByCodeInSlices } from '../../state/managers/field/summary.js';
import { beginViewsChange } from '../../state/managers/views-change.js';
import { PAGA_DEFAULT_STYLE, planPagaGraph } from '../../../rendering/overlays/paga/paga-plan.js';
import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { ownFieldOf } from '../../compute/candidates.js';
import { clustersOf, showsGroupsRead } from '../../compute/clusters-read.js';
import { elementKey } from '../../compute/computed-value.js';
import { noEmbeddingTo } from '../../compute/no-embedding.js';
import { coalesceToFrame, createDetailedStatusLine } from '../components/controls.js';
import { formatDecimal, formatMultiplier } from '../components/display-format.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { defineControlReadout } from '../../utils/control-readout.js';

/**
 * Main-thread time one slice of a pass over the cells (a centroid pass, a
 * count of the cells a view shows) takes before it yields: well inside a
 * 50 ms task, so input and frames run between slices (the slice a category
 * field's activation takes).
 */
const CELL_PASS_SLICE_MS = 8;

/** The structures of a computed PAGA's elements (`app/compute/structures.js`). */
const RECORD_STRUCTURE = 'uns.abstraction';
const SIZES_STRUCTURE = 'uns.sizes';

/** Each slider: its input, how its position becomes the style's value, and its readout. */
const SLIDERS = Object.freeze([
  { id: 'paga-overlay-threshold', style: 'threshold', read: raw => raw, format: value => formatDecimal(value, 2) },
  { id: 'paga-overlay-node-size', style: 'nodeSize', read: raw => raw, format: value => formatMultiplier(value, 2) },
  { id: 'paga-overlay-edge-width', style: 'edgeWidth', read: raw => raw, format: value => formatMultiplier(value, 2) },
  { id: 'paga-overlay-opacity', style: 'opacity', read: raw => raw / 100, format: value => formatPercent(value * 100) },
].map(slider => Object.freeze(slider)));

/** What the Edges select draws, by its value: the record's member that holds them. */
const EDGE_MEMBERS = Object.freeze({ connectivities: 'connectivities', tree: 'tree', transitions: 'transitions' });

/**
 * One graph of groups the dataset has, as the controls offer it.
 *
 * @typedef {Readonly<{
 *   value: string, key: string, modality: string|null, groups: string|null,
 *   sizes: string|null, result: string|null, own: {result: Object, role: string, ran: ReadonlyArray<string>}|null,
 *   clusters: import('../../compute/computed-value.js').ClustersNote|undefined
 * }>} PagaSource - `own`: a computed one by a field of the person's own, by the input that read it, with what its
 *   categories were called at the run; null for one by a column of the dataset. `clusters`: of a computed one by a
 *   column of numbered clusters, which they were
 */

/**
 * The graphs of groups the dataset has, in the order they are offered: the
 * file's own (`listAbstractions`' entries), then each computed PAGA the
 * `computed` value mounts, with its own sizes key; a computed one under a
 * key the listing holds (a copy's own result) is that one. Each by its
 * value: `elementKey` of its `uns` element.
 *
 * @param {ReadonlyArray<{key: string, modality: string|null, groups: string|null}>} stored
 * @param {{results: ReadonlyArray<any>}|null} computed - The computed value (`app/compute/computed-value.js`)
 * @param {(id: string) => string|null} [ownNameOf] - What a field of the person's own is called now; null for one not shown
 * @returns {PagaSource[]}
 */
export function pagaSources(stored, computed, ownNameOf = () => null) {
  const byValue = new Map();
  for (const entry of stored) {
    const value = elementKey({ slot: 'uns', key: entry.key, modality: entry.modality });
    byValue.set(value, Object.freeze({ value, key: entry.key, modality: entry.modality, groups: entry.groups, sizes: null, result: null, own: null, clusters: undefined }));
  }
  for (const result of computed?.results ?? []) {
    for (const element of result.elements) {
      if (element.structure !== RECORD_STRUCTURE) continue;
      const modality = element.modality ?? null;
      const sizes = result.elements.find(each => each.structure === SIZES_STRUCTURE && (each.modality ?? null) === modality) ?? null;
      const value = elementKey({ slot: 'uns', key: element.key, modality });
      const groups = typeof element.about?.groups === 'string' ? element.about.groups : null;
      const role = Object.keys(result.own ?? {}).find(each => result.recipe.inputs.find(input => input.role === each).key === groups);
      const own = role === undefined ? null : result.own[role];
      byValue.set(value, Object.freeze({
        value,
        key: element.key,
        modality,
        groups: own === null || own.field === null ? groups : ownNameOf(own.field) ?? groups,
        sizes: sizes === null ? null : sizes.key,
        result: result.id,
        own: own === null ? null : Object.freeze({ result, role, ran: own.categories }),
        clusters: clustersOf(result, groups),
      }));
    }
  }
  return [...byValue.values()];
}

/** A source's `uns` key, a modality's after its name: "paga", "rna:paga". */
function pagaSourceName(source) {
  return source.modality === null ? source.key : `${source.modality}:${source.key}`;
}

/** How a source is named in the select: "paga · clusters", a modality's "rna:paga · leiden". */
export function pagaSourceLabel(source) {
  const name = pagaSourceName(source);
  return source.groups === null ? name : `${name} · ${source.groups}`;
}

/**
 * The graph a view draws, as a figure reads it (`planFor`): the view's plan,
 * the result's name ("paga", "rna:paga"), the obs key its groups are the
 * categories of, and those categories, the plan's groups in order.
 *
 * @typedef {Readonly<{
 *   plan: import('../../../rendering/overlays/paga/paga-plan.js').PagaPlan,
 *   name: string, groups: string, categories: ReadonlyArray<string|number|boolean>
 * }>} ShownPagaGraph
 */

/**
 * What each view's graph is placed and drawn with, kept so a setting moved
 * makes no pass over the cells, and each pass made in slices of `sliceMs`
 * so no task holds the main thread:
 *
 * - the groups field's codes over the cells the PAGA was computed on
 *   (`codesOver`): the field's own for every open cell; for a scope, a copy
 *   in which every cell outside it holds the code of no category;
 * - each group's centroid in an embedding (`centroidsOf`), by the one
 *   function the centroid labels use, its category the group's index;
 * - each group's cells a view shows (`visibleCountsOf`): the codes' counts
 *   over the cells whose visibility byte (`rendering/alpha-visibility.js`:
 *   0 or 1) is 1, the sum the legend's visible counts are. They hold until
 *   the visibility changes (`visibilityChanged`): the viewer writes a
 *   view's visibility in place, so the array alone does not say its bytes
 *   changed, and the page says when (`visibility:changed`). A count under
 *   way then is stopped, since what it counts is gone.
 *
 * Each is kept by the arrays it is made from, weakly, and holds none of
 * them: an embedding the memory model lets go (`data/dimension-manager.js`
 * `trimUnshown`), a view closed, and codes released or replaced take what
 * was made from them along, so what stays is a few numbers a group. The
 * scoped copy, the one array a cell made here, is let go whenever nothing
 * is drawn (`letGo`). A draw that stops waiting (a newer one supersedes it)
 * leaves the pass under way to the draw after it.
 *
 * @param {{sliceMs: number, yieldToMacrotask: () => Promise<void>}} slicing
 */
export function createPagaPlacements(slicing) {
  /** The scoped copy of each codes array, for the scope's open rows it was made over. @type {WeakMap<object, {rows: Int32Array, scoped: any}>} */
  let scopedCodes = new WeakMap();
  /** @type {WeakMap<Float32Array, WeakMap<object, {groups: number, centroids: Promise<Array<object>>}>>} */
  let centroids = new WeakMap();
  /** @type {WeakMap<Uint8Array, WeakMap<object, {groups: number, epoch: number, counts: Promise<Float64Array>}>>} */
  let counts = new WeakMap();
  /** The visibility changes heard: counts made before the last one are stale. */
  let epoch = 0;
  /** The counts under way, each stopped when the visibility changes. @type {Set<AbortController>} */
  const counting = new Set();

  /** The entries of `outer` made from `array`. */
  function madeFrom(outer, array) {
    let inner = outer.get(array);
    if (inner === undefined) {
      inner = new WeakMap();
      outer.set(array, inner);
    }
    return inner;
  }

  /**
   * A pass begun on a later macrotask: passes asked for one after another
   * (each view's, in one draw) never share a task, so no task holds more
   * than one slice however many views there are.
   */
  async function onItsOwnTask(pass) {
    await slicing.yieldToMacrotask();
    return pass();
  }

  function stopCounting() {
    for (const controller of counting) cancel(controller, 'superseded', 'The cells the views show changed.');
    counting.clear();
  }

  return Object.freeze({
    /**
     * @param {Uint8Array|Uint16Array|Uint32Array} codes - The groups field's codes
     * @param {Int32Array|null} rows - The scope's open positions, -1 for a cell not open; null for every open cell
     */
    codesOver(codes, rows) {
      if (rows === null) return codes;
      const kept = scopedCodes.get(codes);
      if (kept !== undefined && kept.rows === rows) return kept.scoped;
      const { missingValue } = categoricalStorageForCodes(codes, 'A PAGA scope\'s codes');
      const scoped = new /** @type {any} */ (codes.constructor)(codes.length).fill(missingValue);
      for (const row of rows) if (row >= 0) scoped[row] = codes[row];
      scopedCodes.set(codes, { rows, scoped });
      return scoped;
    },

    /** Whether the centroids of `codes`' groups in `positions` are made, or being made. */
    hasCentroids(codes, positions, groups) {
      return centroids.get(positions)?.get(codes)?.groups === groups;
    },

    /**
     * @param {Uint8Array|Uint16Array|Uint32Array} codes - `codesOver`'s
     * @param {Float32Array} positions - An embedding's resident positions
     * @param {number} dimension
     * @param {number} groups
     * @param {AbortSignal|null} signal - Stops this wait, not the pass
     * @returns {Promise<Array<{category: number, position: number[], n_points: number}>>}
     */
    centroidsOf(codes, positions, dimension, groups, signal) {
      const byCodes = madeFrom(centroids, positions);
      let kept = byCodes.get(codes);
      if (kept === undefined || kept.groups !== groups) {
        const indices = Array.from({ length: groups }, (_, group) => group);
        const entry = { groups, centroids: onItsOwnTask(() => computeCentroidsForDimensionInSlices(codes, indices, positions, dimension, slicing)) };
        byCodes.set(codes, entry);
        entry.centroids.catch(() => {
          if (byCodes.get(codes) === entry) byCodes.delete(codes);
        });
        kept = entry;
      }
      return awaitWithSignal(kept.centroids, signal);
    },

    /**
     * @param {Uint8Array|Uint16Array|Uint32Array} codes - `codesOver`'s
     * @param {Uint8Array} visibility - A view's, one byte a cell of `codes`
     * @param {number} groups
     * @param {AbortSignal|null} signal - Stops this wait, not the count
     * @returns {Promise<Float64Array>}
     */
    visibleCountsOf(codes, visibility, groups, signal) {
      const byCodes = madeFrom(counts, visibility);
      let kept = byCodes.get(codes);
      if (kept === undefined || kept.groups !== groups || kept.epoch !== epoch) {
        const controller = new AbortController();
        counting.add(controller);
        const entry = { groups, epoch, counts: onItsOwnTask(() => tallyByCodeInSlices(codes, visibility, groups, { ...slicing, signal: controller.signal })) };
        byCodes.set(codes, entry);
        entry.counts.then(() => counting.delete(controller), () => {
          counting.delete(controller);
          if (byCodes.get(codes) === entry) byCodes.delete(codes);
        });
        kept = entry;
      }
      return awaitWithSignal(kept.counts, signal);
    },

    /** The cells some view shows changed: every count is made again when next asked for. */
    visibilityChanged() {
      epoch += 1;
      stopCounting();
    },

    /** Nothing is drawn: the scoped copies go. */
    letGo() {
      scopedCodes = new WeakMap();
    },

    /** Another dataset: everything goes, and every count under way stops. */
    clear() {
      stopCounting();
      scopedCodes = new WeakMap();
      centroids = new WeakMap();
      counts = new WeakMap();
    },
  });
}

/**
 * The PAGA graph's controls, made once with the page
 * (`app/dataset/publication.js`). Every element is looked up now.
 *
 * @param {object} options
 * @param {object} options.state - DataState
 * @param {object} options.viewer
 * @param {() => object|null} options.getAdapter - The shown dataset's reader
 * @param {{mounted: () => object, subscribe: (listener: () => void) => () => void,
 *   ownGroups: (result: object, role: string) => Promise<import('../../compute/own-groups.js').OwnGroups|null>}} options.computed - The page's
 *   computed data (`app/compute/computed-data.js`)
 * @param {AbortSignal} options.applicationSignal - Ends the controls' listeners with the application
 */
export function initializePagaOverlayControls({ state, viewer, getAdapter, computed, applicationSignal }) {
  const byId = id => {
    const element = document.getElementById(id);
    if (element === null) throw new Error(`The PAGA graph's controls need #${id}.`);
    return element;
  };
  const block = byId('paga-overlay-controls');
  const settings = byId('paga-overlay-settings');
  const enabled = /** @type {HTMLInputElement} */ (byId('paga-overlay-enabled'));
  const resultRow = byId('paga-overlay-result-row');
  const resultSelect = /** @type {HTMLSelectElement} */ (byId('paga-overlay-result'));
  const edgesSelect = /** @type {HTMLSelectElement} */ (byId('paga-overlay-edges'));
  const sliders = SLIDERS.map(slider => ({ ...slider, input: /** @type {HTMLInputElement} */ (byId(slider.id)), display: byId(`${slider.id}-display`) }));
  const status = createDetailedStatusLine({ tip: 'paga-overlay', label: 'About the PAGA graph shown' });
  byId('paga-overlay-info').append(status.root);

  /** The file's own graphs of groups, listed when the dataset was staged. @type {ReadonlyArray<{key: string, modality: string|null, groups: string|null}>} */
  let stored = [];
  /** @type {PagaSource[]} */
  let sources = [];
  // The reads of the dataset shown; a new dataset, or new computed results,
  // start them again.
  /** @type {Map<string, Promise<object|null>>} */
  let records = new Map();
  /** By source, the field of the person's own that groups it now, while no field changes. @type {Map<string, Promise<any>>} */
  let grouped = new Map();
  /**
   * The open positions of the cells of the scope drawn now, by the open
   * cells they were found among; let go whenever nothing is drawn.
   * @type {WeakMap<object, {digest: string, rows: Promise<Int32Array|null>}>}
   */
  let scopes = new WeakMap();
  const placements = createPagaPlacements({ sliceMs: CELL_PASS_SLICE_MS, yieldToMacrotask });
  let generation = 0;
  /** The draw under way, which a newer one aborts. @type {AbortController|null} */
  let drawing = null;
  /** A read or a draw failed: nothing is drawn, and only a change of the controls or the results tries again. */
  let failed = false;
  /** The newest draw's end, whatever its outcome. @type {Promise<void>} */
  let drawn = Promise.resolve();
  /**
   * What the viewer draws now: each view's plan, and what names them; null
   * while it draws none.
   * @type {{plans: ReadonlyMap<string, object>, name: string, groups: string, categories: ReadonlyArray<string|number|boolean>}|null}
   */
  let shown = null;

  const listening = { signal: applicationSignal };

  function setStatus(text, detail = text) {
    status.set(text, detail);
  }

  /** The source the select names; Automatic (its empty value) is the first. */
  function chosenSource() {
    if (resultSelect.value === '') return sources[0] ?? null;
    return sources.find(source => source.value === resultSelect.value) ?? null;
  }

  /** The style the controls say, each slider's readout written. @returns {import('../../../rendering/overlays/paga/paga-plan.js').PagaStyle} */
  function readStyle() {
    // The Edges select's values are `EDGE_MEMBERS`' keys (`index.html`).
    const style = { ...PAGA_DEFAULT_STYLE, edges: /** @type {keyof typeof EDGE_MEMBERS} */ (edgesSelect.value) };
    for (const slider of sliders) {
      const value = slider.read(Number(slider.input.value));
      slider.display.textContent = slider.format(value);
      style[slider.style] = value;
    }
    return style;
  }

  /** The views that show an embedding now, each with its layout and dimension. */
  function viewsShown() {
    const dimensionManager = state.getDimensionManager();
    const views = [];
    if (!dimensionManager || !(state.pointCount > 0)) return views;
    for (const viewId of state.viewContexts.keys()) {
      const layoutKey = state.getViewLayoutKey(viewId);
      if (layoutKey === null) continue;
      views.push({ viewId, layoutKey, dimension: dimensionManager.getLayout(layoutKey).dimension });
    }
    return views;
  }

  /** The select's choices: Automatic, then the sources; `chosen` stays chosen while it is one of them. */
  function listSources(chosen = resultSelect.value) {
    const automatic = new Option(sources.length === 0 ? 'Automatic' : `Automatic: ${pagaSourceLabel(sources[0])}`, '');
    resultSelect.replaceChildren(automatic, ...sources.map(source => new Option(pagaSourceLabel(source), source.value)));
    resultSelect.value = sources.some(source => source.value === chosen) ? chosen : '';
    resultRow.hidden = sources.length < 2;
    block.hidden = sources.length === 0;
  }

  function syncAvailability() {
    const shown = viewsShown().length > 0;
    setControlAvailability(enabled, shown || enabled.checked ? null : noEmbeddingTo('draw the PAGA graph'));
    settings.hidden = !enabled.checked;
  }

  /** The sources as they are named now. */
  function findSources() {
    grouped = new Map();
    sources = pagaSources(stored, computed.mounted(), id => ownFieldOf(state, id)?.key ?? null);
  }

  function sourcesChanged() {
    findSources();
    records = new Map();
    failed = false;
    letGo();
    listSources();
    syncAvailability();
    schedule();
  }

  /** The record of `source`, read once while the dataset and its results stay. */
  function recordOf(source, adapter) {
    let record = records.get(source.value);
    if (record === undefined) {
      // The dataset holds no field of the person's own: the groups are those it had at the run, and which they are now is `groupsFieldOf`'s.
      record = adapter.readPaga(source.key, { modality: source.modality, sizes: source.sizes, grouping: source.own?.ran ?? null });
      records.set(source.value, record);
      record.catch(() => records.delete(source.value));
    }
    return record;
  }

  /** The open positions of a scope's cells, -1 for none open; null when this browser does not know them. */
  function scopeRowsOf(digest, adapter) {
    const identity = state.cellIdentity;
    const kept = scopes.get(identity);
    if (kept !== undefined && kept.digest === digest) return kept.rows;
    const rows = adapter.scopeCells(digest).then(cells => (cells === null ? null : identity.openPositionsOf(cells)));
    const entry = { digest, rows };
    scopes.set(identity, entry);
    rows.catch(() => {
      if (scopes.get(identity) === entry) scopes.delete(identity);
    });
    return rows;
  }

  /** Nothing is drawn: what only a drawing needs (a scope's rows and codes) goes. */
  function letGo() {
    scopes = new WeakMap();
    placements.letGo();
  }

  /**
   * The groups field of a record, loaded; null when the dataset holds no such categorical field, when it shows other
   * groups than the graph is of, or, for one by a field of the person's own, when nothing shown says the same of its cells.
   */
  async function groupsFieldOf(source, record, signal) {
    if (source.own !== null) {
      let now = grouped.get(source.value);
      if (now === undefined) {
        now = computed.ownGroups(source.own.result, source.own.role);
        grouped.set(source.value, now);
        now.catch(() => grouped.delete(source.value));
      }
      const field = (await now)?.field ?? null;
      if (field !== null) await state.ensureFieldLoaded(state.getFields().indexOf(field), { silent: true, signal });
      return field;
    }
    const key = presentedRef({ slot: 'obs', key: record.groups, modality: record.modality ?? null }).key;
    const index = state.getFields().findIndex(field => (field._originalKey || field.key) === key && field._isUserDefined !== true);
    if (index < 0) return null;
    await state.ensureFieldLoaded(index, { silent: true, signal });
    const field = state.getFields()[index];
    if (field?.kind !== 'category') return null;
    // A graph the file holds is of the file's own column, not of the one a computation put under its key.
    return (source.result === null ? !state.isComputedArray('obs', key) : showsGroupsRead(field, source.clusters)) ? field : null;
  }

  /**
   * Hand these plans to the viewer (null: none), and keep them for a figure,
   * with what names them. None after none touches nothing: the controls are
   * told of every computed result that lands, and most draw no graph.
   */
  function hand(plans, named = null) {
    if (plans === null && shown === null) return;
    shown = plans === null ? null : { plans, ...named };
    viewer.setPagaOverlay(plans);
  }

  function off(text, detail) {
    hand(null);
    letGo();
    setStatus(text, detail);
  }

  /** Make and hand over every view's plan of the source chosen, as the controls say. */
  async function draw(signal) {
    const owns = () => !signal.aborted && !applicationSignal.aborted;
    const style = readStyle();
    const source = chosenSource();
    if (!enabled.checked || source === null) {
      off('', '');
      return;
    }
    const adapter = getAdapter();
    if (adapter === null) return;
    const views = viewsShown();
    if (views.length === 0) {
      off('No view shows an embedding', noEmbeddingTo('draw the PAGA graph'));
      return;
    }
    if (records.get(source.value) === undefined) setStatus(`Reading ${source.key}…`);
    const record = await recordOf(source, adapter);
    if (!owns()) return;
    if (record === null) {
      off('Not drawn: it is gone', `uns['${source.key}'] holds nothing now.`);
      return;
    }
    for (const option of edgesSelect.options) option.disabled = record.problem === null && record[EDGE_MEMBERS[option.value]] === null;
    if (record.problem !== null) {
      off('Not drawn: see (i)', record.problem);
      return;
    }
    if (record[EDGE_MEMBERS[style.edges]] === null) {
      off(`Not drawn: it has no ${edgesSelect.selectedOptions[0]?.textContent.toLowerCase() ?? style.edges}`, `uns['${record.key}'] records no ${EDGE_MEMBERS[style.edges]}: choose other Edges.`);
      return;
    }
    const field = await groupsFieldOf(source, record, signal);
    if (!owns()) return;
    if (field === null && source.result !== null) {
      off(`Not drawn: ${source.groups} changed`, `It was computed by the ${formatCountOf(record.n, 'group')} ${PLAIN_QUOTE(source.groups)} had then; the field has other groups now, or is deleted. Undo that, or compute PAGA again.`);
      return;
    }
    if (field === null || field.categories.length !== record.n) {
      off(`Not drawn: ${record.groups} changed`, `Its groups are the ${formatCountOf(record.n, 'category', 'categories')} of obs['${record.groups}'], which this dataset does not hold now.`);
      return;
    }
    const scope = record.cells === 'all' ? '' : record.cells.digest;
    // A PAGA of every open cell needs no scope's rows or codes.
    if (scope === '') letGo();
    const rows = scope === '' ? null : await scopeRowsOf(scope, adapter);
    if (!owns()) return;
    if (scope !== '' && rows === null) {
      off('Not drawn: its cells are not known', 'The cells this PAGA was computed on are not known in this browser, so its groups cannot be placed.');
      return;
    }
    // The legend's colors of the groups field: three bytes a category.
    const legend = state.getLegendModel(field).colors;
    const codes = placements.codesOver(field.codes, rows);
    const colors = field.categories.map((_, group) => legend.subarray(group * 3, group * 3 + 3));
    const dimensionManager = state.getDimensionManager();
    const plans = new Map();
    let waiting = 0;
    for (const view of views) {
      const positions = dimensionManager.getResidentPositions(view.layoutKey);
      if (!(positions instanceof Float32Array)) {
        waiting += 1;
        continue;
      }
      if (!placements.hasCentroids(codes, positions, record.n)) setStatus('Computing centroids…', 'The groups\' centroids in this embedding are being computed.');
      const byIndex = await placements.centroidsOf(codes, positions, view.dimension, record.n, signal);
      if (!owns()) return;
      const visibility = viewer.getViewTransparency(view.viewId);
      const visibleCounts = visibility instanceof Uint8Array && visibility.length === codes.length
        ? await placements.visibleCountsOf(codes, visibility, record.n, signal)
        : null;
      if (!owns()) return;
      plans.set(view.viewId, planPagaGraph({
        record,
        categories: field.categories,
        centroids: byIndex.map(centroid => ({ ...centroid, category: field.categories[centroid.category] })),
        sizes: record.sizes,
        colors,
        visibleCounts,
        style,
        layoutKey: view.layoutKey,
        dimension: view.dimension,
      }));
    }
    hand(plans, { name: pagaSourceName(source), groups: source.own === null ? record.groups : field.key, categories: Object.freeze([...field.categories]) });
    const active = plans.get(state.getActiveViewId()) ?? plans.values().next().value;
    if (active === undefined) {
      setStatus('Waiting for the embedding', 'The embedding these views show is still being read.');
      return;
    }
    const total = record[EDGE_MEMBERS[style.edges]].w.length;
    const groups = active.dropped.groups === 0
      ? formatCountOf(active.nodes.length, 'group')
      : `${active.nodes.length} of ${formatCountOf(record.n, 'group')}`;
    setStatus(`${groups} · ${active.edges.length} of ${formatCountOf(total, 'edge')}`, [
      `${pagaSourceLabel(source)}: the PAGA of ${source.own === null ? `obs['${record.groups}']` : PLAIN_QUOTE(field.key)} on ${record.cells === 'all' ? 'every cell' : formatCountOf(record.cells.n ?? 0, 'cell')}.`,
      `Edges: ${edgesSelect.selectedOptions[0]?.textContent ?? style.edges}, each of weight ${formatDecimal(style.threshold, 2)} or more.`,
      active.dropped.groups > 0 ? `${formatCountOf(active.dropped.groups, 'group')} with no cell placed in this embedding ${active.dropped.groups === 1 ? 'has' : 'have'} no node.` : '',
      active.nodes.some(node => node.hollow) ? 'A hollow node is a group this view hides every cell of.' : '',
      waiting > 0 ? `${formatCountOf(waiting, 'view')} ${waiting === 1 ? 'waits' : 'wait'} for its embedding.` : '',
      'Name the nodes with centroid labels of the groups field.',
    ].filter(Boolean).join(' '));
  }

  /** Draw now, superseding the draw under way; resolves when this one ends, whatever its outcome. */
  function startDraw() {
    drawing?.abort();
    const controller = new AbortController();
    drawing = controller;
    // A figure or a picture asked for meanwhile is of the views with the graph as it is set now.
    const end = beginViewsChange();
    onAbort(controller.signal, end);
    const owner = generation;
    const ended = draw(controller.signal).catch(error => {
      if (controller.signal.aborted || owner !== generation || isCancellation(error)) return;
      notDrawn('The PAGA graph could not be shown', error);
    }).finally(end);
    drawn = ended;
    return ended;
  }

  /** Once the draw asked for and every draw it started have ended. */
  async function whenDrawn() {
    schedule.flush();
    for (;;) {
      const waiting = drawn;
      await waiting;
      if (waiting === drawn) return;
    }
  }

  const schedule = coalesceToFrame(() => void startDraw());

  /**
   * A read or a draw that failed: nothing is drawn, the line says so with
   * the reason behind its (i), and a notice says it once. The switch stays as
   * it is set.
   */
  function notDrawn(what, error) {
    drawing?.abort();
    failed = true;
    const said = joinFailure(what, sayFailure(error));
    off('Not drawn: see (i)', said);
    notices.error(said, { category: 'render', ...failureDetails(error) });
  }

  /** A control of the graph changed: drawn again, a failure tried again. */
  function controlsChanged() {
    failed = false;
    schedule();
  }

  /** What the graph is placed on changed: drawn again, unless a failure holds. */
  const replan = () => {
    if (!failed) schedule();
  };

  for (const slider of sliders) {
    defineControlReadout(slider.input, raw => slider.format(slider.read(Number(raw))));
    slider.input.addEventListener('input', controlsChanged, listening);
    slider.input.addEventListener('change', () => schedule.flush(), listening);
  }
  for (const select of [enabled, resultSelect, edgesSelect]) {
    select.addEventListener('change', () => {
      if (select === resultSelect) listSources();
      syncAvailability();
      controlsChanged();
      schedule.flush();
    }, listening);
  }

  // Whether a view shows an embedding decides whether the switch can be on: a view taking its first one (a
  // file with none, a computed one shown) or leaving its last changes it without a pane coming or going.
  const viewsChanged = () => {
    syncAvailability();
    replan();
  };
  state.on('view:representation-changed', viewsChanged);
  onAbort(applicationSignal, () => state.off('view:representation-changed', viewsChanged));
  // A field of the person's own renamed or edited: what groups a graph by it is looked for again, and it is listed by its name.
  const fieldsChanged = () => {
    if (sources.some(source => source.own !== null)) {
      findSources();
      listSources();
    }
    replan();
  };
  for (const [event, changed] of [['field:changed', fieldsChanged], ['colors:changed', replan], ['representations:changed', replan]]) {
    state.on(event, changed);
    onAbort(applicationSignal, () => state.off(event, changed));
  }
  // The only event that changes the cells a view shows: the counts are made again, once.
  const visibilityChanged = () => {
    placements.visibilityChanged();
    replan();
  };
  state.on('visibility:changed', visibilityChanged);
  onAbort(applicationSignal, () => state.off('visibility:changed', visibilityChanged));
  const stopLayout = viewer.onPresentedLayoutChange(viewsChanged);
  const stopComputed = computed.subscribe(sourcesChanged);
  viewer.setPagaOverlayFailureHandler(error => {
    if (applicationSignal.aborted) return;
    notDrawn('The PAGA graph could not be drawn', error);
  });
  onAbort(applicationSignal, () => {
    drawing?.abort();
    placements.clear();
    schedule.cancel();
    stopLayout();
    stopComputed();
  });

  readStyle();
  listSources();
  syncAvailability();

  return Object.freeze({
    /**
     * A dataset is shown (`stage.abstractions`, the file's own graphs of
     * groups), or none (`[]`): the reads and centroids of the one before
     * go, the switch is off, and the sources are listed again.
     *
     * @param {ReadonlyArray<{key: string, modality: string|null, groups: string|null}>} abstractions
     */
    publishDataset(abstractions) {
      generation += 1;
      drawing?.abort();
      stored = abstractions;
      placements.clear();
      // The choice of the dataset before goes with it; a session restored on this one sets its own.
      listSources('');
      enabled.checked = false;
      hand(null);
      setStatus('');
      sourcesChanged();
    },

    /**
     * Draw the PAGA of `uns[key]` (a modality's own): the result select set
     * to it and the switch on, as a restore sets them, so the change is in
     * the step that asked (a computed PAGA landed with Show when done,
     * `app/compute/landing.js`). Resolves when it is drawn, or said why not.
     *
     * @param {{key: string, modality: string|null}} element
     * @param {{signal: AbortSignal|null}} options
     */
    async show({ key, modality }, { signal }) {
      sourcesChanged();
      const value = elementKey({ slot: 'uns', key, modality });
      if (!sources.some(source => source.value === value)) {
        throw new RangeError(`uns['${key}'] is not among the PAGA results of the dataset shown.`);
      }
      listSources(value);
      enabled.checked = true;
      syncAvailability();
      schedule.cancel();
      const ended = startDraw();
      const stopWithCaller = onAbort(signal, () => drawing?.abort());
      try {
        await ended;
      } finally {
        stopWithCaller();
      }
    },

    /**
     * The graph view `viewId` draws, once the draw under way or asked for
     * has ended: its plan as the viewer was handed it, with what names it;
     * null when it draws none (the switch off, the PAGA not drawn, or the
     * view showing no embedding).
     *
     * @param {string} viewId
     * @returns {Promise<ShownPagaGraph|null>}
     */
    async planFor(viewId) {
      await whenDrawn();
      const plan = shown?.plans.get(viewId);
      if (shown === null || plan === undefined) return null;
      return Object.freeze({ plan, name: shown.name, groups: shown.groups, categories: shown.categories });
    },
  });
}
