/**
 * Where a transcoded store's bytes live: one directory of the origin-private
 * file system (OPFS) per transcoded file, written through synchronous access
 * handles (dedicated workers have them), or memory where this browser has no
 * OPFS (a Firefox private window), with no other bound than memory itself.
 *
 * **Lifetime (kept across visits).** A directory is
 * `cellucid-transcoded/<key>-<random>`, `<key>` the start of the digest of
 * the source file's identity (`kept-format.js` `cacheKey`: a local file's name, size and
 * modification time; a remote file's provider id and the version its host
 * reports: its ETag, its provider's revision or checksum; a link's
 * signature and token query parameters left out, so a link signed again is
 * the same file and no credential is stored). Its `manifest.json`, written
 * last, makes it complete, and names the identity's whole digest (never the
 * identity itself), the fingerprint of the code that wrote it
 * (`codeFingerprint`, below), whether it is kept for later visits (else the
 * tab it belongs to), and the size of every file it refers to. What a
 * directory's files are (their names, the manifest's fields, the digests it
 * is filed under, the tables of page checksums, a journal's records) is
 * decided by `kept-format.js` and `kept-journal.js`; this module keeps the
 * directories: it writes and reads them with those, under locks
 * (`../../kept/locks.js`), within the browser's quota (`../../kept/room.js`),
 * and records each in the catalog of kept data (`../../kept/catalog.js`).
 *
 * **The catalog.** Every kept directory has one record there, written with
 * the manifest that completes it, and an intent written before its first
 * byte (`catalog.begin`). Every question about what is kept is answered
 * from the records: what is kept of a file (`findKeptStores`), of another
 * version of it (`forgetOtherVersions`, `keptAtAddress`), what the Stored
 * dialog lists (`listKeptStores`), what makes room. No function here lists
 * the directories, and none reads a manifest but that of a directory it is
 * about to use (the manifest stays its directory's own check). A realm
 * whose catalog does not last (no IndexedDB) keeps nothing in the storage:
 * what it reads is kept in memory, for the tab.
 *
 * **Code fingerprints.** Every manifest is stamped with the code
 * fingerprint of its kind (`codeFingerprintOf`): a digest of the code that
 * decides what a directory of that kind holds, written by the build into
 * `kept-code-fingerprints.js` (`scripts/kept-code-fingerprints.mjs` names
 * the modules of each kind and why; comments and layout do not count). A
 * directory stamped by other code is not this code's to read: it is
 * removed, never read, and what it held is made again on the next opening.
 * Nothing is raised by hand: changing that code changes the fingerprint.
 *
 * - A file whose identity names a version (`persistsAcrossVisits`) is kept
 *   for later visits: opening it again, in this tab or another one, a day
 *   later, opens its directory without reading the file (`findKeptStore`),
 *   once the manifest is checked against the identity, the code fingerprint
 *   and the files it lists (any mismatch removes the directory, and the file
 *   is read again). A file known only by its size (a host that reports no
 *   version) is kept for the tab's life, as it may change
 *   under the same name and size, and only that tab opens it again
 *   (`THIS_TAB`).
 * - Whoever uses a directory holds a shared Web Lock named after it: the
 *   reader worker while it writes and reads it, and the page, once the pass
 *   completed, until the tab closes (`holdTranscodedStore`). A held
 *   directory is never removed, with one exception: one the person removes
 *   that no reader of this page reads any more (`noteRead`) is let go by the
 *   page first (`removeKeptStores`). The page's hold only keeps it from
 *   being removed for room.
 * - A directory nobody holds is removed when it is incomplete (a closed or
 *   crashed tab's pass, a canceled one), kept for one tab only, or stamped
 *   by other code: by the page when it idles (`room.js` `collectKept`,
 *   from the intents closed tabs left), and at once after a canceled pass
 *   (`removeTranscodedStore`, which waits for the stopped worker's lock to
 *   go).
 * - Room is made under the browser's real quota (`room.js`): when a
 *   payload of a pass does not fit in what the browser's estimate said was
 *   left, less what the pass wrote since, the copies that only spare later
 *   work (gene index runs, downloaded parts) that nobody holds make room,
 *   and the write is made; a write the browser refuses is the limit
 *   (`quotaError`), for which whoever runs the pass makes room in full
 *   order (`makeRoom`: the cheapest to make again first, least recently
 *   used among those) and runs it once more. A copy kept only to spare
 *   later work (a gene index run, `optional`) removes only copies as cheap
 *   to make again, never a converted store; work under way (a pass, a
 *   download, a gene index being built: `column-store-placement.js`)
 *   removes any. There is no other bound.
 * - `listKeptStores` lists what is kept for later visits, an item per
 *   converted store, download and gene index, each with what its record's
 *   `about` says it is (the file's name and host, never a link:
 *   `kept-format.js` `keptAbout`), its size, when it was last opened and whether an open tab
 *   uses it; `removeKeptStores` removes the items chosen, or everything, that
 *   no open tab holds (the Session panel's Stored dialog).
 *
 * A **kept journal** (`openKeptJournal`: the downloaded parts of a remote
 * file, `data/kept/kept-parts.js`) is the one kind kept as it is written:
 * its manifest is written first, and its contents are the records of its
 * `j.bin` (each appended after the bytes it names in `d.bin`, framed by its
 * length and CRC-32 with its bytes' page checksums), read as far as they are
 * whole (`kept-journal.js` `parseKeptJournal`); its writer holds a writing
 * lock, and another reader reads it only once that lock is free.
 *
 * What an opening or a click asks before it goes on (`keptAtAddress`,
 * `findKeptStore`, `keptStoresInTime`, `findKeptDownload`, `keptWhere`,
 * `forgetOtherVersions`, where a pass or a download is written) waits for a
 * storage that gives no answer no longer than its budget
 * (`utils/storage-wait.js`), then goes on as where nothing is kept; so does
 * a pass each time it opens a file, and is made again in memory where no
 * answer comes (`session.js` `passKept`). What
 * nobody waits for (a journal, a sweep, what is listed) waits for the answer.
 *
 * Kept payloads arrive while the file streams, each into a file of its own
 * (`p<n>.bin`), so one that turns out not to be wanted is deleted: at once
 * when the parser gives it back (a Seurat v5 layer that is `scale.data`,
 * known only by the layer names that follow it), else when the store is
 * complete (what the transcoder did not use); arrays the transcoder derives
 * (codes, masks, converted columns) go to one file (`d.bin`) appended to.
 *
 * @module data/anndata/transcode/space
 */

import { blobReader } from '../../../formats/zarr/stores/mapped.js';
import { readFileRange } from '../../../formats/io/byte-source.js';
import { wholeBytes, wholeText } from '../../../formats/io/whole-bytes.js';
import { CHECK_PAGE_BYTES, PageChecksums, checkedRead } from '../../../formats/io/page-checks.js';
import { formatBytes, formatCountOf } from '../../../utils/format-units.js';
import { createOpaqueId } from '../../../utils/opaque-id.js';
import { addressOf, fileIdentityOf, persistsAcrossVisits } from '../../../formats/io/identity.js';
import { ARRAY_PIECE_BYTES, allocateTypedArray } from '../../../utils/large-arrays.js';
import { KeptBytesMissing, openSyncAccess, readWhole, requireHeld, writeAt, writeWhole } from '../../../formats/io/sync-access.js';
import { openFileWritable } from '../../../utils/file-writable.js';
import { LINK_KIND, keptCatalog } from '../../kept/catalog.js';
import { heldLocks, holdLock, holdShared, isHeld, isHeldHere, noteHeldHere, onAskedFor, storageRoot, writingLock } from '../../kept/locks.js';
import {
  OPTIONAL_COPY_RANK, forgetKept, goesOnceFree, makeRoom, makeRoomByEstimate, markedPaths, reconcileNames, registerKeptPlace,
  removeKept, removeKeptNow, removeOnceFree, storageLeft, sweepPending, writtenByOtherCode,
} from '../../kept/room.js';
import { KEPT_CODE_FINGERPRINTS } from './kept-code-fingerprints.js';
import {
  DERIVED, DOWNLOADED, JOURNAL, MANIFEST,
  checkTableFile, checkTableFrom, checkTables, directoryFor, downloadIdentity, fileFields,
  identityDigest, keptAbout, keptManifest, pageChecked,
} from './kept-format.js';
import {
  absentRecord, confirmedRecord, isJournal, journalSaid, objectRecord, parseKeptJournal, rangeRecord,
} from './kept-journal.js';
import { ContractError } from '../../../utils/errors.js';
import { STORAGE_SILENT } from '../../../utils/indexed-db-open.js';
import { askForKept, askStorage } from '../../../utils/storage-wait.js';

export const TRANSCODED_DIRECTORY = 'cellucid-transcoded';

/**
 * Bytes `[start, end)` of a Blob or File. One read makes one
 * `ArrayBuffer`, and a region (a whole per-cell array) can be larger than an
 * engine allows one, so a region larger than one piece is read piece by
 * piece into one array (`allocateTypedArray`).
 */
async function blobBytes(blob, start, end) {
  // A kept file shorter than its region is refused, never read as zeros.
  const piece = async (from, to) => {
    const bytes = await readFileRange(blob, from, to, { path: `${blob.name ?? 'a file'} of a converted copy kept in this browser`, again: 'Open the file again: it is converted again.' });
    if (bytes.length !== to - from) throw new KeptBytesMissing(bytes.length, to - from, from);
    return bytes;
  };
  if (end - start <= ARRAY_PIECE_BYTES) return piece(start, end);
  const out = allocateTypedArray(Uint8Array, end - start, 'Converted bytes');
  for (let at = start; at < end; at += ARRAY_PIECE_BYTES) {
    const to = Math.min(end, at + ARRAY_PIECE_BYTES);
    out.set(await piece(at, to), at - start);
  }
  return out;
}
/**
 * The code fingerprint a manifest of its kind is stamped with and read
 * under (`kept-code-fingerprints.js`, written by the build): a converted
 * store's (a manifest with no `kind`), a gene index's (`column-index`), a
 * file downloaded whole's (`download`), the downloaded parts of a file's
 * (`parts`). A directory stamped with anything else was written by other
 * code: it is removed, never read.
 *
 * @param {Object|null|undefined} manifest
 * @returns {string}
 */
export function codeFingerprintOf(manifest) {
  if (manifest?.kind === 'column-index') return KEPT_CODE_FINGERPRINTS.index;
  if (manifest?.kind === 'download') return KEPT_CODE_FINGERPRINTS.download;
  return manifest?.kind === 'parts' ? KEPT_CODE_FINGERPRINTS.parts : KEPT_CODE_FINGERPRINTS.store;
}

/** The path of a kept directory from the storage's root: what its record, and the lock of whoever uses it, are named by. */
const pathOf = directory => `${TRANSCODED_DIRECTORY}/${directory}`;

/**
 * The directory kept directories live in, or null where nothing is kept in
 * the storage: no OPFS here, or a catalog that does not last (no IndexedDB:
 * no later visit, and no other thread of this one, would know of what is
 * written). `create`: made when it is not there.
 */
async function parentDirectory(environment, create) {
  if (!(await keptCatalog(environment).lasts())) return null;
  const root = await storageRoot(environment);
  if (root === null) return null;
  try {
    return await root.getDirectoryHandle(TRANSCODED_DIRECTORY, { create });
  } catch {
    return null;
  }
}

/**
 * Whether anything is kept in this browser of the file at `address` (an
 * identity without its version: `{kind: 'remote', key}`), of any version,
 * from the catalog alone (nothing is read or held). A hint, not a
 * promise: what is kept is checked when it is used. Opening a remote file
 * asks it before probing the file (`data/sources/remote-file.js`): when
 * something is kept, the probe asks only for the version, and the file's
 * first bytes come from what is kept when the version is the same. False
 * where nothing is kept, or the storage gives no answer; never throws.
 *
 * @param {Object|null} address
 * @param {Object} [environment]
 * @returns {Promise<boolean>}
 */
export async function keptAtAddress(address, environment = globalThis) {
  try {
    const at = addressOf(address);
    if (at === null) return false;
    const catalog = keptCatalog(environment);
    return await askStorage(environment, async () => (await catalog.lasts()) && await catalog.hasAddress(await identityDigest(at)), false);
  } catch {
    return false;
  }
}

/**
 * This page's tab: a store kept for one tab only (`persistsAcrossVisits`
 * false) names it, and only this tab opens it again. The page hands it to
 * its reader worker (`anndata-reader-client.js`), which writes and opens the
 * stores.
 */
export const THIS_TAB = createOpaqueId();

/** What `askStorage` goes on with where a pass's question was not answered. */
const UNANSWERED = Symbol('unanswered');

/** The error a pass stops with where the storage gives no answer to the opening of a file (`opfsSpace`). */
const silentStorage = () => Object.assign(new Error('This browser\'s storage gives no answer.'), { code: STORAGE_SILENT });

/** Whether `error` ended a pass because the storage gave no answer: nothing is wrong with the source. */
export const isSilentStorage = error => error?.code === STORAGE_SILENT;

/**
 * The error a pass stops with when a write is refused for the site's quota
 * (`QuotaExceededError`): the browser's real bound, which its estimate may
 * not show (a private window's storage is small and held in memory, while
 * its estimate reports gigabytes). Any other error is returned as it is.
 */
function quotaError(error, written, { freed = null } = {}) {
  if (error?.name !== 'QuotaExceededError') return error;
  const full = Object.assign(new Error(
    `This browser's storage for this site is full after ${formatBytes(written)} of this file were written ` +
    '(a private window gives a site little). Open it in a normal window, free space on the disk, or write it as a ' +
    'Cellucid-ready AnnData once (cellucid.prepare() in Python, cellucid_prepare() in R) and open that, which is ' +
    'read in place.',
    { cause: error }
  ), { code: 'storage-full' });
  full.kind = 'UNSUPPORTED';
  full.details = { explained: true, reason: 'storage-full', written, ...(freed === null ? {} : { freed }) };
  return full;
}

/**
 * A directory's manifest and the bytes its file takes (`size`), or null
 * when it has none that reads (an incomplete pass).
 *
 * @returns {Promise<{manifest: Object, size: number}|null>}
 */
async function manifestOf(folder) {
  try {
    const file = await (await folder.getFileHandle(MANIFEST)).getFile();
    const manifest = JSON.parse(await wholeText(file));
    return manifest !== null && typeof manifest === 'object' ? { manifest, size: file.size } : null;
  } catch {
    return null;
  }
}

/** Write a directory's manifest (`MANIFEST`); the bytes its file takes. */
async function writeManifest(folder, manifest, answered = undefined) {
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  await writeSmallFile(folder, MANIFEST, bytes, answered);
  return bytes.length;
}

/**
 * Write a small file whole: through a synchronous access handle (a worker),
 * else a writable stream (a page; `utils/file-writable.js` writes exactly
 * the bytes given in every engine). `answered`: how long its opening is
 * waited for (`opfsSpace`), as long as it takes by default.
 */
async function writeSmallFile(folder, name, bytes, answered = (question, _late = null) => question()) {
  const handle = await answered(() => folder.getFileHandle(name, { create: true }));
  if (typeof handle.createSyncAccessHandle === 'function') {
    const access = await answered(() => openSyncAccess(handle), late => late.close());
    try {
      writeWhole(access, bytes, 0);
      access.truncate(bytes.length);
      access.flush();
    } finally {
      access.close();
    }
    return;
  }
  const writable = await openFileWritable(handle);
  try {
    await writable.write(bytes);
    await writable.close();
  } catch (error) {
    // Its lock goes with it, and the file keeps what it held before.
    await writable.abort(error).catch(() => {});
    throw error;
  }
}

/**
 * Keep the page checksums of a directory's blobs beside them
 * (`kept-format.js` `checkTables`: each table in a file of its own): what
 * the manifest records of them (`checks`).
 *
 * @param {FileSystemDirectoryHandle} folder
 * @param {Map<string, Uint32Array>} sums - Each blob's page checksums, by name
 */
async function writeChecks(folder, sums, answered = undefined) {
  const { files, checks } = checkTables(sums);
  for (const [name, bytes] of files) await writeSmallFile(folder, name, bytes, answered);
  return checks;
}

/**
 * The page checksums of one kept blob, checked against the manifest's
 * record of them (`kept-format.js` `checkTableFrom`); null when they are
 * missing or do not match (damage).
 */
async function readChecks(folder, checks, name, size) {
  const table = checkTableFile(checks, name);
  if (table === null) return null;
  let bytes;
  try {
    bytes = await wholeBytes(await (await folder.getFileHandle(table)).getFile());
  } catch {
    return null;
  }
  return checkTableFrom(checks, name, bytes, size);
}

/**
 * A kept blob read only through its page checksums: a read of damaged bytes
 * fails (`KeptCopyDamage`), and the directory is forgotten (`forget`: its
 * record goes), so it is removed once nobody holds it and the file is read
 * again on its next open.
 */
function checkedBlob(file, sums, label, forget) {
  const reader = blobReader(file);
  return {
    size: reader.size,
    read: checkedRead(reader.read, { size: reader.size, sums, label, onDamage: forget }),
  };
}

/** What a kept directory is, in a message about it. */
const keptLabel = manifest => (manifest?.kind === 'download' ? 'A file downloaded whole'
  : manifest?.kind === 'parts' ? 'The downloaded parts of a file' : 'The converted copy of a file');

/** Whether a manifest is one this code wrote (its code fingerprint) and keeps for later visits. */
function keptForLater(manifest) {
  return manifest !== null && manifest.codeFingerprint === codeFingerprintOf(manifest) && manifest.persist === true;
}

/** Remove a kept directory, record and bytes, whoever calls it having settled that nobody uses it. Never throws. */
function removeDirectory(environment, name) {
  return removeKeptNow(environment, pathOf(name));
}

/** Remove a kept directory, record and bytes, if no tab uses it; whether it is gone. Never throws. */
function removeIfUnheld(environment, name) {
  return removeKept(environment, pathOf(name));
}

/** Every directory: its name and handle. */
async function directoriesOf(parent) {
  const found = [];
  if (typeof parent.entries !== 'function') return found;
  for await (const [name, handle] of parent.entries()) if (handle.kind === 'directory') found.push({ name, folder: handle });
  return found;
}

/**
 * What making a kept directory again costs, as a rank: a gene index run
 * (`../kept-column-index.js`) is built again from the rows of its file it
 * covers, read in parts, and a file's downloaded parts
 * (`data/kept/kept-parts.js`) are downloaded again as they are read; a
 * converted store or a file downloaded whole only by reading or downloading
 * its whole file again (and converting it).
 */
function rebuildRank(manifest) {
  return manifest.kind === 'column-index' || manifest.kind === 'parts' ? 0 : 1;
}

/**
 * The file a kept directory is of, as the Session panel counts files: a
 * converted store and the download it was converted from are one file, and
 * every run of one file's gene index is that file (`source`, as its keeper
 * says it; else the file it is filed under).
 */
function fileOf(manifest) {
  return manifest.kind === 'download' || manifest.kind === 'column-index' || manifest.kind === 'parts' ? manifest.source ?? manifest.fileKey : manifest.key;
}

/** What a kept item is, by its manifest's kind. */
function itemKind(manifest) {
  if (manifest.kind === 'column-index') return 'gene-index';
  if (manifest.kind === 'parts') return 'parts';
  return manifest.kind === 'download' ? 'download' : 'converted';
}

/**
 * What a kept directory spares the next opening, in bytes not downloaded,
 * where its manifest says: a file downloaded whole, the file. Null for a
 * kind that does not know (a file's downloaded parts say it in their
 * journal: `journalSizes`).
 */
function savesOf(manifest) {
  if (manifest.kind === 'download') return Number(manifest.blobs?.source) || 0;
  return null;
}

/**
 * The item a kept directory belongs to: a converted store, a file
 * downloaded whole, or a gene index (every run of rows of one file's matrix
 * for one cell order: the group it is filed under). An id is a kind and a
 * digest, never a name or a link.
 */
const itemIdOf = manifest => `${itemKind(manifest)}:${manifest.key}`;

/**
 * What a kept directory takes: every file it holds, as its catalog record
 * counts it (`KeptRecord.bytes`, what `makeRoom` frees, the Stored dialog
 * lists and the room estimate holds). Those its manifest lists (`blobs`, at
 * their sizes), the table of page checksums of each one it records a table
 * of (`checks`: `kept-format.js` `checkTables` writes one CRC-32 a page, and
 * a table of any other length is refused when read, `page-checks.js`
 * `checksumsFit`), a journal's records and data (`journalBytes`: the sizes
 * of its two files; its manifest lists none), and the manifest itself
 * (`manifestSize`: its file's bytes, which for a store whose documents and
 * small arrays are all entries is everything it holds).
 *
 * @param {Object} manifest
 * @param {number} manifestSize
 * @param {number} [journalBytes]
 * @returns {number}
 */
function keptBytesOf(manifest, manifestSize, journalBytes = 0) {
  let bytes = manifestSize + journalBytes;
  for (const [name, size] of Object.entries(manifest.blobs ?? {})) {
    const blob = Number(size) || 0;
    bytes += blob;
    if (checkTableFile(manifest.checks, name) !== null) bytes += Math.ceil(blob / manifest.checks.pageBytes) * Uint32Array.BYTES_PER_ELEMENT;
  }
  return bytes;
}

/** The code fingerprint a record of `kind` is stamped with by this code (`codeFingerprintOf`, by what the catalog calls the kind). */
function fingerprintOfKind(kind) {
  if (kind === 'gene-index') return KEPT_CODE_FINGERPRINTS.index;
  if (kind === 'download') return KEPT_CODE_FINGERPRINTS.download;
  return kind === 'parts' ? KEPT_CODE_FINGERPRINTS.parts : KEPT_CODE_FINGERPRINTS.store;
}

/**
 * The catalog's record of a kept directory, from its manifest: what it is
 * filed under, whether it lasts, what it takes and spares, what making it
 * took (`costMs`: what making it again costs, null when not known), what
 * may make room from it (`rebuildRank`) and what the Stored dialog lists
 * it as.
 *
 * @param {string} directory
 * @param {Object} manifest
 * @param {{bytes: number, saves?: number|null, costMs?: number|null, now?: number}} measured
 * @returns {import('../../kept/catalog.js').KeptRecord}
 */
export function recordOf(directory, manifest, { bytes, saves = savesOf(manifest), costMs = null, now = Date.now() }) {
  return {
    kind: itemKind(manifest),
    id: directory,
    path: pathOf(directory),
    key: manifest.key,
    fileKey: manifest.fileKey,
    address: manifest.address ?? null,
    persist: manifest.persist === true,
    ...(manifest.persist === true ? {} : { tab: manifest.tab }),
    codeFingerprint: manifest.codeFingerprint,
    bytes,
    saves,
    used: now,
    createdAt: manifest.createdAt ?? now,
    cost: { ms: costMs },
    rank: rebuildRank(manifest),
    ...(rebuildRank(manifest) === OPTIONAL_COPY_RANK ? { gives: true } : {}),
    item: itemIdOf(manifest),
    file: fileOf(manifest),
    about: manifest.about ?? null,
  };
}

/**
 * The record of a directory the catalog does not know (its writer's tab
 * died before its record was written, or it was written before a catalog
 * existed), when it is whole, this code's and kept for later visits; else
 * null, and it is removed (`room.js`: the one rule for what the catalog
 * does not know).
 */
async function adoptDirectory(environment, path) {
  const name = path.slice(TRANSCODED_DIRECTORY.length + 1);
  try {
    const root = await storageRoot(environment);
    const folder = await (await root.getDirectoryHandle(TRANSCODED_DIRECTORY)).getDirectoryHandle(name);
    // Read under the directory's lock: whoever adopts holds it alone (`room.js`).
    const read = await manifestOf(folder);
    const manifest = read?.manifest ?? null;
    // Whole, this code's, kept for later visits, and saying what it is filed under.
    if (!keptForLater(manifest) || typeof manifest.key !== 'string' || typeof manifest.fileKey !== 'string') return null;
    const sizes = isJournal(manifest)
      ? await journalSizes(folder, manifest, read.size)
      : { bytes: keptBytesOf(manifest, read.size), saves: savesOf(manifest) };
    return recordOf(name, manifest, { ...sizes, now: manifest.createdAt });
  } catch {
    return null;
  }
}

registerKeptPlace(TRANSCODED_DIRECTORY, {
  async paths(environment) {
    const root = await storageRoot(environment);
    if (root === null) return [];
    let parent;
    try {
      parent = await root.getDirectoryHandle(TRANSCODED_DIRECTORY);
    } catch {
      return [];
    }
    return (await directoriesOf(parent)).map(({ name }) => pathOf(name));
  },
  stale: record => record.codeFingerprint !== fingerprintOfKind(record.kind),
  adopt: adoptDirectory,
});

/**
 * Where what is kept lives, as this browser says it: this site's private
 * storage in the browser profile (the origin private file system of
 * `origin`), managed by the browser, not a folder of the computer's file
 * system. `available`: whether this browser window gives the site such
 * storage at all (a private window, or a browser without it, keeps data only
 * until the tab closes), found by asking for it, never by the browser's
 * name. `estimate`: the browser's own figures for this site (bytes used and
 * the most it allows), null when it gives none. `persisted`: whether the
 * browser keeps the site's storage when the disk runs low (true), may clear
 * it then (false), or does not say (null); `canPersist`: whether it can be
 * asked to keep it (`keepKeptStoresWhenSpaceIsLow`). Never throws.
 *
 * @param {Object} [environment]
 * @returns {Promise<{origin: string|null, available: boolean, estimate: {usage: number, quota: number}|null,
 *   persisted: boolean|null, canPersist: boolean}>}
 */
export async function keptStoragePlace(environment = globalThis) {
  const storage = environment?.navigator?.storage;
  const origin = typeof environment?.location?.origin === 'string' && environment.location.origin !== 'null' ? environment.location.origin : null;
  const available = (await keptCatalog(environment).lasts().catch(() => false)) && (await storageRoot(environment)) !== null;
  let estimate = null;
  try {
    const figures = typeof storage?.estimate === 'function' ? await storage.estimate() : null;
    if (Number.isFinite(figures?.usage) && Number.isFinite(figures?.quota)) estimate = { usage: figures.usage, quota: figures.quota };
  } catch {
    estimate = null;
  }
  let persisted = null;
  try {
    if (typeof storage?.persisted === 'function') persisted = (await storage.persisted()) === true;
  } catch {
    persisted = null;
  }
  return { origin, available, estimate, persisted, canPersist: available && typeof storage?.persist === 'function' };
}

/**
 * Ask the browser to keep this site's storage when the disk runs low
 * (`navigator.storage.persist()`; Firefox asks the person, others decide by
 * how the site is used). Only on the person's request. Whether it is kept
 * now; false when the browser refused or cannot be asked. Never throws.
 *
 * @param {Object} [environment]
 * @returns {Promise<boolean>}
 */
export async function keepKeptStoresWhenSpaceIsLow(environment = globalThis) {
  try {
    return (await environment.navigator.storage.persist()) === true;
  } catch {
    return false;
  }
}

/**
 * Listing and removal run one at a time in a page: a removal asks for a
 * directory's lock if it is free (`whileUnheld`), and such a request is,
 * for as long as it lasts, a holder to a listing asking the browser who
 * holds what, which would then call the directory in use.
 */
let keptQueue = Promise.resolve();
function oneAtATime(work) {
  const run = keptQueue.then(work);
  keptQueue = run.catch(() => {});
  return run;
}

/**
 * @typedef {Object} KeptItem - One thing kept in this browser for later
 *   visits, as the Session panel lists it
 * @property {string} id - Its kind and its identity's digest (what
 *   `removeKeptStores` takes)
 * @property {string} kind - What it is: `converted` (a file converted once:
 *   an R object, a MatrixMarket folder), `download` (a file a host serves
 *   only whole), `gene-index` (the gene index of a matrix stored cell by
 *   cell, for one cell order), `parts` (the parts of a file read in place
 *   that readers downloaded: `data/kept/kept-parts.js`, every journal of
 *   them one item), `library` (a file of gene sets, a network or gene names:
 *   `data/kept/library-files.js`), `link` (what a link to the file opened: `data/kept/link-copies.js`; an item
 *   of its own only where no copy of the file is kept), `dataset-list` (a list of datasets last read, and the links to
 *   it: the same); the list is open to other kinds
 * @property {string} file - The file it is of (`fileOf`, a digest): a
 *   converted store and its download, and every gene index of one file, are
 *   one file, listed as one dataset
 * @property {number} [saves] - What it spares the next opening, in bytes not
 *   downloaded, for a kind that knows it (`parts`: every byte kept;
 *   `download`: the file)
 * @property {string|null} name - The file's name (`keptAbout`), null when
 *   its keeper did not say
 * @property {string|null} title - The name the dataset was opened or listed
 *   under (a catalog's name for one of its datasets: `keptAbout`'s `title`),
 *   null when none was given
 * @property {boolean} listed - Read only to list the dataset in a catalog's
 *   picker (its counts, `AnnDataCatalog.describe`), never opened: every
 *   record of it says `listing` (one of a dataset since opened is that
 *   dataset's: `placed`)
 * @property {string|null} host - Its host, null for a file on this computer
 * @property {string|null} what - What it is by its own name, for a kind whose items have one (`library`: "Reactome, human
 *   2026.2", a person's file), else null
 * @property {string|null} matrix - A gene index: its matrix (`X`,
 *   `layers/counts`, …)
 * @property {Object|null} order - A gene index: the cells it indexes (`order`
 *   `file`: every cell; else the subsample's method, seed and settings)
 * @property {number} bytes - What it takes
 * @property {number} count - The kept things it is made of (a file's
 *   computed results; a gene index's runs of rows; one for a converted copy)
 * @property {number} used - When it was last opened (ms since the epoch; 0
 *   when not known)
 * @property {string|null} address - The digest of the address of the file it
 *   is of (`fileFields`), one for every version; null for a file on this
 *   computer
 * @property {'none'|'this-tab'|'other-tab'} held - Whether an open tab uses
 *   it (then a removal waits for that tab): a reader of this tab reads it, or
 *   another tab holds it, which it does until it closes
 * @property {boolean} leaving - Whether it was removed while a tab uses it: it
 *   goes once that tab lets it go
 */

/**
 * Everything kept for later visits, an item per converted store, download,
 * file's downloaded parts and gene index (a gene index's runs of rows, and
 * a file's journals of parts, are one item), most recently
 * used first: the catalog's records (`catalog.list`) and one question of
 * who holds what (`navigator.locks.query()`), whatever the number kept.
 * What is kept for one tab only, incomplete passes, and what other code
 * wrote are not listed: they go with their tab, or when the page idles.
 * A kind this module does not write is listed by what its records say
 * (their `item`, `file` and `about`). Empty where nothing is kept; never
 * throws.
 *
 * @param {Object} [environment]
 * @returns {Promise<KeptItem[]>}
 */
export function listKeptStores(environment = globalThis) {
  return oneAtATime(() => listKept(environment));
}

/** Whether a record is listed: kept for later visits, and written by this code (as its place says, `room.js`). */
const listed = record => record.persist === true && !writtenByOtherCode(record);

/** The kinds that hold a file's own data, the one read first. */
const COPIES = ['converted', 'download', 'parts'];

/**
 * The records of `records` a person is shown (`listed`), each under the item
 * and file it counts for: its own, but for what a catalog's listing kept of
 * a dataset that is filed elsewhere once opened (`DatasetSaid.opensAs`: a
 * catalog on GitHub or Hugging Face, whose listing knows no version its
 * provider gives, so neither may use what the other kept). Once something of
 * the opened dataset is kept, the listing's counts for it: one dataset is
 * listed once, and removed whole. What a link opened says where a copy of
 * the file came from, so it counts for that copy (`COPIES`), and comes last:
 * what an item is is said by the copy.
 *
 * @param {import('../../kept/catalog.js').KeptRecord[]} records
 */
function placed(records) {
  const shown = records.filter(listed);
  /** What is kept of each address opened: its file, and its items by kind. @type {Map<string, {file: string, items: Map<string, string>}>} */
  const opened = new Map();
  for (const { address, about, file, kind, item } of shown) {
    if (address === null || about?.listing === true) continue;
    if (!opened.has(address)) opened.set(address, { file, items: new Map() });
    opened.get(address).items.set(kind, item);
  }
  /** The copy of each file, by the first of its kinds in `COPIES`. @type {Map<string, {rank: number, item: string}>} */
  const copies = new Map();
  const under = shown.map(record => {
    const dataset = record.about?.listing === true ? opened.get(record.about.opensAs) : undefined;
    const at = dataset === undefined ? record : { ...record, file: dataset.file, item: dataset.items.get(record.kind) ?? record.item };
    const rank = COPIES.indexOf(at.kind);
    if (rank >= 0 && rank < (copies.get(at.file)?.rank ?? COPIES.length)) copies.set(at.file, { rank, item: at.item });
    return at;
  });
  return [
    ...under.filter(record => record.kind !== LINK_KIND),
    ...under.filter(record => record.kind === LINK_KIND).map(record => ({ ...record, item: copies.get(record.file)?.item ?? record.item })),
  ];
}

async function listKept(environment) {
  /** @type {Map<string, KeptItem>} */
  const items = new Map();
  try {
    const catalog = keptCatalog(environment);
    if (!(await catalog.lasts())) return [];
    const locks = environment.navigator?.locks;
    const [records, held, marked] = await Promise.all([catalog.list(), heldLocks(locks), markedPaths(environment)]);
    for (const record of placed(records)) {
      const about = record.about ?? null;
      let item = items.get(record.item);
      if (item === undefined) {
        item = {
          id: record.item,
          kind: record.kind,
          file: record.file,
          name: typeof about?.name === 'string' ? about.name : null,
          title: null,
          listed: true,
          host: typeof about?.host === 'string' ? about.host : null,
          what: typeof about?.what === 'string' ? about.what : null,
          matrix: typeof about?.matrix === 'string' ? about.matrix : null,
          order: about?.order ?? null,
          address: record.address,
          bytes: 0,
          count: 0,
          used: 0,
          held: 'none',
          leaving: true,
        };
        items.set(record.item, item);
      }
      if (item.title === null && typeof about?.title === 'string' && about.title !== '') item.title = about.title;
      // One record an opening wrote makes it a dataset that was opened.
      if (about?.listing !== true) item.listed = false;
      item.bytes += record.bytes;
      item.count++;
      if (record.saves !== null && record.saves !== undefined) item.saves = (item.saves ?? 0) + record.saves;
      item.used = Math.max(item.used, record.used);
      // What was kept of it since is there to be removed too.
      if (!marked.has(record.path)) item.leaving = false;
      if (isHeldHere(record.path)) item.held = 'this-tab';
      // This page's own hold, of what none of its readers reads any more, is no use of it.
      else if ((held.get(record.path) ?? 0) > (heldByPage.has(record.id) ? 1 : 0) && item.held === 'none') item.held = 'other-tab';
    }
  } catch {
    // A catalog that cannot be read: what was listed so far.
  }
  return [...items.values()].sort((a, b) => b.used - a.used || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Remove kept items: those named by `ids` (`listKeptStores`), or everything
 * (`ids` null: every record, what closed tabs left, and any directory the
 * catalog does not know). An item an open tab uses stays until that tab lets
 * it go (`KeptItem` `held`, `leaving`; `room.js` `removeOnceFree`); of an
 * item some of whose directories a tab holds (a gene index's runs), the
 * others go now. What a link opened goes with the last of what is kept of
 * its file. Never throws.
 * `removed`: the items removed whole; `held`: the items that stay, in use.
 *
 * @param {Iterable<string>|null} ids
 * @param {Object} [environment]
 * @returns {Promise<{removed: number, held: number}>}
 */
export function removeKeptStores(ids, environment = globalThis) {
  return oneAtATime(() => removeKeptItems(ids === null ? null : new Set(ids), environment));
}

async function removeKeptItems(wanted, environment) {
  const gone = new Set();
  const stayed = new Set();
  try {
    const catalog = keptCatalog(environment);
    // Read before the records: a thing made whole in between is in one of the two.
    const written = wanted === null ? (await catalog.pending()).filter(intent => intent.op === 'write') : [];
    const records = await catalog.list();
    const places = new Map(placed(records).map(({ path, item, file }) => [path, { item, file }]));
    /** The files something stays of, each with the path of the last that a tab holds and that goes with it, or null where one was not to go. */
    const left = new Map();
    const isLink = record => record.kind === LINK_KIND;
    for (const record of [...records.filter(each => !isLink(each)), ...records.filter(isLink)]) {
      const { item, file } = places.get(record.path) ?? { item: null, file: null };
      const asked = wanted === null || (item !== null && wanted.has(item));
      if (isLink(record) && left.has(file)) {
        const last = left.get(file);
        if (asked && last !== null) await removeOnceFree(environment, record.path, { lock: last });
        continue;
      }
      if (asked && heldByPage.has(record.id) && !isHeldHere(record.path)) await letGoOfHold(record.id);
      // One a person is shown waits for its tab; any other in use goes with its tab, or when the page idles.
      const removed = asked && await (item === null ? removeKept : removeOnceFree)(environment, record.path);
      if (!removed) left.set(file, asked && left.get(file) !== null ? record.path : null);
      if (asked && item !== null) (removed ? gone : stayed).add(item);
    }
    if (wanted === null) {
      // What a tab is still writing has no record yet, and is no item: it goes all the same, once it is whole and in no use.
      for (const { path } of written) await goesOnceFree(environment, path);
      await sweepPending(environment);
      await reconcileNames(environment, { adopt: false });
    }
  } catch {
    // What could not be removed stays for the next removal, or the page's idle collection.
  }
  return { removed: [...gone].filter(item => !stayed.has(item)).length, held: stayed.size };
}

/**
 * Whether each of the kept directories `directories` has one holder and no
 * more: this tab's (its page, or the reader that found it). Journals only
 * this tab uses may be merged (`data/kept/kept-parts.js`).
 *
 * @param {string[]} directories
 * @param {Object} [environment]
 * @returns {Promise<boolean>}
 */
export async function heldByOneOnly(directories, environment = globalThis) {
  const held = await heldLocks(environment?.navigator?.locks).catch(() => new Map());
  return directories.every(directory => held.get(pathOf(directory)) === 1);
}

/**
 * Make the catalog and the storage agree now, as the page does when it
 * idles (`room.js`): what closed tabs left is settled, a directory the
 * catalog does not know is adopted or removed, a record whose bytes are
 * gone goes. What the Stored dialog asks when it opens, so that what a
 * person is shown is what is there. Never throws.
 *
 * @param {Object} [environment]
 * @returns {Promise<void>}
 */
export function checkKeptStores(environment = globalThis) {
  return oneAtATime(async () => {
    await sweepPending(environment);
    await reconcileNames(environment);
  });
}

/**
 * Opening a version of a file makes what is kept of its other versions
 * stale: everything kept of every kind (converted store, download,
 * downloaded parts, gene index runs, and what any other keeper recorded
 * of it) of the same address (`addressOf`) and another version is
 * forgotten -- its record removed, so no opening finds
 * it again, and the directory removed once no tab holds it (a tab still
 * showing that version keeps reading what it opened). One read of the
 * catalog's records of that address, whatever else is kept. Called before
 * anything kept of the file is used (`data/anndata/open.js`), and only
 * under a version that is known (`persistsAcrossVisits`): an opening whose
 * version cannot be told removes nothing. Every kept thing is filed under its
 * version, so an opening goes on without this where the storage gives no
 * answer; it is done once it does. Resolves to how many were forgotten by
 * then; never throws.
 *
 * @param {Object|null} identity - The file's identity, as this opening established it
 * @param {Object} [environment]
 * @returns {Promise<number>}
 */
export function forgetOtherVersions(identity, environment = globalThis) {
  return askStorage(environment, () => forgetVersions(identity, environment, { current: false }), 0);
}

/**
 * The file changed on its source while it was open (its host answered
 * with another version: `byte-source.js` `CHANGED`): every kept directory
 * of it, of this version and every other, is forgotten as
 * `forgetOtherVersions` forgets the others. Never throws.
 *
 * @param {Object|null} identity
 * @param {Object} [environment]
 * @returns {Promise<number>}
 */
export function forgetKeptFile(identity, environment = globalThis) {
  return forgetVersions(identity, environment, { current: true });
}

async function forgetVersions(identity, environment, { current }) {
  const file = fileIdentityOf(identity);
  if (file === null) return 0;
  // A version that cannot be told (`size:<n>`, a provider that could not be
  // asked) says nothing of what is kept under another: nothing is removed
  // for it; it is only never used.
  if (!current && !persistsAcrossVisits(file)) return 0;
  let forgotten = 0;
  try {
    const { fileKey, address } = await fileFields(file);
    // A file on this computer has no other versions to tell apart.
    if (!current && address === null) return 0;
    const catalog = keptCatalog(environment);
    if (!(await catalog.lasts())) return 0;
    const records = address === null ? await catalog.ofFile({ address, fileKey }) : await catalog.atAddress(address);
    for (const record of records) {
      if (!current && record.fileKey === fileKey) continue;
      await forgetKept(environment, record.path);
      forgotten++;
    }
  } catch {
    // A catalog that cannot be read: nothing more is forgotten now.
  }
  return forgotten;
}

/**
 * File every kept directory of the file whose identity was `from` under
 * `to`: a folder of this computer that a save wrote into changed its
 * identity (every file's name, size and time, `data/anndata/open.js`
 * `folderIdentity`), and nothing a kept directory is made from changed (a
 * save into a folder adds elements and rewrites only the documents that
 * list them: `write/in-place.js`), so what is kept of the folder as it was
 * is right for it as it is. Each directory's manifest is written again
 * under the identity it is filed under now, and its record moves with it
 * (`catalog.refile`); its bytes stay where they are.
 *
 * A directory is filed under the file's identity, or under an identity
 * made of it: a download's, a file's kept parts' (`downloadIdentity`,
 * `{parts}`), filed anew here; any other (a gene index's group,
 * `kept-column-index.js`) is filed anew by `rekey(manifest)`, which answers
 * the identity it was filed under (checked against its manifest's digest)
 * and the one it is filed under now, or null. A gene index none of these
 * names is forgotten: filed under the folder as it was, no opening of the
 * folder as it is finds it. Any other directory none of these names stays
 * as it is. Under the space's queue, as every change of what is kept here.
 * Resolves to how many directories were filed anew; never throws.
 *
 * @param {Object} from
 * @param {Object} to
 * @param {{environment?: Object, rekey?: (manifest: Object) => ({was: Object, now: Object}|null)}} [options]
 * @returns {Promise<number>}
 */
export function refileKept(from, to, { environment = globalThis, rekey = () => null } = {}) {
  return oneAtATime(() => refileDirectories(from, to, environment, rekey)).catch(() => 0);
}

async function refileDirectories(from, to, environment, rekey) {
  const was = await fileFields(from);
  const now = await fileFields(to);
  if (was.fileKey === now.fileKey) return 0;
  const parent = await parentDirectory(environment, false);
  if (parent === null) return 0;
  const catalog = keptCatalog(environment);
  // What is filed under the file itself, or under an identity made of it, and what is filed there instead.
  const made = new Map();
  for (const [before, after] of [[from, to], [downloadIdentity(from), downloadIdentity(to)], [{ parts: from }, { parts: to }]]) {
    made.set(await identityDigest(before), after);
  }
  const source = { was: await identityDigest(from), now: await identityDigest(to) };
  const records = new Map();
  for (const record of await catalog.ofFile(was)) {
    if (record.path !== pathOf(record.id)) continue;
    let folder;
    let read;
    try {
      folder = await parent.getDirectoryHandle(record.id);
      read = await manifestOf(folder);
    } catch {
      continue;
    }
    const manifest = read?.manifest ?? null;
    if (manifest === null || manifest.key !== record.key) continue;
    let identity = made.get(manifest.key) ?? null;
    if (identity === null) {
      const named = rekey(manifest);
      if (named === null || await identityDigest(named.was) !== manifest.key) {
        // A gene index of the folder as it was that the folder now cannot name (of a matrix it no longer holds, or
        // whose group cannot be made again): no opening of the folder can find it, so it goes.
        if (manifest.kind === 'column-index') await forgetKept(environment, record.path);
        continue;
      }
      identity = named.now;
    }
    const filed = {
      ...manifest,
      key: await identityDigest(identity),
      ...now,
      // The file it is of, as the Session panel counts files.
      ...(manifest.source === source.was ? { source: source.now } : {}),
    };
    const size = await writeManifest(folder, filed);
    records.set(record.path, {
      ...recordOf(record.id, filed, { bytes: record.bytes - read.size + size, saves: record.saves, costMs: record.cost?.ms ?? null, now: record.used }),
      ...(record.byReference === undefined ? {} : { byReference: record.byReference }),
    });
  }
  if (records.size === 0) return 0;
  return catalog.refile(was, now, records);
}

/**
 * What a catalog's listing kept to count a dataset is opened: its manifest
 * and its record say so from now on, with what the opening says of it
 * (`about`), so the dataset is listed as opened, by the name it was opened
 * under. Never throws: the store opens whatever is said of it.
 *
 * @param {string} directory
 * @param {Object} about - The opening's own (`keptAbout`)
 * @param {Object} [environment]
 * @returns {Promise<void>}
 */
export function sayOpened(directory, about, environment = globalThis) {
  return oneAtATime(async () => {
    const parent = await parentDirectory(environment, false);
    if (parent === null) return;
    const folder = await parent.getDirectoryHandle(directory);
    const read = await manifestOf(folder);
    if (read?.manifest?.about?.listing !== true) return;
    const size = await writeManifest(folder, { ...read.manifest, about });
    await keptCatalog(environment).update(pathOf(directory), record => ({ ...record, about, bytes: record.bytes - read.size + size }));
  }).catch(() => {});
}

/** The directories this page holds for the tab's life, each with what lets it go. */
const heldByPage = new Map();

/** Let the page's hold of a directory go; settles once the browser has, so that whoever removes it next finds it free. */
async function letGoOfHold(directory) {
  const held = heldByPage.get(directory);
  heldByPage.delete(directory);
  const release = await held?.catch(() => null);
  await release?.();
}

/**
 * Hear when a kept directory is asked for (`locks.js` `onAskedFor`), from
 * now on until the returned function is called.
 *
 * @param {string} directory
 * @param {() => void} hear
 * @param {Object} [environment]
 * @returns {() => void}
 */
export function onDirectoryAskedFor(directory, hear, environment = globalThis) {
  return onAskedFor(environment, pathOf(directory), hear);
}

/**
 * A reader of this page reads the kept directory from now on, until the
 * returned function is called: it is in use by this tab meanwhile, where
 * the page's hold alone (`holdTranscodedStore`) is not a use.
 *
 * @param {string} directory
 * @returns {() => void}
 */
export function noteRead(directory) {
  return noteHeldHere(pathOf(directory));
}

/**
 * The page keeps a completed directory for the tab's life: a shared lock
 * held until the page goes (or `releaseKeptDownload`). Idempotent. Resolves
 * once the lock is held: the worker that wrote the directory lets its own
 * lock go only then (`kept-column-index.js` `keepRun`), so no moment passes
 * with the directory held by nobody. Asked for (`onDirectoryAskedFor`), it
 * is let go at once, but where a reader of this page reads it: that one says
 * when it has ended (`replaced`, `letGoTranscodedStore`).
 *
 * @param {string} directory
 * @param {Object} [environment]
 * @returns {Promise<void>}
 */
export async function holdTranscodedStore(directory, environment = globalThis) {
  if (typeof directory !== 'string') return;
  if (!heldByPage.has(directory)) {
    const hearNoMore = onDirectoryAskedFor(directory, () => {
      if (!isHeldHere(pathOf(directory))) void letGoOfHold(directory);
    }, environment);
    const held = holdShared(environment?.navigator?.locks, pathOf(directory)).then(release => () => {
      hearNoMore();
      return release();
    });
    heldByPage.set(directory, held);
    void held.catch(() => {
      hearNoMore();
      heldByPage.delete(directory);
    });
  }
  await heldByPage.get(directory)?.catch(() => {});
}

/**
 * Hold a complete directory for as long as one reader of this page reads it,
 * not for the tab's life: what a catalog's listing read to count a dataset
 * the tab does not show (`anndata-reader-client.js`). It is said to be in
 * use by this tab while held (`noteHeldHere`), and stays kept once let go.
 * Asked for (`onDirectoryAskedFor`), it is let go at once: the listing reads
 * the file itself then.
 * Resolves, once the lock is held, to what lets it go.
 *
 * @param {string} directory
 * @param {Object} [environment]
 * @returns {Promise<() => Promise<void>>}
 */
export async function holdWhileRead(directory, environment = globalThis) {
  const letGo = await holdShared(environment?.navigator?.locks, pathOf(directory)).catch(() => () => Promise.resolve());
  const readNoMore = noteRead(directory);
  const release = () => {
    hearNoMore();
    readNoMore();
    return letGo();
  };
  const hearNoMore = onDirectoryAskedFor(directory, release, environment);
  return release;
}

/**
 * Let go of a complete directory this page holds that a newer one replaced
 * (a matrix share a larger share replaced, `matrix-market.js`
 * `MatrixStream.letGo`; the worker let its own hold go first), or whose
 * reader was asked for it (`onDirectoryAskedFor`): the page's hold goes, and the directory is removed at once when nobody else holds
 * it. Another tab reading it keeps it; that folder's next opening removes
 * it then (`matrix-market.js` `keptShare` keeps the largest share only).
 * Never throws.
 *
 * @param {string} directory
 * @param {Object} [environment]
 */
export async function letGoTranscodedStore(directory, environment = globalThis) {
  if (typeof directory !== 'string') return;
  await letGoOfHold(directory);
  // Still held by another tab: left for that folder's next opening.
  await removeIfUnheld(environment, directory);
}

/**
 * Remove one directory a pass left unfinished (Cancel, a failure), once the
 * worker that wrote it has stopped and let its lock go. Never throws.
 *
 * @param {string} directory
 * @param {Object} [environment]
 */
export async function removeTranscodedStore(directory, environment = globalThis) {
  if (typeof directory !== 'string' || heldByPage.has(directory)) return;
  try {
    const locks = environment.navigator?.locks;
    const remove = () => removeDirectory(environment, directory);
    if (typeof locks?.request !== 'function') await remove();
    else await locks.request(pathOf(directory), { mode: 'exclusive' }, remove);
  } catch {
    // Its intent stays for the page's idle collection.
  }
}

/**
 * Whether a complete directory is what its manifest says, for the source
 * whose digest is `digest`: stamped by this code (its code fingerprint),
 * the same digest, kept for later visits or written for `tab`, every file
 * it lists there at its size. Its blob readers when it is, else null;
 * `'other-tab'` for another tab's store.
 */
async function checkedBlobs(folder, manifest, digest, tab, environment, directory) {
  if (manifest === null || manifest.codeFingerprint !== codeFingerprintOf(manifest)) return null;
  if (manifest.key !== digest) return null;
  if (manifest.persist !== true && manifest.tab !== tab) return 'other-tab';
  const sizes = manifest.blobs;
  if (sizes === null || typeof sizes !== 'object' || Array.isArray(sizes)) return null;
  const blobs = new Map();
  for (const [name, size] of Object.entries(sizes)) {
    let file;
    try {
      file = await (await folder.getFileHandle(name)).getFile();
    } catch {
      return null;
    }
    if (file.size !== size) return null;
    if (!pageChecked(manifest)) {
      blobs.set(name, blobReader(file));
      continue;
    }
    const sums = await readChecks(folder, manifest.checks, name, size);
    if (sums === null) return null;
    blobs.set(name, checkedBlob(file, sums, keptLabel(manifest), () => forgetKept(environment, pathOf(directory))));
  }
  return blobs;
}

/**
 * The complete store of a file transcoded before in this browser (in this
 * tab, another one, or an earlier visit), checked against its manifest, or
 * null: its manifest and blobs, and the lock this reader now holds on it. A
 * store kept for one tab only is opened by that tab alone. A directory whose
 * check fails is removed (when nobody else holds it). Null too where the
 * storage gives no answer in time: who asks makes the store then, and says
 * nothing of a kept one (`keptStoreManifest` tells the two apart).
 *
 * @param {Object} identity
 * @param {Object} [environment]
 * @param {{tab?: string}} [options] - `tab`: whose tab asks (`THIS_TAB`)
 * @returns {Promise<{directory: string, manifest: Object, blobs: Map<string, Object>, release: () => void}|null>}
 */
export async function findKeptStore(identity, environment = globalThis, { tab = THIS_TAB } = {}) {
  return (await keptStoresInTime(identity, environment, { tab, first: true }))[0] ?? null;
}

/** Let go of stores: those a question found too late, or one asked about only. */
function letGo(found) {
  for (const { release } of found) release();
}

/**
 * `findKeptStores` for what a person waits for: none where the storage gives
 * no answer in time, and those it names later are let go.
 *
 * @type {typeof findKeptStores}
 */
export function keptStoresInTime(identity, environment = globalThis, options = {}) {
  return askForKept(environment, () => findKeptStores(identity, environment, options), [], letGo);
}

/**
 * @typedef {Object} FoundJournal - A kept journal as it is found
 *   (`findKeptStores`): its ranges, each read through its page checksums, and
 *   what its records say of a folder's objects (`parseKeptJournal`)
 * @property {Array<{key: string, start: number, length: number, read: (offset: number, length: number) => Promise<Uint8Array>}>} ranges
 * @property {Map<string, {size: number|null, validator: string|null}>} objects
 * @property {Set<string>} absent
 * @property {number} confirmed
 * @property {number} bytes
 * @property {number} saves
 */

/**
 * Every complete directory kept under one identity (`findKeptStore`), each
 * checked against its manifest and held (`release` lets it go): a gene
 * index is kept as several directories under its file's identity, one per
 * run of rows (`../kept-column-index.js`). `first`: stop at the first.
 *
 * @param {Object} identity
 * @param {Object} [environment]
 * @param {{tab?: string, first?: boolean}} [options]
 * @returns {Promise<Array<{directory: string, manifest: Object, blobs: Map<string, Object>, journal: FoundJournal|null, release: () => void, discard: () => Promise<void>}>>}
 */
export async function findKeptStores(identity, environment = globalThis, { tab = THIS_TAB, first = false } = {}) {
  const found = [];
  if (identity === null || identity === undefined) return found;
  const parent = await parentDirectory(environment, false);
  if (parent === null) return found;
  const digest = await identityDigest(identity);
  const catalog = keptCatalog(environment);
  const locks = environment.navigator?.locks;
  let records;
  try {
    // Everything kept of this version of the file, in one read; what is filed under this identity among it.
    records = (await catalog.ofFile(await fileFields(identity))).filter(record => record.key === digest && record.path === pathOf(record.id));
  } catch {
    return found;
  }
  const opened = [];
  for (const record of records) {
    const name = record.id;
    let release;
    try {
      release = await holdShared(locks, pathOf(name));
    } catch {
      // This context may hold no lock: nothing more kept can be read here.
      break;
    }
    let blobs = null;
    let journal = null;
    let manifest = null;
    try {
      const folder = await parent.getDirectoryHandle(name);
      // Read under the hold just taken: nothing of the directory is removed meanwhile (`locks.js`).
      const read = await manifestOf(folder);
      manifest = read?.manifest ?? null;
      if (!isJournal(manifest)) {
        blobs = manifest === null ? null : await checkedBlobs(folder, manifest, digest, tab, environment, name);
      } else {
        const checked = await checkedJournal(folder, read, digest, tab, environment, name);
        blobs = checked?.blobs ?? checked;
        journal = checked?.journal ?? null;
      }
    } catch {
      blobs = null;
    }
    if (blobs === 'writing') {
      // Its writer still appends to it (another tab, or a reader leaving):
      // left alone, and found by the next opening.
      release();
      continue;
    }
    if (blobs !== null && blobs !== 'other-tab') {
      opened.push(pathOf(name));
      // A journal's record says what its writer last told of it; one whose writer's tab died says less than its files hold.
      if (journal !== null && (journal.bytes !== record.bytes || journal.saves !== record.saves)) {
        const { bytes, saves } = journal;
        await catalog.update(pathOf(name), kept => ({ ...kept, bytes, saves })).catch(() => {});
      }
      found.push({
        directory: name,
        manifest,
        blobs,
        ...(journal === null ? {} : { journal }),
        release,
        // Remove it (it is damaged): once this reader's lock goes, if nobody else holds it.
        discard: async () => {
          release();
          await new Promise(resolve => setTimeout(resolve, 0));
          await removeIfUnheld(environment, name);
        },
      });
      if (first) break;
      continue;
    }
    release();
    // Another tab's: left alone. Not what its record says (its files gone,
    // damaged, or written by other code): removed if nobody holds it (the
    // lock just let go goes after this task).
    if (blobs === null) {
      await new Promise(resolve => setTimeout(resolve, 0));
      await removeIfUnheld(environment, name);
    }
  }
  // Opened now: what was used least recently makes room first (`room.js`).
  if (opened.length > 0) await catalog.touch(opened).catch(() => {});
  return found;
}

/** Whether files here can be written as a stream: a writable stream (a page) or a synchronous access handle (a worker). */
function canWrite(handle) {
  return typeof handle?.createWritable === 'function' || typeof handle?.createSyncAccessHandle === 'function';
}

/** Per storage: whether this context can write its files (Safari before 26 gives a page neither way); a Map: `utils/storage-wait.js` `budgets`. */
const writableStorages = new Map();

/** Whether this context can write files under `parent` (asked once per storage, with an empty probe file). */
async function writesFiles(environment, parent) {
  const storage = environment.navigator.storage;
  if (writableStorages.has(storage)) return writableStorages.get(storage);
  let writable = false;
  try {
    writable = canWrite(await parent.getFileHandle('.probe', { create: true }));
    await parent.removeEntry('.probe').catch(() => {});
  } catch {
    writable = false;
  }
  writableStorages.set(storage, writable);
  return writable;
}

/**
 * Where a file downloaded whole would be kept: this browser's storage (for
 * later visits when its identity names its version), or memory where this
 * browser gives the page no storage it can write, or no answer. Said before
 * anything is downloaded.
 *
 * @param {Object|null} identity
 * @param {Object} [environment]
 * @returns {Promise<{kept: 'opfs'|'memory', persistent: boolean}>}
 */
export async function keptWhere(identity, environment = globalThis) {
  const inStorage = await askStorage(environment, async () => {
    const parent = await parentDirectory(environment, true);
    return parent !== null && await writesFiles(environment, parent);
  }, false);
  return inStorage ? { kept: 'opfs', persistent: persistsAcrossVisits(identity) } : { kept: 'memory', persistent: false };
}

/**
 * Whether the complete store of a source is kept (`findKeptStores`), as a
 * page asks before it downloads the source whole: its manifest, null, or
 * undefined where the storage gives no answer in time. Holds nothing.
 *
 * @param {Object|null} identity
 * @param {Object} [environment]
 * @returns {Promise<Object|null|undefined>}
 */
export async function keptStoreManifest(identity, environment = globalThis) {
  const found = await askForKept(environment, () => findKeptStores(identity, environment, { first: true }), undefined, letGo);
  if (found === undefined) return undefined;
  letGo(found);
  return found[0]?.manifest ?? null;
}

/**
 * A file this browser downloaded whole before (a host that serves no parts
 * of files) and kept, checked against its manifest, or null; undefined where
 * the storage gives no answer in time. The page holds its directory for the
 * tab's life (`releaseKeptDownload` lets it go).
 *
 * @param {Object|null} identity - The remote file's identity
 * @param {string} name - Its name
 * @param {Object} [environment]
 * @returns {Promise<{file: File, checks: {pageBytes: number, sums: Uint32Array, directory: string}}|null|undefined>}
 *   `checks`: its page checksums, which every read of it is checked
 *   against (a kept download without them is not found)
 */
export async function findKeptDownload(identity, name, environment = globalThis) {
  if (identity === null || identity === undefined) return null;
  return askForKept(environment, () => keptDownload(identity, name, environment), undefined);
}

async function keptDownload(identity, name, environment) {
  const [found] = await findKeptStores(downloadIdentity(identity), environment, { first: true });
  if (found === undefined) return null;
  holdTranscodedStore(found.directory, environment);
  found.release();
  const folder = await (await parentDirectory(environment, false)).getDirectoryHandle(found.directory);
  const stored = await (await folder.getFileHandle(DOWNLOADED)).getFile();
  const sums = await readChecks(folder, found.manifest.checks, DOWNLOADED, stored.size);
  if (sums === null) return null;
  keptDownloads.set(await identityDigest(identity), found.directory);
  return { file: new File([stored], name, { lastModified: stored.lastModified }), checks: { pageBytes: CHECK_PAGE_BYTES, sums, directory: found.directory } };
}

/**
 * Forget a kept copy found damaged (`formats/io/page-checks.js`): its
 * record goes, so no opening finds it again, and its directory once nobody
 * holds it; the file is read again on its next open. From the page or a
 * worker. Never throws.
 *
 * @param {string} directory
 * @param {Object} [environment]
 */
export function forgetKeptCopy(directory, environment = globalThis) {
  return forgetKept(environment, pathOf(directory));
}

/** The directory of each download this page kept, by the digest of its identity. */
const keptDownloads = new Map();

/** The bytes a download gathers in memory before they join the file's Blob, without OPFS. */
const MEMORY_DOWNLOAD_BATCH_BYTES = 16 * 1024 * 1024;

/**
 * Keep a file downloaded whole as it arrives: written to this browser's
 * storage (OPFS, through a writable stream or a synchronous access handle),
 * never gathered in memory, and kept like a transcoded store (for later
 * visits when its identity names its version; `persistsAcrossVisits`).
 * Where this context cannot write that storage (no OPFS, a private window,
 * Safari before 26 on a page, a lock on it refused) its pieces join one Blob a batch at a time,
 * which the browser may keep on disk.
 *
 * When the browser's estimate says the file does not fit, the copies that
 * only spare later work make room for it and it is written; when the
 * browser refuses a write for its quota, the kept directories nobody holds
 * are removed (`room.js` `makeRoom`) and the download stops with
 * `details.freed`, the bytes they took: the caller may download it again
 * (`downloadRemoteFile` does, once). Where the storage gives no answer
 * before the first piece is taken, it is gathered in memory.
 *
 * @param {Object|null} identity - The remote file's identity
 * @param {AsyncIterable<Uint8Array>} pieces - The response body
 * @param {{name: string, url?: string|null, title?: string|null, size?: number|null, environment?: Object}} options -
 *   `url`: where it is downloaded from (its host, never the link, is kept in
 *   the manifest: `keptAbout`); `title`: the name the dataset is opened under; `size`: the bytes the host says it sends,
 *   when it says (room is made for them first)
 * @returns {Promise<{file: File, checks: {pageBytes: number, sums: Uint32Array, directory: string}|null, kept: 'opfs'|'memory', persistent: boolean}>}
 *   `checks`: the page checksums taken as it was written (null in memory)
 */
export async function keepDownload(identity, pieces, { name, url = null, title = null, size = null, environment = globalThis }) {
  const filed = downloadIdentity(identity);
  const persistent = persistsAcrossVisits(filed);
  const began = Date.now();
  let written = 0;
  /** @type {Awaited<ReturnType<typeof downloadPlace>>} */
  let place = null;
  try {
    place = await askStorage(environment, () => downloadPlace(filed, environment), null, late => late?.letGo());
    if (place === null) return { file: await gatherInMemory(pieces, name), checks: null, kept: 'memory', persistent: false };
    const { directory, folder } = place;
    // An estimate that says the file does not fit costs only copies that spare later work; the write is the limit.
    const left = Number.isFinite(size) ? await storageLeft(environment) : null;
    if (left !== null && left < size) await makeRoomByEstimate(environment, size - left);
    const handle = await folder.getFileHandle(DOWNLOADED, { create: true });
    const pageSums = new PageChecksums();
    written = await writeStream(handle, summed(pieces, pageSums), count => { written = count; });
    const stored = await handle.getFile();
    if (stored.size !== written) throw Object.assign(new Error(`${name}: ${formatCountOf(written, 'byte')} arrived, ${formatCountOf(stored.size, 'byte')} were kept.`), { code: 'kept-bytes-differ' });
    const sums = pageSums.finish();
    const checks = await writeChecks(folder, new Map([[DOWNLOADED, sums]]));
    const said = { kind: 'download', whole: true, source: await identityDigest(identity), about: keptAbout({ name, url, title }) };
    const manifest = await keptManifest(said, filed, {
      codeFingerprint: codeFingerprintOf(said),
      persistent,
      tab: THIS_TAB,
      blobs: { [DOWNLOADED]: written },
      checks,
    });
    const manifestSize = await writeManifest(folder, manifest);
    // Its record, with what downloading it took: what downloading it again costs.
    await keptCatalog(environment).complete(recordOf(directory, manifest, { bytes: keptBytesOf(manifest, manifestSize), costMs: Date.now() - began }));
    keptDownloads.set(await identityDigest(identity), directory);
    return {
      file: new File([stored], name, { lastModified: stored.lastModified }),
      checks: { pageBytes: CHECK_PAGE_BYTES, sums, directory },
      kept: 'opfs',
      persistent,
    };
  } catch (error) {
    await place?.letGo();
    if (error?.name !== 'QuotaExceededError') throw error;
    // The browser's real bound: what nobody holds makes room, and the
    // caller may download it again.
    throw quotaError(error, written, { freed: await makeRoom(environment, Number.isFinite(size) ? size : Math.max(1, written)) });
  }
}

/**
 * A directory for a download filed under `filed`, held by the page and said
 * to be under way; `letGo` lets go of it and removes it. Null where nothing
 * is kept in this browser's storage.
 *
 * @param {Object} filed - `downloadIdentity`
 * @param {Object} environment
 * @returns {Promise<{directory: string, folder: FileSystemDirectoryHandle, letGo: () => Promise<void>}|null>}
 */
async function downloadPlace(filed, environment) {
  const parent = await parentDirectory(environment, true);
  if (parent === null || !(await writesFiles(environment, parent))) return null;
  const directory = await directoryFor(filed);
  const held = holdShared(environment.navigator?.locks, pathOf(directory));
  heldByPage.set(directory, held);
  try {
    await held;
  } catch {
    // A directory this context may not lock is not kept in its storage.
    heldByPage.delete(directory);
    return null;
  }
  const letGo = async () => {
    heldByPage.delete(directory);
    (await held)();
    await removeDirectory(environment, directory);
  };
  try {
    await keptCatalog(environment).begin({ path: pathOf(directory) });
    return { directory, folder: await parent.getDirectoryHandle(directory, { create: true }), letGo };
  } catch (error) {
    await letGo();
    throw error;
  }
}

/**
 * Remove a kept download once nothing needs it (the store transcoded from
 * it is kept on its own). Never throws.
 *
 * @param {Object|null} identity
 * @param {Object} [environment]
 */
export async function releaseKeptDownload(identity, environment = globalThis) {
  const key = await identityDigest(identity ?? null);
  const directory = keptDownloads.get(key);
  if (directory === undefined) return;
  keptDownloads.delete(key);
  await letGoOfHold(directory);
  // Held by another tab: left for when room is made.
  await removeIfUnheld(environment, directory);
}

/** The pieces as they pass, their page checksums taken on the way. */
async function* summed(pieces, sums) {
  for await (const piece of pieces) {
    sums.add(piece);
    yield piece;
  }
}

/**
 * Write a stream of pieces to one file: a writable stream (a page;
 * `utils/file-writable.js` writes exactly each piece's bytes in every
 * engine, whatever buffer the piece is a view of) or a synchronous access
 * handle (a worker). `onWritten(bytes)` hears how much is written so far.
 */
async function writeStream(handle, pieces, onWritten) {
  let written = 0;
  if (typeof handle.createWritable === 'function') {
    const writable = await openFileWritable(handle);
    try {
      for await (const piece of pieces) {
        await writable.write(piece);
        written += piece.byteLength;
        onWritten(written);
      }
      await writable.close();
    } catch (error) {
      await writable.abort(error).catch(() => {});
      throw error;
    }
    return written;
  }
  const access = await openSyncAccess(handle);
  try {
    for await (const piece of pieces) {
      writeAt(access, piece, written);
      written += piece.byteLength;
      onWritten(written);
    }
    // The file holds what was written (`formats/io/sync-access.js`: a
    // private window's storage may keep less than it reports).
    requireHeld(access, written);
    access.truncate(written);
    access.flush();
  } finally {
    access.close();
  }
  return written;
}

async function gatherInMemory(pieces, name) {
  let blob = new Blob([]);
  let batch = [];
  let batchBytes = 0;
  for await (const piece of pieces) {
    batch.push(piece);
    batchBytes += piece.byteLength;
    if (batchBytes >= MEMORY_DOWNLOAD_BATCH_BYTES) {
      blob = new Blob([blob, ...batch]);
      batch = [];
      batchBytes = 0;
    }
  }
  return new File([blob, ...batch], name);
}

/**
 * @typedef {Object} Region
 * @property {string} store - The blob it is in (`file`: the source file itself)
 * @property {number} offset
 * @property {number} byteLength
 */

/**
 * Reads a region back as bytes (`TranscodeSpace.read`): how a transcode
 * reaches what the parse left in place.
 * @typedef {(region: Region) => Promise<Uint8Array>} RegionReader
 */

/**
 * @typedef {Object} TranscodeSpace
 * @property {'opfs'|'memory'} kind
 * @property {string|null} directory
 * @property {boolean} persistent - Kept for later visits once complete
 *   (`persistsAcrossVisits`), else for the tab's life
 * @property {import('../../../formats/rds/parse.js').RdsSink} sink - Where
 *   the parser writes kept payloads (each its own blob)
 * @property {(bytes: Uint8Array) => Promise<Region>} put - Keep derived bytes
 * @property {RegionReader} read - Read a region back
 * @property {(manifest: Object, used: Set<string>) => Promise<Map<string, Object>>} finish -
 *   Delete the blobs not in `used`, write the manifest last (OPFS: with the
 *   identity's digest, the code fingerprint, whether it is kept for later
 *   visits and every blob's size), and the blob readers by name
 * @property {() => Promise<void>} discard - Remove everything written (the
 *   reader's lock goes with the worker; a complete store stays held)
 * @property {() => void} release - Let go of the writer's lock on a complete
 *   store that is not read from here (a kept gene index: whoever opens it
 *   later holds it then, and the page holds it for its tab's life)
 */

/**
 * Open a space for one pass.
 *
 * @param {Object|null} identity - The source file's identity (`byte-source.js`)
 * @param {{environment?: Object, memory?: boolean, onDirectory?: ((directory: string) => void)|null, tab?: string, optional?: boolean, inTime?: boolean}} [options]
 *   `memory`: keep everything in memory (tests, and where OPFS is absent);
 *   `onDirectory(name)`: told the directory's name before anything is
 *   written to it; `tab`: the tab a store kept for one tab only belongs to
 *   (`THIS_TAB`); `optional`: a copy kept only to spare later work (a gene
 *   index run), which makes room only from copies as cheap to make again
 *   (`OPTIONAL_COPY_RANK`), never from a converted store or a download;
 *   `inTime`: a person waits for the pass, which ends where the storage
 *   gives no answer in time to the opening of a file (`isSilentStorage`)
 * @returns {Promise<TranscodeSpace>}
 */
export async function openTranscodeSpace(identity, { environment = globalThis, memory = false, onDirectory = null, tab = THIS_TAB, optional = false, inTime = false } = {}) {
  const parent = memory ? null : await parentDirectory(environment, true);
  if (parent !== null) {
    try {
      return await opfsSpace(parent, identity, environment, onDirectory, tab, optional ? OPTIONAL_COPY_RANK : Infinity, inTime);
    } catch (error) {
      if (error?.kind === 'UNSUPPORTED') throw error;
      // No synchronous access handles here: the store is kept in memory.
    }
  }
  return memorySpace();
}

/**
 * `openTranscodeSpace` for a pass a person waits for: in memory where the
 * storage gives no answer in time, and a directory it opens later is
 * discarded. A storage that falls silent during the pass ends it
 * (`session.js` `passKept` makes it again, in memory).
 *
 * @type {typeof openTranscodeSpace}
 */
export async function transcodeSpaceInTime(identity, options = {}) {
  if (options.memory === true) return memorySpace();
  const space = await askStorage(options.environment ?? globalThis, () => openTranscodeSpace(identity, { ...options, inTime: true }), null, late => late.discard());
  return space ?? memorySpace();
}

function memorySpace() {
  const blobs = new Map();
  let next = 0;
  const space = {
    kind: 'memory',
    directory: null,
    persistent: false,
    sink: {
      open() {
        // Each piece is copied once, into a Blob; the payload's Blob is made
        // of those, not a second copy.
        const parts = [];
        return {
          write: view => {
            parts.push(new Blob([view]));
          },
          close: () => {
            const name = `p${next++}`;
            const blob = new Blob(parts);
            blobs.set(name, blob);
            return { store: name, offset: 0, byteLength: blob.size };
          },
        };
      },
      release(region) {
        blobs.delete(region.store);
      },
    },
    async put(bytes) {
      const name = `m${next++}`;
      blobs.set(name, new Blob([bytes]));
      return { store: name, offset: 0, byteLength: bytes.length };
    },
    async read(region) {
      const blob = blobs.get(region.store);
      if (blob === undefined) throw Object.assign(new Error(`The kept bytes '${region.store}' are missing.`), { code: 'kept-bytes-missing' });
      return blobBytes(blob, region.offset, region.offset + region.byteLength);
    },
    async finish(_manifest, used) {
      const readers = new Map();
      for (const [name, blob] of [...blobs]) {
        if (used.has(name)) readers.set(name, blobReader(blob));
        else blobs.delete(name);
      }
      return readers;
    },
    async discard() {
      blobs.clear();
    },
    release() {},
    /** The Blobs `finish` kept, by name: what another worker of the page opens without a copy (`handedStore`). */
    blobs: () => new Map(blobs),
  };
  return space;
}

/**
 * @typedef {Object} HandedStore - A store converted in memory, as one reader
 *   worker of the page hands it to another (`handedStore`)
 * @property {string} key - The digest of the identity of the file it is of (`identityDigest`)
 * @property {Object} manifest - What a kept directory's manifest says of its objects (`whole`, `objects`)
 * @property {Map<string, Blob>} blobs - Its bytes, which cross a `postMessage` without a copy
 */

/**
 * The store a pass converted in memory (no storage here: `memorySpace`), to
 * hand to another reader worker of the page. A catalog's listing reads a
 * file that cannot be read in parts whole to count it; where nothing is
 * kept in the storage, the opening that follows takes this instead of
 * reading the file again (`anndata-reader-client.js`), as it finds the
 * directory a listing kept where the storage is.
 *
 * @param {Object} space - A memory space, its pass complete (`finish`)
 * @param {Object} identity - The file's identity
 * @param {Object} manifest - The pass's manifest (`whole`, `objects`)
 * @returns {Promise<HandedStore>}
 */
export async function handedStore(space, identity, manifest) {
  return { key: await identityDigest(identity), manifest, blobs: space.blobs() };
}

/**
 * The store of the file `identity` names among those handed to this pass
 * (`handedStore`), as `findKeptStore` gives a kept one (`directory` null:
 * it is in memory), or null.
 *
 * @param {HandedStore[]} handed
 * @param {Object|null} identity
 * @returns {Promise<{directory: null, manifest: Object, blobs: Map<string, Object>}|null>}
 */
export async function takeHandedStore(handed, identity) {
  if (handed.length === 0 || identity === null || identity === undefined) return null;
  const key = await identityDigest(identity);
  const found = handed.find(store => store.key === key);
  if (found === undefined) return null;
  return { directory: null, manifest: found.manifest, blobs: new Map([...found.blobs].map(([name, blob]) => [name, blobReader(blob)])) };
}

async function opfsSpace(parent, identity, environment, onDirectory, tab, upTo, inTime) {
  const locks = environment.navigator?.locks;
  const catalog = keptCatalog(environment);
  const directory = await directoryFor(identity);
  const release = await holdShared(locks, pathOf(directory));
  const began = Date.now();
  onDirectory?.(directory);
  let folder;
  let derived;
  try {
    // The intent before the first byte: a tab that dies from here on leaves a directory a sweep can settle.
    await catalog.begin({ path: pathOf(directory), gives: upTo === OPTIONAL_COPY_RANK });
    folder = await parent.getDirectoryHandle(directory, { create: true });
    const derivedHandle = await folder.getFileHandle(DERIVED, { create: true });
    if (typeof derivedHandle.createSyncAccessHandle !== 'function') throw new ContractError('sync-access-unavailable', 'No synchronous access handles.');
    derived = await openSyncAccess(derivedHandle);
  } catch (error) {
    release();
    await removeDirectory(environment, directory);
    throw error;
  }
  // What the browser says is left when the pass starts, less what the pass
  // has written since (the estimate itself lags behind writes).
  let left = await storageLeft(environment);
  let written = 0;
  let derivedEnd = 0;
  let next = 0;
  const open = new Set([derived]);
  const files = [];
  // Each blob's page checksums, taken as it is written (in order).
  const sums = new Map([[DERIVED, new PageChecksums()]]);
  const fits = bytes => left === null || written + bytes <= left;
  /**
   * What the storage answers `question`, the opening of a file: a browser may
   * give no answer to one, with nothing else wrong. A pass a person waits for
   * waits for it as for every question of what they asked (`askStorage`), and
   * ends without it; `late` lets go of an answer that comes after that.
   */
  const answered = async (question, late = null) => {
    if (!inTime) return question();
    const answer = await askStorage(environment, question, UNANSWERED, late);
    if (answer === UNANSWERED) throw silentStorage();
    return answer;
  };
  /**
   * Room for `bytes` more when the estimate says they do not fit: the
   * copies that only spare later work make it (`room.js`), and the write is
   * made whatever the estimate still says; a write the browser refuses is
   * the limit (`quotaError`), for which the pass is run once more after
   * room is made in full order (`session.js`).
   */
  const ensureRoom = async bytes => {
    if (fits(bytes)) return;
    left += await makeRoomByEstimate(environment, written + bytes - left, { upTo });
  };
  const charge = bytes => {
    written += bytes;
  };
  const space = {
    kind: 'opfs',
    directory,
    persistent: persistsAcrossVisits(identity),
    sink: {
      async open(byteLength) {
        // A payload whose length is known makes room for itself before
        // anything of it is written, and is refused when room cannot be
        // made; what is written is counted as it is.
        if (Number.isFinite(byteLength)) await ensureRoom(byteLength);
        const name = `p${next++}.bin`;
        let handle;
        try {
          handle = await answered(async () => openSyncAccess(await folder.getFileHandle(name, { create: true })), late => late.close());
        } catch (error) {
          throw quotaError(error, written);
        }
        open.add(handle);
        files.push(name);
        const pageSums = new PageChecksums();
        sums.set(name, pageSums);
        let at = 0;
        return {
          write: view => {
            charge(view.length);
            try {
              writeAt(handle, view, at);
            } catch (error) {
              throw quotaError(error, written);
            }
            pageSums.add(view);
            at += view.length;
          },
          close: () => {
            // The payload is all in its file (`formats/io/sync-access.js`:
            // a private window's storage may keep less than it reports).
            try {
              requireHeld(handle, at);
            } catch (error) {
              throw quotaError(error, written);
            }
            handle.flush();
            handle.close();
            open.delete(handle);
            return { store: name, offset: 0, byteLength: at };
          },
        };
      },
      async release(region) {
        const at = files.indexOf(region.store);
        if (at < 0) return;
        files.splice(at, 1);
        sums.delete(region.store);
        written -= region.byteLength;
        await folder.removeEntry(region.store).catch(() => {});
      },
    },
    async put(bytes) {
      await ensureRoom(bytes.length);
      charge(bytes.length);
      const offset = derivedEnd;
      try {
        writeWhole(derived, bytes, offset);
      } catch (error) {
        throw quotaError(error, written);
      }
      sums.get(DERIVED).add(bytes);
      derivedEnd += bytes.length;
      return { store: DERIVED, offset, byteLength: bytes.length };
    },
    async read(region) {
      if (region.store === DERIVED && open.has(derived)) {
        return readWhole(derived, allocateTypedArray(Uint8Array, region.byteLength, 'Converted bytes'), region.offset);
      }
      const file = await answered(async () => (await folder.getFileHandle(region.store)).getFile());
      return blobBytes(file, region.offset, region.offset + region.byteLength);
    },
    async finish(manifest, used) {
      for (const handle of open) {
        handle.flush();
        handle.close();
      }
      open.clear();
      const readers = new Map();
      const sizes = {};
      const kept = new Map();
      const checked = pageChecked(manifest);
      for (const name of [DERIVED, ...files]) {
        if (!used.has(name)) {
          await folder.removeEntry(name).catch(() => {});
          continue;
        }
        const file = await answered(async () => (await folder.getFileHandle(name)).getFile());
        sizes[name] = file.size;
        if (!checked) {
          readers.set(name, blobReader(file));
          continue;
        }
        const table = sums.get(name).finish();
        kept.set(name, table);
        readers.set(name, checkedBlob(file, table, keptLabel(manifest), () => forgetKept(environment, pathOf(directory))));
      }
      let checks;
      try {
        checks = checked ? await writeChecks(folder, kept, answered) : undefined;
      } catch (error) {
        throw quotaError(error, written);
      }
      // Last: the manifest makes the directory complete, and its record says so to every question about what is kept.
      const whole = await keptManifest(manifest, identity, {
        codeFingerprint: codeFingerprintOf(manifest),
        persistent: space.persistent,
        tab,
        blobs: sizes,
        checks,
      });
      try {
        const manifestSize = await writeManifest(folder, whole, answered);
        // With what the pass took from its first byte: what making it again costs.
        await catalog.complete(recordOf(directory, whole, { bytes: keptBytesOf(whole, manifestSize), costMs: Date.now() - began }));
      } catch (error) {
        throw quotaError(error, written);
      }
      return readers;
    },
    async discard() {
      for (const handle of open) {
        try {
          handle.close();
        } catch {
          // Closed already.
        }
      }
      open.clear();
      const removed = () => removeDirectory(environment, directory);
      await (inTime ? askStorage(environment, removed, undefined) : removed());
      release();
    },
    release() {
      release();
    },
  };
  return space;
}

// ---------------------------------------------------------------------------
// Kept journals: bytes kept as they arrive (`data/kept/kept-parts.js`)
// ---------------------------------------------------------------------------

/**
 * A kept journal's records and bytes, checked against its manifest (as
 * `checkedBlobs` checks a directory's), each range readable only through its
 * page checksums (a damaged page forgets the directory: its manifest goes),
 * or null when it is not what its manifest says; `'other-tab'` for another
 * tab's, `'writing'` while its writer writes it (its records still grow).
 */
async function checkedJournal(folder, { manifest, size }, digest, tab, environment, name) {
  if (manifest.codeFingerprint !== codeFingerprintOf(manifest) || manifest.key !== digest) return null;
  if (manifest.persist !== true && manifest.tab !== tab) return 'other-tab';
  // Its writer holds its writing lock (exclusive) for as long as it writes: its records still grow.
  if (await isHeld(environment.navigator?.locks, writingLock(pathOf(name)))) return 'writing';
  let records;
  let data;
  try {
    // Its records before its bytes: a record names only bytes written before it.
    records = await wholeBytes(await (await folder.getFileHandle(JOURNAL)).getFile());
    data = await (await folder.getFileHandle(DERIVED)).getFile();
  } catch {
    return null;
  }
  const journal = parseKeptJournal(records, data.size);
  const raw = blobReader(data);
  const label = keptLabel(manifest);
  const onDamage = () => forgetKept(environment, pathOf(name));
  const ranges = journal.ranges.map(range => ({
    key: range.key,
    start: range.start,
    length: range.length,
    read: checkedRead((offset, length) => raw.read(range.offset + offset, length), { size: range.length, sums: range.sums, label, onDamage }),
  }));
  return {
    blobs: new Map([[DERIVED, raw]]),
    journal: { ranges, objects: journal.objects, absent: journal.absent, confirmed: journal.confirmed, ...journalSizesOf(manifest, journal, keptBytesOf(manifest, size, records.length + data.size)) },
  };
}

/**
 * What a journal takes (`bytes`: `keptBytesOf`) and what it spares the
 * next opening (`saves`: every byte its ranges hold, those confirmed only
 * when its source needs confirming).
 */
function journalSizesOf(manifest, journal, bytes) {
  const ranges = manifest.confirms === true ? journal.ranges.slice(0, journal.confirmed) : journal.ranges;
  return { bytes, saves: ranges.reduce((sum, range) => sum + range.length, 0) };
}

/**
 * A kept journal's sizes (`journalSizesOf`) read from its files: what a
 * journal the catalog does not know is adopted with (`manifestSize`: its
 * manifest's file). Its manifest alone when its records cannot be read.
 */
async function journalSizes(folder, manifest, manifestSize) {
  try {
    const records = await (await folder.getFileHandle(JOURNAL)).getFile();
    const data = await (await folder.getFileHandle(DERIVED)).getFile();
    const journal = parseKeptJournal(await wholeBytes(records), data.size);
    return journalSizesOf(manifest, journal, keptBytesOf(manifest, manifestSize, records.size + data.size));
  } catch {
    return { bytes: keptBytesOf(manifest, manifestSize), saves: 0 };
  }
}

/**
 * @typedef {Object} KeptJournal - Bytes kept as they arrive: each piece
 *   appended to `d.bin`, then its record appended to `j.bin`
 * @property {string} directory
 * @property {(key: string, start: number, bytes: Uint8Array) => Promise<number>} appendRange - Keep a
 *   piece of an object's bytes; where they are in `d.bin`
 * @property {(key: string, info: {size?: number|null, validator?: string|null}) => Promise<void>} appendObject -
 *   Record what an object's host said of it
 * @property {(key: string) => Promise<void>} appendAbsent - Record an object of a folder its
 *   host answered as absent
 * @property {() => Promise<void>} appendConfirmed - Every range recorded so
 *   far is confirmed (a source whose reads name no version: its provider
 *   confirmed the version still holds)
 * @property {(offset: number, length: number) => Uint8Array} read - Bytes of `d.bin` written here
 * @property {() => void} flush - Ask the disk to hold what is written (a page hidden or left)
 * @property {() => Promise<void>} close - Stop writing for good: its files and its writing lock go (its
 *   records are whole), and another reader may read it from then on; it is never appended to again.
 *   Resolves once its record in the catalog says what it holds
 * @property {() => Promise<{read: (offset: number, length: number) => Promise<Uint8Array>}>} reader - Once
 *   closed, its bytes read from its file
 * @property {() => Promise<void>} discard - Remove it
 * @property {() => void} release - Let the writer's hold on the directory go
 */

/**
 * Open a kept journal for `identity`: a directory of the kept-store
 * machinery whose manifest is written **first**, so it is kept from its
 * first byte on, and whose contents are its records (`j.bin`): each piece of
 * bytes kept is appended to `d.bin` through a synchronous access handle
 * (the write is the operating system's once it returns: a tab closed, a
 * worker ended or a browser that crashes a moment later loses nothing
 * written), then its record, framed by its length and CRC-32, with the
 * piece's page checksums. Whoever opens it later (`findKeptStores`) reads
 * its records as far as they are whole and check, so a browser or machine
 * that stops loses at most the piece being written. The writer holds the
 * directory (shared, as every user does) and its writing lock (exclusive)
 * until it closes; another reader reads it only once that lock is free.
 * Its record in the catalog is written with its manifest and follows its
 * writes (whoever finds a journal whose writer's tab died before its last
 * update corrects it from its files: `findKeptStores`).
 * An optional copy: it makes room only from copies as cheap to make again
 * (`OPTIONAL_COPY_RANK`). Null where this context keeps nothing across
 * visits (no OPFS, no catalog that lasts, no synchronous access handles, a
 * lock refused, a storage failure).
 *
 * @param {Object} identity - What it is filed under
 * @param {{environment?: Object, tab?: string, manifest?: Object, merges?: string[]}} [options] - `manifest`: what it
 *   says of itself besides what every kept directory's says (`kind`, `source`, `about`, …); `merges`: the
 *   kept directories whose bytes it is given (journals merged into it): what fetching those took is what
 *   fetching its own again costs
 * @returns {Promise<KeptJournal|null>}
 */
export async function openKeptJournal(identity, { environment = globalThis, tab = THIS_TAB, manifest = {}, merges = [] } = {}) {
  const parent = await parentDirectory(environment, true);
  if (parent === null) return null;
  const locks = environment.navigator?.locks;
  const catalog = keptCatalog(environment);
  let release = () => {};
  let releaseWriting = () => {};
  let directory = null;
  let data = null;
  let records = null;
  let dataHandle = null;
  let whole = null;
  /** The bytes its manifest's file takes. */
  let manifestSize = 0;
  /** What the bytes copied into it took to fetch, where their journals' records say. */
  let mergedMs = null;
  const persistent = persistsAcrossVisits(identity);
  try {
    for (const merged of merges) {
      const ms = (await catalog.byPath(pathOf(merged)))?.cost?.ms;
      if (Number.isFinite(ms)) mergedMs = (mergedMs ?? 0) + ms;
    }
    directory = await directoryFor(identity);
    release = await holdShared(locks, pathOf(directory));
    releaseWriting = await holdLock(locks, writingLock(pathOf(directory)), { mode: 'exclusive' });
    await catalog.begin({ path: pathOf(directory), gives: true });
    const folder = await parent.getDirectoryHandle(directory, { create: true });
    dataHandle = await folder.getFileHandle(DERIVED, { create: true });
    const recordHandle = await folder.getFileHandle(JOURNAL, { create: true });
    if (typeof dataHandle.createSyncAccessHandle !== 'function') throw new ContractError('sync-access-unavailable', 'No synchronous access handles.');
    data = await openSyncAccess(dataHandle);
    records = await openSyncAccess(recordHandle);
    // First: the manifest keeps the directory; what it holds is what its records say.
    whole = await keptManifest(journalSaid(manifest), identity, {
      codeFingerprint: codeFingerprintOf(manifest),
      persistent,
      tab,
    });
    manifestSize = await writeManifest(folder, whole);
    await catalog.complete(recordOf(directory, whole, { bytes: keptBytesOf(whole, manifestSize), saves: 0 }));
  } catch {
    for (const handle of [data, records]) {
      try {
        handle?.close();
      } catch {
        // Closed already.
      }
    }
    releaseWriting();
    release();
    if (directory !== null) await removeDirectory(environment, directory);
    return null;
  }
  // What the browser says is left now, less what is written since (the estimate lags behind writes).
  let left = await storageLeft(environment);
  let written = 0;
  let dataEnd = 0;
  let recordEnd = 0;
  let open = true;
  /** The bytes its ranges hold, and those a confirmation follows. */
  let rangeBytes = 0;
  let confirmedBytes = 0;
  /** When its first and its last piece arrived: what its bytes took to come, so what fetching them again costs. */
  let firstAt = null;
  let lastAt = null;
  const fits = bytes => left === null || written + bytes <= left;
  /** Room when the estimate says `bytes` more do not fit: from copies as cheap to make again; the write is the limit (`quotaError`). */
  const ensureRoom = async bytes => {
    if (fits(bytes)) return;
    left += await makeRoomByEstimate(environment, written + bytes - left, { upTo: OPTIONAL_COPY_RANK });
  };
  const append = async record => {
    if (!open) throw Object.assign(new Error('The kept journal is closed.'), { code: 'kept-journal-closed' });
    await ensureRoom(record.length);
    try {
      writeWhole(records, record, recordEnd);
    } catch (error) {
      throw quotaError(error, written);
    }
    recordEnd += record.length;
    written += record.length;
  };
  const closeHandles = () => {
    if (!open) return;
    open = false;
    for (const handle of [data, records]) {
      try {
        handle.flush();
        handle.close();
      } catch {
        // Closed already.
      }
    }
  };
  /** Its record says what it holds now. Never throws. */
  const recordSizes = () => {
    const bytes = keptBytesOf(whole, manifestSize, dataEnd + recordEnd);
    const saves = whole.confirms === true ? confirmedBytes : rangeBytes;
    // What its bytes took to arrive: the span of its own writes, or of the journals merged into it.
    const ms = merges.length > 0 ? mergedMs : firstAt === null ? null : lastAt - firstAt;
    return catalog.update(pathOf(directory), kept => ({ ...kept, bytes, saves, cost: { ms } })).then(() => {}, () => {});
  };
  /**
   * Its record follows its writes: one update under way and, when more was
   * written meanwhile, one more after it, however many pieces arrive. So
   * what is listed of a journal still written is what it holds, and a tab
   * that dies leaves a record no more than one update behind its files.
   */
  let recording = null;
  let recordAgain = false;
  const recordSoon = () => {
    if (recording !== null) {
      recordAgain = true;
      return;
    }
    recording = recordSizes().then(() => {
      recording = null;
      if (recordAgain) {
        recordAgain = false;
        recordSoon();
      }
    });
  };
  /** Its record says what it holds once every update asked for was made. */
  const recorded = async () => {
    while (recording !== null) await recording;
    await recordSizes();
  };
  return {
    directory,
    async appendRange(key, start, bytes) {
      if (!open) throw Object.assign(new Error('The kept journal is closed.'), { code: 'kept-journal-closed' });
      const offset = dataEnd;
      const record = rangeRecord(key, start, offset, bytes);
      await ensureRoom(bytes.length + record.length);
      try {
        // Its bytes are in the file before a record names them.
        writeWhole(data, bytes, offset);
      } catch (error) {
        throw quotaError(error, written);
      }
      dataEnd += bytes.length;
      written += bytes.length;
      // After its bytes: a record names only bytes written.
      await append(record);
      rangeBytes += bytes.length;
      lastAt = Date.now();
      firstAt ??= lastAt;
      recordSoon();
      return offset;
    },
    appendObject: (key, info) => append(objectRecord(key, info)),
    async appendConfirmed() {
      await append(confirmedRecord());
      confirmedBytes = rangeBytes;
      recordSoon();
    },
    appendAbsent: key => append(absentRecord(key)),
    read(offset, length) {
      return readWhole(data, allocateTypedArray(Uint8Array, length, 'Kept bytes'), offset);
    },
    flush() {
      if (!open) return;
      data.flush();
      records.flush();
    },
    close() {
      closeHandles();
      releaseWriting();
      return recorded();
    },
    async reader() {
      // Closed: its bytes no longer change, so a File of them stays readable.
      return blobReader(await dataHandle.getFile());
    },
    async discard() {
      closeHandles();
      releaseWriting();
      release();
      await removeDirectory(environment, directory);
    },
    release() {
      release();
    },
  };
}
