/**
 * @fileoverview Lengths one part of the page publishes for the parts beside
 * it: how much of the window's right the agents' side panel takes, and how
 * far up from the window's foot the agents' bar and the selection bar reach
 * (`app/agent/dock.js`, `ui/modules/select-bar-placement.js`).
 *
 * A published length is a custom property set on each element that reads
 * it (`PUBLISHED_LENGTH_READERS`), and the stylesheet registers it as one
 * that does not inherit (`base/_global.css`), so a write restyles those
 * elements and nothing under them. Set once on an ancestor, it would have to
 * inherit to reach them, and every element under that ancestor would
 * compute its style again at each write: under `<body>`, the document. Nor
 * can a property that does not inherit be handed down by `inherit`: WebKit
 * computes a reader's `var()` from the property's initial value there
 * (both measured: developer doc 40, the page's frames).
 *
 * A reader that joins the page after a length was published (the opening's
 * panel, the history tour's bar, the camera path's transport and caption,
 * the notification cards) is given what is published when it is added to `<body>`, where
 * each of them is made.
 *
 * @module ui/core/published-lengths
 */

/**
 * The elements whose rules read a published length, as the stylesheets name
 * them (`tests/runtime-custom-properties-contract.test.mjs` holds the two
 * to each other).
 */
export const PUBLISHED_LENGTH_READERS = Object.freeze([
  '#glcanvas',
  '.agent-dock',
  '.opening-overlay',
  '.notification-center',
  '#scale-bar-layer',
  '.history-tour-bar',
  '.cinematic-transport-bar',
  '.cinematic-caption',
]);

const READERS = PUBLISHED_LENGTH_READERS.join(', ');

/**
 * What is published in each document, and the watch that gives it to a
 * reader added later.
 * @type {WeakMap<Document, {values: Map<string, string>, watch: MutationObserver}>}
 */
const published = new WeakMap();

function publishedIn(doc) {
  let state = published.get(doc);
  if (state === undefined) {
    const values = new Map();
    const watch = new doc.defaultView.MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1 || !(/** @type {Element} */ (node)).matches(READERS)) continue;
          for (const [name, value] of values) (/** @type {HTMLElement} */ (node)).style.setProperty(name, value);
        }
      }
    });
    watch.observe(doc.body, { childList: true });
    published.set(doc, state = { values, watch });
  }
  return state;
}

/**
 * Publish a length: every reader in the page takes it now, and one added
 * to `<body>` later takes it then.
 *
 * @param {Document} doc
 * @param {string} name - The custom property, registered as one that does not inherit
 * @param {string} value - A CSS length
 */
export function publishLength(doc, name, value) {
  const { values } = publishedIn(doc);
  if (values.get(name) === value) return;
  values.set(name, value);
  for (const reader of doc.querySelectorAll(READERS)) (/** @type {HTMLElement} */ (reader)).style.setProperty(name, value);
}

/**
 * Take a published length back: its readers read the property's initial
 * value again.
 *
 * @param {Document} doc
 * @param {string} name
 */
export function withdrawLength(doc, name) {
  const state = published.get(doc);
  if (state === undefined || !state.values.delete(name)) return;
  for (const reader of doc.querySelectorAll(READERS)) (/** @type {HTMLElement} */ (reader)).style.removeProperty(name);
  if (state.values.size > 0) return;
  state.watch.disconnect();
  published.delete(doc);
}
