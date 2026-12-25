/**
 * The library's catalog: `library.json`, the list of what the library holds,
 * read from its site (`library-address.js`) when a person or an agent first
 * asks for a method that reads a library file, and never before.
 *
 * What is read is checked whole (the format: `cellucid-library/README.md`),
 * so everything after holds entries it need not check again. An entry of a
 * kind this page does not read (`kinds.js`) is passed over: a newer library
 * keeps working with it. The last copy read is kept (`../kept/library-files.js`) and
 * answers while the site cannot be reached, so what was kept can still be
 * chosen by name with no connection.
 *
 * The request names the library's file and nothing else: no address of the
 * page, no cookie, nothing of the data open.
 */

import { DataSourceError, fetchCatalogFile, isExplainedFailure } from '../data-source.js';
import { realmHosts } from '../../formats/io/hosts.js';
import { keepLibraryList, keptLibraryList } from '../kept/library-files.js';
import { requireKeys } from '../../utils/exact-record.js';
import { SharedWorks, isCancellation } from '../../utils/abort.js';
import { LIBRARY_KINDS, LIBRARY_ORGANISMS, isLibraryKind } from './kinds.js';
import { libraryAddress } from './library-address.js';
import { LIBRARY_REFUSALS, LibraryRefused } from './library-refused.js';
import { isLibraryDigest, isLibraryId, isLibraryVersion } from './library-value.js';
import { libraryEntryName } from './library-words.js';

/**
 * @typedef {Object} LibraryLicense
 * @property {string} name - Its short name ("CC-BY-4.0")
 * @property {string} url
 * @property {string} [holder] - Whom its terms say to attribute the work to, where they name one
 * @property {ReadonlyArray<{name: string, license: string, url: string}>} [parts] - What a collection is made of, each with its own
 */

/**
 * @typedef {Object} LibraryVersion
 * @property {string} version
 * @property {string} path - Below the library's folder
 * @property {number} bytes - The download
 * @property {string} sha256 - Of the unpacked content: its identity
 * @property {Readonly<Record<string, number>>} counts
 */

/**
 * @typedef {Object} LibraryEntry - One entry of the catalog
 * @property {string} id - Its name for good: `reactome-human`
 * @property {string} kind - One of `LIBRARY_KINDS`
 * @property {string} title
 * @property {string} organism - One of `LIBRARY_ORGANISMS`
 * @property {'symbol'|'ensembl'} genes - How its genes are named
 * @property {LibraryLicense} license
 * @property {{text: string, url: string}} citation
 * @property {string} source - The address of what it was made from
 * @property {{dataset: string, license: string, script: string, versions: string}} [madeFrom]
 * @property {Readonly<Record<string, string>>} [facts] - What a kind says beside: `about`, what a model was trained on
 * @property {ReadonlyArray<LibraryVersion>} versions - Newest first
 */

/**
 * @typedef {Object} LibraryCatalog
 * @property {string} address - The folder it was read from
 * @property {ReadonlyArray<LibraryEntry>} entries - Those of a kind this page reads, in the library's order
 * @property {boolean} offline - Whether it is the copy kept here, for the site could not be reached
 */

/** A path below the library's folder: names of plain characters, never one that leaves it. */
const PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

/** What a wrong catalog is refused with: the library's own fault, never the person's. */
function wrong(where, why) {
  return new LibraryRefused(LIBRARY_REFUSALS.changed, `The library's list cannot be read (${where} ${why}): try again later, or open your own file.`);
}

function record(where, value, required, optional = []) {
  requireKeys(value, required, optional, where, message => wrong(where, `is not as the library writes it: ${message.replace(/\.$/, '')}`));
}

function text(where, value) {
  if (typeof value !== 'string' || value.trim() === '') throw wrong(where, 'is no text');
}

/** An address a person may open: a web page's. */
function address(where, value) {
  if (typeof value !== 'string' || !URL.canParse(value) || new URL(value).protocol !== 'https:') throw wrong(where, 'is no web address');
}

function written(where, holds) {
  if (!holds) throw wrong(where, 'is not written as the library writes it');
}

function checkVersion(where, value) {
  record(where, value, ['version', 'path', 'bytes', 'sha256', 'counts']);
  written(`${where} version`, isLibraryVersion(value.version));
  written(`${where} path`, typeof value.path === 'string' && PATH.test(value.path));
  written(`${where} sha256`, isLibraryDigest(value.sha256));
  if (!Number.isSafeInteger(value.bytes) || value.bytes < 1) throw wrong(`${where} bytes`, 'is no size');
  if (value.counts === null || typeof value.counts !== 'object' || !Object.values(value.counts).every(count => Number.isSafeInteger(count) && count >= 0)) {
    throw wrong(`${where} counts`, 'are no counts');
  }
}

function checkEntry(entry) {
  const where = entry.id;
  record(where, entry, ['id', 'kind', 'title', 'organism', 'genes', 'license', 'citation', 'source', 'versions'], ['madeFrom', 'facts']);
  written(where, isLibraryId(entry.id));
  text(`${where} title`, entry.title);
  if (!LIBRARY_ORGANISMS.includes(entry.organism)) throw wrong(`${where} organism`, 'is none the library has');
  if (!['symbol', 'ensembl'].includes(entry.genes)) throw wrong(`${where} genes`, 'are named in no way the library has');
  record(`${where} license`, entry.license, ['name', 'url'], ['holder', 'parts']);
  text(`${where} license`, entry.license.name);
  address(`${where} license`, entry.license.url);
  if (entry.license.holder !== undefined) text(`${where} license holder`, entry.license.holder);
  for (const part of entry.license.parts ?? []) {
    record(`${where} license part`, part, ['name', 'license', 'url']);
    text(`${where} license part`, part.name);
    text(`${where} license part`, part.license);
    address(`${where} license part`, part.url);
  }
  record(`${where} citation`, entry.citation, ['text', 'url']);
  text(`${where} citation`, entry.citation.text);
  address(`${where} citation`, entry.citation.url);
  address(`${where} source`, entry.source);
  if (entry.facts !== undefined) {
    record(`${where} facts`, entry.facts, ['about']);
    text(`${where} facts`, entry.facts.about);
  }
  if (!Array.isArray(entry.versions) || entry.versions.length === 0) throw wrong(where, 'has no version');
  for (const version of entry.versions) checkVersion(where, version);
}

/**
 * The entries of a catalog as its site serves it, each checked; those of a
 * kind this page does not read are left out.
 *
 * @param {unknown} catalog - The parsed `library.json`
 * @returns {ReadonlyArray<LibraryEntry>}
 */
export function readCatalogEntries(catalog) {
  record('library.json', catalog, ['schema', 'entries']);
  const { schema, entries } = /** @type {{schema: unknown, entries: unknown}} */ (catalog);
  if (schema !== 1) throw new LibraryRefused(LIBRARY_REFUSALS.changed, 'The library is written for a newer version of Cellucid: reload the page.');
  if (!Array.isArray(entries)) throw wrong('library.json', 'has no entries');
  const read = entries.filter(entry => isLibraryKind(entry?.kind));
  const ids = new Set();
  for (const entry of read) {
    if (ids.has(entry.id)) throw wrong(entry.id, 'is there twice');
    ids.add(entry.id);
    checkEntry(entry);
  }
  return Object.freeze(read);
}

/** What every request to the library's site is sent with: no cookie, and not even which page asks. */
export const LIBRARY_REQUEST = Object.freeze({ credentials: /** @type {const} */ ('omit'), referrerPolicy: /** @type {const} */ ('no-referrer') });

/** The catalog read from each folder, once a page: every later ask is answered by it. */
const read = new SharedWorks({ keep: true });

/**
 * Refuse to ask the site when the browser knows it has no connection: what is
 * kept answers at once, with no request tried and tried again.
 */
export function requireConnection() {
  if (!realmHosts.online()) throw new Error('This browser has no connection.');
}

async function catalogFromSite(folder, signal) {
  const url = new URL('library.json', folder).href;
  const response = await fetchCatalogFile(url, { ...LIBRARY_REQUEST, signal });
  if (!response.ok) throw new DataSourceError(`The library's list answered ${response.status}`, 'fetch-http-error', 'library', { url, status: response.status });
  const text = await response.text();
  try {
    return { text, entries: readCatalogEntries(JSON.parse(text)) };
  } catch (error) {
    if (error instanceof LibraryRefused) throw error;
    throw wrong('library.json', 'is no JSON');
  }
}

/**
 * The library's catalog: from its site, once a page; from the copy kept here
 * while the site cannot be reached, asked again at the next need.
 *
 * @param {{signal?: AbortSignal|null, address?: string|null, environment?: Object}} [options] - `address`: its folder (the page's, by default)
 * @returns {Promise<LibraryCatalog>}
 */
export async function readLibraryCatalog({ signal = null, address: folder = libraryAddress(), environment = globalThis } = {}) {
  if (folder === null) return Object.freeze({ address: '', entries: Object.freeze([]), offline: false });
  try {
    return await read.run(folder, async ({ signal: working }) => {
      requireConnection();
      const { text, entries } = await catalogFromSite(folder, working);
      void keepLibraryList(folder, text, environment);
      return Object.freeze({ address: folder, entries, offline: false });
    }, { signal });
  } catch (error) {
    if (isCancellation(error) || error instanceof LibraryRefused) throw error;
    const kept = await keptLibraryList(folder, environment);
    if (kept != null) return Object.freeze({ address: folder, entries: readCatalogEntries(JSON.parse(kept)), offline: true });
    throw new LibraryRefused(LIBRARY_REFUSALS.unavailable,
      `The library's list could not be downloaded${isExplainedFailure(error) ? ` (${/** @type {Error} */ (error).message.replace(/\.$/, '')})` : ''}` +
      (kept === undefined ? ", and this browser's storage gives no answer yet: a list kept here can be read once it does." : ': connect once, or open your own file.'), { cause: error });
  }
}

/**
 * The entry `id` of `catalog` of a kind, and its version `version` (null:
 * the newest).
 *
 * @param {LibraryCatalog} catalog
 * @param {{id: string, version?: string|null, kind: string}} wanted
 * @returns {{entry: LibraryEntry, version: LibraryVersion}}
 */
export function libraryVersionOf(catalog, { id, version = null, kind }) {
  const offered = catalog.entries.filter(entry => entry.kind === kind);
  const entry = offered.find(each => each.id === id);
  if (entry === undefined) {
    const other = catalog.entries.find(each => each.id === id);
    const missing = other === undefined ? `The library has no "${id}": it` : `The library has "${id}" as ${LIBRARY_KINDS[other.kind].noun}, not as ${LIBRARY_KINDS[kind].noun}: of that kind it`;
    const known = offered.length === 0 ? 'lists none' : `has ${offered.map(each => each.id).join(', ')}`;
    throw new LibraryRefused(LIBRARY_REFUSALS.noSuchEntry, `${missing} ${known}.`);
  }
  const found = version === null ? entry.versions[0] : entry.versions.find(each => each.version === version);
  if (found === undefined) {
    throw new LibraryRefused(LIBRARY_REFUSALS.noSuchEntry, `The library has no version "${version}" of ${libraryEntryName(entry)}: it has ${entry.versions.map(each => each.version).join(', ')}.`);
  }
  return { entry, version: found };
}
