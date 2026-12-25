/**
 * Playwright's WebKit on Linux gives the focus as Safari on a Mac does.
 *
 * WebKit has two rules for who may have the focus, one for macOS and one for
 * Linux. On macOS (`HTMLFormControlElement::isMouseFocusable`,
 * `isKeyboardFocusable`, `HTMLAnchorElement`'s, `EventHandler::tabsToLinks`,
 * and the setting "Press Tab to highlight each item on a webpage" off, as
 * Safari comes):
 *
 * - a press of the pointer on a button, a checkbox, a slider or a link gives
 *   it no focus: what it stands in takes it if it can (a dialog), else the
 *   page;
 * - Tab goes to text fields, lists (`select`) and what names a `tabindex`
 *   itself, and passes over buttons, checkboxes, sliders and links; Option+Tab
 *   goes to all of them (`tabKey`, `dialog-keys.mjs`).
 *
 * On Linux it focuses what is pressed and tabs to everything, as Chromium
 * and Firefox do, so an app that loses the focus in Safari, or a test that
 * presses Tab to reach a button, would be seen on a Mac only. With this,
 * every WebKit run shows it. On a Mac nothing is added: the engine does it.
 * What else a Mac does otherwise is beside it, in `mac-webkit.mjs`.
 *
 * What is not as there: an element that stops the Tab key's way up to the
 * window keeps the engine's own Tab.
 *
 * @module tests/browser/helpers/focus-as-on-a-mac
 */

import { addInitScriptOnce } from './init-scripts.mjs';
import { pressesGiveNoFocus, PRESSES_GIVE_NO_FOCUS } from './press-without-focus.mjs';

/**
 * In every document `context` opens from now on; nothing in another engine
 * than Linux's WebKit.
 *
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string} browserName
 */
export async function focusAsOnAMac(context, browserName) {
  if (browserName !== 'webkit' || process.platform === 'darwin') return;
  await addInitScriptOnce(context, PRESSES_GIVE_NO_FOCUS, pressesGiveNoFocus);
  await addInitScriptOnce(context, '__cellucidTabAsOnAMac', tabPassesOverButtons);
}

/** The page's part of Tab: sent by its text, so it uses nothing from outside. */
function tabPassesOverButtons() {
  const STOPS = 'input, select, textarea, summary, iframe, [tabindex], [contenteditable]';
  /** The inputs macOS's Tab passes over unless they name a `tabindex`; a color's is passed over always. */
  const PASSED = 'input:is([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="button"], [type="submit"], [type="reset"], [type="image"]):not([tabindex]), input[type="color"]';
  /** Where Tab goes on from while the page itself has the focus: the last element that had it, or was pressed. */
  let from = null;
  addEventListener('focusin', event => { from = event.target; }, true);
  addEventListener('mousedown', event => { from = event.target; }, true);

  const reached = () => {
    const over = [...document.querySelectorAll('dialog:modal')].at(-1) ?? document;
    return [...over.querySelectorAll(STOPS)].filter(element => element.tabIndex >= 0 && !element.matches(PASSED) && !element.matches(':disabled')
      && element.closest('[inert]') === null && element.checkVisibility({ visibilityProperty: true }));
  };
  const onTab = event => {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented || !event.isTrusted) return;
    event.preventDefault();
    const held = document.activeElement;
    const at = held !== null && held !== document.body ? held : from?.isConnected ? from : document.body;
    const before = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
    const stops = reached().filter(element => element !== at && (at === document.body || (at.compareDocumentPosition(element) & before) !== 0));
    const next = stops.at(event.shiftKey ? -1 : 0);
    if (next === undefined) {
      // Past the last: the browser's own controls, and from there round to the first.
      held?.blur();
      from = null;
      return;
    }
    next.focus({ focusVisible: true });
    if (next instanceof HTMLInputElement) next.select();
  };
  // The last listener of the window: the page's own may keep the key for themselves.
  addEventListener('keydown', () => {
    removeEventListener('keydown', onTab);
    addEventListener('keydown', onTab);
  }, true);
}
