/**
 * @fileoverview A figure card opened: its picture large, in the expanded
 * view every analysis plot opens in (`analysis/ui/components/modal.js`:
 * moved, resized, Escape and the backdrop close it, and the focus goes back
 * to the card), with its caption as the title and the picture's PNG.
 *
 * While the card is live the picture is drawn again at the size the view
 * gives it (`redraw`, the read that drew it, `figure-card.js`), so it is as
 * sharp as the view is large; otherwise it shows the picture as drawn.
 *
 * @module app/agent/chat/figure-modal
 */

import { createAnalysisModal, offerPanes, openModal } from '../../analysis/ui/components/modal.js';
import { downloadBlob } from '../../utils/download.js';
import { sayFailure } from '../../../utils/errors.js';

/**
 * Open a figure.
 * @param {{
 *   opener: HTMLElement,
 *   caption: string,
 *   fileName: string,
 *   image: {blob: Blob, url: string}|null,
 *   redraw: ((size: {width: number, height: number}) => Promise<Blob>)|null,
 *   status: string,
 * }} figure - `opener`: the card's control that opens it, which gets the focus back; `image`: the picture as
 *   drawn (null when none is here); `redraw`: draws it again at a size (null when the card is not live); `status`:
 *   the card's line, said under the picture
 * @returns {boolean} whether it opened
 */
export function openFigureModal({ opener, caption, fileName, image, redraw, status }) {
  let shown = image?.blob ?? null;
  /** The larger picture's address, its own: let go when the view closes. */
  let larger = null;
  const modal = /** @type {any} */ (createAnalysisModal({
    onClose: () => {
      if (larger !== null) URL.revokeObjectURL(larger);
      larger = null;
    },
    onExportPNG: () => {
      if (shown !== null) downloadBlob(shown, `${fileName}.png`);
    },
  }));
  modal.classList.add('chat-figure-modal');
  modal._title.textContent = caption;
  const picture = modal.ownerDocument.createElement('img');
  picture.className = 'chat-figure-modal-image';
  picture.alt = caption;
  const line = modal.ownerDocument.createElement('p');
  line.className = 'chat-figure-modal-status';
  line.textContent = status;
  if (image !== null) picture.src = image.url;
  modal._plotContainer.append(picture, line);
  // A picture has no options, statistics or analysis beside it: only its Export row stands.
  offerPanes(modal);
  if (!openModal(modal, { opener })) return false;
  if (redraw !== null) {
    const box = modal._plotContainer.getBoundingClientRect();
    const size = { width: Math.max(100, Math.round(box.width)), height: Math.max(100, Math.round(box.height - line.offsetHeight)) };
    void redraw(size).then(blob => {
      if (!modal.open) return;
      shown = blob;
      larger = URL.createObjectURL(blob);
      picture.src = larger;
    }, error => {
      if (modal.open) line.textContent = `${status} · Could not draw it larger: ${sayFailure(error)}`;
    });
  }
  return true;
}
