/**
 * @fileoverview What fills a phone's screen while no dialog is open: the
 * panel, a sheet over the whole of it, else the open chat, which ends where
 * the window does. The notices stand beside it as they do beside a dialog
 * (`beside-dialog.js`), so none lies over what a person reads there.
 *
 * @module ui/components/phone-fill
 */

import { PHONE_LAYOUT_QUERY } from '../../sidebar-metrics.js';
import { mediaMatches, onMediaChange } from '../../../utils/media-query.js';

/**
 * @typedef {import('./beside-dialog.js').Box} Box
 * @typedef {{element: HTMLElement, card: Box, lineRoom: Box|null}} Fill - What fills the screen, the part of the
 *   window it takes, and the empty part of it a line may stand in
 */

/**
 * @param {Document} doc
 * @param {() => void} onChange - The panel or the chat opened or closed, or the window became a phone's or stopped
 *   being one
 * @returns {() => Fill|null} what fills the screen now; null: nothing, or the window is no phone
 */
export function watchPhoneFill(doc, onChange) {
  const view = doc.defaultView;
  const sidebar = doc.getElementById('sidebar');
  const toggle = doc.getElementById('sidebar-toggle');
  const dock = doc.getElementById('agent-dock');
  const watched = new view.MutationObserver(onChange);
  if (sidebar !== null) watched.observe(sidebar, { attributes: true, attributeFilter: ['class'] });
  if (dock !== null) watched.observe(dock, { attributes: true, attributeFilter: ['data-chat-open'] });
  onMediaChange(view, PHONE_LAYOUT_QUERY, onChange);
  return () => {
    if (!mediaMatches(view, PHONE_LAYOUT_QUERY)) return null;
    const { clientWidth: width, clientHeight: height } = doc.documentElement;
    // Before the panel's code runs, the head's bootstrap says on the root that the panel is closed.
    const closed = sidebar === null || toggle === null || sidebar.classList.contains('hidden') || doc.documentElement.dataset.phoneSheet === 'peek';
    if (!closed) {
      // The strip the panel's close button stands in is empty beside it, and as high as the line.
      const strip = parseFloat(view.getComputedStyle(sidebar).paddingTop) || 0;
      return {
        element: sidebar,
        card: { left: 0, top: 0, right: width, bottom: height },
        lineRoom: { left: 0, top: 0, right: width - toggle.offsetWidth, bottom: strip },
      };
    }
    if (dock?.dataset.chatOpen === 'true' && dock.getClientRects().length > 0) {
      return { element: dock, card: { left: 0, top: dock.getBoundingClientRect().top, right: width, bottom: height }, lineRoom: null };
    }
    return null;
  };
}
