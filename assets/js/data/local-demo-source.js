/**
 * LocalDemoDataSource - the Sample dataset list: the dataset catalog the page
 * names (`DATA_CONFIG.SAMPLE_CATALOG_URL`, from the `cellucid-sample-catalog`
 * meta element or one `sampleCatalog` query field), read by
 * `sources/anndata-catalog.js`.
 *
 * In production the catalog is the `cellucid-datasets` site: a folder of
 * AnnData files with its `datasets.json`.
 */

import {
  DataSourceError,
  datasetGoneFailure,
  explainedFailure,
  resolveUrl,
} from './data-source.js';
import { DATA_CONFIG } from './sample-catalog-config.js';
import { CATALOG_FILENAME } from './input-formats.js';
import { AnnDataCatalog, fetchAnnDataCatalog } from './sources/anndata-catalog.js';
import { cancel, cancelled } from '../utils/abort.js';
import { ContractError } from '../utils/errors.js';

/**
 * @typedef {import('./data-source.js').DatasetMetadata} DatasetMetadata
 * @typedef {import('./data-source.js').DatasetSummary} DatasetSummary
 */

/** What the dataset panel names the source of a sample that names none. */
const SAMPLE_SOURCE_NAME = 'Cellucid sample datasets';

export class LocalDemoDataSource {
  /**
   * @param {string|null} [baseUrl] - The catalog folder URL
   * @param {Error|null} [configurationError] - Parsed startup configuration failure
   */
  constructor(
    baseUrl = DATA_CONFIG.SAMPLE_CATALOG_URL,
    configurationError = DATA_CONFIG.SAMPLE_CATALOG_CONFIGURATION_ERROR
  ) {
    if (
      baseUrl !== null &&
      (
        typeof baseUrl !== 'string' ||
        baseUrl.length === 0 ||
        baseUrl !== baseUrl.trim() ||
        !baseUrl.endsWith('/') ||
        new URL(baseUrl).href !== baseUrl
      )
    ) {
      throw new ContractError('demo-base-url',
        'LocalDemoDataSource baseUrl must be one exact absolute folder URL or null.'
      );
    }
    if (
      configurationError !== null &&
      !(configurationError instanceof Error)
    ) {
      throw new ContractError('demo-configuration-error',
        'LocalDemoDataSource configurationError must be an Error or null.'
      );
    }
    this.baseUrl = baseUrl;
    this.configurationError = configurationError;
    this.catalogUrl = this.baseUrl === null
      ? null
      : resolveUrl(this.baseUrl, CATALOG_FILENAME);
    this.type = 'local-demo';

    /** @type {AnnDataCatalog|null} */
    this._catalog = null;
    /**
     * The catalogs a refresh replaced that still hold a dataset, open or
     * opening, newest first (`refresh`).
     * @type {AnnDataCatalog[]}
     */
    this._retired = [];
    this._catalogError = null;
    this._catalogRevision = 0;
    this._catalogController = new AbortController();
    this._catalogInFlight = null;
    /**
     * Whether the catalog is read again because the person asked
     * (`refresh()`): their retry is one request, never a schedule of
     * requests behind the failure they are looking at.
     */
    this._askOnce = false;

    /** @type {string|null} Dataset whose base URL was handed out last */
    this.datasetId = null;
  }

  _captureCatalogGeneration() {
    return {
      controller: this._catalogController,
      revision: this._catalogRevision,
    };
  }

  _assertCatalogGeneration(owner) {
    if (
      owner.controller.signal.aborted ||
      owner.controller !== this._catalogController ||
      owner.revision !== this._catalogRevision
    ) {
      throw cancelled('superseded', 'Sample catalog generation was superseded.');
    }
  }

  getType() {
    return this.type;
  }

  /**
   * Whether the page names a sample catalog that loads.
   * @returns {Promise<boolean>}
   */
  async isAvailable() {
    if (this.catalogUrl === null && this.configurationError === null) {
      return false;
    }
    await this._loadCatalog();
    return true;
  }

  /**
   * Load `datasets.json` once per catalog generation. One that did not load
   * is not asked for again, whoever asks: only a person's retry does
   * (`refresh`).
   * @returns {Promise<AnnDataCatalog>}
   * @private
   */
  async _loadCatalog(owner = this._captureCatalogGeneration()) {
    this._assertCatalogGeneration(owner);
    if (this.configurationError !== null) {
      // The link's `sampleCatalog` is said as the link's, settled;
      // the page's own meta element is a deployment's error.
      const sentence = this.configurationError.sentence;
      throw typeof sentence === 'string'
        ? explainedFailure(sentence, 'sample-catalog-link-form', this.type, {
          cause: this.configurationError,
          parameter: this.configurationError.parameter,
        })
        : new DataSourceError(
          this.configurationError.message,
          'sample-catalog-misconfigured',
          this.type,
          { cause: this.configurationError }
        );
    }
    if (this.baseUrl === null) {
      throw new DataSourceError(
        'Sample datasets are not configured. Set exactly one ?sampleCatalog=https://host/folder/ ' +
        'query field or one cellucid-sample-catalog meta element.',
        'sample-catalog-unset',
        this.type,
        { hint: 'configure cellucid-sample-catalog' }
      );
    }
    if (this._catalog !== null) return this._catalog;
    if (this._catalogError !== null) throw this._catalogError;
    const current = this._catalogInFlight;
    if (current?.controller === owner.controller && current.revision === owner.revision) {
      return current.promise;
    }
    const promise = (async () => {
      let catalog;
      try {
        catalog = await fetchAnnDataCatalog(
          this.baseUrl,
          this.type,
          owner.controller.signal,
          { askOnce: this._askOnce }
        );
      } catch (error) {
        this._assertCatalogGeneration(owner);
        this._catalogError = error;
        throw error;
      }
      this._assertCatalogGeneration(owner);
      this._catalog = new AnnDataCatalog({
        baseUrl: this.baseUrl,
        catalog,
        sourceType: this.type,
        sourceName: SAMPLE_SOURCE_NAME,
      });
      return this._catalog;
    })();
    const inFlight = { controller: owner.controller, revision: owner.revision, promise };
    this._catalogInFlight = inFlight;
    try {
      return await promise;
    } finally {
      if (this._catalogInFlight === inFlight) this._catalogInFlight = null;
    }
  }

  /**
   * What the Sample dataset list shows: every dataset as `datasets.json`
   * lists it (`AnnDataCatalog.entries`). No sample's file is read for it.
   * @returns {Promise<ReadonlyArray<DatasetSummary>>}
   */
  async listDatasets() {
    return (await this._loadCatalog()).entries();
  }

  /**
   * The dataset the catalog opens on (`AnnDataCatalog.defaultDatasetId`), or null.
   * @returns {Promise<string|null>}
   */
  async getDefaultDatasetId() {
    return (await this._loadCatalog()).defaultDatasetId;
  }

  /**
   * One dataset's identity: its file is opened (once) to build it.
   * @param {string} datasetId
   * @param {{signal?: AbortSignal|null}} [options] - `signal`: the caller's
   *   reason to want it (`AnnDataCatalog.open`)
   * @returns {Promise<DatasetMetadata>}
   */
  async getMetadata(datasetId, { signal = null } = {}) {
    const catalog = await this._loadCatalog();
    if (!catalog.has(datasetId)) {
      throw datasetGoneFailure('The samples hold', 'sample-no-such-dataset', this.type, datasetId);
    }
    return (await catalog.open(datasetId, signal)).metadata;
  }

  /**
   * What the reader opens for one sample (`AnnDataCatalog.readerSourceOf`):
   * a reference a computation reads beside the shown dataset opens a sample
   * from the same catalog generation the list shows.
   *
   * @param {string} datasetId
   * @param {{signal?: AbortSignal|null, opening?: Object|null,
   *   counting?: import('./anndata-reader-client.js').TransferCounting|null}} [options] - As
   *   `AnnDataCatalog.readerSourceOf`
   * @returns {Promise<import('./anndata-reader-client.js').ReaderSource>}
   */
  async readerSourceOf(datasetId, { signal = null, opening = null, counting = null } = {}) {
    return (await this._loadCatalog()).readerSourceOf(datasetId, { signal, opening, counting });
  }

  /**
   * @param {string} datasetId
   * @returns {Promise<boolean>}
   */
  async hasDataset(datasetId) {
    return (await this._loadCatalog()).has(datasetId);
  }

  /** @private */
  _openedSource(datasetId) {
    return [this._catalog, ...this._retired]
      .map(catalog => catalog?.openedSource(datasetId) ?? null)
      .find(source => source !== null) ?? null;
  }

  /**
   * The base URL of one opened dataset: its anndata:// URL.
   * @param {string} datasetId
   * @returns {string}
   */
  getBaseUrl(datasetId) {
    const source = this._openedSource(datasetId);
    if (source === null) {
      throw new DataSourceError(
        `Sample dataset '${datasetId}' is not open; its metadata is read first`,
        'sample-dataset-not-open',
        this.type,
        { datasetId }
      );
    }
    this.datasetId = datasetId;
    return source.getBaseUrl(datasetId);
  }

  /**
   * The AnnData source one opened dataset is read from (`anndata-provider.js`).
   * @param {string} datasetId
   * @returns {Object|null}
   */
  getAnnDataSource(datasetId) {
    return this._openedSource(datasetId);
  }

  /**
   * The default view the catalog names for one dataset, or null.
   * @param {string} datasetId
   * @returns {{sessionUrl: string, sessionBytes: number, sessionSha256: string}|null}
   */
  getStateDescriptor(datasetId) {
    if (this._catalog === null || !this._catalog.has(datasetId)) return null;
    const session = this._catalog.sessionOf(datasetId);
    return session === null
      ? null
      : { sessionUrl: session.url, sessionBytes: session.bytes, sessionSha256: session.sha256 };
  }

  /**
   * Release every dataset open or opening but `needed`, and with its last
   * dataset each catalog a refresh replaced.
   * @param {ReadonlySet<string>} needed - Dataset ids
   */
  releaseExcept(needed) {
    this._catalog?.releaseExcept(needed);
    for (const catalog of this._retired) catalog.releaseExcept(needed);
    this._dropIdleCatalogs();
  }

  /** Close the replaced catalogs that hold no dataset any more. @private */
  _dropIdleCatalogs() {
    this._retired = this._retired.filter(catalog => {
      if (catalog.idle) catalog.close();
      return !catalog.idle;
    });
  }

  /**
   * Ask for the catalog again, because the person asked, as one new
   * generation. The datasets already open or opening stay with the catalog
   * that opened them until they are released.
   */
  refresh() {
    this._askOnce = true;
    const previousController = this._catalogController;
    this._catalogController = new AbortController();
    this._catalogRevision += 1;
    cancel(previousController, 'superseded', 'The sample catalog was refreshed.');
    this._catalogInFlight = null;
    if (this._catalog !== null) this._retired.unshift(this._catalog);
    this._dropIdleCatalogs();
    this._catalog = null;
    this._catalogError = null;
  }

  /** The samples as their host lists them now, as a source of its own: a dataset of it opens beside the one shown from this one. */
  again() {
    const samples = new LocalDemoDataSource(this.baseUrl, this.configurationError);
    samples._askOnce = true;
    return samples;
  }

  /** Another source of the samples took this one's place (`again`): nothing of it is read or listed any more. */
  disconnect() {
    this.releaseExcept(new Set());
    cancel(this._catalogController, 'closed', 'The sample catalog was replaced.');
  }
}

/**
 * A LocalDemoDataSource for the page's sample catalog.
 * @returns {LocalDemoDataSource}
 */
export function createLocalDemoDataSource() {
  return new LocalDemoDataSource(
    DATA_CONFIG.SAMPLE_CATALOG_URL,
    DATA_CONFIG.SAMPLE_CATALOG_CONFIGURATION_ERROR
  );
}
