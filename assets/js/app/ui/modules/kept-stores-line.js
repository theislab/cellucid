/**
 * @fileoverview The Stored row of Session: what is kept in this browser
 * for later visits (`data/anndata/transcode/space.js`: files that cannot be
 * read in parts, converted once — R objects, MatrixMarket folders — files a
 * host serves only whole, and the gene indexes of matrices stored cell by
 * cell, `data/anndata/kept-column-index.js`), in one short summary, with
 * Manage…, which opens the Stored dialog (`kept-stores-dialog.js`) listing
 * every item by dataset, the saved states of histories
 * (`app/history/autosave.js`), My datasets (`app/library/my-datasets.js`,
 * listed in its own dialog; it has its own control above, so this line does
 * not count it), the connection speeds remembered per host, the hosts
 * whose requests a visit starts spaced apart (`data/host-link-memory.js`)
 * and the decoder choices (`formats/io/decoder-memory.js`).
 *
 * Always there, so nothing under it moves when something is kept: until its
 * first read, which a slow storage answers seconds later, it says "Reading…"
 * and Manage… is off; while nothing is kept it
 * says "Nothing stored yet" and Manage… stays off; while all that is kept is
 * what it does not count (My datasets, the decoder choices), it says "No
 * results stored" and Manage… lists that (`kept-stores-reading.js`, the one
 * reading the dialog's rows are made of too). In a window that gives the
 * site no storage that lasts (a private window) it says so, and Manage…
 * shows where data is kept (`keptStoragePlace`); while the browser's storage
 * gives no answer it says that. Refreshed when the app starts, whenever an
 * opening ends (it may have kept a file), and whenever what is kept changed,
 * in this page, a worker of it or another tab (`data/kept/catalog.js`
 * `onKeptChange`), or a saved state, My datasets or a file kept to reopen
 * did. A refresh reads the catalog's records once, whatever is
 * kept, and refreshes asked for while one runs are one more refresh after
 * it, not one each.
 *
 * @module ui/modules/kept-stores-line
 */

import { onKeptChange } from '../../../data/kept/catalog.js';
import { onSavedStatesChange } from '../../history/autosave.js';
import { onLocalFilesChange } from '../../library/local-file-handles.js';
import { onMyDatasetsChange } from '../../library/my-datasets.js';
import { getOpeningProgress } from '../../../data/opening-progress.js';
import { formatBytes, formatCountOf } from '../../../utils/format-units.js';
import { PLACES } from '../../../words/place-names.js';
import { NO_ANSWER } from '../../../utils/storage-wait.js';
import { NO_ANSWER_YET, UNTIL_IT_ANSWERS, keepsAnything, readStored } from './kept-stores-reading.js';

/**
 * The summary of what is kept, beside Manage… on one line at the narrowest
 * panel (`text`), and the whole of it (`title`); both '' when nothing of
 * this is.
 * The line names the datasets opened that something is kept of (a converted
 * copy, its download, gene indexes and downloaded parts of one file are one
 * dataset) and the bytes that takes ("2 datasets · 540 MB kept"); the rest
 * -- what a catalog's listing read of datasets never opened (the picker's
 * counts: `KeptItem.listed`), dataset lists, the files of the library (gene sets, networks, models),
 * saved states of histories, hosts whose
 * connection speed or request spacing is remembered --
 * are named in the title and listed by Manage… (a count of unlike things,
 * "· 23 more", says nothing and would run under Manage…); with
 * no dataset opened, the one kind kept ("2 saved states") or how many items
 * ("3 items"). What the app measured of the hosts it read from (their speed
 * and spacing) is nothing a person kept, so it is named in the title alone.
 * The title names each ("2 datasets · 540 MB · 5 datasets only
 * listed · 2 saved states · 1 connection speed").
 *
 * @param {ReadonlyArray<import('../../../data/anndata/transcode/space.js').KeptItem>} items
 * @param {number} [hosts] - the hosts whose connection speed is remembered
 * @param {number} [saved] - the saved states kept
 * @param {number} [paces] - the hosts whose requests a visit starts spaced apart
 * @returns {{text: string, title: string}} - `text` empty: nothing the line counts is kept
 */
export function summarizeKeptStores(items, hosts = 0, saved = 0, paces = 0) {
  // The library's files and the dataset lists are of no dataset.
  const library = items.filter(item => item.kind === 'library').length;
  const lists = items.filter(item => item.kind === 'dataset-list').length;
  const ofDatasets = items.filter(item => item.kind !== 'library' && item.kind !== 'dataset-list');
  // A file is a dataset opened when one thing kept of it was not read only to list it.
  const openedFiles = new Set(ofDatasets.filter(item => !item.listed).map(item => item.file));
  const opened = ofDatasets.filter(item => openedFiles.has(item.file));
  const listed = new Set(ofDatasets.filter(item => !openedFiles.has(item.file)).map(item => item.file)).size;
  const counted = [
    ...(listed > 0 ? [`${formatCountOf(listed, 'dataset')} only listed`] : []),
    ...(lists > 0 ? [formatCountOf(lists, 'dataset list')] : []),
    ...(library > 0 ? [formatCountOf(library, 'library file')] : []),
    ...(saved > 0 ? [formatCountOf(saved, 'saved state')] : []),
  ];
  const also = [
    ...counted,
    ...(hosts > 0 ? [formatCountOf(hosts, 'connection speed')] : []),
    ...(paces > 0 ? [formatCountOf(paces, 'request spacing')] : []),
  ];
  if (opened.length === 0) {
    const text = counted.length <= 1 ? counted[0] ?? '' : formatCountOf(listed + lists + library + saved, 'item');
    return { text, title: also.join(' · ') };
  }
  const datasets = openedFiles.size;
  const bytes = opened.reduce((sum, item) => sum + item.bytes, 0);
  const kept = `${formatCountOf(datasets, 'dataset')} · ${formatBytes(bytes)}`;
  if (also.length === 0) return { text: `${kept} kept`, title: `${kept} kept` };
  return { text: `${kept} kept`, title: [kept, ...also].join(' · ') };
}

/** What the row says until what is kept is read for the first time: why Manage… is off. */
const FIRST_READING = 'Reading…';

/** What the row says in a window that gives the site no storage that lasts. */
const KEPT_UNTIL_TAB_CLOSES = 'Kept for this tab only';

/** What the row says while nothing is kept. */
const NOTHING_KEPT = 'Nothing stored yet';

/** What the row says while all that is kept is what it does not count. */
const NO_RESULTS_KEPT = 'No results stored';

/**
 * What the row says of `reading`, and whether Manage… has anything to show.
 *
 * @param {import('./kept-stores-reading.js').StoredReading} reading
 * @returns {{text: string, title: string, manage: boolean}}
 */
function describeStored(reading) {
  // A window that keeps nothing says so instead of what it holds for this visit.
  if (reading.place?.available === false) return { text: KEPT_UNTIL_TAB_CLOSES, title: KEPT_UNTIL_TAB_CLOSES, manage: true };
  const counted = summarizeKeptStores(reading.kept, reading.hosts.length, reading.saved.length, reading.paces.length);
  if (counted.text !== '') return { ...counted, manage: true };
  if (reading.place === null) return { text: NO_ANSWER, title: `${NO_ANSWER_YET} ${UNTIL_IT_ANSWERS}`, manage: true };
  if (!keepsAnything(reading)) return { text: NOTHING_KEPT, title: '', manage: false };
  const others = [
    ...(reading.listed.length + reading.local.length > 0 ? [PLACES.myDatasets.name] : []),
    ...(reading.decoders > 0 ? [formatCountOf(reading.decoders, 'decoder choice')] : []),
    ...(counted.title === '' ? [] : [counted.title]),
  ];
  return { text: NO_RESULTS_KEPT, title: [NO_RESULTS_KEPT, ...others].join(' · '), manage: true };
}

/**
 * @param {{root: HTMLElement, text: HTMLElement, manage: HTMLButtonElement}} dom
 * @param {{opening?: Object, changes?: (listener: () => void) => (() => void),
 *   savedChanges?: (listener: () => void) => (() => void), libraryChanges?: (listener: () => void) => (() => void),
 *   localChanges?: (listener: () => void) => (() => void), onManage?: (opener: HTMLElement) => void,
 *   [source: string]: unknown}} [options] - Who tells of a change of the kept items, the saved states, My datasets
 *   and the files kept to reopen; `onManage`: open the Stored dialog; any other: who answers a part of the reading
 *   (`readStored`)
 * @returns {{refresh: () => Promise<void>, destroy: () => void}}
 */
export function initKeptStoresLine(dom, {
  opening = getOpeningProgress(), changes = onKeptChange, savedChanges = onSavedStatesChange,
  libraryChanges = onMyDatasetsChange, localChanges = onLocalFilesChange, onManage = () => {}, ...sources
} = {}) {
  if (!dom?.root || !dom?.text || !dom?.manage) throw new TypeError('The Stored row needs its root, text and Manage button.');
  let lastState = null;
  /** The refresh under way, and whether another was asked for since it began. */
  let running = null;
  let again = false;
  /** The latest read. */
  let generation = 0;

  async function read() {
    const mine = ++generation;
    show(await readStored({ late: reading => { if (mine === generation) show(reading); }, ...sources }));
  }

  function show(reading) {
    const said = describeStored(reading);
    dom.text.textContent = said.text;
    // What more there is than the line says; cut, the line shows whole where it is pointed at (`full-text-reveal.js`).
    dom.text.title = said.title === said.text ? '' : said.title;
    dom.manage.disabled = !said.manage;
  }

  /** Show what is kept now: resolves once a read begun after this call was shown. */
  function refresh() {
    if (running !== null) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await read();
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  dom.text.textContent = FIRST_READING;
  const manage = () => onManage(dom.manage);
  dom.manage.addEventListener('click', manage);
  const stops = [changes, savedChanges, libraryChanges, localChanges].map(hear => hear(() => void refresh()));
  const unsubscribe = opening.subscribe(snapshot => {
    const state = snapshot?.state ?? null;
    if (state !== lastState && state !== 'running') void refresh();
    lastState = state;
  });
  void refresh();
  return {
    refresh,
    destroy() {
      unsubscribe();
      for (const stop of stops) stop();
      dom.manage.removeEventListener('click', manage);
    },
  };
}
