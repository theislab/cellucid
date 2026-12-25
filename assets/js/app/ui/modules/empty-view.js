/**
 * @fileoverview The empty view: a dataset is open and the live view shows no
 * embedding (its file stores none, or its data mapping enables none).
 *
 * One line over the plot, centred in the part the sidebar does not cover (the
 * viewer's presented area, as the selection bar is placed,
 * `select-bar-placement.js`): "No map yet · Make a UMAP (i)", or, where
 * the file stores coordinates that are not on, "No map on · Show
 * coords · Make a UMAP (i)" (`state.getStoredEmbeddingToShow`). It is
 * shown exactly while the live view's positions are "no embedding" (a dataset
 * is open and the live view has no layout), as the coordinator publishes them
 * (`setPositions`, from `ui-coordinator.js` `publishPositions`, at each
 * runtime and dataset publication and each change of the live view's
 * layout): the one rule every part that needs positions follows
 * (`app/dataset/positions-availability.js`). Its words are filled here, so the
 * markup holds none.
 *
 * Its two buttons do what those of the line "Map" do (`no-map-offers.js`):
 * show the stored one, or open the row that makes one. The (i) says what still works and how to draw the
 * cells; under its title, what the opening found of an embedding
 * (`adapter.noEmbeddingNotes()`: where this kind of input keeps one, and what
 * its `obsm` holds). The words are `app/compute/no-embedding.js`'s.
 *
 * @module ui/modules/empty-view
 */

import { MAKE_ONE, NO_EMBEDDING_ON, NO_EMBEDDING_YET, showStored } from '../../compute/no-embedding.js';
import { requirePositions } from '../../dataset/positions-availability.js';
import { openMapMaker, showStoredMap } from './no-map-offers.js';
import { writeText } from '../../utils/dom-utils.js';

/** The plot's accessible name while it shows cells, and while it shows none. */
const PLOT_NAME = 'Single-cell embedding plot';
const emptyPlotName = line => `View 1: ${line.toLowerCase()}`;

/**
 * @param {object} options
 * @param {any} options.viewer
 * @param {{getStoredEmbeddingToShow: () => ({key: string, columns: number[]}|null)}} options.state
 * @param {{root: HTMLElement, text: HTMLElement, stored: HTMLElement, show: HTMLButtonElement, showWords: HTMLElement, compute: HTMLButtonElement, notes: HTMLElement, canvas: HTMLCanvasElement}} options.dom -
 *   `stored`: `show` with the dot before it
 * @param {() => ({noEmbeddingNotes: () => {hint: string|null, detail: string|null}}|null)} options.getAdapter -
 *   The adapter of the dataset shown, or null
 * @returns {{setPositions: (positions: import('../../dataset/positions-availability.js').Positions) => void, isShown: () => boolean, destroy: () => void}}
 */
export function initEmptyView({ viewer, state, dom, getAdapter }) {
  const { root, text, stored, show, showWords, compute, notes, canvas } = dom;
  for (const [name, element] of Object.entries({ root, text, stored, show, showWords, compute, notes, canvas })) {
    if (!(element instanceof HTMLElement)) throw new TypeError(`The empty view needs its ${name} element.`);
  }
  writeText(compute, MAKE_ONE);
  const listening = new AbortController();
  let destroyed = false;
  /** The stored embedding the line offers, or null. @type {{key: string, columns: number[]}|null} */
  let offered = null;

  /** The line's words, and the stored embedding it offers. */
  function writeLine() {
    offered = state.getStoredEmbeddingToShow();
    text.textContent = offered === null ? NO_EMBEDDING_YET : NO_EMBEDDING_ON;
    writeText(showWords, offered === null ? '' : showStored(offered.key));
    show.title = offered === null ? '' : `Show obsm['${offered.key}'], which the file stores`;
    stored.hidden = offered === null;
  }

  /** What the opening found of an embedding, under the tip's title. */
  function writeNotes() {
    let found = { hint: null, detail: null };
    try {
      found = getAdapter()?.noEmbeddingNotes?.() ?? found;
    } catch {
      // The dataset was replaced as it was asked: its publication writes them again.
    }
    notes.textContent = [found.hint, found.detail].filter(line => typeof line === 'string' && line.length > 0).join(' ');
    notes.hidden = notes.textContent.length === 0;
  }

  /**
   * Shown exactly while the positions are "no embedding", with the plot
   * named for it. The line and the notes are written each time it is told so,
   * since another dataset with no embedding has others.
   *
   * @param {import('../../dataset/positions-availability.js').Positions} positions
   */
  function setPositions(positions) {
    const empty = requirePositions(positions) === 'no-embedding';
    if (destroyed) return;
    if (empty) {
      writeLine();
      writeNotes();
    }
    root.hidden = !empty;
    canvas.setAttribute('aria-label', empty ? emptyPlotName(text.textContent) : PLOT_NAME);
  }

  /** Centre the line in the presented area of the view grid. */
  function place(layout) {
    const area = layout?.presentedArea;
    if (!area || !(area.cssWidth > 0) || !(area.cssHeight > 0)) return;
    root.style.setProperty('--empty-view-presented-top', `${area.cssTop}px`);
    root.style.setProperty('--empty-view-presented-left', `${area.cssLeft}px`);
    root.style.setProperty('--empty-view-presented-width', `${area.cssWidth}px`);
    root.style.setProperty('--empty-view-presented-height', `${area.cssHeight}px`);
  }

  show.addEventListener('click', () => {
    if (offered === null) return;
    void showStoredMap(offered).then(shown => {
      // The line is gone with the button pressed: the keyboard goes on at what it drew.
      if (shown && root.hidden) canvas.focus({ preventScroll: true });
    });
  }, { signal: listening.signal });

  compute.addEventListener('click', () => { void openMapMaker(); }, { signal: listening.signal });

  const stopPlacement = viewer.onPresentedLayoutChange(place);
  place(viewer.getPresentedLayout?.() ?? null);

  return {
    setPositions,
    isShown: () => !root.hidden,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      listening.abort();
      stopPlacement?.();
      root.hidden = true;
      canvas.setAttribute('aria-label', PLOT_NAME);
    },
  };
}
