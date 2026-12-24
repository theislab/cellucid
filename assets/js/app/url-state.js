/**
 * URL State Management for Cellucid
 *
 * Keeps browser URL in sync with active data source.
 * Uses history.replaceState() for smooth updates without reload.
 *
 * URL Format:
 * - ?source=local-demo&dataset=suo  → Sample dataset (the source is explicit:
 *                                     on a page served by the Python server a
 *                                     bare `dataset` names a server dataset)
 * - ?remote=http://localhost:8765&dataset=served
 *                                   → Remote server dataset
 * - ?data=<locator>[&dataset=atlas] → A dataset opened from a link: a
 *                                     GitHub repository (gh:owner/repo/path),
 *                                     CELLxGENE (cellxgene:<id>), GEO
 *                                     (geo:GSE…), or any web address.
 *                                     `dataset` picks one entry of a link
 *                                     that holds several.
 * - &cells=10%&sample=blocks&seed=0 → The subsample the dataset is open with,
 *                                     when one was chosen (`subsample-url.js`);
 *                                     never one fitted to the device
 * - &session=<locator>              → The session file shown on it, somebody's
 *                                     behind an address, while it is shown as
 *                                     it came (`holdUrlSession`). Alone, it
 *                                     names its dataset itself.
 * - ?annotations=owner/repo[@branch]→ Community annotation repo (votes/suggestions)
 * - (no params)                     → Local file or empty state
 */

import { validateDatasetId } from '../data/data-source.js';
import { validateRemoteServerUrl } from '../data/remote-source.js';
import { SUBSAMPLE_URL_PARAMETERS, linkedSubsampleSpec, subsampleUrlEntries } from './subsample-url.js';
import { getProviderRegistry } from '../data/sources/registry.js';
import { linkLeavesOutParts } from '../formats/io/link-text.js';
import { ContractError } from '../utils/errors.js';

let latestPublicationGeneration = 0;

/** The linked session the address goes on naming while the dataset it opens is published (`holdUrlSession`). @type {string|null} */
let heldSession = null;
/** The subsample the dataset under a linked session is open with: the session says it while the address names one. @type {Array<[string, string]>} */
let sessionCells = [];

/**
 * Prepare URL publication from the exact source instance whose dataset is
 * being staged. A not-yet-registered Remote/link connection candidate can
 * therefore publish one atomic source+dataset URL only if its runtime also
 * succeeds.
 *
 * @param {{
 *   datasetId: string,
 *   source: Object,
 *   sourceType: 'local-demo'|'remote'|'link'|'local-user'|'jupyter'
 * }} selection
 * @returns {Readonly<{commit: () => string, rollback: () => string}>}
 */
export function prepareUrlForDatasetSelection(selection) {
  const record = requirePlainDataRecord(
    selection,
    ['datasetId', 'source', 'sourceType'],
    'Dataset selection URL state'
  );
  validateDatasetId(
    record.datasetId,
    'Dataset selection URL state datasetId'
  );
  if (
    record.source === null ||
    typeof record.source !== 'object' ||
    typeof record.source.getType !== 'function' ||
    record.source.getType() !== record.sourceType
  ) {
    throw new ContractError('url-source-type',
      'Dataset selection URL source must own the exact sourceType.'
    );
  }
  const subsample = chosenSubsampleEntries(record.source, record.datasetId);
  if (record.sourceType === 'local-demo') {
    return prepareUrlForDataSource('local-demo', {
      datasetId: record.datasetId
    }, subsample);
  }
  if (record.sourceType === 'remote') {
    if (typeof record.source.getConnectionInfo !== 'function') {
      throw new ContractError('url-source-connection-reader',
        'Remote dataset URL source must implement getConnectionInfo().'
      );
    }
    const connection = record.source.getConnectionInfo();
    if (connection === null || typeof connection !== 'object') {
      throw new ContractError('url-source-connection',
        'Remote dataset URL source must publish connection information.'
      );
    }
    return prepareUrlForDataSource('remote', {
      datasetId: record.datasetId,
      serverUrl: connection.url
    }, subsample);
  }
  if (record.sourceType === 'link') {
    if (
      typeof record.source.getConnectionInfo !== 'function' ||
      typeof record.source.getAddressLocator !== 'function'
    ) {
      throw new ContractError('url-link-source-readers',
        'Link dataset URL source must implement getConnectionInfo() and getAddressLocator().'
      );
    }
    const connection = record.source.getConnectionInfo();
    if (connection === null || typeof connection !== 'object') {
      throw new ContractError('url-source-connection',
        'Link dataset URL source must publish connection information.'
      );
    }
    // The page address is the one place a link keeps the access key it was
    // opened with (`formats/io/link-credentials.js`): a reload reads the
    // same file. Share links, sessions and everything else take its public
    // form.
    return prepareUrlForDataSource('link', {
      datasetId: connection.datasetsCount > 1 ? record.datasetId : null,
      locator: record.source.getAddressLocator()
    }, subsample);
  }
  if (
    record.sourceType === 'local-user' ||
    record.sourceType === 'jupyter'
  ) {
    return prepareUrlForDataSource(record.sourceType, {});
  }
  throw Object.assign(new RangeError(
    'Dataset selection URL source has an unknown sourceType.'
  ), { code: 'url-source-type-unknown' });
}

/**
 * The parameters of the subsample a staged dataset was opened with, when
 * one was chosen (in the Session panel or by a link); none for every cell
 * or a subsample fitted to the device.
 */
function chosenSubsampleEntries(source, datasetId) {
  const annData = typeof source.getAnnDataSource === 'function' ? source.getAnnDataSource(datasetId) : null;
  // Only a specification a link reproduces exactly (`linkedSubsampleSpec`).
  const spec = linkedSubsampleSpec(annData?.getCellSubset?.() ?? null);
  return spec === null ? [] : subsampleUrlEntries(spec);
}

/**
 * Validate one complete URL-state publication before dataset I/O begins.
 * The returned owner commits all data-source parameters in one replaceState
 * call and can restore the exact prior URL if final dataset publication stops.
 *
 * @param {'local-demo'|'remote'|'link'|'local-user'|'jupyter'|null} sourceType
 * @param {Object} sourceInfo
 * @param {Array<[string, string]>} [subsampleEntries] - The subsample the
 *   dataset is open with (`subsample-url.js`), for a source the address names
 * @returns {Readonly<{
 *   commit: () => string,
 *   rollback: () => string
 * }>}
 */
export function prepareUrlForDataSource(sourceType, sourceInfo, subsampleEntries = []) {
  const sourceState = requireUrlSourceState(sourceType, sourceInfo);
  const cells = sourceState.entries.length > 0 ? subsampleEntries : [];
  const browser = requireBrowserHistoryOwner();
  let publicationState = 'prepared';
  let publicationGeneration = null;
  let priorHref = null;
  let publishedHref = null;

  return Object.freeze({
    commit() {
      if (publicationState !== 'prepared') {
        throw Object.assign(new Error('URL data-source publication was already committed.'), { code: 'url-publication-committed' });
      }
      if (globalThis.window !== browser) {
        throw Object.assign(new Error(
          'URL data-source publication browser owner changed before commit.'
        ), { code: 'url-publication-owner-changed' });
      }
      const nextUrl = new URL(browser.location.href);
      // `anndata` is the Python AnnData server's startup instruction for its
      // own origin; it describes the source being replaced, so it goes too.
      for (const name of [...DATA_SOURCE_URL_PARAMETERS, ...SUBSAMPLE_URL_PARAMETERS]) {
        nextUrl.searchParams.delete(name);
      }
      // Another dataset than the session's takes the session out of the address; the session's own cells are the session's to say.
      if (heldSession === null) nextUrl.searchParams.delete(SESSION_URL_PARAMETER);
      sessionCells = heldSession === null ? [] : cells;
      for (const [name, value] of [...sourceState.entries, ...(heldSession === null ? cells : [])]) {
        nextUrl.searchParams.set(name, value);
      }

      const ownedPriorHref = browser.location.href;
      const nextHref = nextUrl.toString();
      browser.history.replaceState(null, '', nextHref);
      priorHref = ownedPriorHref;
      publishedHref = nextHref;
      publicationGeneration = ++latestPublicationGeneration;
      publicationState = 'committed';
      return nextHref;
    },
    rollback() {
      if (publicationState === 'prepared') {
        throw Object.assign(new Error(
          'URL data-source publication cannot be restored before commit.'
        ), { code: 'url-publication-not-committed' });
      }
      if (publicationState === 'restored') {
        throw Object.assign(new Error(
          'URL data-source publication was already restored.'
        ), { code: 'url-publication-restored' });
      }
      if (globalThis.window !== browser) {
        throw Object.assign(new Error(
          'URL data-source publication browser owner changed before restore.'
        ), { code: 'url-publication-owner-changed' });
      }
      if (publicationGeneration !== latestPublicationGeneration) {
        throw Object.assign(new Error(
          'URL data-source publication was superseded by a newer generation.'
        ), { code: 'url-publication-superseded' });
      }
      if (browser.location.href !== publishedHref) {
        throw Object.assign(new Error(
          'URL changed after data-source publication and cannot be restored atomically.'
        ), { code: 'url-publication-url-changed' });
      }
      browser.history.replaceState(null, '', priorHref);
      latestPublicationGeneration++;
      publicationState = 'restored';
      return priorHref;
    }
  });
}

/** The session file a link opens (`?session=`), an address as `data` takes one. */
export const SESSION_URL_PARAMETER = 'session';

/**
 * Name the session file `locator` in the page's address, with any access key
 * it carries, as `data` keeps its own: a reload opens it again. It stays
 * while its dataset opens; once `settled` is called, a dataset opened in its
 * place takes it out. No state is written there: what the person does to it
 * takes it out too (`clearUrlSession`).
 *
 * @param {string} locator
 * @returns {() => void} `settled`
 */
export function holdUrlSession(locator) {
  heldSession = locator;
  const url = new URL(window.location.href);
  url.searchParams.set(SESSION_URL_PARAMETER, locator);
  window.history.replaceState(window.history.state, '', url);
  return () => {
    if (heldSession === locator) heldSession = null;
  };
}

/** Take the linked session out of the page's address: what is shown is no longer the file as it came. */
export function clearUrlSession() {
  heldSession = null;
  const url = new URL(window.location.href);
  if (!url.searchParams.has(SESSION_URL_PARAMETER)) return;
  url.searchParams.delete(SESSION_URL_PARAMETER);
  for (const [name, value] of sessionCells) url.searchParams.set(name, value);
  window.history.replaceState(window.history.state, '', url);
}

const URL_FREE_SOURCE_TYPES = new Set(['local-user', 'jupyter']);
const DATA_SOURCE_URL_PARAMETERS = Object.freeze([
  'dataset',
  'source',
  'remote',
  'data',
  'anndata'
]);

/**
 * The data-source parameters of a page URL, and nothing else: what a shared
 * link needs to reopen the same dataset, with the same subsample when one
 * was chosen. Display parameters and the
 * annotation repository are left out, and so is whatever grants access to
 * the data: `data` is the link's public form
 * (`formats/io/link-credentials.js`; a `remote` server address never
 * carries credentials, `validateRemoteServerUrl`). The page address alone
 * keeps a link's access key. A linked session is none of them
 * (`sharedSessionOf`); the cells it opened are.
 *
 * @param {string} href
 * @returns {URLSearchParams}
 */
export function readDataSourceUrlParameters(href) {
  const source = new URL(href).searchParams;
  const out = new URLSearchParams();
  for (const name of [...DATA_SOURCE_URL_PARAMETERS, ...SUBSAMPLE_URL_PARAMETERS]) {
    const value = source.get(name);
    if (value === null) continue;
    out.set(name, name === 'data' ? getProviderRegistry().publicFormOf(value) : value);
  }
  if (source.has(SESSION_URL_PARAMETER)) for (const [name, value] of sessionCells) out.set(name, value);
  return out;
}

/**
 * A link to this page that opens its dataset with an annotation repository:
 * what names the dataset (`readDataSourceUrlParameters`: no access key), the
 * sample catalog that lists it, and the repository.
 *
 * @param {string} href - The page's address
 * @param {string} ownerRepo - "owner/repo" or "owner/repo@branch"
 * @returns {string}
 */
export function annotationShareLink(href, ownerRepo) {
  const { origin, pathname, searchParams } = new URL(href);
  const params = readDataSourceUrlParameters(href);
  const catalog = searchParams.get('sampleCatalog');
  if (catalog !== null) params.set('sampleCatalog', catalog);
  params.set('annotations', ownerRepo.trim());
  return `${origin}${pathname}?${params}`;
}

/**
 * The linked session shown as it came, in public form, for a link that opens
 * it too; null where the address names none.
 *
 * @param {string} href
 * @returns {string|null}
 */
export function sharedSessionOf(href) {
  const session = new URL(href).searchParams.get(SESSION_URL_PARAMETER);
  return session === null ? null : getProviderRegistry().publicFormOf(session);
}

/**
 * Whether the page address's data link (or, `name`, its session's) holds more than its public form: an
 * access key, a signature or another parameter that is left out of whatever
 * is shared (`readDataSourceUrlParameters`).
 *
 * @param {string} href
 * @param {'data'|'session'} [name]
 * @returns {boolean}
 */
export function dataLinkLeavesOutAccess(href, name = 'data') {
  const link = new URL(href).searchParams.get(name);
  if (link === null) return false;
  try {
    const { locator, publicLocator } = getProviderRegistry().resolve(link);
    return locator !== publicLocator;
  } catch {
    return linkLeavesOutParts(link.trim());
  }
}

function requirePlainDataRecord(value, expectedKeys, label) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new ContractError('url-record-object', `${label} must be a plain object.`);
  }

  const ownKeys = Reflect.ownKeys(value);
  if (
    ownKeys.length !== expectedKeys.length ||
    ownKeys.some(
      key => typeof key !== 'string' || !expectedKeys.includes(key)
    )
  ) {
    throw new ContractError('url-record-keys',
      `${label} must contain exactly: ${expectedKeys.join(', ')}.`
    );
  }

  for (const key of expectedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      descriptor.enumerable !== true ||
      !Object.hasOwn(descriptor, 'value')
    ) {
      throw new ContractError('url-record-field', `${label}.${key} must be an enumerable data field.`);
    }
  }

  return value;
}

function requireExactString(value, label) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.trim() !== value
  ) {
    throw new ContractError('url-record-text', `${label} must be a non-empty, unpadded string.`);
  }
  return value;
}

function requireUrlSourceState(sourceType, sourceInfo) {
  if (sourceType === null) {
    requirePlainDataRecord(sourceInfo, [], 'Empty dataset URL state');
    return { entries: [] };
  }
  if (sourceType === 'local-demo') {
    const record = requirePlainDataRecord(
      sourceInfo,
      ['datasetId'],
      'Local demo URL state'
    );
    return {
      entries: [
        ['source', 'local-demo'],
        [
          'dataset',
          validateDatasetId(
            record.datasetId,
            'Local demo URL state datasetId'
          )
        ]
      ]
    };
  }
  if (sourceType === 'remote') {
    const record = requirePlainDataRecord(
      sourceInfo,
      ['datasetId', 'serverUrl'],
      'Remote URL state'
    );
    return {
      entries: [
        ['remote', validateRemoteServerUrl(record.serverUrl)],
        [
          'dataset',
          validateDatasetId(
            record.datasetId,
            'Remote URL state datasetId'
          )
        ]
      ]
    };
  }
  if (sourceType === 'link') {
    const record = requirePlainDataRecord(
      sourceInfo,
      ['datasetId', 'locator'],
      'Link URL state'
    );
    const entries = [
      ['data', requireExactString(record.locator, 'Link URL state locator')]
    ];
    if (record.datasetId !== null) {
      entries.push([
        'dataset',
        validateDatasetId(record.datasetId, 'Link URL state datasetId')
      ]);
    }
    return { entries };
  }
  if (URL_FREE_SOURCE_TYPES.has(sourceType)) {
    requirePlainDataRecord(
      sourceInfo,
      [],
      `${sourceType} URL state`
    );
    return { entries: [] };
  }
  throw Object.assign(new RangeError('Unknown URL data source type.'), { code: 'url-source-type-unknown' });
}

function requireBrowserHistoryOwner() {
  if (
    typeof window !== 'object' ||
    window === null ||
    typeof window.location !== 'object' ||
    window.location === null ||
    typeof window.location.href !== 'string' ||
    window.location.href.length === 0 ||
    typeof window.history !== 'object' ||
    window.history === null ||
    typeof window.history.replaceState !== 'function'
  ) {
    throw new ContractError('url-browser-owner',
      'URL state requires a browser location and history owner.'
    );
  }
  return window;
}

/**
 * Set or clear the community annotation repo param.
 * Token is never stored in the URL.
 *
 * @param {string|null} ownerRepo - "owner/repo" or "owner/repo@branch" or null to clear
 */
export function setUrlAnnotationRepo(ownerRepo) {
  const url = new URL(window.location.href);
  const value = String(ownerRepo ?? '').trim();
  if (value) url.searchParams.set('annotations', value);
  else url.searchParams.delete('annotations');
  history.replaceState(null, '', url.toString());
}

export function getUrlAnnotationRepo() {
  try {
    const params = new URLSearchParams(window.location.search);
    const value = params.get('annotations');
    return value ? String(value).trim() : null;
  } catch {
    return null;
  }
}
