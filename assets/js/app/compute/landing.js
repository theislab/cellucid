/**
 * @fileoverview What a landed result does to what is shown, by what each
 * of its elements is (`structures.js` `STRUCTURES[…].lands`) and whether it
 * was made for one method's own use, never by its method:
 *
 * - an **embedding** is enabled in the data mapping (a view's picker lists
 *   it; nothing shown changes), is the default of its dimension when the
 *   mapping has none, and with `show` is what the view in focus shows;
 * - a **color** element (a labeling, a score) with `show` colors the view
 *   in focus; a labeling that carries the categories of a field it read (a
 *   refinement's) shows each of them in the color that field showed it in,
 *   in every view (`carried-colors.js`);
 * - a **graph** is the data mapping's neighbor graph when it names none,
 *   or with `show`; never one made for one method's own use (a name a
 *   method sets for its own input, `methods/index.js` `isOwnResult`: t-SNE's
 *   neighbors), which only Use as graph maps;
 * - a **latent** space is the data mapping's when it names none;
 * - a **genes** selection (a boolean column of the genes) is the data
 *   mapping's highly variable genes when it names none, or with `show`,
 *   when it is of the genes the mapping reads (its modality, the gene axis
 *   of the matrix mapped: `raw.var` for `raw.X`); another axis's is a gene
 *   column like any;
 * - **components** (a diffusion map's eigenvectors) change nothing unless
 *   asked to show them: then they are enabled in the data mapping as an
 *   embedding of the components from the second on, as many as the view in
 *   focus has dimensions (two when it shows none, fewer where there are
 *   fewer), and the view in focus shows it (`componentsRef`: the first
 *   column is the stationary vector, which scanpy's `basis='diffmap'`
 *   skips too). Without `show` no picker fills with every diffusion map;
 * - an **overlay** (a graph of groups) is offered by the overlay itself,
 *   which lists every one the dataset has; asked to show it, the page's
 *   overlay draws it (`overlay.show`), set in the computation's own step.
 *
 * **Show when done shows one element for each thing the view in focus
 * holds** (`shownElements`): the first that it shows as its embedding (an
 * embedding or components) and the first it is colored by (a color element),
 * in the order the method lists its outputs, which puts its main one first
 * (Palantir's pseudotime before its entropy, QC metrics' total counts before
 * the rest). Each other element lands as one not asked to be shown, offered
 * by its row's buttons. A column that holds no value to draw (Palantir's
 * entropy where no terminal state stands out) is not colored by: the view
 * stays as it was, the result still lands, and the landing says why
 * (`lands` answers its notes, which the run's outcome carries).
 *
 * An element is named as the page finds it (`computed-value.js`
 * `presentedRef`): a modality's own embedding, latent space or column by the
 * name the cells are shown it under (`rna:X_pca`).
 *
 * The data mapping changes once a result, whatever it writes. A result
 * whose values are not in this browser is listed and mapped like any other
 * but never shown here: showing reads its values, which would compute, and
 * a landing never computes.
 *
 * **A result asked to be shown never takes over the view of someone doing
 * something else.** A run remembers what the person looked at when it was
 * asked (`attention`: the view in focus and the last step the history
 * recorded), and its result is shown only when that still holds at its
 * landing (`undisturbed`): the same view is in focus, and no step recorded
 * since changed anything a landing can change (what a view shows, its
 * coloring, filters, highlights and camera, the data mapping, the computed
 * data: the domains a method's action touches), but the landings of
 * computations themselves (the run's own steps, other runs). A row of the
 * panel opened, a setting or the theme changed meanwhile is someone
 * waiting, not someone doing something else. Otherwise it lands as one not
 * asked to be shown, and its row and the run's notification offer to show
 * it (`showActions`). The history is the witness of what was done: a
 * camera gesture under way is ended and recorded before a landing is judged
 * (`run.js`), and what a paused recording leaves out is not seen. A
 * selection gesture under way (a lasso being drawn, a proximity or KNN
 * drag) cannot be ended for the person, who has not finished it, and is no
 * step until they let go: the viewer says it is under way, and that is
 * someone doing something else.
 *
 * `showActions` says the same the other way round: the existing action
 * that shows or uses each element (`view.embedding.set`, `color.by`,
 * `mapping.set` of the graph, the latent space or the highly variable
 * genes, `setting.set` of the overlay), which a control dispatches so that
 * showing a result later is a step like any other. Where showing needs the
 * page in another state first (components the mapping has not enabled, the
 * overlay set to another result), the actions that make it so come first
 * (`before`), each its own step, and only those that change something:
 * `setting.set` to the value a setting holds records nothing. One show that
 * records two steps or more makes them one group of the history, named by
 * the show (`dispatchShowAction`), so the History panel lists it as one.
 *
 * @module app/compute/landing
 */

import { UndrawableContinuousPayloadError } from '../../data/continuous-payload-diagnosis.js';
import { obsmIndexOf, obsmWidth } from '../../data/data-mapping-candidates.js';
import { compareEmbeddingRefs, defaultColumns, dimensionSlot } from '../../data/data-mapping.js';
import { viewNameOf } from '../actions/targets/views.js';
import { carryCategoryColors, shownCategoryColors } from './carried-colors.js';
import { onMappedGenes } from './computed-data.js';
import { elementKey } from './computed-value.js';
import { presentedRef } from '../../data/anndata/element-slots.js';
import { METHODS, isOwnResult } from './methods/index.js';
import { STRUCTURES } from './structures.js';
import { suffixedName } from '../history/model.js';

/** What an element lands as, or null. */
const landsAs = element => STRUCTURES[element.structure]?.lands ?? null;

/**
 * What of the view in focus a shown element takes, by what it lands as:
 * the embedding it shows, or what it is colored by. Each takes one element
 * of a result.
 */
const VIEW_PART = Object.freeze({ embedding: 'embedding', components: 'embedding', color: 'color' });

/**
 * The elements a landing asked to show its result shows (`lands`): for each
 * part of the view in focus (`VIEW_PART`), the first element of the result
 * that takes it, in the order of its elements. Each is loaded and drawn,
 * which is what the price of a shown landing counts (`price.js`
 * `landingMs`). A graph, a latent space or a gene selection asked to be
 * shown changes the data mapping only; an overlay is handed to the overlay,
 * which reads and draws it in its own time.
 *
 * @template {{structure: string}} E
 * @param {ReadonlyArray<E>} elements - A result's, in its order (its method's outputs')
 * @returns {E[]}
 */
export function shownElements(elements) {
  const taken = new Set();
  return elements.filter(element => {
    const part = VIEW_PART[landsAs(element)];
    if (part === undefined || taken.has(part)) return false;
    taken.add(part);
    return true;
  });
}

const sameRef = (a, b) => compareEmbeddingRefs(a, b) === 0;

/** The actions whose step is the landing of a computation. */
const LANDINGS = new Set(METHODS.map(method => method.action));

/** The changes a step holds; the root holds none. */
const mergedOf = step => step?.merged ?? 0;

/**
 * @typedef {Object} Attention - What a person looked at when a run was asked
 * @property {string} view - The view in focus
 * @property {object|null} history - The history of the dataset shown (null: none yet)
 * @property {string|null} tracker - Its tracker in use (null: none records yet, the dataset still opening)
 * @property {string|null} head - Its last step
 * @property {number} merged - The changes that step holds (a gesture going on adds to its step)
 */

/**
 * Whether a tracker is the one a dataset's opening starts (`history.js`
 * `startTracker`, called once the starting view is applied): it starts from
 * what is shown, its root no step of anyone's.
 */
const startedByOpening = tracker => tracker.by.origin === 'startup' && tracker.start.kind === 'opened';

/** The first column of components that is shown: the one before it is the stationary vector. */
const FIRST_SHOWN_COMPONENT = 1;

/**
 * The settings of the page's overlay of a graph of groups
 * (`ui/modules/paga-overlay-controls.js`, its block in `index.html`): which
 * one it draws, by the `elementKey` of its `uns` element, and whether it
 * draws.
 */
const OVERLAY_SETTINGS = Object.freeze({ result: 'paga-overlay-result', enabled: 'paga-overlay-enabled' });

/**
 * Dispatch a show-action (`showActions`) as a control does: the actions it
 * needs first, then its own, each a step; a refusal stops the rest. The
 * steps it recorded, when they are two or more, become one group of the
 * history named by the show ("Show X_diffmap", a free name), so the History
 * panel lists one Show as one run of steps.
 *
 * @param {{label: string, name: string, type: string, params: object, before: Array<{type: string, params: object}>}} shows
 * @param {(type: string, params: object) => Promise<{step: {id: string}|null}|null>} dispatch - A dispatch's result, or
 *   null for a refusal the caller has said
 * @param {{active?: {groups: Map<string, {name: string}>}|null}|null} history - The history of the dataset shown, or
 *   null while none records
 * @returns {Promise<boolean>} Whether every action of the show was dispatched
 */
export async function dispatchShowAction(shows, dispatch, history) {
  const steps = [];
  for (const each of [...shows.before, { type: shows.type, params: shows.params }]) {
    const done = await dispatch(each.type, each.params);
    if (done === null) return false;
    const id = done.step?.id ?? null;
    if (id !== null && !steps.includes(id)) steps.push(id);
  }
  const tracker = history?.active ?? null;
  if (steps.length < 2 || tracker === null) return true;
  const name = suffixedName(`${shows.label} ${shows.name}`, 'again', [...tracker.groups.values()].map(group => group.name));
  await dispatch('history.group.create', { from: steps[0], to: steps.at(-1), name });
  return true;
}

/**
 * @param {{state: object, viewer: object, statusOf: (id: string) => ({made: boolean}|null), getHistory: () => (object|null),
 *   catalog: {get: (type: string) => {touches: ReadonlyArray<string>}},
 *   overlay?: {show: (element: {key: string, modality: string|null}, options: {signal: AbortSignal|null}) => Promise<void>}|null}} owners -
 *   `getHistory()`: the history of the dataset shown, or null before one records; `catalog`: the action catalog;
 *   `overlay`: the page's overlay of a graph of groups, which `show` turns on with one result's (its settings, set in
 *   the step being recorded); null on a page that draws none
 */
export function createLanding({ state, viewer, statusOf, getHistory, catalog, overlay = null }) {
  /** The state domains a landing can change: what a result shown would take from someone using them. */
  const taken = new Set(METHODS.flatMap(method => catalog.get(method.action).touches));

  /** The history of the dataset shown, its tracker in use and that tracker's last step; nulls while none records. */
  function recorded() {
    const history = getHistory() ?? null;
    const tracker = history?.active ?? null;
    return { history, tracker, head: tracker === null ? null : tracker.steps.get(tracker.headId) };
  }

  /** Whether a step is someone doing something else: it changed what a landing can change, and is no landing itself. */
  const elsewhere = step => !(step.kind === 'action' && LANDINGS.has(step.type)) && step.touches.some(domain => taken.has(domain));

  /** The embedding reference of an `obsm` element as the mapping names one, or null while the catalog cannot plot it. */
  function embeddingRef(key) {
    const candidates = state.getMappingCandidates();
    const index = candidates === null ? -1 : obsmIndexOf(candidates, key);
    if (index < 0) return null;
    const width = obsmWidth(candidates.obsm[index]);
    if (width === null || width < 1 || width > 3) return null;
    return { key, columns: defaultColumns(width) };
  }

  /**
   * The embedding reference a view in focus shows components as: columns
   * from the second on, as many as its dimension (two when it shows none),
   * fewer when the element has fewer; null while the catalog cannot plot it
   * or it holds no component past the stationary one.
   */
  function componentsRef(key) {
    const candidates = state.getMappingCandidates();
    const index = candidates === null ? -1 : obsmIndexOf(candidates, key);
    if (index < 0) return null;
    const width = obsmWidth(candidates.obsm[index]);
    if (width === null) return null;
    const dimension = Math.min(state.getViewDimensionLevel(state.getActiveViewId()) ?? 2, width - FIRST_SHOWN_COMPONENT);
    if (dimension < 1) return null;
    return { key, columns: defaultColumns(dimension).map(column => column + FIRST_SHOWN_COMPONENT) };
  }

  /** `ref` among the enabled embeddings, and the default of its dimension when the mapping has none. */
  function enabling(mapping, ref) {
    const slot = dimensionSlot(ref.columns.length);
    const enabled = mapping.embeddings.enabled.some(other => sameRef(other, ref)) ? mapping.embeddings.enabled : [...mapping.embeddings.enabled, ref].sort(compareEmbeddingRefs);
    const defaults = mapping.embeddings.defaults[slot] === null ? { ...mapping.embeddings.defaults, [slot]: ref } : mapping.embeddings.defaults;
    return enabled === mapping.embeddings.enabled && defaults === mapping.embeddings.defaults ? mapping : { ...mapping, embeddings: { enabled, defaults } };
  }

  /**
   * Each labeling of a result that carries the categories of a field it read
   * shown in that field's colors (`carried-colors.js`); a result whose input
   * read no field (Leiden of every cell) carries none.
   */
  async function carryColors(result, shownBefore, signal) {
    const method = METHODS.find(each => each.id === result.method);
    for (const output of method?.outputs.filter(each => each.carries !== null) ?? []) {
      const from = result.recipe.inputs.find(input => input.role === output.carries);
      if (typeof from?.key !== 'string') continue;
      const field = presentedRef({ slot: 'obs', key: from.key, modality: from.modality ?? null }).key;
      const shown = shownBefore.get(field) ?? shownCategoryColors(state, field);
      // The output's own key, or each instance's of a family of labelings (`<role>.<value>`).
      const keys = Object.entries(result.recipe.keys).filter(([role]) => role === output.role || role.startsWith(`${output.role}.`)).map(([, key]) => key);
      for (const element of result.elements.filter(each => each.slot === 'obs' && keys.includes(each.key))) {
        await carryCategoryColors(state, presentedRef(element).key, shown, { signal });
      }
    }
  }

  /** The obs field of a computed column among the fields shown, or -1. */
  const fieldIndexOf = key => state.getFields().findIndex(field => (field._originalKey || field.key) === key && field._isUserDefined !== true && field._isDeleted !== true);

  return Object.freeze({
    /**
     * What a run asked now remembers, to be judged by at its landing.
     *
     * @returns {Readonly<Attention>}
     */
    attention() {
      const { history, tracker, head } = recorded();
      return Object.freeze({ view: state.getActiveViewId(), history, tracker: tracker?.id ?? null, head: head?.id ?? null, merged: mergedOf(head) });
    },
    /**
     * Whether the person is still where `asked` found them: the same view
     * in focus, and no step recorded since that is someone doing something
     * else (`elsewhere`). A history moved off the step it was asked at (an
     * undo, a jump, another tracker or another dataset's history in use) is
     * the person doing something else, and so is a selection gesture they
     * have not let go of.
     *
     * Asked while the dataset still opens, before its history records, the
     * run is judged from the root of the tracker the opening has started
     * since (`startedByOpening`): its root is what was shown, so only the
     * steps after it say what was done. The opening's own changes before it
     * (its starting view, its first coloring) are not recorded and are no
     * one's doing. Any other tracker started since is.
     *
     * @param {Readonly<Attention>} asked
     */
    undisturbed(asked) {
      if (state.getActiveViewId() !== asked.view || viewer.isSelectionGestureActive()) return false;
      const { history, tracker, head } = recorded();
      if (history !== asked.history) return false;
      if (tracker === null) return asked.tracker === null;
      const since = tracker.id === asked.tracker ? asked.head
        : asked.tracker === null && startedByOpening(tracker) ? tracker.rootId : null;
      if (since === null) return false;
      let step = head;
      while (step.id !== since) {
        if (step.parent === null || elsewhere(step)) return false;
        step = tracker.steps.get(step.parent);
      }
      // The step it was asked at grew since: a gesture that went on (a drag merges into its step).
      return mergedOf(step) === asked.merged || !elsewhere(step);
    },
    /**
     * A result landed (`computed-data.js` `land`): the data mapping and,
     * when asked, the view in focus follow what it wrote.
     *
     * Asked to be shown, each element it shows is shown or a note says why
     * not: its values are not in this browser (showing would read them, and
     * a landing never computes), the views cannot show it, another view
     * came into focus while it landed, or its column has no value to draw.
     * `shown` says whether it was shown as asked; false where a Show later
     * can still show it (its row's buttons, the run's notification).
     *
     * A labeling that carries the categories of a field it read (its
     * method's output `carries`) first gives them, in each view, the colors
     * that field showed them in (`carried-colors.js`): read before the mount
     * where it replaced that field (`shownBefore`), else now.
     *
     * @param {import('./computed-value.js').MountedResult} result
     * @param {{show?: boolean, signal?: AbortSignal|null, heavy?: Function|null,
     *   shownBefore?: Map<string, import('./carried-colors.js').ShownColors>}} [options]
     * @returns {Promise<{notes: string[], shown: boolean}>} Why an element asked to be shown is not, and whether it was
     *   shown as asked
     */
    async lands(result, { show = false, signal = null, heavy = null, shownBefore = new Map() } = {}) {
      /** @type {string[]} */
      const notes = [];
      const mapping = state.getDataMapping();
      if (mapping === null) {
        if (show) notes.push('No dataset is shown now, so it is not shown.');
        return { notes, shown: false };
      }
      // Its values are read to give it its colors: only where they are here (a landing never computes).
      if (statusOf(result.id)?.made === true) await carryColors(result, shownBefore, signal);
      const shows = show && statusOf(result.id)?.made === true;
      if (show && !shows) notes.push('Its values are not in this browser, so it is not shown: Show on its row makes them here and shows it.');
      const shownOf = new Set(shownElements(result.elements));
      /** An element asked to be shown that the views cannot show. */
      const unshowable = (element, key) => {
        if (shows && shownOf.has(element)) notes.push(`obsm['${key}'] is not among the embeddings a view can show, so it is not shown.`);
      };
      let next = mapping;
      const own = isOwnResult(result);
      const shown = [];
      /** The overlays asked to be drawn, as the page names them. */
      const drawn = [];
      for (const element of result.elements) {
        const as = landsAs(element);
        const { key } = presentedRef(element);
        /** @type {{key: string, columns: number[]}|null} */
        let ref = null;
        if (as === 'embedding') {
          ref = embeddingRef(key);
          if (ref === null) {
            unshowable(element, key);
            continue;
          }
          next = enabling(next, ref);
        } else if (as === 'components') {
          // Not asked to be shown, a diffusion map stays out of the pickers: only the result's row offers it.
          if (!shows) continue;
          ref = componentsRef(key);
          if (ref === null) {
            unshowable(element, key);
            continue;
          }
          next = enabling(next, ref);
        } else if (as === 'overlay') {
          if (shows) drawn.push({ key: element.key, modality: element.modality ?? null });
          continue;
        } else if (as === 'graph') {
          // A graph made for one method's own use (t-SNE's neighbors) is never the dataset's: only Use as graph maps it.
          if (!own && (next.knn === null || (shows && next.knn !== key))) next = { ...next, knn: key };
        } else if (as === 'latent') {
          if (next.latent === null) next = { ...next, latent: key };
        } else if (as === 'genes') {
          if (onMappedGenes(element, next) && (next.highlyVariable === null || (shows && next.highlyVariable !== key))) next = { ...next, highlyVariable: key };
        }
        if (shownOf.has(element)) shown.push({ as, key, ref });
      }
      if (next !== mapping) await state.applyDataMapping(next, { origin: 'user', heavy, signal });
      if (!shows) return { notes, shown: false };
      let shownAsAsked = true;
      if (overlay !== null) for (const each of drawn) await overlay.show(each, { signal });
      const viewId = state.getActiveViewId();
      for (const each of shown) {
        if (each.as === 'embedding' || each.as === 'components') {
          await state.setViewEmbeddingRef(viewId, each.ref, { signal });
        } else {
          const index = fieldIndexOf(each.key);
          if (index < 0) {
            notes.push(`Field "${each.key}" is not among the fields, so the view is not colored by it.`);
            continue;
          }
          await state.ensureFieldLoaded(index, { silent: true, signal });
          // Another view came into focus while its column loaded: the person moved on, and is not overruled.
          if (state.getActiveViewId() !== viewId) {
            notes.push(`Another view came into focus while it landed, so no view is colored by "${each.key}".`);
            shownAsAsked = false;
            continue;
          }
          try {
            state.setActiveField(index);
          } catch (error) {
            // The coloring refuses a column with no value to draw before it changes anything: the result has landed,
            // and the view stays as it was.
            if (!(error instanceof UndrawableContinuousPayloadError)) throw error;
            // Its first line says what the column holds (no value, or infinities); the rest is advice for a file.
            notes.push(`${error.message.split('\n')[0]} The view keeps its colors.`);
          }
        }
      }
      return { notes, shown: shownAsAsked };
    },
    /**
     * The actions that show or use the elements of a result's row
     * (`results.js`), each as a control dispatches it: `before` the ones it
     * needs first, then its own (`type`, `params`). A gene selection is
     * offered as the highly variable genes only when it is of the genes the
     * data mapping reads. `name`: the element each acts on, as the page
     * names it.
     *
     * @param {{elements: Array<{slot: string, key: string, modality?: string|null, lands: string|null}>}} row
     * @returns {Array<{label: string, name: string, type: string, params: object, before: Array<{type: string, params: object}>}>}
     */
    showActions(row) {
      const out = [];
      const mapping = state.getDataMapping();
      const offer = (label, name, type, params, before = []) => out.push({ label, name, type, params, before });
      for (const element of row.elements) {
        const { key } = presentedRef(element);
        if (element.lands === 'embedding') {
          const ref = embeddingRef(key);
          if (ref !== null) offer('Show', key, 'view.embedding.set', { view: viewNameOf(viewer, state.getActiveViewId()), embedding: ref });
        } else if (element.lands === 'components') {
          // As Show when done shows them: enabled first where the mapping has not, then shown in the view in focus.
          const ref = componentsRef(key);
          if (ref === null || mapping === null) continue;
          const enabled = enabling(mapping, ref);
          const before = enabled.embeddings.enabled === mapping.embeddings.enabled ? [] : [{ type: 'mapping.set', params: { embeddings: enabled.embeddings } }];
          offer('Show', key, 'view.embedding.set', { view: viewNameOf(viewer, state.getActiveViewId()), embedding: ref }, before);
        } else if (element.lands === 'overlay') {
          // Shown on the plot: the overlay set to this graph of groups, then switched on; a page that draws none offers
          // nothing.
          if (overlay === null) continue;
          const value = elementKey({ slot: 'uns', key: element.key, modality: element.modality ?? null });
          offer('Show', key, 'setting.set', { setting: OVERLAY_SETTINGS.enabled, value: true }, [{ type: 'setting.set', params: { setting: OVERLAY_SETTINGS.result, value } }]);
        } else if (element.lands === 'color') {
          offer('Color by', key, 'color.by', { field: { source: 'obs', key } });
        } else if (element.lands === 'graph') {
          offer('Use as graph', key, 'mapping.set', { knn: key });
        } else if (element.lands === 'latent') {
          offer('Use as latent space', key, 'mapping.set', { latent: key });
        } else if (element.lands === 'genes') {
          if (mapping !== null && onMappedGenes(element, mapping)) offer('Use as highly variable genes', key, 'mapping.set', { highly_variable: key });
        }
      }
      return out;
    },
  });
}
