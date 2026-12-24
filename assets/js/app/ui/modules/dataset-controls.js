/**
 * @fileoverview Dataset selection and data-source connection UI.
 *
 * Handles:
 * - The sample dataset dropdown, and the Dataset box (`dataset-card.js`),
 *   which always describes the dataset that is open, or none
 * - Local files and folders, a server and links (`dataset-connections.js`)
 *
 * The dropdown lists the datasets of one source: a connected catalog that
 * holds several (named in its label, "Dataset from <host>"), else the
 * samples. A dataset opened from a file, a single-dataset link or a server is
 * not a choice there, so while one is open the dropdown invites a choice of
 * its own ("Choose a sample…", as My datasets says "Choose a dataset…") and
 * the Dataset box names it. Disconnecting a catalog brings the samples back.
 *
 * This module is UI-only and calls back into the coordinator for dataset-wide
 * refresh hooks (field dropdowns, gene search, dimension options, etc.).
 *
 * @module ui/modules/dataset-controls
 */

import { setControlAvailability } from '../../utils/control-availability.js';
import {
  describeHostFault,
  explainedSentence,
  isExplainedFailure,
  validateDatasetIdentity,
  validateDatasetSummary
} from '../../../data/data-source.js';
import { DATA_LOAD_METHODS } from '../../data-load-methods.js';
import { debug } from '../../../utils/debug.js';
import {
  classifyDataSourceFailure,
  dataSourceFailureDetails,
  describeDataSourceFailure,
  describeUnlistedDatasets,
  formatNameList,
  initDatasetConnections
} from './dataset-connections.js';
import { requireExactKeys, requireKeys, requireMethod, requirePlainRecord } from '../../../utils/exact-record.js';
import { formatOpenCells, formatCompactCount } from '../../../utils/format-units.js';
import { awaitWithSignal, isCancellation, onAbort, settleInBackground } from '../../../utils/abort.js';
import { isChangeStop, unaskedStopFailure } from '../../dataset-reload-outcome.js';
import { beginOpening, getOpeningProgress } from '../../../data/opening-progress.js';
import { dimensionsLabel } from '../../../words/dimension-names.js';
import { SESSION_ADDRESS } from './address-routing.js';
import { ContractError } from '../../../utils/errors.js';

export const NONE_DATASET_VALUE = '__none__';
/** What the dropdown shows while the open dataset is not one of its choices: an invitation to one, by what it lists. */
const UNLISTED_DATASET_VALUE = '__dataset_unlisted__';
const UNLISTED_SAMPLE_LABEL = 'Choose a sample…';
const UNLISTED_CATALOG_LABEL = 'Choose a dataset…';
const OPENING_OPTION_SUFFIX = '· opening…';
const CLOSING_DATASET_LABEL = 'Closing the dataset…';
const SAMPLE_PICKER_LABEL = 'Sample dataset';

const LOADING_DATASET_VALUE = '__catalog_loading__';
// Stands in the select for a choice that has no catalog option yet — a file
// being read, a connection opening its only dataset, the startup selection
// before the catalog is listed — so the select always shows what is loading.
const PENDING_DATASET_VALUE = '__dataset_pending__';
/** Connections: their datasets are offered when they list several. */
const CONNECTION_SOURCE_TYPES = new Set(['link', 'remote', 'jupyter']);
const EMPTY_CATALOG_VALUE = '__catalog_empty__';
const CATALOG_ERROR_VALUE = '__catalog_error__';
const CATALOG_RETRY_LABEL = 'Try again';
const CATALOG_RETRYING_LABEL = 'Retrying…';
// Enumerating the sources is the manager's own contract work, so it fails only
// when that contract is broken — never for a reason the UI could name. The
// notice says what happened and offers the way out; it invents no cause.
const CATALOG_TOTAL_FAILURE_MESSAGE =
  'The dataset list could not be loaded. Try again; if it keeps failing, ' +
  'reload the page.';

/**
 * One human name per registered source type, used both for the dropdown's
 * group headings and for the recovery notice, so a source is called the same
 * thing wherever the user meets it.
 */
const SOURCE_DISPLAY_NAMES = {
  // A host program's viewer is named after the program once its server says
  // which (`hostSourceName`); this is the name before it has.
  jupyter: 'Viewer data',
  link: 'Linked data',
  'local-demo': 'Sample datasets',
  'local-user': 'Your data',
  remote: 'Remote server data'
};

const DATASET_CONTROL_KEYS = [
  'callbacks',
  'clearDataset',
  'dataSourceManager',
  'datasetCard',
  'datasetChanges',
  'dom',
  'reloadDataset',
  'resizeOpenCells'
];
const DATASET_CALLBACK_KEYS = [
  'clearGeneSelection',
  'initGeneExpressionDropdown',
  'openSession',
  'refreshUIForActiveView',
  'renderDeletedFieldsSection',
  'renderFieldSelects',
  'showSessionStatus',
  'renderRepresentationPicker'
];
const DATASET_EVENT_KEYS = [
  'baseUrl',
  'datasetId',
  'loadMethod',
  'metadata',
  'previousDatasetId',
  'previousSourceType',
  'sourceType'
];

function requireNonEmptyString(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContractError('dataset-controls-text', `${name} must be a non-empty string.`);
  }
  return value;
}

/** The source type that opens each kind of recorded session source. */
const RECORDED_SOURCE_TYPES = Object.freeze({
  sample: 'local-demo',
  link: 'link',
  remote: 'remote'
});

function sourceDisplayName(sourceType) {
  requireNonEmptyString(sourceType, 'Dataset source type');
  return Object.hasOwn(SOURCE_DISPLAY_NAMES, sourceType)
    ? SOURCE_DISPLAY_NAMES[sourceType]
    : sourceType;
}

function requireElement(element, name, methods = []) {
  if (element === null || typeof element !== 'object') {
    throw new ContractError('dataset-controls-element', `${name} must be a DOM element.`);
  }
  for (const method of methods) {
    if (typeof element[method] !== 'function') {
      throw new ContractError('dataset-controls-element-method', `${name} must implement ${method}().`);
    }
  }
  return element;
}

/**
 * What the dataset list shows about one dataset (`DatasetSummary`): a
 * catalog's description of a file, or an open dataset's identity.
 */
function requireDatasetSummary(summary, sourceType, name) {
  requirePlainRecord(summary, name);
  requireNonEmptyString(sourceType, `${name} sourceType`);
  validateDatasetSummary(summary, sourceType);
  return summary;
}

function requireDatasetMetadata(metadata, sourceType, name) {
  requirePlainRecord(metadata, name);
  requireNonEmptyString(sourceType, `${name} sourceType`);
  requireNonEmptyString(metadata.id, `${name} id`);
  validateDatasetIdentity(metadata, metadata.id, sourceType);
  return metadata;
}

function requireDatasetEvent(event) {
  requireExactKeys(event, DATASET_EVENT_KEYS, 'Dataset change event');
  for (const key of [
    'baseUrl',
    'datasetId',
    'loadMethod',
    'previousDatasetId',
    'previousSourceType',
    'sourceType'
  ]) {
    if (event[key] !== null) {
      requireNonEmptyString(event[key], `Dataset change event ${key}`);
    }
  }
  const isEmpty = event.datasetId === null;
  if (
    isEmpty !== (event.sourceType === null) ||
    isEmpty !== (event.metadata === null) ||
    isEmpty !== (event.baseUrl === null)
  ) {
    throw new ContractError('dataset-event-half-set',
      'Dataset change event must publish either one complete dataset or the exact None state.'
    );
  }
  if (!isEmpty) {
    requireDatasetMetadata(
      event.metadata,
      event.sourceType,
      'Dataset change event metadata'
    );
    if (event.metadata.id !== event.datasetId) {
      throw new ContractError('dataset-event-id-differs',
        'Dataset change event metadata id must equal datasetId.'
      );
    }
  }
  return event;
}

function requireCatalog(catalog) {
  if (!Array.isArray(catalog)) {
    throw new ContractError('dataset-catalog-records', 'Dataset catalog must be an array of source records.');
  }
  const seenSourceTypes = new Set();
  const seenDatasetKeys = new Set();
  const records = catalog.map((record, sourceIndex) => {
    requireExactKeys(
      record,
      ['datasets', 'error', 'sourceType', 'unlisted'],
      `Dataset catalog source ${sourceIndex}`
    );
    requireNonEmptyString(
      record.sourceType,
      `Dataset catalog source ${sourceIndex} sourceType`
    );
    if (seenSourceTypes.has(record.sourceType)) {
      throw new ContractError('dataset-catalog-source-twice',
        `Dataset catalog contains source "${record.sourceType}" more than once.`
      );
    }
    seenSourceTypes.add(record.sourceType);
    if (!Array.isArray(record.datasets)) {
      throw new ContractError('dataset-catalog-source-datasets',
        `Dataset catalog source "${record.sourceType}" datasets must be an array.`
      );
    }
    // A source that could not be probed reports its own failure and no
    // datasets. A source that is merely unavailable is never reported at all,
    // so these two states are already distinct before the UI sees them.
    if (record.error !== null && !(record.error instanceof Error)) {
      throw new ContractError('dataset-catalog-source-error',
        `Dataset catalog source "${record.sourceType}" error must be an Error or null.`
      );
    }
    if (record.error !== null && record.datasets.length !== 0) {
      throw new ContractError('dataset-catalog-source-both',
        `Dataset catalog source "${record.sourceType}" cannot report both datasets and a failure.`
      );
    }
    const datasets = record.datasets.map((metadata, datasetIndex) => {
      requireDatasetSummary(
        metadata,
        record.sourceType,
        `Dataset catalog ${record.sourceType}[${datasetIndex}]`
      );
      const datasetKey = datasetSelectionValue(
        record.sourceType,
        metadata.id
      );
      if (seenDatasetKeys.has(datasetKey)) {
        throw new ContractError('dataset-catalog-dataset-twice',
          `Dataset "${record.sourceType}/${metadata.id}" occurs more than once.`
        );
      }
      seenDatasetKeys.add(datasetKey);
      return metadata;
    });
    // Held by the source, its file unreadable: named beside the list, never offered in it.
    if (!Array.isArray(record.unlisted) || !record.unlisted.every(each => typeof each?.name === 'string' && each.error instanceof Error)) {
      throw new ContractError('dataset-catalog-source-unlisted',
        `Dataset catalog source "${record.sourceType}" unlisted must be an array of names, each with its Error.`
      );
    }
    return { sourceType: record.sourceType, datasets, unlisted: record.unlisted, error: record.error };
  });
  return records;
}

function errorFromUnknown(error, context) {
  if (error instanceof Error) {
    return error;
  }
  return new ContractError('dataset-controls-rejection', `${context} rejected with a non-Error value.`, {
    cause: error
  });
}

/** What the select's values of one source's datasets begin with. */
function datasetSelectionPrefix(sourceType) {
  requireNonEmptyString(sourceType, 'Dataset selection source type');
  return `dataset:${encodeURIComponent(sourceType)}:`;
}

function datasetSelectionValue(sourceType, datasetId) {
  requireNonEmptyString(datasetId, 'Dataset selection id');
  return datasetSelectionPrefix(sourceType) + encodeURIComponent(datasetId);
}

export function initDatasetControls(options) {
  requireExactKeys(options, DATASET_CONTROL_KEYS, 'Dataset controls options');
  const {
    dom,
    dataSourceManager,
    datasetCard,
    datasetChanges,
    clearDataset,
    reloadDataset,
    resizeOpenCells,
    callbacks
  } = options;
  requirePlainRecord(dom, 'Dataset controls DOM');
  requireExactKeys(callbacks, DATASET_CALLBACK_KEYS, 'Dataset control callbacks');
  for (const callbackName of DATASET_CALLBACK_KEYS) {
    if (typeof callbacks[callbackName] !== 'function') {
      throw new ContractError('dataset-controls-callback',
        `Dataset control callback ${callbackName} must be a function.`
      );
    }
  }
  if (typeof reloadDataset !== 'function') {
    throw new ContractError('dataset-controls-callback', 'Dataset controls reloadDataset must be a function.');
  }
  if (typeof resizeOpenCells !== 'function') {
    throw new ContractError('dataset-controls-callback', 'Dataset controls resizeOpenCells must be a function.');
  }
  if (typeof clearDataset !== 'function') {
    throw new ContractError('dataset-controls-callback', 'Dataset controls clearDataset must be a function.');
  }
  if (
    datasetChanges === null ||
    typeof datasetChanges !== 'object' ||
    typeof datasetChanges.begin !== 'function' ||
    typeof datasetChanges.beginStartup !== 'function' ||
    typeof datasetChanges.onAction !== 'function' ||
    typeof datasetChanges.whenSettled !== 'function' ||
    typeof datasetChanges.settled !== 'boolean'
  ) {
    throw new ContractError('dataset-controls-coordinator',
      'Dataset controls require the dataset-change coordinator.'
    );
  }
  for (const method of [
    'getAllDatasets',
    'getCurrentDatasetId',
    'getCurrentMetadata',
    'getCurrentSourceType',
    'getSource',
    'offDatasetChange',
    'onDatasetChange',
    'registerSource',
    'unregisterSource'
  ]) {
    requireMethod(dataSourceManager, method, 'Dataset controls dataSourceManager');
  }
  const {
    renderFieldSelects,
    renderDeletedFieldsSection,
    initGeneExpressionDropdown,
    clearGeneSelection,
    refreshUIForActiveView,
    renderRepresentationPicker,
    showSessionStatus
  } = callbacks;

  const { select: datasetSelect } = dom;
  requireElement(datasetSelect, 'Dataset select', [
    'addEventListener',
    'appendChild',
    'replaceChildren'
  ]);
  for (const method of [
    'show',
    'showLoading',
    'showNone',
    'showSynthetic',
    'shownName',
    'refreshFacts',
    'showLoadedConnectivityEdges'
  ]) {
    requireMethod(datasetCard, method, 'Dataset box');
  }
  const ownerDocument = datasetSelect.ownerDocument;
  if (
    ownerDocument === null ||
    typeof ownerDocument !== 'object' ||
    typeof ownerDocument.createElement !== 'function'
  ) {
    throw new ContractError('dataset-select-document', 'Dataset select must provide an ownerDocument.');
  }
  // The recovery notice explains the selector standing next to it, so it lives
  // in the selector's own control block rather than in the dataset info panel,
  // which describes the dataset that is currently loaded.
  const datasetSelectBlock = datasetSelect.parentNode;
  requireElement(datasetSelectBlock, 'Dataset select control block', [
    'appendChild'
  ]);
  const datasetOptionsByKey = new Map();
  /** What each listed option was made of (`DatasetSummary`): its label is written again as its cells change. */
  const listedSummaries = new WeakMap();
  /**
   * The name each dataset gives itself, by `datasetSelectionValue`: what the
   * Dataset box shows for it (a file's name, a record's title, a server's
   * name for it), learned from every listing of every source, from the
   * startup selection and from every dataset shown. Whatever names a dataset
   * to the person (an opening's label, a failure) names it so, never by its
   * id: a link's id is its encoded address ("url:https%3A%2F%2F…").
   */
  const datasetNames = new Map();
  const lifecycleController = new AbortController();
  const activeWork = new Set();
  let noneDatasetOption = null;
  let unlistedDatasetOption = null;
  /** What the dropdown shows for an open dataset it does not offer (`labelPicker`). */
  let unlistedDatasetLabel = UNLISTED_SAMPLE_LABEL;
  let catalogGeneration = 0;
  // The dataset choice these controls are presenting: the newest change the
  // user made here, while it loads. Null once it has settled.
  let activeDatasetSelectionIntent = null;
  // That choice once its own change has published its dataset (the dataset
  // event of its commit came while it was the newest change): the Dataset box
  // shows that dataset from then on (`datasetChoiceOpening`).
  let publishedDatasetSelectionIntent = null;
  let pendingDatasetOption = null;
  // The catalog option of the dataset being opened: its label says so.
  let openingDatasetOption = null;
  /** Whether the picker is reached for (pointer down or focus, until it is left or chosen in). */
  let pickerReachedFor = false;
  let datasetConnections = null;
  let catalogRetryInFlight = false;
  // The operation the visible notice offers to repeat, or null when nothing
  // has failed. A notice without one would be an affordance that does nothing.
  let noticeRetry = null;
  // What the last listing could not read (its notice), also while an opening's failure stands in its place.
  let listingFailure = null;
  let destroyed = false;
  let destroyPromise = null;

  function assertAlive() {
    if (destroyed) {
      throw Object.assign(new Error('Dataset controls are unavailable after destroy().'), { code: 'dataset-controls-destroyed' });
    }
  }

  function trackWork(work) {
    const promise = Promise.resolve(work);
    activeWork.add(promise);
    const retire = () => activeWork.delete(promise);
    promise.then(retire, retire);
    return promise;
  }

  function invokeTracked(operation) {
    try {
      assertAlive();
      return trackWork(operation());
    } catch (error) {
      return trackWork(Promise.reject(error));
    }
  }

  function ownsCatalogGeneration(generation) {
    return !destroyed && generation === catalogGeneration;
  }

  /**
   * Say a failure about the dataset shown or asked for. It is withdrawn when
   * the next dataset begins to open: beside that one it would say something
   * no longer true.
   *
   * @param {string} message
   * @param {string} details
   * @param {Object} [card]
   */
  function sayDatasetFailure(message, details, card) {
    const id = showSessionStatus(message, true, details, card);
    if (id !== null) getOpeningProgress().untilNextOpening(id);
  }

  /**
   * Begin one dataset change for a choice the user just made. The
   * transaction is begun before any of the choice's own work, so the load in
   * flight — whoever started it — is aborted at once and can neither keep
   * fetching nor publish late over this choice. `pending` says what the select
   * shows while it loads: the catalog option it names, or a stand-in carrying
   * its label.
   *
   * @param {{value: string|null, label: string}} pending
   */
  function beginDatasetSelectionIntent(pending) {
    assertAlive();
    return adoptDatasetSelectionIntent(datasetChanges.begin(), pending);
  }

  function adoptDatasetSelectionIntent(transaction, pending) {
    requirePendingSelection(pending);
    const intent = Object.freeze({ pending, transaction });
    activeDatasetSelectionIntent = intent;
    presentPendingSelection();
    return intent;
  }

  /** Whether the choice still loading is a dataset the picker offers from `sourceType`. */
  function opensDatasetFrom(sourceType) {
    const intent = datasetChoiceOpening();
    return intent !== null && intent.pending.value?.startsWith(datasetSelectionPrefix(sourceType)) === true;
  }

  /**
   * Stop the choice still loading when it is a dataset `sourceType` offers,
   * as its Cancel does: its source is being closed by the person.
   */
  function stopOpeningFrom(sourceType) {
    if (opensDatasetFrom(sourceType)) datasetChoiceOpening().transaction.cancel();
  }

  function requirePendingSelection(pending) {
    requireExactKeys(pending, ['label', 'value'], 'Pending dataset selection');
    if (pending.value !== null) {
      requireNonEmptyString(pending.value, 'Pending dataset selection value');
    }
    requireNonEmptyString(pending.label, 'Pending dataset selection label');
  }

  /**
   * True while `owner` is the newest dataset change of all — not only of the
   * ones made here: the benchmark and startup begin theirs in the bootstrap.
   */
  function ownsDatasetSelectionIntent(owner) {
    return (
      !destroyed &&
      owner === activeDatasetSelectionIntent &&
      owner.transaction.isLatest()
    );
  }

  function removePendingDatasetOption() {
    if (pendingDatasetOption === null) return false;
    const shown = pendingDatasetOption.selected;
    pendingDatasetOption.remove();
    pendingDatasetOption = null;
    return shown;
  }

  function catalogIsPopulating() {
    return datasetSelect.value === LOADING_DATASET_VALUE;
  }

  /**
   * The choice of these controls still opening: the newest dataset change of
   * all, whose dataset is not published yet; null otherwise. While one is,
   * the Dataset box says what it opens (`presentPendingSelection`) and no
   * write of the dataset shown replaces that (`updateDatasetInfo`): a late
   * write of the dataset it is about to replace (that dataset's own opening
   * finishing its interface, its cells growing in place) would say no
   * choice is under way, and the choice's own end would then change nothing
   * on screen. The dataset shown is written again when the choice ends
   * (`settleDatasetSelectionIntent`), or the choice's own when it publishes.
   */
  function datasetChoiceOpening() {
    const intent = activeDatasetSelectionIntent;
    if (destroyed || intent === null || intent === publishedDatasetSelectionIntent) return null;
    return intent.transaction.isLatest() ? intent : null;
  }

  /**
   * Show the opening choice in the select and the Dataset box while it
   * loads. A listing still in progress presents it when it finishes.
   */
  function presentPendingSelection() {
    const intent = datasetChoiceOpening();
    if (intent === null) return;
    datasetCard.showLoading(intent.pending.label);
    if (catalogIsPopulating()) return;
    removePendingDatasetOption();
    retireUnlistedDatasetOption();
    const option = intent.pending.value === null
      ? undefined
      : intent.pending.value === NONE_DATASET_VALUE
        ? ensureNoneDatasetOption()
        : datasetOptionsByKey.get(intent.pending.value);
    if (option !== undefined) {
      chooseDatasetValue(option.value);
      markOpeningOption(option === noneDatasetOption ? null : option);
    } else {
      markOpeningOption(null);
      pendingDatasetOption = ownerDocument.createElement('option');
      pendingDatasetOption.value = PENDING_DATASET_VALUE;
      pendingDatasetOption.disabled = true;
      // A file, a link or a server being opened is not a choice of the
      // dropdown: it invites one, and the Dataset box says what is opening.
      pendingDatasetOption.textContent = unlistedDatasetLabel;
      datasetSelect.appendChild(pendingDatasetOption);
      pendingDatasetOption.selected = true;
      showOptionTexts();
    }
  }

  /**
   * End one intent. Its transaction no longer holds back a session waiting
   * for the dataset, and when nothing newer took its place the select stops
   * showing it. An intent overtaken by a change made outside these controls
   * (the benchmark) has to put the select back itself: nothing else will.
   */
  function settleDatasetSelectionIntent(intent) {
    intent.transaction.finish();
    if (destroyed || activeDatasetSelectionIntent !== intent) return;
    const published = publishedDatasetSelectionIntent === intent;
    activeDatasetSelectionIntent = null;
    publishedDatasetSelectionIntent = null;
    markOpeningOption(null);
    const pendingWasShown = removePendingDatasetOption();
    if (catalogIsPopulating()) return;
    // A change that ended without publishing its dataset (stopped while
    // still the newest: the opening's Cancel, the person keeping a dataset
    // whose work is not kept, an agent's opening they denied; failed; the
    // dataset already shown) leaves the dataset shown: the select and the
    // Dataset box, which said "Loading …", show it again.
    if (!published || !intent.transaction.isLatest() || pendingWasShown || intent.transaction.signal.aborted) {
      synchronizeDatasetSelectToCurrent();
    }
  }

  async function runDatasetSelectionIntent(intent, operation) {
    try {
      return await operation(intent);
    } finally {
      settleDatasetSelectionIntent(intent);
    }
  }

  function createNoneDatasetOption() {
    const option = ownerDocument.createElement('option');
    option.value = NONE_DATASET_VALUE;
    option.textContent = 'None';
    return option;
  }

  function ensureNoneDatasetOption() {
    if (noneDatasetOption === null) {
      noneDatasetOption = createNoneDatasetOption();
      datasetSelect.appendChild(noneDatasetOption);
    }
    return noneDatasetOption;
  }

  /**
   * The sources whose datasets the dropdown offers. It lists one source at a
   * time: a connected catalog that holds several datasets (a link, a
   * server), else the samples. A file from this computer, or a connection
   * that holds one dataset, is never a choice there: the Dataset box names it.
   * A connection it lists keeps its line and its Disconnect whatever is shown
   * (`dataset-connections.js` `followPicker`).
   */
  function pickerSourcesOf(records) {
    const catalogs = records.filter(record =>
      CONNECTION_SOURCE_TYPES.has(record.sourceType) && record.datasets.length > 0 &&
        record.datasets.length + record.unlisted.length > 1
    );
    if (catalogs.length > 0) return catalogs;
    return records.filter(record =>
      record.sourceType === 'local-demo' && record.datasets.length > 0
    );
  }

  /**
   * Name the dropdown by what it lists: the samples, or a catalog's host. The
   * connections hear which of them it lists.
   */
  function labelPicker(sources) {
    datasetConnections?.followPicker(sources.map(record => record.sourceType));
    const catalog = sources.find(record => record.sourceType !== 'local-demo');
    unlistedDatasetLabel = catalog === undefined ? UNLISTED_SAMPLE_LABEL : UNLISTED_CATALOG_LABEL;
    const label = datasetSelect.labels?.[0] ?? null;
    if (label === null) return;
    const text = catalog === undefined
      ? SAMPLE_PICKER_LABEL
      : `Dataset from ${connectionName(catalog.sourceType)}`;
    if (label.textContent !== text) label.textContent = text;
  }

  /**
   * A source's name: a host program's viewer is named after the program
   * ("R data", "Viewer host data", "Python data"), any other source as listed.
   */
  function hostSourceName(sourceType) {
    const source = dataSourceManager.getSource(sourceType) ?? null;
    const host = typeof source?.getHostLabel === 'function' ? source.getHostLabel() : null;
    return typeof host === 'string' ? `${host} data` : sourceDisplayName(sourceType);
  }

  /** The host (or name) of one connected source, as the picker names it. */
  function connectionName(sourceType) {
    const info = dataSourceManager.getSource(sourceType)?.getConnectionInfo?.() ?? null;
    const address = info?.baseUrl ?? info?.url ?? info?.locator ?? null;
    if (typeof address === 'string') {
      try {
        return new URL(address).host;
      } catch {
        return address;
      }
    }
    return hostSourceName(sourceType).toLowerCase();
  }

  function ensureUnlistedDatasetOption() {
    if (unlistedDatasetOption === null) {
      unlistedDatasetOption = ownerDocument.createElement('option');
      unlistedDatasetOption.value = UNLISTED_DATASET_VALUE;
      unlistedDatasetOption.disabled = true;
      unlistedDatasetOption.textContent = unlistedDatasetLabel;
      datasetSelect.appendChild(unlistedDatasetOption);
    }
    return unlistedDatasetOption;
  }

  function retireUnlistedDatasetOption() {
    if (unlistedDatasetOption === null) return;
    unlistedDatasetOption.remove();
    unlistedDatasetOption = null;
  }

  /**
   * Show one open dataset in the dropdown: its own option, or the
   * invitation to choose one when the dropdown does not offer it.
   */
  function selectDatasetOption(sourceType, datasetId) {
    const value = datasetSelectionValue(sourceType, datasetId);
    if (datasetOptionsByKey.has(value)) {
      retireUnlistedDatasetOption();
      chooseDatasetValue(value);
      if (datasetSelect.value !== value) {
        throw Object.assign(new Error(
          `Dataset select could not represent "${sourceType}/${datasetId}".`
        ), { code: 'dataset-select-choice-missing' });
      }
      return;
    }
    ensureUnlistedDatasetOption();
    chooseDatasetValue(UNLISTED_DATASET_VALUE);
    if (datasetSelect.value !== UNLISTED_DATASET_VALUE) {
      throw Object.assign(new Error(
        `Dataset select could not represent "${sourceType}/${datasetId}" as unlisted.`
      ), { code: 'dataset-select-choice-missing' });
    }
  }

  function createDatasetOption(metadata, sourceType) {
    requireDatasetSummary(metadata, sourceType, 'Dataset option metadata');
    const option = createListedOption(
      sourceType,
      metadata.id,
      metadata.name,
      datasetOptionLabel(metadata, sourceType)
    );
    listedSummaries.set(option, metadata);
    return option;
  }

  /**
   * What the picker says of one dataset: its name, its cell count and the
   * dimensions of its maps, each where its listing says it; while a
   * subsample of it is open, the open cells of every cell
   * (`formatOpenCells`), as every count of them is said.
   */
  function datasetOptionLabel(metadata, sourceType) {
    const subset = openSubsetOf(sourceType, metadata.id);
    let cells = null;
    if (subset !== null) cells = formatOpenCells(subset.kept.length, subset.nObs, formatCompactCount);
    else if (metadata.stats.n_cells !== null) cells = formatOpenCells(metadata.stats.n_cells, null, formatCompactCount);
    const facts = [cells, dimensionsLabel(metadata.dimensions)].filter(Boolean).join(' · ');
    return facts === '' ? metadata.name : `${metadata.name} (${facts})`;
  }

  /** The open subsample of this dataset (`getCellSubset`), or null: it is not open, or every cell of it is. */
  function openSubsetOf(sourceType, datasetId) {
    if (dataSourceManager.getCurrentSourceType() !== sourceType || dataSourceManager.getCurrentDatasetId() !== datasetId) return null;
    const source = dataSourceManager.getSource(sourceType);
    const annData = typeof source?.getAnnDataSource === 'function' ? source.getAnnDataSource(datasetId) : null;
    const subset = typeof annData?.getCellSubset === 'function' ? annData.getCellSubset() : null;
    return subset?.kept != null ? subset : null;
  }

  /** Say each listed dataset's cells again: the open cells changed, or another dataset is open. */
  function relabelDatasetOptions() {
    for (const option of datasetOptionsByKey.values()) {
      option.dataset.label = datasetOptionLabel(listedSummaries.get(option), option.dataset.sourceType);
      showOptionText(option);
    }
  }

  /**
   * What a listed option says: its label (name, cells and maps), or, the one
   * chosen while the picker is at rest, its name alone (the Dataset card
   * above says its cells); the dataset being
   * opened says so after it. A native select's closed label is its chosen
   * option's text, so the text follows the picker: full while it is reached
   * for (pointer, focus), short once it is left or a choice is made.
   */
  function showOptionText(option) {
    if (option.dataset.label === undefined) return;
    const atRest = option.selected && !pickerReachedFor;
    const base = atRest ? (option.dataset.datasetName ?? option.dataset.label) : option.dataset.label;
    const text = option === openingDatasetOption ? `${base} ${OPENING_OPTION_SUFFIX}` : base;
    if (option.textContent !== text) option.textContent = text;
  }

  /** Every listed option's text, after the picker was reached for or left, or its choice changed. */
  function showOptionTexts() {
    for (const option of datasetOptionsByKey.values()) showOptionText(option);
  }

  /** Choose `value` in the picker, its options' texts following (`showOptionText`). */
  function chooseDatasetValue(value) {
    datasetSelect.value = value;
    showOptionTexts();
  }

  function createListedOption(sourceType, datasetId, name, label) {
    const value = datasetSelectionValue(sourceType, datasetId);
    if (datasetOptionsByKey.has(value)) {
      throw Object.assign(new Error(
        `Dataset option "${sourceType}/${datasetId}" already exists.`
      ), { code: 'dataset-option-twice' });
    }
    const option = ownerDocument.createElement('option');
    option.value = value;
    option.dataset.sourceType = sourceType;
    option.dataset.datasetId = datasetId;
    // Kept apart from the label so a failure message can name the dataset
    // without the cell count the dropdown appends.
    option.dataset.datasetName = name;
    option.dataset.label = label;
    datasetOptionsByKey.set(value, option);
    showOptionText(option);
    return option;
  }

  /** Label `option` (or none) as the dataset being opened. */
  function markOpeningOption(option) {
    if (openingDatasetOption === option) return;
    const before = openingDatasetOption;
    openingDatasetOption = option;
    if (before !== null) showOptionText(before);
    if (option !== null) showOptionText(option);
  }

  /** The select's options are being replaced: forget the ones it held. */
  function forgetDatasetOptions() {
    datasetOptionsByKey.clear();
    noneDatasetOption = null;
    unlistedDatasetOption = null;
    openingDatasetOption = null;
  }

  // =========================================================================
  // Dataset recovery notice
  // =========================================================================
  // One notice owns the last data operation that failed — listing the catalog
  // or opening a dataset — and carries the retry for exactly that operation.
  // It persists until the next data operation succeeds, because a message that
  // fades away leaves a user who looked at the plot instead of the toast with
  // no explanation at all.
  //
  // A source whose probe failed is reported by the manager as an entry that
  // carries an error and no datasets. A source that is merely unavailable —
  // GitHub with no repository connected, a remote server nobody has pointed at
  // — is not reported at all. Those are already distinct states before the UI
  // sees them, so the notice speaks only for genuine failures and an
  // unconfigured source stays silent.
  //
  // On a reload the manager also reports a source whose refresh() failed on
  // that source's entry, so "Dataset list reloaded" is never shown for a
  // reload that did not happen. An unconfigured source has nothing to
  // refresh and resolves, so it stays silent here too.
  const catalogNoticeMessageEl = ownerDocument.createElement('p');
  catalogNoticeMessageEl.classList.add('dataset-notice-message');
  const catalogRetryButton = ownerDocument.createElement('button');
  catalogRetryButton.type = 'button';
  catalogRetryButton.classList.add('btn', 'btn-compact');
  catalogRetryButton.textContent = CATALOG_RETRY_LABEL;
  const catalogNotice = ownerDocument.createElement('div');
  catalogNotice.id = 'dataset-notice';
  catalogNotice.classList.add('dataset-notice');
  catalogNotice.setAttribute('role', 'status');
  catalogNotice.setAttribute('aria-live', 'polite');
  catalogNotice.hidden = true;
  catalogNotice.appendChild(catalogNoticeMessageEl);
  catalogNotice.appendChild(catalogRetryButton);
  datasetSelectBlock.appendChild(catalogNotice);

  /**
   * Publish the notice for one failed operation together with the retry that
   * repeats exactly that operation.
   *
   * @param {string} message
   * @param {() => Promise<unknown>} retry
   */
  function setCatalogNotice(message, retry) {
    requireNonEmptyString(message, 'Dataset catalog notice message');
    if (typeof retry !== 'function') {
      throw new ContractError('dataset-notice-retry', 'Dataset notice retry must be a function.');
    }
    noticeRetry = retry;
    catalogNoticeMessageEl.textContent = message;
    catalogRetryButton.disabled = false;
    catalogRetryButton.textContent = CATALOG_RETRY_LABEL;
    catalogNotice.hidden = false;
  }

  /**
   * A listing retires only a failure of its own (the notice whose retry is
   * the listing's). A failed dataset opening is retired by the next dataset
   * on screen or None: a listing that was still reading when the person
   * picked a dataset, and settles after that dataset failed, must not take
   * the failure's explanation and retry off the screen.
   */
  function clearListingNotice() {
    listingFailure = null;
    if (noticeRetry === null || noticeRetry === retryCatalog) clearCatalogNotice();
  }

  /**
   * The failed opening the notice explains is over: a dataset, or None, is
   * on screen. What the listing could not read is missing from it still, so
   * its own notice stays, or comes back.
   */
  function retireOpeningNotice() {
    if (noticeRetry === retryCatalog) return;
    clearCatalogNotice();
    if (listingFailure !== null) setCatalogNotice(listingFailure, retryCatalog);
  }

  function clearCatalogNotice() {
    noticeRetry = null;
    catalogNoticeMessageEl.textContent = '';
    catalogRetryButton.disabled = false;
    catalogRetryButton.textContent = CATALOG_RETRY_LABEL;
    catalogNotice.hidden = true;
  }

  // The retry keeps its own notice on screen while it runs. Hiding it would
  // pull the affordance out from under the pointer that just used it, and the
  // disabled label is the only confirmation the click was registered.
  function markCatalogNoticeRetrying() {
    if (catalogNotice.hidden) return;
    catalogRetryButton.disabled = true;
    catalogRetryButton.textContent = CATALOG_RETRYING_LABEL;
  }

  /**
   * One sentence per cause, naming the sources that share it in the same words
   * the dropdown uses for them. Loader Error messages are transport
   * diagnostics, so they are never shown; the cause the loader published on
   * the error is what reaches the user.
   *
   * @param {{sourceType: string, datasets: ReadonlyArray<Object>, unlisted: ReadonlyArray<{name: string, error: Error}>, error: Error|null}[]} records
   * @returns {string|null}
   */
  function describeFailedSources(records) {
    const failed = records.filter(record => record.error !== null);
    // Sources that failed the same way belong in one sentence; sources that
    // failed differently must not be given a shared cause they do not have.
    const byCause = new Map();
    for (const record of failed) {
      const cause = classifyDataSourceFailure(record.error);
      const group = byCause.get(cause);
      const name = hostSourceName(record.sourceType);
      if (group === undefined) {
        byCause.set(cause, { error: record.error, names: [name] });
      } else {
        group.names.push(name);
      }
    }
    const sentences = [...byCause.values()].map(group => describeDataSourceFailure(
      formatNameList(group.names),
      'could not be loaded',
      group.error
    ));
    // A source that lists the rest: each dataset it could not read is named.
    for (const { sourceType, datasets, unlisted } of records) {
      if (unlisted.length === 0) continue;
      sentences.push(`${hostSourceName(sourceType)}: ${describeUnlistedDatasets(unlisted, { all: datasets.length === 0 })}`);
    }
    return sentences.length === 0 ? null : sentences.join(' ');
  }

  /**
   * Say beside the picker what these listings could not read, with the retry
   * that asks for it again; nothing when they read everything. The notice of
   * a failed opening is on screen until it is over (`retireOpeningNotice`).
   *
   * @returns {string|null} What was, or will be, said
   */
  function noticeFailedListings(records) {
    const message = describeFailedSources(records);
    if (message === null) return null;
    listingFailure = message;
    if (noticeRetry === null || noticeRetry === retryCatalog) setCatalogNotice(message, retryCatalog);
    retryListingWhenOnline(records.flatMap(record => [record.error, ...record.unlisted.map(each => each.error)]));
    return message;
  }

  // Retrying the catalog is the refreshing pass: it asks again for what
  // failed, a whole source or single datasets of one, which a plain re-read
  // would keep returning as failed.
  const retryCatalog = () => populateDatasetDropdown({ refresh: true });

  function handleCatalogRetryClick() {
    if (
      destroyed ||
      catalogRetryInFlight ||
      catalogNotice.hidden ||
      noticeRetry === null
    ) {
      return;
    }
    const retry = noticeRetry;
    catalogRetryInFlight = true;
    markCatalogNoticeRetrying();
    // A retry that is superseded settles without publishing an outcome of its
    // own, so the affordance is re-armed here rather than left reading
    // "Retrying…" over an operation nobody is waiting for any more.
    const settle = () => {
      catalogRetryInFlight = false;
      if (destroyed || catalogNotice.hidden) return;
      catalogRetryButton.disabled = false;
      catalogRetryButton.textContent = CATALOG_RETRY_LABEL;
    };
    void invokeTracked(retry).then(settle, settle);
  }

  /**
   * A listing that failed because this browser is offline is asked again
   * once it is back online, as a read waiting for the connection goes on
   * (`formats/io/byte-source.js`): its notice's Try again, pressed for the
   * person while the notice still offers it.
   *
   * @param {unknown[]} errors - what the listing failed with
   */
  function retryListingWhenOnline(errors) {
    if (!errors.some(error => describeHostFault(error)?.kind === 'offline')) return;
    ownerDocument.defaultView?.addEventListener('online', () => {
      if (noticeRetry === retryCatalog) handleCatalogRetryClick();
    }, { once: true, signal: lifecycleController.signal });
  }

  catalogRetryButton.addEventListener(
    'click',
    handleCatalogRetryClick,
    { signal: lifecycleController.signal }
  );

// =========================================================================
// Dataset Selector
// =========================================================================

/**
 * Show one dataset in the Dataset box, or None.
 * @param {Object|null} metadata - Dataset metadata
 */
function updateDatasetInfo(metadata, sourceTypeOverride = null) {
  if (metadata === null) {
    if (sourceTypeOverride !== null) {
      throw new ContractError('dataset-none-source',
        'Dataset sourceTypeOverride must be null for the None state.'
      );
    }
    if (datasetChoiceOpening() === null) datasetCard.showNone();
    return;
  }
  const sourceType = sourceTypeOverride ??
    dataSourceManager.getCurrentSourceType();
  requireNonEmptyString(sourceType, 'Dataset info source type');
  requireDatasetMetadata(metadata, sourceType, 'Dataset info metadata');
  rememberDatasetName(sourceType, metadata.id, metadata.name);
  // A choice still opening is what the box says (`datasetChoiceOpening`).
  if (datasetChoiceOpening() === null) datasetCard.show(metadata, sourceType);
}

/**
 * The edges of the graph in use were read: an uncounted graph now shows its
 * count.
 *
 * @param {number} edges
 */
function showLoadedConnectivityEdges(edges) {
  assertAlive();
  datasetCard.showLoadedConnectivityEdges(edges);
}

/**
 * The data mapping changed what the dataset uses (its neighbor graph, gene
 * list, latent space or vector fields): the Dataset box says so.
 */
function updateMappedDatasetFacts() {
  assertAlive();
  datasetCard.refreshFacts();
}

/**
 * The dataset shown, its cells grown or cut in place
 * (`app/open-cells-resize.js`): the Dataset box says the cells open now.
 * The fields, the gene search and the views are the dataset's still and
 * stay as they are.
 *
 * @param {Object} metadata - Dataset metadata, the cell count the new one
 */
function refreshOpenCells(metadata) {
  assertAlive();
  updateDatasetInfo(metadata);
  relabelDatasetOptions();
}

/**
 * Refresh dataset-aware UI (field dropdowns, gene search, info panel, dimension controls)
 * @param {Object|null} metadata - Dataset metadata
 * @param {string|null} [syntheticName] - With no dataset (null metadata), the
 *   name of the synthetic cells shown instead (the Benchmark's), which the
 *   Dataset box names
 */
function refreshDatasetUI(metadata, syntheticName = null) {
  assertAlive();
  if (syntheticName !== null && metadata !== null) {
    throw new ContractError('synthetic-cells-no-dataset', 'Synthetic cells are shown with no dataset open.');
  }
  renderFieldSelects();
  renderDeletedFieldsSection();
  initGeneExpressionDropdown();
  // A gene no longer chosen; nothing waits for it: a newer choice (the new
  // dataset's first coloring) supersedes it quietly, and only a failure is said.
  settleInBackground(clearGeneSelection(), (error) => {
    console.error('[DatasetControls] The gene selection could not be cleared for the new dataset.', error);
  });
  refreshUIForActiveView();
  const currentMetadata = metadata === undefined
    ? dataSourceManager.getCurrentMetadata()
    : metadata;
  const currentSourceType = currentMetadata === null
    ? null
    : dataSourceManager.getCurrentSourceType();
  if (syntheticName === null) {
    updateDatasetInfo(currentMetadata, currentSourceType);
  } else {
    // Synthetic cells are shown but are no choice of the menu: it invites
    // one, as for a file opened, and None stays a choice that clears them.
    ensureNoneDatasetOption();
    ensureUnlistedDatasetOption();
    chooseDatasetValue(UNLISTED_DATASET_VALUE);
    datasetCard.showSynthetic(syntheticName);
  }
  // The picker says the open cells of the dataset open now, every cell of the others.
  relabelDatasetOptions();
  // A new dataset enables its own representations.
  renderRepresentationPicker();
}

/**
 * Populate the dataset dropdown with available datasets from all sources
 *
 * @param {Object} [options]
 * @param {boolean} [options.refresh=false] - Run the pass as a user-visible
 *   retry: cached per-source failures are cleared before the catalogs are
 *   probed again, and the outcome is confirmed in the session status line.
 */
async function populateDatasetDropdown(options = {}) {
  assertAlive();
  requirePlainRecord(options, 'Dataset catalog population options');
  const unsupportedOptions = Object.keys(options).filter(
    key => key !== 'refresh'
  );
  if (unsupportedOptions.length > 0) {
    throw new ContractError('dataset-catalog-options',
      'Dataset catalog population options support only: refresh.'
    );
  }
  const refresh = Object.hasOwn(options, 'refresh') ? options.refresh : false;
  if (typeof refresh !== 'boolean') {
    throw new ContractError('dataset-catalog-refresh-flag',
      'Dataset catalog population refresh must be a boolean.'
    );
  }
  const generation = ++catalogGeneration;
  debug.log('[UI] populateDatasetDropdown called', { datasetSelect, dataSourceManager });

  const loadingOption = ownerDocument.createElement('option');
  loadingOption.value = LOADING_DATASET_VALUE;
  loadingOption.disabled = true;
  loadingOption.selected = true;
  showOptionTexts();
  loadingOption.textContent = 'Loading datasets…';
  datasetSelect.replaceChildren(loadingOption);
  forgetDatasetOptions();
  setControlAvailability(datasetSelect, 'the list of datasets is being read; choose once it is shown');
  if (refresh) {
    markCatalogNoticeRetrying();
  } else {
    clearListingNotice();
  }

  try {
    debug.log('[UI] Calling getAllDatasets...');
    // A listing is a read the teardown cannot stop at its source (a stalled link): these controls
    // stop waiting for it when they end, so it never holds the teardown.
    const allSourceDatasets = requireCatalog(await trackWork(
      awaitWithSignal(dataSourceManager.getAllDatasets({ refresh }), lifecycleController.signal)
    ));
    if (!ownsCatalogGeneration(generation)) {
      return Object.freeze({ status: 'superseded' });
    }
    // Every source's datasets, those the picker does not offer too (a link,
    // a server of one dataset, a file of this computer).
    for (const { sourceType, datasets } of allSourceDatasets) {
      for (const dataset of datasets) rememberDatasetName(sourceType, dataset.id, dataset.name);
    }

    debug.log('[UI] getAllDatasets returned:', allSourceDatasets);

    // A failed source belongs on screen next to the selector it is missing
    // from. It never blocks the sources that answered.
    const failureMessage = noticeFailedListings(allSourceDatasets);
    if (failureMessage === null) {
      clearListingNotice();
      if (refresh) showSessionStatus('Dataset list reloaded', false);
    } else {
      if (refresh) showSessionStatus(failureMessage, true);
    }

    // The sources whose datasets the dropdown offers.
    const listedSources = pickerSourcesOf(allSourceDatasets);
    labelPicker(listedSources);

    datasetSelect.replaceChildren();
    forgetDatasetOptions();

    ensureNoneDatasetOption();

    if (listedSources.length === 0) {
      const emptyMsg = ownerDocument.createElement('option');
      emptyMsg.value = EMPTY_CATALOG_VALUE;
      emptyMsg.disabled = true;
      emptyMsg.textContent = 'No datasets found';
      datasetSelect.appendChild(emptyMsg);
    } else if (listedSources.length > 1) {
      // One group per source when several offer datasets.
      for (const { sourceType, datasets } of listedSources) {
        const group = ownerDocument.createElement('optgroup');
        group.label = hostSourceName(sourceType);
        for (const dataset of datasets) {
          group.appendChild(createDatasetOption(dataset, sourceType));
        }
        datasetSelect.appendChild(group);
      }
    } else {
      for (const dataset of listedSources[0].datasets) {
        datasetSelect.appendChild(
          createDatasetOption(dataset, listedSources[0].sourceType)
        );
      }
    }

    // Represent the exact active selection: its option, the invitation for
    // an open dataset the dropdown does not offer, or None.
    const currentId = dataSourceManager.getCurrentDatasetId();
    const currentSourceType = dataSourceManager.getCurrentSourceType();
    const currentMetadata = dataSourceManager.getCurrentMetadata();
    const hasCurrentDataset = currentId !== null;
    if (
      hasCurrentDataset !== (currentSourceType !== null) ||
      hasCurrentDataset !== (currentMetadata !== null)
    ) {
      throw new ContractError('dataset-selection-half-set',
        'Dataset manager current id, source type, and metadata must be published together.'
      );
    }
    if (hasCurrentDataset) {
      requireNonEmptyString(currentId, 'Current dataset id');
      requireNonEmptyString(currentSourceType, 'Current dataset source type');
      requireDatasetMetadata(
        currentMetadata,
        currentSourceType,
        'Current dataset metadata'
      );
      if (currentMetadata.id !== currentId) {
        throw new ContractError('dataset-manager-id-differs',
          'Current dataset metadata id must equal the manager dataset id.'
        );
      }
      // The dataset on screen stays shown when its source could not be
      // listed this time (the notice above offers the retry), or when it was
      // opened while the listing was read: it is the invitation until a
      // listing offers it.
      selectDatasetOption(currentSourceType, currentId);
      updateDatasetInfo(currentMetadata, currentSourceType);
    } else {
      chooseDatasetValue(NONE_DATASET_VALUE);
      if (datasetSelect.value !== NONE_DATASET_VALUE) {
        throw Object.assign(new Error('Dataset select could not represent the None state.'), { code: 'dataset-select-none-missing' });
      }
      updateDatasetInfo(null);
    }
    setControlAvailability(datasetSelect, null);
    // A choice still loading is what the select shows, not the dataset it is
    // about to replace.
    presentPendingSelection();
    return Object.freeze({ status: 'ready' });
  } catch (error) {
    if (!ownsCatalogGeneration(generation)) {
      return Object.freeze({ status: 'superseded' });
    }
    const exactError = errorFromUnknown(error, 'Dataset catalog');
    const errorOption = ownerDocument.createElement('option');
    errorOption.value = CATALOG_ERROR_VALUE;
    errorOption.disabled = true;
    errorOption.selected = true;
    showOptionTexts();
    errorOption.textContent = 'Dataset list unavailable';
    datasetSelect.replaceChildren(errorOption);
    forgetDatasetOptions();
    setControlAvailability(datasetSelect, 'the list of datasets could not be read; use Try again in its notice');
    // The whole enumeration failed, so the selector is empty and a page reload
    // would be the only way back. The notice carries the retry instead;
    // the notification is one sentence, its raw error under Details.
    listingFailure = CATALOG_TOTAL_FAILURE_MESSAGE;
    setCatalogNotice(CATALOG_TOTAL_FAILURE_MESSAGE, retryCatalog);
    retryListingWhenOnline([exactError]);
    debug.error('[UI] The dataset list could not be loaded:', exactError);
    showSessionStatus(
      'The dataset list could not be loaded.',
      true,
      dataSourceFailureDetails(exactError)
    );
    return Object.freeze({
      error: exactError,
      status: 'failed'
    });
  }
}

/**
 * Handle dataset selection change - reloads page with new dataset
 * @param {string} datasetId - The selected dataset ID
 * @param {string} sourceType - The exact source type for the dataset
 * @returns {Promise<boolean>} Whether the requested dataset became ready
 */
async function handleDatasetChangeForIntent(
  datasetId,
  sourceType,
  loadMethod,
  sourceOverride,
  intentOwner,
  { startup = false } = {}
) {
  requireNonEmptyString(datasetId, 'Selected dataset id');
  requireNonEmptyString(sourceType, 'Selected dataset source type');
  requireNonEmptyString(loadMethod, 'Selected dataset load method');
  if (typeof startup !== 'boolean') {
    throw new ContractError('dataset-startup-flag', 'Dataset change startup must be a boolean.');
  }

  // Choosing the dataset already on screen from its registered source ends
  // whatever load was replacing it: this intent's transaction has already
  // superseded that load. A source the caller hands over (a file just
  // picked, a connection just made) is a new opening even when its dataset
  // states the id of the one on screen -- the same file picked again, or a
  // newer copy of it -- so it is read and shown afresh.
  const currentId = dataSourceManager.getCurrentDatasetId();
  const currentSourceType = dataSourceManager.getCurrentSourceType();
  if (
    sourceOverride === null &&
    currentId === datasetId &&
    currentSourceType === sourceType
  ) {
    if (ownsDatasetSelectionIntent(intentOwner)) {
      synchronizeDatasetSelectToCurrent();
    }
    return true;
  }

  let datasetReloaded = false;
  try {


    const source = sourceOverride ?? dataSourceManager.getSource(sourceType);
    if (source === null) {
      throw Object.assign(new Error(
        `Dataset source "${sourceType}" is not registered or staged.`
      ), { code: 'dataset-source-not-registered' });
    }
    const ready = await trackWork(reloadDataset({
        datasetId,
        loadMethod,
        // What the opening names it by (`datasetDisplayName`), null when unknown yet.
        name: datasetDisplayName(sourceType, datasetId),
        source,
        sourceType,
        startup,
        transaction: intentOwner.transaction
      }));
    if (!ownsDatasetSelectionIntent(intentOwner)) {
      return ready === true;
    }
    if (ready !== true) {
      throw Object.assign(new Error(
        'Dataset activation did not publish one ready generation.'
      ), { code: 'dataset-not-opened' });
    }

    const metadata = dataSourceManager.getCurrentMetadata();
    const adoptedDatasetId = dataSourceManager.getCurrentDatasetId();
    const adoptedSourceType = dataSourceManager.getCurrentSourceType();
    if (
      adoptedDatasetId !== datasetId ||
      adoptedSourceType !== sourceType
    ) {
      throw Object.assign(new Error(
        'Dataset manager did not publish the requested source and dataset.'
      ), { code: 'dataset-other-opened' });
    }
    requireDatasetMetadata(metadata, sourceType, 'Selected dataset metadata');
    if (metadata.id !== datasetId) {
      throw Object.assign(new Error(
        'Selected dataset metadata id does not match the requested dataset.'
      ), { code: 'dataset-opened-id-differs' });
    }

    datasetReloaded = true;
    if (!ownsDatasetSelectionIntent(intentOwner)) {
      return true;
    }
    updateDatasetInfo(metadata, sourceType);
    retireOpeningNotice();
    // How the change went is the opening progress's to say (its outcome
    // notification): a toast here would say it twice.
    return true;
  } catch (error) {
    if (isCancellation(error)) {
      throw error;
    }
    if (!ownsDatasetSelectionIntent(intentOwner)) {
      return false;
    }
    const exactError = errorFromUnknown(error, 'Dataset switch');
    // The Dataset box goes back to the dataset that is still open, or None.
    const activeMetadata = dataSourceManager.getCurrentMetadata();
    const activeSourceType = dataSourceManager.getCurrentSourceType();
    const activeDatasetId = dataSourceManager.getCurrentDatasetId();
    if (
      activeMetadata !== null &&
      activeSourceType !== null &&
      activeDatasetId !== null
    ) {
      requireDatasetMetadata(
        activeMetadata,
        activeSourceType,
        'Active dataset metadata after switch failure'
      );
      updateDatasetInfo(activeMetadata, activeSourceType);
    } else {
      updateDatasetInfo(null);
    }
    // A startup selection that fails is explained by startup (main.js): its
    // opening says why over the empty viewer, or the startup failure screen
    // does when the app itself failed. The select goes back to what is open,
    // unless the listing still under way will.
    if (startup) {
      if (!catalogIsPopulating()) synchronizeDatasetSelectToCurrent();
      throw exactError;
    }
    // The dataset itself arrived and only the address bar could not be
    // rewritten: nothing about the data is wrong, so it keeps its own wording
    // and offers no retry.
    if (datasetReloaded) {
      debug.error('[UI] The page address could not be updated:', exactError);
      sayDatasetFailure(
        'The dataset opened, but the page address could not be updated.',
        dataSourceFailureDetails(exactError)
      );
      return false;
    }
    debug.error(`[UI] Dataset switch failed: ${exactError.message}`, exactError);
    const name = datasetDisplayName(sourceType, datasetId);
    const explanation = describeDataSourceFailure(
      name === null ? 'The dataset' : `"${name}"`,
      'could not be opened',
      exactError
    ) + (
      activeMetadata === null
        ? ''
        : ` "${activeMetadata.name}" is still open.`
    );
    // Persist the explanation next to the selector and offer the same dataset
    // again: a toast that fades leaves nothing behind to act on. The notice is
    // a permanent fixture of the sidebar, so it carries no raw diagnostic.
    setCatalogNotice(
      explanation,
      () => handleDatasetChange(datasetId, sourceType, loadMethod)
    );
    // The one notification of the failure: one sentence, with the raw error
    // under its Details (the console has it too). The opening only lets go.
    // A failure written for the person is said as it is, and a host's answer
    // says whose problem it is; only a cause nobody can name is the generic
    // sentence.
    const reason = isExplainedFailure(exactError) ? explainedSentence(exactError) : describeHostFault(exactError)?.sentence ?? null;
    sayDatasetFailure(
      reason === null
        ? `Could not open ${name === null ? 'the dataset' : `"${name}"`}.`
        : `${name === null ? 'The dataset' : `"${name}"`} could not be opened: ${reason}`,
      dataSourceFailureDetails(exactError),
      // The card the opening had, as a job that failed.
      { title: `Opening ${name ?? 'a dataset'}`, shortTitle: 'Opening a dataset', line: 'Could not be opened' }
    );
    return false;
  }
}

/** Record the name a dataset gives itself (`datasetNames`). */
function rememberDatasetName(sourceType, datasetId, name) {
  if (typeof name === 'string' && name.trim().length > 0) {
    datasetNames.set(datasetSelectionValue(sourceType, datasetId), name.trim());
  }
}

/**
 * The name the Dataset box shows for a dataset (`datasetNames`; the
 * picker's entry; the dataset shown), or null where none is known yet: the
 * caller then says "the dataset", never its id.
 *
 * @param {string} sourceType
 * @param {string} datasetId
 * @returns {string|null}
 */
function datasetDisplayName(sourceType, datasetId) {
  const key = datasetSelectionValue(sourceType, datasetId);
  const known = datasetNames.get(key) ?? datasetOptionsByKey.get(key)?.dataset?.datasetName;
  if (typeof known === 'string' && known.length > 0) return known;
  const shown = dataSourceManager.getCurrentSourceType() === sourceType && dataSourceManager.getCurrentDatasetId() === datasetId
    ? dataSourceManager.getCurrentMetadata()?.name
    : null;
  return typeof shown === 'string' && shown.trim().length > 0 ? shown.trim() : null;
}

/** What an opening of a dataset says while it runs ("Loading atlas…"). */
function openingLabel(sourceType, datasetId) {
  const name = datasetDisplayName(sourceType, datasetId);
  return name === null ? 'Loading the dataset…' : `Loading ${name}…`;
}

/** What the open dataset says while it is read again with other cells. */
function readingAgainLabel(name) {
  return name === null ? 'Reading the dataset again…' : `Reading ${name} again…`;
}

async function handleDatasetChange(
  datasetId,
  sourceType,
  loadMethod = DATA_LOAD_METHODS.DATASET_DROPDOWN
) {
  requireNonEmptyString(datasetId, 'Selected dataset id');
  requireNonEmptyString(sourceType, 'Selected dataset source type');
  const intent = beginDatasetSelectionIntent({
    label: openingLabel(sourceType, datasetId),
    value: datasetSelectionValue(sourceType, datasetId)
  });
  return await runDatasetSelectionIntent(intent, owner =>
    handleDatasetChangeForIntent(
      datasetId,
      sourceType,
      loadMethod,
      null,
      owner
    )
  );
}

/**
 * Activate one dataset for an intent the caller already began — a local file
 * that has been read, a connection that holds one dataset. The caller owns
 * the intent's settlement and hears a superseded activation as its own
 * superseded error.
 */
function activateDatasetForIntent(
  intent,
  datasetId,
  sourceType,
  loadMethod,
  source
) {
  return handleDatasetChangeForIntent(
    datasetId,
    sourceType,
    loadMethod,
    source,
    intent
  );
}

/**
 * Load the startup selection as the first ordinary dataset change, so the
 * select shows it while it loads and any choice the user makes meanwhile
 * replaces it.
 *
 * @param {{datasetId: string, loadMethod: string, sourceType: string}} selection
 * @returns {Promise<'ready'|'superseded'>} Rejects with the load's own error
 *   when it fails and nothing superseded it.
 */
async function loadStartupDataset(selection) {
  requireKeys(
    selection,
    ['datasetId', 'loadMethod', 'sourceType'],
    ['name'],
    'Startup dataset selection'
  );
  const { datasetId, loadMethod, sourceType, name = null } = selection;
  // The name its source listed it under, where startup listed it.
  if (name !== null) rememberDatasetName(sourceType, datasetId, requireNonEmptyString(name, 'Startup dataset name'));
  // Not a choice of the person's: a connection asked for before it began
  // still replaces it when its server answers (`beginStartup`).
  const intent = adoptDatasetSelectionIntent(datasetChanges.beginStartup(), {
    label: openingLabel(sourceType, datasetId),
    value: datasetSelectionValue(sourceType, datasetId)
  });
  return await runDatasetSelectionIntent(intent, async owner => {
    try {
      const ready = await handleDatasetChangeForIntent(
        datasetId,
        sourceType,
        loadMethod,
        null,
        owner,
        { startup: true }
      );
      if (!ownsDatasetSelectionIntent(owner)) return 'superseded';
      if (ready !== true) {
        throw Object.assign(new Error(
          'Startup dataset activation did not publish one ready generation.'
        ), { code: 'dataset-not-opened' });
      }
      return 'ready';
    } catch (error) {
      if (
        isCancellation(error) ||
        !ownsDatasetSelectionIntent(owner)
      ) {
        return 'superseded';
      }
      throw error;
    }
  });
}

/**
 * Handle selecting the exact None state.
 *
 * @param {Object} intentOwner
 * @param {{asked?: boolean}} [options] - `asked`: the person was asked already about the work this loses
 * @returns {Promise<boolean>} Whether the dataset and UI were fully cleared
 */
async function handleNoneDatasetSelectionForIntent(intentOwner, { asked = false } = {}) {
  try {

    const cleared = await trackWork(clearDataset(intentOwner.transaction, { asked }));
    if (!ownsDatasetSelectionIntent(intentOwner)) {
      return cleared === true;
    }
    if (cleared !== true) {
      throw Object.assign(new Error(
        'Dataset clear did not publish one ready None generation.'
      ), { code: 'dataset-not-closed' });
    }
    if (
      dataSourceManager.getCurrentDatasetId() !== null ||
      dataSourceManager.getCurrentSourceType() !== null ||
      dataSourceManager.getCurrentMetadata() !== null
    ) {
      throw Object.assign(new Error(
        'Dataset manager did not publish the exact None state.'
      ), { code: 'dataset-not-closed' });
    }

    if (!ownsDatasetSelectionIntent(intentOwner)) {
      return true;
    }
    refreshDatasetUI(null);
    ensureNoneDatasetOption();
    retireUnlistedDatasetOption();
    chooseDatasetValue(NONE_DATASET_VALUE);
    if (datasetSelect.value !== NONE_DATASET_VALUE) {
      throw Object.assign(new Error('Dataset select could not represent the None state.'), { code: 'dataset-select-none-missing' });
    }
    setControlAvailability(datasetSelect, null);
    // The user asked for no dataset and got it, so a failed switch they walked
    // away from is no longer something to retry.
    retireOpeningNotice();
    return true;
  } catch (error) {
    if (isCancellation(error)) {
      throw error;
    }
    if (!ownsDatasetSelectionIntent(intentOwner)) {
      return false;
    }
    const exactError = errorFromUnknown(error, 'Dataset clear');
    debug.error('[UI] The dataset could not be closed:', exactError);
    sayDatasetFailure(
      'The dataset could not be closed.',
      dataSourceFailureDetails(exactError)
    );
    return false;
  }
}

async function handleNoneDatasetSelection(options) {
  const intent = beginDatasetSelectionIntent({
    label: CLOSING_DATASET_LABEL,
    value: NONE_DATASET_VALUE
  });
  return await runDatasetSelectionIntent(
    intent,
    owner => handleNoneDatasetSelectionForIntent(owner, options)
  );
}

function synchronizeDatasetEvent(rawEvent) {
  if (destroyed) return;
  const event = requireDatasetEvent(rawEvent);
  // A selection is committed only by the newest dataset change: while the
  // choice these controls present is that change, this is its own dataset
  // (or None), shown from now on.
  if (activeDatasetSelectionIntent?.transaction.isLatest() === true) {
    publishedDatasetSelectionIntent = activeDatasetSelectionIntent;
  }
  if (
    (event.previousDatasetId === null) !==
    (event.previousSourceType === null)
  ) {
    throw new ContractError('dataset-event-previous-half-set',
      'Dataset change event previous id and source type must be published together.'
    );
  }

  if (event.datasetId === null) {
    ensureNoneDatasetOption();
    retireUnlistedDatasetOption();
    chooseDatasetValue(NONE_DATASET_VALUE);
    if (datasetSelect.value !== NONE_DATASET_VALUE) {
      throw Object.assign(new Error('Dataset select could not represent the None state.'), { code: 'dataset-select-none-missing' });
    }
    updateDatasetInfo(null);
    return;
  }

  // A listing in progress selects the dataset itself when it finishes.
  if (!catalogIsPopulating()) {
    selectDatasetOption(event.sourceType, event.datasetId);
    setControlAvailability(datasetSelect, null);
  }
  updateDatasetInfo(event.metadata, event.sourceType);
}

function synchronizeDatasetSelectToCurrent() {
  const activeMetadata = dataSourceManager.getCurrentMetadata();
  const activeSourceType = dataSourceManager.getCurrentSourceType();
  const activeDatasetId = dataSourceManager.getCurrentDatasetId();
  const ownsDataset =
    activeMetadata !== null &&
    activeSourceType !== null &&
    activeDatasetId !== null;
  const ownsNone =
    activeMetadata === null &&
    activeSourceType === null &&
    activeDatasetId === null;
  if (!ownsDataset && !ownsNone) {
    throw Object.assign(new Error(
      'Dataset manager published a partial active selection after reload.'
    ), { code: 'dataset-selection-half-set' });
  }
  if (ownsDataset) {
    requireDatasetMetadata(
      activeMetadata,
      activeSourceType,
      'Active dataset metadata after selection settlement'
    );
    if (activeMetadata.id !== activeDatasetId) {
      throw Object.assign(new Error(
        'Active dataset metadata does not match its selected dataset id.'
      ), { code: 'dataset-manager-id-differs' });
    }
    updateDatasetInfo(activeMetadata, activeSourceType);
    selectDatasetOption(activeSourceType, activeDatasetId);
  } else {
    ensureNoneDatasetOption();
    retireUnlistedDatasetOption();
    updateDatasetInfo(null);
    chooseDatasetValue(NONE_DATASET_VALUE);
    if (datasetSelect.value !== NONE_DATASET_VALUE) {
      throw Object.assign(new Error(
        'Dataset select cannot represent the active None state after reload.'
      ), { code: 'dataset-select-none-missing' });
    }
  }
  setControlAvailability(datasetSelect, null);
}

function synchronizeTerminalDatasetSelectionFailure() {
  synchronizeDatasetSelectToCurrent();
}

async function handleDatasetSelectEvent(event) {
  // The option the user picked is already showing, so it is what the select
  // presents while it loads.
  const pickedValue = datasetSelect.value;
  const pickedName = datasetSelect.selectedOptions?.[0]?.dataset?.datasetName;
  const intentOwner = beginDatasetSelectionIntent({
    label: pickedValue === NONE_DATASET_VALUE
      ? CLOSING_DATASET_LABEL
      : typeof pickedName === 'string' && pickedName.length > 0
        ? `Loading ${pickedName}…`
        : 'Loading…',
    value: pickedValue
  });
  return await runDatasetSelectionIntent(
    intentOwner,
    () => handleDatasetSelectEventForIntent(event, intentOwner)
  );
}

async function handleDatasetSelectEventForIntent(event, intentOwner) {
  try {
    if (
      event === null ||
      typeof event !== 'object' ||
      event.currentTarget !== datasetSelect
    ) {
      throw new ContractError('dataset-change-target',
        'Dataset change DOM event must be owned by the dataset select.'
      );
    }
    if (
      datasetSelect.selectedOptions === null ||
      typeof datasetSelect.selectedOptions !== 'object' ||
      datasetSelect.selectedOptions.length !== 1
    ) {
      throw Object.assign(new Error(
        'Dataset select must publish exactly one selected option.'
      ), { code: 'dataset-select-one-choice' });
    }
    const selectedOption = datasetSelect.selectedOptions[0];
    requireElement(selectedOption, 'Selected dataset option');
    if (selectedOption.value !== datasetSelect.value) {
      throw Object.assign(new Error(
        'Selected dataset option must own the select value.'
      ), { code: 'dataset-select-choice-value' });
    }

    const selectedValue = selectedOption.value;
    if (selectedValue === NONE_DATASET_VALUE) {
      const cleared = await handleNoneDatasetSelectionForIntent(
        intentOwner
      );
      if (!ownsDatasetSelectionIntent(intentOwner)) {
        return;
      }
      if (cleared !== true) {
        synchronizeTerminalDatasetSelectionFailure();
      }
      return;
    }
    if (
      selectedValue === LOADING_DATASET_VALUE ||
      selectedValue === UNLISTED_DATASET_VALUE ||
      selectedValue === EMPTY_CATALOG_VALUE ||
      selectedValue === CATALOG_ERROR_VALUE
    ) {
      throw Object.assign(new Error('A non-selectable dataset status option was selected.'), { code: 'dataset-select-status-chosen' });
    }

    const sourceType = requireNonEmptyString(
      selectedOption.dataset.sourceType,
      'Selected dataset option source type'
    );
    const datasetId = requireNonEmptyString(
      selectedOption.dataset.datasetId,
      'Selected dataset option id'
    );
    if (selectedValue !== datasetSelectionValue(sourceType, datasetId)) {
      throw Object.assign(new Error(
        'Selected dataset option value does not match its exact source and id.'
      ), { code: 'dataset-select-choice-value' });
    }
    const ready = await handleDatasetChangeForIntent(
      datasetId,
      sourceType,
      DATA_LOAD_METHODS.DATASET_DROPDOWN,
      null,
      intentOwner
    );
    if (!ownsDatasetSelectionIntent(intentOwner)) {
      return;
    }
    if (ready !== true) {
      synchronizeTerminalDatasetSelectionFailure();
    }
  } catch (error) {
    if (!ownsDatasetSelectionIntent(intentOwner)) {
      return;
    }
    // Still this choice's (a newer one would own the selection now): the
    // person stopped it themselves — the opening's Cancel, or keeping the
    // dataset shown when its work is not kept (`app/unkept-work-guard.js`).
    // The select shows the dataset shown again; nothing more is said.
    if (isCancellation(error)) {
      synchronizeDatasetSelectToCurrent();
      return;
    }
    const exactError = errorFromUnknown(error, 'Dataset selection event');
    synchronizeTerminalDatasetSelectionFailure();
    debug.error('[UI] A dataset choice could not be applied:', exactError);
    sayDatasetFailure(
      'That dataset choice could not be applied.',
      dataSourceFailureDetails(exactError)
    );
  }
}

  const initialMetadata = dataSourceManager.getCurrentMetadata();
  const initialDatasetId = dataSourceManager.getCurrentDatasetId();
  const initialSourceType = dataSourceManager.getCurrentSourceType();
  if (
    initialMetadata === null
    && initialDatasetId === null
    && initialSourceType === null
  ) {
    updateDatasetInfo(null);
  } else {
    if (
      initialMetadata === null
      || initialDatasetId === null
      || initialSourceType === null
    ) {
      throw new ContractError('dataset-selection-half-set',
        'Initial dataset state must be either complete or the exact None state.'
      );
    }
    requireDatasetMetadata(
      initialMetadata,
      initialSourceType,
      'Initial dataset metadata'
    );
    if (initialMetadata.id !== initialDatasetId) {
      throw new ContractError('dataset-manager-id-differs',
        'Initial dataset metadata id must equal the manager dataset id.'
      );
    }
    updateDatasetInfo(initialMetadata, initialSourceType);
  }

  const catalogReady = trackWork(populateDatasetDropdown());

  dataSourceManager.onDatasetChange(synchronizeDatasetEvent);
  function handleDatasetSelectDomEvent(event) {
    if (destroyed) return;
    reachForPicker(false);
    void invokeTracked(() => handleDatasetSelectEvent(event));
  }
  /** The picker reached for (pointer down, focus) or left (a choice, blur): its options' texts follow. */
  function reachForPicker(reached) {
    if (destroyed || pickerReachedFor === reached) return;
    pickerReachedFor = reached;
    showOptionTexts();
  }
  datasetSelect.addEventListener(
    'change',
    handleDatasetSelectDomEvent,
    { signal: lifecycleController.signal }
  );
  // The chosen option's text follows the picker (`showOptionText`): left, reached for.
  datasetSelect.addEventListener('blur', () => reachForPicker(false), { signal: lifecycleController.signal });
  for (const type of ['pointerdown', 'focus']) {
    datasetSelect.addEventListener(type, () => reachForPicker(true), { signal: lifecycleController.signal });
  }
  datasetConnections = initDatasetConnections({
    datasetIntents: Object.freeze({
      activate: (intent, ...args) =>
        invokeTracked(() => activateDatasetForIntent(intent, ...args)),
      begin: pending => beginDatasetSelectionIntent(pending),
      onAction: listener => datasetChanges.onAction(listener),
      opensFrom: sourceType => opensDatasetFrom(sourceType),
      owns: intent => ownsDatasetSelectionIntent(intent),
      settle: intent => settleDatasetSelectionIntent(intent),
      settled: () => datasetChanges.settled,
      stopOpeningFrom: sourceType => stopOpeningFrom(sourceType),
      whenSettled: () => datasetChanges.whenSettled()
    }),
    clearDataset: options =>
      invokeTracked(() => handleNoneDatasetSelection(options)),
    dom,
    dataSourceManager,
    openSession: address => callbacks.openSession(address),
    populateDatasetDropdown: () =>
      invokeTracked(() => populateDatasetDropdown()),
    noneDatasetValue: NONE_DATASET_VALUE
  });

  function destroy() {
    if (destroyPromise !== null) return destroyPromise;
    destroyed = true;
    catalogGeneration =
      catalogGeneration === Number.MAX_SAFE_INTEGER
        ? 1
        : catalogGeneration + 1;
    activeDatasetSelectionIntent = null;
    catalogRetryInFlight = false;
    const cleanupErrors = [];
    try {
      // A retired controls instance owns no retry, so its notice must not stay
      // on screen offering one.
      clearCatalogNotice();
    } catch (error) {
      cleanupErrors.push(error);
    }
    try {
      lifecycleController.abort();
    } catch (error) {
      cleanupErrors.push(error);
    }
    try {
      dataSourceManager.offDatasetChange(synchronizeDatasetEvent);
    } catch (error) {
      cleanupErrors.push(error);
    }

    let connectionDrain;
    try {
      connectionDrain = datasetConnections.destroy();
    } catch (error) {
      cleanupErrors.push(error);
      connectionDrain = Promise.resolve();
    }
    const operationDrain = Promise.allSettled([...activeWork]);
    destroyPromise = Promise.allSettled([
      operationDrain,
      connectionDrain
    ]).then(results => {
      const connectionResult = results[1];
      if (connectionResult.status === 'rejected') {
        cleanupErrors.push(connectionResult.reason);
      }
      if (cleanupErrors.length === 1) throw cleanupErrors[0];
      if (cleanupErrors.length > 1) {
        throw new AggregateError(
          cleanupErrors,
          'Dataset controls could not release every owner.'
        );
      }
    });
    return destroyPromise;
  }

  /**
   * Open the dataset a session file recorded (see
   * `session/dataset-source-record.js`): a sample by its id, a data link or a
   * server through its connection control, then the recorded dataset when
   * the connection holds several.
   *
   * @param {{kind: 'sample'|'link'|'remote', dataset: string,
   *   locator?: string, url?: string}} record
   * @param {{name?: string|null}} [options] - `name`: what the recording calls the dataset: what its opening is
   *   called, and the dataset where its source does not list it (taken out since)
   * @returns {Promise<boolean>} Whether that dataset is now open.
   */
  async function openDatasetSource(record, { name = null } = {}) {
    const sourceType = RECORDED_SOURCE_TYPES[record.kind];
    if (sourceType === undefined) {
      throw new ContractError('recorded-source-unknown', `Unknown recorded dataset source "${record.kind}".`);
    }
    const isOpen = () =>
      dataSourceManager.getCurrentSourceType() === sourceType &&
      dataSourceManager.getCurrentDatasetId() === record.dataset;
    try {
      if (sourceType === 'local-demo') {
        dataSourceManager.sampleSource();
      } else {
        const connected = await datasetConnections.openConnection(
          sourceType,
          sourceType === 'link' ? record.locator : record.url,
          { dataset: record.dataset, title: name }
        );
        if (!connected) return false;
        if (isOpen()) return true;
      }
      if (datasetDisplayName(sourceType, record.dataset) === null) rememberDatasetName(sourceType, record.dataset, name);
      const ready = await handleDatasetChange(
        record.dataset,
        sourceType,
        DATA_LOAD_METHODS.SESSION_SOURCE
      );
      return ready === true && isOpen();
    } catch (error) {
      if (isCancellation(error)) return false;
      throw error;
    }
  }

  /**
   * Open what typed text names, as the address bar opens it (a link, an
   * accession, a Cellucid server: `dataset-connections.js`
   * `routeTypedAddress`), and show its dataset: a connection whose datasets
   * are only listed (a catalog of several while another kind of source is
   * shown, or one connected earlier) shows its default dataset, or its first
   * where its catalog names none: who asked for the address asked to see
   * data. Failures are
   * said where the address bar's are (the opening, the notice).
   *
   * @param {string} text
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{shown: boolean, problem: string|null}>} whether a
   *   dataset of it is now open; `problem`: why the text opens nothing
   */
  async function openTypedAddress(text, { signal = null } = {}) {
    const route = await datasetConnections.routeTypedAddress(text, { signal });
    if (route.kind === 'invalid') return { shown: false, problem: route.message };
    if (route.kind === 'session') return { shown: false, problem: SESSION_ADDRESS };
    const sourceType = route.kind;
    const connected = await datasetConnections.openConnection(sourceType, route.value);
    if (!connected) return { shown: false, problem: null };
    if (dataSourceManager.getCurrentSourceType() === sourceType) return { shown: true, problem: null };
    const source = dataSourceManager.getSource(sourceType);
    const datasets = await awaitWithSignal(source.listDatasets(), lifecycleController.signal);
    const defaultId = source.getConnectionInfo?.()?.defaultDatasetId ?? datasets[0]?.id ?? null;
    if (defaultId === null) return { shown: false, problem: `${route.value} holds no dataset.` };
    try {
      const ready = await handleDatasetChange(defaultId, sourceType, DATA_LOAD_METHODS.SESSION_SOURCE);
      return { shown: ready === true && dataSourceManager.getCurrentSourceType() === sourceType, problem: null };
    } catch (error) {
      if (isCancellation(error)) return { shown: false, problem: null };
      throw error;
    }
  }

  /**
   * Read the open dataset again, in place, with the cells `cellSubset` asks
   * for (a cell subset request, `data/cell-subset-policy.js`; it is this
   * reading's own, never another's). Cells that are the open ones
   * grown or cut (a larger or smaller share of the same method and seed)
   * are shown in place (`resizeOpenCells`, `app/open-cells-resize.js`):
   * only the added cells are read, and the views, fields, filters and
   * analysis windows stay. Other cells are shown as a dataset change: its
   * source has read them (`AnnDataFileSource.reopenCells`) and the change
   * stages and publishes them like any other. The dataset on screen stays
   * until the new reading is shown; Cancel keeps it, and so does `signal`
   * (the action or the history move that asked for the reading, stopped):
   * the reading is canceled as Cancel cancels it, so the one who asked is
   * answered promptly with the cells open before still open.
   *
   * @param {Object} cellSubset
   * @param {{signal?: AbortSignal|null}} [how]
   * @returns {Promise<{shown: boolean, inPlace: boolean, failure?: string}>} Whether the
   *   dataset was shown again, and whether in place (what was shown stayed);
   *   `failure`: why not, as the person was told, when the reading failed
   */
  async function reopenOpenDataset(cellSubset, { signal = null } = {}) {
    const datasetId = dataSourceManager.getCurrentDatasetId();
    const sourceType = dataSourceManager.getCurrentSourceType();
    if (typeof datasetId !== 'string' || typeof sourceType !== 'string') {
      throw Object.assign(new Error('No dataset is open to read again.'), { code: 'no-dataset-open' });
    }
    const source = dataSourceManager.getSource(sourceType);
    const annData = typeof source?.getAnnDataSource === 'function' ? source.getAnnDataSource(datasetId) : null;
    if (typeof annData?.reopenCells !== 'function') {
      throw Object.assign(new Error('This dataset is not read from a file Cellucid can read again with other cells.'), { code: 'dataset-not-read-from-file' });
    }
    const name = datasetDisplayName(sourceType, datasetId);
    const intent = beginDatasetSelectionIntent({
      label: readingAgainLabel(name),
      value: datasetSelectionValue(sourceType, datasetId)
    });
    return await runDatasetSelectionIntent(intent, async owner => {
      // Registered once the reading exists (a stopped signal cancels it at once).
      const stopWithCaller = onAbort(signal, () => owner.transaction.cancel());
      // One opening, from the reading of the file until its cells are shown: both join it, and it is said once.
      const opening = beginOpening({ title: name ?? 'Dataset', step: 'Reading the chosen cells', onCancel: () => owner.transaction.cancel() });
      const stopLettingGo = onAbort(owner.transaction.signal, () => opening.dismiss({ failed: true }));
      try {
        let outcome;
        try {
          outcome = await trackWork(resizeOpenCells({ annData, cellSubset, signal: owner.transaction.signal }));
        } catch (thrown) {
          // Stopped (Cancel, the caller, a newer change): the cells open before stay, nothing said.
          if (isChangeStop(thrown, owner.transaction.signal.aborted || !ownsDatasetSelectionIntent(owner))) {
            return { shown: false, inPlace: false };
          }
          const error = isCancellation(thrown) ? unaskedStopFailure(thrown) : thrown;
          // The cells open before stay open (`app/open-cells-resize.js`
          // reads them back): said once, with the raw error under Details,
          // never only to the console (a failed read of the picked file would
          // otherwise leave Apply doing nothing the person could see).
          debug.error('[UI] The open cells could not be read again:', error);
          // One sentence, by the one classification of read failures
          // (`describeDataSourceFailure`): the person's notice, and the
          // answer of the action or move that asked (`failure`).
          const failure = describeDataSourceFailure(
            name === null ? 'The dataset' : `"${name}"`,
            'could not be read again with these cells',
            error
          ) + ' The cells open before are still open.';
          sayDatasetFailure(failure, dataSourceFailureDetails(error));
          return { shown: false, inPlace: false, failure };
        }
        if (outcome.inPlace === true) {
          opening.end();
          return { shown: true, inPlace: true };
        }
        try {
          const shown = await handleDatasetChangeForIntent(datasetId, sourceType, DATA_LOAD_METHODS.SUBSAMPLE, source, owner);
          if (shown === true) opening.end();
          return { shown: shown === true, inPlace: false };
        } catch (error) {
          if (isCancellation(error)) return { shown: false, inPlace: false };
          throw error;
        }
      } finally {
        // Not shown: why is said above, or by the change itself, never by the opening's card as well.
        opening.dismiss({ failed: true });
        stopLettingGo();
        stopWithCaller();
      }
    });
  }

  /**
   * Open the dataset shown again, as its host has it now: it changed since
   * this browser kept the copy that is open (`data/link-copy.js`). A link is
   * connected to anew; a sample opens from the samples listed anew. What
   * is open stays until the new version is ready, and when it cannot be read.
   *
   * @returns {Promise<boolean>} Whether the new version is shown
   */
  async function openNewVersion() {
    const datasetId = dataSourceManager.getCurrentDatasetId();
    const sourceType = dataSourceManager.getCurrentSourceType();
    const source = dataSourceManager.getSource(sourceType);
    if (sourceType === 'link') return datasetConnections.openConnection(sourceType, source.getAddressLocator(), { again: datasetId });
    const intent = beginDatasetSelectionIntent({ label: openingLabel(sourceType, datasetId), value: datasetSelectionValue(sourceType, datasetId) });
    try {
      return await runDatasetSelectionIntent(intent, owner =>
        handleDatasetChangeForIntent(datasetId, sourceType, DATA_LOAD_METHODS.DATASET_DROPDOWN, source.again(), owner));
    } catch (error) {
      if (isCancellation(error)) return false;
      throw error;
    }
  }

  return {
    catalogReady,
    openNewVersion: () =>
      invokeTracked(() => openNewVersion()),
    reopenOpenDataset: (cellSubset, how) =>
      invokeTracked(() => reopenOpenDataset(cellSubset, how)),
    clearDataset: () =>
      invokeTracked(() => handleNoneDatasetSelection()),
    forgetLink: () =>
      invokeTracked(() => datasetConnections.forgetLink()),
    // Start over: no dataset, and no connection it came from. Resolves to
    // whether nothing is open: the person may keep work that would be lost.
    closeDataset: () =>
      invokeTracked(async () => {
        if (await handleNoneDatasetSelection() !== true) return false;
        await datasetConnections.endConnections();
        return true;
      }),
    destroy,
    openDatasetSource: (record, options) =>
      invokeTracked(() => openDatasetSource(record, options)),
    openTypedAddress: (text, options) =>
      invokeTracked(() => openTypedAddress(text, options)),
    // A dataset opened from this computer, reopened from the handle kept
    // of it (`app/library/local-file-handles.js`): what is kept, and the reopen.
    keptLocalFile: datasetId =>
      invokeTracked(() => datasetConnections.keptLocalFile(datasetId)),
    reopenLocalFile: datasetId =>
      invokeTracked(() => datasetConnections.reopenLocalFile(datasetId)),
    // The browser's dialog for a file or a folder of this computer, inside
    // the click that asks for it: what was chosen, or null; and its opening,
    // which resolves whether it is the dataset open now.
    pickLocal: kind =>
      datasetConnections.pickLocal(kind),
    openLocalPick: pick =>
      invokeTracked(() => datasetConnections.openLocalPick(pick)),
    loadStartupDataset: selection =>
      invokeTracked(() => loadStartupDataset(selection)),
    populateDatasetDropdown: () =>
      invokeTracked(() => populateDatasetDropdown()),
    refreshDatasetUI,
    refreshOpenCells,
    updateMappedDatasetFacts,
    showLoadedConnectivityEdges,
    // What the Dataset box names (`dataset-card.js` `shownName`): a figure's title and file name.
    shownDatasetName: () => datasetCard.shownName()
  };
}
