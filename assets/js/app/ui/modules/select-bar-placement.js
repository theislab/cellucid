/**
 * @fileoverview Where the selection bar sits over the plot.
 *
 * The bar (`#select-bar`) belongs to the part of the plot the sidebar does not
 * cover, so it is centered there rather than in the window. That region is not
 * measured here: it is the viewer's presented area (`presentedArea` of
 * `viewer.getPresentedLayout()`), the one rectangle the view grid is laid out
 * in, delivered by `viewer.onPresentedLayoutChange`. The bar and the grid
 * therefore read the same numbers and cannot disagree. The canvas fills the
 * window from its top-left corner, so canvas-local CSS pixels are also the
 * viewport pixels the bar's fixed box is laid out in.
 *
 * The bar's height is published as `--select-bar-block-size`, so
 * notifications and the agents' dock, which share the bottom edge, stack
 * above it instead of covering it. It is published to the elements that
 * read it (`ui/core/published-lengths.js`), never set on the root: the bar
 * changes height as a selection goes on, and a write restyles those
 * elements and nothing else.
 *
 * @module ui/modules/select-bar-placement
 */

import { publishLength, withdrawLength } from '../core/published-lengths.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * Center the bar in the presented area of one resolved layout.
 *
 * @param {HTMLElement} bar
 * @param {{presentedArea: {cssLeft: number, cssWidth: number}}} layout
 */
export function placeSelectBar(bar, layout) {
  const area = layout?.presentedArea;
  if (
    !area
    || !Number.isFinite(area.cssLeft)
    || !Number.isFinite(area.cssWidth)
    || area.cssLeft < 0
    || area.cssWidth <= 0
  ) {
    throw new ContractError('selection-bar-layout', 'Selection bar placement requires one presented layout.');
  }
  bar.style.setProperty('--select-bar-presented-left', `${area.cssLeft}px`);
  bar.style.setProperty('--select-bar-presented-width', `${area.cssWidth}px`);
}

/**
 * @param {object} options
 * @param {HTMLElement} options.bar the `#select-bar` element
 * @returns {{place: (layout: Object) => void, destroy: () => void}}
 */
export function initSelectBarPlacement({ bar }) {
  if (!(bar instanceof HTMLElement)) {
    throw new ContractError('selection-bar-element', 'Selection bar placement requires the bar HTMLElement.');
  }
  const card = bar.firstElementChild;
  if (!(card instanceof HTMLElement)) {
    throw new ContractError('selection-bar-card', 'Selection bar placement requires the bar card.');
  }
  const root = bar.ownerDocument.documentElement;
  if (typeof ResizeObserver !== 'function') {
    throw Object.assign(new Error('Selection bar placement requires ResizeObserver support.'), { code: 'selection-bar-resize-observer' });
  }
  let destroyed = false;

  // A hidden bar has no box, so the reserved height falls back to zero.
  const publishBlockSize = () => {
    if (destroyed) return;
    const height = card.getBoundingClientRect().height;
    const bottom = height > 0 ? bar.getBoundingClientRect().bottom : 0;
    const reserved = height > 0 ? Math.max(0, root.clientHeight - bottom) + height : 0;
    publishLength(bar.ownerDocument, '--select-bar-block-size', `${Math.ceil(reserved)}px`);
  };
  const observer = new ResizeObserver(publishBlockSize);
  observer.observe(card);
  // The reserved height counts how far above the window's foot the bar
  // stands, which another window changes with the card's size as it was: a
  // phone turned upright gets the panel's bar under it.
  const view = bar.ownerDocument.defaultView;
  view.addEventListener('resize', publishBlockSize);
  publishBlockSize();

  return {
    place(layout) {
      if (destroyed) return;
      placeSelectBar(bar, layout);
      // The panel opens, closes or turns into the phone's sheet after the window's `resize`: the bar then stands
      // elsewhere, or is shown again, its card as large as it was.
      publishBlockSize();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      observer.disconnect();
      view.removeEventListener('resize', publishBlockSize);
      withdrawLength(bar.ownerDocument, '--select-bar-block-size');
    }
  };
}
