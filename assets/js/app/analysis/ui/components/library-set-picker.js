/**
 * @fileoverview A gene set taken from the library, in the gene-set editor: a
 * button that lists the collections (`library-list.js`), then a box that
 * finds one of the chosen collection's sets by the words of its name. The
 * collection is downloaded when it is chosen, once, and stored like any
 * library file; the set comes with its genes and the file they are from.
 *
 * @module analysis/ui/components/library-set-picker
 */

import { createDetailedStatusLine } from '../../../ui/components/controls.js';
import { openMenu } from '../../../ui/components/menu.js';
import { createWindowedListbox } from '../../../ui/components/windowed-listbox.js';
import { focusField } from '../../../ui/core/focus-field.js';
import { createDomId } from '../../../utils/dom-id.js';
import { geneSetsFound } from '../../../../data/library/gene-sets.js';
import { LIBRARY_REFUSALS, LibraryRefused, isOutOfReach } from '../../../../data/library/library-refused.js';
import { downloadingText } from '../../../../data/library/library-words.js';
import { getLibraryFile } from '../../../../data/library/store.js';
import { isCancellation } from '../../../../utils/abort.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { NO_ANSWER } from '../../../../utils/storage-wait.js';
import { OUT_OF_REACH_LINE } from '../../shared/library-options.js';
import { libraryFileMenu } from './library-list.js';

/**
 * @param {object} options
 * @param {HTMLButtonElement} options.button - Opens the list of collections
 * @param {() => ('human'|'mouse'|null)} options.organism - What the dataset's genes look like: its collections come first
 * @param {(set: {name: string, genes: string[], library: import('../../../../data/library/library-value.js').LibraryValue}) => void} options.onSet
 * @param {boolean} options.once - Whether one set is all that is taken: the box then goes with it
 * @param {AbortSignal} options.signal
 * @returns {{root: HTMLElement}} The box and its status, shown while a collection is chosen
 */
export function createLibrarySetPicker({ button, organism, onSet, once, signal }) {
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  const root = document.createElement('div');
  root.className = 'gene-set-library';
  root.hidden = true;
  const box = document.createElement('div');
  box.className = 'searchable-dropdown';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'obs-select';
  input.autocomplete = 'off';
  input.spellcheck = false;
  const listbox = document.createElement('div');
  listbox.className = 'dropdown-list';
  listbox.id = createDomId('library-sets');
  listbox.hidden = true;
  input.setAttribute('aria-controls', listbox.id);
  input.setAttribute('aria-expanded', 'false');
  box.append(input, listbox);
  const status = createDetailedStatusLine({ tip: 'library-file', label: 'About the collection chosen' });
  root.append(box, status.root);

  /** The collection chosen, read; null: none yet. */
  let file = /** @type {import('../../../../data/library/store.js').LibraryFile|null} */ (null);
  /** The sets listed, by their places in the collection. */
  let found = /** @type {number[]} */ ([]);
  /** The turn of the last collection chosen: one still being read when another is chosen is not taken. */
  let turn = 0;

  const list = createWindowedListbox({
    input,
    listbox,
    idPrefix: `${listbox.id}-option`,
    buildOption: place => {
      const set = file.data.sets[found[place]];
      const item = document.createElement('div');
      item.className = 'dropdown-item';
      item.dataset.optionKey = String(found[place]);
      item.textContent = `${set.name} (${formatCount(set.genes.length)})`;
      item.title = `${set.name}: ${formatCountOf(set.genes.length, 'gene')}`;
      return item;
    },
    onLeave: () => closeList(),
    signal,
  });
  const isOpen = () => !listbox.hidden;
  function closeList() {
    listbox.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    list.setActive(-1);
  }
  function openList() {
    if (file === null) return;
    found = geneSetsFound(file.data.sets, input.value);
    if (found.length === 0) {
      closeList();
      return;
    }
    listbox.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    list.reset(found.length);
    list.setActive(0);
  }

  function take(place) {
    const { name, genes } = file.data.sets[place];
    input.value = '';
    closeList();
    root.hidden = once;
    onSet({ name, genes: [...genes], library: file.value });
    if (once) focusField(button);
    else focusField(input);
  }

  async function choose(value) {
    const mine = ++turn;
    file = null;
    root.hidden = false;
    box.hidden = true;
    input.value = '';
    closeList();
    status.set('Reading the collection', null);
    try {
      const read = await getLibraryFile(value, { kind: 'gene-sets', signal, onDownload: said => { if (mine === turn) status.set(downloadingText(said), null); } });
      if (signal.aborted || mine !== turn) return;
      file = read;
      const sets = formatCountOf(read.data.sets.length, 'set');
      input.placeholder = `Find one of its ${sets}`;
      input.setAttribute('aria-label', `Find a gene set of ${read.name}`);
      status.set([read.name, sets, read.facts?.license.name ?? 'your file'].join(' · '), read.facts === null ? null : `Version ${read.facts.version}. To cite: ${read.facts.citation.text}`);
      box.hidden = false;
      focusField(input);
      openList();
    } catch (error) {
      if (isCancellation(error) || signal.aborted || mine !== turn) return;
      if (!(error instanceof LibraryRefused)) throw error;
      status.set(error.code === LIBRARY_REFUSALS.silent ? NO_ANSWER : isOutOfReach(error) ? 'It cannot be downloaded now' : 'It cannot be read', error.message, 'warning');
    }
  }

  let opening = false;
  button.addEventListener('click', async () => {
    if (opening) return;
    opening = true;
    button.setAttribute('aria-busy', 'true');
    try {
      const { refused, items, find } = await libraryFileMenu({ kind: 'gene-sets', organism: organism(), shown: file?.value.sha256 ?? null, choose, signal });
      if (signal.aborted) return;
      if (refused !== null) {
        root.hidden = false;
        box.hidden = file === null;
        status.set(isOutOfReach(refused) ? OUT_OF_REACH_LINE : 'The library cannot be read', refused.message, 'warning');
      }
      if (items.length > 0) openMenu({ anchor: button, items, label: 'Gene-set collections', find });
    } catch (error) {
      if (!isCancellation(error)) throw error;
    } finally {
      opening = false;
      button.removeAttribute('aria-busy');
    }
  }, { signal });

  input.addEventListener('input', openList, { signal });
  input.addEventListener('click', () => { if (!isOpen()) openList(); }, { signal });
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (isOpen()) closeList();
      else {
        root.hidden = true;
        focusField(button);
      }
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const active = list.getActiveIndex();
      if (isOpen() && active >= 0) take(found[active]);
      return;
    }
    list.handleKeydown(event, { isOpen, open: openList });
  }, { signal });
  listbox.addEventListener('mousedown', event => {
    const item = event.target instanceof Element ? event.target.closest('.dropdown-item[data-option-key]') : null;
    if (item !== null) take(Number(item.dataset.optionKey));
  }, { signal });

  return { root };
}
