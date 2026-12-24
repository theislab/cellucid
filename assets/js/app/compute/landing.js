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
 *   in every view (`carried-colors.js`); a table of the cells (the activity
 *   of each pathway, the probability of each fate) is a color of each of its
 *   columns (`colorFields`): the one the view in focus is colored by stays,
 *   else its first is shown;
 * - a **graph** is the data mapping's neighbor graph when it names none,
 *   or with `show`; never one made for one method's own use (a name a
 *   method sets for its own input, `methods/index.js` `isOwnResult`: t-SNE's
 *   neighbors), which only Use as graph maps;
 * - a **latent** space is the data mapping's when it names none;
 * - of a graph or a latent space that does not become the mapping's, the
 *   landing says what the steps left to Automatic read: the mapped one on
 *   the cells that one is of, and on this one's own cells what the rule of
 *   `input-cells.js` answers; where that is not this one, how to have them
 *   read it (`besideMapped`). It points to the button that maps it only
 *   where it serves every cell the mapped one does: the mapping is for
 *   every cell, and an array of a part of them would take the place of one
 *   of all;
 * - a latent space or a graph **corrected for batches**, or a graph of two
 *   modalities (`methods/index.js` `replacesMapped`), is the data mapping's
 *   whatever it named before, a file's own integrated space too: every later
 *   step left to Automatic reads the mapped one, and would pass the
 *   correction, or the second modality, over in silence. A
 *   corrected latent space also lets the mapped graph go, unless that graph
 *   was computed from it (the correction run again under its key): the next
 *   layout or clustering then makes its neighbors in the corrected space
 *   first, as on a dataset with none. The landing says what the next steps
 *   read (`nextReads`), and Undo of the step puts the mapping back;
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
 *   overlay draws it (`overlay.show`), set in the computation's own step;
 * - **vectors** (the arrows of a velocity) are a vector field of the data
 *   mapping, bound to the embedding they were drawn on (the one the
 *   method's output names, `drawnOn`), which is enabled with them. Asked to
 *   show them, the view in focus shows that embedding and the page's vector
 *   field overlay draws them (`vectorField.show`), set in the computation's
 *   own step.
 *
 * **Show when done shows one element for each thing the view in focus
 * holds** (`shownElements`): the first that it shows as its embedding (an
 * embedding or components) and the first it is colored by (a color element),
 * in the order the method lists its outputs, which puts its main one first
 * (Palantir's pseudotime before its entropy, QC metrics' total counts before
 * the rest). Arrows are read over the colors the cells have, so a result of
 * arrows leaves the view its coloring, and its other fields are offered. Each other element lands as one not asked to be shown, offered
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
 * `mapping.set` of the graph, the latent space, the highly variable
 * genes or the expression matrix, `setting.set` of an overlay), which a control dispatches so that
 * showing a result later is a step like any other; and, of a result an
 * analysis draws (`analysis-modes.js` `shows`), that analysis opened on it
 * (`analysis.communication.set`). Where showing needs the
 * page in another state first (components the mapping has not enabled, the
 * overlay set to another result), the actions that make it so come first
 * (`before`), each its own step, and only those that change something:
 * `setting.set` to the value a setting holds records nothing. One show that
 * records two steps or more makes them one group of the history, named by
 * the show (`dispatchShowAction`), so the History panel lists it as one.
 *
 * @module app/compute/landing
 */

import { analysisShowing } from '../analysis/options/analysis-modes.js';
import { UndrawableContinuousPayloadError } from '../../data/continuous-payload-diagnosis.js';
import { obsmIndexOf, obsmWidth, resolveVectorBinding } from '../../data/data-mapping-candidates.js';
import { compareEmbeddingRefs, defaultColumns, dimensionSlot, sortVectorBindings } from '../../data/data-mapping.js';
import { ofViewInFocus } from '../actions/targets/views.js';
import { fieldRef, whenGenesListed } from '../state/domains/fields.js';
import { carryCategoryColors, shownCategoryColors } from './carried-colors.js';
import { onMappedGenes } from './computed-data.js';
import { elementKey, indexOf, outputOfElement, pageKey } from './computed-value.js';
import { presentedRef } from '../../data/anndata/element-slots.js';
import { datasetKeyOf, isDatasetField } from '../utils/field-identity.js';
import { obsmColumnKey, obsmColumnName } from '../../data/obsm-column-fields.js';
import { METHODS, isOwnResult, methodOf, replacesMapped } from './methods/index.js';
import { GRAPH_INPUT } from './methods/shared.js';
import { STRUCTURES } from './structures.js';
import { suffixedName } from '../history/model.js';
import { PLACES, placePath } from '../../words/place-names.js';
import { isIntegratedLatent, latentRepresentation } from '../utils/field-roles.js';
import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { latentCandidates } from './candidates.js';
import { untilGraphicsBack } from '../../rendering/graphics-return.js';

/** What an element lands as, or null. */
const landsAs = element => STRUCTURES[element.structure]?.lands ?? null;

/**
 * What of the view in focus a shown element takes, by what it lands as:
 * the embedding it shows, or what it is colored by. Each takes one element
 * of a result. Arrows take the embedding they are drawn on, and leave the
 * colors they are read over as they are.
 */
const VIEW_PART = Object.freeze({ embedding: 'embedding', components: 'embedding', vectors: 'embedding', color: 'color', gene: 'color' });

/**
 * The elements a landing asked to show its result shows (`lands`): for each
 * part of the view in focus (`VIEW_PART`), the first element of the result
 * that takes it, in the order of its elements. Each is loaded and drawn,
 * which is what the price of a shown landing counts (`landing-cost.js`
 * `landingMs`). A graph, a latent space or a gene selection asked to be
 * shown changes the data mapping only; an overlay is handed to the overlay,
 * which reads and draws it in its own time.
 *
 * @template {{structure: string}} E
 * @param {ReadonlyArray<E>} elements - A result's, in its order (its method's outputs')
 * @returns {E[]}
 */
export function shownElements(elements) {
  const taken = new Set(elements.some(element => landsAs(element) === 'vectors') ? [VIEW_PART.color] : []);
  return elements.filter(element => {
    const part = VIEW_PART[landsAs(element)];
    if (part === undefined || taken.has(part)) return false;
    taken.add(part);
    return true;
  });
}

/**
 * The elements of a result that showing it later acts on, in their order:
 * for each part of the view in focus the one a landing asked to show it
 * shows (`shownElements`), and each that acts on the data mapping or the
 * overlay.
 *
 * @template {{structure: string}} E
 * @param {ReadonlyArray<E>} elements - A result's
 * @returns {E[]}
 */
export function elementsToShow(elements) {
  const shown = new Set(shownElements(elements));
  return elements.filter(element => shown.has(element) || !Object.hasOwn(VIEW_PART, landsAs(element) ?? ''));
}

const sameRef = (a, b) => compareEmbeddingRefs(a, b) === 0;

/** The actions whose step is the landing of a computation. */
const LANDINGS = new Set(METHODS.map(method => method.action));

/** The changes a step holds; the root holds none. */
const mergedOf = step => step?.merged ?? 0;

/**
 * @typedef {Object} Attention - What a person looked at when a run was asked
 * @property {string} view - The view in focus
 * @property {object|null} histories - The histories of the dataset shown (null: none yet)
 * @property {string|null} history - Its history in use (null: none records yet, the dataset still opening)
 * @property {string|null} head - Its last step
 * @property {number} merged - The changes that step holds (a gesture going on adds to its step)
 */

/**
 * Whether a history is the one a dataset's opening starts (`history.js`
 * `startHistory`, called once the starting view is applied): it starts from
 * what is shown, its root no step of anyone's.
 */
const startedByOpening = history => history.by.origin === 'startup' && history.start.kind === 'opened';

/** What the steps after a correction read of the data mapping, by what it lands as: who reads it, in words. */
const NEXT_READERS = Object.freeze({ latent: 'neighbors, UMAP and clusters', graph: 'UMAP and clusters' });

/**
 * Of a computed array the data mapping does not name, by what it lands as:
 * who would read it, by which input, and what its row offers it as.
 */
const BESIDE_MAPPED = Object.freeze({
  latent: { readers: 'neighbors', input: methodOf('neighbors').inputs.find(input => input.kind === 'latent'), use: 'Use as latent space' },
  graph: { readers: NEXT_READERS.graph, input: GRAPH_INPUT, use: 'Use as graph' },
});

/**
 * What the steps left to Automatic read, an array just computed or the one
 * the data mapping names, and how to have them read the new one where they
 * do not.
 *
 * @param {'latent'|'graph'} as - What the array lands as
 * @param {string} mapped - What the data mapping names
 * @param {string} key - The array computed, as the page names it
 * @param {{read: string|null, cells: number, of: number, serves: boolean}} beside - `resolve.js` `readBeside`
 * @returns {string}
 */
function besideMapped(as, mapped, key, { read, cells, of, serves }) {
  const { readers, use } = BESIDE_MAPPED[as];
  if (read === key) return `The next ${readers} read ${key} on its ${formatCountOf(cells, 'cell')}, ${mapped} on its ${formatCount(of)}.`;
  const there = read === mapped ? '' : `, and on these ${formatCountOf(cells, 'cell')} ${read ?? 'one made like it'}`;
  return `The next ${readers} read ${mapped}${there}, not ${key}: name ${key} in them to read it${serves ? `, or press ${use} on its row` : ''}.`;
}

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
 * The settings of the page's vector field overlay
 * (`ui/modules/velocity-overlay-controls.js`, its block in `index.html`):
 * which field it draws, by its id, and whether it draws.
 */
const VECTOR_SETTINGS = Object.freeze({ field: 'velocity-field', enabled: 'velocity-overlay-enabled' });

/**
 * Dispatch actions one after another, each a step; a refusal stops the
 * rest. The steps they recorded, when they are two or more, become one
 * group of the history under `name` (the next free one of it), so the
 * History panel lists one press as one run of steps, and one Undo takes the
 * press back (`Group.asOne`). A group one of them
 * made of its own steps (of what it needed first) gives way to it, since a
 * step is in one group; steps that something else was done between stay as
 * they are, since a group is consecutive steps.
 *
 * @param {ReadonlyArray<{type: string, params: object|(() => object)}>} actions
 * @param {{name: string, dispatch: (type: string, params: object|(() => object)) => Promise<{outcome?: any, step: {id: string}|null}|null>,
 *   history: {active?: any}|null}} options - `dispatch`: null for a refusal the caller has said; `history`: the
 *   history of the dataset shown, or null while none records
 * @returns {Promise<Array<{outcome?: any, step: {id: string}|null}>>} What each one dispatched answered, up to the refused one
 */
export async function dispatchAsOne(actions, { name, dispatch, history }) {
  const groupsBefore = new Set((history?.active ?? null)?.groups.keys() ?? []);
  const done = [];
  for (const { type, params } of actions) {
    const result = await dispatch(type, params);
    if (result === null) break;
    done.push(result);
  }
  const tree = history?.active ?? null;
  const own = new Set(done.map(result => result.step?.id ?? null).filter(id => id !== null));
  if (done.length < 2 || own.size === 0 || tree === null) return done;
  // From the last step back to the first: each one of these actions, or of a group one of them made of its own.
  const made = new Set([...own].map(id => tree.steps.get(id)?.group ?? null).filter(group => group !== null));
  const isOwn = step => (step.group === null ? own.has(step.id) : made.has(step.group) && !groupsBefore.has(step.group));
  const run = [];
  for (let step = tree.steps.get([...own].at(-1)); step !== undefined && isOwn(step); step = tree.steps.get(step.parent)) run.unshift(step);
  if (run.length < 2 || ![...own].every(id => run.some(step => step.id === id))) return done;
  const [from, to] = [run[0].id, run.at(-1).id];
  for (const group of made) await dispatch('history.group.remove', { group });
  await dispatch('history.group.create', { from, to, name: suffixedName(name, 'again', [...tree.groups.values()].map(group => group.name)), as_one: true });
  return done;
}

/**
 * Dispatch a show-action (`showActions`) as a control does: the actions it
 * needs first, then its own, as one run of steps named by the show ("Show
 * X_diffmap", `dispatchAsOne`).
 *
 * @param {{label: string, name: string, type: string, params: object|(() => object), before: Array<{type: string, params: object|(() => object)}>}} shows
 * @param {(type: string, params: object|(() => object)) => Promise<{step: {id: string}|null}|null>} dispatch - A dispatch's result, or
 *   null for a refusal the caller has said
 * @param {{active?: {groups: Map<string, {name: string}>}|null}|null} history - The history of the dataset shown, or
 *   null while none records
 * @returns {Promise<boolean>} Whether every action of the show was dispatched
 */
export async function dispatchShowAction(shows, dispatch, history) {
  const actions = [...shows.before, { type: shows.type, params: shows.params }];
  return (await dispatchAsOne(actions, { name: `${shows.label} ${shows.name}`, dispatch, history })).length === actions.length;
}

/**
 * @param {{state: object, viewer: object, statusOf: (id: string) => ({made: boolean}|null),
 *   computedValue: () => import('./computed-value.js').ComputedValue, getHistory: () => (object|null),
 *   readBeside: ReturnType<typeof import('./resolve.js').createResolver>['readBeside'],
 *   catalog: {get: (type: string) => {touches: ReadonlyArray<string>}},
 *   overlay?: {show: (element: {key: string, modality: string|null}, options: {signal: AbortSignal|null}) => Promise<void>}|null,
 *   vectorField?: {show: (field: string) => Promise<void>}|null}} owners -
 *   `computedValue()`: the `computed` value shown, whose results say what a mapped array was computed from;
 *   `readBeside`: which runs read an array computed beside the mapped one;
 *   `getHistory()`: the history of the dataset shown, or null before one records; `catalog`: the action catalog;
 *   `overlay`: the page's overlay of a graph of groups, which `show` turns on with one result's (its settings, set in
 *   the step being recorded), and `vectorField` its vector field overlay, by a field's id, likewise; null on a page that
 *   draws none
 */
export function createLanding({ state, viewer, statusOf, computedValue, readBeside, getHistory, catalog, overlay = null, vectorField = null }) {
  /** The state domains a landing can change: what a result shown would take from someone using them. */
  const taken = new Set(METHODS.flatMap(method => catalog.get(method.action).touches));

  /** The histories of the dataset shown, the one in use and its last step; nulls while none records. */
  function recorded() {
    const histories = getHistory() ?? null;
    const history = histories?.active ?? null;
    return { histories, history, head: history === null ? null : history.steps.get(history.headId) };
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

  /**
   * The vector field an element of arrows is: its key bound to the
   * embedding the run drew them on, at the columns that embedding is shown
   * at, with the id the overlay lists it by. Null while the catalog cannot
   * plot either.
   *
   * @param {import('./computed-value.js').MountedResult} result
   * @param {{slot: string, key: string, modality?: string|null, structure: string}} element
   * @returns {{binding: {key: string, embedding: {key: string, columns: number[]}}, fieldId: string, layoutKey: string}|null}
   */
  function vectorsOf(result, element) {
    const role = outputOfElement(methodOf(result.method), result, element)?.drawnOn ?? null;
    const read = result.recipe.inputs.find(input => input.role === role) ?? null;
    if (typeof read?.key !== 'string') return null;
    const embedding = embeddingRef(presentedRef({ slot: 'obsm', key: read.key, modality: read.modality ?? null }).key);
    if (embedding === null) return null;
    const binding = { key: presentedRef(element).key, embedding };
    const resolved = resolveVectorBinding(state.getMappingCandidates(), binding);
    return resolved.ok ? { binding, fieldId: resolved.fieldId, layoutKey: resolved.layoutKey } : null;
  }

  /**
   * `mapping` with a vector field bound and its embedding enabled: the one
   * array drawn as that field on that embedding.
   */
  function binding(mapping, { binding: own, fieldId }) {
    const next = enabling(mapping, own.embedding);
    if (next.vectorFields.some(other => other.key === own.key && sameRef(other.embedding, own.embedding))) return next;
    const candidates = state.getMappingCandidates();
    const kept = next.vectorFields.filter(other => {
      const resolved = sameRef(other.embedding, own.embedding) ? resolveVectorBinding(candidates, other) : null;
      return resolved === null || !resolved.ok || resolved.fieldId !== fieldId;
    });
    return { ...next, vectorFields: sortVectorBindings([...kept, own]) };
  }

  /**
   * The fields a color element is colored by: its own column, or each
   * column of a table by the name rule of obsm's columns
   * (`data/obsm-column-fields.js`). Each by its key in the dataset (`own`),
   * with the key it is shown under, which an action names it by, and the
   * column's name as shown.
   *
   * @param {{slot: string, key: string, modality?: string|null, structure: string}} element
   * @returns {Array<{own: string, key: string, label: string}>}
   */
  function colorFields(element) {
    const { key } = presentedRef(element);
    const table = STRUCTURES[element.structure].form === 'frame';
    const columns = table ? indexOf(computedValue()).byKey.get(pageKey(element))?.element.about.columns ?? [] : [];
    const listed = new Map(state.getFields().filter(field => isDatasetField(field) && field._isDeleted !== true).map(field => [datasetKeyOf(field), field]));
    return (table ? columns.map(column => obsmColumnKey(key, column)) : [key]).map((own, at) => {
      const field = listed.get(own);
      const shown = field?.key ?? own;
      return { own, key: shown, label: !table ? shown : field === undefined ? columns[at] : String(obsmColumnName(field)) };
    });
  }

  /** Of the fields a color element offers, the one the view in focus is colored by; null where it is none of them. */
  function coloredBy(fields) {
    const field = state.activeFieldSource === 'obs' ? state.getActiveField() : null;
    return field === null || !isDatasetField(field) ? null : fields.find(each => each.own === datasetKeyOf(field)) ?? null;
  }

  /** The one of them to show: the one the view in focus is colored by, else the first; null for a table of no column. */
  const fieldToShow = fields => coloredBy(fields) ?? fields[0] ?? null;

  /**
   * The gene a ranking of the genes puts first (its `highest`), as the
   * fields hold it: null where the data mapping reads other genes than it
   * ranks, where it ranks none, and while the genes are not listed.
   *
   * @param {{slot: string, key: string, modality?: string|null}} element
   * @returns {{index: number, field: Object}|null}
   */
  function leadingGene(element) {
    const mapping = state.getDataMapping();
    if (mapping === null || !onMappedGenes(element, mapping)) return null;
    const index = indexOf(computedValue()).byKey.get(pageKey(element))?.element.about.highest ?? null;
    const field = index === null ? undefined : state.getVarFields()[index];
    return field === undefined || field._isDeleted === true ? null : { index, field };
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
      const own = result.own?.[from.role]?.field ?? null;
      const key = presentedRef({ slot: 'obs', key: from.key, modality: from.modality ?? null }).key;
      const shown = own !== null ? shownCategoryColors(state, { user: own }) : shownBefore.get(key) ?? shownCategoryColors(state, { key });
      for (const element of result.elements.filter(each => outputOfElement(method, result, each) === output)) {
        await carryCategoryColors(state, presentedRef(element).key, shown, { signal });
      }
    }
  }

  /** Whether a computation here made the graph `knn` from the latent space `latent`, each as the page names it. */
  function graphIsOf(knn, latent) {
    const graph = indexOf(computedValue()).byKey.get(pageKey({ slot: 'obsp', key: knn }));
    return graph?.result.recipe.inputs.some(input => input.slot === 'obsm' && pageKey(input) === pageKey({ slot: 'obsm', key: latent })) === true;
  }

  /**
   * The data mapping once it names the correction `key`, whatever it named
   * before, and the sentence that says so. An integrated latent space (its
   * name says so, or a correction here made it) the next steps would have
   * read, mapped or with none mapped the best by its name, is said to be
   * replaced; one they would not have read, to be passed over.
   *
   * @param {object} mapping
   * @param {'latent'|'graph'} as - What the correction lands as
   * @param {string} key - As the page names it
   * @returns {{mapping: object, nextReads: string}}
   */
  function correctedBy(mapping, as, key) {
    const reads = `The next ${NEXT_READERS[as]} read ${key}`;
    if (as === 'graph') return { mapping: { ...mapping, knn: key }, nextReads: `${reads}.` };
    const next = { ...mapping, latent: key, knn: mapping.knn !== null && graphIsOf(mapping.knn, key) ? mapping.knn : null };
    if (mapping.latent === key) return { mapping: next, nextReads: `${reads}.` };
    const integrated = latent => {
      const held = indexOf(computedValue()).byKey.get(pageKey({ slot: 'obsm', key: latent }));
      return isIntegratedLatent(latent) || (held !== undefined && replacesMapped(held.result, held.element));
    };
    const best = latentRepresentation(latentCandidates(state).filter(candidate => candidate.key !== key), { modality: mapping.modality ?? null });
    const before = mapping.latent ?? best;
    if (integrated(before)) return { mapping: next, nextReads: `${reads} in place of ${before}, which Undo brings back.` };
    return { mapping: next, nextReads: integrated(best) ? `${reads}, not ${best}.` : `${reads}.` };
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
      const { histories, history, head } = recorded();
      return Object.freeze({ view: state.getActiveViewId(), histories, history: history?.id ?? null, head: head?.id ?? null, merged: mergedOf(head) });
    },
    /**
     * Calls `over` once, when the data mapping no longer has the next steps
     * read the correction `element`: another one took its place, Undo or
     * the person mapped another array, or the dataset closed.
     *
     * @param {import('./computed-value.js').MountedElement} element
     * @param {() => void} over
     */
    whileRead(element, over) {
      const { key } = presentedRef(element);
      const role = landsAs(element) === 'graph' ? 'knn' : 'latent';
      const stop = state.on?.('mapping:changed', () => {
        if (state.getDataMapping()?.[role] === key) return;
        stop();
        over();
      });
    },
    /**
     * Whether the person is still where `asked` found them: the same view
     * in focus, and no step recorded since that is someone doing something
     * else (`elsewhere`). A history moved off the step it was asked at (an
     * undo, a jump, another history or another dataset's history in use) is
     * the person doing something else, and so is a selection gesture they
     * have not let go of.
     *
     * Asked while the dataset still opens, before its history records, the
     * run is judged from the root of the history the opening has started
     * since (`startedByOpening`): its root is what was shown, so only the
     * steps after it say what was done. The opening's own changes before it
     * (its starting view, its first coloring) are not recorded and are no
     * one's doing. Any other history started since is.
     *
     * @param {Readonly<Attention>} asked
     */
    undisturbed(asked) {
      if (state.getActiveViewId() !== asked.view || viewer.isSelectionGestureActive()) return false;
      const { histories, history, head } = recorded();
      if (histories !== asked.histories) return false;
      if (history === null) return asked.history === null;
      const since = history.id === asked.history ? asked.head
        : asked.history === null && startedByOpening(history) ? history.rootId : null;
      if (since === null) return false;
      let step = head;
      while (step.id !== since) {
        if (step.parent === null || elsewhere(step)) return false;
        step = history.steps.get(step.parent);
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
     * @returns {Promise<{notes: string[], shown: boolean, nextReads: string|null, column: {label: string, of: number}|null, offers?: string}>} Why
     *   an element asked to be shown is not, whether it was shown as asked, what the next steps read now where it is a
     *   correction, a sentence, and which of a table's columns the view is colored by now, where there were more to choose;
     *   `offers`: how to see the values it holds of the proteins, which are shown in others
     */
    async lands(result, { show = false, signal = null, heavy = null, shownBefore = new Map() } = {}) {
      /** @type {string[]} */
      const notes = [];
      const mapping = state.getDataMapping();
      if (mapping === null) {
        if (show) notes.push('No dataset is shown now, so it is not shown.');
        return { notes, shown: false, nextReads: null, column: null };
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
      /** @type {string|null} */
      let nextReads = null;
      const own = isOwnResult(result);
      const shown = [];
      /** The overlays asked to be drawn, as the page names them. */
      const drawn = [];
      /** @type {string|null} The vector field asked to be drawn. */
      let arrows = null;
      const offers = result.elements.some(element => landsAs(element) === 'proteins') && state.getExpressionTransform().proteins !== 'dsb'
        ? { offers: `Choose DSB in a protein's legend to see its values (or for all in ${placePath(PLACES.dataMapping, PLACES.expressionValues)}).` } : {};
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
        } else if (as === 'vectors') {
          const vectors = vectorsOf(result, element);
          if (vectors === null) {
            if (shows && shownOf.has(element)) notes.push(`The arrows of obsm['${key}'] have no embedding a view can show, so they are not shown.`);
            continue;
          }
          next = binding(next, vectors);
          ref = vectors.binding.embedding;
          if (shownOf.has(element)) arrows = vectors.fieldId;
        } else if (replacesMapped(result, element)) {
          ({ mapping: next, nextReads } = correctedBy(next, /** @type {'latent'|'graph'} */ (as), key));
        } else if (as === 'graph') {
          // A graph made for one method's own use (t-SNE's neighbors) is never the dataset's: only Use as graph maps it.
          if (!own && next.knn !== key) {
            if (next.knn === null || shows) next = { ...next, knn: key };
            else notes.push(besideMapped(as, next.knn, key, await readBeside(BESIDE_MAPPED[as].input, next.knn, { result, element }, signal)));
          }
        } else if (as === 'latent') {
          // One of a modality that is not mapped (the proteins', made for the weighted neighbors) is no latent space of what is.
          if (next.latent === null && [null, next.modality ?? null].includes(element.modality ?? null)) next = { ...next, latent: key };
          else if (!own && next.latent !== null && next.latent !== key) {
            notes.push(besideMapped(as, next.latent, key, await readBeside(BESIDE_MAPPED[as].input, next.latent, { result, element }, signal)));
          }
        } else if (as === 'genes') {
          if (onMappedGenes(element, next) && (next.highlyVariable === null || (shows && next.highlyVariable !== key))) next = { ...next, highlyVariable: key };
        }
        if (!shownOf.has(element)) continue;
        if (as === 'gene') {
          shown.push({ as, key, ref: null, column: null, element });
          continue;
        }
        const fields = as === 'color' ? colorFields(element) : [];
        const field = fieldToShow(fields);
        if (as !== 'color' || field !== null) shown.push({ as, key: field?.own ?? key, ref, column: fields.length > 1 ? { label: field.label, of: fields.length } : null });
      }
      if (next !== mapping) await state.applyDataMapping(next, { origin: 'user', heavy, signal });
      if (!shows) return { notes, shown: false, nextReads, column: null, ...offers };
      let shownAsAsked = true;
      /** @type {{label: string, of: number}|null} */
      let column = null;
      if (overlay !== null) for (const each of drawn) await overlay.show(each, { signal });
      const viewId = state.getActiveViewId();
      for (const each of shown) {
        if (each.as === 'embedding' || each.as === 'components' || each.as === 'vectors') {
          await state.setViewEmbeddingRef(viewId, each.ref, { signal });
          if (each.as === 'vectors' && vectorField !== null) await vectorField.show(/** @type {string} */ (arrows));
        } else {
          if (each.as === 'gene') await whenGenesListed(state, [], signal);
          const gene = each.as === 'gene' ? leadingGene(each.element) : null;
          const index = each.as === 'gene' ? gene?.index ?? -1 : fieldIndexOf(each.key);
          if (index < 0) {
            notes.push(each.as === 'gene'
              ? `The genes ${each.key} ranks are not the ones shown now, so the view is not colored by the first of them.`
              : `Field "${each.key}" is not among the fields, so the view is not colored by it.`);
            continue;
          }
          const name = gene?.field.key ?? each.key;
          await (gene === null ? state.ensureFieldLoaded(index, { silent: true, signal }) : state.ensureVarFieldLoaded(index, { silent: true, signal }));
          await untilGraphicsBack(signal);
          // Another view came into focus while its column loaded: the person moved on, and is not overruled.
          if (state.getActiveViewId() !== viewId) {
            notes.push(`Another view came into focus while it landed, so no view is colored by "${name}".`);
            shownAsAsked = false;
            continue;
          }
          try {
            if (gene === null) state.setActiveField(index);
            else state.setActiveVarField(index);
            column = each.column;
          } catch (error) {
            // The coloring refuses a column with no value to draw before it changes anything: the result has landed,
            // and the view stays as it was.
            if (!(error instanceof UndrawableContinuousPayloadError)) throw error;
            // Its first line says what the column holds (no value, or infinities); the rest is advice for a file.
            notes.push(`${error.message.split('\n')[0]} The view keeps its colors.`);
          }
        }
      }
      return { notes, shown: shownAsAsked, nextReads, column, ...offers };
    },
    /**
     * The actions that show or use the elements of a result's row
     * (`results.js`), each as a control dispatches it: `before` the ones it
     * needs first, then its own (`type`, `params`; a function for one of the
     * view in focus as it is dispatched). A gene selection is offered as the
     * highly variable genes only when it is of the genes the data mapping
     * reads. `name`: the element each acts on, as the page names it. A table's is by one of its columns: `fields` are all of them
     * to choose among, `shown` the one the view in focus is colored by now. A
     * ranking of the genes is offered as a coloring by its first.
     *
     * @param {{id?: string, result?: string, method?: string|null, elements: Array<{slot: string, key: string, modality?: string|null, structure: string, lands: string|null}>}} row
     * @returns {Array<{label: string, name: string, type: string, params: object|(() => object), before: Array<{type: string, params: object|(() => object)}>,
     *   fields?: Array<{key: string, label: string}>, shown?: string|null}>}
     */
    showActions(row) {
      const out = [];
      const mapping = state.getDataMapping();
      const offer = (label, name, type, params, before = []) => out.push({ label, name, type, params, before });
      for (const element of row.elements) {
        const { key } = presentedRef(element);
        if (element.lands === 'embedding') {
          const ref = embeddingRef(key);
          if (ref !== null) offer('Show', key, 'view.embedding.set', ofViewInFocus(viewer, { embedding: ref }));
        } else if (element.lands === 'components') {
          // As Show when done shows them: enabled first where the mapping has not, then shown in the view in focus.
          const ref = componentsRef(key);
          if (ref === null || mapping === null) continue;
          const enabled = enabling(mapping, ref);
          const before = enabled.embeddings.enabled === mapping.embeddings.enabled ? [] : [{ type: 'mapping.set', params: { embeddings: enabled.embeddings } }];
          offer('Show', key, 'view.embedding.set', ofViewInFocus(viewer, { embedding: ref }), before);
        } else if (element.lands === 'overlay') {
          // Shown on the plot: the overlay set to this graph of groups, then switched on; a page that draws none offers
          // nothing.
          if (overlay === null) continue;
          const value = elementKey({ slot: 'uns', key: element.key, modality: element.modality ?? null });
          offer('Show', key, 'setting.set', { setting: OVERLAY_SETTINGS.enabled, value: true }, [{ type: 'setting.set', params: { setting: OVERLAY_SETTINGS.result, value } }]);
        } else if (element.lands === 'vectors') {
          // Shown on the plot: the arrows' embedding in the view in focus, the overlay set to them, then switched on.
          const result = indexOf(computedValue()).byId.get(/** @type {string} */ (row.id));
          const vectors = vectorField === null || mapping === null || result === undefined ? null : vectorsOf(result, element);
          if (vectors === null) continue;
          const bound = binding(/** @type {object} */ (mapping), vectors);
          const view = state.getActiveViewId();
          const before = [];
          if (bound !== mapping) before.push({ type: 'mapping.set', params: { embeddings: bound.embeddings, vector_fields: bound.vectorFields } });
          if (state.getViewLayoutKey(view) !== vectors.layoutKey) before.push({ type: 'view.embedding.set', params: ofViewInFocus(viewer, { embedding: vectors.binding.embedding }) });
          before.push({ type: 'setting.set', params: { setting: VECTOR_SETTINGS.field, value: vectors.fieldId } });
          offer('Show', key, 'setting.set', { setting: VECTOR_SETTINGS.enabled, value: true }, before);
        } else if (element.lands === 'color') {
          const fields = colorFields(element);
          const field = fieldToShow(fields);
          if (field === null) continue;
          offer('Color by', key, 'color.by', { field: { source: 'obs', key: field.key } });
          if (STRUCTURES[element.structure].form === 'frame') Object.assign(out[out.length - 1], { fields: fields.map(({ key: shown, label }) => ({ key: shown, label })), shown: coloredBy(fields)?.key ?? null });
        } else if (element.lands === 'gene') {
          const gene = leadingGene(element);
          if (gene !== null) offer('Color by', gene.field.key, 'color.by', { field: fieldRef(gene.field, 'var') });
        } else if (element.lands === 'graph') {
          offer('Use as graph', key, 'mapping.set', { knn: key });
        } else if (element.lands === 'latent') {
          offer('Use as latent space', key, 'mapping.set', { latent: key });
        } else if (element.lands === 'genes') {
          if (mapping !== null && onMappedGenes(element, mapping)) offer('Use as highly variable genes', key, 'mapping.set', { highly_variable: key });
        } else if (element.lands === 'matrix') {
          // Offered alone: the counts as they were measured are what is read until someone chooses these.
          if (mapping !== null && (element.modality ?? null) === (mapping.modality ?? null)) offer('Use as expression matrix', element.key, 'mapping.set', { expression: `layer:${element.key}` });
        } else if (element.lands === 'proteins') {
          // The control's own values are of the newest; an earlier one is chosen as a matrix of its modality.
          const expression = `layer:${element.key}`;
          if (state.dsbMatrixOf(element.modality) === expression) offer('Show the proteins as', element.key, 'expression.transform.set', { proteins: 'dsb' });
          else if (mapping !== null && element.modality === mapping.modality) offer('Use as expression matrix', element.key, 'mapping.set', { expression });
        }
      }
      const drawnBy = analysisShowing(row.method);
      if (drawnBy !== null) offer('Show', row.result, `analysis.${drawnBy.name}.set`, { show: true, options: { result: row.result } });
      return out;
    },
    /**
     * What a result's row offers to do with the cells its elements tell
     * apart, in the form of `showActions`: a highlight page of those a
     * confidence is not sure of (`sureFrom`), and those its flags mark to
     * leave out (`marksOut`) hidden, by all of its flags in one step. Showing
     * the result does none of it.
     *
     * @param {{elements: Array<{slot: string, key: string, modality?: string|null, structure: string, sureFrom?: number|null, marksOut?: boolean}>}} row
     * @returns {Array<{label: string, name: string, type: string, params: object, before: Array<{type: string, params: object}>}>}
     */
    cellActions(row) {
      const out = [];
      const offer = (label, name, type, params, before = []) => out.push({ label, name, type, params, before });
      const fieldOf = element => ({ source: 'obs', key: presentedRef(element).key });
      for (const element of row.elements) {
        if (typeof element.sureFrom !== 'number') continue;
        const field = fieldOf(element);
        offer('Highlight the unsure cells of', field.key, 'highlight.range', { field, min: 0, max: element.sureFrom, page: `Unsure: ${field.key}` });
      }
      const flagged = row.elements.filter(element => element.marksOut === true).map(fieldOf);
      if (flagged.length > 0) {
        // The flagged cells are the category a yes-or-no column shows as "true".
        const hides = flagged.map(field => ({ type: 'filter.category.visibility', params: { field, categories: ['true'], visible: false } }));
        const last = hides.pop();
        offer('Hide the flagged cells of', flagged.map(field => field.key).join(' and '), last.type, last.params, hides);
      }
      return out;
    },
  });
}
