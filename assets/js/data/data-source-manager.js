/**
 * DataSourceManager - Central coordinator for data sources and dataset switching
 *
 * Manages:
 * - Registration of data sources (local-demo, local-user, link, remote, jupyter)
 * - Active dataset tracking
 * - Dataset switching with callbacks
 * - State snapshot capture for session serialization and figure export
 */

import {
  DataSourceError,
  validateDatasetId,
  validateDatasetIdentity,
} from './data-source.js';
import { createLocalDemoDataSource } from './local-demo-source.js';
import { createLinkDataSource } from './link-source.js';
import { debug } from '../utils/debug.js';
import { createListenerSet } from '../utils/listener-set.js';
import { requireSignalOrNull } from '../utils/abort.js';
import { ContractError } from '../utils/errors.js';

/** The source types whose datasets come from a dataset catalog, which can
 * name a default view for a dataset (`datasets.json` `session`). */
const PUBLISHED_STATE_SOURCE_TYPES = new Set(['local-demo', 'link']);

const datasetSelectionStages = new WeakMap();
const datasetSelectionPublications = new WeakMap();

function requireExactOptionRecord(value, allowedKeys, label) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new ContractError('source-manager-plain-object', `${label} must be a plain object.`);
  }
  const ownKeys = Reflect.ownKeys(value);
  for (const key of ownKeys) {
    if (typeof key !== 'string' || !allowedKeys.includes(key)) {
      throw new ContractError('source-manager-keys',
        `${label} supports only: ${allowedKeys.join(', ')}.`
      );
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      descriptor === undefined ||
      descriptor.enumerable !== true ||
      !Object.hasOwn(descriptor, 'value')
    ) {
      throw new ContractError('source-manager-data-field',
        `${label}.${key} must be an enumerable own data field.`
      );
    }
  }
  return value;
}

function requireLoadMethod(value, label) {
  if (value === null) return null;
  return validateDatasetId(value, label);
}

function readSourceType(source, label) {
  if (source === null) return null;
  if (
    typeof source !== 'object'
    || typeof source.getType !== 'function'
  ) {
    throw new ContractError('source-get-type', `${label} must implement getType().`);
  }
  const sourceType = source.getType();
  if (
    typeof sourceType !== 'string' ||
    sourceType.length === 0 ||
    sourceType !== sourceType.trim()
  ) {
    throw new ContractError('source-get-type-value',
      `${label} getType() must return a non-empty trimmed string.`
    );
  }
  return sourceType;
}

function requireListener(callback, label) {
  if (typeof callback !== 'function') {
    throw new ContractError('source-manager-function', `${label} must be a function.`);
  }
  return callback;
}

/**
 * @typedef {import('./data-source.js').DatasetMetadata} DatasetMetadata
 */

/**
 * @typedef {Object} SourceListing - What one source lists (`getAllDatasets`)
 * @property {string} sourceType
 * @property {ReadonlyArray<DatasetMetadata>} datasets
 * @property {ReadonlyArray<import('./sources/anndata-catalog.js').UnlistedDataset>} unlisted - The datasets it holds
 *   and could not read
 * @property {Error|null} error - Why it lists nothing
 */

/**
 * @typedef {Object} DataSourceState
 * @property {string|null} sourceType - Type of active data source
 * @property {string|null} datasetId - Active dataset ID
 * @property {string|null} userPath - Path for user directories (for display only)
 */

/**
 * Central manager for data sources
 */
export class DataSourceManager {
  constructor() {
    /** @type {Map<string, Object>} */
    this.sources = new Map();

    /** @type {WeakSet<Object>} The sources whose last listing read everything: a retry asks them nothing (`refreshAll`) */
    this._listedWhole = new WeakSet();

    /** @type {Object|null} */
    this.activeSource = null;

    /** @type {string|null} */
    this.activeDatasetId = null;

    /** @type {string|null} */
    this.activeIdentityId = null;
    // The address the published dataset was loaded from, fixed when the
    // selection commits. It does not ask the source again, so a remote
    // dataset whose connection was lost still names where it came from.
    this.activeBaseUrl = null;

    /** @type {DatasetMetadata|null} */
    this.activeDatasetMetadata = null;

    this._onDatasetChangeCallbacks = createListenerSet('the dataset shown');

    /** @type {boolean} */
    this._initialized = false;

    /** @type {string|null} */
    this.lastLoadMethod = null;

    /** @type {number} */
    this._selectionRevision = 0;
    /**
     * Committed changes of which dataset is shown (a selection, its rollback,
     * None): what a stage is checked against when it commits. Unlike the
     * revision it does not move when the shown dataset grows or is cut in
     * place (`adoptResizedMetadata`): that growth runs until another dataset
     * is published and never invalidates the change that replaces it (were it
     * to, a link opened while a dataset grows would fail "superseded before
     * publication" and the growing dataset would stay).
     * @type {number}
     */
    this._selectionCommits = 0;

    /**
     * The datasets being opened: each staging, from its first read until its
     * stage is committed or given up. With the dataset shown, they are what
     * their sources keep open (`_giveBack`).
     * @type {Set<Readonly<{source: Object, datasetId: string}>>}
     */
    this._openings = new Set();
  }

  /**
   * Register a data source
   * @param {string} type - Source type identifier
   * @param {Object} source - Data source instance
   */
  registerSource(type, source) {
    validateDatasetId(type, 'Registered source type');
    if (source === null || typeof source !== 'object') {
      throw new ContractError('source-registration-object', 'Registered data source must be an object.');
    }
    if (
      this.activeSource !== null &&
      readSourceType(this.activeSource, 'Active data source') === type &&
      this.activeSource !== source
    ) {
      throw Object.assign(new Error(
        `Cannot replace active data source "${type}" before clearing its dataset.`
      ), { code: 'source-replace-active' });
    }
    this.sources.set(type, source);
  }

  /**
   * Unregister a data source
   * @param {string} type - Source type identifier
   */
  unregisterSource(type) {
    validateDatasetId(type, 'Unregistered source type');
    if (
      this.activeSource !== null &&
      readSourceType(this.activeSource, 'Active data source') === type
    ) {
      throw Object.assign(new Error(
        `Cannot unregister active data source "${type}" before clearing its dataset.`
      ), { code: 'source-unregister-active' });
    }
    this.sources.delete(type);
  }

  /**
   * Get a registered data source
   * @param {string} type - Source type identifier
   * @returns {Object|null}
   */
  getSource(type) {
    return this.sources.get(type) || null;
  }

  /**
   * The built-in samples, registered now where the page's start did not (a
   * viewer host's page: `initialize`'s `registerDemoCatalog`). Nothing of
   * the catalog is requested until it is read.
   * @returns {Object}
   */
  sampleSource() {
    if (!this.sources.has('local-demo')) this.registerSource('local-demo', createLocalDemoDataSource());
    return this.sources.get('local-demo');
  }

  /**
   * Register the current built-in sources without selecting a dataset.
   * Dataset loading requires a user selection or an explicit launch parameter.
   *
   * @param {Object} [options]
   * @param {boolean} [options.registerDemoCatalog=true]
   * @returns {Promise<void>}
   */
  async initialize(options = {}) {
    if (this._initialized) return;
    if (
      options === null ||
      typeof options !== 'object' ||
      Array.isArray(options) ||
      Object.getPrototypeOf(options) !== Object.prototype
    ) {
      throw new ContractError('source-manager-plain-object',
        'DataSourceManager initialization options must be a plain object'
      );
    }
    const unsupported = Object.keys(options).filter(
      key => key !== 'registerDemoCatalog'
    );
    if (unsupported.length > 0) {
      throw new ContractError('source-manager-keys',
        `DataSourceManager initialization contains unsupported option(s): ${unsupported.join(', ')}`
      );
    }
    const registerDemoCatalog = Object.hasOwn(
      options,
      'registerDemoCatalog'
    )
      ? options.registerDemoCatalog
      : true;
    if (typeof registerDemoCatalog !== 'boolean') {
      throw new ContractError('source-manager-demo-catalog-boolean',
        'DataSourceManager registerDemoCatalog must be a boolean'
      );
    }

    if (registerDemoCatalog) {
      this.sampleSource();
    }

    // A link (GitHub, CELLxGENE, GEO, any web address) is an explicit
    // connection workflow and performs no I/O until the user supplies one.
    this.registerSource('link', createLinkDataSource());

    this._initialized = true;
    debug.log('[DataSourceManager] Initialized');
  }

  /**
   * Probe one source without letting its failure escape.
   *
   * @param {string} sourceType
   * @param {Object} source
   * @returns {Promise<SourceListing|null>}
   * @private
   */
  async _probeSource(sourceType, source) {
    try {
      if (
        typeof source?.isAvailable !== 'function' ||
        typeof source?.listDatasets !== 'function'
      ) {
        throw new ContractError('source-listing-methods',
          `Data source '${sourceType}' must implement isAvailable() and listDatasets().`
        );
      }
      const isAvailable = await source.isAvailable();
      if (typeof isAvailable !== 'boolean') {
        throw new ContractError('source-is-available-boolean',
          `Data source '${sourceType}' isAvailable() must resolve to a boolean.`
        );
      }
      if (!isAvailable) return null;
      const datasets = await source.listDatasets();
      if (!Array.isArray(datasets)) {
        throw new ContractError('source-list-datasets-array',
          `Data source '${sourceType}' listDatasets() must resolve to an array.`
        );
      }
      // What a catalog holds and could not read, for the notice beside what it lists.
      const unlisted = source.unlistedDatasets?.() ?? [];
      return { sourceType, datasets, unlisted, error: null };
    } catch (error) {
      debug.log('[DataSourceManager] source probe failed', {
        sourceType,
        message: error?.message,
      });
      return {
        sourceType,
        datasets: [],
        unlisted: [],
        error: error instanceof Error ? error : Object.assign(new Error(String(error)), { code: 'thrown-value-not-error' }),
      };
    }
  }

  /**
   * Get all available datasets from all sources.
   *
   * A probe failure belongs to the source that produced it and is reported on
   * that source's entry. One unreachable catalog must never take the whole
   * selector down with it: a dataset opened from a local file needs no network
   * at all, so it must keep listing while a remote catalog is offline.
   *
   * A dataset of a catalog whose file cannot be read is in its source's
   * `unlisted`, beside the datasets listed.
   *
   * Failures stay cached on their source, so a catalog is never re-fetched
   * implicitly. Pass `{ refresh: true }` — a user-visible retry — to clear
   * them and ask again what failed, and nothing else (`refreshAll`). A source
   * whose refresh itself fails reports that failure on its entry, alongside
   * any catalog it still holds.
   *
   * @param {Object} [options]
   * @param {boolean} [options.refresh=false] - Clear cached source state first
   * @returns {Promise<SourceListing[]>}
   */
  async getAllDatasets(options = {}) {
    requireExactOptionRecord(
      options,
      ['refresh'],
      'DataSourceManager.getAllDatasets options'
    );
    const refresh = Object.hasOwn(options, 'refresh')
      ? options.refresh
      : false;
    if (typeof refresh !== 'boolean') {
      throw new ContractError('source-manager-refresh-boolean',
        'DataSourceManager.getAllDatasets refresh must be a boolean.'
      );
    }
    debug.log('[DataSourceManager] getAllDatasets', {
      refresh,
      sources: [...this.sources.keys()],
    });

    const refreshErrors = new Map();
    if (refresh) {
      for (const { sourceType, error } of await this.refreshAll()) {
        if (error !== null) refreshErrors.set(sourceType, error);
      }
    }

    const allResults = await Promise.all(
      [...this.sources.entries()].map(
        async ([sourceType, source]) => {
          const result = await this._probeSource(sourceType, source);
          // A source whose refresh failed reports that failure, even when it
          // still lists the catalog it held before: the reload did not happen.
          const refreshError = refreshErrors.get(sourceType) ?? null;
          if (refreshError === null) return result;
          return {
            sourceType,
            datasets: result === null ? [] : result.datasets,
            unlisted: result === null ? [] : result.unlisted,
            error: refreshError,
          };
        }
      )
    );
    const results = allResults.filter(result => result !== null);
    for (const { sourceType, unlisted, error } of results) {
      const source = this.sources.get(sourceType);
      if (source === undefined) continue;
      if (error === null && unlisted.length === 0) this._listedWhole.add(source);
      else this._listedWhole.delete(source);
    }

    debug.log('[DataSourceManager] getAllDatasets complete', {
      failedSources: results.filter(result => result.error !== null).length,
      sourceGroups: results.length,
    });
    return results;
  }

  /**
   * Resolve and validate a dataset candidate without changing the live
   * selection, notifying listeners, or giving back the prior source.
   *
   * @param {string} sourceType
   * @param {string} datasetId
   * @param {{loadMethod?: string|null, source?: Object, signal?: AbortSignal}} [options]
   *   `signal`: the dataset change this stage is for; a catalog dataset still
   *   being opened for it stops when it aborts (a newer choice replaced it).
   * @returns {Promise<Readonly<{
   *   baseUrl: string,
   *   datasetId: string,
   *   identityId: string,
   *   loadMethod: string|null,
   *   metadata: DatasetMetadata,
   *   sourceType: string
   * }>>}
   */
  async stageDatasetSelection(sourceType, datasetId, options = {}) {
    validateDatasetId(sourceType, 'Dataset selection sourceType');
    validateDatasetId(datasetId, 'Dataset selection datasetId');
    const exactOptions = requireExactOptionRecord(
      options,
      ['loadMethod', 'source', 'signal'],
      'Dataset selection stage options'
    );
    const signal = Object.hasOwn(exactOptions, 'signal')
      ? exactOptions.signal
      : null;
    requireSignalOrNull(signal, 'Dataset selection signal');
    const loadMethod = requireLoadMethod(
      Object.hasOwn(exactOptions, 'loadMethod')
        ? exactOptions.loadMethod
        : null,
      'Dataset selection loadMethod'
    );
    const registeredSource = this.sources.get(sourceType);
    const source = Object.hasOwn(exactOptions, 'source')
      ? exactOptions.source
      : registeredSource;
    if (!source) {
      throw new DataSourceError(
        `Unknown source type: ${sourceType}`,
        'source-type-unknown',
        null,
        { sourceType }
      );
    }
    if (readSourceType(source, 'Candidate data source') !== sourceType) {
      throw new ContractError('source-candidate-type',
        'Candidate data source type must equal the requested source type.'
      );
    }

    const opening = Object.freeze({ source, datasetId });
    this._openings.add(opening);
    try {
      const metadata = await source.getMetadata(datasetId, { signal });
      validateDatasetIdentity(metadata, datasetId, sourceType);
      const baseUrl = source.getBaseUrl(datasetId);
      if (
        typeof baseUrl !== 'string' ||
        baseUrl.length === 0 ||
        baseUrl !== baseUrl.trim() ||
        /[\u0000-\u001f\u007f]/.test(baseUrl)
      ) {
        throw new DataSourceError(
          'The selected source did not provide one exact dataset base URL.',
          'source-no-base-url',
          sourceType,
          { baseUrl, datasetId }
        );
      }
      // Sessions and community annotations key on the identity's id, which is
      // the dataset id every source selects it by.
      const identityId = metadata.id;
      try {
        validateDatasetId(
          identityId,
          'Selected dataset identity id'
        );
      } catch (error) {
        throw new DataSourceError(
          'The selected source did not provide an exact dataset identity id.',
          'source-no-dataset-id',
          sourceType,
          {
            datasetId,
            identityId,
            reason: error instanceof Error
              ? error.message
              : String(error)
          }
        );
      }

      const stage = Object.freeze({
        baseUrl,
        datasetId,
        identityId,
        loadMethod,
        metadata,
        sourceType
      });
      datasetSelectionStages.set(stage, {
        commits: this._selectionCommits,
        manager: this,
        opening,
        registeredSource,
        source,
        state: 'staged'
      });
      return stage;
    } catch (error) {
      this._giveUpOpening(opening);
      throw error;
    }
  }

  /**
   * Give back what `source` holds open that nothing needs. The dataset
   * shown and every dataset being opened are needed: an older choice is
   * still being given up, or drawn, while a newer one opens, and what ends
   * the one never takes the other's reader. A catalog releases the rest; a
   * source of one dataset, once it is needed no more, keeps only what opens
   * it again (its file, its link, its cells): its reader closes, and its next
   * read reopens it (`AnnDataFileSource.suspend`).
   *
   * @param {Object} source
   * @param {string|null} datasetId - The dataset no longer shown or opened
   * @private
   */
  _giveBack(source, datasetId) {
    const needed = new Set();
    if (source === this.activeSource && this.activeDatasetId !== null) needed.add(this.activeDatasetId);
    for (const opening of this._openings) {
      if (opening.source === source) needed.add(opening.datasetId);
    }
    if (typeof source.releaseExcept === 'function') source.releaseExcept(needed);
    if (needed.size === 0 && datasetId !== null) source.getAnnDataSource?.(datasetId)?.suspend();
  }

  /** An opening that will not be shown: what its source opened for it is given back. @private */
  _giveUpOpening(opening) {
    this._openings.delete(opening);
    this._giveBack(opening.source, opening.datasetId);
  }

  /**
   * Commit one exact staged selection after all dataset runtime I/O succeeds.
   * Listener publication remains explicitly owned by
   * publishDatasetSelection().
   *
   * @param {Object} stage
   * @returns {Readonly<Object>}
   */
  commitDatasetSelection(stage) {
    const owner = datasetSelectionStages.get(stage);
    if (
      owner === undefined ||
      owner.manager !== this ||
      owner.state !== 'staged'
    ) {
      throw new ContractError('selection-commit-stage',
        'Dataset selection commit requires one current manager-owned stage.'
      );
    }
    if (
      owner.commits !== this._selectionCommits ||
      this.sources.get(stage.sourceType) !== owner.registeredSource
    ) {
      owner.state = 'superseded';
      this._giveUpOpening(owner.opening);
      throw Object.assign(new Error(
        'Dataset selection stage was superseded before publication.'
      ), { code: 'selection-superseded' });
    }

    const previousSource = this.activeSource;
    const previousSourceType = readSourceType(
      previousSource,
      'Previous active data source'
    );
    const previousDatasetId = this.activeDatasetId;
    const previousState = Object.freeze({
      activeDatasetId: this.activeDatasetId,
      activeDatasetMetadata: this.activeDatasetMetadata,
      activeIdentityId: this.activeIdentityId,
      activeBaseUrl: this.activeBaseUrl,
      activeSource: this.activeSource,
      lastLoadMethod: this.lastLoadMethod
    });

    const sourceChanged = owner.registeredSource !== owner.source;
    if (sourceChanged) {
      this.sources.set(stage.sourceType, owner.source);
    }

    this.activeSource = owner.source;
    this.activeDatasetId = stage.datasetId;
    this.activeIdentityId = stage.identityId;
    this.activeBaseUrl = stage.baseUrl;
    this.activeDatasetMetadata = stage.metadata;
    this.lastLoadMethod = stage.loadMethod;
    this._openings.delete(owner.opening);
    this._selectionRevision++;
    this._selectionCommits++;
    owner.state = 'committed';

    debug.log('[DataSourceManager] Switched dataset', {
      sourceType: stage.sourceType,
      datasetId: stage.datasetId,
      baseUrl: stage.baseUrl,
      loadMethod: stage.loadMethod
    });

    const publication = Object.freeze({
      baseUrl: stage.baseUrl,
      datasetId: stage.datasetId,
      loadMethod: stage.loadMethod,
      metadata: stage.metadata,
      previousDatasetId,
      previousSourceType,
      sourceType: stage.sourceType
    });
    datasetSelectionPublications.set(publication, {
      manager: this,
      previousSource,
      previousState,
      registeredSource: owner.registeredSource,
      revision: this._selectionRevision,
      sourceChanged,
      state: 'committed'
    });
    return publication;
  }

  /**
   * Permanently cancel one staged candidate. A discarded or superseded stage
   * can never be committed later.
   *
   * @param {Object} stage
   */
  discardDatasetSelection(stage) {
    const owner = datasetSelectionStages.get(stage);
    if (
      owner === undefined ||
      owner.manager !== this ||
      owner.state !== 'staged'
    ) {
      throw new ContractError('selection-discard-stage',
        'Dataset selection discard requires one current manager-owned stage.'
      );
    }
    owner.state = 'discarded';
    this._giveUpOpening(owner.opening);
  }

  /**
   * Restore a committed selection before it has been exposed to listeners or
   * prior-source cleanup. This is reserved for synchronous runtime publication
   * failure inside the same final transaction.
   *
   * @param {Object} publication
   */
  rollbackDatasetSelection(publication) {
    const owner = datasetSelectionPublications.get(publication);
    if (
      owner === undefined ||
      owner.manager !== this ||
      owner.state !== 'committed' ||
      owner.revision !== this._selectionRevision
    ) {
      throw new ContractError('selection-rollback-commit',
        'Dataset selection rollback requires one unpublished current commit.'
      );
    }
    if (owner.sourceChanged) {
      if (owner.registeredSource === undefined) {
        this.sources.delete(publication.sourceType);
      } else {
        this.sources.set(
          publication.sourceType,
          owner.registeredSource
        );
      }
    }
    const { activeSource: givenUp, activeDatasetId: givenUpId } = this;
    this.activeSource = owner.previousState.activeSource;
    this.activeDatasetId = owner.previousState.activeDatasetId;
    this.activeIdentityId = owner.previousState.activeIdentityId;
    this.activeBaseUrl = owner.previousState.activeBaseUrl;
    this.activeDatasetMetadata =
      owner.previousState.activeDatasetMetadata;
    this.lastLoadMethod = owner.previousState.lastLoadMethod;
    this._selectionRevision++;
    this._selectionCommits++;
    owner.state = 'rolled-back';
    if (givenUp !== null) this._giveBack(givenUp, givenUpId);
  }

  /**
   * Notify dataset listeners only after the manager and runtime have both
   * published the committed generation.
   *
   * @param {Object} publication
   */
  publishDatasetSelection(publication) {
    const owner = datasetSelectionPublications.get(publication);
    if (
      owner === undefined ||
      owner.manager !== this ||
      owner.state !== 'committed'
    ) {
      throw new ContractError('selection-publication-commit',
        'Dataset selection publication requires one unpublished manager commit.'
      );
    }
    if (owner.revision !== this._selectionRevision) {
      owner.state = 'superseded';
      throw Object.assign(new Error(
        'Dataset selection publication was superseded before listener delivery.'
      ), { code: 'selection-superseded' });
    }
    owner.state = 'published';
    // A listener that fails is reported (`utils/listener-set.js`): the
    // dataset is open whatever one of them does.
    this._notifyDatasetChange(publication);
  }

  /**
   * Retire resources owned only by the prior generation. Cleanup happens
   * after the new manager/runtime/URL/listener generation is complete, so a
   * cleanup failure never restores an already-revoked prior generation.
   *
   * @param {Object} publication
   */
  finalizeDatasetSelection(publication) {
    const owner = datasetSelectionPublications.get(publication);
    if (
      owner === undefined ||
      owner.manager !== this ||
      owner.state !== 'published'
    ) {
      throw new ContractError('selection-finalization-commit',
        'Dataset selection finalization requires one published manager commit.'
      );
    }
    owner.state = 'finalized';
    const cleanupOwners = new Map();
    const currentRegisteredSource = this.sources.get(
      publication.sourceType
    );
    if (
      owner.registeredSource &&
      owner.registeredSource !== this.activeSource &&
      owner.registeredSource !== currentRegisteredSource
    ) {
      cleanupOwners.set(owner.registeredSource, 'disconnect');
    }
    if (
      owner.previousSource &&
      owner.previousSource !== this.activeSource &&
      !cleanupOwners.has(owner.previousSource)
    ) {
      cleanupOwners.set(owner.previousSource, 'give back');
    }

    const errors = [];
    // A catalog that shows another of its datasets gives back the one before.
    if (this.activeSource !== null) {
      try {
        this._giveBack(this.activeSource, null);
      } catch (error) {
        errors.push(error);
      }
    }
    for (const [source, cleanup] of cleanupOwners) {
      try {
        if (cleanup === 'disconnect') {
          if (typeof source.disconnect !== 'function') {
            throw new ContractError('source-disconnect-missing',
              'A displaced registered source must implement disconnect().'
            );
          }
          source.disconnect();
        } else {
          this._giveBack(source, publication.previousDatasetId);
        }
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      throw errors.length === 1
        ? errors[0]
        : new AggregateError(
            errors,
            'Prior dataset source cleanup failed.'
          );
    }
  }

  /**
   * Clear the active dataset selection (no dataset loaded)
   * @param {Object} [options]
   * @param {boolean} [options.silent=false] - Don't notify listeners
   */
  clearActiveDataset(options = {}) {
    const exactOptions = requireExactOptionRecord(
      options,
      ['loadMethod', 'silent'],
      'Dataset clear options'
    );
    const silent = Object.hasOwn(exactOptions, 'silent')
      ? exactOptions.silent
      : false;
    if (typeof silent !== 'boolean') {
      throw new ContractError('source-manager-clear-silent-boolean', 'Dataset clear silent must be a boolean.');
    }
    const loadMethod = requireLoadMethod(
      Object.hasOwn(exactOptions, 'loadMethod')
        ? exactOptions.loadMethod
        : null,
      'Dataset clear loadMethod'
    );
    const stage = this.stageDatasetClear({ loadMethod });
    const publication = this.commitDatasetClear(stage);
    if (!silent && publication !== null) {
      let publicationError = null;
      try {
        this.publishDatasetSelection(publication);
      } catch (error) {
        publicationError = error;
      }
      let finalizationError = null;
      try {
        this.finalizeDatasetSelection(publication);
      } catch (error) {
        finalizationError = error;
      }
      if (publicationError !== null && finalizationError !== null) {
        throw new AggregateError(
          [publicationError, finalizationError],
          'Dataset clear publication and prior-source cleanup failed.'
        );
      }
      if (publicationError !== null) throw publicationError;
      if (finalizationError !== null) throw finalizationError;
    } else if (publication !== null) {
      datasetSelectionPublications.get(publication).state = 'published';
      this.finalizeDatasetSelection(publication);
    }
  }

  /**
   * Stage the exact None selection without giving back the live source.
   *
   * @param {{loadMethod?: string|null}} [options]
   * @returns {Readonly<Object>}
   */
  stageDatasetClear(options = {}) {
    const exactOptions = requireExactOptionRecord(
      options,
      ['loadMethod'],
      'Dataset clear stage options'
    );
    const loadMethod = requireLoadMethod(
      Object.hasOwn(exactOptions, 'loadMethod')
        ? exactOptions.loadMethod
        : null,
      'Dataset clear stage loadMethod'
    );
    const stage = Object.freeze({
      loadMethod,
      target: 'none'
    });
    datasetSelectionStages.set(stage, {
      commits: this._selectionCommits,
      manager: this,
      registeredSource: null,
      source: null,
      state: 'staged'
    });
    return stage;
  }

  /**
   * Commit one staged None selection.
   *
   * @param {Object} stage
   * @returns {Readonly<Object>|null}
   */
  commitDatasetClear(stage) {
    const owner = datasetSelectionStages.get(stage);
    if (
      owner === undefined ||
      owner.manager !== this ||
      owner.source !== null ||
      owner.state !== 'staged' ||
      stage.target !== 'none'
    ) {
      throw new ContractError('selection-clear-stage',
        'Dataset clear commit requires one current manager-owned None stage.'
      );
    }
    if (owner.commits !== this._selectionCommits) {
      owner.state = 'superseded';
      throw Object.assign(new Error(
        'Dataset clear stage was superseded before publication.'
      ), { code: 'selection-superseded' });
    }
    if (
      !this.activeSource &&
      !this.activeDatasetId &&
      !this.activeIdentityId
    ) {
      owner.state = 'committed';
      return null;
    }

    const previousSource = this.activeSource;
    const previousSourceType = readSourceType(
      previousSource,
      'Previous active data source'
    );
    const previousDatasetId = this.activeDatasetId;
    const previousState = Object.freeze({
      activeDatasetId: this.activeDatasetId,
      activeDatasetMetadata: this.activeDatasetMetadata,
      activeIdentityId: this.activeIdentityId,
      activeBaseUrl: this.activeBaseUrl,
      activeSource: this.activeSource,
      lastLoadMethod: this.lastLoadMethod
    });

    this.activeSource = null;
    this.activeDatasetId = null;
    this.activeIdentityId = null;
    this.activeBaseUrl = null;
    this.activeDatasetMetadata = null;
    this.lastLoadMethod = null;
    this._selectionRevision++;
    this._selectionCommits++;
    owner.state = 'committed';

    const publication = Object.freeze({
      sourceType: null,
      datasetId: null,
      metadata: null,
      baseUrl: null,
      previousSourceType,
      previousDatasetId,
      loadMethod: stage.loadMethod
    });
    datasetSelectionPublications.set(publication, {
      manager: this,
      previousSource,
      previousState,
      registeredSource: null,
      revision: this._selectionRevision,
      sourceChanged: false,
      state: 'committed'
    });
    return publication;
  }

  /**
   * The base URL the current dataset was published from, as its selection
   * committed it. It is not re-derived from the source, whose transport may
   * since have closed.
   * @returns {string|null}
   */
  getCurrentBaseUrl() {
    if (!this.activeSource || !this.activeDatasetId) return null;
    return this.activeBaseUrl;
  }

  /**
   * The default view the active dataset's catalog names for it (the sample
   * catalog, or a linked catalog): its session file, exact byte length and
   * SHA-256. Other source types and datasets without one return null, without
   * a network request.
   *
   * @returns {Object|null}
   */
  getCurrentStateDescriptor() {
    if (!this.activeSource || !this.activeDatasetId) return null;
    const sourceType = readSourceType(this.activeSource, 'Active data source');
    if (!PUBLISHED_STATE_SOURCE_TYPES.has(sourceType)) {
      return null;
    }
    if (typeof this.activeSource.getStateDescriptor !== 'function') {
      throw new ContractError('source-state-descriptor-missing',
        `Active ${sourceType} source must implement getStateDescriptor().`
      );
    }
    const sourceDescriptor = this.activeSource.getStateDescriptor(
      this.activeDatasetId
    );
    if (sourceDescriptor === null) return null;
    if (
      typeof sourceDescriptor !== 'object'
      || Array.isArray(sourceDescriptor)
      || Object.keys(sourceDescriptor).sort().join(',')
        !== 'sessionBytes,sessionSha256,sessionUrl'
    ) {
      throw new ContractError('source-state-descriptor-keys',
        'Active dataset state descriptor must contain exactly sessionUrl, sessionBytes and sessionSha256.'
      );
    }
    if (
      typeof this.activeIdentityId !== 'string'
      || this.activeIdentityId.length === 0
      || this.activeIdentityId !== this.activeIdentityId.trim()
    ) {
      throw new ContractError('source-state-descriptor-identity',
        'Active dataset state descriptor requires the exact identity id.'
      );
    }
    return {
      datasetId: this.activeDatasetId,
      identityId: this.activeIdentityId,
      selectionRevision: this._selectionRevision,
      sessionBytes: sourceDescriptor.sessionBytes,
      sessionSha256: sourceDescriptor.sessionSha256,
      sessionUrl: sourceDescriptor.sessionUrl,
      sourceType,
    };
  }

  /**
   * The dataset shown, its cells grown or cut in place
   * (`app/open-cells-resize.js`): the same dataset of the same source, its
   * metadata (cell count) as the source now states it. A new selection
   * revision, since what was derived from the earlier cells (marker caches)
   * no longer holds.
   *
   * @param {DatasetMetadata} metadata
   */
  adoptResizedMetadata(metadata) {
    if (!this.activeSource || !this.activeDatasetId) {
      throw Object.assign(new Error('No dataset is shown to resize.'), { code: 'resize-no-dataset' });
    }
    validateDatasetIdentity(metadata, this.activeDatasetId, readSourceType(this.activeSource, 'Active data source'));
    if (metadata.id !== this.activeIdentityId) {
      throw Object.assign(new Error(`A dataset resized in place keeps its identity "${this.activeIdentityId}", not "${metadata.id}".`), { code: 'resize-identity-changed' });
    }
    this.activeDatasetMetadata = metadata;
    this._selectionRevision += 1;
  }

  /**
   * Get metadata for the current dataset
   * @returns {DatasetMetadata|null}
   */
  getCurrentMetadata() {
    return this.activeDatasetMetadata;
  }

  /**
   * Get the current source type
   * @returns {string|null}
   */
  getCurrentSourceType() {
    return readSourceType(this.activeSource, 'Active data source');
  }

  /**
   * Get the current dataset ID
   * @returns {string|null}
   */
  getCurrentDatasetId() {
    return this.activeDatasetId;
  }

  /**
   * The AnnData source of the dataset shown (every dataset is read as
   * AnnData), or null while none is.
   * @returns {Object|null}
   */
  getCurrentAnnDataSource() {
    const sourceType = this.getCurrentSourceType();
    const datasetId = this.getCurrentDatasetId();
    if (sourceType === null || datasetId === null) return null;
    return this.getSource(sourceType)?.getAnnDataSource?.(datasetId) ?? null;
  }

  /**
   * The adapter of the dataset shown, or null while none is.
   * @returns {Object|null}
   */
  getCurrentAdapter() {
    return this.getCurrentAnnDataSource()?.getAdapter?.() ?? null;
  }

  /**
   * Count of committed dataset selections in this page. Every load, including
   * a reload of the same dataset id, publishes a new revision, so a value
   * derived from the loaded data can be keyed to the load that produced it.
   * @returns {number}
   */
  getCurrentSelectionRevision() {
    return this._selectionRevision;
  }

  /**
   * Get the identity id of the current dataset: the id sessions and
   * community annotations key on.
   * @returns {string|null}
   */
  getCurrentIdentityId() {
    return this.activeIdentityId;
  }

  /**
   * Get state snapshot for serialization
   * @returns {DataSourceState}
   */
  getStateSnapshot() {
    return {
      sourceType: this.activeSource?.getType?.() || null,
      datasetId: this.activeDatasetId,
      userPath: this.activeSource?.getType?.() === 'local-user'
        ? this.activeSource.getPath?.() || null
        : null
    };
  }

  /**
   * Add a callback for dataset changes
   * @param {Function} callback - Callback function
   */
  onDatasetChange(callback) {
    this._onDatasetChangeCallbacks.add(
      requireListener(callback, 'Dataset-change listener')
    );
  }

  /**
   * Remove a dataset change callback
   * @param {Function} callback - Callback to remove
   */
  offDatasetChange(callback) {
    this._onDatasetChangeCallbacks.delete(
      requireListener(callback, 'Dataset-change listener')
    );
  }

  /**
   * Notify all dataset change listeners
   * @param {Object} event - Change event data
   * @private
   */
  _notifyDatasetChange(event) {
    this._onDatasetChangeCallbacks.notify(event);
  }

  /**
   * Refresh every source whose last listing was not whole: it clears what it
   * cached of what failed, so the next listing asks for that again.
   *
   * A source that cannot be refreshed — a GitHub source with no connection, a
   * local directory whose handles have gone stale — reports its own failure
   * instead of rejecting the pass or escaping as an unhandled rejection.
   *
   * @returns {Promise<{sourceType: string, error: Error|null}[]>}
   */
  async refreshAll() {
    return Promise.all(
      [...this.sources.entries()].map(async ([sourceType, source]) => {
        if (typeof source?.refresh !== 'function' || this._listedWhole.has(source)) {
          return { sourceType, error: null };
        }
        try {
          await source.refresh();
          return { sourceType, error: null };
        } catch (error) {
          debug.log('[DataSourceManager] source refresh failed', {
            sourceType,
            message: error?.message,
          });
          return {
            sourceType,
            error: error instanceof Error ? error : Object.assign(new Error(String(error)), { code: 'thrown-value-not-error' }),
          };
        }
      })
    );
  }
}

// Singleton instance
let _instance = null;

/**
 * Get the singleton DataSourceManager instance
 * @returns {DataSourceManager}
 */
export function getDataSourceManager() {
  if (!_instance) {
    _instance = new DataSourceManager();
  }
  return _instance;
}
