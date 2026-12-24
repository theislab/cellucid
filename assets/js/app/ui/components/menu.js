/**
 * @fileoverview The menus: one look and one set of keys for every list of
 * actions opened from a button or at a point.
 *
 * Two builders share them. `openMenu` builds a menu for the items of the
 * moment (a history row's context menu — right-click, Shift+F10, the Menu
 * key —, a branch's ⋯, the history search's Filter, a highlight page's
 * Combine, a field's New field from this one); `initOpenDataMenu` (`ui/modules/open-data-menu.js`) binds a menu
 * written in the markup to its button (Open…, My datasets, the History
 * panel's ⋯). Both draw `.open-menu-list` of `.open-menu-item`
 * (`_session.css`) and answer the keys of `menuKeyDown`.
 *
 * Keys: ↑/↓ move (wrapping), Home/End go to the first or last item, Enter or
 * Space choose, a letter goes to the next item that begins with it (several
 * typed one after the other, to the item that begins with them), as in a
 * select; Escape closes and returns to where the menu opened, Tab
 * closes it and moves on from there. An open menu is shown above the page
 * (moved to the end of the body, or of the open dialog holding its button),
 * so a Tab the browser took from an item would go past the last element of the
 * document and land on its first stop, the plot: the menu hands focus back to
 * its opener first, and
 * the browser's Tab moves on from there, to the control after the opener
 * (Shift+Tab, the one before it).
 *
 * An item that cannot be used now stays listed, disabled, with why as its
 * title: what exists is learned from the menu. A heading names the items under
 * it, as a group. A long list has a field above it to find by typing (`find`):
 * the cursor opens there, ↓ goes on to the items, Enter takes the first one
 * shown, and a letter typed on an item goes on in the field. A menu button
 * (`aria-haspopup="menu"`) says whether its menu is open (`aria-expanded`)
 * and names it while it is (`aria-controls`); `openMenu` owns that state.
 *
 * @module ui/components/menu
 */

import { StyleManager } from '../../../utils/style-manager.js';
import { createDomId } from '../../utils/dom-id.js';
import { shapedText } from './shape.js';

/** The pause after which a letter begins a new word. */
const TYPING_PAUSE_MS = 700;
let typed = { text: '', at: -Infinity };

/** The item the letters typed so far go to, from the `active` one; -1: none begins with them. */
function typedItem(event, items, active) {
  const key = event.key.toLowerCase();
  const text = event.timeStamp - typed.at < TYPING_PAUSE_MS ? typed.text + key : key;
  typed = { text, at: event.timeStamp };
  // One letter again and again goes through the items that begin with it.
  const cycles = [...text].every(letter => letter === key);
  const begins = cycles ? key : text;
  const from = cycles ? active + 1 : Math.max(active, 0);
  for (let step = 0; step < items.length; step++) {
    const at = (from + step) % items.length;
    if (items[at].textContent.trim().toLowerCase().startsWith(begins)) return at;
  }
  return -1;
}

/**
 * Answer a key pressed in an open menu.
 *
 * @param {KeyboardEvent} event
 * @param {HTMLElement[]} items - The menu's items, in order
 * @param {(refocus: boolean) => void} close - Closes the menu; `refocus`
 *   puts focus back on where it opened
 * @returns {boolean} Whether the key was the menu's
 */
export function menuKeyDown(event, items, close) {
  const active = items.indexOf(event.target?.ownerDocument?.activeElement ?? null);
  const next = {
    ArrowDown: (active + 1) % items.length,
    ArrowUp: (active - 1 + items.length) % items.length,
    Home: 0,
    End: items.length - 1,
  }[event.key];
  if (next !== undefined) {
    event.preventDefault();
    items[next]?.focus();
    return true;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    close(true);
    return true;
  }
  if (event.key === 'Tab') {
    // Not prevented: the browser moves on from the opener focused here.
    close(true);
    return true;
  }
  if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    items[typedItem(event, items, active)]?.focus();
    return true;
  }
  return false;
}

let open = null;

/**
 * Close the open menu of a control inside `owner`, which is about to leave
 * the page (the sidebar slid away).
 *
 * @param {Element} owner
 */
export function closeMenuWithin(owner) {
  if (open !== null && owner.contains(open.anchor)) open.close(false);
}

/**
 * @typedef {{label: string, run?: () => void, disabled?: boolean, title?: string, hint?: string,
 *   checked?: boolean, danger?: boolean, words?: string, stays?: boolean}|{separator: true}|{heading: string}} MenuItem -
 *   `heading`: names the items under it, as far as the next heading or separator. In a menu with a field to find by
 *   typing: `words`, what an item is found by beside its label, hint and heading; `stays`, it is shown whatever is typed
 */

/** Whether an item is found by what was typed: every word of it, in any order. */
export function menuItemMatches(typedText, words) {
  const text = words.toLowerCase();
  return typedText.toLowerCase().split(/\s+/).every(word => text.includes(word));
}

/**
 * Open a menu below `anchor`, or at a point. One is open at a time.
 *
 * @param {{anchor: Element, items: MenuItem[], label: string, className?: string, returnFocus?: HTMLElement|null,
 *   at?: {x: number, y: number}|null, find?: string|null}} options - `className`: a class of its own, for its rules;
 *   `find`: the words of a field above a long list, to find by typing (null: none); `at`: a point to open at (a
 *   context menu at the pointer, a page dropped on another) instead of under
 *   the anchor; `returnFocus`: where focus goes back to (the anchor by default)
 * @returns {() => void} close
 */
export function openMenu({ anchor, items, label, className = '', returnFocus = null, at = null, find = null }) {
  open?.close(false);
  const doc = anchor.ownerDocument;
  const list = doc.createElement('div');
  list.id = createDomId('menu');
  list.setAttribute('role', 'menu');
  list.setAttribute('aria-label', label);
  // With a field to find by, the menu is what stands under it: a text field is no item of a menu.
  const menu = find === null ? list : doc.createElement('div');
  menu.className = `open-menu-list popup-menu ${className}`.trimEnd();
  const buttons = [];
  /** Each item's button with what it is found by, for the field. @type {Array<{button: HTMLElement, group: HTMLElement|null, words: string, stays: boolean}>} */
  const entries = [];
  let group = /** @type {HTMLElement|null} */ (null);
  for (const item of items) {
    if ('separator' in item) {
      const rule = doc.createElement('div');
      rule.className = 'open-menu-separator';
      rule.setAttribute('role', 'separator');
      list.append(rule);
      group = null;
      continue;
    }
    if ('heading' in item) {
      const heading = doc.createElement('div');
      heading.id = createDomId('menu-heading');
      heading.className = 'open-menu-heading';
      heading.textContent = item.heading;
      group = doc.createElement('div');
      group.className = 'open-menu-group';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-labelledby', heading.id);
      group.append(heading);
      list.append(group);
      continue;
    }
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = `open-menu-item${item.danger ? ' is-danger' : ''}`;
    button.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
    if (item.checked !== undefined) button.setAttribute('aria-checked', String(item.checked));
    button.tabIndex = -1;
    if (item.disabled) button.setAttribute('aria-disabled', 'true');
    if (item.title) button.title = item.title;
    const text = doc.createElement('span');
    text.className = 'open-menu-item-label';
    // A ticked choice says so with a check mark before its words.
    if (item.checked === true) text.append(...shapedText('check', item.label, { doc }));
    else text.textContent = item.label;
    button.append(text);
    if (item.hint) {
      const hint = doc.createElement('span');
      hint.className = 'open-menu-item-hint';
      hint.textContent = item.hint;
      button.append(hint);
    }
    button.addEventListener('click', event => {
      event.stopPropagation();
      if (item.disabled) return;
      close(true);
      item.run?.();
    });
    buttons.push(button);
    if (item.stays) button.classList.add('open-menu-item-stays');
    entries.push({ button, group, words: [item.label, item.hint, item.words, group?.firstElementChild?.textContent].filter(Boolean).join(' '), stays: item.stays === true });
    (group ?? list).append(button);
  }
  const field = find === null ? null : createFindField({ doc, words: find, menu, list, entries });
  // Inside an open modal dialog (the branch map) the rest of the page is
  // inert: the menu is the dialog's, as an (i) tip is (`info-popovers.js`).
  (anchor.closest('dialog[open]') ?? doc.body).append(menu);
  // Below the anchor (ending at its right edge), or from the point it was
  // opened at; inside the window either way.
  const box = at === null ? anchor.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
  const size = menu.getBoundingClientRect();
  const view = doc.defaultView;
  const left = Math.max(8, Math.min(at === null ? box.right - size.width : box.left, view.innerWidth - size.width - 8));
  const top = box.bottom + size.height + 8 <= view.innerHeight ? box.bottom + 4 : Math.max(8, box.top - size.height - 4);
  StyleManager.setVariable(menu, '--popup-menu-left', `${left}px`);
  StyleManager.setVariable(menu, '--popup-menu-top', `${top}px`);
  // As wide as every item needs, whichever of them are shown.
  if (field !== null) StyleManager.setVariable(menu, '--popup-menu-width', `${Math.ceil(size.width)}px`);

  // A menu button says its menu is open and which it is.
  const button = anchor.getAttribute('aria-haspopup') === 'menu' ? anchor : null;
  button?.setAttribute('aria-expanded', 'true');
  button?.setAttribute('aria-controls', list.id);

  const controller = new AbortController();
  const back = returnFocus ?? (typeof anchor.focus === 'function' ? anchor : null);
  function close(refocus) {
    if (open?.menu !== menu) return;
    open = null;
    controller.abort();
    menu.remove();
    button?.setAttribute('aria-expanded', 'false');
    button?.removeAttribute('aria-controls');
    if (refocus) back?.focus({ preventScroll: true });
  }
  open = { menu, anchor, close };
  menu.addEventListener('keydown', event => {
    if (field === null) menuKeyDown(event, buttons, close);
    else findKeyDown(event, field, buttons.filter(each => each.offsetParent !== null), close);
  }, { signal: controller.signal });
  doc.addEventListener('pointerdown', event => {
    if (!menu.contains(event.target) && event.target !== anchor) close(false);
  }, { signal: controller.signal, capture: true });
  if (field === null) (buttons.find(each => each.getAttribute('aria-disabled') !== 'true') ?? buttons[0])?.focus();
  else {
    // The one chosen is in view, under the field the cursor is in.
    buttons.find(each => each.getAttribute('aria-checked') === 'true')?.scrollIntoView({ block: 'center' });
    field.focus({ preventScroll: true });
  }
  return () => close(false);
}

/**
 * The field above a long list: what is typed leaves the items it finds, with
 * the headings of those, and the items that stay.
 *
 * @param {{doc: Document, words: string, menu: HTMLElement, list: HTMLElement,
 *   entries: Array<{button: HTMLElement, group: HTMLElement|null, words: string, stays: boolean}>}} options
 * @returns {HTMLInputElement}
 */
function createFindField({ doc, words, menu, list, entries }) {
  const field = doc.createElement('input');
  field.type = 'search';
  field.className = 'obs-select open-menu-find';
  field.placeholder = words;
  field.setAttribute('aria-label', words);
  field.setAttribute('aria-controls', list.id);
  field.autocomplete = 'off';
  field.spellcheck = false;
  const none = doc.createElement('div');
  none.className = 'open-menu-none';
  none.setAttribute('role', 'status');
  menu.classList.add('popup-menu-find');
  menu.append(field, none, list);
  field.addEventListener('input', () => {
    const typedText = field.value.trim();
    let found = 0;
    const groupsShown = new Set();
    for (const { button, group, words: itsWords, stays } of entries) {
      const shown = typedText === '' || stays || menuItemMatches(typedText, itsWords);
      button.hidden = !shown;
      if (shown && !stays) found++;
      if (shown && group !== null) groupsShown.add(group);
    }
    for (const { group } of entries) if (group !== null) group.hidden = !groupsShown.has(group);
    none.textContent = found === 0 ? 'No match' : '';
    menu.scrollTop = 0;
  });
  return field;
}

/**
 * Answer a key in a menu with a field to find by: the menu's own keys go
 * through the field and the items shown; in the field a text's own keys stay
 * its own, and Enter takes the first item found.
 *
 * @param {KeyboardEvent} event
 * @param {HTMLInputElement} field
 * @param {HTMLElement[]} shown - The items shown, in order
 * @param {(refocus: boolean) => void} close
 */
function findKeyDown(event, field, shown, close) {
  const types = event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
  if (event.target === field) {
    if (event.key === 'Enter' && !event.isComposing && field.value.trim() !== '') {
      event.preventDefault();
      shown[0]?.click();
    } else if (['ArrowDown', 'ArrowUp', 'Escape', 'Tab'].includes(event.key)) menuKeyDown(event, [field, ...shown], close);
    return;
  }
  // The letter is typed where the focus is by then.
  if (types || event.key === 'Backspace') field.focus({ preventScroll: true });
  else menuKeyDown(event, [field, ...shown], close);
}
