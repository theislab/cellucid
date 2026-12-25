/**
 * @fileoverview My datasets: the datasets the person opened in this browser
 * (links, Cellucid servers, files and folders of this computer, samples),
 * most recently opened first, each with how it opens again and what it is.
 *
 * - **Kept**: in this browser's IndexedDB (database `cellucid-library`,
 *   object store `datasets`), one record per place a dataset opens from,
 *   keyed by the id it has when it is opened from there
 *   (`DataSourceManager.getCurrentIdentityId()`: an address, a file's name).
 *   Nothing leaves the browser; no server and no account are involved. In a
 *   full browser what Cellucid can work out again makes room (`writeMade`).
 * - **One dataset, several places** (`asDatasets`): records that hold the
 *   same (`holds`: the cells and genes their session header says and how the
 *   matrix is written, `session/same-cells.js` `holdingsOf`) are one dataset of the list, with
 *   every place it opens from (`ways`, the last opened first) and the saved
 *   states of all of them (`datasetOfState`).
 * - **What a record holds** (`LIBRARY_RECORD_VERSION`): the dataset's name;
 *   where it opens from (`session/dataset-source-record.js`: a link in its
 *   public form, a Cellucid server, a file or folder of this computer by
 *   name, a sample by its id); for a link, its provider and whether what it carried
 *   to grant access was left out (the access itself never is kept:
 *   `formats/io/link-credentials.js`); its format, layout, file name, host
 *   and size (`data/anndata-storage.js`); the cells and genes of the file;
 *   the cells it was last open with (`openCells`: how many, the subsample
 *   specification when one was chosen, whether the device fit chose them);
 *   what it holds, once a session header of it was taken (`recordDatasetHolds`);
 *   when it was first and last opened, and how many times.
 * - **Recorded** (`recordDatasetOpened`) by the page once a dataset is
 *   published, counted as an opening (`counted`), and again, uncounted,
 *   when the same dataset is read on other cells (Cells to open, a
 *   progressive opening's growth), which only updates a dataset already
 *   listed. A notebook's dataset (a
 *   viewer host) is not listed: it is served to that notebook's viewer only
 *   and cannot be opened again from here (`captureDatasetSourceRecord` names
 *   no source for it).
 * - **Opened again** (`reopenRequestOf`) with the cells it was last open
 *   with when they were chosen (a subsample of a method, size and seed),
 *   else as the tab opens datasets now (`data/cell-subset-policy.js`).
 * - **Forgotten** (`forgetMyDatasets`): the record, and for a file or folder
 *   the browser's handle of it (`local-file-handles.js`); its saved states
 *   (`app/history/autosave.js`) only when asked.
 * - A page whose browser gives it no IndexedDB (or one it cannot open)
 *   keeps the list for this page only (`lasting` false), and says so.
 *
 * @module app/library/my-datasets
 */

import { indexedDbKeyValueStore } from '../../utils/indexed-db-store.js';
import { storageSilent } from '../../utils/indexed-db-open.js';
import { askOnPress } from '../../utils/storage-wait.js';
import { assertDatasetSourceRecord, captureDatasetSourceRecord } from '../session/dataset-source-record.js';
import { requireSubsampleSpec } from '../../data/subsample.js';
import { writeMade } from '../../data/kept/room.js';
import { forgetLocalFiles, readLocalFiles } from './local-file-handles.js';
import { readSavedStates, removeSavedStates } from '../history/autosave.js';
import { createListenerSet } from '../../utils/listener-set.js';

const DB_NAME = 'cellucid-library';
const STORE_NAME = 'datasets';

/** The layout of a record; a record of another layout is not listed. */
export const LIBRARY_RECORD_VERSION = 1;

/** How many of the most recent datasets the menu offers; the rest are in All…. */
export const RECENT_DATASETS = 5;

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isText(value) {
  return typeof value === 'string' && value !== '';
}

function hostOf(url) {
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

/**
 * A subsample specification as a plain object (checked: exactly its
 * method's keys), or null when it is not one.
 */
function plainSpec(spec) {
  try {
    const checked = requireSubsampleSpec(spec);
    return checked.method === 'spatial' ? { ...checked, columns: [...checked.columns] } : { ...checked };
  } catch {
    return null;
  }
}

/**
 * The cells an opening holds, as a record keeps them: how many are open
 * (`cells`) of the file's (`of`), the subsample specification (`spec`;
 * null: every cell) and whether the device fit chose them (`fitted`). A
 * progressive opening is recorded as the cells it grows to
 * (`growth.final`), a step of a share grown from few chunks as its share.
 *
 * @param {Object|null} subset - `AnnDataFileSource.getCellSubset()`
 * @returns {{cells: number, of: number, spec: Object|null, fitted: boolean}|null}
 */
export function openCellsOf(subset) {
  if (subset === null || subset === undefined || !isCount(subset.nObs)) return null;
  const every = { cells: subset.nObs, of: subset.nObs, spec: null, fitted: false };
  const final = subset.growth?.final ?? null;
  if (final !== null) {
    const spec = final.mode === 'all' ? null : plainSpec(final.spec);
    return spec === null ? every : { cells: spec.k, of: subset.nObs, spec, fitted: final.autoFit != null };
  }
  if (subset.kept === null || subset.kept === undefined || subset.spec == null) return every;
  const spec = plainSpec(subset.chunks != null && isCount(subset.chunks.target) ? { ...subset.spec, k: subset.chunks.target } : subset.spec);
  return spec === null ? every : { cells: spec.k, of: subset.nObs, spec, fitted: subset.autoFit != null };
}

/**
 * The request a dataset of the list opens with again
 * (`setNextCellSubsetRequest`): the subsample it was last open with, when
 * one was chosen (its method, size, seed and settings); null when every
 * cell was open or the device fit chose them, so it opens as the tab opens
 * datasets now. Not strict: a dataset that lost the field or embedding its
 * subsample was of opens its file's default method, saying so.
 *
 * @param {{spec: Object|null, fitted: boolean}|null} openCells
 * @returns {Readonly<Object>|null}
 */
export function reopenRequestOf(openCells) {
  if (openCells === null || openCells === undefined || openCells.spec === null || openCells.fitted) return null;
  const spec = plainSpec(openCells.spec);
  if (spec === null) return null;
  const { nObs: _nObs, ...request } = spec;
  return Object.freeze({ mode: 'subsample', ...request, strict: false });
}

function storageFacts(storage) {
  if (storage === null || storage === undefined || !isText(storage.format)) return null;
  return {
    format: storage.format,
    zarrVersion: storage.zarrVersion === 2 || storage.zarrVersion === 3 ? storage.zarrVersion : null,
    layout: storage.layout === 'zip' || storage.layout === 'folder' ? storage.layout : 'file',
    remote: storage.remote === true,
    name: isText(storage.name) ? storage.name : null,
    host: storage.remote === true ? hostOf(storage.url) : null,
    bytes: isCount(storage.bytes) ? storage.bytes : null,
  };
}

/**
 * What the list keeps of the dataset shown, read from the data source
 * manager: its identity, name, where it opens from, its storage, cells and
 * genes and the cells open. Null when nothing names how to open it again (a
 * notebook's dataset, nothing shown). Never throws.
 *
 * @param {Object|null} dataSourceManager
 * @returns {Object|null}
 */
export function shownDatasetFacts(dataSourceManager) {
  try {
    if (dataSourceManager === null || dataSourceManager === undefined) return null;
    const id = dataSourceManager.getCurrentIdentityId?.() ?? null;
    const source = captureDatasetSourceRecord(dataSourceManager);
    if (!isText(id) || source === null) return null;
    const metadata = dataSourceManager.getCurrentMetadata?.() ?? null;
    const sourceType = dataSourceManager.getCurrentSourceType();
    const annData = dataSourceManager.getSource?.(sourceType)?.getAnnDataSource?.(dataSourceManager.getCurrentDatasetId()) ?? null;
    const subset = annData?.getCellSubset?.() ?? null;
    let link = null;
    if (source.kind === 'link') {
      const active = dataSourceManager.activeSource ?? null;
      const info = active?.getConnectionInfo?.() ?? null;
      const read = typeof active?.getAddressLocator === 'function' ? active.getAddressLocator() : null;
      link = {
        provider: isText(info?.provider) ? info.provider : null,
        // Only whether the link carried something that grants access, never what.
        accessLeftOut: isText(read) && read !== source.locator,
      };
    }
    const stats = metadata?.stats ?? null;
    return {
      id,
      name: isText(metadata?.name) ? metadata.name : source.dataset,
      source,
      link,
      storage: storageFacts(annData?.describeStorage?.() ?? null),
      cells: isCount(subset?.nObs) ? subset.nObs : isCount(stats?.n_cells) ? stats.n_cells : null,
      genes: isCount(stats?.n_genes) ? stats.n_genes : null,
      openCells: openCellsOf(subset),
    };
  } catch {
    return null;
  }
}

/**
 * The record of a dataset opened now (`counted`) or read again on other
 * cells (not counted: only a dataset already listed is updated; null when
 * it is not).
 *
 * @param {Object|null} previous - its record, or null
 * @param {Object} facts - `shownDatasetFacts`
 * @param {{at: number, counted: boolean, holds?: string|null}} options - `holds`: what the dataset holds, where that is known
 * @returns {Object|null}
 */
export function nextRecord(previous, facts, { at, counted, holds = null }) {
  if (previous === null && !counted) return null;
  return {
    version: LIBRARY_RECORD_VERSION,
    id: facts.id,
    name: facts.name,
    source: facts.source,
    link: facts.link,
    storage: facts.storage,
    cells: facts.cells,
    genes: facts.genes,
    // Read on other cells than recorded: those, whatever the recorded ones.
    openCells: facts.openCells ?? previous?.openCells ?? null,
    holds: holds ?? previous?.holds ?? null,
    firstOpenedAt: previous?.firstOpenedAt ?? at,
    lastOpenedAt: counted || previous === null ? at : previous.lastOpenedAt,
    openCount: (previous?.openCount ?? 0) + (counted ? 1 : 0),
  };
}

/**
 * A stored record as the list shows it, checked (they are read back from
 * storage another version may have written, or from a library file), or
 * null when it is not one.
 *
 * @param {string} key
 * @param {unknown} value
 * @returns {Object|null}
 */
export function readRecord(key, value) {
  if (value === null || typeof value !== 'object' || value.version !== LIBRARY_RECORD_VERSION) return null;
  if (!isText(key) || value.id !== key || !isText(value.name)) return null;
  try {
    assertDatasetSourceRecord(value.source, 'My datasets source');
  } catch {
    return null;
  }
  if (value.source === null) return null;
  const link = value.link ?? null;
  if (link !== null && (typeof link !== 'object' || typeof link.accessLeftOut !== 'boolean'
    || (link.provider !== null && !isText(link.provider)))) return null;
  const storage = value.storage ?? null;
  if (storage !== null && (typeof storage !== 'object' || !isText(storage.format))) return null;
  for (const count of ['cells', 'genes']) if (value[count] !== null && !isCount(value[count])) return null;
  const open = value.openCells ?? null;
  let openCells = null;
  if (open !== null) {
    if (typeof open !== 'object' || !isCount(open.cells) || !isCount(open.of) || typeof open.fitted !== 'boolean') return null;
    const spec = open.spec === null ? null : plainSpec(open.spec);
    if (open.spec !== null && spec === null) return null;
    openCells = { cells: open.cells, of: open.of, spec, fitted: open.fitted };
  }
  const holds = value.holds ?? null;
  if (holds !== null && !isText(holds)) return null;
  if (!Number.isFinite(value.firstOpenedAt) || !Number.isFinite(value.lastOpenedAt)
    || !Number.isSafeInteger(value.openCount) || value.openCount < 0) return null;
  return Object.freeze({
    version: LIBRARY_RECORD_VERSION,
    id: value.id,
    name: value.name,
    source: Object.freeze({ ...value.source }),
    link: link === null ? null : Object.freeze({ provider: link.provider, accessLeftOut: link.accessLeftOut }),
    storage: storage === null ? null : Object.freeze({ ...storage }),
    cells: value.cells,
    genes: value.genes,
    openCells: openCells === null ? null : Object.freeze(openCells),
    holds,
    firstOpenedAt: value.firstOpenedAt,
    lastOpenedAt: value.lastOpenedAt,
    openCount: value.openCount,
  });
}

/** Whether two records of one content may be two files after all: of one format and layout, a different size. */
function sizesDiffer(a, b) {
  const [one, other] = [a.storage, b.storage];
  return one !== null && other !== null && one.format === other.format && one.layout === other.layout
    && one.bytes !== null && other.bytes !== null && one.bytes !== other.bytes;
}

/**
 * Records of the list as its datasets: those that hold the same are one,
 * which is the record last opened with every place it opens from (`ways`,
 * itself first). One of another size in the same format is a dataset of its
 * own: two files may share their cells and genes and hold other values.
 *
 * @param {ReadonlyArray<Object>} records - The last opened first
 * @returns {Array<Object & {ways: ReadonlyArray<Object>}>}
 */
export function asDatasets(records) {
  const datasets = [];
  for (const record of records) {
    const same = record.holds === null ? undefined
      : datasets.find(ways => ways[0].holds === record.holds && !ways.some(way => sizesDiffer(way, record)));
    if (same === undefined) datasets.push([record]);
    else same.push(record);
  }
  return datasets.map(ways => Object.freeze({ ...ways[0], ways: Object.freeze(ways) }));
}

/** Whether a dataset of the list is the one of the id `id`, from whichever place it was opened. */
export const opensAs = (entry, id) => entry.ways.some(way => way.id === id);

/**
 * The dataset of the list a saved state is of: the one it was kept on, by
 * the id it had; else one that holds the same (`dataset.ids`, as
 * `history/autosave.js` lists them), where the place it was kept on is no
 * longer listed. Null for none.
 *
 * @template {{ways: ReadonlyArray<Object>}} T
 * @param {{dataset: {id: string|null, ids: string[]}}} state
 * @param {ReadonlyArray<T>} entries - `asDatasets`
 * @returns {T|null}
 */
export function datasetOfState(state, entries) {
  const { id, ids } = state.dataset;
  return entries.find(entry => opensAs(entry, id)) ?? entries.find(entry => ids.some(each => opensAs(entry, each))) ?? null;
}

function memoryStore() {
  const map = new Map();
  return {
    get: async key => map.get(key),
    put: async (key, value) => { map.set(key, structuredClone(value)); },
    delete: async key => { map.delete(key); },
    entries: async () => [...map].map(([key, value]) => ({ key, value })),
  };
}

/**
 * My datasets over one key-value store (`indexedDbKeyValueStore`, or a
 * stand-in with its interface in tests). A store that cannot be opened (no
 * IndexedDB, or one the browser refuses this page) leaves the list in this
 * page's memory: `lasting` is false from then on. One that gives no answer
 * is waited for, so whoever shows the list bounds that wait
 * (`utils/storage-wait.js`). Writes run one at a time in a page, and a list
 * holds every write asked for before it; nothing throws.
 *
 * @param {{store?: import('../../utils/indexed-db-store.js').KeyValueStore|null, now?: () => number}} [options]
 */
export function createLibrary({ store = null, now = Date.now } = {}) {
  const memory = memoryStore();
  let kept = store;
  /** Whether the browser's store is known to hold the list: a later failure is that write's, not the store's. */
  let reached = false;
  const listeners = createListenerSet('My datasets');
  let queue = Promise.resolve();
  /** What each dataset opened in this page holds, by its id: said before or after its opening is recorded. */
  const held = new Map();

  function announce() {
    listeners.notify();
  }

  /**
   * Run `work` on the store in use; a browser store that was never reached gives way to memory. `reaches`: whether what
   * `work` answered shows that the store holds the list: an empty one is read of a browser that will keep none, too.
   */
  async function onStore(work, reaches = _result => true) {
    if (kept !== null) {
      try {
        const browserStore = kept;
        const result = await writeMade(() => work(browserStore));
        reached ||= reaches(result);
        return result;
      } catch (error) {
        if (reached) throw error;
        console.warn('[My datasets] This browser keeps no list of datasets for this site; it is kept for this page only:', error);
        kept = null;
      }
    }
    return work(memory);
  }

  function serial(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  async function list() {
    // The writes already asked for are listed: the page records an opening without waiting for it (`reload.js`), and
    // a list read at once still holds that dataset. A write asked for later is not waited for.
    await queue;
    let entries;
    try {
      entries = await onStore(target => target.entries(), found => found.length > 0);
    } catch {
      return [];
    }
    return entries
      .map(({ key, value }) => readRecord(key, value))
      .filter(record => record !== null)
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  return Object.freeze({
    /** Whether the list outlives this page (false: kept in its memory only). */
    get lasting() {
      return kept !== null;
    },
    list,
    /**
     * Record the dataset `facts` describes: opened now (`counted`), or read
     * again on other cells. Resolves to its record (null when nothing was
     * recorded); never throws.
     *
     * @param {Object} facts - `shownDatasetFacts`
     * @param {{counted: boolean}} options
     */
    record(facts, { counted }) {
      return serial(async () => {
        try {
          const record = await onStore(async target => {
            const previous = readRecord(facts.id, await target.get(facts.id) ?? null);
            const next = nextRecord(previous, facts, { at: now(), counted, holds: held.get(facts.id) ?? null });
            if (next !== null) await target.put(facts.id, next);
            return next;
          });
          if (record !== null) announce();
          return record === null ? null : readRecord(record.id, record);
        } catch (error) {
          console.warn('[My datasets] The dataset could not be kept in the list:', error);
          return null;
        }
      });
    },
    /**
     * Note what the dataset opened as `id` holds (`holdingsOf`), which one
     * dataset opened from two places is known by. Never throws.
     *
     * @param {string} id
     * @param {string} holds
     */
    holds(id, holds) {
      held.set(id, holds);
      return serial(async () => {
        try {
          const changed = await onStore(async target => {
            const record = readRecord(id, await target.get(id) ?? null);
            if (record === null || record.holds === holds) return false;
            await target.put(id, { ...record, holds });
            return true;
          });
          if (changed) announce();
        } catch (error) {
          console.warn('[My datasets] What the dataset holds could not be kept in the list:', error);
        }
      });
    },
    /**
     * Add the datasets `records` (each as `readRecord` gives it, checked
     * again here) that the list does not hold: a dataset it holds is never
     * replaced, whatever its record says. What a library file's import adds
     * (`library-file.js`). Resolves to the ids added, those already listed
     * (`present`) and those that could not be kept (`failed`: not a record,
     * or a write the browser refused); never throws.
     *
     * @param {Iterable<Object>} records
     * @returns {Promise<{added: string[], present: string[], failed: string[]}>}
     */
    add(records) {
      const wanted = [...records];
      return serial(async () => {
        const added = [];
        const present = [];
        const failed = [];
        for (const candidate of wanted) {
          const record = readRecord(candidate?.id, candidate);
          if (record === null) {
            failed.push(String(candidate?.id ?? ''));
            continue;
          }
          try {
            const kept = await onStore(async target => {
              if (await target.get(record.id) !== undefined) return false;
              await target.put(record.id, record);
              return true;
            });
            (kept ? added : present).push(record.id);
          } catch (error) {
            console.warn('[My datasets] A dataset could not be added to the list:', error);
            failed.push(record.id);
          }
        }
        if (added.length > 0) announce();
        return { added, present, failed };
      });
    },
    /**
     * Forget the datasets `ids` (null: every one). Resolves to how many were
     * forgotten; never throws.
     *
     * @param {Iterable<string>|null} ids
     * @returns {Promise<number>}
     */
    forget(ids) {
      return serial(async () => {
        let forgotten = 0;
        try {
          await onStore(async target => {
            const wanted = ids === null ? (await target.entries()).map(entry => entry.key) : [...ids];
            for (const id of wanted) {
              if (await target.get(id) === undefined) continue;
              await target.delete(id);
              forgotten++;
            }
          }, () => forgotten > 0);
        } catch (error) {
          console.warn('[My datasets] A dataset could not be forgotten:', error);
        }
        if (forgotten > 0) announce();
        return forgotten;
      });
    },
    /**
     * Hear whenever a dataset is recorded or forgotten in this page.
     *
     * @param {() => void} listener
     * @returns {() => void}
     */
    onChange(listener) {
      return listeners.add(listener);
    },
  });
}

/** The page's list, opened once. */
let pageLibrary;

/** @returns {ReturnType<typeof createLibrary>} */
export function myDatasets() {
  pageLibrary ??= createLibrary({ store: indexedDbKeyValueStore(DB_NAME, STORE_NAME) });
  return pageLibrary;
}

/**
 * Record the dataset shown (`shownDatasetFacts`): opened now (`counted`),
 * or read again on other cells (only a dataset listed is updated). Never
 * throws.
 *
 * @param {Object|null} dataSourceManager
 * @param {{counted: boolean, library?: ReturnType<typeof createLibrary>}} options
 * @returns {Promise<Object|null>}
 */
export async function recordDatasetOpened(dataSourceManager, { counted, library = myDatasets() }) {
  const facts = shownDatasetFacts(dataSourceManager);
  return facts === null ? null : library.record(facts, { counted });
}

/**
 * Note what the dataset opened as `id` holds (`session/same-cells.js` `holdingsOf`), where the list has it or will.
 *
 * @param {string|null} id
 * @param {string} holds
 * @param {ReturnType<typeof createLibrary>} [library]
 */
export async function recordDatasetHolds(id, holds, library = myDatasets()) {
  if (isText(id)) await library.holds(id, holds);
}

/**
 * Every dataset of the list, most recently opened first, one entry a dataset
 * however many places it opens from (`asDatasets`); never throws.
 *
 * @param {ReturnType<typeof createLibrary>} [library]
 */
export async function listMyDatasets(library = myDatasets()) {
  return asDatasets(await library.list());
}

/**
 * `listMyDatasets` for whoever answers a question by it (a dataset named, an
 * agent's list), who fails without it, so it is waited for by itself
 * (`askOnPress`): rejects where the browser's storage gives no answer
 * (`storageSilent`), so that nobody is told there are none.
 *
 * @param {ReturnType<typeof createLibrary>} [library]
 */
export async function readMyDatasets(library = myDatasets()) {
  const listed = await askOnPress(() => listMyDatasets(library), null);
  if (listed === null) throw storageSilent(DB_NAME);
  return listed;
}

/**
 * Hear when a dataset is recorded or forgotten in this page.
 *
 * @param {() => void} listener
 * @param {ReturnType<typeof createLibrary>} [library]
 * @returns {() => void}
 */
export function onMyDatasetsChange(listener, library = myDatasets()) {
  return library.onChange(listener);
}

/**
 * Forget the records `ids` (null: every one; a dataset that opens from
 * several places has one for each, `ways`) and, for a file or folder,
 * the browser's handle of it; the saved states of a dataset with no place
 * left too, only with `savedStates`; one a tab writes goes once that tab lets
 * it go (`savedStatesHeld`: how many). All it takes from is read first, each
 * waited for as a press waits (`askOnPress`): where one cannot be read it
 * rejects with why and forgets nothing, for what is in it would stay with
 * nothing said of it. Resolves to what was forgotten and removed
 * (`datasets`: those with no place left).
 *
 * @param {Iterable<string>|null} ids
 * @param {{savedStates?: boolean, library?: ReturnType<typeof createLibrary>,
 *   readHandles?: () => Promise<unknown>, forgetHandles?: (keys: string[]|null) => Promise<number>,
 *   listSaved?: () => Promise<Array<{id: string, dataset: {id: string|null, ids: string[]}}>>,
 *   removeSaved?: (ids: string[]) => Promise<{removed: number, held: number}>}} [options]
 * @returns {Promise<{datasets: number, handles: number, savedStates: number, savedStatesHeld: number}>}
 */
export async function forgetMyDatasets(ids, {
  savedStates = false, library = myDatasets(), readHandles = readLocalFiles, forgetHandles = forgetLocalFiles,
  listSaved = () => readSavedStates(undefined, { pressed: true }), removeSaved = ids => removeSavedStates(ids, undefined, { whenFree: true }),
} = {}) {
  const saved = savedStates ? await listSaved() : [];
  const wanted = ids === null ? null : new Set(ids);
  const entries = await readMyDatasets(library);
  const isChosen = record => wanted === null || wanted.has(record.id);
  const chosen = entries.flatMap(entry => entry.ways).filter(isChosen);
  const gone = entries.filter(entry => entry.ways.every(isChosen));
  // Every handle with the whole list; else those of the files forgotten.
  const handleKeys = wanted === null ? null : chosen.filter(record => record.source.kind === 'file').map(record => record.source.dataset);
  const ofHandles = handleKeys === null || handleKeys.length > 0;
  if (ofHandles) await readHandles();
  const datasets = await library.forget(chosen.map(record => record.id)) === 0 ? 0 : gone.length;
  const handles = ofHandles ? await forgetHandles(handleKeys) : 0;
  const states = saved.filter(state => gone.includes(datasetOfState(state, entries)));
  const { removed, held } = states.length > 0 ? await removeSaved(states.map(state => state.id)) : { removed: 0, held: 0 };
  return { datasets, handles, savedStates: removed, savedStatesHeld: held };
}
