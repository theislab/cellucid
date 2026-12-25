/**
 * @fileoverview The line "Map" that leads Coloring & filtering, the section a
 * dataset opens on: the one place for the map of the selected view, and the
 * keyboard's 1/2/3 gesture.
 *
 * A view shows one of the dataset's enabled representations (Session › Data
 * mapping), of any dimension; its dimension is the representation's. The line
 * (`#map-controls`) edits the view selected in Compare views, and its label
 * says which once there are several ("View 2 map"). It holds what there is to
 * choose and nothing else:
 *
 * - **2D 3D**, while the map shown has both (`mapsInTwoDimensions`: UMAP's
 *   two, not UMAP's and t-SNE's): that there is a 3D one is seen while the
 *   flat one is shown.
 * - **The menu** (`#view-representation-select`), while a map is on that no
 *   button shows: a map that has both is one entry ("UMAP"), and the buttons
 *   say which; every other representation follows with its dimension, grouped
 *   by it ("PCA (unintegrated) · 2D").
 * - **No map yet**, exactly while the line on the empty plot says it
 *   (`setPositions`), with the same ways on (`no-map-offers.js`).
 *
 * With one map and nothing to choose there is no line.
 *
 * Pressing 1, 2 or 3 shows that dimension's default representation in the
 * selected view; pressed again, it steps through that dimension's enabled
 * representations, and a short notice names what is shown and its place in
 * the cycle ("2D · t-SNE (2 of 3)").
 *
 * All are actions implemented here (`app/actions/definitions/views.js`):
 * `view.embedding.set` names the embedding by its obsm key and columns,
 * `view.embedding.default` and `view.embedding.cycle` by its dimension. An
 * embedding without a data mapping name (the in-memory benchmark scene's) is
 * chosen by its dimension when it is that dimension's default, and otherwise
 * only through the 1, 2 and 3 keys: a step names what it shows, and such an
 * embedding has no name another dataset could have.
 *
 * @module ui/modules/representation-controls
 */

import { notices } from '../../../utils/notices.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { MAKE_ONE, NO_EMBEDDING_ON, NO_EMBEDDING_YET, showStored } from '../../compute/no-embedding.js';
import { positionsOf, positionsRefusal, requirePositions } from '../../dataset/positions-availability.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { ofViewInFocus, resolveViewName, viewLabelOf, viewNameOf, withViewLabel } from '../../actions/targets/views.js';
import { throwIfAborted } from '../../../utils/abort.js';
import { writeText } from '../../utils/dom-utils.js';
import { mapsInTwoDimensions, representationOptionText } from '../../../data/representation-names.js';
import { openMapMaker, showStoredMap } from './no-map-offers.js';

const CYCLE_NOTICE_MS = 2200;

/**
 * The hover text of one option: what it is read from, and whether it is the
 * dataset's default for its dimension.
 *
 * @param {{label: string, dimension: number, isDefault: boolean}} representation
 * @returns {string}
 */
export function representationOptionTitle(representation) {
  const role = representation.isDefault
    ? `The ${representation.dimension}D default`
    : `A ${representation.dimension}D embedding`;
  return `${role} of this dataset (${representation.label}).`;
}

/** The dimension a button of the line shows. */
const dimensionOf = button => Number(button.dataset.dimension);

/** A refusal the state says in one sentence (an embedding it cannot show). */
function asRefusal(error) {
  return error instanceof RangeError ? new ActionRefused(error.marked ?? error.message, { code: 'embedding-unshowable', cause: error }) : error;
}

function noEmbeddingOfDimension(dimension) {
  return `No ${dimension}D embedding is on. Turn one on in ${placePath(PLACES.session, PLACES.dataMapping)}.`;
}

/**
 * Why a dimension key or step cannot switch, as a refusal: no dataset is
 * open, or no embedding is on at all (the data mapping enables none, so the
 * live view shows none), both by the positions rule
 * (`app/dataset/positions-availability.js`) and `unavailable`; or none of that
 * dimension is on, which the data mapping changes.
 *
 * @param {{pointCount: number}} state
 * @param {readonly {dimension: number}[]} representations - The enabled ones
 * @param {number} dimension
 * @returns {ActionRefused}
 */
function cannotSwitchTo(state, representations, dimension) {
  const positions = positionsOf({ cells: state.pointCount > 0, layout: representations.length > 0 });
  const unavailable = positionsRefusal(positions, 'switch dimensions');
  return unavailable === null
    ? new ActionRefused(noEmbeddingOfDimension(dimension), { code: 'no-embedding-of-dimension' })
    : new ActionRefused(unavailable, { code: 'no-positions' });
}

/**
 * @param {object} options
 * @param {object} options.state
 * @param {object} options.viewer names the views (`app/actions/targets/views.js`)
 * @param {{line: HTMLElement, label: HTMLElement, dimensionGroup: HTMLElement, dimensions: HTMLButtonElement[], select: HTMLSelectElement,
 *   none: HTMLElement, offers: HTMLElement, showStored: HTMLButtonElement, make: HTMLButtonElement, after: HTMLElement}} options.dom
 *   `dimensionGroup` holds the 2D and 3D buttons (`dimensions`, each with its `data-dimension`), `none` the words of the
 *   empty state and `offers` its two buttons; `after` is the control that follows the line
 * @param {{viewLabel: (viewId: string) => string|null, onViewBadgesMaybeChanged: () => void}} options.callbacks
 *   `viewLabel` names the view the line edits ("View 2", or "View 2 "Early"" for a view with a name), or null while
 *   only one view is open.
 */
export function initRepresentationControls({ state, viewer, dom, callbacks }) {
  for (const methodName of [
    'cycleRepresentation',
    'getActiveViewId',
    'getEnabledRepresentations',
    'getStoredEmbeddingToShow',
    'getViewLayoutKey',
    'on',
    'requireEmbeddingShown',
    'setViewEmbeddingRef',
    'showDefaultRepresentation',
  ]) {
    if (typeof state?.[methodName] !== 'function') {
      throw new TypeError(`Representation controls require state.${methodName}().`);
    }
  }
  for (const methodName of ['getFocusedViewId', 'getLiveViewHidden', 'getSnapshotViews']) {
    if (typeof viewer?.[methodName] !== 'function') {
      throw new TypeError(`Representation controls require viewer.${methodName}().`);
    }
  }
  if (
    !['line', 'label', 'dimensionGroup', 'none', 'offers', 'showStored', 'make', 'after'].every(part => dom?.[part] instanceof HTMLElement) ||
    !(dom.select instanceof HTMLSelectElement) ||
    !(Array.isArray(dom.dimensions) && dom.dimensions.every(button => button instanceof HTMLElement))
  ) {
    throw new TypeError(
      'Representation controls require the map line with its label, its dimension buttons, its select and its empty state, and the control after it.'
    );
  }
  if (
    typeof callbacks?.viewLabel !== 'function' ||
    typeof callbacks.onViewBadgesMaybeChanged !== 'function'
  ) {
    throw new TypeError(
      'Representation controls require viewLabel() and onViewBadgesMaybeChanged().'
    );
  }
  const { line, label, dimensionGroup, dimensions, select, none, offers, make, after } = dom;
  const showButton = dom.showStored;
  writeText(make, MAKE_ONE);
  const ownerDocument = select.ownerDocument;
  const lifecycle = new AbortController();
  let destroyed = false;
  let busy = false;
  /** The embedding chosen on the line while its switch is under way, which it names meanwhile; else null. */
  let chosen = null;
  /** What a key or a button asked for during a switch, to be done after it. @type {(() => Promise<void>)|null} */
  let waiting = null;
  let cycleNoticeId = null;
  /** Whether a dataset is open and the live view has no map: the line's empty state. */
  let empty = false;
  /** The stored map the empty state offers, or null. @type {{key: string, columns: number[]}|null} */
  let stored = null;

  function selectedLayoutKey(viewId) {
    try {
      return state.getViewLayoutKey(viewId);
    } catch {
      return null;
    }
  }

  /** What the empty state says and offers, in the words of the line on the plot. */
  function renderEmpty() {
    stored = state.getStoredEmbeddingToShow();
    none.textContent = stored === null ? NO_EMBEDDING_YET : NO_EMBEDDING_ON;
    showButton.hidden = stored === null;
    writeText(showButton, stored === null ? '' : showStored(stored.key));
    showButton.title = stored === null ? '' : `Show obsm['${stored.key}'], which the file stores`;
  }

  /** The representation a button shows: that dimension of the map shown, where it has both. */
  const targetOf = (dimension, map) => (dimension === 2 ? map?.flat : map?.deep);
  const hasBoth = (maps, shown) => maps.find(map => map.flat === shown || map.deep === shown);

  /** One option of the menu: `representation` is what choosing it shows. */
  function optionOf(representation, text) {
    const option = ownerDocument.createElement('option');
    option.value = representation.layoutKey;
    option.textContent = text;
    option.title = representationOptionTitle(representation);
    return option;
  }

  function render() {
    if (destroyed) return;
    const representations = state.getEnabledRepresentations();
    const viewId = state.getActiveViewId();
    const current = selectedLayoutKey(viewId);
    const named = representations.some(item => item.layoutKey === chosen) ? chosen : current;
    const shown = representations.find(item => item.layoutKey === named);
    // The number names the view beside the buttons; its name, of any length, is the label's title.
    const viewName = callbacks.viewLabel(viewId);
    label.textContent = viewName === null ? 'Map' : `${viewNameOf(viewer, viewId)} map`;
    label.title = viewName ?? '';
    none.hidden = !empty;
    offers.hidden = !empty;
    if (empty) renderEmpty();
    const maps = mapsInTwoDimensions(representations);
    const map = hasBoth(maps, shown);
    const targets = dimensions.map(button => targetOf(dimensionOf(button), map));
    const onButtons = map === undefined ? [shown] : targets;
    dimensionGroup.hidden = map === undefined;
    select.hidden = shown === undefined || representations.every(item => onButtons.includes(item));
    line.hidden = !empty && dimensionGroup.hidden && select.hidden;
    if (shown === undefined) {
      select.replaceChildren();
      return;
    }
    // A map that has both is chosen in the dimension the view shows, in 2D from a 1D one.
    const options = maps.map(({ text, flat, deep }) => optionOf(shown.dimension === 3 ? deep : flat, text));
    const inMaps = new Set(maps.flatMap(({ flat, deep }) => [flat, deep]));
    const groups = new Map();
    for (const representation of representations) {
      if (inMaps.has(representation)) continue;
      if (!groups.has(representation.dimension)) {
        const group = ownerDocument.createElement('optgroup');
        group.label = `${representation.dimension}D`;
        groups.set(representation.dimension, group);
      }
      groups.get(representation.dimension).appendChild(optionOf(representation, representationOptionText(representation)));
    }
    select.replaceChildren(...options, ...groups.values());
    select.value = shown.layoutKey;
    select.title = representationOptionTitle(shown);
    setControlAvailability(select, busy ? 'another embedding is being shown; try again once it is' : null);
    dimensions.forEach((button, index) => {
      const target = targets[index];
      const dimension = dimensionOf(button);
      button.setAttribute('aria-pressed', String(shown.dimension === dimension));
      button.title = target === undefined ? '' : `${representationOptionText(target)}${target.isDefault ? ` (key ${dimension})` : ''}`;
    });
  }

  /**
   * The empty state is shown exactly while the positions are "no embedding",
   * as the line on the plot is (`empty-view.js`); written each time, since
   * another dataset with no map stores another, or none.
   *
   * @param {import('../../dataset/positions-availability.js').Positions} positions
   */
  function setPositions(positions) {
    empty = requirePositions(positions) === 'no-embedding';
    render();
  }

  /** What `layoutKey` is called in a notice: "t-SNE". */
  function nameOf(layoutKey) {
    return state.getEnabledRepresentations().find(item => item.layoutKey === layoutKey)?.name ?? layoutKey;
  }

  /**
   * The action that shows `layoutKey` in the view in focus: by its embedding,
   * or by its dimension when it has no name but is its dimension's default.
   */
  function showAction(layoutKey) {
    const representation = state.getEnabledRepresentations().find(item => item.layoutKey === layoutKey);
    if (representation === undefined) {
      throw new ActionRefused(`${layoutKey} is not an embedding this dataset shows.`, { code: 'no-such-embedding' });
    }
    if (representation.ref !== null && representation.ref !== undefined) {
      return ['view.embedding.set', ofViewInFocus(viewer, { embedding: { key: representation.ref.key, columns: [...representation.ref.columns] } })];
    }
    if (representation.isDefault) {
      return ['view.embedding.default', ofViewInFocus(viewer, { dimension: representation.dimension })];
    }
    throw new ActionRefused(
      `${representation.name} has no data mapping name a step could record; the ${representation.dimension} key steps through it.`, { code: 'embedding-unnamed' }
    );
  }

  /**
   * Run one action of this picker, with the picker busy meanwhile, naming
   * the embedding `layoutKey` chosen in it (null: a key's); a failure
   * is said in one notice and the picker shows what the view shows.
   */
  async function act(build, layoutKey = null) {
    if (destroyed || busy) return null;
    busy = true;
    chosen = layoutKey;
    render();
    const notifications = notices;
    try {
      const [type, params] = build();
      const { outcome } = await getActions().dispatch(type, params);
      if (destroyed) return null;
      callbacks.onViewBadgesMaybeChanged();
      return outcome;
    } catch (error) {
      if (destroyed || (error instanceof ActionRefused && error.kind === 'superseded')) return null;
      notifications.error(
        error instanceof Error ? error.message : 'The view could not switch embedding.',
        { category: 'dimension' }
      );
      return null;
    } finally {
      busy = false;
      chosen = null;
      if (!destroyed) {
        render();
        const next = waiting;
        waiting = null;
        if (next !== null) void next();
      }
    }
  }

  /**
   * The keyboard gesture for one dimension, on the selected view.
   *
   * @param {number} dimension
   * @returns {Promise<void>}
   */
  async function cycle(dimension) {
    if (destroyed) return;
    const representations = state.getEnabledRepresentations();
    if (!representations.some(item => item.dimension === dimension)) {
      notices.info(cannotSwitchTo(state, representations, dimension).message, {
        category: 'dimension', duration: CYCLE_NOTICE_MS,
      });
      return;
    }
    // A key pressed while a switch finishes is done next, not dropped: the last one, so a held key
    // does not queue a switch per repeat.
    if (busy) {
      waiting = () => cycle(dimension);
      return;
    }
    const outcome = await act(() => [
      'view.embedding.cycle',
      ofViewInFocus(viewer, { dimension }),
    ]);
    if (outcome === null || destroyed) return;
    const notifications = notices;
    const text = `${dimension}D · ${outcome.embedding}` +
      (outcome.count > 1 ? ` (${outcome.position} of ${outcome.count})` : '');
    if (cycleNoticeId !== null && notifications.hasNotification(cycleNoticeId)) {
      notifications.dismiss(cycleNoticeId);
    }
    cycleNoticeId = notifications.info(text, {
      category: 'dimension',
      duration: CYCLE_NOTICE_MS,
    });
  }

  /**
   * A button of the line: that dimension of the map shown, in the selected
   * view; nothing when the view shows it already.
   *
   * @param {number} dimension
   * @returns {Promise<void>}
   */
  async function showDimension(dimension) {
    if (destroyed) return;
    if (busy) {
      waiting = () => showDimension(dimension);
      return;
    }
    const representations = state.getEnabledRepresentations();
    const shown = representations.find(item => item.layoutKey === selectedLayoutKey(state.getActiveViewId()));
    const target = targetOf(dimension, hasBoth(mapsInTwoDimensions(representations), shown));
    if (target === undefined || shown?.dimension === dimension) return;
    await act(() => (target.isDefault
      ? ['view.embedding.default', ofViewInFocus(viewer, { dimension })]
      : showAction(target.layoutKey)), target.layoutKey);
  }

  // The actions this picker, the buttons and the keys implement (`definitions/views.js`).
  function requireOpen() {
    if (destroyed) throw new ActionRefused('The representation controls are closed.', { code: 'controls-closed' });
  }
  const actions = getActions();
  // Each view shows an embedding of its own: a choice for one never ends the choice for another.
  // One that names nothing this dataset shows is refused here, before it ends the one before.
  const aimAt = view => ({ id: resolveViewName(viewer, view), name: view });
  const requireDimension = dimension => {
    const representations = state.getEnabledRepresentations();
    if (!representations.some(item => item.dimension === dimension)) throw cannotSwitchTo(state, representations, dimension);
  };
  const withdrawals = [
    actions.provide('view.embedding.set', async ({ view, embedding }, { signal }) => {
      requireOpen();
      const viewId = resolveViewName(viewer, view);
      throwIfAborted(signal);
      try {
        await state.setViewEmbeddingRef(viewId, embedding, { signal });
      } catch (error) {
        throw asRefusal(error);
      }
      // The step names it as the picker does ("UMAP · 2D").
      const shown = state.getEnabledRepresentations().find(item => item.ref?.key === embedding.key
        && item.ref.columns.length === embedding.columns.length
        && item.ref.columns.every((column, index) => column === embedding.columns[index]));
      return withViewLabel(viewLabelOf(viewer, viewId), shown === undefined ? { view } : { view, embedding: representationOptionText(shown) });
    }, {
      aim: ({ view, embedding }) => {
        const aim = aimAt(view);
        try {
          state.requireEmbeddingShown(embedding);
        } catch (error) {
          throw asRefusal(error);
        }
        return aim;
      },
    }),
    actions.provide('view.embedding.default', async ({ view, dimension }, { signal }) => {
      requireOpen();
      const viewId = resolveViewName(viewer, view);
      requireDimension(dimension);
      throwIfAborted(signal);
      let layoutKey;
      try {
        layoutKey = await state.showDefaultRepresentation(viewId, dimension, { signal });
      } catch (error) {
        throw asRefusal(error);
      }
      return withViewLabel(viewLabelOf(viewer, viewId), { view, embedding: nameOf(layoutKey) });
    }, {
      aim: ({ view, dimension }) => {
        const aim = aimAt(view);
        requireDimension(dimension);
        return aim;
      },
    }),
    actions.provide('view.embedding.cycle', async ({ view, dimension }, { signal }) => {
      requireOpen();
      const viewId = resolveViewName(viewer, view);
      requireDimension(dimension);
      throwIfAborted(signal);
      let result;
      try {
        result = await state.cycleRepresentation(viewId, dimension, { signal });
      } catch (error) {
        throw asRefusal(error);
      }
      return withViewLabel(viewLabelOf(viewer, viewId), { view, embedding: nameOf(result.layoutKey), position: result.position, count: result.count });
    }),
  ];

  select.addEventListener('change', () => {
    if (destroyed) return;
    const layoutKey = select.value;
    void act(() => showAction(layoutKey), layoutKey);
  }, { signal: lifecycle.signal });

  for (const button of dimensions) {
    button.addEventListener('click', () => {
      void showDimension(dimensionOf(button));
    }, { signal: lifecycle.signal });
  }

  showButton.addEventListener('click', () => {
    if (stored === null) return;
    void showStoredMap(stored).then(shown => {
      // The empty state is gone with the button pressed: the keyboard goes on at the next control.
      if (shown && !destroyed && !empty) (select.hidden ? after : select).focus({ preventScroll: true });
    });
  }, { signal: lifecycle.signal });
  make.addEventListener('click', () => { void openMapMaker(); }, { signal: lifecycle.signal });

  const unsubscribes = [
    state.on('view:representation-changed', () => {
      if (!busy) render();
    }),
    state.on('mapping:changed', () => {
      if (!busy) render();
    }),
  ];

  render();

  return {
    render,
    setPositions,
    cycle,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      lifecycle.abort();
      for (const unsubscribe of unsubscribes) unsubscribe();
      for (const withdraw of withdrawals) withdraw();
    },
  };
}
