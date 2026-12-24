/**
 * Opening a Zarr store: every node's metadata is read at open, in as few
 * round trips as the store allows (the whole tree is described in one
 * place, or listed and read in one batch), so every group is loaded from
 * the start (`formats/store.js`, `Group.load`) and navigation never waits.
 *
 * - The format version is found from the root: `zarr.json` is Zarr v3;
 *   `.zgroup`, `.zarray`, `.zattrs` or `.zmetadata` is Zarr v2. A store that
 *   cannot be listed is asked for `.zmetadata` first, then `zarr.json` only
 *   when that is absent: a consolidated Zarr v2 store opens in one request.
 * - Consolidated metadata (Zarr v2 `.zmetadata`, the `consolidated_metadata`
 *   of a Zarr v3 root `zarr.json`) describes the whole tree in one read, and
 *   a store that has it is the tree it describes, as anndata and
 *   zarr-python read it: a listing (a folder, a ZIP) only says which of the
 *   nodes it names exist; a metadata file it does not name is no node of
 *   the store (what a save into a folder writes before its commit,
 *   `data/anndata/write/in-place.js`). An array whose writer stored every
 *   chunk (`every-chunk.js`) is a node whether or not the listing shows it: a
 *   folder that lacks one was copied in part, and its read says so. A store
 *   that cannot be listed (a web host) must be consolidated.
 * - Without consolidated metadata, every metadata file the listing shows is
 *   read at once (a ZIP archive serves them in a few merged requests). A
 *   Zarr v2 node is declared by its `.zgroup` or `.zarray`: attributes alone
 *   (`.zattrs`) make no node, as zarr-python reads a store.
 *
 * Groups that exist only as the parent of other nodes (no metadata of their
 * own) are opened as empty-attribute groups, so no node is lost.
 *
 * A folder of this computer changes in place when a save writes into it
 * (`data/anndata/write/in-place.js`): the root's `refresh({files,
 * removed})` hands the store the files written and the paths removed, reads
 * the metadata again as at open, and answers the tree made again: each array
 * whose document is the same and below which no file changed is the node it
 * was, with what was read and cached of it; every other node is made anew,
 * its pieces cached under a name of its own, and a node of the tree before
 * refuses to read a file that changed since it was made, so no read of an
 * old node ever takes the new files for its own.
 *
 * Every read made through the opened store (a chunk, a shard index, the
 * check that a host serves a hidden path) runs within the store's lifetime
 * (`storeWithin`): `close()` stops each one still under way where it is --
 * its fetch, its wait to be made again, its place in the queue -- whoever
 * asked for it, background work with no signal of its own included, so
 * nothing of a closed store reads on (a source disconnected while an index
 * was being kept would otherwise read its host's `X/indptr` on, retrying,
 * for as long as the worker lived).
 *
 * @module formats/zarr/open
 */

import { ZarrFormatError, ZarrNotServedError } from './errors.js';
import { deepFreeze, parseJson } from './json.js';
import { storesEveryChunk } from './every-chunk.js';
import { parseV2Array, parseV3Array } from './metadata.js';
import { createArrayNode } from './array.js';
import { createGroupNode } from './group.js';
import { ByteCache } from '../io/byte-cache.js';
import { DecodedBudget } from '../io/decoded-budget.js';
import { createLimiter } from './stores/common.js';
import { releaseIdleDecodeWorkers } from '../io/decode-pool.js';
import { SharedWorks, cancelled, withinLifetime } from '../../utils/abort.js';
import { isObjectRecord } from '../../utils/exact-record.js';
import { reportedCores } from '../../utils/machine.js';
import { ContractError } from '../../utils/errors.js';

const MiB = 1024 * 1024;
const V2_FILES = ['.zgroup', '.zarray', '.zattrs'];
const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Chunks a store decodes at once: enough to use every core, few enough to
 * bound transient memory. Read as each store opens, so a machine held
 * after this module loaded (`utils/machine.js`) sizes it too.
 */
export function decodeConcurrency() {
  return Math.max(4, Math.min(16, reportedCores() ?? 4));
}

function jsonOf(bytes, what) {
  let text;
  try {
    text = utf8.decode(bytes);
  } catch (cause) {
    throw new ZarrFormatError('zarr-text-utf8', `${what} is not UTF-8 text.`, { cause });
  }
  return parseJson(text, what);
}

function joinPath(directory, file) {
  return directory === '' ? file : `${directory}/${file}`;
}

/** Split a metadata key into its node path and file name. */
function splitKey(key) {
  const slash = key.lastIndexOf('/');
  return slash < 0 ? ['', key] : [key.slice(0, slash), key.slice(slash + 1)];
}

/**
 * Which nodes that consolidated metadata names a listed store has: those its
 * listing shows (`listed`, keys in one Unicode form; null for a store that
 * cannot be listed: every one), and each array whose writer stored every
 * chunk (`attrsByPath`), with the groups around it (module overview).
 *
 * @param {Set<string>|null} listed
 * @param {Map<string, Object|undefined>} attrsByPath - Each array's attributes, by its path
 * @returns {(path: string, key: string) => boolean} Whether the node at `path`, whose document is `key`, is one
 */
function nodesHeld(listed, attrsByPath) {
  if (listed === null) return () => true;
  const whole = new Set();
  for (const [path, attrs] of attrsByPath) {
    if (!storesEveryChunk(attrs)) continue;
    for (let at = path; at !== '' && !whole.has(at); at = splitKey(at)[0]) whole.add(at);
  }
  return (path, key) => whole.has(path) || listed.has(sameForm(key));
}

/** Metadata documents of a Zarr v2 store: path -> {zarray, zgroup, zattrs}. */
async function readV2(store, keys, rootFetched, consolidatedWanted, options, storeName) {
  const docs = new Map();
  const put = (key, json) => {
    const [path, file] = splitKey(key);
    if (!V2_FILES.includes(file)) return;
    if (!docs.has(path)) docs.set(path, {});
    docs.get(path)[file] = json;
  };
  let consolidatedBytes = rootFetched.get('.zmetadata');
  if (consolidatedBytes === undefined && consolidatedWanted && (keys === null || keys.has('.zmetadata'))) {
    consolidatedBytes = await store.get('.zmetadata', options);
  }
  // Keys compared in one Unicode form (`sameForm`): the documents name a
  // node as written, a listing may hold it normalized (a ZIP reader's).
  const listed = keys === null ? null : new Set([...keys].map(sameForm));
  const covered = new Set();
  if (consolidatedWanted && consolidatedBytes) {
    const consolidated = jsonOf(consolidatedBytes, `${storeName}/.zmetadata`);
    if (!isObjectRecord(consolidated) || !isObjectRecord(consolidated.metadata)) {
      throw new ZarrFormatError('zarr-zmetadata-object', `${storeName}/.zmetadata has no 'metadata' object.`);
    }
    const { metadata } = consolidated;
    const held = nodesHeld(listed, new Map(Object.keys(metadata).filter(key => splitKey(key)[1] === '.zarray')
      .map(key => [splitKey(key)[0], metadata[joinPath(splitKey(key)[0], '.zattrs')]])));
    for (const [key, json] of Object.entries(metadata)) {
      if (!held(splitKey(key)[0], key)) continue;
      put(key, json);
      covered.add(sameForm(key));
    }
  }
  // A consolidated store is the tree its consolidated metadata describes.
  if (covered.size > 0) return withDeclaringDocuments(docs);
  if (keys === null) {
    if (covered.size === 0) {
      // A web host cannot list: only a store that is one array can be read
      // without consolidated metadata.
      const [zarray, zattrs, zgroup] = await store.getMany(['.zarray', '.zattrs', '.zgroup'], options);
      // A web host's page in place of `.zmetadata` (`webPageAt`) is what answered.
      const page = store.webPageAt?.('.zmetadata') ?? null;
      if (zarray === null && zgroup === null) {
        // Not even a root group: nothing is published at this address, the
        // host answers with a page of its own, or it hides files whose
        // names start with '.'.
        throw new ZarrNotServedError('zarr-no-store', page !== null
          ? `${storeName}: no Zarr store is at this address: ${page} answered with a web page instead of the store's files (a sign-in, preview or error page, or the site's own page for an address it has nothing at). Check the address, and that the store is shared publicly.`
          : `${storeName}: no Zarr store is at this address (no zarr.json, .zmetadata, .zgroup or .zarray). Check the address; a GitHub Pages site serves a store's dot-files only when its repository has a .nojekyll file.`, { page });
      }
      if (zarray === null) {
        throw new ZarrNotServedError('zarr-not-consolidated', page !== null
          ? `${storeName} has no consolidated metadata: ${page} answered .zmetadata with a web page, and a web host cannot list its contents. Consolidate the store (zarr.consolidate_metadata) before publishing it.`
          : `${storeName} has no consolidated metadata (.zmetadata), and a web host cannot list its contents. Consolidate the store (zarr.consolidate_metadata) before publishing it.`, { page });
      }
      put('.zarray', jsonOf(zarray, `${storeName}/.zarray`));
      if (zattrs !== null) put('.zattrs', jsonOf(zattrs, `${storeName}/.zattrs`));
    }
    return docs;
  }
  const missing = [...keys].filter(key => V2_FILES.includes(splitKey(key)[1]) && !covered.has(sameForm(key)));
  const bytes = await store.getMany(missing, options);
  missing.forEach((key, i) => {
    if (bytes[i] !== null) put(key, jsonOf(bytes[i], `${storeName}/${key}`));
  });
  return withDeclaringDocuments(docs);
}

/**
 * The Zarr v2 nodes of documents by path: those a `.zgroup` or `.zarray`
 * declares (the root as well when its attributes are all it has: a store
 * whose root group never wrote one).
 */
function withDeclaringDocuments(docs) {
  for (const [path, doc] of docs) {
    if (path !== '' && doc['.zgroup'] === undefined && doc['.zarray'] === undefined) docs.delete(path);
  }
  return docs;
}

/**
 * A store key in one Unicode form (NFC), to compare what the documents name
 * (as written: a column `café` may be decomposed, as macOS writes it) with
 * what a listing holds (a ZIP reader's names are normalized,
 * `zip/names.js`); the node keeps the documents' own form, which its
 * attributes name it by.
 */
function sameForm(key) {
  return key.normalize('NFC');
}

/** Metadata documents of a Zarr v3 store: path -> zarr.json. */
async function readV3(store, keys, rootFetched, consolidatedWanted, options, storeName) {
  const docs = new Map();
  let rootBytes = rootFetched.get('zarr.json');
  if (rootBytes === undefined) rootBytes = await store.get('zarr.json', options);
  if (rootBytes === null) throw new ZarrFormatError('zarr-root-missing', `${storeName} has no root zarr.json.`);
  const root = jsonOf(rootBytes, `${storeName}/zarr.json`);
  if (!isObjectRecord(root)) throw new ZarrFormatError('zarr-json-object', `${storeName}/zarr.json is not a JSON object.`);
  docs.set('', root);
  const listed = keys === null ? null : new Set([...keys].map(sameForm));
  const covered = new Set(['zarr.json']);
  const consolidated = consolidatedWanted ? root.consolidated_metadata?.metadata : undefined;
  if (isObjectRecord(consolidated)) {
    const add = (prefix, entries) => {
      const held = nodesHeld(listed, new Map(Object.entries(entries).filter(([, json]) => json?.node_type === 'array')
        .map(([relative, json]) => [joinPath(prefix, relative), json.attributes])));
      for (const [relative, json] of Object.entries(entries)) {
        const path = joinPath(prefix, relative);
        const key = joinPath(path, 'zarr.json');
        if (!held(path, key)) continue;
        if (!docs.has(path)) docs.set(path, json);
        covered.add(sameForm(key));
        // A nested group may carry its own consolidated listing, relative to it.
        if (isObjectRecord(json?.consolidated_metadata?.metadata)) add(path, json.consolidated_metadata.metadata);
      }
    };
    add('', consolidated);
    // A consolidated store is the tree its consolidated metadata describes.
    return docs;
  } else if (keys === null && root.node_type === 'group') {
    throw new ZarrNotServedError('zarr-not-consolidated', `${storeName} has no consolidated metadata, and a web host cannot list its contents. Consolidate the store (zarr.consolidate_metadata) before publishing it.`);
  }
  if (keys !== null) {
    const missing = [...keys].filter(key => splitKey(key)[1] === 'zarr.json' && !covered.has(sameForm(key)));
    const bytes = await store.getMany(missing, options);
    missing.forEach((key, i) => {
      if (bytes[i] !== null) docs.set(splitKey(key)[0], jsonOf(bytes[i], `${storeName}/${key}`));
    });
  }
  return docs;
}

/**
 * `store` with every read (`get`, `getMany`, `getRanges`, `fileSize`) run within
 * `lifetime` as well as its caller's signal (`withinLifetime`); every other
 * member is the store's own.
 */
function storeWithin(store, lifetime) {
  const reads = {
    get: { value: (key, options = {}) => withinLifetime(lifetime, options.signal, signal => store.get(key, { ...options, signal })) },
    getMany: { value: (keys, options = {}) => withinLifetime(lifetime, options.signal, signal => store.getMany(keys, { ...options, signal })) },
  };
  if (typeof store.getRanges === 'function') {
    reads.getRanges = { value: (key, ranges, options = {}) => withinLifetime(lifetime, options.signal, signal => store.getRanges(key, ranges, { ...options, signal })) };
  }
  if (typeof store.fileSize === 'function') {
    reads.fileSize = { value: (key, options = {}) => withinLifetime(lifetime, options.signal, signal => store.fileSize(key, { ...options, signal })) };
  }
  return Object.freeze(Object.create(store, reads));
}

/** A path segment some static hosts never serve (Jekyll, GitHub Pages' default, hides them). */
const HIDDEN_SEGMENT = /^[_.]/;

/**
 * For a store read from consolidated metadata on a web host: which arrays lie
 * under a path segment starting with `_` or `.` (anndata's `obs/_index`), and
 * for each, a check that the host serves that part of the store.
 *
 * Without it such a store opens (its metadata is all in the root document)
 * and every chunk under the hidden path answers 404, which a Zarr read must
 * take as an absent chunk, the fill value: names would come back empty, with
 * no error. So the metadata document of the first hidden node on the path is
 * fetched once, by the first read of an array under it and beside that
 * read's own chunk requests, and every read under it waits for the answer
 * alongside its own fetches: a host that serves everything costs one
 * parallel request per hidden node actually read, no round trip in sequence,
 * and opening or listing a store fetches nothing for it. A host that answers
 * it as absent is refused. An array whose absent chunks are refused anyway is
 * checked only when one is absent (`array.js`), for the reason.
 *
 * @returns {Map<string, () => Promise<void>>} array path -> its check
 */
function hiddenPathChecks(store, nodes, storeName) {
  const checks = new Map();
  const byPrefix = new Map();
  const checkOf = (prefix, docKey) => {
    if (byPrefix.has(prefix)) return byPrefix.get(prefix);
    let running = null;
    const check = () => {
      running ??= store.get(docKey).then(bytes => {
        if (bytes !== null) return;
        throw new ZarrFormatError('zarr-host-hides-paths', `${storeName}: the host hides paths that start with "_" or "." ('${docKey}' answers as absent, so '/${prefix}' would read as empty). On GitHub Pages, add an empty .nojekyll file at the root of the site, or open the store through raw.githubusercontent.com or a gh: link, which serve these paths.`);
      }, error => {
        // A failed request (not an answer) is asked again by the next read.
        running = null;
        throw error;
      });
      return running;
    };
    byPrefix.set(prefix, check);
    return check;
  };
  for (const [path, info] of nodes) {
    if (info.kind !== 'array' || path === '') continue;
    const parts = path.split('/');
    const hidden = parts.findIndex(part => HIDDEN_SEGMENT.test(part));
    if (hidden < 0) continue;
    // The first hidden node that has a metadata document of its own.
    let at = hidden;
    let prefix = parts.slice(0, at + 1).join('/');
    while (nodes.get(prefix)?.docKey === undefined && at < parts.length - 1) prefix = parts.slice(0, ++at + 1).join('/');
    const docKey = nodes.get(prefix)?.docKey;
    if (docKey !== undefined) checks.set(path, checkOf(prefix, docKey));
  }
  return checks;
}

/**
 * Open a Zarr store.
 *
 * @param {Object} store - A store backend (`directoryStore`, `zipStore`, `httpStore`, `memoryStore`)
 * @param {{decodedChunkCacheBytes?: number|import('../io/decoded-budget.js').DecodedBudget,
 *          shardIndexCacheBytes?: number, version?: 2|3|null, consolidated?: boolean,
 *          absence?: (path: string, shape: number[], attrsOf: (path: string) => Object|null) => import('./array.js').ChunkAbsence,
 *          onAbsent?: ((told: import('./array.js').AbsentChunk) => void)|null,
 *          signal?: AbortSignal|null, activity?: Object|null}} [options]
 *   `decodedChunkCacheBytes` (default 64 MiB) budgets the decoded chunks kept
 *   between reads (a `DecodedBudget`: shared with the other caches of the
 *   store's decoded chunks); `version` forces a format when a store holds both;
 *   `consolidated: false` ignores consolidated metadata (listed stores only);
 *   `absence`: of an array that does not say itself that every chunk is
 *   stored (`every-chunk.js`: an absent one is refused then,
 *   `ZarrIncompleteError`), what a chunk that is not there is
 *   (`array.js` `ChunkAbsence`), told by what the array at `path` is
 *   (`attrsOf`: the attributes of any node, null for a path with none);
 *   `onAbsent` hears of those that are 'told'.
 * @returns {Promise<Object>} The root node (a Group, or an ArrayNode for a
 *   store that is a single array), with `close(reason?)`, `stats()`,
 *   `refresh({files, removed}, {signal, activity})` (a folder of this
 *   computer whose files changed in place: the store's new root; module
 *   overview) and `file(key, {signal, activity})` (a file the store keeps
 *   beside its arrays, as a SpatialData store keeps its shapes: `{size,
 *   read(offset, length, options)}`, null where there is none)
 */
export async function openZarr(store, {
  decodedChunkCacheBytes = 64 * MiB,
  shardIndexCacheBytes = 16 * MiB,
  version = null,
  consolidated = true,
  absence = () => 'filled',
  onAbsent = null,
  signal = null,
  activity = null,
} = {}) {
  if (store === null || typeof store !== 'object' || typeof store.get !== 'function' || typeof store.getMany !== 'function') {
    throw new ContractError('zarr-store-backend', 'openZarr needs a store backend (directoryStore, zipStore, httpStore or memoryStore).');
  }
  const options = { signal, activity };
  const storeName = store.name ?? 'The Zarr store';
  const listing = typeof store.list === 'function' ? await store.list() : null;
  let keys = listing === null ? null : new Set(listing);
  const rootFetched = new Map();

  let format = version;
  if (format === null) {
    if (keys !== null) {
      if (keys.has('zarr.json')) format = 3;
      else if (['.zgroup', '.zarray', '.zattrs', '.zmetadata'].some(key => keys.has(key))) format = 2;
    } else {
      // A store that cannot be listed opens from its consolidated metadata,
      // asked for first as Zarr v2 writes it (`.zmetadata`, what anndata,
      // cellucid.prepare() and cellucid_prepare() write by default): such a
      // store opens in one request and no request is answered 404. Only
      // without it is the store asked for a Zarr v3 root (`zarr.json`).
      const zmetadata = await store.get('.zmetadata', options);
      rootFetched.set('.zmetadata', zmetadata);
      if (zmetadata !== null) {
        format = 2;
      } else {
        const zarrJson = await store.get('zarr.json', options);
        if (zarrJson !== null) {
          format = 3;
          rootFetched.set('zarr.json', zarrJson);
        } else {
          format = 2;
        }
      }
    }
    if (format === null) {
      throw new ZarrFormatError('zarr-not-a-store', `${storeName} is not a Zarr store: it has no zarr.json, .zgroup, .zarray or .zmetadata at its root.`);
    }
  }
  if (format !== 2 && format !== 3) throw new ContractError('zarr-version-option', 'openZarr: version must be 2 or 3.');

  const context = {
    decoded: new ByteCache(decodedChunkCacheBytes),
    // Shard indexes are the store's structure: kept while it is open, not
    // counted or trimmed as decoded chunks.
    indexes: new ByteCache(new DecodedBudget(shardIndexCacheBytes, { structure: true })),
    // Chunks and shard indexes being read, shared by every read asking (`SharedWorks`).
    inflight: new SharedWorks(),
    decodeLimit: createLimiter(decodeConcurrency()),
    stats: { chunksDecoded: 0, decodedBytes: 0, cacheHits: 0, sharedChunks: 0 },
    closed: false,
  };
  /** Aborted by `close()`: every read made through the store stops (module overview). */
  const lifetime = new AbortController();
  /**
   * The paths each `refresh` changed (a file written or removed below
   * them), in order: the reads of a node made before a refresh refuse a
   * key it changed (`storeOfGeneration`).
   * @type {Array<Set<string>>}
   */
  const changes = [];
  /** The newest tree's nodes: only its root refreshes (an older root's tree is no longer the folder's). */
  let newest = null;

  /**
   * The store as the nodes made at generation `generation` read it: within
   * the store's lifetime, and refusing a key a later refresh changed. A
   * node kept across a refresh reads none such (nothing below it changed);
   * one the refresh made again leaves its predecessor reading nothing of
   * the new files as if it were the old ones.
   */
  const storeOfGeneration = generation => {
    const reads = storeWithin(store, lifetime.signal);
    const refuse = key => {
      for (let i = generation; i < changes.length; i++) {
        if (underAny(changes[i], key)) {
          throw new ZarrFormatError('zarr-key-changed', `${storeName}: '${key}' changed in the folder after it was read; read it again.`);
        }
      }
    };
    const checked = {
      get: { value: (key, options) => { refuse(key); return reads.get(key, options); } },
      getMany: { value: (keys, options) => { keys.forEach(refuse); return reads.getMany(keys, options); } },
    };
    if (typeof reads.getRanges === 'function') {
      checked.getRanges = { value: (key, ranges, options) => { refuse(key); return reads.getRanges(key, ranges, options); } };
    }
    if (typeof reads.fileSize === 'function') {
      checked.fileSize = { value: (key, options) => { refuse(key); return reads.fileSize(key, options); } };
    }
    return Object.freeze(Object.create(reads, checked));
  };

  /** Every node's metadata (path -> {kind, attrs, meta, docKey, document}), from the documents `keys` names. */
  const describe = async (keys, rootFetched, readOptions) => {
    const nodes = new Map();
    if (format === 2) {
      const docs = await readV2(store, keys, rootFetched, consolidated, readOptions, storeName);
      for (const [path, doc] of docs) {
        const what = `The Zarr array '/${path}'`;
        if (doc['.zarray'] !== undefined && doc['.zgroup'] !== undefined) {
          throw new ZarrFormatError('zarr-array-and-group', `'/${path}' is both an array (.zarray) and a group (.zgroup).`);
        }
        if (doc['.zgroup'] !== undefined && doc['.zgroup']?.zarr_format !== 2) {
          throw new ZarrFormatError('zarr-zgroup-format', `'/${path}/.zgroup' must declare "zarr_format": 2.`);
        }
        const attrs = doc['.zattrs'] ?? {};
        if (!isObjectRecord(attrs)) throw new ZarrFormatError('zarr-zattrs-object', `'/${path}/.zattrs' is not a JSON object.`);
        const docFile = ['.zarray', '.zgroup', '.zattrs'].find(file => doc[file] !== undefined);
        nodes.set(path, doc['.zarray'] !== undefined
          ? { kind: 'array', attrs, meta: parseV2Array(doc['.zarray'], `/${path}`, what), docKey: joinPath(path, docFile), document: doc }
          : { kind: 'group', attrs, docKey: joinPath(path, docFile), document: doc });
      }
    } else {
      const docs = await readV3(store, keys, rootFetched, consolidated, readOptions, storeName);
      for (const [path, doc] of docs) {
        if (!isObjectRecord(doc) || doc.zarr_format !== 3) {
          throw new ZarrFormatError('zarr-json-format', `'/${joinPath(path, 'zarr.json')}' must declare "zarr_format": 3.`);
        }
        const attrs = doc.attributes ?? {};
        if (!isObjectRecord(attrs)) throw new ZarrFormatError('zarr-attributes-object', `'/${path}': attributes must be a JSON object.`);
        const docKey = joinPath(path, 'zarr.json');
        if (doc.node_type === 'array') {
          nodes.set(path, { kind: 'array', attrs, meta: parseV3Array(doc, `/${path}`, `The Zarr array '/${path}'`), docKey, document: doc });
        } else if (doc.node_type === 'group') {
          nodes.set(path, { kind: 'group', attrs, docKey, document: doc });
        } else {
          throw new ZarrFormatError('zarr-node-type', `'/${path}': node_type must be 'group' or 'array'.`);
        }
      }
    }
    if (!nodes.has('')) {
      if (nodes.size === 0) throw new ZarrFormatError('zarr-no-metadata', `${storeName} holds no Zarr metadata.`);
      nodes.set('', { kind: 'group', attrs: {} });
    }
    // Parents that have no metadata of their own.
    for (const path of [...nodes.keys()]) {
      const parts = path === '' ? [] : path.split('/');
      for (let i = 1; i < parts.length; i++) {
        const parent = parts.slice(0, i).join('/');
        if (!nodes.has(parent)) nodes.set(parent, { kind: 'group', attrs: {} });
      }
    }
    return nodes;
  };

  /**
   * The tree of `nodes`, its root returned. An array whose document is the
   * same as in `kept` (the tree before a refresh) and below which no file
   * changed (`changed`) is the node it was, with what was read and cached
   * of it; every other node is made now.
   *
   * @param {Map<string, Object>} nodes
   * @param {{nodes: Map<string, Object>, built: Map<string, Object>, changed: Set<string>}|null} kept
   */
  const build = (nodes, kept) => {
    const generation = changes.length;
    const reads = storeOfGeneration(generation);
    const served = keys === null ? hiddenPathChecks(reads, nodes, storeName) : new Map();
    const built = new Map();
    const childrenOf = new Map();
    const rootExtra = {
      zarrFormat: format,
      /** Close the store: `reason`, what its reads still under way reject with (a `closed` cancellation by default). */
      close(reason = cancelled('closed', `${storeName} was closed.`)) {
        context.closed = true;
        lifetime.abort(reason);
        context.decoded.clear();
        context.indexes.clear();
        context.inflight.clear();
        // What is being kept of the store (`data/kept/kept-parts.js`) is completed now.
        store.close?.();
        releaseIdleDecodeWorkers();
      },
      stats() {
        return {
          ...store.stats(),
          ...context.stats,
          cachedChunkBytes: context.decoded.bytes,
        };
      },
      refresh: (changed, refreshOptions) => refresh(nodes, built, changed, refreshOptions),
      async file(key, fileOptions = {}) {
        const size = await reads.fileSize(key, fileOptions);
        if (size === null) return null;
        return {
          size,
          async read(offset, length, readOptions = {}) {
            const parts = await reads.getRanges(key, [{ offset, length }], readOptions);
            if (parts === null) throw new ZarrFormatError('zarr-file-gone', `${storeName}: '${key}' is not there any more; open it again.`);
            return parts[0];
          },
        };
      },
    };
    // Parents before children: sorting by depth.
    const ordered = [...nodes.keys()].sort((a, b) => (a === '' ? 0 : a.split('/').length) - (b === '' ? 0 : b.split('/').length));
    for (const path of ordered) {
      const info = nodes.get(path);
      const absolute = `/${path}`;
      const name = path === '' ? '' : path.slice(path.lastIndexOf('/') + 1);
      const attrs = deepFreeze(info.attrs);
      let node;
      if (info.kind === 'array') {
        const before = kept?.nodes.get(path);
        const same = path !== '' && before?.kind === 'array' && !underAny(kept.changed, path) &&
          JSON.stringify(before.document) === JSON.stringify(info.document);
        if (same) {
          node = kept.built.get(path);
        } else {
          // Made again after a refresh: its pieces are cached under a name of their own (`createArrayNode`'s `cacheId`).
          const arrayNode = createArrayNode({
            path: absolute, name, attrs, meta: info.meta, store: reads, context, served: served.get(path) ?? null,
            absence: storesEveryChunk(info.attrs) ? 'refused' : absence(path, info.meta.shape, at => nodes.get(at)?.attrs ?? null),
            onAbsent,
            ...(generation === 0 ? {} : { cacheId: `${absolute}#${generation}#` }),
          });
          node = path === '' ? Object.freeze({ ...arrayNode, ...rootExtra }) : arrayNode;
        }
      } else {
        const children = new Map();
        childrenOf.set(path, children);
        node = createGroupNode({ path: absolute, name, attrs, children, extra: path === '' ? rootExtra : {} });
      }
      built.set(path, node);
      if (path !== '') {
        const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        const siblings = childrenOf.get(parentPath);
        if (siblings === undefined) throw new ZarrFormatError('zarr-node-inside-array', `'/${path}' lies inside the array '/${parentPath}'.`);
        siblings.set(name, node);
      }
    }
    newest = built;
    return { root: built.get(''), built };
  };

  /**
   * The store after files of it changed in place (a save into a folder of
   * this computer, `data/anndata/write/in-place.js`): the store takes them
   * (`directoryStore`'s `update`), its metadata is read again as at open
   * (the documents its listing names now), and its tree is made again,
   * each array whose document is the same and below which nothing changed
   * kept with what was read and cached of it.
   */
  const refresh = async (nodes, built, { files = new Map(), removed = [] } = {}, { signal: refreshSignal = null, activity: refreshActivity = null } = {}) => {
    if (context.closed) throw new ZarrFormatError('zarr-store-closed', `${storeName} was closed.`);
    if (built !== newest) throw new ContractError('zarr-refresh-from-newest', `${storeName} is refreshed from its newest root.`);
    if (typeof store.update !== 'function' || typeof store.list !== 'function') {
      throw new ContractError('zarr-refresh-folder-only', `${storeName} is not a folder of this computer: no file of it changes in place.`);
    }
    store.update({ files, removed });
    const changed = new Set([...files.keys(), ...removed]);
    changes.push(changed);
    const listed = new Set(await store.list());
    keys = listed;
    const fresh = await describe(listed, new Map(), { signal: refreshSignal, activity: refreshActivity });
    if (fresh.get('')?.kind !== nodes.get('')?.kind) throw new ZarrFormatError('zarr-root-kind-changed', `${storeName}: its root is no longer a ${nodes.get('').kind}.`);
    return build(fresh, { nodes, built, changed }).root;
  };

  return build(await describe(keys, rootFetched, options), null).root;
}

/** Whether `path` is one of `paths`, or lies below one, or has one below it (a document of a node a file of it changed). */
function underAny(paths, path) {
  for (const changed of paths) {
    if (changed === path || changed.startsWith(`${path}/`) || path.startsWith(`${changed}/`)) return true;
  }
  return false;
}
