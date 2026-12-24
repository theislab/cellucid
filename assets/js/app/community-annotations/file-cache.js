/**
 * Community Annotation - local cache of the files a Pull read.
 *
 * A repository holds one file per contributor under `annotations/users/`
 * and an optional `annotations/moderation/merges.json`. A Pull reads only the
 * files whose Git blob id changed since the last Pull, and rebuilds the
 * merged view from this cache, so a Pull where little changed downloads
 * little (`github-sync.js`).
 *
 * What is kept, per cache scope `{ datasetId, repoRef, userId }`
 * (`cache-scope.js`: the open dataset, `owner/repo@branch`, the signed-in
 * GitHub user):
 *
 * - **One record per file** (store `files`, key `[scopeKey, path, sha]`, so
 *   the blob ids a scope knows are read with one `getAllKeys`, no record
 *   bodies): either the file's dataset view (`view`: the open dataset's part
 *   of a user file, `projectUserFile`; the open dataset's merges,
 *   `projectMergesFile`) or, for a file the Pull excluded, why
 *   (`rejection: {code, message}`). Both are facts about a blob id, so an
 *   excluded file is not read again until it changes. Records are written as
 *   each batch of a Pull arrives: an interrupted Pull keeps them, and the next
 *   one reads only the rest.
 * - **The last completed Pull** (store `pulls`, one marker per scope): the
 *   commit and the `annotations` / `annotations/users` tree ids it read and
 *   the paths it ignored. A Pull that finds the same `annotations` tree stops
 *   at once; one that finds the same users tree does not list it again. A
 *   Pull deletes the marker before it writes its first record, so a marker
 *   always describes exactly the records kept.
 *
 * Everything kept is on GitHub too. So records that are damaged are dropped
 * and read again (`throughDamage`), and a storage that is not there costs a
 * Pull, never the repository's connection: it is asked again by the next one
 * (`ready`).
 *
 * Content lives in IndexedDB only (no localStorage index). No token is
 * stored; nothing here touches the DOM.
 */

import { toCacheScopeKey } from './cache-scope.js';
import { assertMergesDocument, assertUserDocument } from './wire-contract.js';
import { abortReason, onAbort, throwIfAborted, requireSignalOrNull } from '../../utils/abort.js';
import { committed, indexedDbConnection, saysWhatToDo, storageSilent } from '../../utils/indexed-db-open.js';
import { askDatabase, askOnPress } from '../../utils/storage-wait.js';
import { ContractError, failureText, joinFailure } from '../../utils/errors.js';

const DB_NAME = 'cellucid_community_annotation_file_cache';
/** Version 2: records keyed by blob id, with quarantine verdicts and Pull markers. */
const DB_VERSION = 2;
const FILES = 'files';
const PULLS = 'pulls';

export const ANNOTATION_MERGES_PATH = 'annotations/moderation/merges.json';
const USER_FILE_PATH = /^annotations\/users\/ghid_[1-9][0-9]*\.json$/;
const GIT_OID = /^[0-9a-f]{40}$/;

/** What a failure of this cache is told apart by (`kind`); its `code` names the rule. */
export const ANNOTATION_CACHE_UNAVAILABLE = 'annotation-cache-unavailable';
export const ANNOTATION_CACHE_CORRUPT = 'annotation-cache-corrupt';

function cacheUnavailable(code, message, cause = null) {
  const error = Object.assign(new Error(message), { code, kind: ANNOTATION_CACHE_UNAVAILABLE });
  if (cause) error.cause = cause;
  return error;
}

/** Why the database is not open, in the words of what refused it. */
const notOpened = cause => cacheUnavailable(
  'annotation-cache-not-opened',
  saysWhatToDo(cause) ? cause.message : joinFailure(`This browser's storage could not be opened (${DB_NAME})`, failureText(cause)),
  cause,
);

function cacheCorrupt(code, message, cause = undefined) {
  const error = Object.assign(new Error(message), { code, kind: ANNOTATION_CACHE_CORRUPT });
  if (cause !== undefined) error.cause = cause;
  return error;
}

function abortTransactionAfterFailure(transaction, primaryError, context) {
  let cleanupError = null;
  try {
    if (!transaction || typeof transaction.abort !== 'function') {
      throw new ContractError('annotation-cache-transaction', `${context} transaction must expose abort()`);
    }
    transaction.abort();
  } catch (error) {
    cleanupError = error;
  }
  if (cleanupError === null) return primaryError;
  return new AggregateError(
    [primaryError, cleanupError],
    `${context} failed and its IndexedDB transaction could not be aborted`
  );
}

function isCachedAnnotationPath(value) {
  return value === ANNOTATION_MERGES_PATH || (typeof value === 'string' && USER_FILE_PATH.test(value));
}

function assertCachePath(value) {
  if (!isCachedAnnotationPath(value)) {
    throw Object.assign(new Error(`Unsupported community annotation cache path ${JSON.stringify(value)}`), { code: 'annotation-cache-path' });
  }
  return value;
}

function assertCacheSha(value) {
  if (typeof value !== 'string' || !GIT_OID.test(value)) {
    throw Object.assign(new Error('Community annotation cache SHA must be exactly 40 lowercase hexadecimal characters'), { code: 'annotation-cache-sha' });
  }
  return value;
}

function assertExactText(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw Object.assign(new Error(`${label} must be a nonempty string`), { code: 'annotation-cache-text' });
  }
  return value;
}

function assertRejection(value, label) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    !Object.hasOwn(value, 'code') ||
    !Object.hasOwn(value, 'message')
  ) {
    throw Object.assign(new Error(`${label} must contain exactly code and message`), { code: 'annotation-cache-rejection-keys' });
  }
  assertExactText(value.code, `${label}.code`);
  assertExactText(value.message, `${label}.message`);
  return value;
}

function assertCachedView(path, view) {
  if (path === ANNOTATION_MERGES_PATH) {
    assertMergesDocument(view, { path });
  } else {
    assertUserDocument(view, { path, filename: path.slice('annotations/users/'.length) });
  }
  return view;
}

/** One file's record as a caller gives it: `{path, sha, view}` or `{path, sha, rejection}`. */
function exactInputRecord(record, index) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw Object.assign(new Error(`Community annotation cache record ${index} must be an object`), { code: 'annotation-cache-record' });
  }
  const keys = Object.keys(record).sort().join(',');
  if (keys !== 'path,sha,view' && keys !== 'path,rejection,sha') {
    throw Object.assign(new Error(
      `Community annotation cache record ${index} must contain exactly path, sha and either view or rejection`
    ), { code: 'annotation-cache-record-keys' });
  }
  const path = assertCachePath(record.path);
  const sha = assertCacheSha(record.sha);
  if (Object.hasOwn(record, 'view')) {
    return { path, sha, view: assertCachedView(path, record.view), rejection: null };
  }
  return {
    path,
    sha,
    view: null,
    rejection: assertRejection(record.rejection, `Community annotation cache record ${index}.rejection`),
  };
}

/** A stored record, checked against the key it was read under. */
function exactStoredRecord(record, scopeKey) {
  if (
    record === null ||
    typeof record !== 'object' ||
    Array.isArray(record) ||
    Object.keys(record).sort().join(',') !== 'path,rejection,scopeKey,sha,storedAt,view'
  ) {
    throw Object.assign(new Error(
      'Community annotation IndexedDB record must contain exactly scopeKey, path, sha, view, rejection and storedAt'
    ), { code: 'annotation-cache-stored-keys' });
  }
  if (record.scopeKey !== scopeKey) {
    throw Object.assign(new Error('Community annotation IndexedDB record belongs to another cache scope'), { code: 'annotation-cache-stored-scope' });
  }
  const path = assertCachePath(record.path);
  const sha = assertCacheSha(record.sha);
  if (!Number.isSafeInteger(record.storedAt) || record.storedAt < 0) {
    throw Object.assign(new Error('Community annotation IndexedDB record storedAt must be a nonnegative safe integer'), { code: 'annotation-cache-stored-time' });
  }
  if ((record.view === null) === (record.rejection === null)) {
    throw Object.assign(new Error('Community annotation IndexedDB record holds exactly one of view and rejection'), { code: 'annotation-cache-view-or-rejection' });
  }
  return {
    path,
    sha,
    view: record.view === null ? null : assertCachedView(path, record.view),
    rejection: record.rejection === null ? null : assertRejection(record.rejection, 'Cached rejection'),
  };
}

function assertIgnoredList(value, label) {
  if (!Array.isArray(value)) throw Object.assign(new Error(`${label} must be an array`), { code: 'annotation-cache-ignored-list' });
  return value.map((entry, index) => {
    if (
      entry === null ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      Object.keys(entry).sort().join(',') !== 'path,reason'
    ) {
      throw Object.assign(new Error(`${label}[${index}] must contain exactly path and reason`), { code: 'annotation-cache-ignored-keys' });
    }
    return {
      path: assertExactText(entry.path, `${label}[${index}].path`),
      reason: assertExactText(entry.reason, `${label}[${index}].reason`),
    };
  });
}

const MARKER_KEYS = 'annotationsOid,commitOid,completedAt,ignored,scopeKey,usersOid';

function exactMarker(value, scopeKey) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !== MARKER_KEYS ||
    value.scopeKey !== scopeKey
  ) {
    throw Object.assign(new Error('Community annotation Pull marker must contain exactly its scope, commit, tree ids, ignored paths and completion time'), { code: 'annotation-pull-marker-keys' });
  }
  assertCacheSha(value.commitOid);
  assertCacheSha(value.annotationsOid);
  assertCacheSha(value.usersOid);
  if (!Number.isSafeInteger(value.completedAt) || value.completedAt < 0) {
    throw Object.assign(new Error('Community annotation Pull marker completedAt must be a nonnegative safe integer'), { code: 'annotation-pull-marker-time' });
  }
  return {
    commitOid: value.commitOid,
    annotationsOid: value.annotationsOid,
    usersOid: value.usersOid,
    ignored: assertIgnoredList(value.ignored, 'Community annotation Pull marker ignored'),
    completedAt: value.completedAt,
  };
}

/** A holder whose `value` is a read request's result once it succeeds (its failure fails the transaction). */
function resultOf(request) {
  const holder = { value: undefined };
  request.onsuccess = () => {
    holder.value = request.result;
  };
  return holder;
}

export class CommunityAnnotationFileCache {
  /**
   * @param {{indexedDB?: IDBFactory|null, keyRange?: typeof IDBKeyRange|null}} [options]
   *   the IndexedDB factory and key ranges (the page's by default; tests give
   *   their own)
   */
  constructor({ indexedDB: factory = null, keyRange = null } = {}) {
    const databases = factory ?? (typeof indexedDB === 'undefined' ? null : indexedDB);
    this._databases = databases;
    this._keyRange = keyRange ?? (typeof IDBKeyRange === 'undefined' ? null : IDBKeyRange);
    // Closed when a newer version asks or the browser closes it: the next operation opens again (`init`).
    this._connection = databases === null ? null : indexedDbConnection(databases, DB_NAME, DB_VERSION, (db) => {
      // A cache, regenerated by the next Pull: an earlier layout is
      // dropped whole, never read.
      for (const name of Array.from(db.objectStoreNames)) db.deleteObjectStore(name);
      db.createObjectStore(FILES, { keyPath: ['scopeKey', 'path', 'sha'] });
      db.createObjectStore(PULLS, { keyPath: 'scopeKey' });
    });
  }

  _requireConnection() {
    if (this._connection === null || this._keyRange === null) {
      throw cacheUnavailable('annotation-cache-no-indexeddb', 'IndexedDB is required for the community annotation file cache');
    }
    return this._connection;
  }

  /** Open the database (idempotent). */
  async init() {
    const connection = this._requireConnection();
    try {
      await connection.open();
    } catch (cause) {
      throw notOpened(cause);
    }
  }

  /**
   * Open the database and hear it answer: what a person's own use of the
   * cache starts with (a Pull, the last Pull shown again, a clear). Where the
   * storage gives no answer within the time it is waited for
   * (`utils/storage-wait.js`) this fails as `init` does, and `late` is called
   * once it answers after all. `pressed`: for a press of the person's (a Pull,
   * a clear), which waits anew each time.
   *
   * @param {{late?: (() => void)|null, pressed?: boolean}} [options]
   */
  async ready({ late = null, pressed = false } = {}) {
    const connection = this._requireConnection();
    const answer = async () => {
      try {
        await connection.answered();
      } catch (cause) {
        throw notOpened(cause);
      }
      await this._transaction([PULLS], 'readonly', (stores) => resultOf(stores[PULLS].count()), { label: 'Community annotation cache question' });
      return true;
    };
    const answers = await (pressed ? askOnPress(answer, false)
      : askDatabase({ indexedDB: this._databases }, answer, false, late === null ? null : () => late()));
    if (!answers) throw notOpened(storageSilent(DB_NAME));
  }

  /**
   * What `read` gives of a scope, read once more from GitHub where its
   * records are damaged (`ANNOTATION_CACHE_CORRUPT`): the scope is emptied
   * first, so that `read` finds nothing kept.
   *
   * @template T
   * @param {{datasetId: string, repoRef: string, userId: number}} scope
   * @param {() => Promise<T>} read
   * @returns {Promise<T>}
   */
  async throughDamage(scope, read) {
    try {
      return await read();
    } catch (error) {
      if (error?.kind !== ANNOTATION_CACHE_CORRUPT) throw error;
      console.warn('[CommunityAnnotation] The files kept of the last Pull are damaged; they are read again from GitHub.', error);
      await this.clearRepo(scope);
      return read();
    }
  }

  _scopeKey(scope) {
    const scopeKey = toCacheScopeKey(scope);
    if (!scopeKey) throw Object.assign(new Error('Community annotation cache scope is incomplete'), { code: 'annotation-cache-scope' });
    if (this._connection?.opened !== true) throw cacheUnavailable('annotation-cache-not-started', 'Community annotation file cache is not initialized');
    return scopeKey;
  }

  /** Every key of a scope (`[scopeKey, path, sha]` sorts after `[scopeKey]` and before `[scopeKey, []]`). */
  _scopeRange(scopeKey) {
    return this._keyRange.bound([scopeKey], [scopeKey, []]);
  }

  _pathRange(scopeKey, path) {
    return this._keyRange.bound([scopeKey, path], [scopeKey, path, []]);
  }

  /** Run `work(stores)` in one transaction; resolves with its result once it commits. */
  async _transaction(names, mode, work, { signal = null, label }) {
    const tx = await this._connection.begin(names, mode);
    return new Promise((resolve, reject) => {
      let settled = false;
      let result;
      let stopWaiting = () => {};
      const settle = (callback, value) => {
        if (settled) return;
        settled = true;
        stopWaiting();
        callback(value);
      };
      try {
        const stores = Object.fromEntries(names.map((name) => [name, tx.objectStore(name)]));
        committed(tx).then(() => settle(resolve, result), (error) => settle(reject, error));
        result = work(stores, (error) => settle(reject, abortTransactionAfterFailure(tx, error, label)));
        // Already aborted: the transaction is aborted at once, before it commits.
        // The caller hears it now: a storage that gives no answer says nothing of the abort either.
        stopWaiting = onAbort(signal, () => {
          settle(reject, abortReason(signal));
          try {
            tx.abort();
          } catch (error) {
            // It has committed or failed already.
            if (error?.name !== 'InvalidStateError') throw error;
          }
        });
      } catch (error) {
        settle(reject, abortTransactionAfterFailure(tx, error, label));
      }
    });
  }

  /**
   * The blob id of every file the scope keeps (one `getAllKeys`, no record
   * bodies): `Map<path, sha>`.
   *
   * @param {{datasetId: string, repoRef: string, userId: number}} scope
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async getKnownShas(scope, { signal = null } = {}) {
    await this.init();
    const scopeKey = this._scopeKey(scope);
    const keys = await this._transaction([FILES], 'readonly', (stores) =>
      resultOf(stores[FILES].getAllKeys(this._scopeRange(scopeKey))),
    { signal, label: 'Community annotation cache key read' });
    const known = new Map();
    for (const key of keys.value ?? []) {
      if (!Array.isArray(key) || key.length !== 3 || key[0] !== scopeKey) {
        throw cacheCorrupt('annotation-cache-key-shape', 'Community annotation IndexedDB cache holds a key of another shape');
      }
      const [, path, sha] = key;
      try {
        assertCachePath(path);
        assertCacheSha(sha);
      } catch (cause) {
        throw cacheCorrupt('annotation-cache-key', 'Community annotation IndexedDB cache holds an invalid key', cause);
      }
      if (known.has(path)) {
        throw cacheCorrupt('annotation-cache-two-versions', `Community annotation IndexedDB cache holds two versions of ${JSON.stringify(path)}`);
      }
      known.set(path, sha);
    }
    return known;
  }

  /**
   * Keep a batch of files in one transaction: each replaces whatever version
   * of its path the scope held. Every record is checked before the
   * transaction opens.
   *
   * @param {{datasetId: string, repoRef: string, userId: number}} scope
   * @param {Array<{path: string, sha: string, view: object}|{path: string, sha: string, rejection: {code: string, message: string}}>} records
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async putRecords(scope, records, { signal = null } = {}) {
    const ownerSignal = requireSignalOrNull(signal, 'Community annotation cache signal');
    throwIfAborted(ownerSignal);
    await this.init();
    throwIfAborted(ownerSignal);
    if (!Array.isArray(records)) throw new ContractError('annotation-cache-records-list', 'Community annotation cache records must be an array');
    const scopeKey = this._scopeKey(scope);
    const seen = new Set();
    const storedAt = Date.now();
    const exact = records.map((record, index) => {
      const checked = exactInputRecord(record, index);
      if (seen.has(checked.path)) {
        throw Object.assign(new Error(`Community annotation cache batch path ${JSON.stringify(checked.path)} is duplicated`), { code: 'annotation-cache-path-twice' });
      }
      seen.add(checked.path);
      return { scopeKey, ...checked, storedAt };
    });
    if (exact.length === 0) return;
    await this._transaction([FILES], 'readwrite', (stores) => {
      for (const record of exact) {
        stores[FILES].delete(this._pathRange(scopeKey, record.path));
        stores[FILES].put(record);
      }
    }, { signal: ownerSignal, label: 'Community annotation cache batch write' });
    throwIfAborted(ownerSignal);
  }

  /**
   * One file's record, or null.
   *
   * @param {{datasetId: string, repoRef: string, userId: number}} scope
   * @param {string} path
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{path: string, sha: string, view: object|null, rejection: object|null}|null>}
   */
  async getRecord(scope, path, { signal = null } = {}) {
    await this.init();
    const scopeKey = this._scopeKey(scope);
    const p = assertCachePath(path);
    const holder = await this._transaction([FILES], 'readonly', (stores) =>
      resultOf(stores[FILES].getAll(this._pathRange(scopeKey, p))),
    { signal, label: 'Community annotation cache record read' });
    const records = holder.value ?? [];
    if (records.length > 1) throw cacheCorrupt('annotation-cache-two-versions', `Community annotation IndexedDB cache holds two versions of ${JSON.stringify(p)}`);
    if (records.length === 0) return null;
    try {
      return exactStoredRecord(records[0], scopeKey);
    } catch (cause) {
      throw cacheCorrupt('annotation-cache-stored-record', `Community annotation cache record ${JSON.stringify(p)} is invalid`, cause);
    }
  }

  /**
   * Hand every record of a scope to `onRecord(record)` in path order, from
   * one cursor, so a Pull folds the cache without holding every file.
   * `onRecord` runs synchronously inside the cursor (an IndexedDB transaction
   * cannot outlive an awaited callback); a throw aborts the scan and rejects.
   *
   * @param {{datasetId: string, repoRef: string, userId: number}} scope
   * @param {(record: {path: string, sha: string, view: object|null, rejection: object|null}) => void} onRecord
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<number>} how many records were handed on
   */
  async forEachRecord(scope, onRecord, { signal = null } = {}) {
    if (typeof onRecord !== 'function') throw new ContractError('annotation-cache-scan-callback', 'Community annotation cache scan requires onRecord');
    await this.init();
    const scopeKey = this._scopeKey(scope);
    let count = 0;
    let previousPath = null;
    await this._transaction([FILES], 'readonly', (stores, fail) => {
      const request = stores[FILES].openCursor(this._scopeRange(scopeKey));
      request.onsuccess = () => {
        try {
          const cursor = request.result;
          if (!cursor) return;
          let record;
          try {
            record = exactStoredRecord(cursor.value, scopeKey);
          } catch (cause) {
            throw cacheCorrupt('annotation-cache-stored-record', 'Community annotation IndexedDB cache contains an invalid record', cause);
          }
          if (record.path === previousPath) {
            throw cacheCorrupt('annotation-cache-two-versions', `Community annotation IndexedDB cache holds two versions of ${JSON.stringify(record.path)}`);
          }
          previousPath = record.path;
          count += 1;
          onRecord(record);
          cursor.continue();
        } catch (error) {
          fail(error);
        }
      };
    }, { signal, label: 'Community annotation cache scan' });
    return count;
  }

  /** Remove every file of a scope whose path is not in `keepPaths`. */
  async pruneToPaths(scope, keepPaths, { signal = null } = {}) {
    if (!(keepPaths instanceof Set)) throw Object.assign(new Error('Community annotation cache keepPaths must be a Set'), { code: 'annotation-cache-keep-paths' });
    const ownerSignal = requireSignalOrNull(signal, 'Community annotation cache signal');
    await this.init();
    const scopeKey = this._scopeKey(scope);
    const known = await this.getKnownShas(scope, { signal: ownerSignal });
    const stale = [...known.keys()].filter((path) => !keepPaths.has(path));
    if (stale.length === 0) return 0;
    await this._transaction([FILES], 'readwrite', (stores) => {
      for (const path of stale) stores[FILES].delete(this._pathRange(scopeKey, path));
    }, { signal: ownerSignal, label: 'Community annotation cache prune' });
    return stale.length;
  }

  /** The last completed Pull of a scope, or null. */
  async getPullMarker(scope, { signal = null } = {}) {
    await this.init();
    const scopeKey = this._scopeKey(scope);
    const holder = await this._transaction([PULLS], 'readonly', (stores) =>
      resultOf(stores[PULLS].get(scopeKey)),
    { signal, label: 'Community annotation Pull marker read' });
    if (holder.value === undefined || holder.value === null) return null;
    try {
      return exactMarker(holder.value, scopeKey);
    } catch (cause) {
      throw cacheCorrupt('annotation-cache-pull-marker', 'Community annotation Pull marker is invalid', cause);
    }
  }

  /** Record a completed Pull: `{commitOid, annotationsOid, usersOid, ignored}`. */
  async setPullMarker(scope, { commitOid, annotationsOid, usersOid, ignored }, { signal = null } = {}) {
    const ownerSignal = requireSignalOrNull(signal, 'Community annotation cache signal');
    await this.init();
    const scopeKey = this._scopeKey(scope);
    const marker = exactMarker({
      scopeKey,
      commitOid,
      annotationsOid,
      usersOid,
      ignored,
      completedAt: Date.now(),
    }, scopeKey);
    await this._transaction([PULLS], 'readwrite', (stores) => {
      stores[PULLS].put({ scopeKey, ...marker });
    }, { signal: ownerSignal, label: 'Community annotation Pull marker write' });
  }

  /** Forget a scope's last completed Pull (a Pull about to write records). */
  async deletePullMarker(scope, { signal = null } = {}) {
    const ownerSignal = requireSignalOrNull(signal, 'Community annotation cache signal');
    await this.init();
    const scopeKey = this._scopeKey(scope);
    await this._transaction([PULLS], 'readwrite', (stores) => {
      stores[PULLS].delete(scopeKey);
    }, { signal: ownerSignal, label: 'Community annotation Pull marker delete' });
  }

  /** Remove everything a scope keeps: its marker first, then its files. */
  async clearRepo(scope) {
    await this.ready({ pressed: true });
    const scopeKey = this._scopeKey(scope);
    await this._transaction([PULLS, FILES], 'readwrite', (stores) => {
      stores[PULLS].delete(scopeKey);
      stores[FILES].delete(this._scopeRange(scopeKey));
    }, { label: 'Community annotation cache clear' });
    return true;
  }
}

let _cache = null;

export function getCommunityAnnotationFileCache() {
  if (_cache) return _cache;
  _cache = new CommunityAnnotationFileCache();
  return _cache;
}
