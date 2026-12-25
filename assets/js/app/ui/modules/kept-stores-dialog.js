/**
 * @fileoverview The Stored dialog (Session › Stored › Manage…):
 * everything kept in this browser for later visits
 * (`data/anndata/transcode/space.js` `listKeptStores`), grouped by dataset —
 * the name it was opened or listed under (a catalog's name for one of its
 * datasets), then its file's name and host, never a link — with a row per
 * kind kept of it (a converted R object or MatrixMarket folder, a file
 * downloaded whole, the gene index of a matrix stored cell by cell for one
 * cell order, the data computed from it, and any other kind the list
 * carries; the files of the library, such as gene sets, are a group of their
 * own, each by its name), each with its size, whether it was only listed (read for a
 * catalog's picker, never opened), when it was last used, whether an open
 * tab uses it and, where known, what it spares the next opening. The person ticks rows and removes
 * them, removes one dataset's whole, or everything no tab uses
 * (`removeKeptStores`). A row an open tab uses cannot be ticked, and says
 * so. A dataset's computed data is one row; *Results* under it opens the
 * table of them (`data/kept/computed-results.js` `listComputedResults`:
 * each result's method and keys, its size, when it was last used and how
 * many saved states use it), each ticked and removed like a row. A removal
 * that takes a saved state or My datasets asks first and says what goes
 * (`removalQuestion`): nothing makes them again, where a kept file is read
 * again at the next opening. Under the
 * datasets, the saved states
 * (`app/history/autosave.js`: the histories this browser autosaved and the
 * named saves, in IndexedDB: one row per saved state, its dataset, steps,
 * size and when it was last written, chosen and removed like the others),
 * then My datasets (`app/library/my-datasets.js`: the datasets opened in this
 * browser and the handles of the files and folders of this computer among
 * them, `app/library/local-file-handles.js`) as one row: how many, Show…,
 * which opens its own dialog where each is listed (each dataset is listed
 * there and only there), and Remove, which forgets the list and the handles;
 * then the connection
 * speeds remembered per host (`data/host-link-memory.js`: an origin and its
 * measured round trip and rate, no dataset) are one row with its own Remove;
 * each host whose requests a later visit starts spaced apart (a kept pace,
 * same module: an origin and a time, kept only for a host that gave
 * evidence that it limits requests) is a row of its own with Forget, which
 * also ends the spacing in this visit; and the decoders measured fastest in
 * this browser (`formats/io/decoder-memory.js`: codec families and size
 * classes, no dataset) are one more; Remove all forgets them too.
 *
 * Its foot, *Where it's kept*, says where all of it lives, as this browser
 * says it (`keptStoragePlace`): this site's private storage in the browser
 * profile, how much the browser lets the site use, and whether it keeps it
 * when the disk runs low, with the request to (`keepKeptStoresWhenSpaceIsLow`,
 * asked only on the person's click), and whether Cellucid itself opens with
 * no network (`app/opens-offline.js`). A window that gives the site no
 * storage says it keeps data only until the tab closes.
 *
 * An agent, a notebook and a replay list and remove the same rows with
 * `stored.list` and `stored.remove` (`app/actions/definitions/stored.js`),
 * provided here on the same listing and the same removal as the buttons;
 * while the storage gives no answer they are refused with that.
 *
 * A native `<dialog>` (`components/app-dialog.js`): focus trap, Escape and
 * the return of focus come from the browser.
 *
 * @module ui/modules/kept-stores-dialog
 */

import { checkKeptStores, keepKeptStoresWhenSpaceIsLow, removeKeptStores } from '../../../data/anndata/transcode/space.js';
import { onKeptChange } from '../../../data/kept/catalog.js';
import { codeCacheBytes } from '../../../data/kept/code-cache.js';
import { RESULT_ID, listComputedResults, removeComputedResults } from '../../../data/kept/computed-results.js';
import { describeHostPace, forgetHostLinks, forgetHostPace, rememberedHostPaces, rememberedHosts } from '../../../data/host-link-memory.js';
import { realmHosts } from '../../../formats/io/hosts.js';
import { countDecoderDecisions, forgetDecoderDecisions } from '../../../formats/io/decoder-memory.js';
import { onSavedStatesChange, readSavedStates, removeSavedStates } from '../../history/autosave.js';
import { localHandlesAvailable, onLocalFilesChange } from '../../library/local-file-handles.js';
import { forgetMyDatasets, onMyDatasetsChange } from '../../library/my-datasets.js';
import { LEAVING, REMOVED_ONCE_FREE, staysInUse } from '../../../words/in-use.js';
import { PLACES } from '../../../words/place-names.js';
import { NOT_ALL_YET, NO_ANSWER_YET, READING, UNTIL_IT_ANSWERS, keepsAnything, readStored } from './kept-stores-reading.js';
import { savedStateWords } from './state/model.js';
import { describeSubsampleMethod } from '../../../data/subsample.js';
import { formatBytes, formatCount, formatCountOf, formatDuration, formatAgo } from '../../../utils/format-units.js';
import { joinFailure, sayFailure } from '../../../utils/errors.js';
import { STORAGE_SILENT } from '../../../utils/indexed-db-open.js';
import { askStorage, readParts } from '../../../utils/storage-wait.js';
import { upperFirst } from '../../../utils/text-case.js';
import { createButton, createDisclosure, createSelectItem, renderFactList } from '../components/controls.js';
import { wireAppDialog } from '../components/app-dialog.js';
import { fitNames } from '../components/name-list.js';
import { showConfirmDialog } from '../components/confirm-dialog.js';
import { keepForOffline } from '../../opens-offline.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { listNames, quoteName } from '../../actions/targets/names.js';
import { pressEnded } from '../core/press-hold.js';

/** The order a dataset's rows are listed in, by kind; a kind not named here comes last. */
const KIND_ORDER = ['link', 'parts', 'gene-index', 'converted', 'download', 'computed'];

/**
 * What a kept item is, in a few words.
 *
 * @param {import('../../../data/anndata/transcode/space.js').KeptItem} item
 * @returns {string}
 */
export function describeKeptKind(item) {
  switch (item.kind) {
    case 'converted': return 'Converted copy';
    case 'download': return 'Whole download';
    case 'parts': return 'Downloaded parts';
    case 'gene-index': {
      const cells = item.order == null
        ? null
        : item.order.order === 'file' ? 'every cell' : 'part of the cells';
      const of = [item.matrix, cells].filter(Boolean).join(', ');
      return of === '' ? 'Gene index' : `Gene index (${of})`;
    }
    case 'computed': return item.count > 0 ? `Computed data (${formatCountOf(item.count, 'result')})` : 'Computed data';
    case 'link': return 'What its link opens';
    case 'dataset-list': return 'The list last read, and starting views';
    case 'library': return item.what ?? 'A file of the library';
    default: return `Kept ${item.kind}`;
  }
}

/**
 * One computed result as a row of its dataset's table of results: its
 * method and the keys it made, its size, and the facts under it (when last
 * used, whether another version of Cellucid made its values, whether a tab
 * uses it, how many saved states use it).
 *
 * @param {import('../../../data/kept/computed-results.js').KeptResult} result
 * @param {number} [now]
 * @returns {{name: string, size: string, meta: string, removable: boolean}}
 */
export function describeKeptResult(result, now = Date.now()) {
  const use = result.histories > 0 ? `used by ${formatCountOf(result.histories, 'saved state')}` : result.held || result.tabs > 0 ? '' : 'not referred to';
  return {
    name: `${result.method}: ${result.keys.join(', ')}`,
    size: formatBytes(result.bytes),
    meta: [
      result.used > 0 ? `used ${formatAgo(result.used, now).long}` : '',
      result.otherVersion ? 'made by another version of Cellucid' : '',
      ...(result.leaving ? [LEAVING] : [result.held ? 'in use by an open tab' : '', use]),
    ].filter(Boolean).join(' · '),
    removable: !result.leaving,
  };
}

/**
 * One kept item as a row of its dataset: what it is, its size, and the facts
 * under it (when last used, whether a tab uses it, what it spares, how the
 * cells of a gene index of part of them were chosen).
 *
 * @param {import('../../../data/anndata/transcode/space.js').KeptItem} item
 * @param {number} [now]
 * @returns {{name: string, size: string, meta: string, removable: boolean}}
 */
export function describeKeptItem(item, now = Date.now()) {
  const held = usedBy(item);
  const saves = Number.isFinite(item.saves) && item.saves > 0 ? `saves ${formatBytes(item.saves)} next open` : '';
  // Which part of the cells: what tells two indexes of one matrix apart.
  const chosen = item.kind === 'gene-index' && item.order != null && item.order.order !== 'file' ? `cells by ${describeSubsampleMethod(item.order)}` : '';
  return {
    name: describeKeptKind(item),
    size: formatBytes(item.bytes),
    // How long ago, in the words every list of the app uses (`utils/format-units.js` `formatAgo`);
    // first, that it was read only to list the dataset in a catalog's picker.
    meta: [item.listed === true ? 'only listed' : '', item.used > 0 ? `used ${formatAgo(item.used, now).long}` : '', held, saves, chosen]
      .filter(Boolean).join(' · ') || 'not used yet',
    removable: !item.leaving,
  };
}

/** Whether a tab uses a row's thing, and that it goes with that tab once it was removed: empty for one no tab uses. */
function usedBy({ held, leaving }) {
  if (leaving) return LEAVING;
  return held === 'this-tab' ? 'in use by this tab' : held === 'other-tab' ? 'in use by another tab' : '';
}

/** The id a saved state's row carries (`saved:` and its id), apart from kept items' ids. */
const SAVED_ID = 'saved:';

/**
 * A saved state as a row: its dataset, its size, and what it is (the
 * history this browser kept, or a save under its name), how many steps it
 * holds, and when it was last written, or that an open tab writes it (then
 * it changes as that tab works): one removed in use stays until that tab
 * closes, as a kept item a tab uses does.
 *
 * @param {{kind: 'autosave'|'named', name: string|null, lastStep?: string|null, dataset: {name: string|null}, steps: number,
 *   bytes: number, updatedAt: number, openable: boolean, inFile?: boolean, held: 'this-tab'|'other-tab'|'none', leaving?: boolean}} saved - `readSavedStates`
 * @param {number} [now]
 * @returns {{name: string, size: string, meta: string, removable: boolean}}
 */
export function describeSavedState(saved, now = Date.now()) {
  return {
    name: saved.dataset.name ?? 'Unnamed dataset',
    size: formatBytes(saved.bytes),
    meta: [
      savedStateWords(saved),
      formatCountOf(saved.steps, 'step'),
      usedBy(saved) || (saved.updatedAt > 0 ? `${saved.kind === 'named' ? 'saved' : 'changed'} ${formatAgo(saved.updatedAt, now).long}` : ''),
      saved.openable ? '' : 'kept by another version',
    ].filter(Boolean).join(' · '),
    removable: saved.leaving !== true,
  };
}

/**
 * My datasets as the dialog's row: its name, how many datasets it lists
 * and, where the browser gives handles, how many of them are files or
 * folders of this computer it keeps the handle of. Null when it holds
 * nothing.
 *
 * @param {number} datasets - `listMyDatasets`
 * @param {number} [files] - `listLocalFiles`: the handles kept
 * @returns {{name: string, facts: string}|null}
 */
export function describeMyDatasets(datasets, files = 0) {
  if (!(datasets > 0) && !(files > 0)) return null;
  return {
    name: PLACES.myDatasets.name,
    facts: [
      `${formatCountOf(datasets, 'dataset')} opened in this browser`,
      files > 0 ? formatCountOf(files, 'file to reopen', 'files to reopen') : null,
    ].filter(Boolean).join(' · '),
  };
}

/**
 * The kept items by dataset (`item.file`): its file's name and host, the
 * name it was opened or listed under (`title`: a catalog's name for one of
 * its datasets; null when none was given), its rows in kind order, its
 * bytes, most recently used dataset first.
 *
 * @param {ReadonlyArray<import('../../../data/anndata/transcode/space.js').KeptItem>} items
 * @returns {Array<{file: string, name: string, title: string|null, host: string, bytes: number, used: number,
 *   items: import('../../../data/anndata/transcode/space.js').KeptItem[]}>}
 */
export function groupKeptItems(items) {
  const groups = new Map();
  for (const item of items) {
    let group = groups.get(item.file);
    if (group === undefined) {
      group = { file: item.file, name: null, title: null, host: null, bytes: 0, used: 0, items: [] };
      groups.set(item.file, group);
    }
    group.name ??= item.name;
    group.title ??= item.title ?? null;
    group.host ??= item.host;
    group.bytes += item.bytes;
    group.used = Math.max(group.used, item.used);
    group.items.push(item);
  }
  const rank = kind => (KIND_ORDER.includes(kind) ? KIND_ORDER.indexOf(kind) : KIND_ORDER.length);
  return [...groups.values()]
    .map(group => ({
      ...group,
      name: group.name ?? 'Unnamed file',
      host: group.host ?? 'this computer',
      items: group.items.sort((a, b) => rank(a.kind) - rank(b.kind) || b.used - a.used),
    }))
    .sort((a, b) => b.used - a.used || (a.file < b.file ? -1 : 1));
}

/** The *Opens offline* row of each answer (`OfflineOpening`). */
const OPENS_OFFLINE = Object.freeze({
  kept: {
    value: 'yes',
    title: 'Cellucid itself is kept here, so it opens with no connection, and files on this computer open in it, with their analyses and charts. A dataset opened from a link opens as far as this browser keeps its parts; the rest needs the connection.',
  },
  later: {
    value: 'from a later visit',
    title: 'Not every file of Cellucid is kept here yet; the next visit with a connection keeps the rest.',
  },
  refused: {
    value: 'no, this browser does not keep Cellucid',
    title: 'The browser refused to keep the page: a private window, an address without https, or no room for it. With no connection it cannot open.',
  },
});

/**
 * Whether this browser opens Cellucid with no network, as a row. A window
 * whose storage does not last keeps the app's files as long as it is open.
 *
 * @param {{opening: import('../../opens-offline.js').OfflineOpening, bytes: number}} offline
 * @param {boolean} lasts - Whether what the window keeps outlives it (`keptStoragePlace` `available`)
 * @returns {import('../components/controls.js').FactRow}
 */
function offlineFact({ opening, bytes }, lasts) {
  const { value, title } = OPENS_OFFLINE[opening];
  const until = opening === 'kept' && !lasts ? ', until the tab closes' : '';
  const takes = bytes > 0 ? ` · ${formatBytes(bytes)}` : '';
  return { label: 'Opens offline', value: `${value}${until}${takes}`, title: `${title} Cellucid's own files are the first to go when room is short.` };
}

/** What a browser that removes this site's storage takes for good, and what to do about it. */
const NOWHERE_ELSE = `Saved states and ${PLACES.myDatasets.name} are nowhere else: Save… (State) puts a state in a file.`;

/**
 * Where what is kept lives, as rows of the dialog's *Where it's kept*
 * table (`renderFactList`).
 *
 * @param {import('./kept-stores-reading.js').StoredReading['place']} place
 * @param {{asked?: boolean|null, handles?: boolean, offline?: {opening: import('../../opens-offline.js').OfflineOpening, bytes: number}|null}} [request] - `asked`: what the browser
 *   answered when asked to keep it when space is low (null: not asked);
 *   `handles`: whether this browser gives handles of files to reopen
 *   (`localHandlesAvailable`), the only browsers where they are named;
 *   `offline`: whether it opens Cellucid with no network (`keepForOffline`)
 *   and the bytes the app's own files take (`codeCacheBytes`); null, no row:
 *   not answered yet, or a page that runs its sources
 * @returns {import('../components/controls.js').FactRow[]}
 */
export function whereFacts(place, { asked = null, handles = false, offline = null } = {}) {
  const opensOffline = offline === null ? [] : [offlineFact(offline, place?.available !== false)];
  if (place === null) return [{ label: 'Place', value: 'This browser\'s storage gives no answer', title: UNTIL_IT_ANSWERS }, ...opensOffline];
  if (!place.available) {
    return [{
      label: 'Place',
      value: 'This browser window keeps data only until the tab closes',
      title: 'It gives this site no storage that lasts (a private window, or a browser without it): nothing is kept for a later visit.',
    }, ...opensOffline];
  }
  let host = null;
  try {
    host = place.origin === null ? null : new URL(place.origin).host;
  } catch {
    host = null;
  }
  const rows = [
    {
      label: 'Place',
      value: `this browser's private storage for ${host ?? 'this site'}`,
      title: `The storage of ${place.origin ?? 'this site'} in this browser (its private file system, IndexedDB and localStorage), inside this browser profile and managed by the browser: not a folder you can open from your file manager.`,
    },
    {
      label: 'Holds',
      value: `files, saved states, ${PLACES.myDatasets.name}, connection speeds`,
      title: handles
        ? `Files in its private file system, the saved states of histories, ${PLACES.myDatasets.name} with the browser's handles of files to reopen and the decoder choices in its IndexedDB, connection speeds and request spacing in its localStorage: all of them this site's storage in this browser.`
        : `Files in its private file system, the saved states of histories, ${PLACES.myDatasets.name} and the decoder choices in its IndexedDB, connection speeds and request spacing in its localStorage: all of them this site's storage in this browser.`,
    },
    {
      label: 'Removed by',
      value: 'this dialog, Clear site data, or the browser by itself',
      title: `Safari removes what a site keeps once you have used Safari on seven days without a click, a tap or a key pressed there. Any browser can when the disk runs low. ${NOWHERE_ELSE}`,
    },
    ...opensOffline,
  ];
  if (place.estimate !== null) {
    const left = Math.max(0, place.estimate.quota - place.estimate.usage);
    rows.push({
      label: 'Space',
      value: `${formatBytes(place.estimate.usage)} used · ${formatBytes(left)} free (browser's figures)`,
      title: 'The browser\'s own estimate for this whole site, not only what this dialog lists; the browser decides how much a site may use.',
    });
  }
  const kept = asked === true || place.persisted === true;
  rows.push({
    label: 'Kept when space is low',
    value: kept
      ? 'yes'
      : asked === false
        ? 'no (the browser declined)'
        : place.persisted === false ? 'no, the browser may clear it' : 'not said by the browser',
    title: kept
      ? 'The browser keeps this site\'s storage when the disk runs low.'
      : `When the disk runs low the browser may clear this site's storage. Datasets are then read again when next opened. ${NOWHERE_ELSE}`,
  });
  return rows;
}

/**
 * The connection speeds remembered per host, as the dialog's row: its name
 * ("Connection speeds remembered (2 hosts)"), the hosts, and each host's
 * figures as the tooltip. Null when none is remembered.
 *
 * @param {ReadonlyArray<{origin: string, latencyMs: number, bytesPerMs: number}>} hosts - `rememberedHosts`
 * @returns {{name: string, facts: string, title: string}|null}
 */
export function describeRememberedHosts(hosts) {
  if (hosts.length === 0) return null;
  const hostOf = origin => {
    try {
      return new URL(origin).host;
    } catch {
      return origin;
    }
  };
  return {
    name: `Connection speeds remembered (${formatCountOf(hosts.length, 'host')})`,
    facts: hosts.map(host => hostOf(host.origin)).join(', '),
    title: hosts
      .map(host => `${hostOf(host.origin)}: ${formatDuration(host.latencyMs)} round trip, ${formatBytes(host.bytesPerMs * 1000)}/s`)
      .join('\n'),
  };
}

/**
 * A host whose requests a later visit starts spaced apart, as its row: what
 * it is, the host and the spacing with when it was kept, and what a person
 * may want to know before Forget as the tooltip.
 *
 * @param {{origin: string, paceMs: number, at: number}} pace - one of `rememberedHostPaces`
 * @param {number} [now]
 * @returns {{name: string, facts: string, title: string, host: string}}
 */
export function describeRememberedPace(pace, now = Date.now()) {
  const words = describeHostPace(pace.origin, pace.paceMs);
  return {
    name: 'Request spacing',
    facts: [words.host, words.apart, pace.at > 0 ? `kept ${formatAgo(pace.at, now).long}` : ''].filter(Boolean).join(' · '),
    title: `${words.host} stopped answering this site more than once, or states a limit, so a visit starts with its requests spaced apart. `
      + 'Every visit halves the spacing as the host keeps answering, and keeps what it ends at; Forget sends requests unspaced again, now and on later visits.',
    host: words.host,
  };
}

/**
 * The decoders measured fastest in this browser, as the dialog's row; null
 * when none is kept.
 *
 * @param {number} count - `countDecoderDecisions`: the size classes decided
 * @returns {{name: string, facts: string, title: string}|null}
 */
export function describeDecoderDecisions(count) {
  if (!(count > 0)) return null;
  return {
    name: `Decoder choices measured (${formatCountOf(count, 'chunk size')})`,
    facts: 'This browser\'s fastest decoders: where a visit starts, measured again while idle',
    title: 'Which decoder (WebAssembly or JavaScript, the browser\'s own or fflate) decoded each compression and chunk size fastest here. A visit decodes with them from its first chunk and measures each again once, while idle. No dataset is kept.',
  };
}

/**
 * The hosts whose requests a visit starts spaced apart, as `stored.list`
 * says them: each by the host its row names, most recently kept first.
 *
 * @param {ReadonlyArray<{origin: string, paceMs: number, at: number}>} paces - `rememberedHostPaces`
 * @returns {Array<{host: string, apart_ms: number, kept: string|null}>}
 */
export function listRequestSpacing(paces) {
  return paces.map(pace => ({
    host: describeHostPace(pace.origin, pace.paceMs).host,
    apart_ms: pace.paceMs,
    kept: pace.at > 0 ? new Date(pace.at).toISOString() : null,
  }));
}

/**
 * The origins whose kept spacing `stored.remove` forgets for the hosts it
 * names (`request_spacing`): a host is named as its row says it, and a name
 * no row has is refused with the ones there are.
 *
 * @param {readonly string[]} hosts
 * @param {ReadonlyArray<{origin: string, paceMs: number, at: number}>} paces - `rememberedHostPaces`
 * @returns {string[]}
 */
export function spacedOriginsOf(hosts, paces) {
  const hostOf = pace => describeHostPace(pace.origin, pace.paceMs).host;
  const unknown = hosts.filter(host => !paces.some(pace => hostOf(pace) === host));
  if (unknown.length > 0) {
    throw new ActionRefused(
      `No request spacing is kept for ${listNames(unknown)}; ${paces.length === 0 ? 'none is kept' : `it is kept for ${listNames([...new Set(paces.map(hostOf))])}`} (stored_list).`,
      { code: 'stored-no-such-spacing', type: 'stored.remove' },
    );
  }
  return paces.filter(pace => hosts.includes(hostOf(pace))).map(pace => pace.origin);
}

/**
 * The dataset `stored.remove` names: by the name the dialog shows it under
 * or its file's name, and, where several are kept under that name, by the
 * host each is read from.
 *
 * @param {ReturnType<typeof groupKeptItems>} groups
 * @param {string} name
 * @param {string} [host]
 * @returns {ReturnType<typeof groupKeptItems>[number]}
 */
export function keptDatasetOf(groups, name, host) {
  const type = 'stored.remove';
  const named = groups.filter(group => group.title === name || group.name === name);
  const found = host === undefined ? named : named.filter(group => group.host === host);
  if (found.length === 1) return found[0];
  if (found.length > 1) {
    const hosts = [...new Set(found.map(group => group.host))];
    throw new ActionRefused(
      `${formatCountOf(found.length, 'dataset')} are kept as ${quoteName(name)}, ${hosts.length > 1 ? `read from ${listNames(hosts)}: name the host too` : `all read from ${quoteName(hosts[0])}: name their items by id`} (stored_list).`,
      { code: 'ambiguous-dataset', type },
    );
  }
  const kept = groups.length === 0 ? 'nothing is kept' : `kept are ${listNames([...new Set(groups.map(group => group.title ?? group.name))])}`;
  throw new ActionRefused(
    named.length > 0
      ? `What is kept as ${quoteName(name)} is read from ${listNames([...new Set(named.map(group => group.host))])}, not from ${quoteName(host)} (stored_list).`
      : `Nothing is kept of a dataset ${quoteName(name)}; ${kept} (stored_list).`,
    { code: 'stored-no-such-dataset', type },
  );
}

/**
 * What to ask before a removal that takes what nothing makes again: the
 * saved states (histories a person worked on) and the list of My datasets.
 * Null when it takes neither: a kept file, a computed result and a measured
 * speed come back by themselves. A save is a line of its own, first; several
 * autosaves of a dataset are one, by the last of them. It says what has no way
 * back: whatever no file holds, marked line by line where a file holds the rest.
 *
 * @param {{saved: Parameters<typeof describeSavedState>[0][], datasets?: number, everything?: boolean}} going - the saved
 *   states that would go, how many datasets My datasets would forget, and whether the rest goes too (Remove all)
 * @param {number} [now]
 * @returns {{title: string, message: string, details: string[], confirmText: string}|null}
 */
export function removalQuestion({ saved, datasets = 0, everything = false }, now = Date.now()) {
  if (saved.length === 0 && datasets === 0) return null;
  const states = formatCountOf(saved.length, 'saved state');
  const going = [saved.length > 0 ? states : '', datasets > 0 ? PLACES.myDatasets.name : ''].filter(Boolean).join(' and ');
  const said = saved.map(state => ({ state, ...describeSavedState(state, now) }));
  const lost = saved.filter(state => state.inFile !== true).length;
  const marked = lost < saved.length && lost + datasets > 0;
  /** How a line of the states `of` ends where only some have no way back. */
  const mark = of => {
    const here = of.filter(each => each.state.inFile !== true).length;
    return !marked || here === 0 ? '' : ` · ${here < of.length ? `${formatCount(here)} ` : ''}only in this browser`;
  };
  const autosaves = new Map();
  for (const each of said) if (each.state.kind !== 'named') autosaves.set(each.name, [...(autosaves.get(each.name) ?? []), each]);
  return {
    title: `Remove ${everything ? 'everything, with ' : ''}${going}?`,
    message: marked ? 'Once removed, there is no way back for what is only in this browser.'
      : lost + datasets > 0 ? 'Kept only in this browser: once removed, there is no way back.'
        : saved.length === 1 ? 'A file holds all of it.' : 'A file holds all of each.',
    details: [
      ...said.filter(each => each.state.kind === 'named').map(each => `${each.name}: ${each.meta}${mark([each])}`),
      ...[...autosaves].map(([name, of]) => {
        const last = of.reduce((latest, each) => (each.state.updatedAt > latest.state.updatedAt ? each : latest));
        return `${name}: ${of.length === 1 ? '' : `${formatCountOf(of.length, 'autosave')}, the last: `}${last.meta}${mark(of)}`;
      }),
      ...(datasets > 0 ? [`${PLACES.myDatasets.name}: the list of ${formatCountOf(datasets, 'dataset')} you opened, not the files${marked ? ' · only in this browser' : ''}`] : []),
    ],
    confirmText: 'Remove',
  };
}

/**
 * What a removal did, as the dialog's status line.
 *
 * @param {{removed: number, held: number, hosts?: number, paces?: number, decoders?: number, datasets?: number}} result -
 *   `removeKeptStores` (with the saved states removed counted as items), the hosts whose connection speed
 *   was forgotten, those whose request spacing was, the decoder choices forgotten, and the datasets My datasets forgot
 * @returns {string}
 */
export function describeRemoval({ removed, held, hosts = 0, paces = 0, decoders = 0, datasets = 0 }) {
  const parts = [];
  if (removed > 0) parts.push(`Removed ${formatCountOf(removed, 'item')}.`);
  if (datasets > 0) parts.push(`Forgot ${formatCountOf(datasets, 'dataset')} of ${PLACES.myDatasets.name}.`);
  if (hosts > 0) parts.push(`Forgot the connection speeds of ${formatCountOf(hosts, 'host')}.`);
  if (paces > 0) parts.push(`Forgot the request spacing of ${formatCountOf(paces, 'host')}.`);
  if (decoders > 0) parts.push('Forgot the decoder choices.');
  if (held > 0) parts.push(staysInUse(held, formatCountOf(held, 'item')));
  return parts.length === 0 ? 'Nothing was removed.' : parts.join(' ');
}

/**
 * A removal's question in the app's confirmation dialog, over this one.
 *
 * @param {NonNullable<ReturnType<typeof removalQuestion>>} question
 * @returns {Promise<boolean>}
 */
function askInDialog(question) {
  return new Promise(resolve => {
    showConfirmDialog({ ...question, onConfirm: () => resolve(true), onCancel: () => resolve(false) });
  });
}

/**
 * @param {{dialog: HTMLDialogElement, list: HTMLElement, empty: HTMLElement, status: HTMLElement,
 *   removeSelected: HTMLButtonElement, removeAll: HTMLButtonElement, where: HTMLDListElement, persist: HTMLButtonElement}} dom
 * @param {{list?: () => Promise<Array>, remove?: (ids: string[]|null) => Promise<{removed: number, held: number}>,
 *   changes?: (listener: () => void) => (() => void), now?: () => number,
 *   place?: () => Promise<Object>, persist?: () => Promise<boolean>,
 *   hosts?: () => Array<{origin: string, latencyMs: number, bytesPerMs: number}>, forgetHosts?: () => void,
 *   paces?: () => Array<{origin: string, paceMs: number, at: number}>, forgetPace?: (origin: string) => void,
 *   paceChanges?: (listener: () => void) => (() => void),
 *   savedStates?: () => Promise<Array>, removeSaved?: (ids: string[]|null) => Promise<{removed: number, held: number}>,
 *   savedChanges?: (listener: () => void) => (() => void),
 *   library?: () => Promise<Array>, forgetLibrary?: () => Promise<{datasets: number, handles: number}>,
 *   libraryChanges?: (listener: () => void) => (() => void),
 *   localFiles?: () => Promise<Array>, localChanges?: (listener: () => void) => (() => void),
 *   onShowLibrary?: ((opener: HTMLElement) => void)|null,
 *   decoders?: () => Promise<number>, forgetDecoders?: () => Promise<boolean>,
 *   results?: () => Promise<Array>, removeResults?: (ids: string[]) => Promise<{removed: number, held: number}>,
 *   ask?: (question: NonNullable<ReturnType<typeof removalQuestion>>) => Promise<boolean>,
 *   onRemoved?: () => void,
 *   actions?: {provide: (type: string, handler: Function) => () => void}|null}} [options] - `list`, `place`, `hosts`, `paces`,
 *   `savedStates`, `library`, `localFiles` and `decoders` answer the parts of the reading (`readStored`);
 *   `hosts`/`forgetHosts`: the connection speeds
 *   remembered per host; `paces`/`forgetPace`/`paceChanges`: the hosts whose requests a visit starts spaced apart, each
 *   forgotten on its own, and when a pace changed (the open dialog follows a visit relaxing one);
 *   `decoders`/`forgetDecoders`: the decoder choices kept;
 *   `savedStates`/`removeSaved`/`savedChanges`: the saved states of histories;
 *   `library`/`forgetLibrary`/`libraryChanges`: My datasets (forgotten whole, with the handles of its files);
 *   `localFiles`/`localChanges`: the files of this computer whose handle is kept (counted in its row);
 *   `onShowLibrary`: open My datasets' own dialog (its row's Show…);
 *   `results`/`removeResults`: the computed results kept, each a row of its dataset's table of results;
 *   `offline`: whether this browser opens Cellucid with no network, asked when the dialog opens, and
 *   `ownBytes`: what the app's own files take here;
 *   `check`: settle what the list may not show yet (`space.js` `checkKeptStores`), asked when the dialog opens;
 *   `ask`: put a removal's question (`removalQuestion`) to the person, whether they go on;
 *   `onRemoved`: after anything was removed (the Stored row follows);
 *   `actions`: the page's dispatcher, on which the dialog provides `stored.list` and `stored.remove`
 *   (what it lists, and its buttons' removal, for an agent, a notebook and a replay)
 * @returns {{open: (opener?: HTMLElement|null) => Promise<void>, refresh: () => Promise<void>, close: () => void,
 *   destroy: () => void}}
 */
export function initKeptStoresDialog(dom, {
  list, remove = removeKeptStores, changes = onKeptChange, check = checkKeptStores, now = Date.now,
  place, persist = keepKeptStoresWhenSpaceIsLow,
  hosts = rememberedHosts, forgetHosts = forgetHostLinks,
  paces = rememberedHostPaces, forgetPace = origin => forgetHostPace(origin), paceChanges = listener => realmHosts.watchPace(listener),
  savedStates = options => readSavedStates(undefined, { ...options, leaving: true }),
  removeSaved = ids => removeSavedStates(ids, undefined, { whenFree: true }), savedChanges = onSavedStatesChange,
  library, forgetLibrary = () => forgetMyDatasets(null), libraryChanges = onMyDatasetsChange,
  localFiles, localChanges = onLocalFilesChange, onShowLibrary = null,
  decoders = countDecoderDecisions, forgetDecoders = forgetDecoderDecisions,
  results = listComputedResults, removeResults = removeComputedResults,
  offline = keepForOffline, ownBytes = codeCacheBytes, ask = askInDialog, onRemoved = () => {}, actions = null,
} = {}) {
  for (const key of ['dialog', 'list', 'empty', 'status', 'removeSelected', 'removeAll', 'where', 'persist']) {
    if (!dom?.[key]) throw new TypeError(`The Stored dialog needs its ${key}.`);
  }
  const doc = dom.dialog.ownerDocument;
  const owner = wireAppDialog(dom.dialog);
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  /** The ids ticked, kept across refreshes while their items stay removable. */
  const chosen = new Set();
  let items = [];
  /** What the page says of an empty list. */
  const nothingStored = dom.empty.textContent;
  /** The hosts whose connection speed is remembered (`rememberedHosts`). */
  let remembered = [];
  /** The hosts whose requests a visit starts spaced apart (`rememberedHostPaces`). */
  let paceList = [];
  /** The saved states of histories (`readSavedStates`). */
  let savedList = [];
  /** The files of this computer kept to reopen (`listLocalFiles`). */
  let localList = [];
  /** The datasets of My datasets (`listMyDatasets`). */
  let libraryList = [];
  /** What opened the dialog: My datasets' dialog, opened from it, gives the focus back there. */
  let openedBy = null;
  /** The decoder choices kept (`countDecoderDecisions`). */
  let decoderCount = 0;
  /** The computed results kept (`listComputedResults`), and the kept items whose table of them is open. */
  let resultList = [];
  const openResults = new Set();
  let busy = false;
  let generation = 0;
  // Where it is kept, as last asked, and the browser's answer to keeping it when space is low.
  /** @type {import('./kept-stores-reading.js').StoredReading['place']|undefined} */
  let where;
  /** Whether the rows are of a read made since the dialog was opened: until then they are the last read's. */
  let readSinceOpened = false;
  let asked = null;
  /** Whether it opens Cellucid with no network and what the app's own files take, once answered. */
  let opensOffline = null;

  // One a tab uses can be removed as any other: it goes once that tab lets it go. One removed so already cannot again.
  const removableIds = within => within.filter(item => !item.leaving).map(item => item.id);
  const removableSaved = within => within.filter(saved => !saved.leaving);
  const savedIds = () => removableSaved(savedList).map(saved => SAVED_ID + saved.id);
  const removableResultIds = () => resultList.filter(result => !result.leaving).map(result => result.id);

  function syncButtons() {
    const off = busy || !readSinceOpened;
    dom.removeSelected.disabled = off || chosen.size === 0;
    // It asks about the saved states and My datasets it lists: with a part unread, what that holds would go unasked.
    const unread = where === null;
    dom.removeAll.title = unread ? UNTIL_IT_ANSWERS : '';
    dom.removeAll.disabled = off || unread || (removableIds(items).length === 0 && remembered.length === 0 && paceList.length === 0 && removableSaved(savedList).length === 0 && libraryList.length === 0 && localList.length === 0 && decoderCount === 0);
    for (const button of dom.list.querySelectorAll('[data-dataset-remove], [data-saved-remove]')) {
      button.disabled = off || button.dataset.removable !== 'true';
    }
    for (const button of dom.list.querySelectorAll('[data-hosts-remove], [data-pace-forget], [data-decoders-remove], [data-library-remove], [data-library-show]')) button.disabled = off;
  }

  /** A section's Remove: quiet, as every action in a row of the list (`createButton`). */
  function removeAction() {
    return createButton({ label: 'Remove', variant: 'quiet' });
  }

  /** Whether a section's Remove has anything to remove: of `rows` that can be, none left where each was removed while a tab uses it. */
  function removesRows(button, rows) {
    button.dataset.removable = String(rows > 0);
    if (rows === 0) button.title = upperFirst(LEAVING);
  }

  /** A dataset's or the hosts' head: its name, the facts under it, and Remove. */
  function sectionHead(titleId, nameText, factsText, removeButton) {
    const head = doc.createElement('div');
    head.className = 'kept-dataset-head';
    const text = doc.createElement('span');
    text.className = 'kept-dataset-text';
    const name = doc.createElement('span');
    name.className = 'kept-dataset-name';
    name.id = titleId;
    name.textContent = nameText;
    const facts = doc.createElement('span');
    facts.className = 'kept-dataset-facts';
    facts.textContent = factsText;
    text.append(name, facts);
    head.append(text, removeButton);
    return { head, facts };
  }

  /** One dataset: its name, host and size, Remove (every row of it), then a row per kind kept. */
  function datasetSection(group, index) {
    const section = doc.createElement('div');
    section.className = 'kept-dataset';
    section.setAttribute('role', 'group');
    const titleId = `kept-dataset-${index}`;
    section.setAttribute('aria-labelledby', titleId);
    const removeButton = removeAction();
    removeButton.dataset.datasetRemove = group.file;
    removesRows(removeButton, removableIds(group.items).length);
    // Named as it was opened or listed (a catalog's name), its file's name beside its host.
    const named = group.title ?? group.name;
    const file = group.title !== null && group.title !== group.name ? `${group.name} · ` : '';
    removeButton.setAttribute('aria-label', `Remove what is kept of ${named}`);
    section.appendChild(sectionHead(titleId, named, `${file}${group.host} · ${formatBytes(group.bytes)}`, removeButton).head);
    for (const item of group.items) {
      const words = describeKeptItem(item, now());
      const { root, checkbox } = createSelectItem({
        name: words.name,
        size: words.size,
        meta: words.meta,
        unavailable: words.removable ? null : LEAVING,
      });
      root.dataset.itemId = item.id;
      checkbox.checked = words.removable && chosen.has(item.id);
      checkbox.setAttribute('aria-label', `${words.name} of ${named}, ${words.size}, ${words.meta}`);
      if (words.removable && item.held !== 'none') root.title = REMOVED_ONCE_FREE;
      section.appendChild(root);
      const made = resultList.filter(result => result.item === item.id);
      if (made.length > 0) section.appendChild(resultsTable(item, made, named));
    }
    return section;
  }

  /** The results a dataset's computed data is made of: closed until asked for, a row each, ticked like the rows above. */
  function resultsTable(item, made, datasetName) {
    const { root, content } = createDisclosure({
      // How many is said by the row above.
      title: 'Results',
      expanded: openResults.has(item.id),
      onToggle: expanded => (expanded ? openResults.add(item.id) : openResults.delete(item.id)),
      className: 'kept-results',
    });
    for (const result of made) {
      const words = describeKeptResult(result, now());
      const row = createSelectItem({
        name: words.name,
        size: words.size,
        meta: words.meta,
        unavailable: words.removable ? null : LEAVING,
      });
      row.root.dataset.itemId = result.id;
      row.checkbox.checked = words.removable && chosen.has(result.id);
      row.checkbox.setAttribute('aria-label', `Computed result ${words.name} of ${datasetName}, ${words.size}, ${words.meta}`);
      if (words.removable && result.held) row.root.title = REMOVED_ONCE_FREE;
      content.appendChild(row.root);
    }
    return root;
  }

  /** The saved states of histories: a row per saved state, chosen like kept items, and Remove for all of them. */
  function savedSection() {
    const section = doc.createElement('div');
    section.className = 'kept-dataset kept-saved-states';
    section.setAttribute('role', 'group');
    section.setAttribute('aria-labelledby', 'kept-saved-title');
    const removeButton = removeAction();
    removeButton.dataset.savedRemove = 'true';
    const removable = removableSaved(savedList).length;
    removesRows(removeButton, removable);
    removeButton.setAttribute('aria-label', `Remove ${formatCountOf(removable === 0 ? savedList.length : removable, 'saved state')}`);
    const total = savedList.reduce((sum, saved) => sum + saved.bytes, 0);
    section.appendChild(sectionHead('kept-saved-title', 'Saved states', `histories of this browser · ${formatBytes(total)}`, removeButton).head);
    for (const saved of savedList) {
      const words = describeSavedState(saved, now());
      const id = SAVED_ID + saved.id;
      const { root, checkbox } = createSelectItem({
        name: words.name,
        size: words.size,
        meta: words.meta,
        unavailable: words.removable ? null : LEAVING,
      });
      root.dataset.itemId = id;
      checkbox.checked = words.removable && chosen.has(id);
      checkbox.setAttribute('aria-label', `Saved state of ${words.name}, ${words.size}, ${words.meta}`);
      if (words.removable && saved.held !== 'none') root.title = REMOVED_ONCE_FREE;
      section.appendChild(root);
    }
    return section;
  }

  /**
   * My datasets: one row, how many it lists (each is listed in its own
   * dialog, never here), Show… (that dialog) and Remove (the list, with the
   * handles of its files).
   */
  function librarySection(words) {
    const section = doc.createElement('div');
    section.className = 'kept-dataset kept-library';
    section.setAttribute('role', 'group');
    section.setAttribute('aria-labelledby', 'kept-library-title');
    const removeButton = removeAction();
    removeButton.dataset.libraryRemove = 'true';
    removeButton.setAttribute('aria-label', `Forget every dataset of ${words.name}`);
    const { head } = sectionHead('kept-library-title', words.name, words.facts, removeButton);
    if (onShowLibrary !== null) {
      const show = createButton({ label: 'Show…', variant: 'quiet', ariaLabel: `Show ${words.name}` });
      show.dataset.libraryShow = 'true';
      show.setAttribute('aria-haspopup', 'dialog');
      head.insertBefore(show, removeButton);
    }
    section.appendChild(head);
    return section;
  }

  /** The connection speeds remembered per host: one row, with Remove. */
  function hostsSection(words) {
    const section = doc.createElement('div');
    section.className = 'kept-dataset kept-hosts';
    section.setAttribute('role', 'group');
    section.setAttribute('aria-labelledby', 'kept-hosts-title');
    const removeButton = removeAction();
    removeButton.dataset.hostsRemove = 'true';
    removeButton.setAttribute('aria-label', `Forget the connection speeds of ${formatCountOf(remembered.length, 'host')}`);
    const { head, facts } = sectionHead('kept-hosts-title', words.name, words.facts, removeButton);
    facts.title = words.title;
    section.appendChild(head);
    return section;
  }

  /** One host whose requests a visit starts spaced apart: its row, with Forget. */
  function paceSection(pace, index) {
    const words = describeRememberedPace(pace, now());
    const section = doc.createElement('div');
    section.className = 'kept-dataset kept-pace';
    section.setAttribute('role', 'group');
    const titleId = `kept-pace-${index}`;
    section.setAttribute('aria-labelledby', titleId);
    const forgetButton = createButton({ label: 'Forget', variant: 'quiet' });
    forgetButton.dataset.paceForget = pace.origin;
    forgetButton.setAttribute('aria-label', `Forget the spacing of requests to ${words.host}`);
    const { head, facts } = sectionHead(titleId, words.name, words.facts, forgetButton);
    facts.title = words.title;
    section.appendChild(head);
    return section;
  }

  /** The decoder choices kept: one row, with Remove. */
  function decodersSection(words) {
    const section = doc.createElement('div');
    section.className = 'kept-dataset kept-decoders';
    section.setAttribute('role', 'group');
    section.setAttribute('aria-labelledby', 'kept-decoders-title');
    const removeButton = removeAction();
    removeButton.dataset.decodersRemove = 'true';
    removeButton.setAttribute('aria-label', 'Forget the decoder choices');
    const { head, facts } = sectionHead('kept-decoders-title', words.name, words.facts, removeButton);
    facts.title = words.title;
    section.appendChild(head);
    return section;
  }

  function render() {
    const sections = groupKeptItems(items).map(datasetSection);
    if (savedList.length > 0) sections.push(savedSection());
    const libraryWords = describeMyDatasets(libraryList.length, localList.length);
    if (libraryWords !== null) sections.push(librarySection(libraryWords));
    const hostWords = describeRememberedHosts(remembered);
    if (hostWords !== null) sections.push(hostsSection(hostWords));
    sections.push(...paceList.map(paceSection));
    const decoderWords = describeDecoderDecisions(decoderCount);
    if (decoderWords !== null) sections.push(decodersSection(decoderWords));
    dom.list.replaceChildren(...sections);
    fitNames(dom.list.querySelectorAll('.kept-dataset-name'));
    const anything = keepsAnything({
      kept: items, saved: savedList, local: localList, listed: libraryList, decoders: decoderCount, hosts: remembered, paces: paceList,
    });
    dom.list.hidden = !anything;
    dom.list.setAttribute('aria-busy', String(!readSinceOpened));
    dom.empty.hidden = anything && where !== null;
    dom.empty.textContent = anything ? NOT_ALL_YET : !readSinceOpened ? READING : where !== null ? nothingStored : NO_ANSWER_YET;
    syncButtons();
  }

  function renderWhere() {
    if (where === undefined) return;
    renderFactList(dom.where, whereFacts(where, { asked, handles: localHandlesAvailable(doc.defaultView), offline: opensOffline }));
    // Offered while the browser may clear it and can be asked; asked only on this click.
    dom.persist.hidden = !(where?.canPersist && where.persisted !== true && asked !== true);
  }

  /** Everything the dialog lists, read once. */
  async function readAll(late = null) {
    const whole = ({ reading, results }) => ({ ...reading, results });
    return whole(await readParts({
      reading: late => readStored({ list, place, savedStates, localFiles, library, decoders, hosts, paces, late }),
      results: late => askStorage(globalThis, results, [], late),
    }, late === null ? null : parts => late(whole(parts))));
  }

  async function refresh() {
    const mine = ++generation;
    await show(await readAll(late => { void show(late, mine); }), mine);
  }

  /** Draw what the refresh `mine` read. */
  async function show(read, mine) {
    // The rows are built again: never under a press in the dialog (`press-hold.js`).
    await pressEnded(dom.dialog);
    if (mine !== generation) return;
    items = read.kept;
    decoderCount = read.decoders;
    savedList = read.saved;
    localList = read.local;
    libraryList = read.listed;
    remembered = read.hosts;
    paceList = read.paces;
    resultList = read.results;
    where = read.place;
    readSinceOpened = true;
    renderWhere();
    const live = new Set([...removableIds(items), ...savedIds(), ...removableResultIds()]);
    for (const id of [...chosen]) if (!live.has(id)) chosen.delete(id);
    render();
  }

  /**
   * Remove the rows `ids` -- kept items, computed results and saved states
   * (null: every kept item, every saved state, and My datasets with the
   * handles of its files; one a tab uses goes once that tab lets it go) -- and, with `forgetSpeeds`, the connection speeds
   * remembered, with `forgetPaces` the request spacing of the hosts it names
   * (their origins; true: of every host), with `forgetDecoderChoices` the
   * decoder choices kept, with `forgetList` My datasets. Every button's
   * removal (`removeAsked`) and `stored.remove`'s, which is confirmed before
   * it runs: resolves to what went and the sentence the dialog says of it (undefined
   * while another removal runs).
   */
  async function removeChosen(ids, { forgetSpeeds = false, forgetPaces = false, forgetDecoderChoices = false, forgetList = false } = {}) {
    if (busy) return undefined;
    busy = true;
    syncButtons();
    try {
      const speeds = forgetSpeeds ? hosts().length : 0;
      if (forgetSpeeds) forgetHosts();
      const kept = paces().map(pace => pace.origin);
      const spaced = forgetPaces === true ? kept : forgetPaces === false ? [] : kept.filter(origin => forgetPaces.includes(origin));
      for (const origin of spaced) forgetPace(origin);
      const decoderTotal = forgetDecoderChoices ? await decoders() : 0;
      const decodersForgotten = decoderTotal > 0 && await forgetDecoders() ? decoderTotal : 0;
      const keptIds = ids === null ? null : ids.filter(id => !id.startsWith(SAVED_ID) && !id.startsWith(RESULT_ID));
      const savedKeys = ids === null ? null : ids.filter(id => id.startsWith(SAVED_ID)).map(id => id.slice(SAVED_ID.length));
      // A result ticked beside its dataset's whole computed data goes with that; any other is removed on its own.
      const resultIds = ids === null ? [] : ids.filter(id => id.startsWith(RESULT_ID) && !keptIds.includes(resultList.find(made => made.id === id)?.item));
      const stored = keptIds === null || keptIds.length > 0 ? await remove(keptIds) : { removed: 0, held: 0 };
      const made = resultIds.length > 0 ? await removeResults(resultIds) : { removed: 0, held: 0 };
      const states = savedKeys === null || savedKeys.length > 0 ? await removeSaved(savedKeys) : { removed: 0, held: 0 };
      // A saved state an open tab writes is counted with the kept items a tab uses.
      const result = { removed: stored.removed + made.removed, held: stored.held + made.held + states.held };
      // My datasets goes whole (its saved states are rows above): the list and the handles of its files.
      const listForgotten = ids === null || forgetList ? await forgetLibrary() : { datasets: 0, handles: 0 };
      const said = describeRemoval({
        ...result,
        removed: result.removed + states.removed,
        hosts: speeds,
        paces: spaced.length,
        decoders: decodersForgotten,
        datasets: listForgotten.datasets,
      });
      dom.status.textContent = said;
      dom.status.hidden = false;
      if (ids === null) chosen.clear();
      else for (const id of ids) chosen.delete(id);
      return {
        removed: result.removed, held: result.held, savedStates: states.removed, datasets: listForgotten.datasets,
        hosts: speeds, paces: spaced.length, decoders: decodersForgotten, said,
      };
    } finally {
      busy = false;
      await refresh();
      onRemoved();
      // The control pressed may have gone with what it removed: focus stays in the dialog.
      if (dom.dialog.open && !dom.dialog.contains(doc.activeElement)) {
        dom.dialog.querySelector('.app-dialog-body input:not(:disabled), .app-dialog-body button:not(:disabled), [data-dialog-close]')?.focus();
      }
    }
  }

  /** A button's removal: asked first when it takes what nothing makes again (`removalQuestion`); one that fails is said in the dialog. */
  async function removeAsked(ids, options = {}) {
    const question = removalQuestion({
      saved: removableSaved(savedList).filter(saved => ids === null || ids.includes(SAVED_ID + saved.id)),
      datasets: ids === null || options.forgetList === true ? libraryList.length : 0,
      everything: ids === null,
    }, now());
    if (question !== null && !await ask(question)) return;
    try {
      await removeChosen(ids, options);
    } catch (error) {
      dom.status.textContent = joinFailure('Not everything could be removed', sayFailure(error));
      dom.status.hidden = false;
    }
  }

  dom.list.addEventListener('change', event => {
    const row = event.target?.closest?.('[data-item-id]');
    if (!row || event.target.type !== 'checkbox') return;
    if (event.target.checked) chosen.add(row.dataset.itemId);
    else chosen.delete(row.dataset.itemId);
    syncButtons();
  }, { signal });
  dom.list.addEventListener('click', event => {
    if (event.target?.closest?.('[data-hosts-remove]')?.disabled === false) {
      void removeAsked([], { forgetSpeeds: true });
      return;
    }
    const forget = event.target?.closest?.('[data-pace-forget]');
    if (forget?.disabled === false) {
      void removeAsked([], { forgetPaces: [forget.dataset.paceForget] });
      return;
    }
    if (event.target?.closest?.('[data-decoders-remove]')?.disabled === false) {
      void removeAsked([], { forgetDecoderChoices: true });
      return;
    }
    if (event.target?.closest?.('[data-saved-remove]')?.disabled === false) {
      void removeAsked(savedIds());
      return;
    }
    if (event.target?.closest?.('[data-library-remove]')?.disabled === false) {
      void removeAsked([], { forgetList: true });
      return;
    }
    const show = event.target?.closest?.('[data-library-show]');
    if (show?.disabled === false && onShowLibrary !== null) {
      // Its own dialog, in place of this one; closing it gives the focus back to what opened this one.
      const opener = openedBy;
      owner.close();
      onShowLibrary(opener);
      return;
    }
    const button = event.target?.closest?.('[data-dataset-remove]');
    if (!button || button.disabled) return;
    const ids = removableIds(items.filter(item => item.file === button.dataset.datasetRemove));
    if (ids.length > 0) void removeAsked(ids);
  }, { signal });
  dom.removeSelected.addEventListener('click', () => { void removeAsked([...chosen]); }, { signal });
  dom.persist.addEventListener('click', () => {
    dom.persist.disabled = true;
    void persist().then(granted => {
      asked = granted;
      dom.persist.disabled = false;
      renderWhere();
      if (dom.persist.hidden) dom.where.closest?.('.kept-stores-where')?.querySelector?.('.section-title')?.focus?.();
    });
  }, { signal });
  dom.removeAll.addEventListener('click', () => { void removeAsked(null, { forgetSpeeds: true, forgetPaces: true, forgetDecoderChoices: true }); }, { signal });
  // ------------------------------------------------ as actions (`stored.list`, `stored.remove`)

  /** What is kept, for the action `type`: read whole, or refused while the storage gives no answer. */
  async function readFor(type) {
    try {
      return await readStored({ list, place, savedStates, localFiles, library, decoders, hosts, paces, pressed: true });
    } catch (error) {
      if (error?.code !== STORAGE_SILENT) throw error;
      throw new ActionRefused(joinFailure('What this browser keeps could not be read', sayFailure(error)), { code: 'stored-unread', type });
    }
  }

  /** `stored.list`: what the dialog lists, as data. */
  async function storedList() {
    const read = await readFor('stored.list');
    const savedBytes = read.saved.reduce((sum, saved) => sum + saved.bytes, 0);
    const keptBytes = read.kept.reduce((sum, item) => sum + item.bytes, 0);
    return {
      datasets: groupKeptItems(read.kept).map(group => ({
        name: group.name,
        title: group.title,
        host: group.host,
        bytes: group.bytes,
        items: group.items.map(item => ({
          id: item.id,
          kind: item.kind,
          what: describeKeptKind(item),
          bytes: item.bytes,
          last_used: item.used > 0 ? new Date(item.used).toISOString() : null,
          in_use: item.held,
          saves: Number.isSafeInteger(item.saves) ? item.saves : null,
          listed: item.listed === true,
        })),
      })),
      saved_states: { count: read.saved.length, bytes: savedBytes },
      my_datasets: { count: read.listed.length, files: read.local.length },
      connection_speeds: read.hosts.length,
      request_spacing: listRequestSpacing(read.paces),
      decoder_choices: read.decoders,
      bytes: keptBytes + savedBytes,
      room: {
        usage: read.place?.estimate?.usage ?? null,
        quota: read.place?.estimate?.quota ?? null,
        kept_when_space_is_low: read.place?.persisted ?? null,
      },
    };
  }

  /** `stored.remove`: the rows its parameters name, removed as the dialog's buttons remove them. */
  async function storedRemove(params) {
    const type = 'stored.remove';
    const { items: itemIds, dataset, host, everything, request_spacing: spacedHosts } = params;
    const flags = ['saved_states', 'my_datasets', 'connection_speeds', 'decoder_choices'].filter(key => params[key] === true);
    if (itemIds === undefined && dataset === undefined && spacedHosts === undefined && flags.length === 0 && everything !== true) {
      throw new ActionRefused('Name what to remove: items, a dataset, saved_states, my_datasets, connection_speeds, request_spacing, decoder_choices or everything (stored_list lists what there is).', { code: 'stored-remove-unnamed', type });
    }
    if (host !== undefined && dataset === undefined) {
      throw new ActionRefused('host tells datasets of one name apart: name the dataset too (stored_list).', { code: 'stored-remove-unnamed', type });
    }
    const spacedOrigins = spacedHosts === undefined ? [] : spacedOriginsOf(spacedHosts, paces());
    // What is remembered of the hosts is no part of the storage that may be silent.
    const hostsOnly = everything !== true && itemIds === undefined && dataset === undefined && flags.every(flag => flag === 'connection_speeds');
    const read = hostsOnly ? { kept: [], saved: [] } : await readFor(type);
    let ids = [];
    if (everything === true) {
      ids = null;
    } else {
      if (itemIds !== undefined) {
        const known = new Map(read.kept.map(item => [item.id, item]));
        const unknown = itemIds.filter(id => !known.has(id));
        if (unknown.length > 0) {
          throw new ActionRefused(`Nothing kept has the id ${listNames(unknown)}; ${read.kept.length === 0 ? 'nothing is kept' : `the ids are ${listNames(read.kept.map(item => item.id))}`} (stored_list).`, { code: 'stored-no-such-item', type });
        }
        ids.push(...itemIds);
      }
      if (dataset !== undefined) {
        ids.push(...keptDatasetOf(groupKeptItems(read.kept), dataset, host).items.map(item => item.id));
      }
      if (params.saved_states === true) ids.push(...read.saved.map(saved => SAVED_ID + saved.id));
      ids = [...new Set(ids)];
    }
    const done = await removeChosen(ids, {
      forgetSpeeds: everything === true || params.connection_speeds === true,
      forgetPaces: everything === true ? true : spacedOrigins,
      forgetDecoderChoices: everything === true || params.decoder_choices === true,
      forgetList: params.my_datasets === true,
    });
    if (done === undefined) {
      throw new ActionRefused('The Stored dialog is removing something now; try again once it has finished.', { code: 'stored-removing', type });
    }
    return {
      removed: done.removed, held: done.held, saved_states: done.savedStates, my_datasets: done.datasets,
      connection_speeds: done.hosts, request_spacing: done.paces, decoder_choices: done.decoders, said: done.said,
    };
  }

  const unprovide = actions === null ? [] : [
    actions.provide('stored.list', () => storedList()),
    actions.provide('stored.remove', params => storedRemove(params)),
  ];

  const whileOpen = () => {
    if (dom.dialog.open) void refresh();
  };
  const stopChanges = changes(whileOpen);
  const stopSavedChanges = savedChanges(whileOpen);
  const stopLocalChanges = localChanges(whileOpen);
  const stopLibraryChanges = libraryChanges(whileOpen);
  const stopPaceChanges = paceChanges(whileOpen);

  return {
    async open(opener = null) {
      dom.status.textContent = '';
      dom.status.hidden = true;
      chosen.clear();
      openedBy = opener ?? doc.activeElement;
      // Open before anything is read: a storage slow to answer holds up the list, never the dialog, which would come up
      // seconds after the press, over whatever the person went on to. Meanwhile the last read's rows stand, removing nothing.
      readSinceOpened = false;
      render();
      owner.open(opener);
      // Never waited for: keeping what is missing can take as long as the network does.
      offline().then(async opening => {
        opensOffline = opening === null ? null : { opening, bytes: await ownBytes() };
        if (!signal.aborted) renderWhere();
      }).catch(() => {});
      await refresh();
      // What closed tabs left, and anything in the storage the catalog does
      // not know, is settled now that a person looks: a change is heard
      // (`changes`) and listed.
      void check();
    },
    refresh,
    close: () => owner.close(),
    destroy() {
      for (const remove of unprovide) remove();
      stopChanges();
      stopSavedChanges();
      stopLocalChanges();
      stopLibraryChanges();
      stopPaceChanges();
      lifecycle.abort();
      owner.destroy();
    },
  };
}
