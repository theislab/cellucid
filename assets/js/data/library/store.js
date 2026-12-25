/**
 * The library's files, as the app reads them: from this browser once kept,
 * else from the library's site, and a person's own by the same way.
 *
 * - **Nothing is fetched before it is asked for.** `describeLibraryFile`
 *   says what a file is, whether it is here and what its download takes;
 *   `getLibraryFile` reads it.
 * - **A download is checked, then kept.** It is unpacked and its SHA-256
 *   compared with the one the library lists; one that stopped early or is
 *   another file is refused and leaves nothing. A kept file is checked again
 *   as it is read, and a damaged one is downloaded again.
 * - **With no connection** what is here works as ever; what is not is refused
 *   with its size and the other way to go on, an own file.
 * - **A person's own file** is read once into the library's own form of its
 *   kind (`kinds.js`) and kept under its digest. Its name and digest are what
 *   a step records; its bytes travel in a session. One opened on this page is
 *   there whatever the browser's storage does: where that gives no answer, it
 *   is read again from where it was opened (`openedHere`).
 */

import { AnnDataReaderClient } from '../anndata-reader-client.js';
import { fetchWhenNotBusy, isExplainedFailure } from '../data-source.js';
import { forgetLibraryFile, keepLibraryFile, keptLibraryFile, usedLibraryFile } from '../kept/library-files.js';
import { inflate } from '../../formats/io/inflate.js';
import { SharedWorks, isCancellation, throwIfAborted } from '../../utils/abort.js';
import { bytesOfBase64 } from '../../utils/byte-text.js';
import { formatBytes } from '../../utils/format-units.js';
import { sha256Hex } from '../../utils/sha256.js';
import { ContractError } from '../../utils/errors.js';
import { LIBRARY_REQUEST, libraryVersionOf, readLibraryCatalog, requireConnection } from './catalog.js';
import { LIBRARY_KINDS, isLibraryKind } from './kinds.js';
import { LIBRARY_REFUSALS, LibraryRefused, unreadableFile } from './library-refused.js';
import { isLibraryEntryValue, isLibraryId, isLibraryValue, isOwnFileValue } from './library-value.js';
import { libraryEntryName } from './library-words.js';

/**
 * @typedef {Object} LibraryFacts - What the library says of one version of an entry: all that is shown with a result made with it
 * @property {string} id
 * @property {string} version
 * @property {string} title
 * @property {string} organism
 * @property {'symbol'|'ensembl'} genes
 * @property {import('./catalog.js').LibraryLicense} license
 * @property {{text: string, url: string}} citation
 * @property {string} source
 * @property {{dataset: string, license: string, script: string, versions: string}|null} madeFrom
 * @property {Readonly<Record<string, string>>|null} facts - What its kind says beside: `about`, what a model was trained on
 * @property {Readonly<Record<string, number>>} counts
 */

/**
 * @typedef {Object} LibraryFileSaid - What is known of a library file before it is read
 * @property {import('./library-value.js').LibraryValue} value
 * @property {string} name - "Reactome, human", or a person's file by its name
 * @property {LibraryFacts|null} facts - Null for a person's own file
 * @property {Readonly<Record<string, number>>|null} counts - How much it holds, as its kind counts it; null where a session brought a kind this page does not read
 * @property {boolean} kept - Whether it is here: read with no download
 * @property {boolean} stored - Whether this browser stores it: false of one that only this page holds (`data/kept/library-files.js`)
 * @property {number} bytes - What its download takes; 0 when it is kept
 */

/**
 * @typedef {Object} LibraryFile - A library file read
 * @property {import('./library-value.js').LibraryValue} value
 * @property {string} kind
 * @property {string} name
 * @property {LibraryFacts|null} facts
 * @property {any} data - What its kind's parser read (`kinds.js`): `GeneSets`, `Network`, `GeneNames`, …
 */

/** @typedef {{kind: string, signal?: AbortSignal|null, address?: string|null, environment?: Object}} LibraryAsk */

function kindOf(kind) {
  if (!isLibraryKind(kind)) throw new ContractError('library-kind', `The library has no kind "${kind}"`);
  return LIBRARY_KINDS[kind];
}

/**
 * A person's own files opened on this page, by their digest, for each storage they are kept in.
 * `again` reads one from where it was opened: of a kind whose files may be large (`several`), from
 * the person's disk, so the page holds the way there and not the content.
 *
 * @typedef {{kind: string, name: string, counts: Object<string, number>, again: (signal: AbortSignal|null) => Promise<Uint8Array>}} OpenedHere
 * @type {WeakMap<Object, Map<string, OpenedHere>>}
 */
const openedHere = new WeakMap();

/** @returns {Map<string, OpenedHere>} */
function openedIn(environment) {
  let opened = openedHere.get(environment);
  if (opened === undefined) openedHere.set(environment, opened = new Map());
  return opened;
}

/**
 * The file opened on this page that stands in for `kept`, what the storage said of `sha256`: null
 * where it answered. One it says is gone was removed, and is opened again by the person.
 */
function standingIn(kept, sha256, environment) {
  if (kept === null) openedIn(environment).delete(sha256);
  return kept === undefined ? openedIn(environment).get(sha256) ?? null : null;
}

/** What a file in the library's own form holds, as its kind's parser reads it; refused where it is not in that form. */
function parsed(kind, content) {
  const { noun, parse } = kindOf(kind);
  const held = parse(content);
  if (held === null) throw new LibraryRefused(LIBRARY_REFUSALS.changed, `The file holds no ${noun}.`);
  return held;
}

/** What the library says of a version of an entry. @returns {LibraryFacts} */
export function factsOf(entry, version) {
  return {
    id: entry.id, version: version.version, title: entry.title, organism: entry.organism, genes: entry.genes, license: entry.license,
    citation: entry.citation, source: entry.source, madeFrom: entry.madeFrom ?? null, facts: entry.facts ?? null, counts: version.counts,
  };
}

/** What to do when a library file cannot be downloaded: connect, or an own file where the kind takes one. */
function otherWay(kind) {
  const own = kindOf(kind).own;
  return own === null ? 'connect once' : `connect once, or open ${own.noun}`;
}

/** Whether bytes are a gzip file's: a browser unpacks one a server calls a compressed answer, and hands on its content. */
const isGzip = bytes => bytes[0] === 0x1f && bytes[1] === 0x8b;

/** The bytes unpacked, or as they are; null when they stop early or are damaged. */
async function unpacked(bytes, gzip) {
  if (!gzip) return bytes;
  try {
    return await inflate(bytes, { format: 'gzip', label: 'The library file' });
  } catch {
    return null;
  }
}

/** The content of bytes, or null when it is not `sha256`'s. */
async function contentOf(bytes, gzip, sha256) {
  const content = await unpacked(bytes, gzip);
  return content !== null && await sha256Hex(content) === sha256 ? content : null;
}

/**
 * The content of a file opened on this page, read again; undefined where it is not there any more, or is another now.
 * The page holds it from then on, until the storage has kept it.
 */
async function openedContent(opened, sha256, environment, signal) {
  const content = await opened.again(signal).catch(error => { if (isCancellation(error)) throw error; });
  if (content === undefined || await sha256Hex(content) !== sha256) return undefined;
  void keepLibraryFile({ sha256, kind: opened.kind, bytes: content, gzip: false, own: opened.name, counts: opened.counts, entry: null }, { what: opened.name, environment });
  return { content, facts: null };
}

/**
 * The content of a file as it is kept, or what `keptLibraryFile` said of none; a kept copy that is damaged is forgotten.
 * A person's own opened on this page is read again where the storage gives no answer.
 *
 * @param {string} sha256
 * @param {import('../kept/library-files.js').LibraryFileHere|null|undefined} kept
 * @param {Object} environment
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<{content: Uint8Array, facts: LibraryFacts|null}|null|undefined>}
 */
async function keptContent(sha256, kept, environment, signal = null) {
  const opened = standingIn(kept, sha256, environment);
  if (opened !== null) return openedContent(opened, sha256, environment, signal);
  if (kept === null) return null;
  if (kept === undefined) return undefined;
  const content = await contentOf(kept.bytes, kept.gzip, sha256);
  if (content === null) {
    await forgetLibraryFile(sha256, environment);
    return null;
  }
  return { content, facts: /** @type {LibraryFacts|null} */ (kept.entry) };
}

/** The entry and version a value names, in the library's list. */
async function listed(value, { kind, signal, address, environment }) {
  const catalog = await readLibraryCatalog({ signal, address, environment });
  const { entry, version } = libraryVersionOf(catalog, { id: value.entry, version: value.version, kind });
  if (version.sha256 !== value.sha256) {
    throw new LibraryRefused(LIBRARY_REFUSALS.changed, `The library's ${libraryEntryName(entry)} ${version.version} is not the file this was made with. Choose it again to use today's.`);
  }
  return { catalog, entry, version };
}

/** The downloads under way, by digest: asked for twice at once, a file is downloaded once. */
const downloads = new SharedWorks();

/** Download, check and keep one version of an entry; its content. */
async function download({ entry, version }, folder, environment, signal) {
  const name = libraryEntryName(entry);
  const size = formatBytes(version.bytes);
  const url = new URL(version.path, folder).href;
  const began = Date.now();
  let bytes;
  try {
    requireConnection();
    // Never the browser's cached copy: a wrong one would be met again at every try.
    const response = await fetchWhenNotBusy(url, { ...LIBRARY_REQUEST, cache: 'no-store', signal });
    if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    if (isCancellation(error)) throw error;
    const why = isExplainedFailure(error) || error?.message?.includes(' answered ') ? ` (${error.message.replace(/\.$/, '')})` : '';
    throw new LibraryRefused(LIBRARY_REFUSALS.unavailable, `${name} (${size}) could not be downloaded${why}: ${otherWay(entry.kind)}.`, { cause: error });
  }
  throwIfAborted(signal);
  const gzip = isGzip(bytes);
  const content = await contentOf(bytes, gzip, version.sha256);
  if (content === null) {
    const stopped = bytes.byteLength < version.bytes && (!gzip ? bytes.byteLength === 0 : await unpacked(bytes, gzip) === null);
    throw new LibraryRefused(LIBRARY_REFUSALS.changed, stopped
      ? `The download of ${name} stopped after ${formatBytes(bytes.byteLength)} of ${size}, and nothing of it was kept: try again.`
      : `What was downloaded is not the ${name} the library lists, and it was not kept: try again later${kindOf(entry.kind).own === null ? '' : `, or open ${kindOf(entry.kind).own.noun}`}.`);
  }
  throwIfAborted(signal);
  await keepLibraryFile({ sha256: version.sha256, kind: entry.kind, bytes, gzip, own: null, counts: null, entry: factsOf(entry, version) }, {
    what: `${name} ${version.version}`, host: new URL(url).host, costMs: Date.now() - began, environment,
  });
  return content;
}

function requireValue(value) {
  if (!isLibraryValue(value)) throw new ContractError('library-value', 'A library file is named by its full value (completeLibraryValue)');
}

/** Why a person's own file cannot be read: `kept` null, it is gone; undefined, this browser's storage did not say (`keptLibraryFile`). */
const missingFile = (kept, name, noun) => (kept === null
  ? new LibraryRefused(LIBRARY_REFUSALS.fileMissing, `"${name}" is not in this browser any more: open ${noun} again.`)
  : new LibraryRefused(LIBRARY_REFUSALS.silent, `This browser's storage gives no answer, so "${name}" cannot be read now: try again, or open ${noun} again.`));

/**
 * What a library file is, whether it is in this browser and what its
 * download takes: what a person or an agent is told before anything is
 * fetched. Reads the library's list, never a file.
 *
 * @param {import('./library-value.js').LibraryValue} value
 * @param {LibraryAsk} ask
 * @returns {Promise<LibraryFileSaid>}
 */
export async function describeLibraryFile(value, { kind, signal = null, address = undefined, environment = globalThis }) {
  requireValue(value);
  // What is known of one opened here says it all; another of the person's own is refused where the storage gives no answer.
  const kept = await keptLibraryFile(value.sha256, environment, { pressed: isOwnFileValue(value) && !openedIn(environment).has(value.sha256) });
  if (isOwnFileValue(value)) {
    const opened = standingIn(kept, value.sha256, environment);
    if (opened !== null) return { value, name: value.file, facts: null, counts: opened.counts, kept: true, stored: false, bytes: 0 };
    if (kept == null) throw missingFile(kept, value.file, kindOf(kind).own?.noun ?? 'it');
    const facts = /** @type {LibraryFacts|null} */ (kept.entry);
    return { value, name: value.file, facts, counts: facts?.counts ?? kept.counts, kept: true, stored: kept.stored, bytes: 0 };
  }
  if (kept != null && kept.entry !== null) {
    const facts = /** @type {LibraryFacts} */ (kept.entry);
    return { value, name: libraryEntryName(facts), facts, counts: facts.counts, kept: true, stored: kept.stored, bytes: 0 };
  }
  const { entry, version } = await listed(value, { kind, signal, address, environment });
  return { value, name: libraryEntryName(entry), facts: factsOf(entry, version), counts: version.counts, kept: kept != null, stored: kept?.stored === true, bytes: kept == null ? version.bytes : 0 };
}

/**
 * Read a library file: from this browser, else from the library's site,
 * checked and kept.
 *
 * @param {import('./library-value.js').LibraryValue} value - Its full name (`completeLibraryValue`)
 * @param {LibraryAsk & {onDownload?: ((said: LibraryFileSaid) => void)|null}} ask - `kind`: what is read of it; `onDownload`:
 *   told what is about to be downloaded, before its request ("Downloading Reactome, human (221 kB)")
 * @returns {Promise<LibraryFile>}
 */
export async function getLibraryFile(value, { kind, signal = null, onDownload = null, address = undefined, environment = globalThis }) {
  requireValue(value);
  // Nothing is downloaded in place of a person's own file: it is waited for by itself, whatever of the storage was silent before.
  const kept = await keptContent(value.sha256, await keptLibraryFile(value.sha256, environment, { pressed: isOwnFileValue(value) }), environment, signal);
  throwIfAborted(signal);
  if (kept != null && (isOwnFileValue(value) || kept.facts !== null)) {
    void usedLibraryFile(value.sha256, environment);
    return { value, kind, name: isOwnFileValue(value) ? value.file : libraryEntryName(kept.facts), facts: kept.facts, data: parsed(kind, kept.content) };
  }
  if (isOwnFileValue(value)) throw missingFile(kept, value.file, kindOf(kind).own?.noun ?? 'it');
  const found = await listed(value, { kind, signal, address, environment });
  const said = { value, name: libraryEntryName(found.entry), facts: factsOf(found.entry, found.version) };
  // A person opened the same content as a file of their own: the library's words are all that is wanted of it.
  if (kept != null) return { ...said, kind, data: parsed(kind, kept.content) };
  onDownload?.({ ...said, counts: found.version.counts, kept: false, stored: false, bytes: found.version.bytes });
  const content = await downloads.run(value.sha256, ({ signal: working }) => download(found, found.catalog.address, environment, working), { signal });
  return { ...said, kind, data: parsed(kind, content) };
}

/** A person's file in the library's own form, kept: its full name and what was left out of it. `again`: `OpenedHere`'s. */
async function keepOwn(kind, name, read, environment, again = null) {
  const { content, notes } = read;
  const { counts } = parsed(kind, content);
  const sha256 = await sha256Hex(content);
  openedIn(environment).set(sha256, { kind, name, counts, again: again ?? (async () => content) });
  const lasts = await keepLibraryFile({ sha256, kind, bytes: content, gzip: false, own: name, counts, entry: null }, { what: name, environment, pressed: true });
  return { value: { file: name, sha256 }, counts, notes: lasts ? notes : [...notes, 'This browser keeps it only until the tab closes.'] };
}

/**
 * Open a person's own file: read as its kind reads one, and kept.
 *
 * @param {string} name - The file's name
 * @param {Uint8Array} bytes
 * @param {{kind: string, environment?: Object}} ask
 * @returns {Promise<{value: import('./library-value.js').OwnFileValue, counts: Object<string, number>, notes: string[]}>} `notes`: what
 *   was left out or taken as said, a sentence each
 */
export async function openOwnLibraryFile(name, bytes, { kind, environment = globalThis }) {
  const own = kindOf(kind).own;
  if (own === null || own.read === null) throw new ContractError('library-kind-own', `A person brings no file of the kind "${kind}" by its bytes`);
  const plain = await unpacked(bytes, isGzip(bytes));
  if (plain === null) throw unreadableFile(name, 'cannot be unpacked: the file is damaged.');
  return keepOwn(kind, name, await own.read(name, plain), environment);
}

/** The bytes of a file a caller sent as text; refused where the text is not base64. */
function sentBytes(name, content) {
  try {
    return bytesOfBase64(content);
  } catch (error) {
    throw unreadableFile(name, 'did not arrive whole: its content is not base64 text. Send it again.', { cause: error });
  }
}

/**
 * Open a person's own files of a kind that takes several at once (one a
 * sample): read together into one file of the library, and kept.
 *
 * @param {ReadonlyArray<import('./kinds.js').OwnPart>} parts - One or more, as the kind finds them (`kinds.js` `several.among`)
 * @param {{kind: string, signal?: AbortSignal|null, onProgress?: ((done: number) => void)|null, environment?: Object}} ask -
 *   `onProgress`: told the part of the files read so far, 0 to 1
 * @returns {ReturnType<typeof openOwnLibraryFile>}
 */
export async function openOwnLibraryFiles(parts, { kind, signal = null, onProgress = null, environment = globalThis }) {
  const several = kindOf(kind).own?.several;
  if (several === undefined) throw new ContractError('library-kind-own', `A person brings one file of the kind "${kind}", not several`);
  const readParts = ask => several.read(parts, { createReader: () => new AnnDataReaderClient(), ...ask });
  const read = await readParts({ signal, onProgress });
  throwIfAborted(signal);
  const again = async working => (await readParts({ signal: working, onProgress: null })).content;
  return keepOwn(kind, parts.length === 1 ? parts[0].name : `${parts[0].name} and ${parts.length - 1} more`, read, environment, again);
}

/**
 * The full name of what a caller wrote: an entry's id alone or with a
 * version (the newest, when it says none), a person's own file by its content
 * (`{file, content}`, base64), read as one opened in the page is, a person's
 * own contents (`{name, …}`, `kinds.js` `OwnFiles.given`), or a full name,
 * taken as it is. What a step records, so making it again uses this version
 * for ever.
 *
 * @param {unknown} given - Of the shape an action's parameters allow; null for none
 * @param {LibraryAsk & {onNotes?: (notes: string[]) => void}} ask - `onNotes`: told what was left out of a person's own, or
 *   taken as said, a sentence each
 * @returns {Promise<import('./library-value.js').LibraryValue|null>}
 */
export async function completeLibraryValue(given, { kind, onNotes = () => {}, signal = null, address = undefined, environment = globalThis }) {
  if (given === null) return null;
  if (isLibraryEntryValue(given)) return { entry: given.entry, version: given.version, sha256: given.sha256 };
  if (isOwnFileValue(given)) return { file: given.file, sha256: given.sha256 };
  const wanted = typeof given === 'string' ? { entry: given } : /** @type {Record<string, any>} */ (given);
  const kept = ({ value, notes }) => {
    if (notes.length > 0) onNotes(notes);
    return value;
  };
  if (wanted.content !== undefined) return kept(await openOwnLibraryFile(wanted.file, sentBytes(wanted.file, wanted.content), { kind, environment }));
  if (wanted.name !== undefined) {
    const contents = kindOf(kind).own?.given ?? null;
    if (contents === null) throw new LibraryRefused(LIBRARY_REFUSALS.fileUnreadable, `${kindOf(kind).noun} cannot be given in place of a file: name an entry of the library.`);
    return kept(await keepOwn(kind, wanted.name, contents.read(wanted), environment));
  }
  if (!isLibraryId(wanted.entry)) throw new LibraryRefused(LIBRARY_REFUSALS.noSuchEntry, `"${String(wanted.entry)}" names no entry of the library (library_list lists them).`);
  const catalog = await readLibraryCatalog({ signal, address, environment });
  const { entry, version } = libraryVersionOf(catalog, { id: wanted.entry, version: wanted.version ?? null, kind });
  return { entry: entry.id, version: version.version, sha256: version.sha256 };
}

/**
 * The full name of the file a digest is of, as a computed result's recipe
 * names it (`{library: <sha256>}`): the one kept here, else the version the
 * library's list has under that digest. Refused where there is neither:
 * as gone, or as unread while this browser's storage does not say.
 *
 * @param {string} sha256
 * @param {LibraryAsk} ask
 * @returns {Promise<import('./library-value.js').LibraryValue>}
 */
export async function libraryValueOf(sha256, { kind, signal = null, address = undefined, environment = globalThis }) {
  const named = file => (file?.entry != null ? { entry: file.entry.id, version: file.entry.version, sha256 } : file?.own != null ? { file: file.own, sha256 } : null);
  const kept = await keptLibraryFile(sha256, environment);
  const here = named(kept);
  if (here !== null) return here;
  const { entries } = await readLibraryCatalog({ signal, address, environment });
  for (const entry of entries) {
    const version = entry.kind === kind ? entry.versions.find(each => each.sha256 === sha256) : undefined;
    if (version !== undefined) return { entry: entry.id, version: version.version, sha256 };
  }
  const opened = standingIn(kept, sha256, environment);
  if (opened !== null) return { file: opened.name, sha256 };
  // Not one the library lists, it is a person's own, and this fails without it: the storage is asked by a wait of its own.
  const asked = kept === undefined ? await keptLibraryFile(sha256, environment, { pressed: true }) : kept;
  const own = named(asked);
  if (own !== null) return own;
  if (asked === undefined) {
    throw new LibraryRefused(LIBRARY_REFUSALS.silent, `This browser's storage gives no answer, so the file it was made with (SHA-256 ${sha256.slice(0, 12)}…) cannot be read now: try again.`);
  }
  throw new LibraryRefused(LIBRARY_REFUSALS.fileMissing, `The file it was made with (SHA-256 ${sha256.slice(0, 12)}…) is not in this browser any more, and the library does not list it${kindOf(kind).own === null ? '.' : `: open ${kindOf(kind).own.noun} again.`}`);
}

/**
 * The content of a person's own file, for a session to carry; null when it
 * is not in this browser, or is the library's own.
 *
 * @param {string} sha256
 * @param {Object} [environment]
 * @returns {Promise<{kind: string, name: string, content: Uint8Array}|null>}
 */
export async function ownLibraryFileContent(sha256, environment = globalThis) {
  const unread = () => new LibraryRefused(LIBRARY_REFUSALS.silent, 'This browser\'s storage gives no answer, so your own library file cannot be read now: try again, or open it again.');
  const kept = await keptLibraryFile(sha256, environment, { pressed: true });
  const opened = standingIn(kept, sha256, environment);
  const name = opened?.name ?? kept?.own ?? null;
  // What the storage has and is no person's own, or it has none.
  if (kept !== undefined && name === null) return null;
  const kind = opened?.kind ?? kept?.kind;
  const read = await keptContent(sha256, kept, environment);
  if (read === undefined || kind === undefined || name === null) throw unread();
  return read === null ? null : { kind, name, content: read.content };
}

/**
 * Keep a person's own file a session carried, as it was when it was saved.
 *
 * @param {{sha256: string, kind: string, name: string, content: Uint8Array}} file
 * @param {Object} [environment]
 */
export async function takeLibraryFile({ sha256, kind, name, content }, environment = globalThis) {
  if (await sha256Hex(content) !== sha256) throw unreadableFile(name, 'is not the file the session names: the session file is damaged.');
  const counts = isLibraryKind(kind) ? parsed(kind, content).counts : null;
  await keepLibraryFile({ sha256, kind, bytes: content, gzip: false, own: name, counts, entry: null }, { what: name, environment });
}
