/**
 * @fileoverview The find field in the sidebar's head: one box that finds
 * whatever has a name here, by that name or by what people call it, and does
 * what choosing it where it stands does.
 *
 * - A gene, a protein or a field colors the selected view.
 * - An analysis or a method opens in the Analysis panel, at its form.
 * - A panel, a block or a setting is opened, brought into view and focused.
 * - A dataset opens; a key's command runs, its key shown beside it.
 *
 * Ctrl+K (⌘K on a Mac) calls it from anywhere but a dialog, which keeps its
 * keys. Enter takes the nearest match (`find-ranking.js`). Chosen or given up
 * (Escape), it empties and gives the focus back to where it was, so the keys
 * of the page work at once; a place in the panel takes the focus itself.
 * With nothing typed it lists nothing until ArrowDown asks for all of it.
 * A common name of several genes, or of one these data lack, chooses none by
 * Enter: a line over the list says whose it is, as in the gene search. Enter
 * pressed before every name that could be the one typed is read waits for them.
 *
 * It keeps no list of its own: every query reads what is there, the panel's
 * places once per visit to the box.
 *
 * @module app/ui/find/find-field
 */

import { ALSO_CALLED } from '../../../words/also-called.js';
import { PLACES } from '../../../words/place-names.js';
import { upperFirst } from '../../../utils/text-case.js';
import { createWindowedListbox } from '../components/windowed-listbox.js';
import { READING_NAMES_LINE } from '../components/common-names-lookup.js';
import { focusField } from '../core/focus-field.js';
import { revealInSidebar } from '../modules/sidebar-controls.js';
import { commandKey, isApplePlatform } from '../modules/state/shared.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { NO_GENES, comparable, rankFound } from './find-ranking.js';
import { goToPlace, panelPlaces } from './panel-places.js';

/**
 * @typedef {object} Findable
 * @property {string} name
 * @property {string} note - What it is, or where, beside its name
 * @property {boolean} [isKey] - The note is a key
 * @property {boolean} [stays] - Choosing it puts the focus somewhere itself
 * @property {() => void} choose
 */

/**
 * @typedef {object} FindSources
 * @property {(query: string, onMore: () => void) => import('./find-ranking.js').GenesFound} genes - `onMore`: told when more names are read
 * @property {() => ReadonlyArray<{name: string, choose: () => void}>} fields
 * @property {ReadonlyArray<{id: string, title: string}>} rows - The rows of the Analysis panel
 * @property {(id: string) => void} openRow
 * @property {ReadonlyArray<{id: string, title: string, family: string}>} methods - Compute's
 * @property {(id: string) => void} openMethod
 * @property {() => ReadonlyArray<{name: string, note: string, choose: () => void}>} datasets
 * @property {() => ReadonlyArray<{name: string, key: string, run: () => void}>} keys
 */

/** Whether the key press asks for the find field: Ctrl+K, ⌘K on a Mac (where Ctrl+K edits text). */
export function asksToFind(event, apple) {
  return String(event.key).toLowerCase() === 'k' && !event.altKey && !event.shiftKey
    && event.metaKey === apple && event.ctrlKey === !apple;
}

/**
 * @param {object} options
 * @param {HTMLInputElement} options.input
 * @param {HTMLElement} options.listbox
 * @param {HTMLElement} options.keyHint - Where the key is shown
 * @param {HTMLElement} options.status - Says to a screen reader that nothing is found
 * @param {HTMLElement} options.sidebar
 * @param {FindSources} options.sources
 * @returns {{destroy: () => void}}
 */
export function createFindField({ input, listbox, keyHint, status, sidebar, sources }) {
  const doc = input.ownerDocument;
  const view = /** @type {Window & typeof globalThis} */ (doc.defaultView);
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const apple = isApplePlatform(view.navigator);
  keyHint.textContent = commandKey('K', {}, view.navigator);

  const also = key => (ALSO_CALLED[key] ?? []).map(comparable);
  const entry = (name, words, of) => ({ name: comparable(name), also: words, of: { name, ...of } });

  /** The analyses and methods: the same for the whole visit. */
  const analyses = [
    ...sources.rows.map(({ id, title }) => entry(title, also(`row:${id}`), { note: PLACES.analysis.name, stays: true, choose: () => sources.openRow(id) })),
    // A method named as its row is that row.
    ...sources.methods.filter(({ title }) => !sources.rows.some(row => comparable(row.title) === comparable(title)))
      .map(({ id, title, family }) => entry(upperFirst(title), also(`method:${id}`), {
        note: sources.rows.find(row => row.id === family)?.title ?? PLACES.analysis.name, stays: true, choose: () => sources.openMethod(id),
      })),
  ];

  /** The panel's places, read when the box is entered. */
  let places = [];
  const readPlaces = () => {
    places = panelPlaces(sidebar).map(place => entry(place.name, place.id === '' ? [] : also(`#${place.id}`), {
      note: place.panel, stays: true, choose: () => goToPlace(place, sidebar),
    }));
  };
  const everything = () => [
    ...sources.fields().map(({ name, choose }) => entry(name, [], { note: 'Field', choose })),
    ...analyses,
    ...places,
    ...sources.keys().map(({ name, key, run }) => entry(name, [], { note: key, isKey: true, choose: run })),
    ...sources.datasets().map(({ name, note, choose }) => entry(name, [], { note, stays: true, choose })),
  ];

  let genes = NO_GENES;
  /** What is listed: a `Findable`, or a gene by its place in what the gene search found. @type {Array<Findable|number>} */
  let found = [];
  /** Where the focus was when the box was called by its key. @type {HTMLElement|null} */
  let cameFrom = null;
  /** The query Enter was pressed on that finds nothing yet, while names of genes it could be are read. @type {string|null} */
  let entered = null;

  function buildOption(at) {
    const each = found[at];
    if (typeof each === 'number') {
      const option = genes.option(each);
      if (option.querySelector('.dropdown-item-note') === null) option.append(' ', noteOf('Gene', false));
      option.classList.add('find-item');
      return option;
    }
    const option = doc.createElement('div');
    option.className = 'dropdown-item find-item';
    const name = doc.createElement('span');
    name.className = 'find-name';
    name.textContent = each.name;
    option.append(name);
    if (each.note !== '') option.append(' ', noteOf(each.note, each.isKey === true));
    return option;
  }

  function noteOf(text, isKey) {
    const note = doc.createElement(isKey ? 'kbd' : 'span');
    note.className = isKey ? 'find-key' : 'dropdown-item-note';
    note.textContent = text;
    return note;
  }

  const list = createWindowedListbox({ input, listbox, idPrefix: 'find-option', buildOption, onLeave: leave, signal });
  const isOpen = () => !listbox.hidden;

  /** The list again with the names read since; what the person moved to stays the active one. */
  function showMore() {
    if (!isOpen() || comparable(input.value) === '') return;
    const active = list.getActiveIndex();
    const moved = active < 0 ? null : shownAs(active);
    show();
    if (moved !== null) list.setActive(found.findIndex((_, at) => shownAs(at) === moved));
  }
  /** What tells one entry of the list from the others. */
  const shownAs = at => {
    const each = found[at];
    return typeof each === 'number' ? `gene ${genes.name(each)}` : `${each.note} ${each.name}`;
  };

  function show(all = false) {
    const query = input.value;
    const blank = comparable(query) === '' && query.trim() === '';
    if (blank && !all) {
      hide();
      return;
    }
    genes = blank ? NO_GENES : sources.genes(query, () => list.whenNotPressed(showMore));
    found = blank
      ? everything().map(({ of }) => of)
      : rankFound(everything(), { count: genes.count, name: genes.name, called: genes.called, of: at => at }, query);
    listbox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    // The names people give genes matter where a gene is what was found nearest, or nothing was.
    const ofGenes = found.length === 0 || typeof found[0] === 'number';
    if (!ofGenes) genes.leave();
    const said = ofGenes ? genes.said : null;
    if (found.length > 0) {
      status.textContent = said ?? '';
      list.reset(found.length, { note: said });
      return;
    }
    const nothing = doc.createElement('div');
    nothing.className = 'dropdown-no-results';
    nothing.textContent = said ?? (entered === query ? READING_NAMES_LINE : 'Nothing found');
    status.textContent = nothing.textContent;
    list.showMessage(nothing);
  }

  function hide() {
    entered = null;
    genes.leave();
    genes.closed();
    found = [];
    genes = NO_GENES;
    status.textContent = '';
    listbox.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    list.reset(0);
  }

  /** The focus is elsewhere: the box is empty again. */
  function leave() {
    input.value = '';
    cameFrom = null;
    hide();
  }

  /** Give the focus back to where it was. */
  function giveBack() {
    const back = cameFrom;
    input.blur();
    if (back !== null && back.isConnected) back.focus({ preventScroll: true });
  }

  function choose(at) {
    const each = found[at];
    if (each === undefined) return;
    const act = typeof each === 'number' ? (own => () => own.choose(each))(genes) : each.choose;
    if (typeof each !== 'number' && each.stays === true) {
      leave();
      act();
      return;
    }
    giveBack();
    leave();
    act();
  }

  /**
   * Enter: the entry the person moved to, else the first. Which gene is first
   * is known once every name it could be is read, and the gene search waits
   * for them: it is asked by what is typed. Where nothing is found, the box
   * waits here, for what is typed may be no gene's name.
   */
  function enter() {
    const active = list.getActiveIndex();
    if (active < 0 && typeof found[0] === 'number') {
      const { awaited, sure, enter: askGenes } = genes;
      if (!awaited && !sure) return;
      giveBack();
      leave();
      askGenes();
      return;
    }
    if (active >= 0 || found.length > 0 || !genes.awaited) {
      choose(Math.max(0, active));
      return;
    }
    const query = input.value;
    entered = query;
    const { namesRead } = genes;
    show();
    void namesRead().then(() => {
      if (entered !== query) return;
      entered = null;
      show();
      enter();
    });
  }

  listbox.addEventListener('click', event => {
    const option = event.target instanceof view.Element ? event.target.closest('[role="option"]') : null;
    if (option !== null) choose(Number(option.getAttribute('aria-posinset')) - 1);
  }, { signal });

  // What is brought to the panel's top stops below the box, except the box itself (`data-finding`, `_sidebar.css`).
  const scroller = input.closest('.sidebar-scroll');
  input.addEventListener('focus', () => {
    scroller?.toggleAttribute('data-finding', true);
    readPlaces();
  }, { signal });
  input.addEventListener('blur', () => scroller?.toggleAttribute('data-finding', false), { signal });
  input.addEventListener('input', () => {
    entered = null;
    show();
  }, { signal });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      giveBack();
      leave();
      return;
    }
    if (list.handleKeydown(event, { isOpen, open: () => show(true) })) {
      // Moved to an entry since: theirs to choose.
      entered = null;
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    enter();
  }, { signal });

  doc.addEventListener('keydown', event => {
    if (!asksToFind(event, apple) || event.defaultPrevented) return;
    if (doc.querySelector('dialog[open]') !== null) return;
    event.preventDefault();
    if (event.repeat) return;
    const from = doc.activeElement;
    void revealInSidebar(doc, () => {
      focusField(input, { select: true });
      if (from !== input) cameFrom = from instanceof view.HTMLElement && from !== doc.body ? from : null;
    });
  }, { signal });

  setControlAvailability(input, null);

  return {
    destroy() {
      lifecycle.abort();
      hide();
    },
  };
}
