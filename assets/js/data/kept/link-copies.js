/**
 * What this browser keeps of the links it opened, so that one opens again
 * when its host does not answer (`../link-copy.js`): a record a link, of
 * what its provider said the last time it was asked (which file, which
 * version, where it is), the last copy read of each dataset list
 * (`datasets.json`: the samples', a linked folder's), and the starting views
 * it names (`session`), known by their digests.
 *
 * A link's record holds no bytes of its dataset: those are its file's other
 * kept things, under the same identity, and it is filed, listed and removed
 * with them. A dataset list is a file of its own, of no dataset, and the
 * record of a link to one is filed with it. A record names its link by a
 * digest alone: a link may be what grants access to its file, and nothing
 * kept says it (`../../formats/io/link-credentials.js`). Nothing is recorded
 * of what this machine serves: it needs no network, and none of its files is
 * kept (`kept-parts.js`).
 */

import { isLoopbackUrl } from '../../utils/loopback.js';
import { sha256Hex } from '../../utils/sha256.js';
import { fileFields, keptAbout } from '../anndata/transcode/kept-format.js';
import { CATALOG_FILENAME } from '../input-formats.js';
import { LINK_KIND, keptCatalog } from './catalog.js';
import { registerKeptPlace } from './room.js';
import { askOnPress, askStorage } from '../../utils/storage-wait.js';

const DIRECTORY = 'cellucid-links';
/** The kind of the records of a list of datasets: the list, a link to it, the starting views it names. */
const LIST_KIND = 'dataset-list';

registerKeptPlace(DIRECTORY, {
  // They are in the catalog itself: what is there is what its records say.
  paths: async environment => (await keptCatalog(environment).list()).filter(record => record.kind === LINK_KIND || record.kind === LIST_KIND).map(record => record.path),
  // Read through what this code knows an opening to be (`../link-copy.js`), whatever code wrote it.
  stale: () => false,
  adopt: null,
});

const textBytes = text => new TextEncoder().encode(text);

/** A record's name: the digest of the link it is of. */
const linkId = locator => sha256Hex(textBytes(`link ${locator}`));
/** The digest a dataset list is named by, and filed under. */
const listId = url => sha256Hex(textBytes(`list ${url}`));
/** A starting view's name: its digest (SHA-256, hex), which its list pins it by. */
const viewId = sha256 => `view ${sha256}`;

/** Where the records of the dataset list at `url` are filed, and what they are of for a person. */
async function listFields(url) {
  return { kind: LIST_KIND, fileKey: await listId(url), address: null, about: keptAbout({ name: 'Dataset list', url }) };
}

/**
 * `work` on the catalog of a browser that keeps things for a later visit,
 * else `otherwise`. Never throws: where nothing is kept, or the browser
 * refuses it, a link opens from its host as if nothing had been.
 *
 * @template T
 * @param {Object} environment
 * @param {(catalog: ReturnType<typeof keptCatalog>) => Promise<T>} work
 * @param {T} otherwise
 * @returns {Promise<T>}
 */
async function whereKept(environment, work, otherwise) {
  try {
    const catalog = keptCatalog(environment);
    return await catalog.lasts() ? await work(catalog) : otherwise;
  } catch {
    return otherwise;
  }
}

/**
 * What `work` finds, for an opening that waits for it: null where nothing is
 * kept, undefined where the storage gives no answer in time.
 *
 * @template T
 * @param {Object} environment
 * @param {(catalog: ReturnType<typeof keptCatalog>) => Promise<T|null>} work
 * @returns {Promise<T|null|undefined>}
 */
function inTime(environment, work) {
  return askStorage(environment, () => whereKept(environment, work, null), undefined);
}

/** Write one record with what it says (`entries`). */
async function write(catalog, { kind = LINK_KIND, id, fileKey, address, about, entries, bytes = null }) {
  const now = Date.now();
  await catalog.complete({
    kind,
    id,
    path: `${DIRECTORY}/${fileKey.slice(0, 24)}-${id.slice(-24)}`,
    key: id,
    fileKey,
    address,
    persist: true,
    codeFingerprint: kind,
    bytes: bytes ?? textBytes(JSON.stringify(entries, (_key, value) => (value instanceof Map ? [...value] : value))).byteLength,
    saves: null,
    used: now,
    createdAt: now,
    cost: { ms: null },
    rank: 0,
    item: `${kind}:${fileKey}`,
    file: fileKey,
    about,
  }, { entries });
}

/** The newest record named `id`, with what it says and whether anything else is kept of its file, or null. */
async function read(catalog, id) {
  const records = await catalog.list();
  const [record] = records.filter(each => (each.kind === LINK_KIND || each.kind === LIST_KIND) && each.id === id).sort((a, b) => b.createdAt - a.createdAt);
  const said = record === undefined ? null : await catalog.entries(record.fileKey, id);
  return said === null ? null : { said, about: record.about ?? null, beside: records.some(each => each.kind !== LINK_KIND && each.persist && each.fileKey === record.fileKey) };
}

/**
 * Keep what the links `locators` (each names the same thing) opened.
 *
 * @param {{locators: Iterable<string>, url: string, identity?: Object|null, about?: Object|null, opening: Object,
 *   dataset?: string|null, connection?: string|null, checkedAt?: number}} link - `url`: the address of what they open;
 *   `identity`: the file's, which the record is filed under (null: they open the dataset list at `url`); `about`: what
 *   the file is, for a person (`keptAbout`), but of one opened before that is only listed now, which stays an opened
 *   one; `opening`: plain data; `dataset`: the id its dataset was shown under, which saved states and My datasets name
 *   it by (null: not shown by this opening; one an earlier opening said stays); `connection`: the sign-in it was read
 *   with (`auth.connection()`), or null; `checkedAt`: when its provider said so
 * @param {Object} [environment]
 * @returns {Promise<void>}
 */
export async function keepLinkCopy({ locators, url, identity = null, about = null, opening, dataset = null, connection = null, checkedAt = Date.now() }, environment = globalThis) {
  if (isLoopbackUrl(url)) return;
  await whereKept(environment, async catalog => {
    const filed = identity === null ? await listFields(url) : { ...await fileFields(identity), about };
    const before = about?.listing === true ? (await catalog.ofFile(filed)).filter(record => record.kind === LINK_KIND && record.about?.listing !== true) : [];
    for (const locator of new Set(locators)) {
      const id = await linkId(locator);
      const shownAs = dataset ?? /** @type {any} */ ((await read(catalog, id))?.said.dataset ?? null);
      await write(catalog, { ...filed, about: before.find(record => record.id === id)?.about ?? filed.about, id, entries: { opening, dataset: shownAs, connection, checkedAt } });
    }
  }, undefined);
}

/**
 * What the link `locator` opened when it was last asked for, or null;
 * undefined where the storage gives no answer in time.
 *
 * @param {string} locator
 * @param {Object} [environment]
 * @returns {Promise<{opening: Object, dataset: string|null, connection: string|null, checkedAt: number, about: Object|null, beside: boolean}|null|undefined>}
 *   `about`: what its file is, for a person; `beside`: whether anything else is kept of it
 */
export function keptLinkCopy(locator, environment = globalThis) {
  return inTime(environment, async catalog => {
    const found = await read(catalog, await linkId(locator));
    return found === null ? null : { .../** @type {any} */ (found.said), about: found.about, beside: found.beside };
  });
}

/**
 * What each kept link to a file opened, the last written first.
 *
 * @param {Object} [environment]
 * @returns {Promise<Array<{address: string, opening: Object, dataset: string|null}>>} `address`: its file's
 *   (`KeptItem` `address`)
 */
export function listLinkCopies(environment = globalThis) {
  return whereKept(environment, async catalog => {
    const records = (await catalog.list()).filter(record => record.kind === LINK_KIND && record.address !== null).sort((a, b) => b.createdAt - a.createdAt);
    const said = await Promise.all(records.map(record => catalog.entries(record.fileKey, record.id)));
    return records.flatMap(({ address }, at) => (said[at] === null ? [] : [{ address, .../** @type {any} */ (said[at]) }]));
  }, []);
}

/**
 * Whether anything is kept of the version `identity` names, but the record of
 * a link to it: undefined where the storage gives no answer. For whoever says
 * so, asked as it is said, and by a budget of its own (`askOnPress`).
 *
 * @param {Object|null} identity
 * @param {Object} [environment]
 * @returns {Promise<boolean|undefined>}
 */
export function keepsAnyOf(identity, environment = globalThis) {
  return askOnPress(() => whereKept(environment, async catalog => (
    (await catalog.ofFile(await fileFields(identity))).some(record => record.kind !== LINK_KIND && record.persist)
  ), false), undefined);
}

/** Keep the dataset list `list` (its JSON) read at `url`. @returns {Promise<void>} */
export async function keepDatasetList(url, list, environment = globalThis) {
  if (!isLoopbackUrl(url)) await whereKept(environment, async catalog => write(catalog, { ...await listFields(url), id: await listId(url), entries: { list, checkedAt: Date.now() } }), undefined);
}

/** The dataset list last read at `url`, null, or undefined where the storage gives no answer in time. @returns {Promise<{list: unknown, checkedAt: number}|null|undefined>} */
export function keptDatasetList(url, environment = globalThis) {
  return inTime(environment, async catalog => /** @type {any} */ ((await read(catalog, await listId(url)))?.said ?? null));
}

/** Keep the starting view `bytes` of the digest `sha256`, read at `url` beside its dataset list. @returns {Promise<void>} */
export async function keepStartingView({ url, sha256, bytes }, environment = globalThis) {
  if (!isLoopbackUrl(url)) await whereKept(environment, async catalog => write(catalog, {
    ...await listFields(new URL(CATALOG_FILENAME, url).href), id: viewId(sha256), entries: { bytes }, bytes: bytes.byteLength,
  }), undefined);
}

/** The starting view of the digest `sha256`, null, or undefined where the storage gives no answer in time. @returns {Promise<Uint8Array|null|undefined>} */
export function keptStartingView(sha256, environment = globalThis) {
  return inTime(environment, async catalog => /** @type {any} */ ((await read(catalog, viewId(sha256)))?.said.bytes ?? null));
}
