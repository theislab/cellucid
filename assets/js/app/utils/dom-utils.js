/**
 * @fileoverview DOM Utilities used across the app layer.
 *
 * Centralizes small DOM helpers (HTML escaping, element creation, and safe
 * listener attachment) so UI modules and components stay DRY.
 *
 * @module utils/dom-utils
 */

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

/**
 * Text as HTML writes it, in an element or a quoted attribute: `& < > " '`
 * as entities. The one HTML escape of the app (the history report, the
 * share dialog's embed code, the analysis views); `escapeXml` builds on it.
 * @param {string} value
 * @returns {string}
 */
export function escapeHtml(value) {
  const str = value == null ? '' : String(value);
  return str.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

/** What each entity of `escapeHtml` stands for. */
const HTML_UNESCAPE_MAP = Object.fromEntries(Object.entries(HTML_ESCAPE_MAP).map(([ch, entity]) => [entity, ch]));

/**
 * The text `escapeHtml` made `value` of: for whoever measures or cuts a text
 * that is handed on as HTML.
 * @param {string} value - What `escapeHtml` answered
 * @returns {string}
 */
export function unescapeHtml(value) {
  return value.replace(/&(?:amp|lt|gt|quot|#39);/g, entity => HTML_UNESCAPE_MAP[entity]);
}

/**
 * Characters XML 1.0 cannot carry at all, not even as a character reference:
 * C0 controls other than tab, line feed and carriage return, the
 * noncharacters U+FFFE and U+FFFF, and unpaired UTF-16 surrogates.
 */
const XML_UNREPRESENTABLE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Escape text for an XML document such as an exported SVG.
 *
 * Markup characters are escaped as in `escapeHtml()`. Characters XML cannot
 * represent are replaced with U+FFFD, so a label taken from the data (a
 * category name containing a control character, for example) can never make
 * the whole document unparseable.
 *
 * @param {*} value
 * @returns {string}
 */
export function escapeXml(value) {
  // U+FFFD in the file written (an SVG), never drawn by the page: a code point, not interface text.
  return escapeHtml(value).replace(XML_UNREPRESENTABLE, String.fromCodePoint(0xfffd));
}

/**
 * Create an element with attributes/properties and children.
 * @param {string} tag
 * @param {Object} [attrs]
 * @param {Array<Node|string>} [children]
 * @returns {HTMLElement}
 */
export function createElement(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);

  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'className') {
      el.className = value;
    } else if (key === 'style' && typeof value === 'object' && value) {
      Object.assign(el.style, value);
    } else if (key.startsWith('data-')) {
      el.setAttribute(key, value);
    } else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else {
      el[key] = value;
    }
  }

  for (const child of children) {
    if (typeof child === 'string') {
      el.appendChild(document.createTextNode(child));
    } else if (child) {
      el.appendChild(child);
    }
  }

  return el;
}

/**
 * A link that opens an address a dataset, a session or a file names in a new
 * tab, or null when that is not a web address: only `http(s)` is one, since a
 * `javascript:` or `data:` address would run in the page.
 *
 * @param {unknown} address
 * @param {string} text - What the link says
 * @param {Document} [owner]
 * @returns {HTMLAnchorElement|null}
 */
export function webLink(address, text, owner = document) {
  if (typeof address !== 'string' || !/^https?:\/\//i.test(address)) return null;
  const link = owner.createElement('a');
  link.href = address;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.className = 'web-link';
  link.textContent = text;
  return link;
}

/**
 * Remove all children from an element.
 * @param {HTMLElement} el
 */
export function clearElement(el) {
  while (el?.firstChild) {
    el.removeChild(el.firstChild);
  }
}

/**
 * Make `wanted` the elements of `parent`, in this order. One that is there
 * already is moved only when it is out of place: a move ends a press on it and
 * takes the focus from it (`ui/core/press-hold.js`).
 *
 * @param {Element} parent
 * @param {ReadonlyArray<Element>} wanted
 */
export function placeChildren(parent, wanted) {
  const kept = new Set(wanted);
  for (const child of [...parent.children]) {
    if (!kept.has(child)) child.remove();
  }
  wanted.forEach((element, at) => {
    const there = parent.children[at];
    if (there === undefined) parent.appendChild(element);
    else if (there !== element) parent.insertBefore(element, there);
  });
}

/** The element of every item a list shows, by the item's id (`placeItems`). @type {WeakMap<Element, Map<string, Element>>} */
const itemElements = new WeakMap();

/**
 * Show `items` in `parent`, an element each, in this order. An item keeps its
 * element for as long as the list has one of its id, so a press on it, the
 * focus and a word half typed hold while others come and go; what changes of
 * an item is written into its element.
 *
 * @template T
 * @template {Element} E
 * @param {Element} parent - Holds nothing else
 * @param {ReadonlyArray<T>} items
 * @param {{idOf: (item: T) => string, draw: (item: T) => E, write?: (element: E, item: T) => void}} how - `idOf`: no two
 *   of the list the same; `draw` makes the element of a new item; `write` shows an item in its element, new or not
 */
export function placeItems(parent, items, { idOf, draw, write }) {
  const before = itemElements.get(parent);
  /** @type {Map<string, Element>} */
  const now = new Map();
  for (const item of items) {
    const id = idOf(item);
    const element = /** @type {E} */ (before?.get(id) ?? draw(item));
    write?.(element, item);
    now.set(id, element);
  }
  if (now.size !== items.length) throw new RangeError('Two items of one list have the same id');
  itemElements.set(parent, now);
  placeChildren(parent, [...now.values()]);
}

/**
 * Hold `element`'s place in its parent while it is shown elsewhere (above the
 * page, inside a dialog): an empty comment stands in it. A remembered next
 * sibling is not a place: the last child would go back after everything its
 * parent gained meanwhile, and one before a sibling that left, or that is
 * itself away, would have nowhere to go.
 *
 * @param {Element} element
 * @returns {() => boolean} Put the element back in its place, exactly; false,
 *   the element untouched, when there is none (it had no parent, or the
 *   placeholder left with what the parent dropped).
 */
export function holdPlace(element) {
  const parent = element.parentNode;
  if (parent === null) return () => false;
  const placeholder = element.ownerDocument.createComment('');
  parent.insertBefore(placeholder, element);
  return () => {
    if (placeholder.parentNode === null) return false;
    placeholder.replaceWith(element);
    return true;
  };
}

/**
 * Give the body the focus still inside `container`, which was just hidden (a
 * dialog closed, a menu or tip hidden): the browser moves focus off a hidden
 * element only at its next update of the page, and the keys pressed before
 * it does land in the hidden widget (35_decisions_interface.md, "Keyboard
 * and focus"). Nothing happens when focus is elsewhere.
 *
 * @param {Element} container
 */
export function releaseFocusFrom(container) {
  const focused = container.ownerDocument.activeElement;
  if (focused !== null && container.contains(focused)) focused.blur();
}

/**
 * Show `text` in `element`, changing as little as it can: nothing when it
 * already shows it, the data of its one text node when it holds one, its
 * whole content otherwise. A text node replaced under a press makes WebKit
 * send no click (`ui/core/press-hold.js`); a browser may take a replaced
 * text child for a change of the content the sidebar's scroll is anchored
 * on; and an unchanged text is not laid out again.
 *
 * @param {Element} element
 * @param {string} text
 */
export function writeText(element, text) {
  const only = element.firstChild;
  if (only != null && only === element.lastChild && only.nodeType === 3) {
    if (only.data !== text) only.data = text;
    return;
  }
  if (element.textContent !== text) element.textContent = text;
}

/**
 * The part of an element a person can see: its box less what the boxes it
 * scrolls or is clipped in leave out, and the window. Null when none of it is.
 *
 * @param {Element} element
 * @returns {{left: number, top: number, right: number, bottom: number}|null} In the window's pixels
 */
export function rectInView(element) {
  const view = element.ownerDocument.defaultView;
  const box = element.getBoundingClientRect();
  let left = Math.max(0, box.left);
  let top = Math.max(0, box.top);
  let right = Math.min(view.innerWidth, box.right);
  let bottom = Math.min(view.innerHeight, box.bottom);
  let inside = element;
  // What is fixed to the window is clipped by it alone.
  while (inside.parentElement !== null && view.getComputedStyle(inside).position !== 'fixed') {
    inside = inside.parentElement;
    const { overflowX, overflowY } = view.getComputedStyle(inside);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const clip = inside.getBoundingClientRect();
    // Inside the borders and without the scroll bars.
    if (overflowX !== 'visible') {
      left = Math.max(left, clip.left + inside.clientLeft);
      right = Math.min(right, clip.left + inside.clientLeft + inside.clientWidth);
    }
    if (overflowY !== 'visible') {
      top = Math.max(top, clip.top + inside.clientTop);
      bottom = Math.min(bottom, clip.top + inside.clientTop + inside.clientHeight);
    }
  }
  return left < right && top < bottom ? { left, top, right, bottom } : null;
}
