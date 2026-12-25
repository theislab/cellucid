/**
 * @fileoverview What fills a phone's screen while no dialog is open: the
 * panel, a sheet over the whole of it; else a window, a sheet from the foot
 * of the screen up (`dockable-accordions/sheets.js`), and the open chat. The
 * notices stand beside it as they do beside a dialog (`beside-dialog.js`), so
 * none lies over what a person reads or presses there. Each of the three
 * leaves the strip at the top of the screen for their line (`--phone-strip`,
 * `layouts/_responsive.css`).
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
 * @param {() => void} onChange - The panel, a window or the chat opened or closed, or the screen became a phone's or
 *   stopped being one
 * @returns {() => Fill|null} what fills the screen now; null: nothing, or the window is no phone
 */
export function watchPhoneFill(doc, onChange) {
  const view = doc.defaultView;
  const sidebar = doc.getElementById('sidebar');
  const toggle = doc.getElementById('sidebar-toggle');
  const dock = doc.getElementById('agent-dock');
  const windows = doc.getElementById('floating-panels-root');
  const watched = new view.MutationObserver(onChange);
  if (sidebar !== null) watched.observe(sidebar, { attributes: true, attributeFilter: ['class'] });
  if (dock !== null) watched.observe(dock, { attributes: true, attributeFilter: ['data-chat-open'] });
  if (windows !== null) watched.observe(windows, { attributes: true, attributeFilter: ['data-sheet'] });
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
    // The window first: it stands over the chat, and may leave the top of it in sight.
    const standing = [windows?.querySelector(':scope > .sheet-active') ?? null, dock?.dataset.chatOpen === 'true' ? dock : null]
      .filter(element => element !== null && element.getClientRects().length > 0);
    if (standing.length === 0) return null;
    const top = Math.min(...standing.map(element => element.getBoundingClientRect().top));
    return { element: standing[0], card: { left: 0, top, right: width, bottom: height }, lineRoom: null };
  };
}
