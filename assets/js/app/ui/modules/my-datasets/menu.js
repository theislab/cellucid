/**
 * @fileoverview My datasets in Session › Open data: a dropdown like the
 * sample dataset list, for the person's own datasets. Its button names the
 * dataset open now when it is one of the list ("Choose a dataset…" else, and
 * that the browser's storage gives no answer while it says nothing of the list:
 * in the button, since a line that came and went with a slow answer would move
 * every control below it, Apply under a press among them);
 * its menu offers the five most recently opened (`RECENT_DATASETS`), the one
 * open now marked and not offered again, then All…, which opens the dialog
 * of every one (`dialog.js`). A choice opens its dataset inside the click,
 * so the browser may ask for leave to read a file of this computer
 * (`index.js`). Shown while the list is empty too (its menu then offers
 * All… alone, whose Import… adds the datasets of a library file); its status
 * line says when the list is not kept beyond this page or window.
 *
 * The menu is the Open… menu's (`open-data-menu.js`: keyboard, focus,
 * closing on a press elsewhere). It says what is so while it is open too: the
 * dataset that has just opened is marked and no longer offered. Each item
 * keeps its element and its place meanwhile, so the focus and a press on it
 * hold; a dataset new to the list comes after them, and the next opening
 * lists the most recent first again. An item goes when an answer of the
 * storage leaves its dataset out, never because the storage gives none.
 *
 * @module ui/modules/my-datasets/menu
 */

import { initOpenDataMenu } from '../open-data-menu.js';
import { RECENT_DATASETS, opensAs } from '../../../library/my-datasets.js';
import { describeMenuItem, standingView } from './model.js';
import { NO_ANSWER } from '../../../../utils/storage-wait.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { placeItems, writeText } from '../../../utils/dom-utils.js';
import { createPressHold } from '../../core/press-hold.js';

/** What the button says while the dataset open now is not one of the list. */
const CHOOSE_LABEL = 'Choose a dataset…';

/**
 * @param {{root: HTMLElement, button: HTMLButtonElement, menu: HTMLElement, status: HTMLElement}} dom
 * @param {{onChoose: (entry: Object) => void, onAll: (opener: HTMLElement) => void}} handlers - both run
 *   inside the person's click
 * @returns {{render: (view: {entries: Object[]|null, currentId: string|null, now: number,
 *   way: (entry: Object) => 'click'|'ask'|'choose', note: string}) => void, destroy: () => void}} `entries`: null while the
 *   browser's storage gives no answer about them
 */
export function initMyDatasetsMenu(dom, { onChoose, onAll }) {
  for (const key of ['root', 'button', 'menu', 'status']) {
    if (!dom?.[key]) throw new TypeError(`My datasets needs its ${key}.`);
  }
  const doc = dom.button.ownerDocument;
  const lifecycle = new AbortController();
  /** What was last given to `render`. */
  let view = null;
  /** The entries of the items shown, by id, in their order. */
  let shown = new Map();

  /** An item, with a place for its name and its hint (`sayItem`). */
  function item(name, value) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'open-menu-item';
    button.setAttribute('role', 'menuitem');
    button.tabIndex = -1;
    button.setAttribute(name, value);
    const label = doc.createElement('span');
    label.className = 'open-menu-item-label';
    const hint = doc.createElement('span');
    hint.className = 'open-menu-item-hint';
    button.append(label, hint);
    return button;
  }

  function sayItem(button, { label, hint, title }, current) {
    writeText(button.children[0], label);
    writeText(button.children[1], hint);
    button.title = title;
    for (const name of ['aria-disabled', 'aria-current']) {
      if (current) button.setAttribute(name, 'true');
      else button.removeAttribute(name);
    }
  }

  const all = item('data-my-datasets-all', 'true');
  const separator = doc.createElement('div');
  separator.className = 'open-menu-separator';
  separator.setAttribute('role', 'separator');

  /** What the menu shows of `view`: nothing stands in a closed one. */
  const standing = () => standingView(view, dom.menu.hidden ? null : { entries: [...shown.values()] });

  /** The five most recent, in the order they are listed: in an open menu, those it shows as they stand, then the others. */
  function listedOf(entries) {
    const recent = entries.slice(0, RECENT_DATASETS);
    if (dom.menu.hidden) return recent;
    const places = [...shown.keys()];
    const placeOf = ({ id }) => (places.includes(id) ? places.indexOf(id) : places.length);
    return recent.sort((a, b) => placeOf(a) - placeOf(b));
  }

  function drawItems() {
    const { entries, unread, currentId, now, way } = standing();
    const listed = listedOf(entries);
    shown = new Map(listed.map(entry => [entry.id, entry]));
    placeItems(dom.menu, [...listed, ...(listed.length === 0 ? [] : [separator]), all], {
      idOf: part => (part === separator ? 'separator' : part === all ? 'all' : `dataset ${part.id}`),
      draw: part => (part === separator || part === all ? part : item('data-dataset-id', part.id)),
      write: (element, part) => {
        if (part === separator) return;
        if (part === all) {
          sayItem(all, { label: 'All…', hint: unread ? NO_ANSWER : formatCountOf(entries.length, 'dataset'), title: 'Every dataset opened in this browser, with its details.' }, false);
          return;
        }
        const current = opensAs(part, currentId);
        sayItem(element, describeMenuItem(part, { now, current, way: way(part) }), current);
      },
    });
  }

  const { redraw } = initOpenDataMenu({
    button: dom.button,
    menu: dom.menu,
    items: () => [...dom.menu.children].filter(each => each !== separator),
    // Opened, it lists the most recent first; what an item says while it is open is written as it changes.
    refreshItems: () => {
      if (dom.menu.hidden && view !== null) drawItems();
    },
    signal: lifecycle.signal,
    onChoose: chosen => {
      if (chosen === all) {
        onAll(dom.button);
        return;
      }
      // The dataset open now is listed `aria-disabled`, and the menu does not choose it (`open-data-menu.js`).
      const entry = shown.get(chosen.dataset.datasetId);
      if (entry === undefined) return;
      onChoose(entry);
    },
  });
  // An item that goes, or comes above All…, would take the release of a press from the item under it.
  const whenNotPressed = createPressHold(dom.menu, lifecycle.signal);

  return {
    render(next) {
      if (lifecycle.signal.aborted) return;
      view = next;
      const { entries, unread, currentId, note } = standing();
      const current = unread ? null : entries.find(entry => opensAs(entry, currentId)) ?? null;
      writeText(dom.button, unread ? NO_ANSWER : current?.name ?? CHOOSE_LABEL);
      dom.button.title = current === null ? '' : 'The dataset open. Choose another of My datasets.';
      dom.root.hidden = false;
      dom.status.textContent = note;
      dom.status.hidden = note === '';
      whenNotPressed(() => redraw(drawItems));
    },
    destroy() {
      lifecycle.abort();
    },
  };
}
