/**
 * @fileoverview The empty view: a dataset is open and the live view shows no
 * embedding (its file stores none, or its data mapping enables none).
 *
 * One line over the plot, centred in the part the sidebar does not cover (the
 * viewer's presented area, as the selection bar is placed,
 * `select-bar-placement.js`): "No embedding yet · Compute one (i)". It is
 * shown exactly while the live view's positions are "no embedding" (a dataset
 * is open and the live view has no layout), as the coordinator publishes them
 * (`setPositions`, from `ui-coordinator.js` `publishPositions`, at each
 * runtime and dataset publication and each change of the live view's
 * layout): the one rule every part that needs positions follows
 * (`app/dataset/positions-availability.js`). Its words are filled here, so the
 * markup holds none.
 *
 * Compute one opens the row that computes an embedding
 * (`analysis.open`, a step as opening any row is) at its UMAP, with the
 * keyboard on its Run (`focusComputeMethod`, page chrome): its line names
 * what UMAP needs first and what it costs. Nothing runs: the person presses
 * Run there. The (i) says what still works and how to draw the
 * cells; under its title, what the opening found of an embedding
 * (`adapter.noEmbeddingNotes()`: where this kind of input keeps one, and what
 * its `obsm` holds). The words are `app/compute/no-embedding.js`'s.
 *
 * @module ui/modules/empty-view
 */

import { dispatchFromControl } from '../../actions/control-dispatch.js';
import { focusComputeMethod } from '../../compute/ui/install.js';
import { COMPUTE_ONE, EMBEDDING_METHOD, EMBEDDING_ROW, NO_EMBEDDING_YET } from '../../compute/no-embedding.js';
import { requirePositions } from '../../dataset/positions-availability.js';

/** The plot's accessible name while it shows cells, and while it shows none. */
const PLOT_NAME = 'Single-cell embedding plot';
const EMPTY_PLOT_NAME = `View 1: ${NO_EMBEDDING_YET.toLowerCase()}`;

/**
 * @param {object} options
 * @param {any} options.viewer
 * @param {{root: HTMLElement, text: HTMLElement, compute: HTMLButtonElement, notes: HTMLElement, canvas: HTMLCanvasElement}} options.dom
 * @param {() => ({noEmbeddingNotes: () => {hint: string|null, detail: string|null}}|null)} options.getAdapter -
 *   The adapter of the dataset shown, or null
 * @returns {{setPositions: (positions: import('../../dataset/positions-availability.js').Positions) => void, isShown: () => boolean, destroy: () => void}}
 */
export function initEmptyView({ viewer, dom, getAdapter }) {
  const { root, text, compute, notes, canvas } = dom;
  for (const [name, element] of Object.entries({ root, text, compute, notes, canvas })) {
    if (!(element instanceof HTMLElement)) throw new TypeError(`The empty view needs its ${name} element.`);
  }
  text.textContent = NO_EMBEDDING_YET;
  compute.textContent = COMPUTE_ONE;
  const listening = new AbortController();
  let destroyed = false;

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
   * named for it. The notes are written each time it is told so, since
   * another dataset with no embedding has other notes.
   *
   * @param {import('../../dataset/positions-availability.js').Positions} positions
   */
  function setPositions(positions) {
    const show = requirePositions(positions) === 'no-embedding';
    if (destroyed) return;
    root.hidden = !show;
    canvas.setAttribute('aria-label', show ? EMPTY_PLOT_NAME : PLOT_NAME);
    if (show) writeNotes();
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

  compute.addEventListener('click', () => {
    void dispatchFromControl('analysis.open', { analysis: EMBEDDING_ROW }, { category: 'analysis' }).then(done => {
      if (done !== null) focusComputeMethod(EMBEDDING_METHOD);
    });
  }, { signal: listening.signal });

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
