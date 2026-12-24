/**
 * @fileoverview The places of the sidebar the find field leads to: its
 * panels, the blocks in them and every labeled control, read from the page
 * as it stands, so a control is found by the words it shows and one that is
 * renamed, added or removed needs nothing here.
 *
 * A place folded away (a closed panel, a collapsed section) is found, and
 * `goToPlace` opens what holds it. One the page does not show now (the smoke's
 * settings while points are drawn) is not: it would lead nowhere.
 *
 * What a panel builds from the data, or is found another way, is left out:
 * the forms of the analyses (their rows are entries of their own), the
 * history's steps, the shortcuts' list, menus and tips.
 *
 * @module app/ui/find/panel-places
 */

const PANEL = 'details.accordion-section';
const LEFT_OUT = '#page-analysis-section .accordion-content, #shortcuts-section .accordion-content, #history-list, [role="dialog"], [role="listbox"], [role="menu"], .find-field';
const NAMED = `${PANEL} > summary h2, .section-title, label, .switch-label, button.btn`;

const textOf = element => element.textContent.replace(/\s+/g, ' ').trim();

/**
 * @typedef {object} PanelPlace
 * @property {string} name - What the page writes there
 * @property {string} id - The element people's own words for it are under (`words/also-called.js`), or ''
 * @property {string} panel - The panel it is in; '' for a panel
 * @property {'panel'|'block'|'control'} kind
 * @property {HTMLElement} element - Where it is: what is brought into view
 * @property {HTMLElement|null} control - What takes the focus
 */

/**
 * The closed holders of `element`, innermost first; null when it is not
 * shown for another reason than a panel or a section folded by the person.
 *
 * @param {HTMLElement} element
 * @param {HTMLElement} sidebar
 * @returns {Array<() => void>|null}
 */
function closedHolders(element, sidebar) {
  const doc = element.ownerDocument;
  const view = /** @type {Window & typeof globalThis} */ (doc.defaultView);
  const openers = [];
  for (let node = element; node !== null && node !== sidebar; node = /** @type {HTMLElement} */ (node.parentElement)) {
    if (node instanceof view.HTMLDetailsElement && !node.open && !(element.closest('summary')?.parentElement === node)) {
      const panel = node;
      openers.push(() => { panel.open = true; });
      continue;
    }
    if (!node.hidden && view.getComputedStyle(node).display !== 'none') continue;
    const toggle = node.id === '' ? null : /** @type {HTMLElement|null} */ (sidebar.querySelector(`[aria-expanded="false"][aria-controls~="${view.CSS.escape(node.id)}"]:not([aria-haspopup])`));
    if (toggle === null) return null;
    openers.push(() => { if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click(); });
  }
  return openers;
}

/** The first control of the block a heading heads. */
function firstControlAfter(heading) {
  const block = heading.closest('.control-block, .accordion-content') ?? heading.parentElement;
  const controls = /** @type {HTMLElement[]} */ ([...block.querySelectorAll('input, select, textarea, button:not(.info-btn), [tabindex="0"]')]);
  return controls.find(each => (heading.compareDocumentPosition(each) & 4) !== 0 && !each.matches(':disabled') && each.closest('[hidden]') === null) ?? null;
}

/**
 * Every place of the sidebar that can be gone to now, in the page's order.
 *
 * @param {HTMLElement} sidebar
 * @returns {PanelPlace[]}
 */
export function panelPlaces(sidebar) {
  const places = [];
  const seen = new Set();
  for (const element of /** @type {NodeListOf<HTMLElement>} */ (sidebar.querySelectorAll(NAMED))) {
    if (element.matches('.switch-label .switch-label, label .switch-label') || element.closest(LEFT_OUT) !== null) continue;
    const name = textOf(element);
    if (name === '') continue;
    const panelOf = /** @type {HTMLElement|null} */ (element.closest(PANEL));
    if (panelOf === null) continue;
    const isPanel = element.matches(`${PANEL} > summary h2`);
    const isBlock = !isPanel && element.matches('.section-title');
    const panel = isPanel ? '' : textOf(/** @type {HTMLElement} */ (panelOf.querySelector(':scope > summary h2')));
    // A block and its one control often have one name: it is one place.
    const key = `${panel}\n${name}`;
    if (seen.has(key) || closedHolders(element, sidebar) === null) continue;
    seen.add(key);
    const control = /** @type {HTMLElement|null} */ (isPanel ? element.closest('summary')
      : isBlock ? null
        : element.tagName === 'LABEL' ? /** @type {HTMLLabelElement} */ (element).control
          : element.closest('button'));
    places.push({
      name, panel, element, control,
      kind: isPanel ? 'panel' : isBlock ? 'block' : 'control',
      id: isPanel ? panelOf.id : isBlock ? element.id : control?.id ?? '',
    });
  }
  return places;
}

/**
 * Open what holds the place, bring it into view and put the keyboard on it.
 *
 * @param {PanelPlace} place
 * @param {HTMLElement} sidebar
 */
export function goToPlace(place, sidebar) {
  for (const open of (closedHolders(place.element, sidebar) ?? []).reverse()) open();
  if (place.kind === 'panel') /** @type {HTMLDetailsElement} */ (place.element.closest(PANEL)).open = true;
  const control = place.control ?? firstControlAfter(place.element);
  control?.focus({ preventScroll: true });
  // At once: a smooth scroll asked for here would override the reduced motion setting.
  place.element.scrollIntoView({ block: place.kind === 'control' ? 'center' : 'start' });
}
