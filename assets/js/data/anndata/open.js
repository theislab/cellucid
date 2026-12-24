/**
 * Opening the store behind one dataset, whatever file it arrived as: the one
 * entry is `openDatasetStore()`. Its source is one file (a local `File` or a
 * remote file, in any single-file format: an `.h5ad`, a `.zarr.zip`, an
 * `.rds`, …), a picked folder or remote files that make one dataset
 * (`{files, rootName}`), or a store folder on a web host. What it is is
 * decided here, from content where the content is at hand (a file's first
 * bytes, a folder's marker files) and from its name otherwise
 * (`data/input-formats.js`); the caller's expectation (a server's `kind`, a
 * catalog's path) stands in for a name.
 *
 * Then, by the format's container and access:
 *
 * - an HDF5 file opens through `formats/hdf5`, a Zarr store (a picked
 *   folder, a `.zarr.zip`, a folder on a web host) through `formats/zarr`;
 *   a layout view (`views/`) presents a root it recognizes as AnnData,
 *   every array read in place; a root none recognizes is AnnData as stored.
 *   An HDF5 file's arrays of one chunk too large to keep decoded are read
 *   once, as a single-stream format is, and the rest of the file in place
 *   (`transcode/large-chunks.js`);
 * - a single-stream format is transcoded (`transcode/`) into an AnnData
 *   Zarr store, which the Zarr reader then opens.
 *
 * Every byte goes through one byte reader per file (`formats/io`), which
 * reports what it fetches, or through a Zarr store's own requests; either
 * way the link to the store is measured as it is read
 * (`formats/io/link.js`), and the reader shapes its strategies by it. A
 * picked folder is the exception: it is this machine's disk, read as a local
 * file is assumed to be, and its per-file reads are not measured.
 *
 * Errors the person who opened the file can act on are explained here, once,
 * for every format: a web page in place of data (a link's sign-in or preview
 * page, a page saved under a data file's name), a file that is not what it
 * claims, a damaged one, and a feature the browser cannot read (a
 * compression filter, a codec), each with what to do instead.
 *
 * @module data/anndata/open
 */

import { LOCAL_POLICY, REMOTE_POLICY, blobByteSource, httpByteSource, looksLikeWebPage, readFileRange, unreadableFile } from '../../formats/io/byte-source.js';
import { isRefusedFileRead } from '../../formats/io/refused-reads.js';
import { wholeBytes } from '../../formats/io/whole-bytes.js';
import { createByteReader } from '../../formats/io/byte-reader.js';
import { equivalentS3Urls } from '../../formats/io/s3.js';
import { forgetFileInMemory, forgetOtherVersionsInMemory, rangeCacheAddress, rangeCacheKey, withRangeCache } from '../../formats/io/range-cache.js';
import { keptPartsOf, withKeptParts, confirmFileVersion } from '../kept/kept-parts.js';
import { LinkMeter } from '../../formats/io/link.js';
import { realmHosts } from '../../formats/io/hosts.js';
import { DecodedBudget } from '../../formats/io/decoded-budget.js';
import { Hdf5FormatError, Hdf5UnsupportedError, openHdf5 } from '../../formats/hdf5/index.js';
import {
  ZarrFormatError,
  ZarrIncompleteError,
  ZarrNotServedError,
  ZarrUnsupportedError,
  directoryStore,
  folderFilesAfter,
  httpStore,
  openZarr,
  zipStore,
} from '../../formats/zarr/index.js';
import { storeFoldersOf } from '../../formats/zarr/stores/common.js';
import { ZipFormatError, ZipUnsupportedError, openZipArchive } from '../../formats/zip/index.js';
import { entryMap } from '../../formats/zip/archive.js';
import { isGroup } from '../../formats/store.js';
import {
  SIGNATURE_BYTES,
  fileFormatOfName,
  folderFormatOfName,
  folderFormatOfPaths,
  INPUT_FORMATS,
  inputFormat,
  isInputFormatId,
  layoutOfHead,
  namesFormatArchive,
  openableNamesText,
  filesBeside,
  sampleFilesOf,
  stepBeforeOpeningAny,
  isFolderMarkerName,
} from '../input-formats.js';
import { ANNDATA_OPENING_PATHS, AnnDataFormatError, H5AD_FORMAT, ZARR_FORMAT, attributeValue } from './elements.js';
import { LAYOUT_VIEWS } from './views/index.js';
import { matrixFilesOf } from './views/folder-files.js';
import { chunkAbsence } from './chunk-absence.js';
import { MissingParts } from './missing-parts.js';
import { withFeatureTables } from './views/feature-tables.js';
import { isOfSlide } from './views/tenx-h5.js';
import { chosenDroplets } from './droplet-choice.js';
import { storedDroplets } from './droplets.js';
import { currentLayoutView } from './older-layouts.js';
import { matrixMarketDropletsOf } from './transcode/matrix-market-droplets.js';
import { areHere, chooseSample } from './folder-samples.js';
import { LayoutRefusal } from './views/refusal.js';
import { TRANSCODERS } from './transcode/index.js';
import { rawDropletsBeside } from '../raw-droplets-files.js';
import { keepLargeChunks } from './transcode/large-chunks.js';
import { openedStore, storeSampleSource, transcodeStoreSamples } from './transcode/store-samples.js';
import { lookAtSamples } from './transcode/samples-look.js';
import { sheetsBeside, sheetsOf } from './transcode/sample-sheet.js';
import { groupWithArrays } from './views/view-nodes.js';
import { THIS_TAB, findKeptDownload, forgetKeptCopy, forgetOtherVersions, keepDownload } from './transcode/space.js';
import { decompressed } from '../../formats/rds/stream.js';
import { RdsFormatError, RdsUnsupportedError } from '../../formats/rds/errors.js';
import { ParquetFormatError, ParquetUnsupportedError } from '../../formats/parquet/errors.js';
import { storeIdentityOf } from '../sources/store-identity.js';
import { formatCountOf, formatNames } from '../../utils/format-units.js';
import { throwIfAborted } from '../../utils/abort.js';
import { ContractError } from '../../utils/errors.js';
/** Whether a source is a remote file `{url, size, ...}` rather than a `File`. */
function isRemoteFile(file) {
  return file !== null && typeof file === 'object' && typeof file.url === 'string' &&
    !(typeof Blob !== 'undefined' && file instanceof Blob);
}

/**
 * The byte reader of one file: a local `File`/`Blob`, or a remote file
 * `{url, size, name, identity, etag?, head?, access?, downloaded?}` (`etag`:
 * the version a viewer host states in its dataset list), whose `head`
 * (`{bytes, etag, ms}`, read beside the probe of its size:
 * `describeRemoteFile`) is its first read. A remote file its host serves
 * only whole is read from its `downloaded` copy (kept in this browser:
 * `downloadRemoteFile`), under the remote file's identity, so what is kept
 * of it is found again without downloading it.
 * A file behind a sign-in or an expiring link names its access
 * (`{provider, ref}`), which `sourceAccess` turns into the byte source's
 * `access`; its `url` is then its display link.
 *
 * What a remote file's reads fetch is kept in this browser under its
 * version (`data/kept/kept-parts.js`), and read from there by a later
 * reader of the same version, unless `keeping` is null: a file a
 * transcoder reads whole, whose converted store is what is kept of it.
 * `keeping`: where (`environment`, `tab`) and who hears of each directory
 * kept (`onStore`).
 */
function readerOf(file, options = {}) {
  const reader = newReaderOf(file, options);
  options.reading?.push(reader);
  return reader;
}

function newReaderOf(file, { onTransfer = null, sourceAccess = null, keeping = null, resumed = null }) {
  if (typeof Blob !== 'undefined' && file instanceof Blob) {
    return createByteReader(blobByteSource(file, { again: CHOOSE_AGAIN }));
  }
  // A copy kept in this browser: of a remote file read whole, or of a
  // compressed copy decompressed there (`decompressedCopyOf`).
  if (file !== null && typeof file === 'object' && typeof Blob !== 'undefined' && file.downloaded instanceof Blob) {
    const checks = file.downloadedChecks ?? null;
    return createByteReader(blobByteSource(file.downloaded, {
      name: file.name,
      identity: file.identity ?? null,
      // Every read of the kept copy is checked; a damaged one is forgotten,
      // so the next open downloads the file again.
      checks: checks === null ? null : { ...checks, onDamage: () => forgetKeptCopy(checks.directory) },
    }));
  }
  if (isRemoteFile(file)) {
    const head = file.head ?? null;
    if (file.access != null && sourceAccess === null) {
      throw new ContractError('file-access-missing', `${file.name} needs its access, which this reader was not given.`);
    }
    const access = file.access == null ? null : sourceAccess(file.access);
    const fetched = httpByteSource({
      url: file.url,
      size: file.size,
      name: file.name,
      identity: file.identity ?? null,
      // The version read beside the probe, or the one a viewer host states.
      etag: head?.etag ?? file.etag ?? null,
      lastModified: file.lastModified ?? null,
      // A public S3 object's other addresses: six more connections each.
      mirrors: access === null ? equivalentS3Urls(file.url) : [],
      head: head?.bytes ?? null,
    }, access === null ? {} : { access });
    // Bytes an earlier reading of this version kept in this browser are
    // read from there; what is fetched is kept (`kept-parts.js`). A file
    // that changed on its host while open makes every kept copy of it, in
    // this browser and in the page's memory, stale; one whose reads name no
    // version is kept once its provider confirms the version still holds.
    const parts = keeping === null ? null : keptPartsOf(file, {
      ...keeping,
      onChanged: () => forgetFileInMemory(file),
      confirm: access?.confirmVersion ?? null,
    });
    const kept = withKeptParts(fetched, parts, { head: head?.bytes ?? null });
    // Ranges another reader of the same bytes fetched are not fetched again.
    const source = withRangeCache(kept, rangeCacheKey(file), rangeCacheAddress(file));
    // Opened again from an earlier opening's description (`resumed`, its
    // version asked just now): the head's bytes stand, its timing and the
    // provider's are that opening's, so they measure nothing of this link --
    // a link priced from a stale round trip would give the page's memory
    // (`range-cache.js`) no time to answer and fetch what it holds. The
    // version check's own answer seeds the stall timeout.
    const checkedMs = resumed === null ? undefined : resumed.get(file) ?? null;
    const reader = createByteReader(source, {
      onTransfer: progress => onTransfer?.({ url: file.url, ...progress }),
      head: head === null ? null : { bytes: head.bytes, ms: checkedMs === undefined ? head.ms : null },
    });
    if (checkedMs !== undefined) {
      if (Number.isFinite(checkedMs)) reader.link.responses.answered(checkedMs);
    } else if (head === null && Number.isFinite(file.answeredMs)) {
      // Without a head read beside its probe, the host's answer to the
      // provider's own request (`describeRemoteFile`) seeds the stall timeout.
      reader.link.responses.answered(file.answeredMs);
    }
    reader.link.watchProtocol(source.url);
    reportArrivals(reader.link, file.url, onTransfer);
    return reader;
  }
  throw new ContractError('anndata-file-type', 'An AnnData file must be a File or a remote file {url, size}.');
}

/**
 * Ask every remote file of `source` (a file, or the files of a set) for its
 * version now (`kept-parts.js` `confirmFileVersion`), together: one small
 * request each. A file that changed fails the opening as `CHANGED`, every
 * kept copy of it forgotten, in this browser and in the page's memory.
 */
async function confirmSourceVersions(source, { sourceAccess, environment, signal }) {
  const files = [
    ...(source?.file === undefined || source.file === null ? [] : [source.file]),
    ...(source?.files instanceof Map ? source.files.values() : []),
  ].filter(isRemoteFile);
  const checked = await Promise.all(files.map(file => confirmFileVersion(file, {
    access: file.access == null || sourceAccess === null ? null : sourceAccess(file.access),
    environment,
    signal,
    onChanged: () => forgetFileInMemory(file),
  })));
  // How long each check took to answer (null: its provider was asked): the
  // readers opened next start their links from it (`readerOf`).
  return new Map(files.map((file, i) => [file, checked[i]]));
}

/**
 * What a reader's link does between its counted requests, for whoever
 * watches the read (the Transfers log, a startup step): while a request's
 * bytes arrive, `onTransfer` hears `{url, arriving: true}` at most every
 * `ARRIVAL_INTERVAL_MS` (a read of one large request shows progress before
 * it completes); each request made again after a transient failure is
 * `{url, retrying: message}`, the failure naming the request's URL; a wait
 * the host named (its request budget, a `Retry-After`) is `{url, waiting:
 * sentence}`, and `{url, waiting: null}` once it ends.
 */
const ARRIVAL_INTERVAL_MS = 250;

function reportArrivals(link, url, onTransfer) {
  if (onTransfer === null) return;
  let last = -Infinity;
  link.responses.onReceived = () => {
    const now = performance.now();
    if (now - last < ARRIVAL_INTERVAL_MS) return;
    last = now;
    onTransfer({ url, arriving: true });
  };
  link.responses.onRetry = (error, attempts) => {
    onTransfer({ url, retrying: `${error.message} Asked ${formatCountOf(attempts, 'time')} so far.` });
  };
  // A wait the host named (`byte-source.js` `HostWait`): not a failure.
  link.responses.onWait = wait => {
    onTransfer({ url, waiting: wait === null ? null : wait.text });
  };
}

/** What the person does when the browser refuses to read a file they picked (`unreadableFile`). */
const CHOOSE_AGAIN = 'Choose the file again.';

/**
 * A file refused with a sentence written for the person: `code` names the
 * rule (`DATA_SOURCE_ERROR_CODES`, `data/data-source.js`), of kind
 * `UNSUPPORTED`.
 */
function explained(code, message, cause, extra = {}) {
  const error = new Error(message, cause === undefined ? undefined : { cause });
  error.code = code;
  error.kind = 'UNSUPPORTED';
  error.details = { explained: true, ...extra };
  return error;
}

/** How the few lines Git keeps in place of a file stored with Git LFS begin. */
const LFS_POINTER_START = /^version https:\/\/git-lfs/;

/** A format label with its article: "an AnnData (.h5ad)", "a Loom (.loom)", "an R object (.rds)". */
function withArticle(label) {
  return `${/^([aeiou]|r\b|h5)/i.test(label) ? 'an' : 'a'} ${label}`;
}

/** How a message names a file of one format. */
function subjectOf(format) {
  if (format === 'h5ad') return 'This .h5ad file';
  if (format !== null && isInputFormatId(format) && inputFormat(format).container === 'zarr') return `This ${inputFormat(format).label} store`;
  return format !== null && isInputFormatId(format) ? `This ${inputFormat(format).label} file` : 'This file';
}

/**
 * What an archive that is no Zarr store holds, and what to do with it: a
 * file Cellucid opens, a folder it opens, files that open once something is
 * done to them (a table), or none. `brief`: the same in the few words of the
 * opening's card. Null when its name says it is a store (`.zarr.zip`) and it
 * holds none of the first two: a store that lost its metadata, which the
 * store's reader says.
 *
 * @param {string[]} paths
 * @param {string} name
 * @returns {{words: string, brief: string}|null}
 */
function whatArchiveHolds(paths, name) {
  const files = paths.filter(path => fileFormatOfName(path) !== null);
  if (files.length > 0) {
    const others = files.length === 1 ? '' : ` and ${formatCountOf(files.length - 1, 'other file')} Cellucid opens`;
    return { words: `holds ${files[0]}${others}. Unpack it, then open ${files.length === 1 ? 'that file' : 'one of them'}.`, brief: 'An archive: unpack it first' };
  }
  const folder = folderFormatOfPaths(paths);
  if (folder !== null) {
    return {
      words: `holds a dataset's folder (${inputFormat(folder.format).label}) further in. Unpack it, then choose that folder with Open… › Folder….`,
      brief: 'An archive: unpack it first',
    };
  }
  if (namesFormatArchive(name)) return null;
  const first = stepBeforeOpeningAny(paths);
  return {
    words: first === null
      ? `holds no file or folder Cellucid opens. It opens ${openableNamesText({ layouts: ['file', 'folder'] })}.`
      : `holds no dataset, but ${formatNames(first.names)}. Unpack it. ${first.step}`,
    brief: 'No dataset in the archive',
  };
}

/** The formats whose files are AnnData (or MuData, AnnData per modality, or SpatialData, whose tables are) as stored. */
const ANNDATA_NATIVE_FORMATS = new Set(['h5ad', 'zarr', 'h5mu', 'mudata-zarr', 'spatialdata']);

/**
 * The error a person sees for a failure of the format packages: an
 * unsupported feature (with what to do), a damaged or mistaken file, or a
 * file whose AnnData parts break the format (`AnnDataFormatError`). Any
 * other error is returned as it is.
 *
 * @param {unknown} error
 * @param {string|null} format - The input format id (`input-formats.js`) the
 *   file was opened as, or null before that is known
 * @returns {unknown}
 */
export function explainFormatError(error, format) {
  const known = format !== null && isInputFormatId(format) ? inputFormat(format) : null;
  const writeAgain = known?.writeAgain ?? 'Write it again with anndata, or serve it with cellucid serve, then open the new file.';
  if (error instanceof LayoutRefusal) {
    // A recognized file Cellucid does not show; its message says what to do.
    return explained('file-layout-refused', error.message, error, { reason: error.reason });
  }
  if (error instanceof Hdf5UnsupportedError || error instanceof ZarrUnsupportedError || error instanceof ZipUnsupportedError || error instanceof ParquetUnsupportedError) {
    return explained('file-feature-unreadable', `${subjectOf(format)} uses something the browser cannot read: ${error.message} ${writeAgain}`, error, { feature: error.feature ?? null });
  }
  if (error?.code === 'hdf5-file-truncated' || error?.code === 'zip-no-end-record') {
    // Its end is missing: no program can read it to write it again.
    return explained(
      'file-incomplete',
      `${subjectOf(format)} is incomplete (${error.message.replace(/\.$/, '')}), as a download or a copy that stopped early is. Download or copy it again, then open the new one.`,
      error
    );
  }
  if (error instanceof Hdf5FormatError) {
    if (error.code === 'hdf5-file-signature') {
      // The name promised a format the registry reads as HDF5; the bytes are
      // not HDF5 at all, so say which format was expected and how to make one.
      return explained(
        'file-not-hdf5',
        known === null
          ? `The selected file is not a valid HDF5 file. ${writeAgain}`
          : `The selected file is not a valid HDF5 file, so it cannot be ${withArticle(known.label)} file. ${writeAgain}`,
        error
      );
    }
    return explained(
      'file-hdf5-damaged',
      `${subjectOf(format)} could not be read (${error.message}). It may be corrupted or truncated. ${writeAgain}`,
      error
    );
  }
  if (error instanceof AnnDataFormatError) {
    // The container read fine; an element in it is not what its writer
    // should have written (anndata's, or a format presented as AnnData:
    // a Loom file, a 10x matrix).
    const rule = error.message.replace(/\.$/, '');
    return explained(
      'file-breaks-format',
      known === null || ANNDATA_NATIVE_FORMATS.has(known.id)
        ? `${subjectOf(format)} breaks the AnnData format: ${rule}. ${writeAgain}`
        : `${subjectOf(format)} is not laid out as its format requires: ${rule}. ${writeAgain}`,
      error
    );
  }
  if (error instanceof RdsUnsupportedError) {
    // Written for the person already: what the file uses and what to do.
    return explained('file-feature-unreadable', error.message, error, { feature: error.feature ?? null });
  }
  if (error instanceof RdsFormatError) {
    return explained(
      'file-rds-damaged',
      `${subjectOf(format)} could not be read (${error.message}). It may be corrupted or truncated. ${writeAgain}`,
      error
    );
  }
  if (error instanceof ParquetFormatError) {
    return explained(
      'file-parquet-damaged',
      `${subjectOf(format)} could not be read (${error.message.replace(/\.$/, '')}). It may be incomplete or damaged. ${writeAgain}`,
      error
    );
  }
  if (error instanceof ZarrNotServedError) {
    // Nothing is damaged: what the address serves, and what to check or do.
    return explained('zarr-not-served', error.message, error);
  }
  if (error instanceof ZarrIncompleteError) {
    // Its bytes are right as far as they go: what is missing, and what to do.
    return explained('file-store-incomplete', error.message, error);
  }
  if (error instanceof ZarrFormatError || error instanceof ZipFormatError) {
    return explained(
      'file-store-damaged',
      `${subjectOf(format)} could not be read (${error.message}). It may be incomplete or damaged. ${writeAgain}`,
      error
    );
  }
  return error;
}

/**
 * @typedef {Object} OpenedStore
 * @property {Object} root - The AnnData store root group (a layout view's
 *   root for a format presented through one)
 * @property {string} format - The input format id (`input-formats.js`)
 * @property {'file'|'zip'|'folder'} layout - How it arrived
 * @property {import('./elements.js').AnnDataFormat} readerFormat - How the
 *   AnnData reader names its storage in messages
 * @property {2|3|null} zarrVersion - The Zarr format version a Zarr store
 *   was read as; null for any other container
 * @property {string} name - The file or folder name
 * @property {import('../../formats/io/link.js').LinkMeter} link - The link to
 *   the store, measured as it is read
 * @property {Object|null} identity - What the bytes read are (`byte-source.js`
 *   identities: the file's, a folder's every file's, a folder URL's), which a
 *   gene index kept in this browser is filed under (`kept-column-index.js`);
 *   null for a store transcoded in this browser
 * @property {Array<{doubtCopies?: () => (() => void), letGoOfCopies?: () => Promise<void>|void}>} reading - The byte readers and the store it is read through (`letGoOfBrokenCopies`)
 * @property {{url: string, version: string|null, unchanged: (options?: {signal?: AbortSignal|null}) => Promise<boolean>}|null} [folder] -
 *   A store folder on a web host: its version as opened (its consolidated
 *   metadata's validator) and whether it is still that version; absent or
 *   null for every other layout
 * @property {Object|null} [stored] - A Zarr folder of this computer: its
 *   Zarr root as opened, before any layout view presents it, whose
 *   `refresh` takes the files a save into it changed (`refreshFolderStore`);
 *   absent or null for every other layout
 * @property {MissingParts} [missing] - Of a Zarr store, the parts its reads
 *   found missing and read as zeros (`missing-parts.js`); absent for every
 *   other container
 * @property {DecodedBudget} decodedBudget - The byte budget every cache of
 *   the store's decoded chunks shares (`formats/io/decoded-budget.js`): the
 *   store's own and the reader's kept across a growth (`AnnDataReader.open`)
 * @property {import('./transcode/session.js').Conversion} [conversion] - A
 *   single-stream format, or arrays of a file that no part can be read of,
 *   read once (`transcode/`): where the store is kept and what was not
 *   read; undefined for everything read in place
 * @property {number} [samples] - How many samples of a folder it is of, where they were read as one dataset
 * @property {{name: string, paths: string[]|null}|null} [rawDroplets] - The
 *   files of every droplet of the capture the dataset is of, by their paths
 *   in the folder opened (`data/raw-droplets-files.js`), or, `paths` null,
 *   all that was opened, of which some droplets are open; null or absent
 *   where none are here
 * @property {boolean} [ofSlide] - Whether what wrote an HDF5 file says that
 *   it is of a slide (`views/tenx-h5.js`)
 * @property {import('./droplet-choice.js').OpenedDroplets|null} [droplets] -
 *   Which droplets of a file of every droplet are opened; null or absent for
 *   any other source
 * @property {string|null} [matrixPath] - The matrix file a MatrixMarket
 *   folder was opened at, as the folder names it; null or absent otherwise
 * @property {import('./transcode/matrix-market.js').MatrixStream|null} [matrixStream] -
 *   A matrix read after its map: rows `[0, held)` of the store hold their
 *   matrix rows, and a share of more is read on demand; null otherwise
 * @property {Map<string, import('./transcode/later-matrix.js').LaterMatrix>|null} [laterMatrices] -
 *   The matrices read when one of their values is first asked for, by where
 *   the store holds them; null otherwise
 */

/**
 * The source of one dataset:
 *
 * - `{file}`: one file, a `File`/`Blob` or a remote file
 *   `{url, size, name, identity, head?, access?}`;
 * - `{files, rootName, beside?}`: a picked or dropped folder, every file by
 *   its path below the folder (`Map<string, File>`), or remote files that
 *   make one dataset together (`Map<string, {url, size, name}>`); `beside`:
 *   the matrices the host keeps beside those, which a table among them is of
 *   too (`transcode/matrix-market.js`);
 * - `{url, name, version?, key?}`: a store folder on a web host, its URL
 *   ending in `/`; `version`: what names its content (a commit it is read
 *   at); `key`: where it is whatever its version, when its URL names the
 *   version read.
 *
 * @typedef {{file: File|Blob|Object} | {files: Map<string, File|Object>, rootName: string, beside?: ReadonlyArray<string>} | {url: string, name?: string, version?: string, key?: string}} DatasetSource
 */

/**
 * A Blob's bytes in order, a piece at a time (`Blob.stream()`, read without
 * async iteration, which not every engine has); a read the browser refuses
 * fails naming the file (`unreadableFile`).
 */
async function* blobPieces(blob, signal) {
  const reader = blob.stream().getReader();
  try {
    for (;;) {
      throwIfAborted(signal);
      let piece;
      try {
        piece = await reader.read();
      } catch (cause) {
        if (!isRefusedFileRead(cause)) throw cause;
        throw unreadableFile(/** @type {any} */ (blob).name ?? 'the file', cause, { again: CHOOSE_AGAIN });
      }
      if (piece.done) return;
      yield piece.value;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/**
 * A compressed copy picked from this computer (`.h5ad.gz`,
 * `compressedFormatOfName`) as the reader opens it: decompressed once into
 * this browser's storage, as a link's is (`data/whole-download.js`), kept
 * under the picked file's identity (its name, size and modification time),
 * so picking it again opens the kept copy without decompressing, and read in
 * parts from there, every read checked against its page checksums.
 */
async function decompressedCopyOf(file, { environment, signal }) {
  const identity = { kind: 'file', name: file.name ?? '', size: file.size, lastModified: Number.isFinite(file.lastModified) ? file.lastModified : null };
  const copyOf = kept => ({ name: file.name ?? '', size: kept.file.size, identity, downloaded: kept.file, downloadedChecks: kept.checks });
  const found = await findKeptDownload(identity, file.name ?? '', environment);
  if (found !== null) return copyOf(found);
  const { pieces } = await decompressed(blobPieces(file, signal), { signal, bytes: file.size });
  return copyOf(await keepDownload(identity, pieces, { name: file.name ?? '', environment }));
}

/** The first bytes of one file when they are at hand without a request. */
async function headOf(file) {
  if (typeof Blob !== 'undefined' && file instanceof Blob) {
    if (file.size === 0) return new Uint8Array(0);
    return readFileRange(file, 0, Math.min(SIGNATURE_BYTES, file.size), { path: /** @type {any} */ (file).name ?? 'the file', again: CHOOSE_AGAIN });
  }
  if (typeof Blob !== 'undefined' && file?.downloaded instanceof Blob) return headOf(file.downloaded);
  const bytes = file?.head?.bytes;
  return bytes instanceof Uint8Array ? bytes : null;
}

/** What one source is: its layout and container, decided by content first. */
async function identify(source, expect) {
  if (source?.files instanceof Map) {
    const found = folderFormatOfPaths(source.files.keys());
    const samples = found === null && (expect ?? null) === null ? sampleFilesOf(source.files.keys()) : null;
    if (samples !== null) return { layout: 'folder', container: 'hdf5', expected: samples.format, samples };
    // A folder whose marker files the folder picker left out (hidden files)
    // names no format; it is read as a Zarr store, whose reader then says
    // what is missing and what to do.
    const format = found?.format ?? expect?.format ?? null;
    return { layout: 'folder', container: format === null ? 'zarr' : inputFormat(format).container, expected: format };
  }
  if (source !== null && typeof source === 'object' && typeof source.url === 'string' && source.file === undefined) {
    const format = expect?.format ?? folderFormatOfName(source.name ?? '')?.format ?? null;
    return { layout: 'folder', container: format === null ? 'zarr' : inputFormat(format).container, expected: format };
  }
  const file = source?.file;
  if (file === null || typeof file !== 'object') {
    throw new ContractError('dataset-source', 'A dataset source is a file {file}, a folder {files, rootName} or a folder URL {url}.');
  }
  const named = isInputFormatId(expect?.format) ? expect : fileFormatOfName(file.name ?? '');
  const head = await headOf(file);
  const sniffed = layoutOfHead(head);
  if (sniffed === null && looksLikeWebPage(head)) {
    // A page, not data: what to do is to get the file itself, not to write
    // it again.
    const name = file.name ?? 'This file';
    throw explained('file-web-page', typeof file.url === 'string'
      ? `${name}: its link answered with a web page (a sign-in, preview or error page), not the file. Open the file's direct download link instead.`
      : `${name} is a web page saved under a data file's name, not the data. Download the file itself (on GitHub, its raw file) and open that.`);
  }
  if (sniffed === null && head instanceof Uint8Array && LFS_POINTER_START.test(new TextDecoder().decode(head))) {
    throw explained('file-lfs-pointer', `${file.name ?? 'This file'} is a Git LFS pointer, a few lines standing for the data, not the data. ` +
      'Run git lfs pull in its repository, or download the file from its page, then open that.');
  }
  if (sniffed !== null) {
    // The content decides; the name still names the format when it agrees.
    const agrees = named !== null && named.layout === sniffed.layout && inputFormat(named.format).container === sniffed.container;
    return { ...sniffed, expected: agrees ? named.format : null };
  }
  if (named === null) {
    throw explained(
      'file-name-bytes-disagree',
      `${file.name ?? 'This file'} is not a file Cellucid opens: its name and its first bytes match no format it reads ` +
      `(${INPUT_FORMATS.map(format => format.label).join(', ')}).`
    );
  }
  return { layout: named.layout, container: inputFormat(named.format).container, expected: named.format };
}

/**
 * What opening a file expected to hold `format` reads with its root
 * (`openHdf5(reader, {load})`): its layout view's `openingPaths`, or an
 * AnnData store's (`ANNDATA_OPENING_PATHS`). Named before the file is
 * recognized, they only let those reads start with the root's own; what a
 * file holds is still recognized from its root, and each view and the
 * reader load what they read.
 *
 * @param {string|null} format
 * @returns {ReadonlyArray<string|{path: string, depth: number}>}
 */
function openingPathsOf(format) {
  return LAYOUT_VIEWS[format]?.openingPaths ?? ANNDATA_OPENING_PATHS;
}

/**
 * Whether a root bears any mark of an AnnData store: a declared encoding
 * (anndata 0.8 and later), or obs, var or X (an older anndata's layout,
 * `older-layouts.js`). A root with none is no AnnData store at all.
 */
function hasAnnDataMarks(root) {
  return attributeValue(root, 'encoding-type') !== undefined || ['obs', 'var', 'X'].some(key => root.has(key));
}

/**
 * Present one opened container as an AnnData store root: the first format of
 * that container and layout (in registry order) whose layout view
 * recognizes the root presents it through its view; a root no view
 * recognizes is the one format of that container and layout read as stored
 * (AnnData: `h5ad`, `zarr`) when it bears an AnnData store's marks
 * (`hasAnnDataMarks`), its tables of proteins or hashtags presented as
 * modalities (`views/feature-tables.js`), and is refused as none of the
 * formats otherwise. A view's refusal is explained as the format the view
 * presents.
 *
 * @param {Object} root - The container's root group (`openHdf5`, `openZarr`)
 * @param {{container: string, layout: 'file'|'zip'|'folder', name: string, signal?: AbortSignal|null,
 *   activity?: Object|null, fromLink?: boolean, files?: Map<string, File>, base?: string,
 *   choose?: ((choice: {question: string, options: string[]}) => Promise<number>)|null}} context - `files`
 *   and `base`: a folder format's files and the folder of the file opened (`views/index.js`);
 *   `fromLink`: opened from a link, which a view's refusal advises for; `signal` and `activity`: the
 *   opening's, for what recognizing and presenting the root loads; `choose`: asks the person which of the
 *   datasets a store holds opens (the first where nobody can be asked)
 * @param {{formats?: ReadonlyArray<Object>, views?: Readonly<Record<string, Object>>}} [tables] -
 *   The registry and the views (the module's own by default)
 * @returns {Promise<{format: string, root: Object, readerFormat: import('./elements.js').AnnDataFormat, name: string, dataset: string|null}>}
 *   `name`: what the dataset is called; `dataset`: which of several the store holds it is, null where it holds one
 */
export async function presentStore(root, { container, layout, name, choose = null, ...context }, { formats = INPUT_FORMATS, views = LAYOUT_VIEWS } = {}) {
  const candidates = formats.filter(format => format.container === container && Object.hasOwn(format.names, layout));
  const options = { signal: context.signal ?? null, activity: context.activity ?? null };
  for (const format of candidates) {
    const view = views[format.id];
    if (view !== undefined && await view.recognize(root, options)) {
      // A view's refusal is said of the format the content is, whatever
      // the name promised (a Loom file named .h5).
      let viewed;
      let called = name;
      let dataset = null;
      try {
        const held = view.datasetsOf?.(root) ?? [];
        if (held.length > 1) {
          const { chosen: [index], name: chosen } = await chooseSample(held, { folderName: name, what: view.sample, labels: held, choose });
          [called, dataset] = [chosen, held[index]];
        }
        viewed = await view.view(root, { name, layout, signal: null, activity: null, dataset: dataset ?? held[0] ?? null, ...context });
      } catch (error) {
        throw explainFormatError(error, format.id);
      }
      if (typeof root.close === 'function' && typeof viewed?.close !== 'function') {
        throw new ContractError('anndata-layout-close', `The ${format.id} layout view must close the store it presents.`);
      }
      return { format: format.id, root: viewed, readerFormat: view.readerFormat, name: called, dataset };
    }
  }
  const stored = candidates.find(format => views[format.id] === undefined && format.access !== 'stream');
  if (stored === undefined || !hasAnnDataMarks(root)) {
    // Nothing of any format this container holds: said so, not read as
    // AnnData to be refused for a part an AnnData store would have (no
    // embedding, no obs).
    const kind = container === 'hdf5' ? 'an HDF5 file' : 'a Zarr store';
    throw explained(
      'file-container-no-format',
      `${name} is ${kind}, but not in any format Cellucid reads from one ` +
      `(${candidates.map(format => format.label).join(', ')}): it has no obs, var or X, nor the parts the others are recognized by. ` +
      'If it holds a matrix of cells and genes, make an AnnData of it in Python, anndata.AnnData(X, obs=cells, var=genes).write_h5ad(new_path), and open that.'
    );
  }
  // Its surface proteins or hashtags, kept in a table beside the genes, are a modality of it.
  return { format: stored.id, root: await withFeatureTables(root, options), readerFormat: container === 'hdf5' ? H5AD_FORMAT : ZARR_FORMAT, name, dataset: null };
}

/**
 * What a folder of files is: every file's identity by its path (a picked
 * folder's files by name, size and modification time; a served folder's
 * remote files by theirs).
 */
function folderIdentity(files) {
  return {
    files: [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([filePath, file]) => (
      typeof Blob !== 'undefined' && file instanceof Blob
        ? { kind: 'file', name: filePath, size: file.size, lastModified: Number.isFinite(file.lastModified) ? file.lastModified : null }
        : { ...(file?.identity ?? { kind: 'url', url: file?.url ?? null, size: file?.size ?? null }), name: filePath }
    )),
  };
}

/**
 * Before anything kept of a source is used, what this browser keeps of
 * other versions of its remote files is stale: every kept kind of them
 * (`transcode/space.js` `forgetOtherVersions`: converted stores, downloads,
 * downloaded parts, gene index runs) and the page's memory of their bytes
 * (`range-cache.js`). Each remote file's version is the one its host or
 * provider stated for this opening (`data/sources`); a set of files' is
 * every file's. A store folder on a web host is checked once its version
 * is read (`zarrStoreOf`).
 */
async function forgetOtherVersionsOf(source, environment) {
  const files = source?.files instanceof Map ? [...source.files.values()] : source?.file != null ? [source.file] : [];
  const remote = files.filter(file => isRemoteFile(file) && file.identity != null);
  if (remote.length === 0) return;
  for (const file of remote) forgetOtherVersionsInMemory(file);
  const identities = remote.map(file => file.identity);
  if (source.files instanceof Map) identities.push(folderIdentity(source.files));
  await Promise.all(identities.map(identity => forgetOtherVersions(identity, environment)));
}

/** Open a Zarr store of one layout: its store, name, link and identity. */
async function zarrStoreOf(source, layout, { onTransfer, sourceAccess, signal, activity, keeping, reading, resumed = null }) {
  if (layout === 'folder' && source.files instanceof Map) {
    const name = source.rootName;
    // A picked folder is files on this machine's disk, read with a local
    // file's policy. Its reads measure its link: the shortest read is what
    // one more read costs, and the fastest its bandwidth, so ranges a read
    // apart are joined as a web host's are (`batchedRanges`). A local
    // file's link is read ahead whatever one read measures
    // (`LinkMeter.readsAhead`): a read's time is the file system's cost of
    // opening it plus however long the reader thread is busy before it
    // takes the bytes, a lower bound of the disk's speed.
    const link = new LinkMeter(LOCAL_POLICY);
    try {
      return { store: directoryStore(source.files, { name, link }), name, link, identity: folderIdentity(source.files) };
    } catch (error) {
      if (!(error instanceof ZarrFormatError)) throw error;
      const stores = storeFoldersOf(source.files.keys());
      if (stores.length > 0) {
        throw explained('folder-of-stores', `${name} is not a Zarr store: it holds ${formatNames(stores)}, ${stores.length === 1 ? 'which is one. Choose that folder' : 'each a store of its own. Choose one of these folders'} with Open… › Folder…, or drop it alone.`, error);
      }
      // The metadata files are hidden (dot) files, which a browser folder
      // picker may leave out of the selection: an archive keeps them.
      throw explained(
        'zarr-metadata-hidden',
        `${error.message} A browser folder picker may omit these hidden metadata files; if the folder is a Zarr store, open it as a Zarr ZIP archive (.zarr.zip) instead.`,
        error
      );
    }
  }
  if (layout === 'zip') {
    const name = source.file.name || 'dataset.zarr.zip';
    const reader = readerOf(source.file, { onTransfer, sourceAccess, keeping, reading, resumed });
    const archive = await openZipArchive(reader, { name, signal, activity });
    reading.push(archive);
    try {
      return { store: zipStore(archive, { name }), name, link: reader.link, identity: reader.identity };
    } catch (error) {
      const inside = error?.code === 'zarr-not-a-store' ? whatArchiveHolds([...entryMap(archive).keys()], name) : null;
      throw inside === null ? error : explained('file-archive-of-other-data', `${name} is a ZIP archive that ${inside.words}`, error, { brief: inside.brief });
    }
  }
  const name = source.name ?? source.url;
  // A public S3 folder's other addresses: six more connections each.
  const mirrors = equivalentS3Urls(source.url);
  // A host's request budget prices each request too, once it binds (`hosts.js` `requestCostMs`).
  const link = new LinkMeter({ ...REMOTE_POLICY, concurrency: REMOTE_POLICY.concurrency * (1 + mirrors.length) },
    { requestCost: () => realmHosts.requestCostMs(source.url) });
  link.watchProtocol(new URL(source.url).href);
  // A folder on a web host is known by its address (its link without
  // credentials) and, across openings, only by a version that names its
  // content (`source.version`: the commit its provider reads it at). Its
  // consolidated metadata's validators say when the metadata was written,
  // not that every object is as it was (an object can be rewritten under
  // the same metadata), so a folder with no content name keeps nothing
  // across openings: correctness first. Under a content name its objects
  // are kept in this browser (`kept-parts.js`), each with the validator its
  // host answered it with, and what is kept of other versions is stale.
  const identity = storeIdentityOf(source);
  const folderKeeping = keeping === null || identity === null || source.keptParts === false ? null : {
    // What names the store's content: its objects' prefix in the page's memory too.
    version: identity.version,
    open: async () => {
      await forgetOtherVersions(identity, keeping.environment);
      return keptPartsOf({ url: source.url, size: null, name, identity }, keeping);
    },
  };
  // A folder opened from what this browser keeps of it asks its host for
  // nothing before its version was confirmed there (`data/link-copy.js`).
  if (source.access != null && sourceAccess === null) {
    throw new ContractError('file-access-missing', `${name} needs its access, which this reader was not given.`);
  }
  const access = source.access == null ? null : sourceAccess(source.access);
  const allowed = access === null ? null : async () => { await access.target({ refresh: false }); };
  // Every request measures the link and is counted for the Transfers
  // log (`{url, bytes, requests, ms}` running totals keyed by the folder).
  const store = httpStore(source.url, { name, concurrency: link, onTransfer, mirrors, keeping: folderKeeping, allowed });
  reading.push(store);
  reportArrivals(link, source.url, onTransfer);
  return { store, name, link, identity: () => identity ?? ({ kind: 'url', url: new URL(source.url).href, version: store.version?.() ?? null }) };
}

/**
 * The root a transcoder's store is read through (`transcode/`): its Zarr
 * group, presented as MuData when the transcoder wrote an object of several
 * assays in MuData's layout (`views/modalities.js`), or when it keeps a
 * table of proteins (`views/feature-tables.js`). Also the store a matrix
 * read after its map becomes (`anndata-reader-worker.js`).
 *
 * @param {Object} store
 * @param {{name: string, layout: string, signal?: AbortSignal|null, activity?: Object|null, decodedBudget: DecodedBudget}} options
 * @returns {Promise<{root: Object, zarrVersion: number|null}>}
 */
export async function openTranscodedStore(store, { name, layout, signal = null, activity = null, decodedBudget }) {
  const stored = await openZarr(store, { signal, activity, decodedChunkCacheBytes: decodedBudget });
  const muData = LAYOUT_VIEWS['mudata-zarr'];
  const root = await muData.recognize(stored, { signal, activity })
    ? await muData.view(stored, { name, layout, signal, activity })
    : await withFeatureTables(stored, { signal, activity });
  return { root, zarrVersion: stored.zarrFormat ?? null };
}

/**
 * Open the store of one dataset.
 *
 * @param {{source: DatasetSource, expect?: {format: string, layout: 'file'|'zip'|'folder'}|null, fromLink?: boolean}} request
 *   `expect`: what the caller was told the source is (a server's
 *   `anndata.file`, a catalog entry's path), standing in for its name when
 *   its content does not say. `fromLink`: it was opened from a link (else
 *   from this computer); the views and transcoders advise on a refusal with
 *   what can be done from there.
 *   `droplets`: the molecules each opened droplet of a file of every droplet
 *   has at least, or `every` (`droplet-choice.js`); null: the person is
 *   asked, where one can be (`transcoding.choose`).
 * @param {{decodedChunkCacheBytes: number|(() => number), onTransfer?: Function, signal?: AbortSignal|null,
 *   activity?: import('../../formats/io/activity.js').ReadActivity|null, sourceAccess?: Function|null}} options
 *   `activity` counts every read of opening (the file's whole structure).
 *   `sourceAccess(descriptor)`: the byte source access of a remote file that
 *   names one (`{provider, ref}`: a sign-in or an expiring link).
 *   `transcoding`: what a single-stream format's transcoder may use
 *   (`transcode/`): `createActivity` (its pass as an activity of its own),
 *   `choose({question, options, amount, preferred})` (the person picks among the
 *   objects one file holds, or says how many molecules a droplet has;
 *   `data/opening-progress.js` `OpeningQuestion`), `onStore({directory, state})` (where
 *   its store is kept, `writing` then `complete`), `onWholeRead(read)` (the
 *   file is read whole, or what an earlier read kept is opened:
 *   `transcode/session.js`), `said` (what is kept of the file says it:
 *   `{title, listing}`, `kept-format.js` `keptAbout`).
 * @returns {Promise<OpenedStore>}
 */
export async function openDatasetStore({ source, expect = null, fromLink = false, droplets = null }, { decodedChunkCacheBytes, onTransfer = null, signal = null, activity = null, sourceAccess = null, transcoding = {}, confirmVersion = false }) {
  let format = expect?.format ?? null;
  // One budget for every cache of the store's decoded chunks: its own, and
  // the reader's kept across a growth (`OpenedStore.decodedBudget`).
  const decodedBudget = new DecodedBudget(decodedChunkCacheBytes);
  /** Every reader and store made of the source (`letGoOfBrokenCopies`). */
  const reading = [];
  try {
    let file = source?.file ?? null;
    if (file !== null && !isRemoteFile(file) && file?.size === 0) {
      // Empty, or no longer readable: a browser that lost a picked file (it
      // was moved or changed, or the browser's copy of it failed) answers 0
      // bytes too, and reading it then fails. Said as what it is.
      const unreadable = await wholeBytes(file).then(() => null, error => error);
      if (unreadable !== null) throw unreadableFile(file.name ?? 'the selected file', unreadable, { again: CHOOSE_AGAIN });
      throw explained('file-empty', (expect?.format ?? fileFormatOfName(file.name ?? '')?.format) === 'h5ad'
        ? 'The selected H5AD file is empty. Choose an AnnData .h5ad file or regenerate it with AnnData.'
        : `The selected file ${file.name ?? ''} is empty. Choose an AnnData file or store, or write it again with AnnData.`);
    }
    const environment = transcoding.environment ?? globalThis;
    // A compressed copy picked from this computer is read from its
    // decompressed copy (a link's is decompressed as it downloads).
    if (file !== null && typeof Blob !== 'undefined' && file instanceof Blob && fileFormatOfName(file.name ?? '')?.compression !== undefined) {
      file = await decompressedCopyOf(file, { environment, signal });
      source = { ...source, file };
    }
    const { layout, container, expected, samples: sampleFiles = null } = await identify(source, expect);
    format = expected;
    // What a remote file's reads fetch is kept in this browser
    // (`kept-parts.js`), held by the page for its tab's life, with what the
    // reader says of the dataset (`said`: the name it is opened or listed under, whether it is only listed).
    const keeping = { environment, tab: transcoding.tab ?? THIS_TAB, onStore: transcoding.onStore ?? null, said: transcoding.said ?? null };
    // Opened again from an earlier opening's description: every remote file
    // of it is asked for its version before anything kept of it -- parts,
    // gene indexes, a converted store, a download -- is used.
    const resumed = confirmVersion ? await confirmSourceVersions(source, { sourceAccess, environment, signal }) : null;
    await forgetOtherVersionsOf(source, environment);
    const transcoder = expected === null ? undefined : TRANSCODERS[expected];
    // What is read to be converted: the converted store is what is kept of
    // it, not its parts.
    const byteReaderOf = item => readerOf(item, { onTransfer, sourceAccess, reading, resumed });
    // The folder's files that are none of its dataset and open on their own.
    const beside = layout === 'folder' && sampleFiles === null && source.files instanceof Map ? filesBeside(source.files.keys(), expected) : [];
    const context = { ...transcoding, beside, format: expected, signal, activity, onTransfer, byteReaderOf, expect, fromLink, droplets };
    /**
     * What is opened of a store as presented: of one of every droplet of a capture, the droplets a person says.
     * What is kept of some droplets is theirs: a row of it is another droplet's under another choice.
     */
    const openedPartOf = async (presented, { name, link, identity, ofSlide = false, rawDroplets = null }) => {
      const chosen = await chosenDroplets(presented.root, {
        name, format: presented.readerFormat, ofSlide, choice: droplets, choose: transcoding.choose ?? null,
        mergeGapBytes: () => link.mergeGapBytes, signal, createActivity: transcoding.createActivity,
      });
      const some = chosen !== null && chosen.droplets.atLeast !== null;
      return {
        root: chosen?.root ?? presented.root,
        identity: some && identity !== null ? { ...identity, dropletsOf: chosen.droplets.atLeast } : identity,
        droplets: chosen?.droplets ?? null,
        rawDroplets: some ? { name, paths: null } : rawDroplets,
      };
    };
    /** An HDF5 file opened: its root, and what of it is read once and kept. */
    const hdf5Of = async hdf5File => {
      const reader = readerOf(hdf5File, { onTransfer, sourceAccess, keeping, reading, resumed });
      const root = await openHdf5(reader, { signal, activity, decodedChunkCacheBytes: decodedBudget, load: openingPathsOf(expected) });
      const kept = await keepLargeChunks(root, { file: hdf5File, identity: reader.identity, keptBytes: decodedBudget.budgetBytes, context });
      if (kept === null) return { reader, root };
      const arrays = await openZarr(kept.store, { signal, activity, decodedChunkCacheBytes: decodedBudget });
      // One that an earlier visit's store does not hold is read in place.
      const nodes = new Map(kept.paths.filter(path => arrays.has(path)).map(path => [path, arrays.get(path)]));
      return { reader, root: groupWithArrays(root, nodes), conversion: kept.conversion };
    };
    /** The store a transcoder made, opened. */
    const openedAsConverted = async transcoded => {
      const { root, zarrVersion } = await openTranscodedStore(transcoded.store, { name: transcoded.name, layout, signal, activity, decodedBudget });
      return {
        root, format: expected, layout, readerFormat: ZARR_FORMAT, zarrVersion,
        name: transcoded.name, link: transcoded.link, identity: null, conversion: transcoded.conversion, decodedBudget, reading,
        // A matrix read after its map (`transcode/matrix-market.js`): the
        // reader worker reads its share and swaps onto the store it makes.
        matrixStream: transcoded.matrixStream ?? null,
        // Its matrices read when one of their values is first asked for (`transcode/later-matrix.js`).
        laterMatrices: transcoded.laterMatrices ?? null,
        // The matrix file a MatrixMarket folder was opened at, as the folder
        // names it (`views/refusal.js` `embeddingHintOf`); null for other inputs.
        matrixPath: transcoded.matrixPath ?? null,
        // How many samples it is of, where they were read as one (`transcode/joined-samples.js`): each one's embeddings are left out.
        samples: transcoded.samples ?? 1,
        droplets: transcoded.droplets ?? null,
        rawDroplets: transcoded.rawDroplets ?? null,
      };
    };
    /** A file of the folder, opened as if it had been chosen itself; what the page gave is the folder. */
    const openAlone = async path => ({
      ...await openDatasetStore({ source: { file: source.files.get(path) }, expect: null, fromLink }, { decodedChunkCacheBytes, onTransfer, signal, activity, sourceAccess, transcoding, confirmVersion }),
      layout,
    });
    if (transcoder !== undefined) {
      const transcoded = await transcoder.transcode(source, context);
      return transcoded.instead === undefined ? await openedAsConverted(transcoded) : await openAlone(transcoded.instead);
    }
    if (container !== 'hdf5' && container !== 'zarr') {
      // A single-stream container (no random access) is read only by the
      // transcoder of the format its name or the caller names.
      throw explained(
        'file-stream-format-unnamed',
        `${file?.name ?? source?.rootName ?? source?.name ?? 'This file'} is a ${container} file, ` +
        'but neither its name nor what it was opened as says which format it holds.'
      );
    }
    if (container === 'hdf5' && layout === 'folder') {
      // A folder whose data is one HDF5 file and the files beside it (a
      // Cell Ranger outs/ folder, a Xenium one): the format's view names the file.
      const folderView = LAYOUT_VIEWS[expected];
      const folderName = source.rootName ?? source.name ?? 'the folder';
      if (!(source.files instanceof Map)) {
        throw explained('folder-format-needs-folder', `${folderName} is a ${inputFormat(expected).label}: open it from this computer with Open… › Folder…, or link its .h5 file.`);
      }
      const found = sampleFiles !== null
        ? sampleFiles.paths.map(path => ({ path, file: source.files.get(path), base: null }))
        : matrixFilesOf(source.files, folderView.matrixNames);
      const resolutions = sampleFiles === null && found.length > 1 ? folderView.resolutionsOf?.(found) ?? null : null;
      const matrices = resolutions?.matrices ?? found;
      if (matrices.length === 0) {
        throw explained('folder-no-count-matrix', `${folderName} holds no count matrix file (${folderView.matrixNames.join(', ')}).`);
      }
      const stores = new Map();
      /** A sample's file, presented as an AnnData: opened once, for how many cells it has and for its part of the dataset. */
      const storeOf = async ({ path, file: sampleFile }) => {
        if (!stores.has(path)) {
          try {
            const { reader, root } = await hdf5Of(sampleFile);
            const opened = await presentStore(root, { container: 'hdf5', layout: 'file', name: path, signal, activity, fromLink });
            stores.set(path, { path, identity: reader.identity, link: reader.link, format: opened.readerFormat, root: await openedStore(opened.root, { signal, activity }) });
          } catch (error) {
            // Of many files, the sentence says which.
            const said = explainFormatError(error, expected);
            throw said?.details?.explained !== true || said.message.includes(path) ? said : explained(said.code, `${path}: ${said.message}`, said, said.details);
          }
        }
        return stores.get(path);
      };
      const { chosen, names, name, read, other } = await chooseSample(matrices.map(item => item.path), {
        folderName,
        what: sampleFiles !== null ? 'sample' : resolutions?.what ?? folderView.sample,
        labels: resolutions?.matrices.map(({ label }) => label),
        choose: transcoding.choose,
        others: beside,
        // Samples that lie on a slide are looked at one by one: each has a picture and places of its own.
        join: resolutions === null && areHere(source.files) && (sampleFiles !== null || folderView.joins?.([...source.files.keys()]) === true) ? {
          look: async named => {
            const samples = [];
            for (const { index, name: sample } of named) samples.push(storeSampleSource({ ...await storeOf(matrices[index]), name: sample }, { signal }));
            return await lookAtSamples(samples, { activity });
          },
          rawOnly: sampleFiles !== null ? sampleFiles.rawOnly : folderView.rawAlone?.([...source.files.keys()]) ?? [],
        } : null,
      });
      if (other !== null) return await openAlone(other);
      if (chosen.length > 1) {
        const samples = [];
        for (const index of chosen) samples.push({ ...await storeOf(matrices[index]), name: names[index] });
        const aside = sampleFiles === null ? folderView.leftOutOf?.([...source.files.keys()]) ?? null : null;
        const sheets = await sheetsOf(sheetsBeside(source.files.keys(), samples.map(({ path }) => path)),
          path => readerOf(source.files.get(path), { onTransfer, sourceAccess, keeping, reading, resumed }), samples, { signal });
        const joined = await transcodeStoreSamples(samples, { name, sheets, read, kind: inputFormat(expected).label, format: expected, link: samples[0].link, notes: aside === null ? [] : [aside] }, context);
        return await openedAsConverted(joined);
      }
      const matrix = matrices[chosen[0]];
      if (sampleFiles !== null) {
        return { ...await openAlone(matrix.path), name };
      }
      // The dataset is the sample's own files: of several in the folder, the others are none of it.
      const files = matrices.length === 1 ? source.files : new Map([...source.files].filter(([path]) => path.startsWith(matrix.base)));
      const { reader, root, conversion } = await hdf5Of(matrix.file);
      const opened = await presentStore(root, {
        container: 'hdf5', layout, name, signal, activity, fromLink, files, base: matrix.base,
        readerOf: file => readerOf(file, { onTransfer, sourceAccess, keeping, reading, resumed }), decodedBudget,
        // Told by its files, not by its matrix: a Cell Ranger matrix and a Xenium one are laid out alike.
      }, { formats: [inputFormat(expected)] });
      format = opened.format;
      const ofSlide = isOfSlide(root);
      return {
        format: opened.format, layout, readerFormat: opened.readerFormat, zarrVersion: null, name, link: reader.link, conversion, decodedBudget, reading, ofSlide,
        // The folder is every file it holds (the analysis files beside the matrix too). Where one holds every droplet of
        // its capture, it is for what is computed from them. A slide's holds every spot: one under no tissue is no empty droplet.
        ...await openedPartOf(opened, {
          name, link: reader.link, identity: folderIdentity(files), ofSlide,
          rawDroplets: ofSlide || folderView.dropletsBeside !== true ? null : rawDropletsBeside(source.files.keys(), matrix.path),
        }),
      };
    }
    if (container === 'hdf5') {
      const { reader, root, conversion } = await hdf5Of(file);
      const opened = await presentStore(root, { container: 'hdf5', layout, name: file.name, signal, activity, fromLink });
      format = opened.format;
      const ofSlide = opened.format === 'tenx-h5' && isOfSlide(root);
      return {
        format: opened.format, layout, readerFormat: opened.readerFormat, zarrVersion: null, name: file.name, link: reader.link, conversion, decodedBudget, reading, ofSlide,
        ...await openedPartOf(opened, { name: file.name, link: reader.link, identity: reader.identity, ofSlide }),
      };
    }
    const { store, name, link, identity: identityOf } = await zarrStoreOf(source, layout, { onTransfer, sourceAccess, signal, activity, keeping, reading, resumed });
    const missing = new MissingParts();
    const root = await openZarr(store, { signal, activity, decodedChunkCacheBytes: decodedBudget, absence: chunkAbsence, onAbsent: part => missing.take(part) });
    const identity = typeof identityOf === 'function' ? identityOf() : identityOf;
    if (!isGroup(root)) {
      throw explained('zarr-array-not-store', `${name} is a single Zarr array, not an AnnData store (a group with obs, var and X).`);
    }
    const opened = await presentStore(root, { container: 'zarr', layout, name, signal, activity, fromLink, choose: transcoding.choose });
    format = opened.format;
    // A store folder on a web host: its version as opened, and whether it
    // is still that version (`httpStore`), so reading it again with other
    // cells takes over what was opened only while it is unchanged.
    const folder = typeof store.unchanged === 'function'
      ? Object.freeze({ url: store.url, version: store.version(), unchanged: options => store.unchanged(options) })
      : null;
    // One of several datasets of a store is filed apart from the others.
    const part = await openedPartOf(opened, { name: opened.name, link, identity: opened.dataset === null || identity === null ? identity : { ...identity, dataset: opened.dataset } });
    return {
      ...part, format: opened.format, layout, readerFormat: opened.readerFormat, zarrVersion: root.zarrFormat ?? null, name: opened.name, dataset: opened.dataset, link, folder, decodedBudget, missing,
      // A save into the folder writes a row a cell: of some of its droplets it is not offered.
      stored: layout === 'folder' && source.files instanceof Map && part.root === opened.root ? root : null, reading,
    };
  } catch (error) {
    throw await letGoOfBrokenCopies(explainFormatError(error, format), reading);
  }
}

/**
 * The matrix of the droplets of some files of this computer
 * (`droplets.js`), read as they are: a store's, or a MatrixMarket matrix's
 * with its lists, which is not converted for it.
 *
 * @param {{file: File}|{files: Map<string, File>, rootName: string}} source
 * @param {{ofSlide?: boolean, signal?: AbortSignal|null}} [options] - `ofSlide`: whether the places of a slide's spots lie beside them
 * @returns {Promise<{matrix: import('./droplets.js').DropletMatrix|null, name: string, format: string|null, close: () => void}>}
 */
export async function openDropletMatrix(source, { ofSlide = false, signal = null } = {}) {
  if ('files' in source && [...source.files.keys()].some(path => isFolderMarkerName('mtx', path))) {
    const { files, rootName: name } = source;
    try {
      return { matrix: await matrixMarketDropletsOf(files, { name, ofSlide, readerOf: path => readerOf(files.get(path)), signal }), name, format: 'mtx', close() {} };
    } catch (error) {
      throw explainFormatError(error, 'mtx');
    }
  }
  const opened = await openDatasetStore({ source }, { decodedChunkCacheBytes: 0, signal });
  const close = () => opened.root.close?.();
  try {
    const matrix = await storedDroplets(await currentLayoutView(opened.root, { signal }), { name: opened.name, format: opened.readerFormat, ofSlide: ofSlide || opened.ofSlide === true, signal });
    return { matrix, name: opened.name, format: opened.format, close };
  } catch (error) {
    close();
    throw explainFormatError(error, opened.format);
  }
}

/** The explained failures of bytes that break their format (`explainFormatError`). */
const BROKEN_FORMAT = new Set(['file-incomplete', 'file-not-hdf5', 'file-hdf5-damaged', 'file-rds-damaged', 'file-parquet-damaged', 'file-store-damaged', 'file-breaks-format']);

/** Whether `error` (`explainFormatError`) says that what was read breaks its format: at its host, or changed on its way and kept so (`formats/io/anew.js`). */
export const breaksFormat = error => BROKEN_FORMAT.has(error?.code);

/**
 * `error`, which ended an opening: when what was read breaks its format,
 * every copy kept of what `reading` (`OpenedStore`) reads is let go of, and
 * the next opening reads it from its host.
 *
 * @param {any} error
 * @param {OpenedStore['reading']} reading
 * @returns {Promise<any>} `error`
 */
export async function letGoOfBrokenCopies(error, reading) {
  if (breaksFormat(error)) await letGoOfCopies(reading);
  return error;
}

/** Let go of every copy kept of what `reading` (`OpenedStore`) reads, in the page's memory and in this browser. */
export async function letGoOfCopies(reading) {
  await Promise.all(reading.map(each => each.letGoOfCopies?.()));
}

/**
 * A Zarr folder of this computer after a save into it changed some of its
 * files (`write/in-place.js`): its store takes the files written and the
 * paths removed and reads its metadata again (`openZarr`'s `refresh`: an
 * array none of whose files changed stays the node it was), and is
 * presented again as at opening (`presentStore`). Answers the opening as it
 * is now, its identity made again from its files (`folderIdentity`: every
 * file's name, size and time, so a save makes another identity), and the
 * folder's files as they are now.
 *
 * @param {OpenedStore} opened - The folder's opening (`openDatasetStore`), its `stored` its Zarr root
 * @param {Map<string, File>} files - The folder's files as that opening had them (`source.files`)
 * @param {{files: Map<string, File>, removed: string[]}} changes - What the save wrote and removed, keyed below the
 *   store root
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} [options]
 * @returns {Promise<{opened: OpenedStore, files: Map<string, File>}>}
 */
export async function refreshFolderStore(opened, files, changes, { signal = null, activity = null } = {}) {
  if (opened?.layout !== 'folder' || typeof opened.stored?.refresh !== 'function' || !(files instanceof Map)) {
    throw new ContractError('reload-in-place-folder', 'Only an AnnData Zarr folder opened from this computer changes in place.');
  }
  const stored = await opened.stored.refresh(changes, { signal, activity });
  const presented = await presentStore(stored, { container: 'zarr', layout: 'folder', name: opened.name, signal, activity, fromLink: false });
  if (presented.format !== opened.format) {
    throw Object.assign(new Error(`${opened.name} reads as ${inputFormat(presented.format).label} after the save, not ${inputFormat(opened.format).label}: open it again.`), { code: 'reload-format-differs' });
  }
  const after = folderFilesAfter(files, changes);
  return { opened: { ...opened, root: presented.root, stored, identity: folderIdentity(after) }, files: after };
}
