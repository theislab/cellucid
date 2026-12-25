/**
 * A dataset catalog: a folder on a web host holding `datasets.json` and the
 * dataset files it lists. The page's sample datasets are one, and so is every
 * folder link (`?data=https://host/folder/`); this module reads both the same
 * way and knows nothing about providers.
 *
 * `datasets.json`:
 *
 *     {
 *       "schema": 2,
 *       "default": "<id>",
 *       "datasets": [
 *         {
 *           "id": "<id>",
 *           "path": "<relative URL>",
 *           "version": "<what names a store folder's content>",
 *           "cells": <n>,
 *           "dimensions": [2, 3],
 *           "session": {"path": "<relative URL>", "bytes": <n>, "sha256": "<hex>"},
 *           "citation": {"text": "<how to cite it>", "url": "<http(s) address>"},
 *           "license": "<its licence>"
 *         }
 *       ]
 *     }
 *
 * - `schema` is the integer 2.
 * - `default` (optional) is the id of the dataset the catalog opens on. A
 *   catalog that names none opens its one dataset, or waits for a choice
 *   among several (`defaultDatasetId`).
 * - `datasets` lists one entry or more; ids are distinct, and so are paths.
 * - `id` is the dataset's stable id (`isPortableDatasetId`). A file whose
 *   `uns['cellucid']['id']` states an id must state this one.
 * - `path` is where the dataset is, relative to the folder: a Zarr store
 *   folder (ending in `/`), or one file whose name a single-file input
 *   format names (`data/input-formats.js`: an `.h5ad`, a zipped Zarr store
 *   `.zarr.zip`, a `.loom`, …). It is written in canonical URL encoding (`cell%20atlas`),
 *   without `.`, `..`, a query or a fragment.
 * - `version` (optional, a store folder's only) names the content of the
 *   store: a trimmed nonempty text that two different contents never share
 *   (Cellucid's sample catalog writes each store's digest, made by the build
 *   that wrote it). A folder on a web host has no version of its own (its
 *   host's validators say when one file was written, not what the folder
 *   holds), so only under the one its catalog names is what is read and
 *   computed of it kept for a later visit, and what is kept of another
 *   version is stale (`data/anndata/open.js`, `source.version`). A file has
 *   a version of its own, its host's or its provider's, so a file entry names
 *   none.
 * - `cells` and `dimensions` (optional, together) are what a list says of the
 *   dataset beside its name: how many cells the file holds, and the
 *   dimensions of the embeddings it can be shown on (`[2, 3]`; `[]`: none).
 *   A dataset that states them is listed without reading its file.
 * - `session` (optional) is the dataset's default view: a `.cellucid-session`
 *   file applied when the dataset is opened from the catalog, with its exact
 *   byte length and lowercase SHA-256, which pin it to this catalog.
 * - `name` (optional) is the dataset's name as a person reads it, said
 *   before its file is read, and its name once opened when its file states
 *   none (a raw file has no `uns['cellucid']`).
 * - `citation` (optional, `{text, url?}`) and `license` (optional, the
 *   licence's name or SPDX id) attribute a file that states no citation of
 *   its own (a raw file has no `uns['cellucid']`): they are its citation
 *   where the dataset is shown (the dataset card, the cite dialog, a
 *   figure's provenance), the licence said after it, as a licence such as
 *   CC BY asks.
 *
 * No other key is read, and an unknown key is refused. A dataset's name,
 * description, citation and source are its file's own (`uns['cellucid']`,
 * else `uns['title']`; else the entry's `name`, else the file name). Describing the catalog (`describe`: a
 * linked folder) reads the metadata and `uns` of each file whose entry does not state `cells` and `dimensions`
 * (`describeAnnDataStore`), never its data; the page's samples are listed by their entries alone (`entries`).
 *
 * @module data/sources/anndata-catalog
 */

import {
  DataSourceError,
  explainedFailure,
  explainedSentence,
  fetchJson,
  isExplainedFailure,
  resolveUrl,
  dataSourceCodeOf,
} from '../data-source.js';
import { AnnDataReaderClient } from '../anndata-reader-client.js';
import {
  PORTABLE_DATASET_ID_RULE,
  citationText,
  isPortableDatasetId,
  requireCellucidFileMetadata,
} from '../anndata-cellucid-metadata.js';
import { describeRemoteFile } from './remote-file.js';
import { getProviderRegistry } from './registry.js';
import { COPY_UNREAD, UncheckedCopy, askOrCopy, copyAccess, openingOrCopy } from '../link-copy.js';
import { keepDatasetList, keepsAnyOf, keptDatasetList } from '../kept/link-copies.js';
import { releaseSourceAccessesOf } from './access.js';
import { storeIdentityOf } from './store-identity.js';
import { afterWholeFileOpened, downloadReason, keptCopyOf, wholeFileOf } from '../whole-download.js';
import { formatBytes } from '../../utils/format-units.js';
import { SharedWork, SharedWorks, abortReason, isCancellation, cancel, onAbort, requireSignalOrNull, throwIfAborted } from '../../utils/abort.js';
import { ANNDATA_SOURCE_TYPE, createAnnDataFileSource } from '../anndata-file-source.js';
import { CATALOG_FILENAME, fileFormatOfName, folderFormatOfName, openableNamesText, titleOfName } from '../input-formats.js';
import { getTransferLog } from '../transfer-log.js';
import { requireObjectKeys } from '../../utils/exact-record.js';

/** The one catalog schema this viewer reads. */
export const CATALOG_SCHEMA = 2;

const SESSION_EXTENSION = '.cellucid-session';
const SHA256 = /^[0-9a-f]{64}$/;

/** A refusal of what a catalog says: `code` names the rule it breaks (`DATA_SOURCE_ERROR_CODES`). */
function invalidCatalog(code, message, sourceType, details = {}) {
  return explainedFailure(
    `Invalid ${CATALOG_FILENAME}: ${message}.`,
    code,
    sourceType,
    details
  );
}

function requireCatalogKeys(value, required, optional, label, sourceType) {
  return requireObjectKeys(value, required, optional, label, (message, detail) =>
    invalidCatalog(detail.reason === 'keys' ? 'catalog-keys' : 'catalog-record', message.replace(/\.$/, ''), sourceType, detail));
}

/**
 * One canonical relative address below the catalog folder.
 *
 * @returns {string} The absolute URL it names
 */
function requireRelativePath(value, label, baseUrl, sourceType) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.startsWith('/') ||
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) ||
    /[?#\\\u0000-\u001f\u007f\s]/.test(value)
  ) {
    throw invalidCatalog('catalog-address', `${label} must be a relative address below the catalog folder; got ${JSON.stringify(value)}`, sourceType);
  }
  const segments = (value.endsWith('/') ? value.slice(0, -1) : value).split('/');
  for (const segment of segments) {
    let decoded = null;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      decoded = null;
    }
    if (
      decoded === null ||
      segment.length === 0 ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      encodeURIComponent(decoded) !== segment
    ) {
      throw invalidCatalog(
        'catalog-address-spelling',
        `${label} ${JSON.stringify(value)} must spell each part canonically (as encodeURIComponent writes it), ` +
        "without '.' or '..'",
        sourceType
      );
    }
  }
  const url = resolveUrl(baseUrl, value);
  if (!url.startsWith(baseUrl)) {
    throw invalidCatalog('catalog-address-outside', `${label} ${JSON.stringify(value)} must stay below the catalog folder`, sourceType);
  }
  return url;
}

/**
 * The form of one dataset path (`data/input-formats.js`): a store folder (a
 * path ending in "/"; its format is the one its name names, else the one its
 * content shows), or a file its name names (an `.h5ad`, a zipped Zarr
 * store, any other single-file format). The reader confirms either from the content.
 *
 * @param {string} path
 * @returns {Readonly<{format: string|null, layout: 'file'|'zip'|'folder'}>|null}
 */
export function catalogEntryForm(path) {
  if (path.endsWith('/')) {
    return Object.freeze({ format: folderFormatOfName(path)?.format ?? null, layout: 'folder' });
  }
  return fileFormatOfName(path);
}

/** The last part of a path, decoded: a file or folder name. */
function lastSegment(path) {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
  return decodeURIComponent(trimmed.slice(trimmed.lastIndexOf('/') + 1));
}

/** What a dataset is called when its file does not name itself. */
function nameOfPath(path) {
  return titleOfName(lastSegment(path));
}

/** A trimmed nonempty text, as a catalog's descriptive keys hold. */
function isTrimmedText(value) {
  return typeof value === 'string' && value.trim() !== '' && value === value.trim();
}

/** Whether a value is a list of dimensions as an entry states them: rising, each once, from 1, 2 and 3; empty for none. */
function isDimensionList(value) {
  return Array.isArray(value) && value.every((dimension, index) => [1, 2, 3].includes(dimension) && (index === 0 || dimension > value[index - 1]));
}

/** Whether a value is an absolute http(s) address. */
function isWebAddress(value) {
  if (typeof value !== 'string') return false;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * The attribution a catalog gives one entry, as the one line a provider's
 * citation is (what an opening offers `finalizeDirectIdentity` as the
 * provider's citation): the citation's text and address, then its licence.
 * Null when the entry gives neither.
 *
 * @param {{citation: {text: string, url: string|null}|null, license: string|null}} entry
 * @returns {string|null}
 */
export function catalogAttribution({ citation, license }) {
  const parts = [citationText(citation), license === null ? null : `License: ${license}.`].filter(part => part !== null);
  return parts.length === 0 ? null : parts.join(' ');
}

/**
 * Check one `datasets.json` and resolve its addresses.
 *
 * @param {unknown} catalog
 * @param {string} baseUrl - The catalog folder's URL, ending in '/'
 * @param {string} sourceType
 * @returns {Readonly<{default: string|null, datasets: ReadonlyArray<Readonly<Object>>}>}
 */
export function validateAnnDataCatalog(catalog, baseUrl, sourceType) {
  requireCatalogKeys(catalog, ['schema', 'datasets'], ['default'], 'the catalog', sourceType);
  if (catalog.schema !== CATALOG_SCHEMA) {
    throw invalidCatalog(
      'catalog-schema',
      `schema is ${JSON.stringify(catalog.schema)}; this viewer reads schema ${CATALOG_SCHEMA}` +
      (Number.isSafeInteger(catalog.schema) && catalog.schema > CATALOG_SCHEMA ? ', so open it in a newer Cellucid' : ''),
      sourceType
    );
  }
  if (!Array.isArray(catalog.datasets) || catalog.datasets.length === 0) {
    throw invalidCatalog('catalog-empty', 'datasets must list one dataset or more', sourceType);
  }
  const ids = new Set();
  const urls = new Set();
  const datasets = catalog.datasets.map((entry, index) => {
    const label = `datasets[${index}]`;
    requireCatalogKeys(entry, ['id', 'path'], ['version', 'cells', 'dimensions', 'session', 'name', 'citation', 'license'], label, sourceType);
    // Its name as a person reads it (the dataset's own, `uns['cellucid']['name']`): what the picker
    // and the opening say before its file is read, so neither shows the dataset's id.
    if (Object.hasOwn(entry, 'name') && (typeof entry.name !== 'string' || entry.name.trim() === '' || entry.name !== entry.name.trim())) {
      throw invalidCatalog('catalog-name', `${label}.name must be the dataset's name, a trimmed nonempty text`, sourceType);
    }
    if (Object.hasOwn(entry, 'cells') !== Object.hasOwn(entry, 'dimensions')) {
      throw invalidCatalog('catalog-list-facts', `${label} states ${Object.hasOwn(entry, 'cells') ? 'cells without dimensions' : 'dimensions without cells'}: what a list says of a dataset is both or neither`, sourceType);
    }
    if (Object.hasOwn(entry, 'cells') && !(Number.isSafeInteger(entry.cells) && entry.cells > 0)) {
      throw invalidCatalog('catalog-cells', `${label}.cells must be how many cells the dataset holds, a positive whole number; got ${JSON.stringify(entry.cells)}`, sourceType);
    }
    if (Object.hasOwn(entry, 'dimensions') && !isDimensionList(entry.dimensions)) {
      throw invalidCatalog('catalog-dimensions', `${label}.dimensions must be the dimensions of the dataset's embeddings, rising and each once, from 1, 2 and 3; got ${JSON.stringify(entry.dimensions)}`, sourceType);
    }
    let citation = null;
    if (Object.hasOwn(entry, 'citation')) {
      requireCatalogKeys(entry.citation, ['text'], ['url'], `${label}.citation`, sourceType);
      if (!isTrimmedText(entry.citation.text)) throw invalidCatalog('catalog-citation-text', `${label}.citation.text must be how to cite the dataset, a trimmed nonempty text`, sourceType);
      if (Object.hasOwn(entry.citation, 'url') && !isWebAddress(entry.citation.url)) {
        throw invalidCatalog('catalog-citation-url', `${label}.citation.url must be an absolute http(s) address; got ${JSON.stringify(entry.citation.url)}`, sourceType);
      }
      citation = Object.freeze({ text: entry.citation.text, url: entry.citation.url ?? null });
    }
    if (Object.hasOwn(entry, 'license') && !isTrimmedText(entry.license)) {
      throw invalidCatalog('catalog-license', `${label}.license must name the dataset's license, a trimmed nonempty text`, sourceType);
    }
    if (!isPortableDatasetId(entry.id)) {
      throw invalidCatalog('catalog-dataset-id', `${label}.id ${JSON.stringify(entry.id)} must be ${PORTABLE_DATASET_ID_RULE}`, sourceType);
    }
    if (ids.has(entry.id)) throw invalidCatalog('catalog-dataset-id-twice', `dataset id '${entry.id}' is listed twice`, sourceType);
    ids.add(entry.id);
    const url = requireRelativePath(entry.path, `dataset '${entry.id}' path`, baseUrl, sourceType);
    const form = catalogEntryForm(entry.path);
    if (form === null) {
      throw invalidCatalog(
        'catalog-path-format',
        `dataset '${entry.id}' path ${JSON.stringify(entry.path)} must name a store folder (ending in "/") or ` +
        `${openableNamesText({ layouts: ['file', 'zip'] })}`,
        sourceType
      );
    }
    if (urls.has(url)) throw invalidCatalog('catalog-path-twice', `dataset '${entry.id}' path is listed twice`, sourceType);
    urls.add(url);
    if (Object.hasOwn(entry, 'version')) {
      if (form.layout !== 'folder') {
        throw invalidCatalog('catalog-file-version', `dataset '${entry.id}' names a version, which only a store folder's entry names: a file's version is its host's or its provider's`, sourceType);
      }
      if (!isTrimmedText(entry.version)) throw invalidCatalog('catalog-version', `dataset '${entry.id}' version must name the store's content, a trimmed nonempty text`, sourceType);
    }
    let session = null;
    if (Object.hasOwn(entry, 'session')) {
      requireCatalogKeys(entry.session, ['path', 'bytes', 'sha256'], [], `dataset '${entry.id}' session`, sourceType);
      const sessionUrl = requireRelativePath(entry.session.path, `dataset '${entry.id}' session path`, baseUrl, sourceType);
      if (!entry.session.path.endsWith(SESSION_EXTENSION)) {
        throw invalidCatalog('catalog-session-path', `dataset '${entry.id}' session path must name a ${SESSION_EXTENSION} file`, sourceType);
      }
      if (!Number.isSafeInteger(entry.session.bytes) || entry.session.bytes < 1) {
        throw invalidCatalog('catalog-session-bytes', `dataset '${entry.id}' session bytes must be the file's exact positive byte length`, sourceType);
      }
      if (typeof entry.session.sha256 !== 'string' || !SHA256.test(entry.session.sha256)) {
        throw invalidCatalog('catalog-session-sha256', `dataset '${entry.id}' session sha256 must be one lowercase SHA-256 digest`, sourceType);
      }
      session = Object.freeze({ url: sessionUrl, bytes: entry.session.bytes, sha256: entry.session.sha256 });
    }
    return Object.freeze({
      id: entry.id,
      path: entry.path,
      url,
      name: lastSegment(entry.path),
      title: entry.name ?? null,
      form,
      version: entry.version ?? null,
      cells: entry.cells ?? null,
      dimensions: entry.dimensions === undefined ? null : Object.freeze([...entry.dimensions]),
      session,
      citation,
      license: entry.license ?? null,
    });
  });
  if (Object.hasOwn(catalog, 'default') && !ids.has(catalog.default)) {
    throw invalidCatalog('catalog-default', `default ${JSON.stringify(catalog.default)} must be the id of a listed dataset`, sourceType);
  }
  return Object.freeze({ default: catalog.default ?? null, datasets: Object.freeze(datasets) });
}

/**
 * Fetch and check the catalog of one folder. A folder without one is a
 * NOT_FOUND `DataSourceError`, which each caller explains in its own words.
 * When its host does not answer, the list last read there is checked as it
 * is and marked `unchecked` (`../link-copy.js`).
 *
 * @param {string} baseUrl - The folder's URL, ending in '/'
 * @param {string} sourceType
 * @param {AbortSignal|null} signal
 * @param {{askOnce?: boolean}} [options] - `askOnce` for a person's retry:
 *   a busy host is reported at once, not asked again (`fetchCatalogFile`)
 * @returns {Promise<ReturnType<typeof validateAnnDataCatalog> & {unchecked?: UncheckedList}>}
 */
export async function fetchAnnDataCatalog(baseUrl, sourceType, signal, { askOnce = false } = {}) {
  const url = resolveUrl(baseUrl, CATALOG_FILENAME);
  const read = async (asked, once) => {
    const list = await fetchJson(url, sourceType, { signal: asked, askOnce: once });
    const catalog = validateAnnDataCatalog(list, baseUrl, sourceType);
    void keepDatasetList(url, list);
    return catalog;
  };
  const { value } = await askOrCopy({
    ask: asked => read(asked, askOnce),
    async copy({ why, asking }) {
      const kept = await keptDatasetList(url);
      if (!kept) return kept;
      const catalog = validateAnnDataCatalog(kept.list, baseUrl, sourceType);
      // Read again once for every dataset that asks for it, first by the request still under way.
      const again = new SharedWorks({ keep: true });
      let first = asking;
      const start = ({ signal: asked }) => {
        const running = first;
        first = null;
        if (running === null) return read(asked, false);
        onAbort(asked, () => running.going.abort(asked.reason));
        return running.answer;
      };
      return Object.freeze({
        ...catalog,
        unchecked: Object.freeze({ checkedAt: kept.checkedAt, why, ask: asked => again.run(url, start, { signal: asked }) }),
      });
    },
  }, { signal });
  return value;
}

/**
 * A dataset list that is this browser's copy: when its host last answered
 * with it, why it does not now, and the list asked for again.
 *
 * @typedef {Readonly<{checkedAt: number, why: import('../link-copy.js').NoAnswer,
 *   ask: (signal: AbortSignal|null) => Promise<ReturnType<typeof validateAnnDataCatalog>>}>} UncheckedList
 */

/**
 * The provider an opening asks for an entry's version, `{provider, value}`:
 * the one its address belongs to, when it names a file's or a folder's
 * content (its `keyOf`; GitHub: the commit that last wrote it; Hugging Face:
 * its LFS hash or git tree), which a plain request to the entry's address
 * cannot see. Else null.
 */
function contentProviderOf(entry) {
  try {
    const resolved = getProviderRegistry().resolve(entry.url);
    return typeof resolved.provider.keyOf === 'function' ? resolved : null;
  } catch {
    return null;
  }
}

/**
 * An entry's source as its provider opens it (`providers/github.js`,
 * `providers/huggingface.js`), or null when its address belongs to no
 * provider that names content. A file: `{file}` (or the copy downloaded
 * whole, for a host that serves no part, its bytes counted in Transfers
 * under `transferKeyOf(url)`); a folder: `{url, name, version, key}`. With
 * `keep`, a reader source's.
 */
async function providerSourceOf(entry, signal, opening, transferKeyOf) {
  const resolved = contentProviderOf(entry);
  if (resolved === null) return null;
  const { opening: opened, keep } = await openingOrCopy({
    provider: resolved.provider, locator: resolved.locator, ask: asked => resolved.provider.open(resolved.value, { signal: asked }),
  }, { signal });
  if (entry.form.layout === 'folder') {
    const store = opened?.store ?? null;
    if (store === null) return null;
    return {
      source: {
        url: store.url,
        name: entry.name,
        ...(typeof store.version === 'string' ? { version: store.version } : {}),
        ...(typeof store.key === 'string' ? { key: store.key } : {}),
        ...(store.access == null ? {} : { access: store.access }),
      },
      keep,
    };
  }
  const described = opened?.file ?? null;
  if (described?.resource == null) return null;
  if (described.transport !== 'download') return { source: { file: described.resource }, keep };
  return { source: { file: await wholeEntry(described.resource, entry, { signal, opening, transferKeyOf }) }, keep };
}

/** An entry's file, whole (`wholeFileOf`); one that does not arrive lets its access go. */
async function wholeEntry(resource, entry, { signal, opening, transferKeyOf }) {
  try {
    return await wholeFileOf(resource, { format: entry.form.format, title: titleOf(entry), signal, opening, transferKey: transferKeyOf(resource.url) });
  } catch (error) {
    releaseSourceAccessesOf({ file: resource });
    throw error;
  }
}

/** What a dataset is called when its file does not name itself: the catalog's name for it, else its file's. */
const titleOf = entry => entry.title ?? nameOfPath(entry.path);

/** What a list says of an entry by the catalog alone: its counts and its dimensions null where the entry states none. */
function summaryOf(entry) {
  return Object.freeze({
    id: entry.id,
    name: titleOf(entry),
    description: '',
    stats: Object.freeze({ n_cells: entry.cells, n_genes: null }),
    dimensions: entry.dimensions,
  });
}

/** The Transfers entry an opening of a catalog entry reads into (`transfer-log.js`), but its label. */
function transferOf(entry) {
  return Object.freeze({
    key: entry.url,
    why: entry.form.layout === 'folder'
      ? 'reading on demand: only the chunks each view needs'
      : 'reading on demand: only what each view needs',
    mode: 'in-place',
    total: null,
  });
}

/** The provider citation an opening of a catalog entry offers its file (`catalogAttribution`). */
function attributionOf(entry) {
  const citation = catalogAttribution(entry);
  return citation === null ? {} : { citation };
}

/**
 * @typedef {Object} UnlistedDataset - A dataset of a catalog whose file could not be read to list it. The catalog
 *   still holds it: opening it reads the file again, and fails with that file's own reason.
 * @property {string} id
 * @property {string} name - As the catalog names it
 * @property {DataSourceError} error
 */

/**
 * @typedef {Object} CatalogListing
 * @property {ReadonlyArray<Object>} datasets
 * @property {ReadonlyArray<Readonly<UnlistedDataset>>} unlisted
 */

/**
 * The datasets of a listing; a catalog none of whose files can be read is
 * itself what failed, with the reason of its first one.
 *
 * @param {CatalogListing} listing
 * @returns {ReadonlyArray<Object>}
 */
export function requireListed({ datasets, unlisted }) {
  if (datasets.length === 0) throw unlisted[0].error;
  return datasets;
}

export class AnnDataCatalog {
  /**
   * @param {Object} options
   * @param {string} options.baseUrl - The catalog folder, ending in '/'
   * @param {ReturnType<typeof validateAnnDataCatalog>} options.catalog
   * @param {string} options.sourceType - The owning source's type, for errors
   * @param {string} options.sourceName - What the dataset panel names the
   *   source when a file does not name its own (`uns['cellucid']['source']`)
   */
  constructor({ baseUrl, catalog, sourceType, sourceName }) {
    this.baseUrl = baseUrl;
    this.catalog = catalog;
    this._sourceType = sourceType;
    this._sourceName = sourceName;
    /**
     * @type {Map<string, SharedWork>} Remote file descriptions by id, while
     * each is being made: the listing and an opening under way at once share
     * one, and every later reader source describes its file again, so its
     * version is the host's at that opening, never one an earlier opening
     * or listing read.
     */
    this._resources = new Map();
    /** @type {Map<string, Promise<{source: Object, metadata: Object, transfer: Object}>>} */
    this._opened = new Map();
    /** @type {Map<string, Object>} The AnnData source of each dataset whose opening finished */
    this._settled = new Map();
    /** @type {Map<string, Object>} What `describe` read of each dataset, by id: a later listing reads the others only */
    this._listed = new Map();
    /** @type {WeakMap<Promise<Object>, Object>} Who still wants each opening (`open`) */
    this._wanted = new WeakMap();
    this._closed = false;
  }

  /** The dataset the catalog opens on: the one it names, else its only one; null where it leaves the choice to the person. */
  get defaultDatasetId() {
    const { default: named, datasets } = this.catalog;
    return named ?? (datasets.length === 1 ? datasets[0].id : null);
  }

  /** Whether the catalog lists `datasetId`. */
  has(datasetId) {
    return this.catalog.datasets.some(entry => entry.id === datasetId);
  }

  /** @private */
  _entry(datasetId) {
    const entry = this.catalog.datasets.find(candidate => candidate.id === datasetId);
    if (entry === undefined) {
      throw new DataSourceError(
        `Dataset '${datasetId}' is not in ${CATALOG_FILENAME}`,
        'catalog-no-such-dataset',
        this._sourceType,
        { datasetId }
      );
    }
    return entry;
  }

  /**
   * What the reader opens for one dataset of the catalog
   * (`AnnDataReaderClient.open`), as every opening of it uses it: the
   * page's (`open`) and a reference's (`app/compute/reference.js`). Its
   * `source` is the remote file (described, with its size and version, by
   * the opening or listing that asks for it) or the store folder. The
   * listing and an opening under way at once may both wait for one
   * description: each stops waiting with its own signal, and the
   * description stops only when none waits any more (a listing abandoned
   * because another sample failed leaves an opening's description running).
   * A file on a host that serves only whole files is downloaded by an
   * opening, never by a listing (`listing`), which reads only what an
   * earlier opening kept of it.
   *
   * @param {string} datasetId
   * @param {{signal?: AbortSignal|null, listing?: boolean,
   *   opening?: {step?: (text: string) => void, notice?: (text: string|null) => void}|null,
   *   counting?: import('../anndata-reader-client.js').TransferCounting|null}} [options] -
   *   `opening`: where a whole download says its steps (`whole-download.js`; the opening under way by default);
   *   `counting`: a reader's Transfers entry of its own, begun before anything is downloaded whole
   * @returns {Promise<import('../anndata-reader-client.js').ReaderSource>}
   */
  async readerSourceOf(datasetId, { signal = null, listing = false, opening = null, counting = null } = {}) {
    const entry = this._entry(datasetId);
    const transfer = transferOf(entry);
    const title = titleOf(entry);
    counting?.begin(transfer, title);
    const transferKeyOf = counting === null ? url => url : counting.keyOf;
    const { source, keep } = await this._sourceOf(entry, signal, { listing, opening, transferKeyOf });
    return Object.freeze({
      source,
      keep,
      expect: entry.form,
      // A catalog is on a web host: a refusal's advice is what can be done from a link.
      fromLink: true,
      datasetId: entry.id,
      defaultDatasetId: null,
      title,
      attribution: Object.freeze({ name: this._sourceName, url: entry.url, filename: entry.name, ...attributionOf(entry) }),
      transfer,
      resources: Object.freeze(source.file === undefined ? [] : [source.file]),
    });
  }

  /** The reader's `source` of one entry, and its `keep` (`readerSourceOf`). @private */
  async _sourceOf(entry, signal, { listing, opening, transferKeyOf }) {
    // An opening of an entry its provider names by content (a catalog on
    // GitHub or Hugging Face) asks the provider, as a link to it does: the
    // same identity whichever way the dataset is reached, and a version
    // that names its content (else nothing of it would be kept across
    // visits). A listing never asks a provider (one request each).
    const routed = listing ? null : await providerSourceOf(entry, signal, opening, transferKeyOf);
    if (routed !== null) return routed;
    // A store folder is known across visits by the version its catalog names, else by this opening alone.
    if (entry.form.layout === 'folder') return { source: await this._storeOf(entry), keep: async () => {} };
    const { opening: opened, keep } = await openingOrCopy({
      provider: { id: 'url' }, locator: entry.url, ask: async asked => {
        const file = await this._describeFile(entry, asked);
        return { title: file.title, file, attribution: file.attribution };
      },
    }, { signal });
    const { resource, transport } = opened.file;
    if (transport !== 'download') return { source: { file: resource }, keep };
    // A host that serves no part of the file. The listing reads only what
    // an earlier opening kept of it, never the whole file; an opening
    // downloads it whole, once (`whole-download.js`), saying so up front.
    if (!listing) return { source: { file: await wholeEntry(resource, entry, { signal, opening, transferKeyOf }) }, keep };
    const kept = await keptCopyOf(resource, { format: entry.form.format });
    if (kept) return { source: { file: kept }, keep };
    releaseSourceAccessesOf({ file: resource });
    const onlyWhole = `${resource.compression === undefined ? `${new URL(entry.url).host} serves ${entry.path}` : `${entry.path} can be read`} ` +
      `only whole (${downloadReason(resource, 'its host')})`;
    // A storage that says nothing has not said that nothing is kept: no download is advised for it.
    if (kept === undefined) {
      throw explainedFailure(`${onlyWhole}. ${COPY_UNREAD}`, 'link-copy-unread', this._sourceType, { datasetId: entry.id, url: entry.url });
    }
    throw explainedFailure(
      `${onlyWhole}, so the ` +
      `catalog cannot read what it holds without downloading all of it (${formatBytes(resource.size)}). Open the ` +
      `file by its own link, which downloads it once and keeps it, or host the catalog where parts of files are ` +
      'served (GitHub, Zenodo, Hugging Face, a static web server).',
      'catalog-compression-unreadable',
      this._sourceType,
      { datasetId: entry.id, url: entry.url }
    );
  }

  /**
   * One entry's store folder. Its version is the one the catalog names, so
   * under a list that is this browser's copy (`unchecked`) nothing is asked
   * of its host before the list, read again, names the same one.
   * @private
   */
  async _storeOf(entry) {
    const store = { url: entry.url, name: entry.name, ...(entry.version === null ? {} : { version: entry.version }) };
    const list = this.catalog.unchecked;
    if (list === undefined || entry.version === null) return store;
    const { host } = new URL(entry.url);
    const copy = new UncheckedCopy({
      name: titleOf(entry),
      host,
      checkedAt: list.checkedAt,
      why: list.why,
      held: () => keepsAnyOf(storeIdentityOf(store)),
      ask: async signal => {
        const now = (await list.ask(signal)).datasets.find(({ id }) => id === entry.id);
        if (now === undefined) {
          throw explainedFailure(`${titleOf(entry)} is no longer in the dataset list at ${host}.`, 'catalog-no-such-dataset', this._sourceType, { datasetId: entry.id });
        }
        return { store: { url: now.url, version: now.version } };
      },
      compare: ({ store: now }) => (now.version === null ? null : now.version === entry.version && now.url === entry.url),
    });
    return { ...store, access: copyAccess(copy, null, answer => answer.store) };
  }

  /** One entry's file, described by its host: asked once by a listing and an opening under way at once. @private */
  _describeFile(entry, signal) {
    let described = this._resources.get(entry.id);
    if (described === undefined || described.abandoned) {
      const work = new SharedWork(workSignal => describeRemoteFile({
        url: entry.url,
        // Filed under its address, as a link to the file is (`providers/http.js`):
        // a dataset id names a dataset in this catalog, not where its bytes are.
        id: `url:${encodeURIComponent(entry.url)}`,
        name: entry.name,
        attribution: { title: nameOfPath(entry.path), url: entry.url },
        signal: workSignal,
      }));
      this._resources.set(entry.id, work);
      const made = () => {
        if (this._resources.get(entry.id) === work) this._resources.delete(entry.id);
      };
      work.promise.then(made, made);
      described = work;
    }
    return described.join(signal);
  }

  /**
   * One entry's file id, checked against the catalog's.
   * @private
   */
  _requireAgreeingId(entry, fileId) {
    if (fileId !== null && fileId !== entry.id) {
      throw explainedFailure(
        `${CATALOG_FILENAME} lists ${entry.path} as dataset '${entry.id}', but the file states the id ` +
        `'${fileId}' (uns['cellucid']['id']). List it under the id the file states.`,
        'catalog-id-mismatch',
        this._sourceType,
        { datasetId: entry.id, fileId }
      );
    }
  }

  /**
   * The datasets as `datasets.json` itself lists them, in catalog order: the
   * name the catalog gives it, else one taken from its path, with its cells
   * and dimensions where its entry states them, else null. Nothing is read.
   *
   * @returns {ReadonlyArray<import('../data-source.js').DatasetSummary>}
   */
  entries() {
    return Object.freeze(this.catalog.datasets.map(summaryOf));
  }

  /**
   * What the dataset picker lists about every dataset, in catalog order: its
   * entry where that states the cells and dimensions, else what its file's
   * metadata and `uns` say. A file that cannot be described takes none of
   * the others with it: its dataset is among the `unlisted`, by the name the
   * catalog gives it and why (`requireListed` is the rule for a catalog none
   * of whose files can). Called again, it reads only what it has not listed.
   *
   * @param {AbortSignal|null} signal
   * @returns {Promise<CatalogListing>}
   */
  async describe(signal) {
    requireSignalOrNull(signal, 'A catalog listing signal');
    throwIfAborted(signal);
    // Its worker starts with the first file read: none where every entry says its own.
    const client = new AnnDataReaderClient();
    /** @type {Map<string, DataSourceError>} */
    const failures = new Map();
    let stopped = null;
    try {
      await Promise.all(this.catalog.datasets.filter(entry => !this._listed.has(entry.id)).map(async entry => {
        try {
          this._listed.set(entry.id, await this._describeEntry(client, entry, signal));
        } catch (error) {
          if (isCancellation(error)) stopped ??= error;
          else failures.set(entry.id, this._unlistedError(entry, error));
        }
      }));
    } finally {
      client.close();
    }
    throwIfAborted(signal);
    if (stopped !== null) throw stopped;
    const datasets = [];
    const unlisted = [];
    for (const entry of this.catalog.datasets) {
      const listed = this._listed.get(entry.id);
      if (listed !== undefined) datasets.push(listed);
      else unlisted.push(Object.freeze({ id: entry.id, name: titleOf(entry), error: failures.get(entry.id) }));
    }
    return Object.freeze({ datasets: Object.freeze(datasets), unlisted: Object.freeze(unlisted) });
  }

  /** What the picker lists about one entry (`describe`). @private */
  async _describeEntry(client, entry, signal) {
    if (entry.cells !== null) return summaryOf(entry);
    const listed = await this._listedFromOpen(entry);
    if (listed !== null) return listed;
    const { source, title, keep } = await this.readerSourceOf(entry.id, { signal, listing: true });
    // What it keeps is named as the catalog names the dataset, and said to be only listed (`keptAbout`):
    // the opened dataset's once one is kept, wherever its opening files it (`opensAs`).
    const provided = contentProviderOf(entry);
    const opensAs = provided === null ? null : provided.provider.keyOf(provided.value);
    let described;
    try {
      described = await client.describe(source, { signal, expect: entry.form, title, opensAs });
    } finally {
      releaseSourceAccessesOf(source);
    }
    void keep({ title, listing: true, opensAs });
    const file = requireCellucidFileMetadata(described.cellucid, ANNDATA_SOURCE_TYPE);
    this._requireAgreeingId(entry, file.id);
    return Object.freeze({
      id: entry.id,
      name: file.name ?? described.title ?? entry.title ?? nameOfPath(entry.path),
      description: file.description ?? '',
      stats: Object.freeze({
        n_cells: described.nObs,
        n_genes: described.hasExpressionMatrix ? described.nVars : 0,
      }),
    });
  }

  /**
   * Why one entry could not be listed. The message (Details, the log) keeps
   * the cause's own words; the person is told which dataset (`unlisted`) and
   * why in the cause's terms (`describeDataSourceFailure`), never by a URL.
   * @private
   */
  _unlistedError(entry, error) {
    const first = error instanceof AggregateError && error.errors[0] instanceof Error
      ? error.errors[0]
      : error;
    return new DataSourceError(
      `Dataset '${entry.id}' (${entry.path}) cannot be listed: ${error?.message ?? error}`,
      dataSourceCodeOf(first, 'catalog-entry-unlisted'),
      this._sourceType,
      { ...first?.details, datasetId: entry.id, path: entry.path, unlisted: entry.id, cause: error }
    );
  }

  /**
   * What the listing says about one entry, taken from its opening when the
   * entry is open or being opened (its file is not read a second time), else
   * null once every opening under way has settled: the other files are read
   * for the listing only after the dataset being opened has what it shows
   * first, so their reads never compete with it.
   * @private
   */
  async _listedFromOpen(entry) {
    for (let pending = [...this._opened.values()]; pending.length > 0; ) {
      await Promise.allSettled(pending);
      const next = [...this._opened.values()];
      pending = next.filter(opening => !pending.includes(opening));
    }
    const opening = this._opened.get(entry.id);
    if (opening === undefined) return null;
    let opened;
    try {
      opened = await opening;
    } catch {
      // Its failure is the open's to report; the listing reads the file itself.
      return null;
    }
    const { source, metadata } = opened;
    return Object.freeze({
      id: entry.id,
      name: metadata.name,
      description: source.getAdapter().getFileMetadata().description ?? '',
      // The listing describes the file: every cell of it, as the entries
      // not open are described, even while a subsample of it is open (the
      // picker says the open cells of it: `dataset-controls.js`).
      stats: Object.freeze({ n_cells: source.getCellSubset?.()?.nObs ?? metadata.stats.n_cells, n_genes: metadata.stats.n_genes }),
    });
  }

  /**
   * Open one dataset completely, once: its AnnData source and identity. A
   * failed open is forgotten, so choosing it again retries.
   *
   * Every caller passes the signal of its own reason to want the dataset (a
   * dataset change, which a newer choice replaces), or null to want it until
   * it is released. An opening still under way stops as soon as no caller
   * wants it any more, so a superseded choice neither keeps reading nor keeps
   * its opening on screen; once it has opened, it stays until released.
   *
   * @param {string} datasetId
   * @param {AbortSignal|null} [signal]
   * @returns {Promise<{source: Object, metadata: Object}>}
   */
  open(datasetId, signal = null) {
    if (this._closed) throw new Error('The catalog was closed.');
    requireSignalOrNull(signal, 'A catalog open signal');
    const entry = this._entry(datasetId);
    // A caller that no longer wants it starts nothing.
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    let opening = this._opened.get(datasetId);
    let wanted = opening === undefined ? undefined : this._wanted.get(opening);
    if (opening === undefined || wanted.controller.signal.aborted) {
      const controller = new AbortController();
      wanted = { controller, always: false, callers: new Map(), settled: false };
      const current = this._open(entry, controller.signal);
      opening = current;
      this._opened.set(datasetId, current);
      this._wanted.set(current, wanted);
      const settle = () => {
        wanted.settled = true;
        for (const stopWaiting of wanted.callers.values()) stopWaiting();
        wanted.callers.clear();
      };
      current.then(settle, () => {
        settle();
        if (this._opened.get(datasetId) === current) this._opened.delete(datasetId);
      });
    }
    if (signal === null) {
      wanted.always = true;
    } else if (!wanted.settled && !wanted.callers.has(signal)) {
      const state = wanted;
      const stopWaiting = onAbort(signal, () => {
        state.callers.delete(signal);
        if (!state.settled && !state.always && state.callers.size === 0) {
          state.controller.abort(signal.reason);
        }
      });
      state.callers.set(signal, stopWaiting);
    }
    return opening;
  }

  /** @private */
  async _open(entry, signal) {
    const transfer = getTransferLog().begin({ ...transferOf(entry), label: nameOfPath(entry.path) });
    const source = createAnnDataFileSource();
    try {
      try {
        const read = await this.readerSourceOf(entry.id, { signal });
        const options = {
          signal,
          datasetId: read.datasetId,
          name: read.title,
          preferFileName: true,
          description: '',
          source: read.attribution,
          expect: read.expect,
        };
        if (entry.form.layout === 'folder') {
          await source.loadRemoteFolder(read.source, options);
        } else {
          await source.loadFile(read.source.file, options);
          await afterWholeFileOpened(read.resources, source.describeStorage()?.conversion ?? null);
        }
        void read.keep({ title: read.title });
      } catch (error) {
        throw this._namedOpenFailure(entry, error);
      }
      this._requireAgreeingId(entry, source.getAdapter().getFileMetadata().id);
      const metadata = await source.getMetadata(entry.id);
      getTransferLog().rename(transfer, metadata.name);
      if (this._closed) throw new Error('The catalog was closed.');
      this._settled.set(entry.id, source);
      return { source, metadata, transfer };
    } catch (error) {
      source.clear();
      getTransferLog().finish(transfer, { error });
      throw error;
    }
  }

  /**
   * A failure reading one listed file, naming the file. A catalog
   * lists many files, and what a format package says ("The selected file is
   * not a valid HDF5/H5AD file") does not say which one. The cause's code and
   * details (an HTTP status, `explained`) are kept, so it is classified and
   * shown as before, an explained one in its own sentence
   * (`explainedSentence`); a canceled open stays a cancellation.
   * @private
   */
  _namedOpenFailure(entry, error) {
    if (!(error instanceof Error) || isCancellation(error)) return error;
    const first = error instanceof AggregateError && error.errors[0] instanceof Error
      ? error.errors[0]
      : error;
    return new DataSourceError(
      `${entry.path} (dataset '${entry.id}' in ${CATALOG_FILENAME}): ${first.message}`,
      dataSourceCodeOf(first, 'catalog-entry-unopened'),
      this._sourceType,
      {
        ...first.details,
        ...(isExplainedFailure(first) ? { sentence: explainedSentence(first) } : {}),
        datasetId: entry.id,
        path: entry.path,
        cause: error,
      }
    );
  }

  /**
   * The open AnnData source of one dataset, or null when it is not open.
   *
   * @param {string} datasetId
   * @returns {Object|null}
   */
  openedSource(datasetId) {
    return this._settled.get(datasetId) ?? null;
  }

  /** Whether it holds no dataset, open or opening. */
  get idle() {
    return this._opened.size === 0;
  }

  /**
   * The default view of one dataset (`session`), or null.
   *
   * @param {string} datasetId
   * @returns {Readonly<{url: string, bytes: number, sha256: string}>|null}
   */
  sessionOf(datasetId) {
    return this._entry(datasetId).session;
  }

  /**
   * Release every dataset open or opening but `needed`.
   *
   * @param {ReadonlySet<string>} needed - Dataset ids
   */
  releaseExcept(needed) {
    for (const [datasetId, opening] of this._opened) {
      if (needed.has(datasetId)) continue;
      this._opened.delete(datasetId);
      this._settled.delete(datasetId);
      // Released while still opening: it stops where it is.
      const wanted = this._wanted.get(opening);
      if (wanted !== undefined && !wanted.settled) cancel(wanted.controller, 'closed', 'The dataset was released while opening.');
      opening.then(
        ({ source, transfer }) => {
          // An opening still under way when it was released settles here.
          if (this._settled.get(datasetId) === source) this._settled.delete(datasetId);
          source.clear();
          getTransferLog().finish(transfer);
        },
        () => {}
      );
    }
  }

  /** Release everything; the catalog cannot open datasets afterwards. */
  close() {
    this._closed = true;
    this.releaseExcept(new Set());
  }
}
