/**
 * A store on a web host: a Zarr folder served file by file (a static site,
 * Hugging Face, an S3 or GCS bucket, a CDN).
 *
 * A web host cannot list a folder, so the store is opened from consolidated
 * metadata (Zarr v2 `.zmetadata`, or the consolidated metadata inside a Zarr
 * v3 root `zarr.json`): one request describes every node.
 *
 * Chunks are fetched with plain GET requests, many in flight at once
 * (`concurrency`: a number, or a link whose concurrency follows the protocol
 * in use, `formats/io/link.js`); requests of background work (an activity marked
 * `background`) wait while any other request waits and never take the last
 * slot, as in the byte reader. An object the host answers 404 (or 410) for is absent, so
 * it reads as the fill value; so is one it answers with a web page (a
 * single-page site's page for any path it has nothing at, sent as 200:
 * `isWebPageAnswer`), since no Zarr object is HTML. But a host that has
 * nothing of the store any more answers the same for every object of it: a
 * sign-in page once a session ran out, a site taken down, a folder moved. So
 * an absence is believed only once the store answered something asked for
 * after it (`requireServed`), its root document asked again (one `HEAD` for
 * all the absences before it) unless another object came first; where that
 * is a page or absent too, the read fails with what answered, and nothing is
 * kept or forgotten. And a page is an absence only at a host that answers a
 * path nobody has with one (`requirePageOfNothing`, asked once): at any other
 * it stands in for an object that is there (a proxy's or a portal's page for
 * one request), and the read fails. An S3 or Google Cloud Storage bucket that does
 * not let the reader list it answers 403 for a missing object
 * (`io/s3.js` `bucketHidesMissing`). On such a bucket a 403 is that object
 * being absent for the two root metadata documents opening asks for in
 * turn (`.zmetadata`, then `zarr.json`: a store has one of them), and for
 * any other object once the bucket has served one of the store's (zarr-python
 * leaves out every chunk holding only the fill value); a bucket the reader
 * may not read serves nothing, and its 403 refuses the store. Every request goes past the browser's HTTP cache (`cache:
 * 'no-store'`): WebKit never finished reading the bodies of chunks it served
 * from its cache to the reader worker (a page reloaded with a warm
 * cache waits for them forever), and nothing then mixes chunks
 * cached from an earlier version of a store with its current metadata. A
 * request the host says is busy or failing (408, 429, 5xx), whose connection
 * fails (a 503 sent without CORS headers arrives as exactly that) or that
 * stalls (`formats/io/link.js`, `ResponseClock`) is made again with growing
 * waits (`byte-source.js`, `withRetries`); a request is never left hanging.
 *
 * A sharded array reads byte ranges of its shards: the index with one
 * request (`Range: bytes=-N`, the last N bytes), then the inner chunks it
 * needs, neighbors merged into one request. Ranges asked for in one task
 * are merged as the byte reader merges them: within the link's merge gap and
 * request size as measured (`formats/io/link.js`), the source's prior until
 * then. A suffix range is not a CORS-safelisted request, so a host that
 * refuses the preflight (GitHub) is asked for the shard's size with `HEAD`
 * instead (once refused, every later shard is read that way). A host that
 * answers a range with the whole object (HTTP 200) has its answer kept,
 * within the source's cache budget, so the next ranges of that object
 * (a shard's inner chunks after its index) are cut from it instead of
 * fetching it again.
 *
 * Mirrors (`mirrors`: other URLs of the same folder, such as a public S3
 * bucket's other addresses, `io/s3.js`) spread the requests over their
 * hosts, each to the address with the fewest requests asked of it (the
 * store's own first): over HTTP/1.1 a browser keeps six connections to
 * each, so the caller's concurrency counts six to each address. A mirror is
 * judged as `httpByteSource` judges one (`io/mirrors.js`): dropped when it
 * answers as the store's own URL would not, struck when silent or
 * unreachable (dropped at the second strike in a row), kept when busy, and the request asked of the
 * store's own URL at once; a mirror's "absent" (404) counts as the store's
 * own does, once that mirror served the store after it.
 *
 * A range's answer that names another range, or another size of an object
 * whose size is known, is refused (`requireAnsweredRange`).
 *
 * What the store's reads fetch is kept in this browser across visits
 * (`keeping`, `data/kept/kept-parts.js`) when its opener knows a version naming
 * its content (`data/anndata/open.js`: the commit or git tree a provider
 * reads it at, asked of the provider at every opening): `keeping.open`,
 * asked at the store's first read, answers with the store's kept parts
 * (null: nothing is kept). Under such a version nothing of the store can
 * change, its metadata included: every object, the consolidated metadata
 * too, is read from them where they hold it (a whole object, or the ranges
 * of a shard read before), and an object the host answered as absent
 * before is not asked for again; what they do not hold is fetched, and
 * kept with the validator its host answered it with (an absent answer
 * kept as such). What this cannot see: an
 * object rewritten without its metadata, on a host that answers it from
 * what is kept (not fetched again), is not noticed until it is fetched; a
 * writer of AnnData or `prepare()` writes the metadata again with any
 * write.
 *
 * An object answered with another validator than before, or one never read
 * that says it was written after the store was opened, may be a store written
 * again or only a site deployed again: GitHub Pages gives every file new
 * validators at every deployment although its bytes are the same. What must
 * not happen is a read that mixes two versions, so the bytes decide
 * (`io/read-witness.js`): the object's own earlier read, its consolidated
 * metadata and one read of each array read so far are compared, once per
 * deployment of the metadata. The same bytes read on, silently. Any other
 * bytes, another size or an object gone are the store rewritten: the read is
 * refused as changed, and every later read of this store too. Other bytes and
 * another size make every kept copy of the store stale, and it is forgotten;
 * an object gone shows no other version of it, and what is kept stays.
 *
 * Requests go through `routedFetch`: a store of a notebook widget's host
 * (`EMBEDDED_HOST_ORIGIN`) is read through the page that embeds the viewer.
 *
 * The stored size of an object is unknown until it has been fetched, so
 * `storedSize` answers null for chunks not yet read (and a sharded array's
 * cost comes from its shard index instead).
 *
 * `version()` is the store's version as opened: the validators (`ETag` and
 * `Last-Modified`, each the host names) of its consolidated metadata;
 * `unchanged()` asks them again with one `HEAD`, and when they moved compares
 * what was read (above). A store read again with
 * other cells is taken over (its structure, chunk indexes and decoded
 * chunks kept) only while it is unchanged (`anndata-reader-worker.js`,
 * `sourceKey`). What that requires: every writer of a Zarr store writes its
 * consolidated metadata again when it writes the store, so its write time
 * (`Last-Modified`), or a tag the host makes from it (`cellucid serve`'s
 * `ETag`: the file's size, times and inode), moves with any rewrite. A host
 * naming only a tag made from the bytes (GitHub's raw files name no write
 * time) shows a rewrite only when the metadata's bytes change: one that
 * keeps every shape and attribute and changes only values is not seen, and
 * the store is taken over (reading a link anew would get those bytes from
 * the browser's cache of that host likewise, for as long as it allows).
 *
 * @module formats/zarr/stores/http
 */

import { ReadWitness, witnessHolds } from '../../io/read-witness.js';
import {
  ByteSourceError,
  BYTE_SOURCE_FAILURES,
  REMOTE_POLICY,
  fetchOnce,
  isTransientFailure,
  isTransientAnswer,
  isTransientStatus,
  isWebPageAnswer,
  ownFaultOf,
  requireAnsweredRange,
  changedWhereServed,
  refusedStatusError,
  spreadOf,
  transientStatusError,
  withRetries,
} from '../../io/byte-source.js';
import { ResponseClock } from '../../io/link.js';
import { routedFetch } from '../../io/host-fetch.js';
import { createMirrorSet } from '../../io/mirrors.js';
import { bucketHidesMissing } from '../../io/s3.js';
import { strongEtag } from '../../io/identity.js';
import { realmHosts } from '../../io/hosts.js';
import { storeObjects, storeObjectsKey } from '../../io/range-cache.js';
import { batchedRanges, createLimiter, normalizeKey } from './common.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { ContractError } from '../../../utils/errors.js';
import { SharedWorks, awaitWithSignal } from '../../../utils/abort.js';

/**
 * What this browser keeps of a store's objects across visits, as the store
 * reads it and adds to it: the data layer's kept parts of a file
 * (`data/kept/kept-parts.js` `KeptParts`), handed in by the opener through
 * `keeping.open`. An object is named by its key; a range is `[start, end)`
 * of its bytes.
 *
 * @typedef {Object} StoreKeptParts
 * @property {() => Promise<void>} open - Resolves once what is kept may be read (never rejects)
 * @property {(key: string) => {size: number|null, validator: string|null}|null} objectInfo
 *   What is known of an object: its exact size and its host's validator, each null when not known
 * @property {(key: string) => boolean} isAbsent - Whether the host answered the object as absent before
 * @property {(key: string) => void} keepAbsent - Keep that the host answered the object as absent
 * @property {(start: number, end: number, key: string) => number[][]} missing
 *   The ranges of `[start, end)` nothing kept holds, ascending, each a `[start, end)` pair
 * @property {(start: number, end: number, key: string) => number} bytesToFetch
 *   The bytes of `[start, end)` nothing kept holds
 * @property {(offset: number, length: number, key: string) => Promise<Uint8Array>} read
 *   Kept bytes, every one of them kept; rejects when a kept page is damaged
 * @property {(start: number, bytes: Uint8Array, key: string, facts: {size: number|null, validator: string|null}) => void} keep
 *   Keep bytes fetched at `start`, with what the host said of the object
 * @property {(start: number, bytes: Uint8Array, key: string, facts: {size: number|null, validator: string|null}) => void} replace
 *   Keep bytes read again (`io/anew.js`) in place of the damaged ones kept
 * @property {() => Promise<void>} letGo - Forget every kept byte of the store, and go on keeping
 * @property {() => void} changed - The store's host showed another version of it: every kept copy of it is stale
 * @property {() => Promise<void>} close - Complete what is being kept and let it all go
 */

/** The objects that name a store's version: its consolidated metadata. */
const METADATA_KEYS = new Set(['.zmetadata', 'zarr.json']);

/** The root documents opening asks for in turn, one of which a store lacks (`zarr/open.js`). */
const ROOT_PROBES = METADATA_KEYS;

/** A path no store has an object at. */
const NOWHERE = 'cellucid-nothing-is-here';

/** What `requestFrom` gives for an object a web page was answered in place of. */
const WEB_PAGE = Symbol('a web page in place of an object');

/**
 * A response's validators, as one string: its strong `ETag` (a weak one
 * names no bytes: `formats/io/identity.js` `strongEtag`, the one rule) and
 * its `Last-Modified`, each the host names; null when it names neither.
 * Both are kept: an `ETag` many hosts make from the object's bytes alone
 * (S3, GitHub), and `Last-Modified` says when it was written.
 */
function validatorOf(response) {
  const parts = [];
  const etag = strongEtag(response?.headers?.get?.('ETag') ?? null);
  if (etag !== null) parts.push(`etag:${etag}`);
  const modified = response?.headers?.get?.('Last-Modified') ?? null;
  if (modified !== null && modified !== '') parts.push(`modified:${modified}`);
  return parts.length === 0 ? null : parts.join(' ');
}

/** The object's whole size as a range's answer states it (`Content-Range`), or null. */
function totalOfAnswer(response) {
  const stated = /\/(\d+)\s*$/.exec(response?.headers?.get?.('Content-Range') ?? '');
  return stated === null ? null : Number(stated[1]);
}

/**
 * @param {string} baseUrl - URL of the store folder (a query string, as on a signed URL, is kept on every request)
 * @param {{fetch?: typeof fetch, concurrency?: number|import('../../io/link.js').LinkMeter, mergeGapBytes?: number,
 *          maxRequestBytes?: number, cacheBytes?: number, absentStatuses?: number[], name?: string,
 *          onTransfer?: (progress: {url: string, bytes: number, requests: number, ms: number}) => void,
 *          mirrors?: string[],
 *          hosts?: ReturnType<import('../../io/hosts.js').createHostBook>,
 *          keeping?: {version: string, open: () => Promise<StoreKeptParts|null>}|null,
 *          allowed?: (() => Promise<void>)|null}} [options]
 *   `allowed`: what the first request waits for (what is kept is read
 *   without it), and fails with; asked again until it lets one go;
 *   `keeping`: a store whose version names its content (`version`, its
 *   provider's) and what this browser keeps of it (`open`);
 *   `mergeGapBytes` and `maxRequestBytes` hold until a link given as
 *   `concurrency` is measured, which every request also measures;
 *   `cacheBytes` bounds the whole objects kept; `onTransfer` hears the
 *   running totals after every answered request (the Transfers log);
 *   `hosts`, the book of hosts its requests are counted in (`io/hosts.js`:
 *   request budgets, deliveries; this realm's); `mirrors`, other URLs of
 *   the same folder (above).
 */
export function httpStore(baseUrl, {
  keeping = null,
  fetch: fetchImpl = routedFetch,
  concurrency = REMOTE_POLICY.concurrency,
  mergeGapBytes = REMOTE_POLICY.mergeGapBytes,
  maxRequestBytes = REMOTE_POLICY.maxRequestBytes,
  cacheBytes = REMOTE_POLICY.cacheBytes,
  absentStatuses = [404, 410],
  name,
  onTransfer = null,
  mirrors = [],
  hosts = realmHosts,
  allowed = null,
} = {}) {
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new ContractError('http-store-url', 'httpStore needs an absolute URL.');
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') throw new ContractError('http-store-scheme', 'httpStore reads http(s) URLs only.');
  if (typeof fetchImpl !== 'function') throw new ContractError('http-store-fetch', 'httpStore needs fetch.');
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  /** The store's URL, then its mirrors; requests asked of each; mirrors proven or dropped. */
  const bases = [base, ...mirrors.map(mirror => {
    let parsed;
    try {
      parsed = new URL(mirror);
    } catch {
      throw new ContractError('http-store-mirror', 'httpStore mirrors are absolute http(s) URLs.');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new ContractError('http-store-mirror', 'httpStore mirrors are absolute http(s) URLs.');
    if (!parsed.pathname.endsWith('/')) parsed.pathname += '/';
    return parsed;
  })];
  /** Which address each request goes to, and which mirrors are still asked (`io/mirrors.js`). */
  const addresses = createMirrorSet(bases.length);
  /**
   * The absences each address answered, counted, and how many of them it
   * answered something of the store after: those are believed
   * (`requireServed`).
   */
  const absences = bases.map(() => ({ answered: 0, believed: 0 }));
  /** Whether each address is known to answer a path nobody has with a web page (`requirePageOfNothing`). */
  const pageOfNothing = bases.map(() => false);
  /** The question whether an address still serves the store, shared by every read whose absence waits on it. */
  const asking = new SharedWorks();
  /** The first object the store answered, its root document: what `requireServed` asks for again. */
  let root = null;
  /** Its validator when it was last asked for again. */
  let rootNow = null;
  const storeName = name ?? (decodeURIComponent(base.pathname.split('/').filter(Boolean).pop() ?? '') || base.host);
  const absent = new Set(absentStatuses);
  /** A bucket answering 403 for a missing object, at every address (`bucketHidesMissing`). */
  const hidesMissing = bases.every(at => bucketHidesMissing(at.href));
  /** Whether the host served one of the store's objects: then a bucket's 403 is an absent object. */
  let served = false;
  const limit = createLimiter(concurrency);
  const link = typeof concurrency === 'number' ? null : concurrency;
  const clock = link?.responses ?? new ResponseClock();
  const mergeGap = () => (link?.measured ? link.mergeGapBytes : mergeGapBytes);
  const requestBytes = () => (link?.measured ? link.maxRequestBytes : maxRequestBytes);
  /** Objects a host sent whole for a range, by key, least recently used first. */
  const whole = new Map();
  let wholeBytes = 0;
  function keepWhole(key, bytes) {
    if (bytes.length > cacheBytes) return;
    const previous = whole.get(key);
    if (previous !== undefined) {
      whole.delete(key);
      wholeBytes -= previous.length;
    }
    whole.set(key, bytes);
    wholeBytes += bytes.length;
    while (wholeBytes > cacheBytes) {
      const [oldest, evicted] = whole.entries().next().value;
      whole.delete(oldest);
      wholeBytes -= evicted.length;
    }
  }
  function fromWhole(key) {
    const bytes = whole.get(key);
    if (bytes === undefined) return undefined;
    whole.delete(key);
    whole.set(key, bytes);
    return bytes;
  }
  /** What was read (answers with a body: `stats()`). */
  const stats = { requests: 0, bytes: 0 };
  /** Every request answered (the Transfers log). */
  const transferred = { requests: 0, bytes: 0 };
  const sizes = new Map();
  /**
   * Objects the host answered as absent while this store is open: absent
   * still, as a Zarr writer leaves out a chunk that holds only the fill
   * value, and a read of it is the fill value again. Asked once, however
   * many reads touch it (a store rewritten meanwhile is refused by the
   * reads that see it, `requireNotRewritten`). The page keeps them too, for
   * the store's other openings of this version (`pageObjects`).
   */
  const absentKeys = new Set();
  /** The root documents a web page was answered in place of, when last asked, each with its host (`webPageAt`). */
  const webPages = new Map();
  const keepAbsent = (key, parts) => {
    parts?.keepAbsent(key);
    if (!METADATA_KEYS.has(normalizeKey(key))) pageObjects()?.keepAbsent(key);
  };
  /**
   * `key` is absent (after `requireNotGone`): remembered here, across visits
   * under a content version, and in the page. What was asked for before the
   * store served anything (a root document it lacks) is kept once it has.
   * An object that may be a piece this copy lacks (`required`) never is:
   * once it was mended the next read finds it.
   */
  const noteAbsent = (key, parts, { required = false }) => {
    if (required) return;
    absentKeys.add(key);
    if (root !== null) keepAbsent(key, parts);
  };
  /** The store served `key`: the first it serves is its root document. */
  const noteServed = (key, parts) => {
    if (root !== null) return;
    root = normalizeKey(key);
    for (const lacked of absentKeys) keepAbsent(lacked, parts);
  };
  /** Whether `key` is known absent: by this store, across visits, or by the page for this version (metadata is always the host's). */
  const knownAbsent = async (key, parts, signal) => {
    if (absentKeys.has(key)) return true;
    if (parts?.isAbsent(key)) return true;
    if (METADATA_KEYS.has(normalizeKey(key))) return false;
    if (await pageObjects()?.absent(key, { link: link ?? { responses: clock }, signal })) {
      absentKeys.add(key);
      return true;
    }
    return false;
  };
  let suffixRanges = true;
  /** Whether `allowed` let a request go. */
  let allowedOnce = false;
  /**
   * What this browser keeps of the store's objects (`keeping`), asked at
   * the store's first read: a promise of the kept parts (null: nothing
   * kept), and the parts once known (`held`, for `bytesToFetch`).
   */
  /** @type {Promise<StoreKeptParts|null>|null} */
  let kept = null;
  /** @type {StoreKeptParts|null} */
  let held = null;
  const keptParts = () => {
    if (keeping !== null && kept === null) {
      kept = Promise.resolve(keeping.open()).then(async parts => {
        if (parts == null) return null;
        await parts.open();
        held = parts;
        return parts;
      }, () => null);
    }
    return kept ?? Promise.resolve(null);
  };
  /** The validator each object was answered with while the store is open. */
  const answered = new Map();
  /** What was read, to compare when a validator moves. */
  const witness = new ReadWitness();
  /** Why every read of this store is refused, once it was found rewritten: nothing mixes two versions. */
  let rewritten = null;
  /** An object written later than this asks whether the store is still what was read. */
  let knownWrittenBy = Date.now();
  /** The metadata's validator when the store was last found to hold what was read: another deployment than that is asked again. */
  let provenAt = null;
  let proving = null;

  const metadataKey = () => [...METADATA_KEYS].find(key => validators.has(key)) ?? null;

  /**
   * Refuse `key`'s read: the store was rewritten. Every later read is
   * refused too. `parts`: what is kept of the store, stale now that its host
   * showed other bytes; null where it showed none (an object is gone).
   */
  const refuseRewritten = (parts, key) => {
    rewritten = `${storeName} changed on the host while it was open ('${key}' is not what was read before); open it again to read the new version.`;
    parts?.changed();
    return new ByteSourceError(BYTE_SOURCE_FAILURES.CHANGED, rewritten);
  };
  /** Refuse `key`'s read for what the store is found to hold (`storeHolds`), unless it is what was read. */
  const requireHeld = async (parts, key, holding) => {
    const holds = await holding;
    if (holds !== 'same') throw refuseRewritten(holds === 'gone' ? null : parts, key);
  };

  /** A witness's bytes as the host holds them now, or null when it holds no such object. */
  const askWitness = async ({ key, start, length }, signal) => {
    const result = await request(key, { signal, range: `bytes=${start}-${start + length - 1}` });
    if (result === null) return null;
    // A host that ignored the range sent the whole object.
    return result.response.status === 200 ? result.bytes.subarray(start, start + length) : result.bytes;
  };

  /**
   * What the store holds of what was read: `same`, `different` (other
   * bytes), or `gone` (an object read before is absent now). Its
   * consolidated metadata is compared whole, and one read of each array
   * read. Asked once per deployment of the metadata (one `HEAD` tells it is
   * known); concurrent reads share one asking. Fails where the host serves
   * the store no more: that says nothing of what it holds.
   *
   * @param {string|null|undefined} [answered] - The metadata's validator when the caller just asked it
   * @returns {Promise<'same'|'different'|'gone'>}
   */
  const storeHolds = answered => {
    // Shared by every read waiting on it, so no one read's Stop ends it.
    proving ??= (async () => {
      const key = metadataKey();
      let now = null;
      if (key !== null) {
        now = answered === undefined ? validatorOf((await requestRoot(key, 'HEAD')).response) : answered;
        if (now !== null && now === provenAt) return 'same';
        const { bytes } = await requestRoot(key, 'GET');
        if (witness.compare(normalizeKey(key), 0, bytes) === 'different' || witness.sizeDiffers(normalizeKey(key), bytes.length)) return 'different';
      }
      const asked = witness.witnessesOfArrays().filter(each => !METADATA_KEYS.has(each.key));
      const holds = await Promise.all(asked.map(async each => {
        const bytes = await askWitness(each, null);
        return bytes === null ? 'gone' : witnessHolds(each, bytes) ? 'same' : 'different';
      }));
      for (const other of /** @type {const} */ (['different', 'gone'])) if (holds.includes(other)) return other;
      provenAt = now;
      return 'same';
    })().finally(() => {
      proving = null;
    });
    return proving;
  };

  /** What the store holds (`storeHolds`), by what was fetched of `key` under a validator that moved and what was read of it before. */
  const holdsObject = async (parts, key, start, result, size, signal) => {
    const id = normalizeKey(key);
    if (witness.sizeDiffers(id, size)) return 'different';
    const held = parts?.objectInfo(key)?.size ?? null;
    if (held !== null && size !== null && held !== size) return 'different';
    // Its own bytes first: the same range read before, what is kept of it, or a read of it before.
    let own = start === null ? 'unknown' : witness.compare(id, start, result.bytes);
    if (own === 'unknown' && start !== null) {
      const local = await fromKept(parts, key, start, start + result.bytes.length);
      if (local !== null) own = local.every((byte, at) => byte === result.bytes[at]) ? 'same' : 'different';
    }
    if (own === 'unknown') {
      const read = witness.witnessOf(id);
      if (read !== null) own = witnessHolds(read, await askWitness(read, signal)) ? 'same' : 'different';
    }
    // Nothing of its own to compare proves nothing of it.
    return own === 'same' ? storeHolds() : 'different';
  };

  /** Refuse every read once the store was found rewritten, whatever is held of it: nothing mixes two versions. */
  const requireNotRewritten = () => {
    if (rewritten !== null) throw new ByteSourceError(BYTE_SOURCE_FAILURES.CHANGED, rewritten);
  };

  /**
   * `key` is absent. An object read before (or on an earlier visit, by what
   * is kept of it) and gone is a store rewritten; one never read is only
   * absent, in the store that was opened: where its root document was
   * deployed again meanwhile, what was read decides.
   */
  const requireNotGone = async (parts, key) => {
    requireNotRewritten();
    if (witness.has(normalizeKey(key)) || (parts?.objectInfo(key) ?? null) !== null) throw refuseRewritten(null, key);
    const read = validators.get(root) ?? null;
    if (rootNow !== null && read !== null && rootNow !== read && rootNow !== provenAt) await requireHeld(parts, key, storeHolds(rootNow));
    requireNotRewritten();
  };

  /**
   * Check what was fetched of `key` against what was read of the store before
   * (module doc). `start` null: where it lies is not known (a suffix whose
   * host does not show its `Content-Range`), so it is compared by its object's
   * earlier reads and is no witness itself.
   */
  const checkFetched = async (parts, key, start, result, { whole = false, signal = null } = {}) => {
    requireNotRewritten();
    const validator = validatorOf(result.response);
    const before = answered.get(key) ?? parts?.objectInfo(key)?.validator ?? null;
    const size = whole ? result.bytes.length : totalOfAnswer(result.response);
    if (before !== null && validator !== null && before !== validator) {
      await requireHeld(parts, key, holdsObject(parts, key, start, result, size, signal));
    } else {
      const written = Date.parse(result.response?.headers?.get?.('Last-Modified') ?? '');
      if (written > knownWrittenBy) {
        await requireHeld(parts, key, storeHolds());
        knownWrittenBy = Math.max(written, Date.now());
      }
    }
    requireNotRewritten();
    if (validator !== null) {
      answered.set(key, validator);
      if (start !== null) witness.note(normalizeKey(key), start, result.bytes);
      witness.noteSize(normalizeKey(key), size);
    }
    return validator;
  };

  /** `checkFetched`, then keep it (unless it is the metadata, read anew every time). */
  const keepFetched = async (parts, key, start, result, { whole = false, signal = null, anew = false } = {}) => {
    const validator = await checkFetched(parts, key, start, result, { whole, signal });
    parts?.[anew ? 'replace' : 'keep'](start, result.bytes, key, { size: whole ? result.bytes.length : null, validator });
  };
  /** The kept bytes `[start, end)` of `key`, or null when they are not all kept (or a kept page is damaged). */
  const fromKept = async (parts, key, start, end) => {
    if (parts === null || end <= start || parts.missing(start, end, key).length > 0) return null;
    try {
      return await parts.read(start, end - start, key);
    } catch {
      return null;
    }
  };

  function urlOf(key, at = base) {
    const url = new URL(at.href);
    url.pathname = at.pathname + normalizeKey(key).split('/').map(encodeURIComponent).join('/');
    return url.href;
  }

  /**
   * The store's root document, asked for again: a failure where the host
   * answers it with a web page, or as absent, says that it serves the store
   * no more, whatever it answers for its other objects.
   *
   * @param {string} key
   * @param {'HEAD'|'GET'} method
   * @param {{at?: number, signal?: AbortSignal|null}} [options]
   */
  async function requestRoot(key, method, { at = 0, signal = null } = {}) {
    let result = null;
    try {
      // A mirror is asked once, as for any object (`requestOfMirror`).
      result = await requestFrom(at, key, { method, signal, once: at !== 0 });
    } catch (error) {
      // A host that takes no `HEAD` (405, or an address signed for reads alone) is asked for the document.
      if (method !== 'HEAD' || !Number.isInteger(error?.details?.status) || isTransientStatus(error.details.status)) throw error;
    }
    if (result !== null && result !== WEB_PAGE) return result;
    // A `HEAD` shows no bytes: a document its host labels HTML is read before it is taken for a page.
    if (method === 'HEAD') return requestRoot(key, 'GET', { at, signal });
    const { host } = bases[at];
    if (webPages.has(normalizeKey(key))) {
      throw new ByteSourceError(BYTE_SOURCE_FAILURES.UNREADABLE,
        `${storeName}: ${host} now answers with a web page instead of the store's files (a sign-in or error page). Open ${host} in another tab to see what it asks for, then try again.`,
        { status: 200, url: urlOf(key, bases[at]), explained: true });
    }
    throw new ByteSourceError(BYTE_SOURCE_FAILURES.HTTP,
      `${storeName}: ${host} no longer serves this store ('${key}', read when it was opened, answers as not found now).`,
      { status: 404, url: urlOf(key, bases[at]), explained: true });
  }

  // What the link asks this host to be measured at rest (`link.js` `measureAtRest`): the root document's first byte.
  link?.askedBy(({ signal }) => (root === null ? Promise.resolve() : requestFrom(0, root, { range: 'bytes=0-0', signal })));

  /**
   * Returns once an object that the address `at` just answered as absent may
   * be believed so: once it served something of the store that was asked for
   * after that answer. One question is asked at a time, for every absence
   * answered before it was sent, so the absent chunks of a read cost about
   * one more request a round trip, not one each. Fails where the store is not
   * served any more.
   */
  async function requireServed(at, signal) {
    const counts = absences[at];
    const own = ++counts.answered;
    while (counts.believed < own) {
      await asking.run(at, async options => {
        rootNow = validatorOf((await requestRoot(root, 'HEAD', { at, signal: options.signal })).response);
      }, { signal });
    }
  }

  /**
   * Returns where the address `at`, which serves the store, answers a path
   * nobody has with a web page, as it just answered `key`: so `key` is absent.
   * Fails where it does not: the page came in place of an object.
   */
  async function requirePageOfNothing(at, key, signal) {
    if (pageOfNothing[at]) return;
    await asking.run(`${at}/${NOWHERE}`, async options => {
      pageOfNothing[at] = await requestFrom(at, NOWHERE, { signal: options.signal, once: at !== 0 }) === WEB_PAGE;
    }, { signal });
    if (pageOfNothing[at]) return;
    const { host } = bases[at];
    throw new ByteSourceError(BYTE_SOURCE_FAILURES.UNREADABLE,
      `${storeName}: ${host} answered with a web page instead of '${key}' (a sign-in or error page). Try again; if it says so again, open ${host} in another tab to see what it asks for.`,
      { status: 200, url: urlOf(key, bases[at]), explained: true });
  }

  /** What the address `at` answered for `key`: null for an absence, once it may be believed. */
  async function believed(at, key, result, signal) {
    if (result !== null && result !== WEB_PAGE) return result;
    if (root !== null) {
      await requireServed(at, signal);
      if (result === WEB_PAGE) await requirePageOfNothing(at, key, signal);
    }
    return null;
  }

  /**
   * One request, made again after a transient failure (`withRetries`); null
   * when the object is absent (`believed`). A
   * request holds its concurrency slot until its body has arrived, and never
   * while it waits to be made again. It goes to the address with the fewest
   * requests asked of it (`io/mirrors.js`).
   */
  async function request(key, options = {}) {
    if (allowed !== null && !allowedOnce) {
      await awaitWithSignal(allowed(), options.signal ?? null);
      allowedOnce = true;
    }
    const chosen = addresses.take();
    try {
      return chosen === 0 ? await requestOwn(0, key, options) : await requestOfMirror(chosen, key, options);
    } catch (error) {
      // The host answered another size: every later read is refused too.
      if (error?.code === BYTE_SOURCE_FAILURES.CHANGED && rewritten === null) {
        rewritten = error.message;
        held?.changed();
      }
      throw error;
    } finally {
      addresses.release(chosen);
    }
  }

  /**
   * A request asked of a mirror, once: a stall or no connection strikes
   * it, a busy answer leaves it be, an answer the store's own URL would not
   * give drops it (`io/mirrors.js`); either way the store's own URL is asked at
   * once.
   */
  async function requestOfMirror(chosen, key, options) {
    let result;
    try {
      result = await believed(chosen, key, await requestFrom(chosen, key, { ...options, once: true }), options.signal ?? null);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      const status = error?.details?.status ?? error?.status;
      if (error?.code === BYTE_SOURCE_FAILURES.RANGE_IGNORED || error?.code === BYTE_SOURCE_FAILURES.CHANGED ||
          (Number.isInteger(status) && !isTransientStatus(status))) addresses.wrong(chosen);
      else if (!Number.isInteger(status)) addresses.failed(chosen);
      return requestInstead(key, options);
    }
    if (result === null && root === null) return requestInstead(key, options);
    addresses.succeeded(chosen);
    return result;
  }

  /** A request of the store's own URL, after a mirror failed it. */
  async function requestInstead(key, options) {
    const own = addresses.takeOwn();
    try {
      return await requestOwn(own, key, options);
    } finally {
      addresses.release(own);
    }
  }

  /** A request of the store's own URL. */
  async function requestOwn(own, key, options) {
    return believed(own, key, await requestFrom(own, key, options), options.signal ?? null);
  }

  async function requestFrom(at, key, { method = 'GET', range = null, signal = null, activity = null, retryNetwork = true, once = false } = {}) {
    const url = urlOf(key, bases[at]);
    const init = { method, cache: 'no-store' };
    if (range !== null) init.headers = { Range: range };
    // A range's length is known (a whole object's is not until it arrives).
    const bounds = /^bytes=(\d+)-(\d+)$/.exec(range ?? '');
    const expectedBytes = bounds === null ? 0 : Number(bounds[2]) - Number(bounds[1]) + 1;
    // A wait the host named (its request budget, a `Retry-After`: a served
    // store laying a matrix out) is heard by the read and the link.
    const onWait = wait => {
      activity?.waiting?.(wait);
      clock.onWait?.(wait);
    };
    return withRetries(async () => {
      // Bytes of the body are counted to the read's activity as they arrive
      // (taken back if this attempt fails), so a long request's progress
      // stays live.
      let arrived = 0;
      // The absences this request is sent after: something served now is an answer to them (`requireServed`).
      let after = 0;
      const { response, bytes, said } = await limit(async () => {
        after = absences[at].answered;
        // A request of background work (a pass, an index built ahead) is timed as one (`link.js` `passRequestMs`).
        const background = activity?.background === true;
        const started = link?.begin({ background }) ?? clock.now();
        let answer;
        try {
          answer = await fetchOnce(url, init, {
            fetchImpl,
            signal,
            clock,
            wantsBody: reply => method !== 'HEAD' && (reply.status === 200 || reply.status === 206),
            expectedBytes,
            onBytes: activity?.fetched === undefined ? null : length => {
              arrived += length;
              activity.fetched(length, 0);
            },
            onWait,
            hosts,
            // One of the folder's many object reads: a host that stops
            // answering is asked for the folder, not twice for each object
            // (`hosts.js` `admit`).
            burst: bases[at].href,
          });
        } catch (error) {
          link?.end(started, null, started, background);
          if (arrived > 0) activity.fetched(-arrived, 0);
          throw error;
        }
        link?.end(started, method === 'HEAD' ? null : answer.bytes?.length ?? 0, started, background);
        if (method !== 'HEAD') {
          transferred.requests++;
          transferred.bytes += answer.bytes?.length ?? 0;
          onTransfer?.({ url: base.href, bytes: transferred.bytes, requests: transferred.requests, ms: clock.now() - started });
        }
        return answer;
      }, signal, activity);
      const status = response.status;
      const transient = isTransientAnswer(response, said);
      // A web page in place of an object is the host's page for a path it
      // has nothing at (a single-page site answers every unknown path with
      // it, 200): the object is absent, as a 404 says. No Zarr object is HTML.
      const page = !transient && (status === 200 || status === 206) && isWebPageAnswer(response, bytes);
      if (transient || page || absent.has(status) || (status !== 200 && status !== 206)) {
        // Whatever arrived is not what was read.
        if (arrived > 0) activity.fetched(-arrived, 0);
      }
      if (transient) throw transientStatusError(response, url, said);
      if (METADATA_KEYS.has(normalizeKey(key)) || normalizeKey(key) === root) {
        if (page) webPages.set(normalizeKey(key), new URL(url).host);
        else webPages.delete(normalizeKey(key));
      }
      if (page) return WEB_PAGE;
      // A Cellucid server that refuses says so (a stopped viewer's 410): nothing is absent by it.
      if (absent.has(status) && ownFaultOf(response, said, url) === null) return null;
      if (status === 403 && hidesMissing && (served || ROOT_PROBES.has(normalizeKey(key)))) return null;
      if (status === 409) {
        // The file its server made the store from changed on disk: every
        // later read is refused too, nothing mixes two versions.
        const changed = changedWhereServed(storeName, said, { url });
        rewritten = changed.message;
        (await keptParts())?.changed();
        throw changed;
      }
      if (status !== 200 && status !== 206) {
        const refused = refusedStatusError(response, url, said);
        refused.details.url = url;
        throw refused;
      }
      if (status === 206 && bounds !== null) {
        const offset = Number(bounds[1]);
        requireAnsweredRange(response, offset, expectedBytes, sizes.get(key) ?? null, urlOf(key));
      }
      served = true;
      absences[at].believed = Math.max(absences[at].believed, after);
      stats.requests++;
      stats.bytes += bytes?.length ?? 0;
      activity?.fetched?.((bytes?.length ?? 0) - arrived, 1);
      return { response, bytes };
    }, {
      signal,
      retryable: error => !once && isTransientFailure(error) && (retryNetwork || error.code !== BYTE_SOURCE_FAILURES.NETWORK),
      onRetry: (error, attempts) => {
        // A host that says it is busy is asked less at once.
        if (error.code === BYTE_SOURCE_FAILURES.RATE_LIMITED || error.code === BYTE_SOURCE_FAILURES.UNAVAILABLE) link?.throttled?.();
        clock.onRetry?.(error, attempts);
      },
      onWait,
      random: spreadOf(`${url} ${range ?? ''}`),
      clock,
      // The store delivered objects before: its host is waited for, a
      // refusal now being its host refusing this network for now
      // (`refusesForNow`); before, a busy answer is reported after a few.
      delivered: () => served,
      hosts,
    });
  }

  /** Object `key` broke its format as it was read (`io/anew.js`): what this store and the page hold of it is let go of. */
  function letGoOf(key) {
    const held = whole.get(key);
    if (held !== undefined) {
      whole.delete(key);
      wholeBytes -= held.length;
    }
    pageObjects()?.forget(key);
    witness.forget(normalizeKey(key), 0, Infinity);
  }

  /** The reads that doubt every copy kept of the store, running now (`doubtCopies`). */
  let doubts = 0;

  async function get(key, { signal = null, activity = null, required = false, anew = doubts > 0 } = {}) {
    requireNotRewritten();
    const metadata = METADATA_KEYS.has(normalizeKey(key));
    const parts = await keptParts();
    if (anew) letGoOf(key);
    // Answered absent before (by this store, under a version naming the store's content, or in this tab): absent still.
    if (!required && await knownAbsent(key, parts, signal)) return null;
    const size = parts?.objectInfo(key)?.size ?? null;
    const local = size === null || anew ? null : await fromKept(parts, key, 0, size);
    if (local !== null) {
      sizes.set(key, local.length);
      // The metadata as read before: its validator then is the store's version now.
      if (metadata) {
        validators.set(normalizeKey(key), parts.objectInfo(key)?.validator ?? null);
        witness.note(normalizeKey(key), 0, local);
        witness.noteSize(normalizeKey(key), local.length);
        noteServed(key, parts);
      }
      activity?.held?.(local.length);
      return local;
    }
    // Fetched before in this tab (by this reader, or another opening of the
    // same store version): the page's copy. Metadata is always the host's.
    const objects = metadata ? null : pageObjects();
    const held = objects === null ? null : await objects.whole(key, { link: link ?? { responses: clock }, signal });
    if (held !== null) {
      sizes.set(key, held.length);
      activity?.held?.(held.length);
      return held;
    }
    const result = await request(key, { signal, activity });
    if (result === null) {
      await requireNotGone(parts, key);
      noteAbsent(key, parts, { required });
      return null;
    }
    sizes.set(key, result.bytes.length);
    if (metadata) validators.set(normalizeKey(key), validatorOf(result.response));
    noteServed(key, parts);
    await keepFetched(parts, key, 0, result, { whole: true, signal, anew });
    objects?.keepWhole(key, result.bytes);
    return result.bytes;
  }

  /**
   * The store's objects kept in the page for this tab (`range-cache.js`
   * `storeObjects`), under the version its consolidated metadata was read
   * as: null until that is read, or when its host names no version (nothing
   * is kept then, as for a file). A re-read of an object (an embedding shown
   * again, a field asked for twice, the first chunk the counts probe read)
   * and every opening of the store in another reader (a raised or lowered
   * share) fetch nothing again.
   */
  let objectsOf = null;
  function pageObjects() {
    // A version naming the store's content (`keeping.version`, its
    // provider's) names its objects too, whether or not its host shows a
    // validator (GitHub's raw host shows none): every reader of the store in
    // this tab -- the next generation of a growing opening -- shares them.
    // Their key is made once a version: a pass asks for every chunk it plans whether it is in memory.
    const named = keeping?.version ?? version();
    if (objectsOf === null || objectsOf.version !== named) {
      const prefix = storeObjectsKey(base.href, named);
      objectsOf = { version: named, objects: prefix === null ? null : storeObjects(prefix) };
    }
    return objectsOf.objects;
  }

  /**
   * The validators the host gave the store's metadata objects as they were
   * read (`.zmetadata`, the root `zarr.json`): its `ETag`, else its
   * `Last-Modified`, else null.
   */
  const validators = new Map();

  /**
   * The store's version as read when it was opened, or null when its host
   * names none: the validator of its consolidated metadata (a host that
   * rewrites the store rewrites it).
   */
  function version() {
    for (const key of METADATA_KEYS) {
      if (validators.has(key)) return validators.get(key);
    }
    return null;
  }

  /**
   * Whether the store is still the version it was opened as: its metadata's
   * validator asked again (one `HEAD`). False when its host names none;
   * fails where the host serves the store no more.
   */
  async function unchanged({ signal = null } = {}) {
    for (const key of METADATA_KEYS) {
      if (!validators.has(key)) continue;
      const opened = validators.get(key);
      if (opened === null || rewritten !== null) return false;
      const now = validatorOf((await requestRoot(key, 'HEAD', { signal })).response);
      // Another validator is a deployment or a rewrite: what was read decides.
      return now === opened || now === provenAt || await storeHolds(now) === 'same';
    }
    return false;
  }

  /** The size of `key` (from a fetch already made, what is kept of it, or a HEAD request), or null when absent. */
  async function sizeOf(key, options) {
    if (sizes.has(key)) return sizes.get(key);
    const parts = await keptParts();
    if (options?.required !== true && await knownAbsent(key, parts, options?.signal ?? null)) return null;
    const keptSize = parts?.objectInfo(key)?.size ?? null;
    if (keptSize !== null) {
      sizes.set(key, keptSize);
      return keptSize;
    }
    const result = await request(key, { ...options, method: 'HEAD' });
    if (result === null) {
      await requireNotGone(parts, key);
      noteAbsent(key, parts, options ?? {});
      return null;
    }
    const size = Number(result.response.headers.get('Content-Length'));
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new ByteSourceError(BYTE_SOURCE_FAILURES.HTTP, `${urlOf(key)}: the host does not say how large it is.`);
    }
    sizes.set(key, size);
    return size;
  }

  /**
   * Bytes `[start, end)` of `key`, or null when absent. Its bytes count as
   * planned for the read's activity from the moment it is asked for, so the
   * read knows how much is left before they arrive.
   */
  async function rangeOf(key, start, end, options) {
    requireNotRewritten();
    const activity = options.activity ?? null;
    /** Bytes this machine held, told of to the read (`ReadActivity.held`). */
    const answered = bytes => {
      activity?.held?.(bytes.length);
      return bytes;
    };
    const { anew = false } = options;
    if (anew) letGoOf(key);
    const whole = fromWhole(key);
    if (whole !== undefined) return answered(whole.subarray(start, Math.min(end, whole.length)));
    const parts = await keptParts();
    if (options.required !== true && await knownAbsent(key, parts, options.signal ?? null)) return null;
    const local = anew ? null : await fromKept(parts, key, start, end);
    if (local !== null) return answered(local);
    const objects = pageObjects();
    const held = objects === null ? null : await objects.range(key, start, end, { link: link ?? { responses: clock }, signal: options.signal ?? null });
    if (held !== null) return answered(held);
    activity?.planned?.(end - start);
    let result;
    try {
      result = await request(key, { ...options, range: `bytes=${start}-${end - 1}` });
    } catch (error) {
      // Never to arrive: no longer part of what is left.
      activity?.planned?.(-(end - start));
      throw error;
    }
    if (result === null) {
      activity?.planned?.(-(end - start));
      await requireNotGone(parts, key);
      noteAbsent(key, parts, options);
      return null;
    }
    if (result.response.status === 200) {
      // The host ignored the range and sent the whole object: held once it is checked.
      await keepFetched(parts, key, 0, result, { whole: true, signal: options.signal ?? null, anew });
      sizes.set(key, result.bytes.length);
      keepWhole(key, result.bytes);
      objects?.keepWhole(key, result.bytes);
      return result.bytes.subarray(start, end);
    }
    if (result.bytes.length !== end - start) {
      throw new ByteSourceError(BYTE_SOURCE_FAILURES.SHORT_READ, `${urlOf(key)}: asked for ${formatCountOf(end - start, 'byte')}, received ${result.bytes.length}.`);
    }
    await keepFetched(parts, key, start, result, { signal: options.signal ?? null, anew });
    objects?.keepRange(key, start, result.bytes);
    return result.bytes;
  }

  async function suffixOf(key, length, options) {
    requireNotRewritten();
    if (options.anew === true) letGoOf(key);
    const whole = fromWhole(key);
    if (whole !== undefined) return whole.subarray(Math.max(0, whole.length - length));
    const keptOf = await keptParts();
    if (options.required !== true && await knownAbsent(key, keptOf, options.signal ?? null)) return null;
    // An object whose size is kept: its last bytes are a range.
    const keptSize = keptOf?.objectInfo(key)?.size ?? null;
    if (keptSize !== null && !sizes.has(key)) sizes.set(key, keptSize);
    const objects = pageObjects();
    const held = objects === null ? null : await objects.suffix(key, length, { link: link ?? { responses: clock }, signal: options.signal ?? null });
    if (held !== null) {
      options.activity?.held?.(held.length);
      return held;
    }
    if (!sizes.has(key) && suffixRanges) {
      try {
        const result = await request(key, { ...options, range: `bytes=-${length}`, retryNetwork: false });
        if (result === null) {
          await requireNotGone(keptOf, key);
          noteAbsent(key, keptOf, options);
          return null;
        }
        const parts = await keptParts();
        if (result.response.status === 200) {
          await checkFetched(parts, key, 0, result, { whole: true, signal: options.signal ?? null });
          sizes.set(key, result.bytes.length);
          keepWhole(key, result.bytes);
          objects?.keepWhole(key, result.bytes);
        } else {
          const total = totalOfAnswer(result.response);
          await checkFetched(parts, key, total === null ? null : total - result.bytes.length, result, { signal: options.signal ?? null });
        }
        const last = result.response.status === 200 ? result.bytes.subarray(Math.max(0, result.bytes.length - length)) : result.bytes;
        if (last.length === length) objects?.keepSuffix(key, last);
        return last;
      } catch (error) {
        if (options.signal?.aborted || error?.code !== BYTE_SOURCE_FAILURES.NETWORK) throw error;
        // Most likely the host refused the CORS preflight a suffix range needs.
        suffixRanges = false;
      }
    }
    const size = await sizeOf(key, options);
    if (size === null) return null;
    return rangeOf(key, Math.max(0, size - length), size, options);
  }

  /**
   * Ranges of one object asked for in the same task (by any number of
   * reads) are planned together: neighbors merged into one request by the
   * link's gap (`batchedRanges`), canceled only once every read waiting on
   * it has.
   */
  const batchedRange = batchedRanges({
    read: (key, start, end, options) => rangeOf(key, start, end, options),
    gap: mergeGap,
    maxBytes: requestBytes,
  });

  return Object.freeze({
    name: storeName,
    url: base.href,
    get,
    getMany: (keys, options) => Promise.all(keys.map(key => get(key, options))),
    async getRanges(key, ranges, asked = {}) {
      const options = doubts > 0 ? { ...asked, anew: true } : asked;
      const out = new Array(ranges.length);
      const pending = [];
      ranges.forEach((range, index) => {
        pending.push((range.suffix !== undefined
          ? suffixOf(key, range.suffix, options)
          : options.anew === true
            ? rangeOf(key, range.offset, range.offset + range.length, options)
            : batchedRange(key, range.offset, range.length, options)
        ).then(bytes => {
          out[index] = bytes;
        }));
      });
      await Promise.all(pending);
      return out.some(part => part === null) ? null : out;
    },
    readsAnew: true,
    /** Until the function returned is called, reads go past every copy kept of the store, which what arrives replaces (`io/anew.js`). */
    doubtCopies() {
      doubts++;
      return () => { doubts--; };
    },
    /** What was read of the store broke its format: every copy kept of it is let go of, here, in the page and in this browser. */
    letGoOfCopies() {
      whole.clear();
      wholeBytes = 0;
      pageObjects()?.letGo();
      return held?.letGo();
    },
    fileSize: (key, options = {}) => sizeOf(key, options),
    storedSize: key => (sizes.has(key) ? sizes.get(key) : null),
    /**
     * The host that answered the root document `key` (`.zmetadata`,
     * `zarr.json`) with a web page, read as absent (a sign-in, preview or
     * error page, a site's page for an address it has nothing at); null
     * when none did.
     */
    webPageAt: key => webPages.get(normalizeKey(key)) ?? null,
    // Each object is a GET of its own (`common.js`).
    objectRequests: true,
    /**
     * The bytes a read of `key` would fetch now: none of what is kept of
     * it, nothing for an object kept as absent (its host answered 404 under
     * this content-named version: never asked again); null when its size is
     * not known (not read here, nor kept).
     */
    bytesToFetch: key => {
      if (held?.isAbsent(key)) return 0;
      const size = held?.objectInfo(key)?.size ?? (sizes.has(key) ? sizes.get(key) : null);
      if (size === null) return null;
      return held === null ? size : held.bytesToFetch(0, size, key);
    },
    inMemory: key => whole.has(key) || pageObjects()?.holdsWhole(key) === true,
    keepsInMemory: () => pageObjects() !== null,
    /** Resolves once what this browser keeps of the store is known (asked at the store's first read). */
    get keptReady() {
      return keptParts().then(() => {});
    },
    version,
    unchanged,
    /** The bytes one request costs on this link (its merge gap, as measured). */
    mergeGapBytes: mergeGap,
    stats: () => ({ ...stats }),
    /** The store is read no more: what this browser keeps of it is completed and let go. */
    close: () => {
      if (held !== null) void held.close();
      else void kept?.then(parts => parts?.close());
    },
  });
}
