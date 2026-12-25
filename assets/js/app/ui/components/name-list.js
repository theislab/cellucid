/**
 * @fileoverview The names of a list of the page, each in the room its row
 * has: a name that is longer is cut where it is like the others of its list,
 * and keeps what tells it apart (`utils/short-names.js`).
 *
 * The whole name stays in the page, and only its cut stretches are drawn as
 * "…" (`utils/name-pieces.js`). The names follow
 * their rows' width, a panel dragged wider or a count that grows beside one.
 *
 * A name with a stretch cut takes the width of the whole name where its row
 * asks for one (`--name-whole`): a row as wide as its names (a chip) would
 * else follow the cut name, and cut it again.
 *
 * Each list has its own watch over its rows' widths, and says which rows it
 * still has: a `ResizeObserver` can hold what it observes for as long as it is
 * held itself (Firefox does), so one of the window's would keep every row the
 * page ever showed. A list let go takes its watch and its rows with it.
 *
 * @module ui/components/name-list
 */

import { namePieceNodes } from '../../../utils/name-pieces.js';
import { nameParts, piecesWithin } from '../../../utils/short-names.js';
import { StyleManager } from '../../../utils/style-manager.js';
import { textMeasureIn } from '../../../utils/text-measure.js';
import { writeText } from '../../utils/dom-utils.js';

/** What a cut drawn a little wider than the canvas measures it needs, in px, so that the box adds no "…" of its own. */
const SPARE = 1;

/**
 * One list's names.
 *
 * @typedef {Object} NameList
 * @property {ReadonlyArray<string>} names
 * @property {(element: HTMLElement, name: string) => void} write - Show a name of the list in the element its row has for it
 * @property {(elements: Iterable<HTMLElement>) => void} keep - The elements of the rows there are now: every other is let go
 */

/** What each element shows: a name, and its list. @type {WeakMap<Element, {name: string, list: NameList, partsOf: (name: string) => import('../../../utils/short-names.js').NamePart[], letGo: (element: HTMLElement) => void}>} */
const shown = new WeakMap();

const sameNames = (a, b) => a === b || (a.length === b.length && a.every((name, at) => name === b[at]));

/**
 * @param {ReadonlyArray<string>} names - Every name of the list, those that have no row now among them
 * @param {NameList|null} [before] - What the list showed before: itself again while the names are the same
 * @returns {NameList}
 */
export function nameList(names, before = null) {
  if (before !== null && sameNames(before.names, names)) return before;
  /** Made once a name has no room: most lists never need it. @type {Map<string, import('../../../utils/short-names.js').NamePart[]>|null} */
  let parts = null;
  const partsOf = (name) => {
    if (parts === null) {
      const made = nameParts(names);
      parts = new Map(names.map((each, at) => [each, made[at]]));
    }
    return parts.get(name) ?? nameParts([name])[0];
  };
  /** Made with the first name; null where nothing measures (a document with no layout), whose names stay whole. @type {ResizeObserver|null|undefined} */
  let watch;
  /** @type {Set<HTMLElement>} */
  const watched = new Set();
  const letGo = (element) => {
    if (watched.delete(element)) watch?.unobserve(element);
  };
  /** @type {NameList} */
  const list = {
    names,
    write(element, name) {
      const before = shown.get(element);
      if (before?.list === list && before.name === name && watched.has(element)) return;
      // Observed anew, an element is told of though its width is the same.
      if (before !== undefined) before.letGo(element);
      shown.set(element, { name, list, partsOf, letGo });
      writeText(element, name);
      if (watch === undefined) watch = watchIn(element.ownerDocument?.defaultView);
      watched.add(element);
      watch?.observe(element);
    },
    keep(elements) {
      const kept = new Set(elements);
      for (const element of watched) if (!kept.has(element)) letGo(element);
    },
  };
  return list;
}

/**
 * Show the names a list has just drawn, each the text of its element, in the
 * room its row has: for a list all of whose rows are in the page.
 *
 * @param {Iterable<HTMLElement>} elements - One a row
 * @param {NameList|null} [before] - What this gave for the list's last drawing, where its rows stay
 * @returns {NameList}
 */
export function fitNames(elements, before = null) {
  const rows = [...elements];
  const list = nameList(rows.map(element => element.textContent), before);
  for (const element of rows) list.write(element, element.textContent);
  list.keep(rows);
  return list;
}

/** A watch over the widths of names in this window; null where nothing measures. */
function watchIn(view) {
  if (typeof view?.ResizeObserver !== 'function') return null;
  return new view.ResizeObserver((entries) => {
    // Every style is read before the first name is written: a write between two would have the engine style the page again.
    const drawn = entries.map(({ target, contentRect: { width } }) => ({ target, fitted: width > 0 ? fittedTo(target, width) : null }));
    for (const { target, fitted } of drawn) if (fitted !== null) draw(target, fitted);
  });
}

/** The pieces of an element's name in so many px, and the whole name's width. */
function fittedTo(element, width) {
  const { name, partsOf } = shown.get(element);
  const { fontFamily, fontSize, fontWeight } = element.ownerDocument.defaultView.getComputedStyle(element);
  const measureText = textMeasureIn(fontFamily);
  const measure = text => measureText(text, parseFloat(fontSize), Number(fontWeight));
  const whole = measure(name);
  return { whole, pieces: whole <= width + SPARE / 2 ? [{ text: name, cut: false }] : piecesWithin(partsOf(name), width - SPARE, measure) };
}

/** @param {HTMLElement} element @param {{whole: number, pieces: import('../../../utils/short-names.js').NamePiece[]}} fitted */
function draw(element, { whole, pieces }) {
  const nodes = [...element.childNodes];
  const cutOf = node => node.nodeType !== node.TEXT_NODE;
  if (nodes.length === pieces.length && nodes.every((node, at) => cutOf(node) === pieces[at].cut && node.textContent === pieces[at].text)) return;
  element.replaceChildren(...namePieceNodes(pieces, element.ownerDocument));
  const cut = pieces.some(piece => piece.cut);
  element.toggleAttribute('data-name-cut', cut);
  if (cut) StyleManager.setVariable(element, '--name-whole', `${Math.ceil(whole)}px`);
}
