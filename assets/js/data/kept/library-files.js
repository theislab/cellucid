/**
 * The library files kept in this browser (`data/library/`): gene sets,
 * networks and tables of genes, each once by the SHA-256 of its content, and
 * the last copy read of the library's list.
 *
 * A file's bytes are the `entries` of its record, written in the one
 * transaction that writes the record: a file is kept whole or not at all,
 * whenever a page goes. One the library serves can be downloaded again, so it
 * is among the first to go when room is short; a person's own file cannot, so
 * it stays while a history names it (`referToLibraryFiles`), and until a
 * person removes it or room is needed when none does. The Stored dialog lists
 * each and removes it, as every kept thing.
 *
 * One this browser does not keep (its storage refuses, or gives no answer
 * yet) is held by the page: it is downloaded, or opened, once a visit.
 */

import { keptCatalog, keptKey, onKeptChange } from './catalog.js';
import { makeRoom, registerKeptPlace, writeMade } from './room.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { askDatabase, askOnPress } from '../../utils/storage-wait.js';

const DIRECTORY = 'cellucid-library';
const KIND = 'library';
/** What every library file is filed under: they are of no dataset. */
const FILE_KEY = DIRECTORY;
/** The list's own name among them: no file's, for theirs are digests. */
const LIST = 'library.json';
/** What the Stored dialog heads them with. */
const LIBRARY_FILES_NAME = 'Library files';

/**
 * @typedef {Object} KeptLibraryFile
 * @property {string} sha256
 * @property {string} kind - Its kind (`data/library/kinds.js`)
 * @property {Uint8Array} bytes - As downloaded, or a person's file in the library's own form
 * @property {boolean} gzip - Whether the bytes are compressed
 * @property {string|null} own - The name of a person's own file; null for one downloaded
 * @property {Object<string, number>|null} counts - How much a person's own file holds; null for one downloaded, whose entry says it
 * @property {Object|null} entry - What the library says of it (`data/library/store.js` `LibraryFacts`), or null
 */

/** @typedef {KeptLibraryFile & {stored: boolean}} LibraryFileHere - `stored`: false while only this page holds it */

const pathOf = id => `${DIRECTORY}/${id}`;
const keyOf = id => keptKey({ fileKey: FILE_KEY, kind: KIND, id });

registerKeptPlace(DIRECTORY, {
  // Their bytes are in the catalog itself: what is there is what its records say.
  paths: async environment => (await keptCatalog(environment).list()).filter(record => record.kind === KIND).map(record => record.path),
  // A file is what its digest says, whatever code wrote it.
  stale: () => false,
  adopt: null,
});

/** The catalog's record of the thing `id`, `what` a person calls it. */
function recordOf(id, { what, host, bytes, rank, costMs, about }) {
  const now = Date.now();
  return {
    kind: KIND,
    id,
    path: pathOf(id),
    key: id,
    fileKey: FILE_KEY,
    address: null,
    persist: true,
    codeFingerprint: KIND,
    bytes,
    saves: null,
    used: now,
    createdAt: now,
    cost: { ms: costMs },
    rank,
    item: `${KIND}:${id}`,
    file: FILE_KEY,
    about: { name: LIBRARY_FILES_NAME, host, what, ...about },
  };
}

/**
 * Write a record with its bytes; false when the browser keeps no more. A
 * person's own file (`unlessReferred`) is written as what they made
 * (`writeMade`); for one downloaded, room is made once from its like.
 */
async function write(environment, record, entries) {
  const catalog = keptCatalog(environment);
  if (record.unlessReferred === true) {
    return writeMade(() => catalog.complete(record, { entries }), environment).then(() => true, () => false);
  }
  try {
    await catalog.complete(record, { entries });
    return true;
  } catch {
    // The browser refuses for room, or the database is gone: one more try once room was made.
  }
  if (!(await makeRoom(environment, record.bytes, { upTo: record.rank }) > 0)) return false;
  return catalog.complete(record, { entries }).then(() => true, () => false);
}

/**
 * The files the browser has not kept (refused, or gave no answer yet), for
 * as long as the page lives: nothing else brings back a person's own, and
 * one downloaded would be downloaded again at each use, its size said again
 * as if it were not here.
 * @type {Map<string, KeptLibraryFile>}
 */
const heldHere = new Map();
const heldChanged = createListenerSet('the library files this page holds');

/**
 * The files a silent storage gave after it was waited for no more: whoever
 * went on without one hears of it (`onLibraryFilesChange`) and is given this,
 * for a storage just silent is not waited for again at once. Until what is
 * kept changes, which it may no longer be then.
 * @type {Map<string, KeptLibraryFile>}
 */
const cameLate = new Map();

/** `file` is here after all, as the storage of `environment` says late. */
function holdLate(file, environment) {
  // Looked for more than once meanwhile, it is told of once.
  if (cameLate.has(file.sha256)) return;
  if (cameLate.size === 0) {
    const stop = onKeptChange(() => { stop(); cameLate.clear(); }, environment);
  }
  cameLate.set(file.sha256, file);
  heldChanged.notify();
}

/** Hold `file`, or let go of `sha256` (null), and say so. */
function hold(sha256, file) {
  if (file !== null) heldHere.set(sha256, file);
  else if (!heldHere.delete(sha256)) return;
  heldChanged.notify();
}

/**
 * Hear when a library file came, went, was kept by this browser, or is said
 * to be here by a storage that was silent when it was looked for
 * (`keptLibraryFile`): a file only this page holds is no change of what is
 * kept (`onKeptChange`), and it is let go of a moment after that one is told.
 * Returns what stops it.
 *
 * @param {() => void} listener
 * @param {Object} [environment]
 * @returns {() => void}
 */
export function onLibraryFilesChange(listener, environment = globalThis) {
  const stops = [onKeptChange(listener, environment), heldChanged.add(listener)];
  return () => { for (const stop of stops) stop(); };
}

/** A file with what is known of it `before`: the same content opened as a person's own and downloaded is one file. @returns {KeptLibraryFile} */
function joined({ sha256, kind, bytes, gzip, own, counts, entry }, before) {
  return { sha256, kind, bytes, gzip, own: own ?? before?.own ?? null, counts: counts ?? before?.counts ?? null, entry: entry ?? before?.entry ?? null };
}

/**
 * Keep a library file, which is here from now on whether the browser keeps
 * it or not. A file kept already keeps what is known of it (`joined`).
 *
 * @param {KeptLibraryFile} file
 * @param {{what: string, host?: string|null, costMs?: number|null, environment?: Object, pressed?: boolean}} about - `what`: its
 *   name for a person; `host`: where it was read from (null: this computer); `costMs`: what the download took; `pressed`: a
 *   person or an agent opened it and is told whether it lasts (`askOnPress`)
 * @returns {Promise<boolean>} Whether it is there on a later visit too, as far as the storage has said in time
 */
export function keepLibraryFile(file, about) {
  const held = joined(file, heldHere.get(file.sha256));
  hold(file.sha256, held);
  const keep = () => keepFile(held, about);
  return about.pressed === true ? askOnPress(keep, false) : askDatabase(about.environment ?? globalThis, keep, false);
}

async function keepFile(held, { what, host = null, costMs = null, environment = globalThis }) {
  // Nobody waits for this past the budget it is asked by: a storage that answers later keeps the file then.
  if (!await keptCatalog(environment).lasts()) return false;
  const file = joined(held, await readLibraryFile(held.sha256, environment));
  const { sha256, kind, bytes, gzip, own, counts, entry } = file;
  const record = {
    ...recordOf(sha256, {
      what: own === null ? what : `${own} (your file)`, host, bytes: bytes.byteLength, rank: own === null ? 0 : 1, costMs: own === null ? costMs : null,
      about: { library: kind, own, counts, entry },
    }),
    ...(own === null ? {} : { unlessReferred: true }),
  };
  const kept = await write(environment, record, { bytes, gzip });
  // Held under another copy's words meanwhile, it is that copy's to let go.
  if (kept && heldHere.get(sha256) === held) hold(sha256, null);
  return kept;
}

/**
 * The library file whose content has the digest `sha256`, at once where the
 * page holds it; null when it is not in this browser, undefined where its
 * storage gives no answer: where it says later that the file is here, whoever
 * shows it hears so (`onLibraryFilesChange`) and has it at once. `pressed`:
 * what a person pressed or an agent called fails without it (`askOnPress`).
 *
 * @param {string} sha256
 * @param {Object} [environment]
 * @param {{pressed?: boolean}} [options]
 * @returns {Promise<LibraryFileHere|null|undefined>}
 */
export async function keptLibraryFile(sha256, environment = globalThis, { pressed = false } = {}) {
  const held = heldHere.get(sha256);
  if (held !== undefined) return { ...held, stored: false };
  const late = cameLate.get(sha256);
  if (late !== undefined) return { ...late, stored: true };
  const read = () => readLibraryFile(sha256, environment);
  const cameIn = file => { if (file !== null) holdLate(file, environment); };
  const kept = await (pressed ? askOnPress(read, undefined, cameIn) : askDatabase(environment, read, undefined, cameIn));
  return kept == null ? kept : { ...kept, stored: true };
}

/** The file as the catalog keeps it, or null. @returns {Promise<KeptLibraryFile|null>} */
async function readLibraryFile(sha256, environment) {
  const catalog = keptCatalog(environment);
  // Asked of what lasts: the open of a silent database fails after its time, which would read as a file that is not here.
  if (!await catalog.lasts()) return null;
  try {
    const [record, stored] = await Promise.all([catalog.byKey(keyOf(sha256)), catalog.entries(FILE_KEY, sha256)]);
    const about = /** @type {any} */ (record?.about);
    if (record !== null && stored !== null) return { sha256, kind: about.library, bytes: stored.bytes, gzip: stored.gzip, own: about.own, counts: about.counts, entry: about.entry };
  } catch {
    // A catalog that cannot be read keeps nothing.
  }
  return null;
}

/** Note that a kept library file was used now: what is used least recently makes room first. Never throws. */
export async function usedLibraryFile(sha256, environment = globalThis) {
  await keptCatalog(environment).touch([pathOf(sha256)]).catch(() => {});
}

/** Forget a kept library file whose bytes are not its digest's. Never throws. */
export async function forgetLibraryFile(sha256, environment = globalThis) {
  hold(sha256, null);
  cameLate.delete(sha256);
  const catalog = keptCatalog(environment);
  await catalog.remove([pathOf(sha256)]).then(() => catalog.settled([pathOf(sha256)])).catch(() => {});
}

/**
 * Every library file in this browser, without its bytes: a person's own by
 * name and the library's by what it says of them; `stored` as of
 * `LibraryFileHere`. While the storage gives no answer, those only this page
 * holds, and `unread`: there may be more.
 *
 * @typedef {{sha256: string, kind: string, own: string|null, counts: Object<string, number>|null, entry: Object|null, size: number, used: number, stored: boolean}} ListedLibraryFile
 * @param {Object} [environment]
 * @param {((files: ListedLibraryFile[]) => void)|null} [late] - Given every file once a storage that gave no answer does:
 *   for a list that stays in view
 * @param {{pressed?: boolean}} [options] - `pressed`: a list a person opened or an agent asked for, which is shown once (`askOnPress`)
 * @returns {Promise<{files: ListedLibraryFile[], unread: boolean}>}
 */
export async function listLibraryFiles(environment = globalThis, late = null, { pressed = false } = {}) {
  const catalog = keptCatalog(environment);
  // Asked of what lasts, as each file is kept: a database that is slow to open is waited for, where its list would fail.
  const records = async () => (await catalog.lasts() ? catalog.list() : []);
  const cameIn = late === null ? null : kept => late(listed(kept));
  const answer = await (pressed ? askOnPress(records, undefined, cameIn) : askDatabase(environment, records, undefined, cameIn)).catch(() => []);
  return { files: listed(answer ?? []), unread: answer === undefined };
}

/** The library files among the catalog's `records`, and those only this page holds. @returns {ListedLibraryFile[]} */
function listed(records) {
  const files = records.filter(record => record.kind === KIND && record.id !== LIST).map(record => {
    const about = /** @type {any} */ (record.about);
    return { sha256: record.id, kind: about.library, own: about.own, counts: about.counts, entry: about.entry, size: record.bytes, used: record.used, stored: true };
  });
  const kept = new Set(files.map(({ sha256 }) => sha256));
  const held = [...heldHere.values()].filter(({ sha256 }) => !kept.has(sha256))
    .map(({ sha256, kind, own, counts, entry, bytes }) => ({ sha256, kind, own, counts, entry, size: bytes.byteLength, used: 0, stored: false }));
  return [...files, ...held].sort((a, b) => b.used - a.used || (a.sha256 < b.sha256 ? -1 : 1));
}

/** Keep the library's list as its site served it, `address` the folder it is of. Never throws. */
export async function keepLibraryList(address, text, environment = globalThis) {
  await write(environment, recordOf(LIST, {
    what: 'The library\'s list', host: new URL(address).host, bytes: new TextEncoder().encode(text).byteLength, rank: 0, costMs: null, about: {},
  }), { address, text });
}

/** The list last read from `address`; null: none is kept; undefined: the storage gives no answer. @returns {Promise<string|null|undefined>} */
export async function keptLibraryList(address, environment = globalThis) {
  const catalog = keptCatalog(environment);
  // Asked of what lasts, as each file is: the open of a silent database fails after its time, which would read as no list.
  const kept = await askDatabase(environment, async () => (await catalog.lasts() ? catalog.entries(FILE_KEY, LIST) : null), undefined).catch(() => null);
  if (kept === undefined) return undefined;
  return kept?.address === address ? kept.text : null;
}

/**
 * What a holder refers to from now on: a person's own file it names is not
 * removed to make room. `holder`: a saved state (it lasts), or this tab
 * (`lock`: the lock it holds for its life). Nobody waits for it, so it is
 * kept once the storage answers, however late. Never throws.
 *
 * @param {{id: string, lock?: string|null}} holder
 * @param {Iterable<string>} digests
 * @param {Object} [environment]
 */
export async function referToLibraryFiles({ id, lock = null }, digests, environment = globalThis) {
  const catalog = keptCatalog(environment);
  const named = [...digests];
  const holder = `${KIND}:${id}`;
  await catalog.lasts();
  await (named.length === 0 ? catalog.dropHolder(holder) : catalog.setRefs({ id: holder, kind: lock === null ? 'history' : 'tab', fileKey: FILE_KEY, lock }, named)).catch(() => {});
}
