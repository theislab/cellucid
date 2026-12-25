/**
 * @fileoverview A `.cellucid-library` file: datasets of My datasets and the
 * saved states chosen, in one file, to take to Cellucid in another browser
 * (or keep as a backup). Importing it adds beside what that browser keeps:
 * nothing there is replaced.
 *
 * **Framing**: the session bundle's (`session/bundle/`: signature, u32
 * manifest length, JSON manifest, u32-framed chunks, with the reader's
 * bounds and refusals), under its own signature `CELLUCID_LIBRARY/2\n`
 * ({@link LIBRARY_SIGNATURE}). A session file given to the importer is
 * refused saying it is one, and a library file given to the session loader
 * too (`bundle/format.js`).
 *
 * **Manifest** (JSON, keys in this order):
 * - `createdAt`: canonical ISO time of the export;
 * - `app`: `{version}`, the Cellucid that wrote it;
 * - `datasets`: My datasets records, each as `readRecord` gives it
 *   (`my-datasets.js`, `LIBRARY_RECORD_VERSION`): how it opens again, never
 *   what a link carried to grant access;
 * - `histories`: `{chunk, name, kind, dataset: {id, name}, createdAt,
 *   updatedAt}` per saved state: the chunk holding it, its name (null for an
 *   autosave), `autosave` or `named`, the dataset it is kept under, and its
 *   times (ms);
 * - `chunks`: `{id, kind: 'session', codec: 'none', storedBytes}`, one per
 *   history, in the order of `histories`.
 *
 * **A chunk** is one complete `.cellucid-session` file (format 5,
 * `session/history-file.js`) of the saved state, read whole from this
 * browser (`openSavedState`): every history and branch, with every value,
 * analysis results, notes, conversations and Recently deleted, exact times,
 * where the dataset opens from and the person's own library
 * files its steps name (its scope is `saved-state-file.js` `SAVED_STATE_FILE_SCOPE`). It
 * is stored as it is (`codec: 'none'`): a session file's chunks are already
 * compressed. Changes made while recording was paused (a paused draft) are
 * not a step and no session file holds one (a page squashes it into a step
 * before it writes): they are left out, the history stays paused, and the
 * export says how many histories had one.
 *
 * **Untrusted input** (`importLibrary`): the manifest is checked exactly,
 * every dataset record with `readRecord`, and every history read whole and
 * checked (`readHistoryFile`) before anything is added. Then every dataset
 * the list does not hold is added (`library.add`, which never replaces one),
 * and every history is kept as a named saved state "<name> (imported)"
 * beside the others (`keepAsSavedStates`, in one transaction), so importing twice keeps two
 * copies.
 *
 * @module app/library/library-file
 */

import { readBundle } from '../session/bundle/reader.js';
import { writeBundle } from '../session/bundle/writer.js';
import { LIBRARY_SIGNATURE_PREFIX, SESSION_SIGNATURE } from '../session/bundle/format.js';
import { readHistoryFile, sessionHeaderOf } from '../session/history-file.js';
import { appStamp } from '../session/app-stamp.js';
import { keepCarriedLibrary } from '../session/own-files.js';
import { keepAsSavedStates, readSavedStates, removeSavedStates } from '../history/autosave.js';
import { defaultHistoryStore } from '../history/autosave-store.js';
import { getActionCatalog, getStateDomains } from '../actions/index.js';
import { PLACES, placePath } from '../../words/place-names.js';
import { pageVersion } from '../utils/page-version.js';
import { asDatasets, datasetOfState, myDatasets, readRecord } from './my-datasets.js';
import { savedStateAsSessionFile } from './saved-state-file.js';
import { isPlainRecord } from '../../utils/exact-record.js';
import { formatCountOf } from '../../utils/format-units.js';
import { throwIfAborted } from '../../utils/abort.js';
import { ContractError, joinFailure, markDamaged, sayFailure } from '../../utils/errors.js';
import { storageSilent } from '../../utils/indexed-db-open.js';
import { askOnPress } from '../../utils/storage-wait.js';

/** The file name's extension. */
export const LIBRARY_FILE_EXTENSION = '.cellucid-library';

/**
 * The library file format this release writes and reads. It moves with the
 * session format its chunks are of (`session/bundle/format.js`
 * `SESSION_FORMAT_VERSION` says when).
 */
const LIBRARY_FORMAT_VERSION = 2;

/** What an imported saved state's name ends with. */
export const IMPORTED_SUFFIX = ' (imported)';

/** Shown verbatim for a file that does not start with a library signature. */
export const NOT_A_LIBRARY_FILE_MESSAGE =
  `This file is not a Cellucid library file of format ${LIBRARY_FORMAT_VERSION} `
  + `(it does not start with ${LIBRARY_SIGNATURE_PREFIX}${LIBRARY_FORMAT_VERSION}).`;

/** Shown verbatim for a session file given to the library importer. */
export const SESSION_FILE_NOT_A_LIBRARY_MESSAGE =
  'This file is a Cellucid session file (the history of one dataset), not a library file. '
  + `Open it with ${placePath(PLACES.state, PLACES.sessionFile)} › Open… › Open a session file…`;

const SESSION_PREFIX = new TextDecoder('ascii').decode(SESSION_SIGNATURE.bytes).replace(/\d+\n$/, '');

/**
 * Why a file whose first bytes are `magic` is not read as a library file: a
 * session file, a library file of another format version, or neither.
 *
 * @param {Uint8Array} magic
 * @returns {string}
 */
function librarySignatureRefusal(magic) {
  const text = new TextDecoder('ascii').decode(magic);
  if (text.startsWith(SESSION_PREFIX)) return SESSION_FILE_NOT_A_LIBRARY_MESSAGE;
  const match = text.startsWith(LIBRARY_SIGNATURE_PREFIX)
    ? /^(\d+)(?:\n|$)/.exec(text.slice(LIBRARY_SIGNATURE_PREFIX.length))
    : null;
  const version = match === null ? null : Number(match[1]);
  if (version === null || version === 0 || version === LIBRARY_FORMAT_VERSION) return NOT_A_LIBRARY_FILE_MESSAGE;
  return `This library file was written by ${version > LIBRARY_FORMAT_VERSION ? 'a newer' : 'an earlier'} version of Cellucid `
    + `(library format ${version}), which this version cannot read. Import it in that version of Cellucid.`;
}

/** @type {import('../session/bundle/format.js').BundleSignature} */
export const LIBRARY_SIGNATURE = Object.freeze({
  bytes: new TextEncoder().encode(`${LIBRARY_SIGNATURE_PREFIX}${LIBRARY_FORMAT_VERSION}\n`),
  file: 'library file',
  label: 'Library',
  refusal: librarySignatureRefusal,
});

const MANIFEST_KEYS = Object.freeze(['createdAt', 'app', 'datasets', 'histories', 'chunks']);
const HISTORY_KEYS = Object.freeze(['chunk', 'name', 'kind', 'dataset', 'createdAt', 'updatedAt']);
const CHUNK_KEYS = Object.freeze(['id', 'kind', 'codec', 'storedBytes']);

/**
 * A file that breaks the format: its message says what (for Details); the
 * person reads that the file is damaged (`utils/errors.js` `sayFailure`), and
 * its code names the rule.
 */
function damaged(code, what, cause = undefined) {
  return markDamaged(new ContractError(code, `This library file is damaged: ${what}`, cause === undefined ? undefined : { cause }));
}

function isText(value) {
  return typeof value === 'string' && value.length > 0;
}

function textOrNull(value) {
  return value === null || isText(value);
}

/**
 * Write a `.cellucid-library` file of the datasets `datasets` (ids; null:
 * every one of My datasets) and the saved states `savedStates` (ids; left
 * out: the saved states of the datasets chosen this version can open).
 * Every saved state is read whole from this browser; one that cannot be
 * read fails the export, naming it.
 *
 * @param {{datasets?: Iterable<string>|null, savedStates?: Iterable<string>,
 *   library?: ReturnType<typeof myDatasets>,
 *   store?: ReturnType<typeof import('../history/autosave-store.js').createHistoryStore>|null,
 *   version?: string, catalog?: {has: Function, get: Function},
 *   domains?: ReturnType<typeof import('../actions/domains.js').createDomainRegistry>, now?: () => number,
 *   signal?: AbortSignal|null}} [options] -
 *   `version`: the Cellucid version that writes (the page's by default); `domains`: the state domains'
 *   owners, whose parts say which steps are stale (the page's by default); `signal`: ends the export, which
 *   then rejects with its reason and gives no file
 * @returns {Promise<{blob: Blob, datasets: number, histories: number, paused: number, whole: Array<{id: string, updatedAt: number}>}>}
 *   `paused`: how many histories had changes made while paused, which are left out; `whole`: the saved states the
 *   file holds all of (`autosave.js` `markInFile`, once it is downloaded)
 */
export async function exportLibrary({
  datasets = null, savedStates = undefined, library = myDatasets(), store = defaultHistoryStore(),
  version = undefined, catalog = getActionCatalog(), domains = getStateDomains(), now = Date.now, signal = null,
} = {}) {
  const listed = await askOnPress(() => library.list(), null);
  throwIfAborted(signal);
  if (listed === null) throw storageSilent(PLACES.myDatasets.name);
  const chosenIds = datasets === null ? null : new Set(datasets);
  const chosen = listed.filter(record => chosenIds === null || chosenIds.has(record.id));
  if (chosenIds !== null && chosen.length !== chosenIds.size) {
    throw Object.assign(new RangeError(`A dataset chosen for the library file is no longer in ${PLACES.myDatasets.name}.`), { code: 'library-dataset-gone' });
  }
  const states = await readSavedStates(store, { pressed: true });
  throwIfAborted(signal);
  let wanted;
  if (savedStates === undefined) {
    const entries = asDatasets(listed);
    wanted = states.filter(state => state.openable && datasetOfState(state, entries)?.ways.some(way => chosen.includes(way)));
  } else {
    const ids = new Set(savedStates);
    wanted = states.filter(state => ids.has(state.id));
    if (wanted.length !== ids.size) throw Object.assign(new RangeError('A saved state chosen for the library file is no longer kept in this browser.'), { code: 'library-saved-state-gone' });
  }
  const named = version ?? pageVersion();
  if (named === null) throw Object.assign(new Error('This page names no Cellucid version, so a library file cannot say what wrote it.'), { code: 'library-no-version' });
  const app = await appStamp({ catalog, version: named });

  const chunks = [];
  const metas = [];
  const histories = [];
  const whole = [];
  let paused = 0;
  for (const state of wanted) {
    let written;
    try {
      written = await savedStateAsSessionFile(state.id, { store, app, catalog, domains, signal });
    } catch (error) {
      // Ended, whatever its reads met by then: that is no failure of the saved state.
      throwIfAborted(signal);
      const name = state.name ?? `the autosave of ${state.dataset.name ?? 'a dataset'}`;
      throw Object.assign(new Error(`${joinFailure(`the saved state "${name}" could not be read`, sayFailure(error))}`, { cause: error }), { code: 'library-saved-state-unread' });
    }
    if (written.paused) paused++;
    else whole.push({ id: state.id, updatedAt: written.updatedAt });
    const bytes = new Uint8Array(await written.blob.arrayBuffer());
    const id = `history/${histories.length}`;
    chunks.push(bytes);
    metas.push({ id, kind: 'session', codec: 'none', storedBytes: bytes.byteLength });
    histories.push({
      chunk: id, name: state.name, kind: state.kind, dataset: { id: state.dataset.id, name: state.dataset.name },
      createdAt: state.createdAt, updatedAt: state.updatedAt,
    });
  }
  const manifest = {
    createdAt: new Date(now()).toISOString(),
    app: { version: app.version },
    datasets: chosen.map(record => structuredClone(record)),
    histories,
    chunks: metas,
  };
  // What is written is what the importer accepts.
  assertLibraryManifest(manifest);
  throwIfAborted(signal);
  return {
    blob: writeBundle({ manifest, chunks, signature: LIBRARY_SIGNATURE }),
    datasets: asDatasets(chosen).length,
    histories: histories.length,
    paused,
    whole,
  };
}

/**
 * Check a library file's manifest exactly: its keys, every dataset record
 * (`readRecord`), every history and chunk, each chunk named by one history.
 *
 * @param {unknown} manifest
 * @returns {{createdAt: string, app: {version: string}, datasets: Object[], histories: Object[], chunks: Object[]}}
 */
function assertLibraryManifest(manifest) {
  if (!isPlainRecord(manifest) || !sameKeys(manifest, MANIFEST_KEYS)) throw damaged('library-manifest-keys', `its manifest must be exactly {${MANIFEST_KEYS.join(', ')}}.`);
  if (typeof manifest.createdAt !== 'string' || Number.isNaN(Date.parse(manifest.createdAt))
    || new Date(manifest.createdAt).toISOString() !== manifest.createdAt) {
    throw damaged('library-created-at', 'its manifest createdAt must be a canonical ISO time.');
  }
  if (!isPlainRecord(manifest.app) || Object.keys(manifest.app).length !== 1 || !isText(manifest.app.version)) {
    throw damaged('library-app', 'its manifest app must be exactly {version}.');
  }
  for (const key of ['datasets', 'histories', 'chunks']) {
    if (!Array.isArray(manifest[key])) throw damaged('library-list', `its manifest ${key} must be a list.`);
  }
  const ids = new Set();
  manifest.datasets.forEach((record, index) => {
    if (readRecord(record?.id, record) === null) throw damaged('library-dataset-record', `dataset ${index + 1} is not a My datasets record this version reads.`);
    if (ids.has(record.id)) throw damaged('library-dataset-twice', `the dataset "${record.id}" is listed twice.`);
    ids.add(record.id);
  });
  const chunkIds = new Set();
  manifest.chunks.forEach((chunk, index) => {
    if (!isPlainRecord(chunk) || !sameKeys(chunk, CHUNK_KEYS) || !isText(chunk.id) || chunk.kind !== 'session' || chunk.codec !== 'none'
      || !Number.isSafeInteger(chunk.storedBytes) || chunk.storedBytes <= 0) {
      throw damaged('library-chunk', `chunk ${index + 1} must be exactly {id, kind: "session", codec: "none", storedBytes}.`);
    }
    if (chunkIds.has(chunk.id)) throw damaged('library-chunk-twice', `the chunk "${chunk.id}" is listed twice.`);
    chunkIds.add(chunk.id);
  });
  if (manifest.histories.length !== manifest.chunks.length) throw damaged('library-history-count', 'it must name one history per chunk.');
  manifest.histories.forEach((history, index) => {
    const label = `history ${index + 1}`;
    if (!isPlainRecord(history) || !sameKeys(history, HISTORY_KEYS)) throw damaged('library-history-keys', `${label} must be exactly {${HISTORY_KEYS.join(', ')}}.`);
    if (history.chunk !== manifest.chunks[index].id) throw damaged('library-history-chunk', `${label} must name its chunk, in order.`);
    if (!textOrNull(history.name)) throw damaged('library-history-name', `${label} name must be a text or null.`);
    if (history.kind !== 'autosave' && history.kind !== 'named') throw damaged('library-history-kind', `${label} kind must be autosave or named.`);
    if (!isPlainRecord(history.dataset) || !sameKeys(history.dataset, ['id', 'name'])
      || !textOrNull(history.dataset.id) || !textOrNull(history.dataset.name)) {
      throw damaged('library-history-dataset', `${label} dataset must be exactly {id, name}.`);
    }
    for (const key of ['createdAt', 'updatedAt']) {
      if (!Number.isFinite(history[key])) throw damaged('library-history-time', `${label} ${key} must be a time.`);
    }
  });
  return manifest;
}

function sameKeys(record, keys) {
  const own = Object.keys(record);
  return own.length === keys.length && keys.every(key => Object.hasOwn(record, key));
}

/** The name an imported saved state is kept under. */
function importedName(history) {
  return `${history.name ?? (history.dataset.name === null ? 'Autosave' : `Autosave of ${history.dataset.name}`)}${IMPORTED_SUFFIX}`;
}

/**
 * Read a library file whole and check it: its manifest, every dataset
 * record, every history (each a session file read whole and checked by
 * `readHistoryFile`). Nothing is kept.
 *
 * @param {Blob} blob
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<{manifest: Object, sessions: Blob[]}>} `sessions`: each history's session file, in order
 */
export async function readLibraryFile(blob, { signal = null } = {}) {
  if (!(blob instanceof Blob)) throw new ContractError('library-file-type', 'A library file is a Blob or a File.');
  const bundle = await readBundle(blob, { signal, onProgress: null, signature: LIBRARY_SIGNATURE });
  let manifest;
  try {
    manifest = assertLibraryManifest(bundle.manifest);
  } catch (error) {
    await bundle.cancel(error);
    throw error;
  }
  const sessions = [];
  for await (const { bytes } of bundle.chunkStream) sessions.push(new Blob([bytes]));
  for (let index = 0; index < sessions.length; index++) {
    try {
      await readHistoryFile(sessions[index], { signal });
    } catch (error) {
      throw damaged('library-history-unreadable', `its history "${importedName(manifest.histories[index]).slice(0, -IMPORTED_SUFFIX.length)}" is not a session file this version reads.`, error);
    }
  }
  return { manifest, sessions };
}

/**
 * Import a library file: check it whole (`readLibraryFile`), keep every
 * history as a named saved state "<name> (imported)" beside the others, all
 * in one transaction, and only then add every dataset My datasets does not
 * hold (one it holds is never replaced). Nothing is added on any failure:
 * the histories kept are removed again if the datasets cannot be added, and
 * the failure is thrown, saying why.
 *
 * @param {Blob} blob
 * @param {{library?: ReturnType<typeof myDatasets>,
 *   store?: ReturnType<typeof import('../history/autosave-store.js').createHistoryStore>|null,
 *   signal?: AbortSignal|null}} [options]
 * @returns {Promise<{datasets: {added: string[], present: string[]}, histories: {added: Array<{id: string, name: string}>}}>}
 *   dataset names
 */
export async function importLibrary(blob, { library = myDatasets(), store = defaultHistoryStore(), signal = null } = {}) {
  const { manifest, sessions } = await readLibraryFile(blob, { signal });
  if (sessions.length > 0 && store === null) throw Object.assign(new Error('This browser keeps no saved states (it gives this site no IndexedDB), so the histories of this file cannot be imported.'), { code: 'saved-states-not-kept' });
  const keeping = [];
  const ownFiles = [];
  for (let index = 0; index < sessions.length; index++) {
    const history = manifest.histories[index];
    const read = await readHistoryFile(sessions[index], { signal });
    ownFiles.push(...read.library);
    keeping.push({
      history: read.history, valueOf: hash => read.values.get(hash), content: read.manifest.scope.content,
      header: sessionHeaderOf(read.manifest), dataset: history.dataset, name: importedName(history),
      createdAt: history.createdAt, updatedAt: history.updatedAt,
      chrome: read.manifest.chrome, app: read.manifest.app, actions: read.manifest.actions,
      scopeCells: scope => read.scopes.get(scope) ?? null, inFile: true,
    });
  }
  await keepCarriedLibrary(ownFiles);
  const kept = keeping.length === 0 ? [] : await keepAsSavedStates(keeping, store);
  let datasets;
  try {
    datasets = await library.add(manifest.datasets);
    if (datasets.failed.length > 0) {
      await library.forget(datasets.added);
      throw Object.assign(new Error(`${formatCountOf(datasets.failed.length, 'dataset')} could not be added to ${PLACES.myDatasets.name}.`), { code: 'library-datasets-not-added' });
    }
  } catch (error) {
    if (kept.length > 0) await removeSavedStates(kept.map(({ id }) => id), store);
    throw error;
  }
  const entries = asDatasets(manifest.datasets);
  const isAdded = entry => entry.ways.some(way => datasets.added.includes(way.id));
  return {
    datasets: { added: entries.filter(isAdded).map(entry => entry.name), present: entries.filter(entry => !isAdded(entry)).map(entry => entry.name) },
    histories: { added: kept.map(({ id }, index) => ({ id, name: keeping[index].name })) },
  };
}
