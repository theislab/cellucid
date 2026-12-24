/**
 * A served AnnData store: the dataset a Cellucid server -- Python's
 * (`cellucid serve`, `serve_anndata()`, `show_anndata()`) or the R package's
 * viewer (`cellucid_view()`, `cellucid_serve()`) -- declares in
 * `_cellucid/datasets` with an `anndata` member. The server computes nothing:
 * it names the dataset, serves the store's bytes, and states the launch
 * choices. The browser's AnnData reader reads the store in place, with range
 * requests, exactly as it reads a linked file -- under the server's dataset id
 * and name, so sessions and community annotations keep matching.
 *
 * `anndata` is
 *
 *     {
 *       file: {url, kind, layout: 'file'|'zip'|'folder', size?, etag?, files?, version?},
 *       defaults: {embedding1d?, embedding2d?, embedding3d?, knn?, modality?,
 *                  expression?, geneIdColumn?, latentKey?, vectorFieldDefault?,
 *                  obsKeys?, normalizeEmbeddings?, centroidMinPoints?}
 *     }
 *
 * `kind` is an input format id and `layout` one of the layouts that format
 * arrives in (`data/input-formats.js`: `h5ad` as a `file`, `zarr` as a `zip`
 * or a `folder`, `rds` as a `file`, `mtx` as a `folder`). `defaults` are the
 * AnnData launch defaults (`requireAnnDataLaunchDefaults` in
 * `base-anndata-adapter.js`).
 *
 * A folder that is not a Zarr store (a MatrixMarket folder, a Cell Ranger
 * `outs/`) lists its files, `files: [{path, size, etag}]`, because a browser
 * cannot list a folder; each is read at `<url><path>` (`loadRemoteFileSet`).
 * A Zarr store folder lists nothing: its consolidated metadata names its
 * keys, and its version is that metadata's validator (`http.js` `version()`).
 * That one tells whether the store changed while it is read; whether it is
 * the store of an earlier visit it does not. A store the server makes of one
 * file (one not in priority order) says so: `version` names that file's
 * version and what makes the store of it, so what is computed on it is found
 * again after a reload and by a later server. One made of an object in
 * memory, or of a folder, has none, and what is computed on it lasts as long
 * as it is open.
 *
 * `file.url` is the store's route relative to the server's base URL (the
 * server cannot know the address a browser reaches it by: a tunnel, a proxy).
 * `size` and `etag` are given for a file and absent for a folder: `etag` is
 * the strong validator the server answers the file's bytes with, read from
 * the file when the list is asked for (its size, modification and
 * status-change times, and inode where the platform has one), so a file
 * rewritten in place or replaced has a new one. It is the version of the
 * file's identity: what this browser keeps of a served file -- a kept gene
 * index, a converted store; never its bytes (`keptParts: false`, below:
 * a copy of a file on this machine spares no download) -- is filed under it
 * and kept for later visits, and a changed file is a new version, never read into
 * what was kept of the old one; a response with another `ETag` is refused
 * (`httpByteSource`). Each default the server
 * states is passed to the AnnData data source as `options.defaults`, and on to
 * the adapter, and overrides the store's own `uns['cellucid']` defaults; one
 * it does not state follows the store's, else the adapter's own rule.
 *
 * @module data/served-anndata
 */

import { DataSourceError } from './data-source.js';
import { requireAnnDataLaunchDefaults } from './base-anndata-adapter.js';
import { AnnDataReaderClient } from './anndata-reader-client.js';
import { requireCellucidFileMetadata } from './anndata-cellucid-metadata.js';
import { createAnnDataFileSource } from './anndata-file-source.js';
import { inputFormat, isInputFormatId, layoutsOf } from './input-formats.js';
import { getTransferLog } from './transfer-log.js';
import { isPlainRecord, requireExactKeys } from '../utils/exact-record.js';
import { linkIdentity } from '../formats/io/link-credentials.js';
import { ContractError } from '../utils/errors.js';

const ROUTE_PREFIX = '_cellucid/anndata/';
const FILE_KEYS = Object.freeze(['url', 'kind', 'layout', 'size', 'etag']);
const FOLDER_KEYS = Object.freeze(['url', 'kind', 'layout']);
const VERSIONED_FOLDER_KEYS = Object.freeze([...FOLDER_KEYS, 'version']);
const LISTED_FOLDER_KEYS = Object.freeze(['url', 'kind', 'layout', 'files']);

function requireLaunchDefaults(value, label) {
  try {
    return requireAnnDataLaunchDefaults(value);
  } catch (error) {
    throw new ContractError('served-defaults', `${label}: ${error?.message ?? error}`, { cause: error });
  }
}

/**
 * A strong entity tag (RFC 9110 §8.8.3): a quoted string of visible
 * characters, never a weak one (`W/"…"`), which names one exact version.
 */
const STRONG_ETAG = /^"[\x21\x23-\x7e\x80-\xff]*"$/;

function requireStrongEtag(value, label) {
  if (typeof value !== 'string' || !STRONG_ETAG.test(value)) {
    throw new ContractError('served-file-etag', `${label} must be the file's strong ETag, a quoted string`);
  }
  return value;
}

function requireRoute(value, layout, label) {
  if (typeof value !== 'string' || !value.startsWith(ROUTE_PREFIX)) {
    throw new ContractError('served-file-route', `${label} must be a route under ${ROUTE_PREFIX}`);
  }
  const name = value.slice(ROUTE_PREFIX.length);
  const folder = layout === 'folder';
  const segment = folder ? name.slice(0, -1) : name;
  if (
    (folder && !name.endsWith('/')) ||
    segment.length === 0 ||
    segment.includes('/') ||
    segment.includes('?') ||
    segment.includes('#')
  ) {
    throw new ContractError('served-file-name',
      `${label} must name one ${folder ? 'store folder, ending in "/"' : 'file'}`
    );
  }
  let decoded;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    throw new ContractError('served-file-percent-encoding', `${label} contains invalid percent encoding`);
  }
  if (decoded === '.' || decoded === '..' || encodeURIComponent(decoded) !== segment) {
    throw new ContractError('served-file-name-canonical', `${label} must spell its name canonically`);
  }
  return Object.freeze({ route: value, name: decoded });
}

/**
 * The files of a served folder: canonical relative paths, each once, with
 * exact sizes and strong ETags.
 */
function requireListedFiles(value, label) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ContractError('served-folder-files', `${label} must list the folder's files`);
  }
  const seen = new Set();
  return Object.freeze(value.map((entry, index) => {
    requireExactKeys(entry, ['path', 'size', 'etag'], `${label}[${index}]`);
    const { path, size, etag } = entry;
    if (
      typeof path !== 'string' ||
      path.length === 0 ||
      path.startsWith('/') ||
      path.split('/').some(part => part === '' || part === '.' || part === '..' || /[\\\u0000-\u001f]/.test(part))
    ) {
      throw new ContractError('served-folder-file-path', `${label}[${index}].path must be a plain relative path`);
    }
    if (seen.has(path)) throw new ContractError('served-folder-file-twice', `${label} lists ${JSON.stringify(path)} twice`);
    seen.add(path);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new ContractError('served-folder-file-size', `${label}[${index}].size must be the file's exact byte length`);
    }
    return Object.freeze({ path, size, etag: requireStrongEtag(etag, `${label}[${index}].etag`) });
  }));
}

/**
 * Validate the `anndata` member of one served dataset entry.
 *
 * @param {unknown} value
 * @param {string} label
 * @returns {Readonly<{file: Readonly<Object>, defaults: Readonly<Object>}>}
 */
export function requireServedAnnData(value, label) {
  requireExactKeys(value, ['file', 'defaults'], label);
  const file = value.file;
  const kind = isPlainRecord(file) ? file.kind : undefined;
  const layout = isPlainRecord(file) ? file.layout : undefined;
  if (!isInputFormatId(kind) || !layoutsOf(kind).includes(layout)) {
    throw new ContractError('served-file-format',
      `${label}.file must name an input format this viewer reads and one of its layouts ` +
      '(an h5ad file, a zipped Zarr store or a Zarr store folder, an R object, a MatrixMarket folder, …)'
    );
  }
  const sized = layout !== 'folder';
  const listed = !sized && inputFormat(kind).container !== 'zarr';
  const versioned = !sized && !listed && Object.hasOwn(file, 'version');
  const keys = sized ? FILE_KEYS : listed ? LISTED_FOLDER_KEYS : versioned ? VERSIONED_FOLDER_KEYS : FOLDER_KEYS;
  requireExactKeys(file, keys, `${label}.file`);
  if (sized && (!Number.isSafeInteger(file.size) || file.size < 1)) {
    throw new ContractError('served-file-size', `${label}.file.size must be the file's exact positive byte length`);
  }
  if (versioned && (typeof file.version !== 'string' || file.version === '')) {
    throw new ContractError('served-folder-version', `${label}.file.version must be a text that names the store's version`);
  }
  const etag = sized ? requireStrongEtag(file.etag, `${label}.file.etag`) : null;
  const { route, name } = requireRoute(file.url, layout, `${label}.file.url`);
  return Object.freeze({
    file: Object.freeze({
      route,
      name,
      kind,
      layout,
      size: sized ? file.size : null,
      etag,
      version: versioned ? file.version : null,
      files: listed ? requireListedFiles(file.files, `${label}.file.files`) : null,
    }),
    defaults: requireLaunchDefaults(value.defaults, `${label}.defaults`),
  });
}

/**
 * What identifies one served store's open: the server, the dataset id and
 * the store's route, size and ETag (each listed file's) or version. A listing that
 * declares the same key declares the same version of the same store, so an
 * open of it stands; a file rewritten since is opened again.
 *
 * @param {string} serverUrl
 * @param {{id: string, anndata: Object}} dataset
 * @returns {string}
 */
export function servedStoreKey(serverUrl, dataset) {
  const { file } = dataset.anndata;
  return JSON.stringify([serverUrl, dataset.id, file.route, file.size, file.etag, file.version, file.files]);
}

/**
 * What a served store's identity is filed under: the server (its address
 * without credentials) and the dataset's id there, so two servers serving
 * the same id are two files, and what is kept of one never stands for, or
 * replaces, the other's.
 */
function servedKey(serverUrl, dataset, sourceType) {
  return `${sourceType}:${linkIdentity(serverUrl)}:${dataset.id}`;
}

/**
 * Where one served store's bytes are, as this browser reaches the server:
 * its URL and the remote file the reader reads in place, its identity's
 * version the file's ETag (a Zarr folder's is `version`, else read from its metadata). Its
 * parts are not kept in this browser (`keptParts: false`,
 * `data/kept/kept-parts.js`): the server reads the data beside it (on this
 * machine, or a kernel's), so a copy spares nothing, and a store a server
 * makes from an object in memory is named by a tag new for every run.
 */
function servedResource(serverUrl, dataset, key) {
  const { file } = dataset.anndata;
  const url = new URL(file.route, `${serverUrl}/`).href;
  return {
    url,
    resource: {
      url,
      size: file.size,
      name: file.name,
      etag: file.etag,
      keptParts: false,
      identity: Object.freeze({
        kind: 'remote',
        key,
        version: file.etag,
      }),
    },
  };
}

/**
 * A served folder of files as the reader opens it: each file a remote file
 * read at `<folder url><path>` (`{files, rootName}`, the shape of a picked
 * folder).
 */
function servedFileSet(url, dataset, key) {
  const { file } = dataset.anndata;
  return {
    files: new Map(file.files.map(({ path, size, etag }) => [path, Object.freeze({
      url: new URL(path.split('/').map(encodeURIComponent).join('/'), url).href,
      size,
      name: path.split('/').at(-1),
      etag,
      keptParts: false,
      identity: Object.freeze({
        kind: 'remote',
        key: `${key}:${path}`,
        version: etag,
      }),
    })])),
    rootName: file.name,
  };
}

/**
 * The reader's source for one served store: a remote file, a Zarr folder
 * URL, or a folder of remote files.
 */
function servedSource(url, resource, dataset, key, named) {
  const { file } = dataset.anndata;
  if (file.files !== null) return servedFileSet(url, dataset, key);
  if (file.layout !== 'folder') return { file: resource };
  return { url, name: file.name, keptParts: false, ...(named || file.version !== null ? { key } : {}), ...(file.version === null ? {} : { version: file.version }) };
}

/**
 * What the reader opens for one served store, as every opening of it uses
 * it: the page's ({@link openServedAnnData}) and a reference's
 * (`remote-source.js` `readerSourceOfServer`, `app/compute/reference.js`).
 * It is read in place, under the server's dataset id and name, with the
 * launch defaults the server states (`defaults`), which override the
 * store's own; nothing of it is downloaded whole (a server serves ranges).
 *
 * @param {{serverUrl: string, dataset: {id: string, name: string, anndata: Object}, sourceType: string, key?: string|null}} options -
 *   `dataset`: a validated catalog entry; `key`: what names its bytes where the server's address does not (a file by
 *   its path, `readerSourceOf` in `app/ui/modules/dataset-open-action.js`: its server takes a new port in every session)
 * @returns {import('./anndata-reader-client.js').ReaderSource}
 */
export function servedReaderSource({ serverUrl, dataset, sourceType, key = null }) {
  const { file, defaults } = dataset.anndata;
  const named = key ?? servedKey(serverUrl, dataset, sourceType);
  const { url, resource } = servedResource(serverUrl, dataset, named);
  return Object.freeze({
    source: Object.freeze(servedSource(url, resource, dataset, named, key !== null)),
    expect: Object.freeze({ format: file.kind, layout: file.layout }),
    fromLink: false,
    datasetId: dataset.id,
    defaultDatasetId: null,
    title: dataset.name,
    attribution: Object.freeze({ name: dataset.name, url, filename: file.name }),
    transfer: Object.freeze({
      key: url,
      why: file.layout === 'folder'
        ? 'reading on demand: only the chunks each view needs'
        : 'reading on demand: only what each view needs',
      mode: 'in-place',
      total: file.size,
    }),
    resources: Object.freeze([]),
    defaults,
  });
}

/**
 * What the dataset list shows about one served store, read from its metadata
 * and `uns` alone (`describeAnnDataStore`), without opening it as the
 * dataset: `{id, name, description, stats: {n_cells, n_genes}}` under the
 * server's id and name. Listing a server is part of starting up, so it must
 * not read what opening reads (the embeddings, the expression index); the
 * store is opened when the dataset is chosen ({@link openServedAnnData}),
 * where a newer choice can replace it.
 *
 * @param {Object} options
 * @param {string} options.serverUrl - The server's base URL, as this browser reaches it
 * @param {{id: string, name: string, anndata: Object}} options.dataset - A
 *   validated catalog entry
 * @param {string} options.sourceType - The owning source's type, for errors
 * @param {AbortSignal|null} [options.signal]
 * @returns {Promise<Readonly<{id: string, name: string, description: string,
 *   stats: Readonly<{n_cells: number, n_genes: number}>}>>}
 */
export async function describeServedAnnData({ serverUrl, dataset, sourceType, signal = null }) {
  const read = servedReaderSource({ serverUrl, dataset, sourceType });
  const client = new AnnDataReaderClient();
  try {
    const described = await client.describe(read.source, { signal, expect: read.expect });
    const own = requireCellucidFileMetadata(described.cellucid, sourceType);
    return Object.freeze({
      id: dataset.id,
      name: dataset.name,
      description: own.description ?? '',
      stats: Object.freeze({
        n_cells: described.nObs,
        n_genes: described.hasExpressionMatrix ? described.nVars : 0,
      }),
    });
  } finally {
    client.close();
  }
}

/**
 * Open one served AnnData store as a candidate: the reader opens it, the
 * adapter checks it, and nothing that is open is replaced.
 *
 * @param {Object} options
 * @param {string} options.serverUrl - The server's base URL, as this browser reaches it
 * @param {{id: string, name: string, anndata: Object}} options.dataset - A
 *   validated catalog entry
 * @param {string} options.sourceType - The owning source's type, for errors
 * @returns {Promise<{source: Object, metadata: Object, release: () => void}>}
 */
export async function openServedAnnData({ serverUrl, dataset, sourceType }) {
  const read = servedReaderSource({ serverUrl, dataset, sourceType });
  const transfer = getTransferLog().begin({ ...read.transfer, label: read.title });
  const source = createAnnDataFileSource();
  const options = {
    datasetId: read.datasetId,
    name: read.title,
    description: '',
    source: read.attribution,
    defaults: read.defaults,
    expect: read.expect,
  };
  try {
    if (read.source.files instanceof Map) {
      await source.loadRemoteFileSet(read.source, options);
    } else if (read.source.file === undefined) {
      await source.loadRemoteFolder(read.source, options);
    } else {
      await source.loadFile(read.source.file, options);
    }
    const metadata = await source.getMetadata(dataset.id);
    if (metadata.id !== dataset.id || metadata.name !== dataset.name) {
      throw new DataSourceError(
        `The served AnnData store did not open as dataset ${JSON.stringify(dataset.id)}.`,
        'served-dataset-mismatch',
        sourceType,
        { datasetId: dataset.id }
      );
    }
    let released = false;
    return {
      source,
      metadata,
      release() {
        if (released) return;
        released = true;
        source.clear();
        getTransferLog().finish(transfer);
      },
    };
  } catch (error) {
    source.clear();
    getTransferLog().finish(transfer, { error });
    throw error;
  }
}
