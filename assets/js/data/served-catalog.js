/**
 * @fileoverview The catalog of a server whose datasets are AnnData stores, as
 * a data source holds it: the entries it declared, what the dataset list
 * shows of each, and the one store that is open. `remote-source.js` (a server
 * a person names) and `viewer-host-source.js` (the notebook or R session the
 * viewer stands in) extend it; how each connects and what it listens to is
 * its own.
 *
 * @module data/served-catalog
 */

import { cancel } from '../utils/abort.js';
import { describeServedAnnData, servedStoreKey } from './served-anndata.js';

/** The part of a data source that is the same for every served catalog. */
export class ServedCatalog {
  /** @param {string} type - The source's type, which errors and sessions name it by */
  constructor(type) {
    this.type = type;
    /**
     * The open AnnData store of the server, read in place by the browser's
     * reader.
     * @type {{key: string, datasetId: string, source: Object, metadata: Object, release: () => void}|null}
     */
    this._annData = null;
    /** @type {string|null} Dataset whose base URL was handed out last */
    this.datasetId = null;
    /** @type {Map<string, Object>} Catalog entries by dataset id */
    this._datasetEntries = new Map();
    /**
     * The metadata of each dataset opened on this connection, with the
     * store it was read from (`servedStoreKey`): it stands only while the
     * server's listing, asked at each opening, names that store.
     * @type {Map<string, {key: string, metadata: import('./data-source.js').DatasetMetadata}>}
     */
    this._datasetCache = new Map();
    /**
     * What the dataset list shows of each served store, by store
     * (`servedStoreKey`): the list is read more than once (startup, then the
     * data controls), and a store the server declares unchanged is described
     * once. Cleared with the connection and on refresh.
     * @type {Map<string, Promise<Object>>}
     */
    this._summaries = new Map();
    /** @type {Map<string, Object>} */
    this._metadataInFlight = new Map();
    this._catalogRevision = 0;
    /** @type {AbortController|null} */
    this._catalogController = null;
  }

  /** @returns {string} */
  getType() {
    return this.type;
  }

  /**
   * The AnnData data source of the served store, once its metadata is loaded.
   * @returns {Object|null}
   */
  getAnnDataSource() {
    return this._annData?.source ?? null;
  }

  /**
   * One served store as the dataset list shows it, described once per store.
   * A failed description is forgotten, so listing again retries it.
   * @protected
   */
  _describeStore(serverUrl, dataset, signal) {
    const key = servedStoreKey(serverUrl, dataset);
    let summary = this._summaries.get(key);
    if (summary === undefined) {
      summary = describeServedAnnData({ serverUrl, dataset, sourceType: this.type, signal });
      this._summaries.set(key, summary);
      summary.catch(() => {
        if (this._summaries.get(key) === summary) this._summaries.delete(key);
      });
    }
    return summary;
  }

  /** @protected */
  _releaseAnnData() {
    const previous = this._annData;
    this._annData = null;
    if (this.datasetId === previous?.datasetId) this.datasetId = null;
    previous?.release();
  }

  /** @protected */
  _beginCatalogGeneration(reason) {
    const previousController = this._catalogController;
    const controller = new AbortController();
    this._catalogController = controller;
    const revision = ++this._catalogRevision;
    cancel(previousController, 'superseded', reason);
    return { controller, revision };
  }

  /** @protected */
  _endCatalogGeneration(reason) {
    const previousController = this._catalogController;
    this._catalogController = null;
    this._catalogRevision += 1;
    this._metadataInFlight = new Map();
    cancel(previousController, 'closed', reason);
  }
}
