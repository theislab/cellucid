/**
 * @fileoverview What a landed result does to what is shown, by what each
 * of its elements is (`structures.js` `STRUCTURES[…].lands`), never by its
 * method:
 *
 * - an **embedding** is enabled in the data mapping (a view's picker lists
 *   it; nothing shown changes), is the default of its dimension when the
 *   mapping has none, and with `show` is what the view in focus shows;
 * - a **color** element (a labeling, a score) with `show` colors the view
 *   in focus;
 * - a **graph** is the data mapping's neighbor graph when it names none,
 *   or with `show`;
 * - a **latent** space is the data mapping's when it names none;
 * - a **genes** selection (a boolean column of the genes) is the data
 *   mapping's highly variable genes when it names none, or with `show`,
 *   when it is of the genes the mapping reads (its modality, the gene axis
 *   of the matrix mapped: `raw.var` for `raw.X`); another axis's is a gene
 *   column like any.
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
 * genes), which a control dispatches so that showing a result later is a
 * step like any other.
 *
 * @module app/compute/landing
 */

import { obsmIndexOf, obsmWidth } from '../../data/data-mapping-candidates.js';
import { compareEmbeddingRefs, defaultColumns, dimensionSlot } from '../../data/data-mapping.js';
import { viewNameOf } from '../actions/targets/views.js';
import { onMappedGenes } from './computed-data.js';
import { presentedRef } from '../../data/anndata/element-slots.js';
import { METHODS } from './methods/index.js';
import { STRUCTURES } from './structures.js';

/** What an element lands as, or null. */
const landsAs = element => STRUCTURES[element.structure]?.lands ?? null;

/** What a landing asked to show its result shows of an element, by what it lands as: the view in focus takes it. */
const SHOWN_AS = new Set(['embedding', 'color']);

/**
 * Whether a landing asked to show its result shows `element` (`lands`): an
 * embedding the view in focus takes, a column it is colored by; each is
 * loaded and drawn, which is what the price of a shown landing counts
 * (`price.js` `landingMs`). A graph, a latent space or a gene selection
 * asked to be shown changes the data mapping only.
 *
 * @param {{structure: string}} element
 * @returns {boolean}
 */
export const showsElement = element => SHOWN_AS.has(landsAs(element));

const sameRef = (a, b) => compareEmbeddingRefs(a, b) === 0;

/** The actions whose step is the landing of a computation. */
const LANDINGS = new Set(METHODS.map(method => method.action));

/** The changes a step holds; the root holds none. */
const mergedOf = step => step?.merged ?? 0;

/**
 * @typedef {Object} Attention - What a person looked at when a run was asked
 * @property {string} view - The view in focus
 * @property {string|null} tracker - The history in use (null: none records yet)
 * @property {string|null} head - Its last step
 * @property {number} merged - The changes that step holds (a gesture going on adds to its step)
 */

/**
 * @param {{state: object, viewer: object, statusOf: (id: string) => ({made: boolean}|null), getHistory: () => (object|null),
 *   catalog: {get: (type: string) => {touches: ReadonlyArray<string>}}}} owners -
 *   `getHistory()`: the history of the dataset shown, or null before one records; `catalog`: the action catalog
 */
export function createLanding({ state, viewer, statusOf, getHistory, catalog }) {
  /** The state domains a landing can change: what a result shown would take from someone using them. */
  const taken = new Set(METHODS.flatMap(method => catalog.get(method.action).touches));

  /** The history in use with its last step, or nulls while none records. */
  function recorded() {
    const tracker = getHistory()?.active ?? null;
    return { tracker, head: tracker === null ? null : tracker.steps.get(tracker.headId) };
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

  /** The obs field of a computed column among the fields shown, or -1. */
  const fieldIndexOf = key => state.getFields().findIndex(field => (field._originalKey || field.key) === key && field._isUserDefined !== true && field._isDeleted !== true);

  return Object.freeze({
    /**
     * What a run asked now remembers, to be judged by at its landing.
     *
     * @returns {Readonly<Attention>}
     */
    attention() {
      const { tracker, head } = recorded();
      return Object.freeze({ view: state.getActiveViewId(), tracker: tracker?.id ?? null, head: head?.id ?? null, merged: mergedOf(head) });
    },
    /**
     * Whether the person is still where `asked` found them: the same view
     * in focus, and no step recorded since that is someone doing something
     * else (`elsewhere`). A history moved off the step it was asked at (an
     * undo, a jump, another history in use) is the person doing something
     * else, and so is a selection gesture they have not let go of.
     *
     * @param {Readonly<Attention>} asked
     */
    undisturbed(asked) {
      if (state.getActiveViewId() !== asked.view || viewer.isSelectionGestureActive()) return false;
      const { tracker, head } = recorded();
      if ((tracker?.id ?? null) !== asked.tracker) return false;
      if (tracker === null) return true;
      let step = head;
      while (step.id !== asked.head) {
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
     * @param {import('./computed-value.js').MountedResult} result
     * @param {{show?: boolean, signal?: AbortSignal|null, heavy?: Function|null}} [options]
     */
    async lands(result, { show = false, signal = null, heavy = null } = {}) {
      const mapping = state.getDataMapping();
      if (mapping === null) return;
      const shows = show && statusOf(result.id)?.made === true;
      let next = mapping;
      const shown = [];
      for (const element of result.elements) {
        const as = landsAs(element);
        const { key } = presentedRef(element);
        /** @type {{key: string, columns: number[]}|null} */
        let ref = null;
        if (as === 'embedding') {
          ref = embeddingRef(key);
          if (ref === null) continue;
          const slot = dimensionSlot(ref.columns.length);
          const enabled = next.embeddings.enabled.some(other => sameRef(other, ref)) ? next.embeddings.enabled : [...next.embeddings.enabled, ref].sort(compareEmbeddingRefs);
          const defaults = next.embeddings.defaults[slot] === null ? { ...next.embeddings.defaults, [slot]: ref } : next.embeddings.defaults;
          if (enabled !== next.embeddings.enabled || defaults !== next.embeddings.defaults) next = { ...next, embeddings: { enabled, defaults } };
        } else if (as === 'graph') {
          if (next.knn === null || (shows && next.knn !== key)) next = { ...next, knn: key };
        } else if (as === 'latent') {
          if (next.latent === null) next = { ...next, latent: key };
        } else if (as === 'genes') {
          if (onMappedGenes(element, next) && (next.highlyVariable === null || (shows && next.highlyVariable !== key))) next = { ...next, highlyVariable: key };
        }
        if (showsElement(element)) shown.push({ as, key, ref });
      }
      if (next !== mapping) await state.applyDataMapping(next, { origin: 'user', heavy, signal });
      if (!shows) return;
      const viewId = state.getActiveViewId();
      for (const each of shown) {
        if (each.as === 'embedding') {
          await state.setViewEmbeddingRef(viewId, each.ref, { signal });
        } else {
          const index = fieldIndexOf(each.key);
          if (index < 0) continue;
          await state.ensureFieldLoaded(index, { silent: true, signal });
          if (state.getActiveViewId() === viewId) state.setActiveField(index);
        }
      }
    },
    /**
     * The actions that show or use the elements of a result's row
     * (`results.js`), each as a control dispatches it. A gene selection is
     * offered as the highly variable genes only when it is of the genes the
     * data mapping reads. `name`: the element each acts on, as the page
     * names it.
     *
     * @param {{elements: Array<{slot: string, key: string, modality?: string|null, lands: string|null}>}} row
     * @returns {Array<{label: string, name: string, type: string, params: object}>}
     */
    showActions(row) {
      const out = [];
      const mapping = state.getDataMapping();
      for (const element of row.elements) {
        const { key } = presentedRef(element);
        if (element.lands === 'embedding') {
          const ref = embeddingRef(key);
          if (ref !== null) out.push({ label: 'Show', name: key, type: 'view.embedding.set', params: { view: viewNameOf(viewer, state.getActiveViewId()), embedding: ref } });
        } else if (element.lands === 'color') {
          out.push({ label: 'Color by', name: key, type: 'color.by', params: { field: { source: 'obs', key } } });
        } else if (element.lands === 'graph') {
          out.push({ label: 'Use as graph', name: key, type: 'mapping.set', params: { knn: key } });
        } else if (element.lands === 'latent') {
          out.push({ label: 'Use as latent space', name: key, type: 'mapping.set', params: { latent: key } });
        } else if (element.lands === 'genes') {
          if (mapping !== null && onMappedGenes(element, mapping)) out.push({ label: 'Use as highly variable genes', name: key, type: 'mapping.set', params: { highly_variable: key } });
        }
      }
      return out;
    },
  });
}
