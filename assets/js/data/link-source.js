/**
 * LinkDataSource - every dataset opened from a link.
 *
 * A link (`?data=`, or text pasted into the Session panel's address bar) names a provider
 * (`sources/registry.js`, `DEFAULT_PROVIDERS`): CELLxGENE, GEO, Zenodo,
 * Figshare, Hugging Face, Google Drive, OneDrive, Dropbox, GitHub, or any web
 * address. The
 * provider says where the bytes are; this source reads them in one of four
 * forms and knows nothing else about the provider:
 *
 * - one file (any single-file format of `data/input-formats.js`),
 *   read in place with HTTP range requests by the AnnData reader worker;
 * - one AnnData Zarr store folder on a web host, read key by key;
 * - several files that make one dataset together (a GEO MatrixMarket
 *   sample: its matrix, features and barcodes), read once each;
 * - a dataset catalog: a folder holding `datasets.json` and the AnnData files
 *   it lists (`sources/anndata-catalog.js`), each opened when chosen.
 *
 * Every dataset is served through anndata:// URLs like a local file,
 * and `getAnnDataSource(datasetId)` exposes the source it is read from.
 *
 * Connecting builds a complete candidate before anything is replaced, as the
 * other connection sources do: a failed or superseded link leaves the open
 * one untouched.
 *
 * Opening a link is shown from its first moment (`opening-progress.js`):
 * finding the file at its provider (each provider says its steps), then the
 * reads of the file. Cancel stops it where it is. The reader worker starts
 * loading as the link is resolved, so it is ready when the file is found.
 * A host that ignores range requests serves only the whole file: it is
 * downloaded once into this browser's storage, said up front with its size
 * and progress, and kept for later visits (`whole-download.js`). A link
 * whose host does not answer opens from what this browser keeps of it
 * (`link-copy.js`).
 */

import {
  DataSourceError,
  datasetGoneFailure,
  explainedFailure,
  explainedSentence,
  hostFaultCause,
  hostFaultFailure,
  hostFaultOf,
  isExplainedFailure,
  DataSourceErrorKind,
} from './data-source.js';
import { BYTE_SOURCE_FAILURES, isUnanswered } from '../formats/io/byte-source.js';
import { realmHosts } from '../formats/io/hosts.js';
import { formatLocator, getProviderRegistry, publicLocatorOf } from './sources/registry.js';
import { releaseSourceAccessesOf } from './sources/access.js';
import { openingOrCopy, sourcesOfOpening } from './link-copy.js';
import {
  AnnDataCatalog,
  fetchAnnDataCatalog,
  requireListed,
} from './sources/anndata-catalog.js';
import { afterWholeFileOpened, downloadReason, wholeFileOf } from './whole-download.js';
import { keptStoreManifest } from './anndata/transcode/space.js';
import { matrixMarketSetIdentity } from './anndata/transcode/matrix-market.js';
import { createAnnDataFileSource } from './anndata-file-source.js';
import { getTransferLog } from './transfer-log.js';
import { prewarmAnnDataReaderWorker } from './anndata-reader-client.js';
import { beginOpening, openingCancelledError } from './opening-progress.js';
import { CATALOG_FILENAME, SESSION_FILE_FORMAT, cellucidFileOfName, folderFormatOfName, openableNamesText } from './input-formats.js';
import { openLinkedFile } from './linked-file.js';
import { unreadableAtHost } from './sources/remote-file.js';
import { formatCountOf, formatNames } from '../utils/format-units.js';
import { isCancellation, cancel, cancelled } from '../utils/abort.js';

/**
 * @typedef {import('./data-source.js').DatasetMetadata} DatasetMetadata
 */

const LINK_SOURCE_TYPE = 'link';

/** The refusal of a session file's link where a dataset was asked for. */
export const LINK_IS_A_SESSION = 'link-is-a-session';
const SESSION_ENDING = '.cellucid-session';

/**
 * Open what a link's reader source names completely, as a candidate (an
 * AnnData source, `anndata-file-source.js`). Its dataset id is the one the
 * file states (`uns['cellucid']['id']`), else the link's.
 *
 * @param {import('./anndata-reader-client.js').ReaderSource} read - `readerSourceOfOpening`'s
 * @param {AbortSignal} signal - Stops the opening where it is
 * @returns {Promise<{source: Object, metadata: DatasetMetadata}>}
 */
async function openReaderSource(read, signal) {
  const source = createAnnDataFileSource();
  const options = {
    signal,
    defaultDatasetId: read.defaultDatasetId,
    name: read.title,
    preferFileName: true,
    description: '',
    source: read.attribution,
    expect: read.expect,
  };
  try {
    if (read.source.file !== undefined) await source.loadFile(read.source.file, options);
    else if (read.source.files instanceof Map) await source.loadRemoteFileSet(read.source, options);
    else await source.loadRemoteFolder(read.source, options);
    await afterWholeFileOpened(read.resources, source.describeStorage()?.conversion ?? null);
    const metadata = await source.getMetadata(source.datasetId);
    void read.keep?.({ dataset: metadata.id });
    return { source, metadata };
  } catch (error) {
    source.clear();
    throw error;
  }
}

/**
 * The Transfers entry (`transfer-log.js`) a provider's opening reads into:
 * its file, its store folder, the folder of a set's files or the catalog.
 *
 * @param {Object} opening - What the provider opened (`provider.open`)
 * @returns {{key: string, label: string, why: string, mode?: 'in-place'|'download', total?: number|null}}
 */
function transferOfOpening(opening) {
  if (opening.file) {
    return {
      key: opening.file.resource.url,
      label: opening.file.title,
      why: opening.file.transport === 'download'
        ? `downloading the whole file: ${downloadReason(opening.file.resource, 'its host')}`
        : 'reading on demand: only what each view needs',
      mode: opening.file.transport === 'download' ? 'download' : 'in-place',
      // A content-coded file arrives decoded: its size is not the stated one.
      total: opening.file.resource.contentCoded === true ? null : opening.file.resource.size,
    };
  }
  if (opening.store) {
    return { key: opening.store.url, label: opening.store.title, why: 'reading on demand: only the chunks each view needs' };
  }
  if (opening.files) {
    return {
      // Every file of the set is in this folder.
      key: new URL('.', opening.files.files.values().next().value.url).href,
      label: opening.files.title,
      why: 'reading the lists and cell tables first, then the matrix once from its start (a MatrixMarket matrix ' +
        'has no index to read parts of), keeping the rows of the cells genes are read for',
      mode: 'download',
      total: [...opening.files.files.values()].reduce((sum, file) => sum + file.size, 0),
    };
  }
  return { key: opening.catalog.baseUrl, label: opening.title, why: 'reading on demand: each dataset when it is chosen' };
}

/**
 * What the reader opens for a provider's opening of one file, store folder
 * or set of files (`AnnDataReaderClient.open`), as every opening of it uses
 * it: the page's (`LinkDataSource`) and a reference's
 * (`readerSourceOfLink`). A file its host serves only whole is downloaded
 * once (or opens from what an earlier visit kept of it,
 * `whole-download.js`); a member of a set its host content-codes likewise,
 * unless the set's own store is kept.
 *
 * @param {Object} opening - What the provider opened (`provider.open`): `file`, `store` or `files`
 * @param {{signal?: AbortSignal|null, progress?: {step?: Function, notice?: Function, confirmWhole?: Function|null}|null,
 *   counting?: import('./anndata-reader-client.js').TransferCounting|null, keep?: import('./link-copy.js').Keep}} [options] -
 *   `progress`: where a whole download says its steps and who is asked before it starts (the opening under way
 *   and the page's gate by default); `counting`: a reader's Transfers entry of its own, begun before anything is
 *   downloaded whole; `keep`: the source's (`ReaderSource`)
 * @returns {Promise<import('./anndata-reader-client.js').ReaderSource>}
 */
async function readerSourceOfOpening(opening, { signal = null, progress = null, counting = null, keep = async () => {} } = {}) {
  const { label, ...named } = transferOfOpening(opening);
  const transfer = Object.freeze({ mode: 'in-place', total: null, ...named });
  counting?.begin(transfer, label);
  const transferKeyOf = counting === null ? url => url : counting.keyOf;
  const common = { fromLink: true, datasetId: null, transfer, keep };
  if (opening.store) {
    const { store } = opening;
    if (typeof store.id !== 'string' || store.id.length === 0 || store.id.includes('/')) {
      throw new TypeError('A Zarr store id must be a non-empty string without "/" (it becomes anndata://<id>/).');
    }
    return Object.freeze({
      ...common,
      source: Object.freeze({
        url: store.url,
        name: store.name,
        ...(typeof store.version === 'string' ? { version: store.version } : {}),
        ...(typeof store.key === 'string' ? { key: store.key } : {}),
        ...(store.access == null ? {} : { access: store.access }),
      }),
      // A folder is what its content says it is.
      expect: null,
      defaultDatasetId: store.id,
      title: store.title,
      attribution: Object.freeze({ name: store.attribution.title, url: store.attribution.url, filename: store.name }),
      resources: Object.freeze([]),
    });
  }
  if (opening.files) {
    // A member its host content-codes is downloaded whole first (the rest
    // are read once each, from the start), or opens from its kept copy;
    // none is, when the set's own store is kept.
    const setIdentity = matrixMarketSetIdentity(opening.files);
    const kept = setIdentity === null ? null : await keptStoreManifest(setIdentity);
    const storeKept = kept !== null && kept.whole !== false;
    const files = new Map();
    for (const [name, member] of opening.files.files) {
      files.set(name, member.contentCoded === true && !storeKept
        ? await wholeFileOf(member, {
          title: opening.files.title,
          signal,
          opening: progress === null ? null : { ...progress, step: text => progress.step?.(`${name}: ${text}`) },
          transferKey: transferKeyOf(member.url),
        })
        : member);
    }
    const set = opening.files;
    return Object.freeze({
      ...common,
      source: Object.freeze({ files, rootName: set.rootName, beside: set.beside }),
      expect: set.format,
      defaultDatasetId: set.id,
      title: set.title,
      attribution: Object.freeze({ name: set.attribution.title, url: set.attribution.url, filename: set.rootName }),
      resources: Object.freeze([...files.values()]),
    });
  }
  if (opening.file) {
    const { file } = opening;
    // The host serves no part of the file: all of it, once (or what an
    // earlier visit kept of it).
    const whole = file.transport === 'download';
    const resource = whole
      ? await wholeFileOf(file.resource, { format: file.format?.format ?? null, title: file.title, signal, opening: progress, transferKey: transferKeyOf(file.resource.url) })
      : file.resource;
    return Object.freeze({
      ...common,
      source: Object.freeze({ file: resource }),
      expect: file.format,
      defaultDatasetId: file.id,
      title: file.title,
      attribution: Object.freeze({
        name: file.attribution.title,
        url: file.attribution.url,
        filename: file.name,
        ...(typeof file.attribution.citation === 'string' ? { citation: file.attribution.citation } : {}),
      }),
      resources: Object.freeze(whole ? [resource] : []),
    });
  }
  throw new TypeError('A provider opening read by one reader holds a file, a store or a file set.');
}

/**
 * What a link opens, as the provider says it (`provider.open`), with the
 * link's canonical and public locators; what this browser keeps of the last
 * answer when it does not answer (`link-copy.js`). A provider's refusal (a record with
 * several files, a folder link, a host that ignores ranges) is written for
 * the person who pasted the link, so it is marked explained and said as it
 * is; whatever is said names the link by its public form. A link of a
 * session file opens no dataset, and one of a dataset no session (`wanted`).
 *
 * @param {import('./sources/registry.js').ProviderRegistry} registry
 * @param {string} input - Pasted text, a `?data=` value or a name of My datasets' link
 * @param {AbortSignal|null} signal
 * @param {{step: (text: string) => void}} progress - Where the provider's steps are said
 * @param {'dataset'|'session'} [wanted]
 * @returns {Promise<{provider: Object, value: string, locator: string, publicLocator: string, opening: Object,
 *   keep: import('./link-copy.js').Keep}>}
 */
async function providerOpeningOf(registry, input, signal, progress, wanted = 'dataset') {
  let publicLocator = null;
  // Whatever is said while the link is resolved -- its steps, a refusal --
  // names it by its public form: the text as pasted, the provider's value
  // and its locator never appear in it, whichever provider wrote the text
  // (a OneDrive share id carries its share link whole). One the public form
  // holds (`GSE1` of `geo:GSE1`) says no more than it, and stays as written:
  // it is also part of file names and of the links a refusal offers.
  let shown = text => text;
  let provider = null;
  try {
    const resolved = registry.resolve(input);
    provider = resolved.provider;
    const { value, locator } = resolved;
    publicLocator = resolved.publicLocator;
    const publicValue = provider.publicValue(value);
    const raws = [[input.trim(), publicLocator], [locator, publicLocator], [value, publicValue]]
      .filter(([raw, shownAs]) => raw !== '' && !shownAs.includes(raw))
      .sort((left, right) => right[0].length - left[0].length);
    shown = text => (typeof text === 'string' ? raws.reduce((said, [raw, shownAs]) => said.split(raw).join(shownAs), text) : text);
    // Asked of the provider at every opening, never taken from an earlier
    // one: the version it names is the source's now (`remote-file.js`).
    // A bare web address is its own host: the probe that follows names it.
    progress.step(provider.id === 'url' ? 'Finding the file' : `Finding the file on ${provider.label}`);
    const { opening, keep } = await openingOrCopy({
      provider, locator, ask: (asked, onStep) => provider.open(value, { signal: asked, onStep }),
    }, { signal, onStep: text => progress.step(shown(text)) });
    if ((opening.file?.format === SESSION_FILE_FORMAT) !== (wanted === 'session')) {
      releaseSourceAccessesOf(sourcesOfOpening(opening));
      const name = opening.file?.name ?? opening.title;
      throw wanted === 'session'
        ? explainedFailure(`${name} is not a session file (${SESSION_ENDING}). A link names a dataset with "data", a session with "session".`, 'link-not-a-session', LINK_SOURCE_TYPE)
        : explainedFailure(/** @type {Object} */ (cellucidFileOfName(name)).said, LINK_IS_A_SESSION, LINK_SOURCE_TYPE);
    }
    return { provider, value, locator, publicLocator, opening, keep };
  } catch (error) {
    if (provider !== null && provider.id !== 'url' && isUnanswered(error) && error.code === BYTE_SOURCE_FAILURES.NETWORK) {
      // A provider's host lets other websites read it: no answer a page
      // may read is no connection, a failing host, or one refusing this
      // network for now (an "unusual traffic" page without CORS headers).
      throw unansweredProviderError(provider, error, shown);
    }
    const fault = hostFaultOf(error);
    if (fault !== null) {
      // Who is at fault, named with the provider the host serves ("NCBI
      // GEO (ftp.ncbi.nlm.nih.gov)"), whichever layer met it.
      throw hostFaultFailure(providerFault(provider, { ...fault, what: shown(error.details.hostFault?.what ?? input.trim()) }),
        { input: publicLocator, cause: hostFaultCause(error) });
    }
    if (error instanceof DataSourceError) {
      // A provider's refusal names what it was given; it is kept, and
      // logged, as the link's public form.
      error.message = shown(error.message);
      error.details = {
        ...error.details,
        ...(Object.hasOwn(error.details ?? {}, 'input') && publicLocator !== null ? { input: publicLocator } : {}),
        explained: true,
      };
    }
    throw error;
  }
}

/**
 * A link's catalog folder: its `datasets.json`, checked
 * (`sources/anndata-catalog.js`), as an `AnnDataCatalog` that reads nothing
 * until asked. A folder without one is told what a folder link has to hold,
 * and, when its provider can list what is below it (`elsewhere`, GitHub's),
 * the links below it that open: the folders holding a catalog and the Zarr
 * stores (the first few in words, all of them in the refusal's
 * `details.elsewhere`, `partial` when its provider could not list all). One whose host gives no
 * answer a page may read is said as a file's is.
 *
 * @returns {Promise<AnnDataCatalog>}
 */
async function catalogOfLink(baseUrl, title, signal, { provider = null, elsewhere = null } = {}) {
  let validated;
  try {
    validated = await fetchAnnDataCatalog(baseUrl, LINK_SOURCE_TYPE, signal);
  } catch (error) {
    if (error?.kind !== DataSourceErrorKind.NOT_FOUND) {
      // No answer this page may read: said as a file's would be.
      throw await unreadableAtLinkError(provider, {
        url: `${baseUrl}${CATALOG_FILENAME}`,
        name: CATALOG_FILENAME,
        format: null,
        // A catalog opens from its host only: what it lists can open from a download.
        nextStep: 'Ask its owner to let other websites read it (CORS headers), or download a dataset it lists and ' +
          'open it from your computer (Open… › File…).',
      }, error, signal);
    }
    // The commonest mistake: a link to a page, a file listing or the wrong
    // folder (a repository whose catalog is one folder down). Say what a
    // folder link has to hold, and what below it does.
    const below = elsewhere === null ? null : await elsewhere(signal);
    const found = below === null ? [] : [...below.catalogs.map(folder => `${folder} (a catalog)`), ...below.stores];
    throw explainedFailure(
      `${isExplainedFailure(error) ? explainedSentence(error) : `${baseUrl} holds no ${CATALOG_FILENAME}, so it is not a dataset catalog.`} ` + (found.length > 0
        ? `Below it, these open: ${formatNames(found)}${below.partial ? ' (GitHub lists only a part of this repository, so there may be others)' : ''}. Link one of them.`
        : `Link to the folder that holds ${CATALOG_FILENAME} (an address ending in "/"), to a Zarr store folder, or to ` +
          `one file: ${openableNamesText({ layouts: ['file', 'zip'] })}.`),
      'link-not-a-catalog',
      LINK_SOURCE_TYPE,
      { url: `${baseUrl}${CATALOG_FILENAME}`, cause: error, elsewhere: below }
    );
  }
  return new AnnDataCatalog({ baseUrl, catalog: validated, sourceType: LINK_SOURCE_TYPE, sourceName: title });
}

/**
 * A failure met while opening a link, said by who is at fault: a read its
 * host did not answer as it should is a host fault (`hostFaultFailure`),
 * named with the provider the host serves, never Cellucid's failure.
 *
 * @param {unknown} thrown
 * @param {{provider: Object|null, reading: string|null, shown: string}} about - `reading`: what was being read
 * @returns {unknown}
 */
function linkFaultOf(thrown, { provider, reading, shown }) {
  const fault = hostFaultOf(thrown);
  const said = thrown?.details?.hostFault ?? null;
  return fault !== null && (said === null || (fault.service === null && provider !== null && provider.id !== 'url'))
    ? hostFaultFailure(providerFault(provider, { ...fault, what: said?.what ?? reading }), { input: shown, cause: hostFaultCause(thrown) })
    : thrown;
}

/**
 * A link's opening failure as its caller reports it: a cancellation, a
 * source's refusal or an explained failure as it is; anything else said as
 * the link's failure, a network failure only when a request got no answer
 * (`fetchOnce`: no connection, an answer without CORS headers, a stall).
 */
function linkFailureOf(error, shown) {
  if (isCancellation(error) || error instanceof DataSourceError || isExplainedFailure(error)) return error;
  return new DataSourceError(
    `Failed to open ${shown}: ${error?.message ?? error}`,
    isUnanswered(error) ? 'link-unanswered' : 'link-open-failed',
    LINK_SOURCE_TYPE,
    { input: shown, originalError: error?.message }
  );
}

/**
 * What the reader opens for a link (`AnnDataReaderClient.open`), as the page
 * opens it: the provider's opening, a whole download where the host serves
 * no parts, a catalog folder's dataset (`datasetId`, the one My datasets
 * keeps for it, when the catalog lists it; else its default). For a reader
 * that is not the page's dataset (a reference a computation maps onto,
 * `app/compute/reference.js`): nothing is said in the page's opening
 * progress (`progress` hears the steps, and its `confirmWhole` is asked
 * before a file is downloaded whole), and `explain` says a failure of the
 * opening that follows exactly as the page says it.
 *
 * @param {string} input - A link, an accession, or My datasets' link of one
 * @param {{registry?: import('./sources/registry.js').ProviderRegistry, signal?: AbortSignal|null,
 *   progress?: {step?: (text: string) => void, notice?: (text: string|null) => void, confirmWhole?: Function|null}|null,
 *   datasetId?: string|null, counting?: import('./anndata-reader-client.js').TransferCounting|null}} [options] -
 *   `counting`: the reader's Transfers entry of its own, begun before anything is downloaded whole
 * @returns {Promise<import('./anndata-reader-client.js').ReaderSource & {locator: string, publicLocator: string,
 *   provider: string, explain: (error: unknown, signal: AbortSignal|null) => Promise<unknown>}>}
 */
export async function readerSourceOfLink(input, { registry = getProviderRegistry(), signal = null, progress = null, datasetId = null, counting = null } = {}) {
  const said = { step: text => progress?.step?.(text), notice: text => progress?.notice?.(text), confirmWhole: progress?.confirmWhole ?? null };
  const shown = registry.publicFormOf(input);
  let provider = null;
  let reading = shown;
  let taken = null;
  try {
    const opened = await providerOpeningOf(registry, input, signal, said);
    provider = opened.provider;
    taken = opened.opening;
    const { opening, keep } = opened;
    reading = opening.title;
    let read;
    if (opening.catalog) {
      // A catalog folder opens on the dataset named, else its default.
      const catalog = await catalogOfLink(opening.catalog.baseUrl, opening.title, signal, {
        provider, elsewhere: opening.catalog.elsewhere ?? null,
      });
      const chosen = datasetId !== null && catalog.has(datasetId) ? datasetId : catalog.defaultDatasetId;
      if (chosen === null) {
        throw explainedFailure(
          `${opening.title} holds ${formatCountOf(catalog.entries().length, 'dataset')} and names none to open by itself: give the link of one of its files.`,
          'catalog-names-no-default',
          LINK_SOURCE_TYPE
        );
      }
      void keep();
      read = await catalog.readerSourceOf(chosen, { signal, opening: said, counting });
    } else {
      read = await readerSourceOfOpening(opening, { signal, progress: said, counting, keep });
    }
    const locator = typeof opening.locator === 'string' ? formatLocator(provider, opening.locator) : opened.locator;
    const publicLocator = typeof opening.locator === 'string' ? publicLocatorOf(provider, opening.locator) : opened.publicLocator;
    const explainOpening = async (error, openingSignal) => {
      const unreadable = read.source.url !== undefined && read.source.files === undefined && read.source.file === undefined
        ? await unreadableAtLinkError(provider, { url: read.source.url, name: read.source.name, format: folderFormatOfName(read.source.name) }, error, openingSignal)
        : error;
      return linkFailureOf(linkFaultOf(unreadable, { provider, reading: read.title, shown }), shown);
    };
    return Object.freeze({ ...read, locator, publicLocator, provider: provider.id, explain: explainOpening });
  } catch (thrown) {
    // No reader took what the provider opened.
    releaseSourceAccessesOf(sourcesOfOpening(taken));
    throw linkFailureOf(linkFaultOf(thrown, { provider, reading, shown }), shown);
  }
}

/**
 * A session file's link (`?session=`), its start read: what the session says
 * of itself, before the rest of it or anything it names is asked for. A
 * failure is said as a dataset's link is.
 *
 * @param {string} input - A link, as `?data=` takes one
 * @param {{registry?: import('./sources/registry.js').ProviderRegistry, signal?: AbortSignal|null,
 *   progress?: {step: (text: string) => void}, onBytes?: (arrived: number, total: number|null) => void}} [options] -
 *   `onBytes`: hears a file its host serves only whole arrive
 * @returns {Promise<{locator: string, publicLocator: string, host: string, file: import('./linked-file.js').LinkedFile}>} -
 *   `locator`: with any access key it carries, for the page's address alone; `host`: who serves it, as a person knows them
 */
export async function sessionFileOfLink(input, { registry = getProviderRegistry(), signal = null, progress = { step() {} }, onBytes = () => {} } = {}) {
  const shown = registry.publicFormOf(input);
  let provider = null;
  let taken = null;
  try {
    const opened = await providerOpeningOf(registry, input, signal, progress, 'session');
    provider = opened.provider;
    taken = opened.opening;
    progress.step(`Reading ${taken.file.name}`);
    const file = await openLinkedFile(taken.file, { signal, onBytes });
    return Object.freeze({
      locator: typeof taken.locator === 'string' ? formatLocator(provider, taken.locator) : opened.locator,
      publicLocator: typeof taken.locator === 'string' ? publicLocatorOf(provider, taken.locator) : opened.publicLocator,
      host: provider.id === 'url' ? new URL(taken.file.resource.url).host : provider.label,
      file,
    });
  } catch (thrown) {
    releaseSourceAccessesOf(sourcesOfOpening(taken));
    throw linkFailureOf(linkFaultOf(thrown, { provider, reading: taken?.file.name ?? shown, shown }), shown);
  }
}

export class LinkDataSource {
  /**
   * @param {{registry?: import('./sources/registry.js').ProviderRegistry}} [options]
   */
  constructor({ registry = getProviderRegistry() } = {}) {
    this._registry = registry;

    /**
     * @type {string|null} Canonical locator of the open link, as it is read:
     * with any access key it carries. Held here and in the page address
     * only (`getAddressLocator`).
     */
    this._locator = null;

    /** @type {string|null} The same link without what grants access to it */
    this._publicLocator = null;

    /** @type {Object|null} What the provider opened */
    this._opening = null;

    /** @type {AnnDataCatalog|null} An open dataset catalog */
    this._catalog = null;

    /** @type {{source: Object, metadata: DatasetMetadata}|null} One open file or store */
    this._annData = null;

    /** @type {Object|null} This link's entry in the Transfers log */
    this._transfer = null;

    /** @type {Object[]|null} What the dataset list shows */
    this._datasets = null;

    /** @type {ReadonlyArray<Readonly<import('./sources/anndata-catalog.js').UnlistedDataset>>} */
    this._unlisted = [];

    /** @type {string|null} Dataset whose base URL was handed out last */
    this.datasetId = null;

    this._connected = false;
    this._connectionRevision = 0;
    this._operationRevision = 0;
    /** @type {AbortController|null} */
    this._pendingController = null;

    this.type = LINK_SOURCE_TYPE;
  }

  _beginOperation(reason) {
    const previousController = this._pendingController;
    const controller = new AbortController();
    this._pendingController = controller;
    const revision = ++this._operationRevision;
    cancel(previousController, 'superseded', reason);
    return { controller, revision };
  }

  _assertOperation(owner, label) {
    if (
      owner.controller.signal.aborted ||
      owner.controller !== this._pendingController ||
      owner.revision !== this._operationRevision
    ) {
      throw cancelled('superseded', `${label} was superseded.`);
    }
  }

  /**
   * An operation ended. One that failed stops every request it started that
   * is still under way: nothing waits for them any more (a provider asks
   * several at once, and one refusal ends the opening while the others
   * would retry on, past the source's disconnect).
   */
  _finishOperation(owner, { failed = false } = {}) {
    if (failed) cancel(owner.controller, 'superseded', 'The link\'s opening or refresh failed: nothing waits for its other requests.');
    if (this._pendingController === owner.controller) {
      this._pendingController = null;
    }
  }

  getType() {
    return this.type;
  }

  /**
   * An isolated connection candidate: validating a link never mutates the
   * registered source.
   * @returns {LinkDataSource}
   */
  createConnectionCandidate() {
    return new LinkDataSource({ registry: this._registry });
  }

  async isAvailable() {
    return this._connected;
  }

  /** Whether a link is open now. */
  isConnected() {
    return this._connected;
  }

  /**
   * Open a catalog folder: its `datasets.json`, and what each file that can
   * be read says about itself.
   * @private
   */
  async _loadCatalog(baseUrl, title, signal, { provider = null, elsewhere = null } = {}) {
    const catalog = await catalogOfLink(baseUrl, title, signal, { provider, elsewhere });
    try {
      const listing = await catalog.describe(signal);
      return { catalog, datasets: requireListed(listing), unlisted: listing.unlisted };
    } catch (error) {
      catalog.close();
      throw error;
    }
  }

  /**
   * Read what one opening holds, completely.
   * @private
   */
  async _load(opening, signal, progress, provider, keep) {
    if (opening.catalog) {
      progress.step('Reading the dataset list');
      const loaded = await this._loadCatalog(opening.catalog.baseUrl, opening.title, signal, {
        provider, elsewhere: opening.catalog.elsewhere ?? null,
      });
      void keep();
      return { ...loaded, annData: null };
    }
    const read = await readerSourceOfOpening(opening, { signal, progress, keep });
    let annData;
    try {
      annData = await openReaderSource(read, signal);
    } catch (error) {
      // A store folder's first read is its own probe: no answer a page may read is said as a file's is.
      throw opening.store
        ? await unreadableAtLinkError(provider, { url: opening.store.url, name: opening.store.name, format: folderFormatOfName(opening.store.name) }, error, signal)
        : error;
    }
    return { catalog: null, annData, datasets: [annData.metadata], unlisted: [] };
  }

  /**
   * Open one link.
   *
   * @param {string} input - Pasted text or a `?data=` value
   * @returns {Promise<{locator: string, title: string, datasets: ReadonlyArray<Object>,
   *   unlisted: ReadonlyArray<import('./sources/anndata-catalog.js').UnlistedDataset>, defaultDatasetId: string|null}>} -
   *   `unlisted`: a catalog's datasets whose files could not be read
   */
  async connect(input) {
    const owner = this._beginOperation('Opening a link was superseded');
    // The reader worker loads while the link is resolved.
    prewarmAnnDataReaderWorker();
    // What is said about the link (the opening's title, a failure, the
    // console) names it without its access key.
    const shown = this._registry.publicFormOf(input);
    const progress = beginOpening({
      title: shown || 'a link',
      step: 'Finding the file',
      onCancel: () => owner.controller.abort(openingCancelledError(shown)),
    });
    let loaded = null;
    let transfer = null;
    // What a read of the opened data names when its host fails on its own
    // side: the provider the host serves, and the data.
    let opened = null;
    let reading = shown;
    let adopted = false;
    // What the provider opened, whose files' accesses (`sources/access.js`)
    // go with an opening that fails before its reader took it.
    let providerOpening = null;
    try {
      const { provider, locator: asked, publicLocator: askedPublic, opening, keep } = await providerOpeningOf(
        this._registry,
        input,
        owner.controller.signal,
        progress
      );
      providerOpening = opening;
      this._assertOperation(owner, 'Opening a link');
      opened = provider;
      reading = opening.title;
      // A provider may name what it opened canonically once it is open (a
      // OneDrive share link by its drive and item): sessions and `?data=`
      // then record that, and either opens it again in this page.
      const locator = typeof opening.locator === 'string' ? formatLocator(provider, opening.locator) : asked;
      const publicLocator = typeof opening.locator === 'string' ? publicLocatorOf(provider, opening.locator) : askedPublic;
      progress.rename(opening.title);
      transfer = getTransferLog().begin(transferOfOpening(opening));
      loaded = await this._load(opening, owner.controller.signal, progress, provider, keep);
      this._assertOperation(owner, 'Opening a link');
      // Named after what was opened: the dataset, or how many a catalog holds
      // (where it is read from is the entry's own line).
      getTransferLog().rename(
        transfer,
        loaded.datasets.length + loaded.unlisted.length === 1
          ? loaded.datasets[0].name
          : `${formatCountOf(loaded.datasets.length + loaded.unlisted.length, 'dataset')}`
      );

      this._releaseAll();
      if (this._transfer !== null) getTransferLog().finish(this._transfer);
      this._transfer = transfer;
      transfer = null;
      this._locator = locator;
      this._publicLocator = publicLocator;
      this._opening = { ...opening, provider: provider.id };
      this._catalog = loaded.catalog;
      this._annData = loaded.annData;
      this._datasets = loaded.datasets;
      this._unlisted = loaded.unlisted;
      this.datasetId = null;
      this._connected = true;
      this._connectionRevision++;
      loaded = null;
      adopted = true;

      progress.end();
      return {
        locator: publicLocator,
        title: opening.title,
        datasets: this._datasets,
        unlisted: this._unlisted,
        defaultDatasetId: this._defaultDatasetId(),
      };
    } catch (thrown) {
      // Cancel names itself as the reason, whatever the stopped read threw.
      // A read its host did not answer as it should is said by who is at
      // fault (`hostFaultFailure`), named with the provider the host serves,
      // never as Cellucid's failure.
      const error = progress.cancelled ? openingCancelledError(shown) : linkFaultOf(thrown, { provider: opened, reading, shown });
      if (transfer !== null) {
        getTransferLog().finish(transfer, { error });
        transfer = null;
      }
      progress.fail(error);
      // The caller reports the outcome (the Connect control, startup, a
      // session reopening its dataset), as for every other source. Only a
      // request that got no answer is a network failure; anything else (a
      // reader refusing what it read, a programming error whose message
      // names "network") keeps its own message.
      throw linkFailureOf(error, shown);
    } finally {
      loaded?.annData?.source.clear();
      loaded?.catalog?.close();
      if (!adopted && providerOpening !== null) releaseSourceAccessesOf(sourcesOfOpening(providerOpening));
      this._finishOperation(owner, { failed: !adopted });
    }
  }

  /** Release the open file and every dataset a catalog opened. @private */
  _releaseAll() {
    const annData = this._annData;
    this._annData = null;
    annData?.source.clear();
    this._catalog?.close();
    this._catalog = null;
  }

  disconnect() {
    this._cleanup();
  }

  /** @private */
  _cleanup() {
    this._operationRevision += 1;
    cancel(this._pendingController, 'closed', 'The link was closed.');
    this._pendingController = null;
    this._releaseAll();
    if (this._transfer !== null) getTransferLog().finish(this._transfer);
    this._transfer = null;
    this._locator = null;
    this._publicLocator = null;
    this._opening = null;
    this._datasets = null;
    this._unlisted = [];
    this.datasetId = null;
    this._connected = false;
    this._connectionRevision++;
  }

  async listDatasets() {
    return this._connected ? this._datasets ?? [] : [];
  }

  /** The datasets of a linked catalog whose files could not be read to list them, each with why. */
  unlistedDatasets() {
    return this._unlisted;
  }

  /** Whether the open link holds this dataset, listed or not (`unlistedDatasets`). */
  async hasDataset(datasetId) {
    return this._connected && this._holds(datasetId);
  }

  /**
   * The dataset the open link opens on: its one dataset, or the one its catalog names; null where a catalog of
   * several names none.
   * @private
   */
  _defaultDatasetId() {
    return this._catalog !== null ? this._catalog.defaultDatasetId : this._datasets?.[0]?.id ?? null;
  }

  /** @private */
  _holds(datasetId) {
    return this._catalog !== null ? this._catalog.has(datasetId) : (this._datasets ?? []).some(d => d.id === datasetId);
  }

  /** @private */
  _requireConnected() {
    if (!this._connected) {
      throw new DataSourceError(
        'No link is open',
        'link-none-open',
        this.type
      );
    }
  }

  /**
   * One dataset's identity; a catalog's dataset is opened (once) to build it.
   * @param {string} datasetId
   * @returns {Promise<DatasetMetadata>}
   */
  async getMetadata(datasetId, { signal = null } = {}) {
    this._requireConnected();
    if (!this._holds(datasetId)) {
      throw datasetGoneFailure(`${this._publicLocator} holds`, 'link-no-such-dataset', this.type, datasetId);
    }
    if (this._catalog !== null) return (await this._catalog.open(datasetId, signal)).metadata;
    return this._annData.metadata;
  }

  /**
   * The AnnData source one dataset is read from, or null when it is not open.
   * @param {string} datasetId
   * @returns {Object|null}
   */
  getAnnDataSource(datasetId) {
    if (this._annData !== null) return this._annData.source;
    return this._catalog?.openedSource(datasetId) ?? null;
  }

  /**
   * The base URL of one open dataset: the anndata:// URL of its file.
   * @param {string} datasetId
   * @returns {string}
   */
  getBaseUrl(datasetId) {
    this._requireConnected();
    const source = this.getAnnDataSource(datasetId);
    if (source === null) {
      throw new DataSourceError(
        `Dataset '${datasetId}' is not open; its metadata is read first`,
        'link-dataset-not-open',
        this.type,
        { datasetId }
      );
    }
    const baseUrl = source.getBaseUrl(datasetId);
    this.datasetId = datasetId;
    return baseUrl;
  }

  /**
   * The default view the linked catalog names for one dataset, as the sample
   * catalog does; null for a single file or store, and for a dataset with
   * none.
   *
   * @param {string} datasetId
   * @returns {{sessionUrl: string, sessionBytes: number, sessionSha256: string}|null}
   */
  getStateDescriptor(datasetId) {
    if (!this._connected || this._catalog === null || !this._catalog.has(datasetId)) return null;
    const session = this._catalog.sessionOf(datasetId);
    return session === null
      ? null
      : { sessionUrl: session.url, sessionBytes: session.bytes, sessionSha256: session.sha256 };
  }

  /**
   * Release every dataset a catalog opened but `needed`. The link stays open:
   * choosing one of them opens it again.
   * @param {ReadonlySet<string>} needed - Dataset ids
   */
  releaseExcept(needed) {
    this._catalog?.releaseExcept(needed);
  }

  /**
   * What the open link is read by, with any access key it carries: for the
   * page address alone (`url-state.js`), so a reload opens the same file.
   * Everything else is given `getConnectionInfo().locator`, its public form.
   *
   * @returns {string|null}
   */
  getAddressLocator() {
    return this._locator;
  }

  getConnectionInfo() {
    return {
      connected: this._connected,
      inputPath: this._publicLocator,
      locator: this._publicLocator,
      provider: this._opening?.provider ?? null,
      title: this._opening?.title ?? null,
      baseUrl: this._catalog?.baseUrl ?? null,
      // Every dataset it holds, listed or not: an address of one of several names it (`url-state.js`).
      datasetsCount: (this._datasets?.length ?? 0) + this._unlisted.length,
      defaultDatasetId: this._defaultDatasetId(),
    };
  }

  /**
   * Read again the datasets of a linked catalog that could not be listed, and
   * those alone, because the person asked. Anything else a link lists was
   * read when it was opened, and its files are read in place on demand.
   */
  async refresh() {
    if (!this._connected || this._catalog === null || this._unlisted.length === 0) return;
    const catalog = this._catalog;
    const owner = this._beginOperation('Link refresh was superseded');
    let refreshed = false;
    try {
      const listing = await catalog.describe(owner.controller.signal);
      this._assertOperation(owner, 'Link refresh');
      if (this._catalog !== catalog) throw cancelled('superseded', 'The link changed during refresh.');
      this._datasets = requireListed(listing);
      this._unlisted = listing.unlisted;
      refreshed = true;
    } finally {
      this._finishOperation(owner, { failed: !refreshed });
    }
  }

  /**
   * Cancel transient catalog work; the adopted link and the AnnData reader's
   * own caches stay (the reader drops its caches through
   * `getAnnDataSource()`).
   */
  clearCaches() {
    this._operationRevision += 1;
    cancel(this._pendingController, 'released', 'The link\'s connect or refresh was superseded: its caches were cleared.');
    this._pendingController = null;
    this._annData?.source.clearCaches?.();
  }
}

/** @returns {LinkDataSource} */
export function createLinkDataSource() {
  return new LinkDataSource();
}

/**
 * What a link opens without a probe of its own (a Zarr store folder, a
 * dataset catalog) whose first read got no answer a page may read, said as a
 * file's probe says it: on a bare web address, whether its host does not let
 * other websites read it, cannot be reached or refuses this network for now
 * (`unreadableAtHost`); on a provider's host, which lets other websites read
 * it, `unansweredProviderError`. Any other failure as it is. The byte
 * layer's failure may come wrapped (`fetchJson`'s `details.cause`).
 */
async function unreadableAtLinkError(provider, { url, name, format, nextStep }, error, signal) {
  if (isCancellation(error)) return error;
  const unanswered = isUnanswered(error) ? error : isUnanswered(error?.details?.cause) ? error.details.cause : null;
  if (unanswered === null) return error;
  if (provider !== null && provider.id !== 'url') return unansweredProviderError(provider, unanswered, text => text);
  const at = URL.canParse(unanswered.details?.url ?? '') ? unanswered.details.url : url;
  return unreadableAtHost({ url: at, name, format, error: unanswered, signal, nextStep });
}

/**
 * A provider's request that got no answer a page may read, written for the
 * person: the provider's host lets other websites read it (that is why it is
 * a provider), so it is not CORS. Asked again once already (`withRetries`):
 * the person decides when to try again.
 */
function unansweredProviderError(provider, error, shown) {
  // The host the request went to (`details.host`; `details.url` may be a
  // request's label, `api-request.js`).
  let host = typeof error.details?.host === 'string' ? error.details.host : null;
  if (host === null && URL.canParse(error.details?.url ?? '')) host = new URL(error.details.url).host;
  if (!realmHosts.online() || (host !== null && realmHosts.connectionDown(`https://${host}/`))) {
    return hostFaultFailure({
      kind: !realmHosts.online() ? 'offline' : 'connection',
      host: host ?? provider.label,
      what: 'it',
      service: provider.label,
    }, { request: shown(error.message) });
  }
  const where = host === null ? provider.label : `${provider.label} (${host})`;
  return new DataSourceError(
    `${where} is not answering this site: no answer arrived. ${provider.label} lets other websites read it, so this ` +
    `is a problem on ${provider.label}'s side (an outage, or a block of this network for a while after many ` +
    'requests from it) or this computer\'s connection, not the link or Cellucid. Try again later.',
    'link-host-silent',
    'link',
    { explained: true, host, request: shown(error.message) }
  );
}

/**
 * A host fault met while opening a provider's link, as said of that
 * provider: named with it ("NCBI GEO (ftp.ncbi.nlm.nih.gov)"; a bare web
 * address is its own host), and a refusal (401, 403) of a provider whose
 * every file is public (`capabilities.public`: GEO, the CELLxGENE Census) is
 * that host refusing this network for now (`refusing`), never the link's
 * permissions: NCBI has answered 403 for its files during an outage.
 *
 * @param {Object|null} provider
 * @param {Object} fault - `hostFaultOf`'s fields with `what`
 * @returns {Object}
 */
function providerFault(provider, fault) {
  const named = provider !== null && provider.id !== 'url';
  return {
    ...fault,
    service: fault.service ?? (named ? provider.label : null),
    kind: fault.kind === 'refused' && provider?.capabilities.public === true ? 'refusing' : fault.kind,
  };
}
