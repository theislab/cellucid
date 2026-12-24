/**
 * Exact dataset connection and local-file controls.
 *
 * Remote/GitHub connection attempts always use isolated source candidates.
 * Zero-dataset and failed candidates are disconnected without replacing the
 * registered source. One dataset is transactionally activated; multiple
 * datasets require an explicit enabled-selector choice.
 */

import { setControlAvailability } from '../../utils/control-availability.js';
import {
  PASSING_HOST_FAULTS,
  describeHostFault,
  explainedFailure,
  explainedSentence,
  isExplainedFailure,
  validateDatasetId,
  validateDatasetSummary,
  dataSourceCodeOf,
} from '../../../data/data-source.js';
import { getProviderRegistry } from '../../../data/sources/registry.js';
import { probeRemoteServer, validateRemoteServerUrl } from '../../../data/remote-source.js';
import {
  cellucidFileOfName, filePickerAccept, folderFormatOfPaths, folderMarkersOf, inputFormat, openableNamesText, stepBeforeOpening,
} from '../../../data/input-formats.js';
import { importLibraryFile } from './my-datasets/index.js';
import { openSessionFile } from './session-controls.js';
import { openFactsFiles } from './from-table-dialog.js';
import { routeAddress } from './address-routing.js';
import { initOpenDataMenu } from './open-data-menu.js';
import { notices } from '../../../utils/notices.js';
import { beginOpening, getOpeningProgress } from '../../../data/opening-progress.js';
import { DATA_LOAD_METHODS } from '../../data-load-methods.js';
import { isChangeStop, unaskedStopFailure } from '../../dataset-reload-outcome.js';
import { analytics } from '../../optional-analytics.js';
import { debug } from '../../../utils/debug.js';
import { initDatasetDrop, localFileLayout } from './dataset-drop.js';
import { createLocalPicks } from './local-picks.js';
import { readFolderHandle } from '../../../data/local-folder.js';
import {
  keepLocalFile,
  keptLocalFileInTime,
  localHandlesAvailable,
  readKeptLocalFile,
  readPermissionOf,
} from '../../library/local-file-handles.js';
import { isPlainRecord, requireMethod } from '../../../utils/exact-record.js';
import { ContractError, failureDetailsText } from '../../../utils/errors.js';
import { formatCountOf, formatCompactCount, formatOpenCells } from '../../../utils/format-units.js';
import { askedCellsOf } from '../../../data/cell-subset-policy.js';
import { isHostSideStatus } from '../../../formats/io/byte-source.js';
import { awaitWithSignal, isCancellation, cancelled, onAbort } from '../../../utils/abort.js';
import { noteSeenAddress } from './seen-addresses.js';
import { LINK_IS_A_SESSION } from '../../../data/link-source.js';
import { lowerFirst } from '../../../utils/text-case.js';

const CONNECTION_OPTION_KEYS = Object.freeze([
  'clearDataset',
  'dataSourceManager',
  'datasetIntents',
  'dom',
  'noneDatasetValue',
  'openSession',
  'populateDatasetDropdown'
]);

function requireExactOptions(options) {
  if (!isPlainRecord(options)) {
    throw new ContractError('dataset-connections-options', 'Dataset connections options must be a plain object.');
  }
  const ownKeys = Reflect.ownKeys(options);
  if (
    ownKeys.some(key => typeof key !== 'string') ||
    ownKeys.some(key => {
      const descriptor = Object.getOwnPropertyDescriptor(options, key);
      return (
        descriptor === undefined ||
        descriptor.enumerable !== true ||
        !Object.hasOwn(descriptor, 'value')
      );
    })
  ) {
    throw new ContractError('dataset-connections-options-fields',
      'Dataset connections options must use enumerable own data fields.'
    );
  }
  const actual = ownKeys.sort();
  const expected = [...CONNECTION_OPTION_KEYS].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    throw new ContractError('dataset-connections-options-keys',
      `Dataset connections options must contain exactly: ` +
      `${expected.join(', ')}.`
    );
  }
}

function requireFunction(value, label) {
  if (typeof value !== 'function') {
    throw new ContractError('dataset-connections-function', `${label} must be a function.`);
  }
  return value;
}

function requireSource(source, sourceType, label) {
  for (const method of [
    'connect',
    'createConnectionCandidate',
    'disconnect',
    'getConnectionInfo',
    'getType',
    'listDatasets'
  ]) {
    requireMethod(source, method, label);
  }
  if (source.getType() !== sourceType) {
    throw new ContractError('dataset-connections-source-type', `${label} must own source type "${sourceType}".`);
  }
  // The address bar holds a link as it is read, with any access key it
  // carries (`formats/io/link-credentials.js`); everything else the link's
  // public form.
  if (sourceType === 'link') requireMethod(source, 'getAddressLocator', label);
  return source;
}

function requireControlGroup(dom, keys, label) {
  const values = keys.map(key => dom[key]);
  const present = values.filter(value => value !== undefined).length;
  if (present === 0) return null;
  if (present !== keys.length) {
    throw new ContractError('dataset-connections-control-group',
      `${label} controls must provide together: ${keys.join(', ')}.`
    );
  }
  for (const [index, value] of values.entries()) {
    if (value === null || typeof value !== 'object') {
      throw new ContractError('dataset-connections-element', `${label} ${keys[index]} must be a DOM element.`);
    }
  }
  return Object.fromEntries(keys.map((key, index) => [key, values[index]]));
}

/** The datasets a connection holds and could not read to list them. */
function unlistedOf(source) {
  return source.unlistedDatasets?.() ?? [];
}

function requireDatasetInventory(value, sourceType) {
  if (!Array.isArray(value)) {
    throw new ContractError('dataset-connection-list',
      `${sourceType} connection must publish a dataset array.`
    );
  }
  const seen = new Set();
  return value.map((metadata, index) => {
    if (
      metadata === null ||
      typeof metadata !== 'object' ||
      Array.isArray(metadata)
    ) {
      throw new ContractError('dataset-connection-entry',
        `${sourceType} dataset ${index} must be metadata.`
      );
    }
    const id = validateDatasetId(
      metadata.id,
      `${sourceType} dataset ${index} id`
    );
    if (seen.has(id)) {
      throw new ContractError('dataset-connection-twice',
        `${sourceType} connection published duplicate dataset id "${id}".`
      );
    }
    validateDatasetSummary(metadata, sourceType);
    seen.add(id);
    return metadata;
  });
}

/**
 * The causes a data-source failure can be told apart into, and what each one
 * asks the user to do next.
 *
 * The loader already publishes the difference: `DataSourceError` carries a
 * `code`, and a transport failure carries the HTTP status the server answered
 * with. Everything below is read from those fields — nothing is inferred from
 * an error message, because message text is engine-specific and a UI that
 * sniffed it would be guessing.
 *
 * `unreachable` is deliberately one bucket for two causes. A request that never
 * completed (offline, DNS, CORS) and a request whose body was not a Cellucid
 * document both arrive as `NETWORK_ERROR` with no status, and `fetchJson()`
 * discards which of the two it was. Rather than guess, the sentence names both
 * possibilities and asks the user to check both.
 *
 * `too-large` is the row that must not be folded into `unreadable`. A byte
 * ceiling fires on a perfectly valid file that is merely bigger than the
 * browser will take, so "write it again" is the one action guaranteed to fail:
 * the user regenerates a byte-identical file and meets the identical wall.
 * The loader tells the two apart — `TOO_LARGE` is published by whichever
 * ceiling refused — so the UI does not have to guess.
 */
const DATA_SOURCE_FAILURES = Object.freeze({
  'not-found': Object.freeze({
    // Asking again meets the same answer.
    settled: true,
    cause:
      'nothing is published at that address (the server answered "not '
      + 'found").',
    action: 'Check the address for a typo, then try again.'
  }),
  refused: Object.freeze({
    // Asking again meets the same answer.
    settled: true,
    cause: 'the server refused access.',
    action: 'Check that the data is shared publicly, then try again.'
  }),
  rejected: Object.freeze({
    // Asking again meets the same answer.
    settled: true,
    cause: 'the server rejected the request.',
    action: 'Check the address, then try again.'
  }),
  server: Object.freeze({
    // It may pass: asking again can succeed.
    settled: false,
    cause: 'the host is not answering: a problem on its side, not with the address or with Cellucid.',
    action: 'It usually passes; try again later.'
  }),
  'too-large': Object.freeze({
    // Asking again meets the same answer.
    settled: true,
    cause: 'what is published there is larger than Cellucid opens in a browser.',
    action:
      'Serve it with the Cellucid server, or publish a smaller file, then '
      + 'try again.'
  }),
  unreadable: Object.freeze({
    // Asking again meets the same answer.
    settled: true,
    cause: 'what is published there is not in a format Cellucid can read.',
    action: 'Write it again with anndata (or cellucid.prepare), then try again.'
  }),
  unreachable: Object.freeze({
    // It may pass: asking again can succeed.
    settled: false,
    cause:
      'nothing readable came back — the connection may have failed, or that ' +
      'address may not hold Cellucid data.',
    action: 'Check your network and the address, then try again.'
  })
});

/**
 * What to say when the loader published no cause at all. Naming one anyway
 * would be an invention: an error with no kind and no status is as likely to be
 * a broken invariant inside Cellucid as anything on the network. A refusal
 * that asking again cannot change is never left here: it carries its cause
 * (a kind, or a sentence of its own: `explainedFailure`), as a subsample this
 * dataset cannot be read with does (`subsample-plan.js` `subsampleRefused`).
 */
const UNCLASSIFIED_DATA_SOURCE_ACTION =
  'Try again; if it keeps failing, check the address and your connection.';

/**
 * Name the cause one loader Error stands for, or null when it published none.
 *
 * @param {unknown} error
 * @returns {string|null}
 */
export function classifyDataSourceFailure(error) {
  if (error instanceof AggregateError && error.errors.length > 0) {
    return classifyDataSourceFailure(error.errors[0]);
  }
  if (!(error instanceof Error)) return null;
  // A host fault says who is at fault (`hostFaultFailure`): one that may
  // pass (the host failing, limiting or refusing this network for now, this
  // computer offline) is never settled, whatever its status.
  const fault = error.details?.hostFault?.kind;
  if (fault === 'offline' || fault === 'connection') return 'unreachable';
  if (PASSING_HOST_FAULTS.has(fault)) return 'server';
  const kind = typeof error.kind === 'string' ? error.kind : null;
  if (kind === 'NOT_FOUND' || kind === 'FILE_NOT_FOUND') return 'not-found';
  if (kind === 'PERMISSION_DENIED') return 'refused';
  if (kind === 'TOO_LARGE') return 'too-large';
  if (
    kind === 'INVALID_FORMAT' ||
    kind === 'VALIDATION_ERROR' ||
    kind === 'UNSUPPORTED'
  ) {
    return 'unreadable';
  }
  const details = error.details;
  const status =
    details !== null &&
    typeof details === 'object' &&
    Number.isInteger(details.status)
      ? details.status
      : null;
  if (status === null) return kind === 'NETWORK_ERROR' ? 'unreachable' : null;
  if (status === 404) return 'not-found';
  if (status === 401 || status === 403) return 'refused';
  // A host that timed the request out or turns this network away for now
  // (408, 429) fails on its side, as a 5xx does: asking again may succeed.
  if (isHostSideStatus(status)) return 'server';
  if (status >= 400) return 'rejected';
  return 'unreachable';
}

/**
 * One sentence a bench scientist can act on, naming what is wrong and what to
 * do next without quoting a URL, a status line or a compression term.
 *
 * @param {string} subject - Noun phrase for what failed, e.g. `Sample datasets`
 * @param {string} verb - How it failed, e.g. `could not be loaded`
 * @param {unknown} error
 * @returns {string}
 */
export function describeDataSourceFailure(subject, verb, error) {
  if (typeof subject !== 'string' || subject.length === 0) {
    throw new ContractError('source-failure-subject',
      'Data source failure subject must be a non-empty string.'
    );
  }
  if (typeof verb !== 'string' || verb.length === 0) {
    throw new ContractError('source-failure-verb', 'Data source failure verb must be a non-empty string.');
  }
  return `${subject} ${verb}${failureReason(error)}`;
}

/**
 * The datasets of a catalog that could not be listed (`unlistedDatasets`),
 * each named, with why in the words of `describeDataSourceFailure`; those of
 * one reason share a sentence. A fault that is no dataset's own (this
 * computer offline, their host failing) is one reason for all it met.
 *
 * @param {ReadonlyArray<{name: string, error: Error}>} unlisted
 * @param {{all?: boolean}} [options] - `all`: they are every dataset of the catalog, so one reason names none of them
 * @returns {string}
 */
export function describeUnlistedDatasets(unlisted, { all = false } = {}) {
  /** @type {Map<string, Array<{name: string, cause: unknown}>>} */
  const byReason = new Map();
  for (const { name, error } of unlisted) {
    const cause = error?.details?.cause ?? error;
    const fault = describeHostFault(cause, 'these datasets');
    const reason = fault !== null && PASSING_HOST_FAULTS.has(fault.kind) ? `: ${fault.sentence}` : failureReason(cause);
    byReason.set(reason, [...byReason.get(reason) ?? [], { name, cause }]);
  }
  return [...byReason].map(([reason, met]) => {
    if (met.length === 1) return `“${met[0].name}” could not be listed${failureReason(met[0].cause)}`;
    if (all && byReason.size === 1) return `none of the ${formatCountOf(met.length, 'dataset')} could be listed${reason}`;
    return `${formatNameList(met.map(({ name }) => `“${name}”`))} could not be listed${reason}`;
  }).join(' ');
}

/** Names as one phrase: "a", "a and b", "a, b and c". */
export function formatNameList(names) {
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** What follows the subject and verb: `: why. What to do.`, or `. What to do.` */
function failureReason(error) {
  // One dataset of a listing that could not be listed (`anndata-catalog.js`):
  // named by its id, with its own cause said as any other (not the store's
  // URL).
  const unlisted = error?.details?.unlisted;
  if (typeof unlisted === 'string' && error.details.cause !== undefined) {
    return `: “${unlisted}” could not be listed${failureReason(error.details.cause)}`;
  }
  // A failure written for the person (a link naming several files, a file
  // with no cells) already says what is wrong and what to do.
  if (isExplainedFailure(error)) return `: ${explainedSentence(error)}`;
  // A host's answer says whose problem it is (`describeHostFault`).
  const fault = describeHostFault(error);
  if (fault !== null) return `: ${fault.sentence}`;
  const failure = classifyDataSourceFailure(error);
  if (failure === null) return `. ${UNCLASSIFIED_DATA_SOURCE_ACTION}`;
  const { cause, action } = DATA_SOURCE_FAILURES[failure];
  return `: ${cause} ${action}`;
}

/**
 * Whether asking again cannot change a failure's cause (`DATA_SOURCE_FAILURES`
 * `settled`: an address with nothing there, a refusal, a file Cellucid does
 * not read, a request this dataset cannot do) or it may pass (no answer, a
 * server's own problem). One classification says both the wording and this.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isSettledDataSourceFailure(error) {
  const failure = classifyDataSourceFailure(error);
  return failure !== null && DATA_SOURCE_FAILURES[failure].settled;
}

/** A link's dataset did not open, at startup or from the address bar: the sentence `describeOpeningFailure` completes. */
export const LINK_DATASET_UNREAD = 'Cellucid could not read the dataset this link opens.';

/** A link's session could not be read, at startup or from the address bar: as `LINK_DATASET_UNREAD`. */
export const LINK_SESSION_UNREAD = 'Cellucid could not read the session this link opens.';

/**
 * What a failed opening over the empty viewer says (the startup opening of
 * the data the address names): the reason itself, and whether trying again
 * can help.
 *
 * - A failure written for the person (`isExplainedFailure`: a file with no
 *   embedding, a folder without `datasets.json`, a file that is not shared)
 *   is said as it is.
 * - A failure the loader classified (`classifyDataSourceFailure`) is the
 *   opening's sentence with its cause and what to do.
 * - Anything else is the opening's sentence and the ways on.
 *
 * Either is settled (trying again meets it again) when its cause is one
 * asking again cannot change (`isSettledDataSourceFailure`).
 *
 * @param {string} sentence - What failed, as one sentence ending in "."
 *   ("Cellucid could not read the data this link points to.")
 * @param {unknown} error
 * @param {{withoutLink: boolean}} options - `withoutLink`: the address names
 *   the data, and Cellucid can be opened without it
 * @returns {{summary: string, settled: boolean}}
 */
export function describeOpeningFailure(sentence, error, { withoutLink }) {
  if (typeof sentence !== 'string' || !sentence.endsWith('.')) {
    throw new ContractError('opening-failure-sentence', 'An opening failure sentence must be one sentence ending in ".".');
  }
  const failure = classifyDataSourceFailure(error);
  if (isExplainedFailure(error)) {
    // Settled when its cause is ("Google has limited downloads of this file
    // for now" is not: no answer may pass).
    return { summary: explainedSentence(error), settled: isSettledDataSourceFailure(error) };
  }
  const fault = describeHostFault(error);
  if (fault !== null) return { summary: fault.sentence, settled: !PASSING_HOST_FAULTS.has(fault.kind) };
  if (failure !== null) {
    const { cause, action } = DATA_SOURCE_FAILURES[failure];
    return { summary: `${sentence.slice(0, -1)}: ${cause} ${action}`, settled: isSettledDataSourceFailure(error) };
  }
  return {
    summary: `${sentence} ${withoutLink ? 'Try again, or open Cellucid without it.' : 'Try again, or open other data.'}`,
    settled: false
  };
}


/**
 * The raw text of a failure, for its notification's Details and the console:
 * the notification itself says one sentence (`describeDataSourceFailure`).
 * An unclassified failure is as likely to be a broken invariant inside
 * Cellucid as a transport problem, and then its message is the only evidence
 * anyone has, so it is always kept, never quoted in the sentence.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function dataSourceFailureDetails(error) {
  return failureDetailsText(error);
}

/**
 * A failure said in one sentence for the person, with the error behind it as
 * its cause: the opening's notification shows the sentence and folds the
 * cause under Details.
 *
 * @param {string} sentence
 * @param {unknown} cause
 * @returns {Error}
 */
function saidFailure(sentence, cause) {
  return explainedFailure(
    sentence,
    dataSourceCodeOf(cause, 'opening-failed'),
    null,
    { cause }
  );
}

/**
 * Why a typed remote server address cannot be tried, or null when it can.
 *
 * The source's own validator decides; this only turns its refusal into a
 * sentence that says where the right address comes from.
 *
 * @param {string} value
 * @returns {string|null}
 */
function describeRemoteAddressProblem(value) {
  try {
    validateRemoteServerUrl(value);
    return null;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    const reason = lowerFirst(error.message);
    return `The remote server address was not tried: ${reason}. Use the bare `
      + 'address the server prints as Local URL.';
  }
}

/**
 * Why a typed GitHub repository path cannot be tried, or null when it can.
 *
 * @param {string} value
 * @returns {string|null}
 */
function describeDataLinkProblem(value) {
  try {
    getProviderRegistry().resolve(value);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * The three ways a local dataset arrives (`data/input-formats.js` layouts):
 * one file that is the container itself (an `.h5ad`), a ZIP archive holding a
 * store (a `.zarr.zip`), or a store folder. The file inputs and a drop onto
 * the viewer share them, so a dropped file is read, validated, reported and
 * superseded exactly as a picked one is. What each is is decided by the
 * reader from its content.
 */
const LOCAL_LOADERS = Object.freeze({
  file: Object.freeze({
    loadMethod: DATA_LOAD_METHODS.LOCAL_FILE,
    load: (source, files, handle) =>
      source.loadFromFile(files.length === 1 ? files[0] : null, { handle })
  }),
  zip: Object.freeze({
    loadMethod: DATA_LOAD_METHODS.LOCAL_ZIP,
    load: (source, files, handle) =>
      source.loadFromFile(files.length === 1 ? files[0] : null, { handle })
  }),
  folder: Object.freeze({
    loadMethod: DATA_LOAD_METHODS.LOCAL_FOLDER,
    load: (source, files, handle) => source.loadFromFolder(files, { handle })
  })
});

/**
 * What File… opens and what Folder… is for, from the registry: "Choose an
 * .h5ad file or a .zarr.zip archive, or choose Folder… for a .zarr folder or
 * a Cell Ranger outs/ folder."
 *
 * @returns {string}
 */
function describePickableFiles() {
  return `Choose ${openableNamesText({ layouts: ['file', 'zip'] })}, ` +
    `or choose Folder… for ${openableNamesText({ layouts: ['folder'] })}.`;
}

/**
 * An address as the connection line shows it: `localhost:8777`,
 * `theislab.github.io/…/catalog/`; text that is not a web address (`hf:…`,
 * `GSE123456`) is shown as it is.
 *
 * @param {string} address
 * @returns {string}
 */
export function shortAddress(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return address;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return address;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length === 0) return url.host;
  const last = `${parts.at(-1)}${url.pathname.endsWith('/') ? '/' : ''}`;
  return parts.length === 1 ? `${url.host}/${last}` : `${url.host}/…/${last}`;
}

/**
 * The cells an opening opened, as the dataset picker says them
 * (`formatOpenCells`): those it was asked for, of the dataset's cells. A
 * progressive opening shows a first view and grows to them
 * (`cell-subset-policy.js` `askedCellsOf`), so the cells open when it is
 * announced are only its first step's.
 *
 * @param {Object|null} subset - `AnnDataFileSource.getCellSubset()`, null for a source without one
 * @param {number} openCells - the cells open now (`stats.n_cells`)
 * @returns {string}
 */
function openedCellsText(subset, openCells) {
  if (subset === null) return formatOpenCells(openCells, null, formatCompactCount);
  const asked = askedCellsOf(subset);
  const growing = subset.growth != null || subset.chunks?.target != null;
  const cells = asked !== null ? asked.spec.k : growing ? subset.nObs : subset.kept?.length ?? subset.nObs;
  return formatOpenCells(cells, subset.nObs, formatCompactCount);
}

/**
 * Why a folder picked with the folder dialog cannot be a Zarr store although
 * it may be one, or null. A Zarr v2 store keeps its metadata in files whose
 * names start with "." (`.zgroup`, `.zattrs`, `.zarray`, `.zmetadata`), and
 * some browsers' folder dialogs (Safari's) leave every such file out. A
 * listing with no hidden file at all and no Zarr v3 `zarr.json` that is a
 * Zarr store by its content -- a `.zarr` folder, or one holding chunks,
 * named by their grid position (`0.0`, `0/1`) -- is that case: the same
 * folder dropped on the page, or zipped, is read whole. Any other listing
 * (a folder of `.loom` files, a BPCells matrix) is no Zarr store, and the
 * reader says what it holds.
 *
 * @param {ArrayLike<File>} files - As the folder input lists them
 * @returns {string|null}
 */
export function describeHiddenMetadataProblem(files) {
  const paths = Array.from(files, file => (
    typeof file?.webkitRelativePath === 'string' && file.webkitRelativePath !== ''
      ? file.webkitRelativePath
      : String(file?.name ?? '')
  ));
  // A folder another format knows by its files (a Cell Ranger outs/ folder)
  // is no Zarr store missing its metadata.
  const known = folderFormatOfPaths(paths);
  if (known !== null && inputFormat(known.format).container !== 'zarr') return null;
  const hasHidden = paths.some(path => path.split('/').some(part => part.startsWith('.')));
  // A Zarr v3 store's metadata (`zarr.json`) is not hidden.
  const visibleMarkers = folderMarkersOf('zarr').filter(marker => !marker.startsWith('.'));
  const hasVisibleMarker = paths.some(path => visibleMarkers.includes(path.split('/').at(-1)));
  if (paths.length === 0 || hasHidden || hasVisibleMarker) return null;
  const chunkName = /^\d+(\.\d+)*$/;
  if (known === null && !paths.some(path => chunkName.test(path.split('/').at(-1)))) return null;
  return 'This browser left out the folder\'s hidden files (names starting with "."), '
    + 'where a Zarr v2 store keeps its metadata. Drag the folder onto the page, '
    + 'or open its .zarr.zip.';
}

/**
 * @param {Object} options
 * @param {(options?: {asked?: boolean}) => Promise<boolean>} options.clearDataset - `asked`: the person was
 *   asked already about the work this loses
 * @param {Object} options.dataSourceManager
 * @param {{
 *   activate: (intent: Object, datasetId: string, sourceType: string,
 *     loadMethod: string, source: Object) => Promise<boolean>,
 *   begin: (pending: {value: string|null, label: string}) => Object,
 *   onAction: (listener: () => void) => (() => void),
 *   opensFrom: (sourceType: string) => boolean,
 *   owns: (intent: Object) => boolean,
 *   settle: (intent: Object) => void,
 *   settled: () => boolean,
 *   stopOpeningFrom: (sourceType: string) => void,
 *   whenSettled: () => Promise<void>
 * }} options.datasetIntents The dataset controls' intent owner: every
 *   dataset change made here is one of its intents. `onAction` hears each
 *   thing the person does that decides the dataset; `opensFrom`: whether the
 *   dataset loading now was picked from that source's in the dataset list;
 *   `stopOpeningFrom` stops that one, as its Cancel does.
 * @param {Object} options.dom
 * @param {string} options.noneDatasetValue
 * @param {() => Promise<boolean>} options.populateDatasetDropdown
 */
export function initDatasetConnections(options) {
  requireExactOptions(options);
  const {
    clearDataset,
    dataSourceManager,
    datasetIntents,
    dom,
    noneDatasetValue,
    openSession,
    populateDatasetDropdown
  } = options;
  if (datasetIntents === null || typeof datasetIntents !== 'object') {
    throw new ContractError('dataset-connections-coordinator', 'Dataset connections require the dataset intent owner.');
  }
  for (const method of [
    'activate',
    'begin',
    'onAction',
    'opensFrom',
    'owns',
    'settle',
    'settled',
    'stopOpeningFrom',
    'whenSettled'
  ]) {
    requireMethod(datasetIntents, method, 'Dataset intent owner');
  }
  requireFunction(clearDataset, 'Dataset clear owner');
  requireFunction(openSession, 'Session address opener');
  requireFunction(
    populateDatasetDropdown,
    'Dataset catalog population owner'
  );
  if (!isPlainRecord(dom)) {
    throw new ContractError('dataset-connections-dom', 'Dataset connections DOM must be a plain object.');
  }
  validateDatasetId(noneDatasetValue, 'None dataset control value');
  for (const method of [
    'getCurrentSourceType',
    'getSource',
    'registerSource',
    'unregisterSource'
  ]) {
    requireMethod(
      dataSourceManager,
      method,
      'Dataset connections dataSourceManager'
    );
  }

  const notifications = notices;
  const datasetSelect = dom.select;
  if (
    datasetSelect === null ||
    typeof datasetSelect !== 'object' ||
    typeof datasetSelect.focus !== 'function'
  ) {
    throw new ContractError('dataset-connections-select',
      'Dataset connections select must be a focusable DOM element.'
    );
  }
  const view = datasetSelect.ownerDocument?.defaultView ?? null;
  const lifecycleController = new AbortController();
  const activeOperations = new Set();
  /**
   * Openings this module began (`data/opening-progress.js`), each with what
   * stops its work. Destroying the module stops that work and ends the
   * openings: it then waits only for operations told to stop, never for a
   * read or a connection to answer on its own.
   * @type {Map<Object, () => void>}
   */
  const activeOpenings = new Map();
  const operationInvalidators = new Set();
  /** What shows each connection's line again (`showConnection`), on every dataset change too. @type {Set<() => void>} */
  const connectionLines = new Set();
  let destroyed = false;
  let destroyPromise = null;

  function assertAlive() {
    if (destroyed) {
      throw cancelled('superseded',
        'Dataset connection controls were destroyed.'
      );
    }
  }

  function trackOperation(work) {
    const promise = Promise.resolve(work);
    activeOperations.add(promise);
    const retire = () => activeOperations.delete(promise);
    promise.then(retire, retire);
    return promise;
  }

  function launchOperation(operation, label) {
    let work;
    try {
      work = operation();
    } catch (error) {
      work = Promise.reject(error);
    }
    const promise = trackOperation(work);
    void promise.catch(error => {
      if (destroyed || isCancellation(error)) return;
      debug.error(`[UI] ${label}: ${failureDetailsText(error)}`, error);
    });
    return promise;
  }

  function listen(target, eventName, listener) {
    requireMethod(target, 'addEventListener', 'Dataset connection control');
    const guardedListener = (...args) => {
      if (destroyed) return;
      return listener(...args);
    };
    target.addEventListener(eventName, guardedListener, {
      signal: lifecycleController.signal
    });
  }

  // Every data-source control ships disabled in `index.html`, because until
  // this module has attached its listeners a click on one is discarded without
  // a request, a message or a trace. A control is admitted only once the
  // listener that acts on it exists, and every admitted control is retired
  // again when those listeners are aborted.
  const admittedControls = new Set();

  function admitControls(...controls) {
    for (const control of controls) {
      if (control === null || typeof control !== 'object') {
        throw new ContractError('dataset-connections-element',
          'A wired dataset connection control must be a DOM element.'
        );
      }
      admittedControls.add(control);
      setControlAvailability(control, null);
    }
  }

  /** Why a connection control is off once its listeners are gone. */
  const CONNECTION_RETIRED = 'the data connections stopped with the page; reload the page to use them';

  function retireAdmittedControls() {
    for (const control of admittedControls) setControlAvailability(control, CONNECTION_RETIRED);
    admittedControls.clear();
  }

  /**
   * What is opened is shown from the first moment by the opening progress
   * (the startup overlay, or a notification with Cancel); the source and the
   * dataset change that read it join this opening. `cancel` is what the
   * person's Cancel does; `stop` ends the work at once when this module is
   * destroyed (`cancel` by default).
   *
   * @param {string} title
   * @param {{cancel: () => void, stop?: () => void}} ends
   */
  function beginShownOpening(title, { cancel, stop = cancel }) {
    assertAlive();
    const opening = beginOpening({ title, onCancel: cancel });
    activeOpenings.set(opening, stop);
    return opening;
  }

  /**
   * End it: `complete` with what was opened (a sentence), `fail` with why:
   * a sentence of its own, or the error (`saidFailure` for a sentence with
   * the error behind it), which the opening's notification shortens. `more`
   * is what else the ending says (`opening-progress.js` `end`: `listed`;
   * `fail`: its summary and ways on).
   */
  function settleShownOpening(method, opening, outcome, more = undefined) {
    if (destroyed) return;
    activeOpenings.delete(opening);
    if (method === 'complete') opening.end(outcome, more);
    else opening.fail(outcome, more);
  }

  /** End it with nothing to say: superseded, or explained where it failed. */
  function dismissShownOpening(opening) {
    activeOpenings.delete(opening);
    opening.dismiss();
  }

  async function populate() {
    assertAlive();
    const outcome = await populateDatasetDropdown();
    assertAlive();
    if (!isPlainRecord(outcome)) {
      throw new ContractError('dataset-catalog-outcome',
        'Dataset catalog population must publish one exact outcome.'
      );
    }
    const keys = Reflect.ownKeys(outcome);
    if (
      outcome.status === 'ready' &&
      keys.length === 1 &&
      keys[0] === 'status'
    ) {
      return;
    }
    if (
      outcome.status === 'superseded' &&
      keys.length === 1 &&
      keys[0] === 'status'
    ) {
      throw cancelled('superseded',
        'Dataset catalog publication was superseded.'
      );
    }
    if (
      outcome.status === 'failed' &&
      keys.length === 2 &&
      keys.includes('error') &&
      keys.includes('status') &&
      outcome.error instanceof Error
    ) {
      throw outcome.error;
    }
    throw new ContractError('dataset-catalog-outcome-value',
      'Dataset catalog population published a malformed outcome.'
    );
  }

  /**
   * Bring the dataset list up to date, by itself. What it waits on (the
   * samples' host) and why it fails are said where the list is: the opening
   * or the Disconnect it follows has ended, whatever becomes of it.
   */
  async function refreshDatasetList() {
    try {
      await populateDatasetDropdown();
    } catch (error) {
      if (destroyed || isCancellation(error)) return;
      debug.error(`[UI] The dataset list could not be refreshed: ${failureDetailsText(error)}`, error);
    }
  }

  /**
   * A file or folder is a dataset change from the moment it is chosen. Its
   * intent is begun before the file is read, so the load in flight stops at
   * once, the select shows what is being opened, and a choice made while the
   * file is still being read replaces it instead of being overwritten by it
   * when the read finishes.
   *
   * @param {{label: string,
   *   readFiles: (options: {signal: AbortSignal}) => Promise<ArrayLike<File>>,
   *   handle?: FileSystemHandle|Promise<FileSystemHandle|null>|null}} selection
   *   `label` names the choice while it is read; `readFiles` yields its files,
   *   and runs under the choice's own intent (a dropped folder is listed
   *   there; `signal` stops the listing on Cancel or a newer choice);
   *   `handle`, where the browser gave one, is kept once the dataset opened
   *   (`app/library/local-file-handles.js`).
   * @param {{loadMethod: string,
   *   load: (source: Object, files: ArrayLike<File>, handle: FileSystemHandle|null) => Promise<Object>}} loader
   * @returns {Promise<boolean>} Whether the choice is the dataset open now.
   */
  async function loadLocalUserSelection(selection, loader) {
    const intent = datasetIntents.begin({
      label: `Opening ${selection.label}…`,
      value: null
    });
    try {
      return await loadLocalUserSelectionForIntent(intent, selection, loader);
    } finally {
      datasetIntents.settle(intent);
    }
  }

  async function loadLocalUserSelectionForIntent(
    intent,
    { label, readFiles, handle = null },
    { loadMethod, load }
  ) {
    const assertCurrentSelection = () => {
      if (destroyed || !datasetIntents.owns(intent)) {
        throw cancelled('superseded',
          'Local dataset selection was superseded.'
        );
      }
    };

    const registeredSource = dataSourceManager.getSource('local-user');
    if (registeredSource === null) {
      notifications.error('User data source is not available.', {
        category: 'data'
      });
      return false;
    }
    for (const method of [
      'createSelectionCandidate',
      'disconnect',
      'getType'
    ]) {
      requireMethod(
        registeredSource,
        method,
        'Registered local-user source'
      );
    }
    const userSource = registeredSource.createSelectionCandidate();
    if (
      userSource === registeredSource ||
      userSource === null ||
      typeof userSource !== 'object' ||
      userSource.getType() !== 'local-user' ||
      typeof userSource.disconnect !== 'function'
    ) {
      throw new ContractError('local-source-candidate',
        'Local-user selection candidate must be one isolated local-user source.'
      );
    }
    // The activation joins this request, so a file that cannot be read is
    // reported as a failed load too, and the duration includes reading it.
    const dataLoad = analytics.openDataLoad(loadMethod, 'local-user');
    // Listing a folder of many files takes a while: Cancel and a newer
    // choice stop it where it is, as they stop the read after it.
    const listing = new AbortController();
    // Whether the person stopped this choice (its opening's Cancel).
    let cancelledByPerson = false;
    const localOpening = beginShownOpening(label, {
      cancel: () => {
        cancelledByPerson = true;
        listing.abort();
        userSource.disconnect();
      }
    });
    /**
     * Whether this choice was stopped: by the person, by a newer choice, or
     * with the page. Whatever ends it then ends it in silence, a read that
     * failed after it included; a cancellation while it was not stopped
     * reached it from under it (`unaskedStopFailure`).
     */
    const choiceStopped = () =>
      destroyed || cancelledByPerson || intent.transaction.signal.aborted || !datasetIntents.owns(intent);
    // A newer dataset choice cancels the read itself, not only its result:
    // the candidate's disconnect retires a parsed file instead of adopting
    // it. Once read, the candidate is the activation's, which stops itself.
    let reading = true;
    // The opening is left to the newer choice at once, whatever this one has
    // come to: an opening held until the activation has unwound would be the
    // newer one's too, which would join it as an inner layer, and a newer
    // file refused meanwhile would be said nowhere.
    const stopLettingGo = onAbort(intent.transaction.signal, () => {
      if (reading) {
        listing.abort();
        userSource.disconnect();
      }
      if (destroyed) return;
      dismissShownOpening(localOpening);
    });
    let candidatePublished = false;
    try {
      let metadata;
      let files;
      try {
        try {
          files = await readFiles({ signal: listing.signal });
        } catch (error) {
          if (listing.signal.aborted) {
            throw cancelled('superseded',
              'The local dataset selection was stopped while it was listed.'
            );
          }
          throw error;
        }
        assertCurrentSelection();
        // The source keeps the handle of what it read: what a save into the folder writes through.
        const openedHandle = await Promise.resolve(handle).catch(() => null);
        metadata = await load(userSource, files, openedHandle);
      } finally {
        reading = false;
      }
      assertCurrentSelection();
      const ready = await datasetIntents.activate(
        intent,
        userSource.datasetId,
        'local-user',
        loadMethod,
        userSource
      );
      // The activation settled the request it joined; this closes it when the
      // selection was already current and nothing was activated.
      dataLoad.cancel();
      assertCurrentSelection();
      if (ready !== true) {
        // The activation has already explained its failure next to the
        // dataset select; a second toast would repeat it.
        userSource.disconnect();
        dismissShownOpening(localOpening);
        return false;
      }
      if (dataSourceManager.getSource('local-user') !== userSource) {
        throw Object.assign(new Error(
          'Local-user activation did not adopt its isolated source candidate.'
        ), { code: 'local-source-not-adopted' });
      }
      candidatePublished = true;
      settleShownOpening(
        'complete',
        localOpening,
        `Opened ${metadata.name}: ${openedCellsText(userSource.getAnnDataSource()?.getCellSubset?.() ?? null, metadata.stats.n_cells)}`
      );
      void refreshDatasetList();
      // What it was opened from reopens with one click later, where the
      // browser gave its handle.
      if (handle !== null && localHandlesAvailable(view)) {
        void keepLocalFile(userSource.datasetId, {
          handle,
          files,
          kind: loadMethod === DATA_LOAD_METHODS.LOCAL_FOLDER ? 'folder' : 'file'
        });
      }
      return true;
    } catch (error) {
      if (destroyed) {
        dataLoad.cancel();
        const adopted =
          dataSourceManager.getSource('local-user') === userSource;
        if (!candidatePublished && !adopted) userSource.disconnect();
        return false;
      }
      if (choiceStopped() || isChangeStop(error, false)) {
        dataLoad.cancel();
        // A candidate the activation already registered is the live
        // dataset's source until the newer choice replaces it, which retires
        // it then.
        const adopted =
          dataSourceManager.getSource('local-user') === userSource;
        if (!candidatePublished && !adopted) userSource.disconnect();
        dismissShownOpening(localOpening);
        return false;
      }
      const failure = isCancellation(error) ? unaskedStopFailure(error) : error;
      dataLoad.fail(failure);
      if (!candidatePublished) userSource.disconnect();
      debug.error(`[UI] Failed to load user data: ${failureDetailsText(failure)}`, failure);
      settleShownOpening('fail', localOpening, failure);
      return false;
    } finally {
      stopLettingGo();
    }
  }

  // One "Open…" button with a File… / Folder… menu: a browser's dialog
  // picks files or one folder, never both. What was picked decides how it is
  // read.
  /** @type {{pick: (kind: 'file'|'folder') => Promise<import('./local-picks.js').LocalPick|null>, open: (pick: import('./local-picks.js').LocalPick) => Promise<boolean>}|null} */
  let localPicks = null;
  const openMenu = requireControlGroup(
    dom,
    [
      'userDataOpenBtn',
      'userDataOpenMenu',
      'userDataFileItem',
      'userDataFolderItem',
      'userDataFileInput',
      'userDataFolderInput'
    ],
    'Open file or folder'
  );
  if (openMenu !== null) {
    const {
      userDataOpenBtn,
      userDataOpenMenu,
      userDataFileItem,
      userDataFolderItem,
      userDataFileInput,
      userDataFolderInput
    } = openMenu;
    // File… offers every single-file format the registry names, and Cellucid's own files.
    userDataFileInput.accept = filePickerAccept();
    /**
     * A pick refused before it could open: said as an opening's failure is,
     * and withdrawn as one is when the next opening begins.
     */
    const refusePick = (kind, message) => {
      getOpeningProgress().untilNextOpening(
        notifications.error(message, { category: 'data', title: `Cannot open this ${kind}` })
      );
      return false;
    };
    /**
     * Open what was picked, by what it is. Cellucid's own files
     * (`CELLUCID_FILES`) go where they belong: a library file to My
     * datasets' Import, a session file to the Session's Open… (its dataset
     * opened with it).
     *
     * @param {import('./local-picks.js').LocalPick} pick
     * @returns {Promise<boolean>} Whether it is the dataset open now.
     */
    const openPick = async ({ kind, name, files, handle }) => {
      if (destroyed) return false;
      if (kind === 'folder') {
        const hidden = files === null ? null : describeHiddenMetadataProblem(files);
        if (hidden !== null) return refusePick(kind, hidden);
        return loadLocalUserSelection({
          label: name,
          readFiles: files === null
            ? ({ signal }) => readFolderHandle(handle, { signal })
            : async () => files,
          handle
        }, LOCAL_LOADERS.folder);
      }
      const [file] = files;
      const own = cellucidFileOfName(file.name);
      if (own !== null) {
        if (own.id === 'library') importLibraryFile(file);
        else if (!openSessionFile(file)) refusePick(kind, own.said);
        return false;
      }
      const layout = localFileLayout(file);
      if (layout === null) {
        return refusePick(kind, `"${file.name}" is not a file Cellucid can open. ${stepBeforeOpening(file.name)?.step ?? describePickableFiles()}`);
      }
      return loadLocalUserSelection({ label: name, readFiles: async () => files, handle }, LOCAL_LOADERS[layout]);
    };
    const { pick } = createLocalPicks({
      fileInput: userDataFileInput,
      folderInput: userDataFolderInput,
      view,
      signal: lifecycleController.signal,
      onPick: chosen => void launchOperation(() => openPick(chosen), 'File selection failed')
    });
    localPicks = { pick, open: openPick };
    initOpenDataMenu({
      button: userDataOpenBtn,
      menu: userDataOpenMenu,
      items: [userDataFileItem, userDataFolderItem],
      onChoose: item => {
        if (destroyed) return;
        const kind = item === userDataFolderItem ? 'folder' : 'file';
        void launchOperation(async () => {
          const chosen = await pick(kind);
          if (chosen !== null) await openPick(chosen);
        }, kind === 'folder' ? 'Folder selection failed' : 'File selection failed');
      },
      signal: lifecycleController.signal
    });
    admitControls(
      userDataOpenBtn,
      userDataFileItem,
      userDataFolderItem,
      userDataFileInput,
      userDataFolderInput
    );
  }

  // A file or folder dropped onto the viewer is one more way to make the same
  // three local choices, so it goes through the same intent and reader.
  const datasetDrop = requireControlGroup(
    dom,
    ['datasetDropOverlay'],
    'Dataset drop'
  );
  const retireDatasetDrop = datasetDrop === null
    ? null
    : initDatasetDrop({
        documentOwner: datasetSelect.ownerDocument,
        overlay: datasetDrop.datasetDropOverlay,
        openDataset: drop => {
          if (destroyed) return;
          void launchOperation(
            () => loadLocalUserSelection(
              { label: drop.label, readFiles: drop.readFiles, handle: drop.handle },
              LOCAL_LOADERS[drop.kind]
            ),
            'Dropped dataset failed'
          );
        },
        importLibrary: file => {
          if (destroyed) return;
          importLibraryFile(file);
        },
        openSession: file => {
          if (destroyed) return;
          // A page without session controls (none here) says what the file is and where it goes.
          if (!openSessionFile(file)) {
            notifications.error(cellucidFileOfName(file.name).said, { category: 'data', title: 'Cannot open the dropped item' });
          }
        },
        openTable: (files, refused) => {
          if (destroyed) return;
          void launchOperation(async () => {
            const why = await openFactsFiles(files);
            if (why === '') refused();
            else if (why !== null) notifications.error(why, { category: 'data', title: 'No facts were added' });
          }, 'Dropped table failed');
        },
        refuse: message => {
          if (destroyed) return;
          notifications.error(message, {
            category: 'data',
            title: 'Cannot open the dropped item'
          });
        }
      });

  /** @type {Map<string, (value: string, options?: {again?: string|null}) => Promise<boolean>>} */
  const openers = new Map();
  /**
   * The address bar's way into each connection, by source type:
   * `request(value)` opens `value` as if it had been typed.
   * @type {Map<string, {request: (value: string, loadMethod?: string) => Promise<void>}>}
   */
  const connectors = new Map();
  /**
   * The addresses still opening: asked whether it is a server, connecting,
   * loading the connection's dataset, or shown again. A newer opening ends
   * every one of them, whatever it is: another address (the open one's
   * too), a file, a sample, None, a session (`onAction`). `supersede` stops
   * it, which ends it in silence; `letGo` takes it off the opening on screen.
   * @type {Set<{supersede: () => void, letGo: () => void}>}
   */
  const addressesOpening = new Set();
  /**
   * Stop them for a newer opening. Returns what lets go of theirs on screen:
   * called once the newer one has joined it, it stays one opening there.
   */
  function supersedeAddresses() {
    const older = [...addressesOpening];
    for (const address of older) address.supersede();
    return () => { for (const address of older) address.letGo(); };
  }
  /** Whether an address opening begins its own dataset change now: no newer choice. */
  let ownChange = false;
  const stopHearingActions = datasetIntents.onAction(() => {
    if (!ownChange) supersedeAddresses()();
  });

  /** The source types whose datasets the dataset list offers (`followPicker`). @type {Set<string>} */
  let pickerSourceTypes = new Set();
  let addressInputElement = null;

  function wireConnection(config) {
    const {
      connectionTarget,
      describeInputProblem,
      disconnectButton,
      disconnectContainer,
      emptyInputMessage,
      failureSubject,
      failureVerb,
      inputLabel,
      loadMethod,
      sourceType
    } = config;
    let source = requireSource(
      dataSourceManager.getSource(sourceType),
      sourceType,
      `${inputLabel} registered source`
    );
    let recoveryBlocked = false;
    let operationRevision = 0;
    operationInvalidators.add(() => {
      operationRevision =
        operationRevision === Number.MAX_SAFE_INTEGER
          ? 1
          : operationRevision + 1;
    });

    function assertCurrentOperation(revision) {
      if (destroyed || revision !== operationRevision) {
        throw cancelled('superseded',
          `${inputLabel} operation was superseded.`
        );
      }
    }

    function sourceConnected(candidate) {
      const info = candidate.getConnectionInfo();
      if (info === null || typeof info !== 'object') {
        throw new ContractError('dataset-connection-information',
          `${inputLabel} source must publish connection information.`
        );
      }
      if (sourceType === 'remote') {
        return info.status === 'connected';
      }
      return info.connected === true;
    }

    function sourceInputValue(candidate) {
      return sourceType === 'remote'
        ? candidate.getConnectionInfo().url
        : candidate.getAddressLocator();
    }

    /** A link to one file or store, not to a catalog: forgotten, not disconnected. */
    function linksOneFile(candidate) {
      return sourceType === 'link' && candidate.getConnectionInfo().baseUrl === null;
    }

    /**
     * This connection under the address bar: to what, with its Disconnect
     * (Forget for a link to one file). A connection stays open behind a
     * dataset of another source, and its line is there while the page shows
     * anything of it: its dataset, or its catalog in the dataset list, whose
     * Disconnect brings the samples back. A connection of one dataset is in
     * neither once a file or a sample replaced it: its line goes, and comes
     * back with its dataset, so the line never names what is not shown.
     */
    function showConnection() {
      if (destroyed) return;
      const connected = sourceConnected(source);
      disconnectContainer.hidden = !connected
        || !(dataSourceManager.getCurrentSourceType() === sourceType || pickerSourceTypes.has(sourceType));
      const target = connected ? sourceInputValue(source) : '';
      // One short line: the host and the last part of the path; the whole
      // address where it is pointed at (`full-text-reveal.js`), and in the address bar.
      connectionTarget.textContent = shortAddress(target);
      connectionTarget.dataset.fullText = target;
      disconnectButton.setAttribute('aria-description', target);
      disconnectButton.textContent = connected && linksOneFile(source) ? 'Forget' : 'Disconnect';
    }

    dataSourceManager.onDatasetChange(showConnection);
    connectionLines.add(showConnection);

    function createCandidate() {
      const candidate = source.createConnectionCandidate();
      if (candidate === source) {
        throw Object.assign(new Error(
          `${inputLabel} connection candidate must be isolated.`
        ), { code: 'dataset-connection-candidate' });
      }
      return requireSource(
        candidate,
        sourceType,
        `${inputLabel} connection candidate`
      );
    }

    /**
     * End what this kind of source has on screen, or loading, so that a new
     * connection can take its place; a dataset of another source stays. One
     * that could not be closed keeps its connection (`registerSource`).
     */
    async function emptySlot() {
      let closing = null;
      // Its own change is no newer choice (`onAction`).
      ownChange = true;
      try {
        if (dataSourceManager.getCurrentSourceType() === sourceType) closing = clearDataset();
        else datasetIntents.settle(datasetIntents.begin({ label: 'Keeping the open dataset…', value: null }));
      } finally {
        ownChange = false;
      }
      await closing;
    }

    async function adoptMultipleCandidate(
      priorSource,
      candidate,
      datasets,
      revision,
      namedNext
    ) {
      assertCurrentOperation(revision);
      dataSourceManager.registerSource(sourceType, candidate);
      try {
        await populate();
        assertCurrentOperation(revision);
      } catch (error) {
        if (destroyed) throw error;
        if (dataSourceManager.getSource(sourceType) === candidate) {
          dataSourceManager.registerSource(sourceType, priorSource);
          await populate();
          assertCurrentOperation(revision);
        }
        throw error;
      }
      source = candidate;
      showConnection();
      setControlAvailability(datasetSelect, null);
      if (!namedNext) datasetSelect.focus();
      let cleanupError = null;
      try {
        priorSource.disconnect();
      } catch (error) {
        cleanupError = error;
      }
      return {
        cleanupError,
        count: datasets.length
      };
    }

    /**
     * Connect to `inputValue` and show its dataset, or list its datasets.
     * What is on screen, of this kind of source too, stays until the new
     * dataset is ready, and on a failure or Cancel.
     *
     * @param {string} inputValue
     * @param {string} clickLoadMethod
     * @param {{again?: string|null, dataset?: string|null, title?: string|null}} [options] - As `open`
     */
    async function handleConnect(inputValue, clickLoadMethod, { again = null, dataset = null, title = null } = {}) {
      if (recoveryBlocked) {
        notifications.error(
          `${inputLabel} cannot be opened again until the page is reloaded.`,
          { category: 'connectivity' }
        );
        return;
      }
      if (typeof inputValue !== 'string' || inputValue.trim().length === 0) {
        notifications.error(emptyInputMessage, { category: 'connectivity' });
        return;
      }
      // An address the source would refuse unread is a typing problem, not a
      // connection failure: say what is wrong with it and do not start a
      // connection whose failure would be reported as if the data were at
      // fault ("not in a format Cellucid can read ... write it again").
      const inputProblem = describeInputProblem(inputValue);
      if (inputProblem !== null) {
        notifications.error(inputProblem, { category: 'connectivity' });
        return;
      }

      // What a session, My datasets or an agent opens names its own dataset next: the person chooses none.
      const namedNext = clickLoadMethod !== loadMethod;
      const letGoOfOlder = supersedeAddresses();
      const priorSource = source;
      const revision = ++operationRevision;
      // Whether this opens a dataset is not known until the address answers
      // (a catalog is only listed), so the click begins no dataset change: a
      // file or a sample still loading goes on until this one's dataset
      // replaces it, and an address that opens nothing costs it nothing.
      let activationIntent = null;
      // A one-dataset connection's activation joins this request; a
      // connection that only lists datasets loads none and is canceled.
      const dataLoad = analytics.openDataLoad(clickLoadMethod, sourceType);
      let candidate = null;
      let candidateDisconnectAttempted = false;
      let candidatePublished = false;
      // Until its dataset loads or its catalog is listed, whose own ending it then is.
      let connecting = true;
      let endingFailure = null;

      function disconnectCandidateOnce() {
        if (
          candidate === null ||
          candidatePublished ||
          candidateDisconnectAttempted
        ) {
          return null;
        }
        candidateDisconnectAttempted = true;
        try {
          candidate.disconnect();
          return null;
        } catch (error) {
          return error;
        }
      }

      // A newer choice ends the connection itself, not only its result: its
      // host may never answer, and whoever waits for this opening (startup,
      // a session) goes on at once.
      const supersedeConnection = () => {
        if (revision === operationRevision) operationRevision += 1;
        activationIntent?.transaction.cancel();
        if (connecting) endingFailure ??= disconnectCandidateOnce();
      };
      // Cancel ends this connection as a newer one would: what it opened
      // is released, and the source on screen stays. Destroying the module
      // disconnects the candidate whatever it had come to.
      const connectOpening = beginShownOpening(title ?? inputValue, {
        cancel: supersedeConnection,
        stop: () => {
          supersedeConnection();
          const failure = endingFailure ?? disconnectCandidateOnce();
          if (failure !== null) throw failure;
        }
      });
      letGoOfOlder();
      const running = {
        supersede: supersedeConnection,
        letGo: () => dismissShownOpening(connectOpening)
      };
      addressesOpening.add(running);

      try {
        candidate = createCandidate();
        const connection = sourceType === 'remote'
          ? await candidate.connect({ url: inputValue })
          : await candidate.connect(inputValue);
        assertCurrentOperation(revision);
        if (!sourceConnected(candidate)) {
          throw Object.assign(new Error(
            `${inputLabel} source did not publish a connected state.`
          ), { code: 'dataset-connection-not-connected' });
        }
        const datasets = requireDatasetInventory(
          await awaitWithSignal(candidate.listDatasets(), lifecycleController.signal),
          sourceType
        );
        assertCurrentOperation(revision);
        if (datasets.length === 0) {
          dataLoad.cancel();
          const cleanupError = disconnectCandidateOnce();
          if (cleanupError !== null) throw cleanupError;
          showConnection();
          settleShownOpening(
            'fail',
            connectOpening,
            `Connected ${inputLabel} has no datasets. Add an AnnData file and reconnect.`
          );
          return;
        }

        // One dataset is opened. A catalog of several is only listed while
        // the dataset on screen, or one picked and still loading, comes from
        // another kind of source. Else nothing is open, or its slot is the
        // new connection's: the dataset asked for by its id opens, or the
        // catalog's default (the others stay one choice away in the dataset
        // list), or none where the catalog names no default. Nothing opens in
        // the place of one whose file cannot be read: it is asked for as
        // startup asks for it, which says why, and the catalog is listed.
        const wanted = again ?? dataset;
        const opensId = [...datasets, ...unlistedOf(candidate)].some(({ id }) => id === wanted)
          ? wanted
          : dataset === null ? connection?.defaultDatasetId ?? null : null;
        const shownType = dataSourceManager.getCurrentSourceType();
        const takesSlot = shownType === sourceType
          || datasetIntents.opensFrom(sourceType)
          || (shownType === null && datasetIntents.settled());
        const several = datasets.length + unlistedOf(candidate).length > 1;
        let opened = several ? null : datasets[0];
        let unread = null;
        if (several && takesSlot && opensId !== null) {
          // Its file is read before what is shown gives way: a catalog may
          // list a dataset by its entry alone.
          try {
            opened = await candidate.getMetadata(opensId);
          } catch (error) {
            if (isCancellation(error)) throw error;
            // Who names its own dataset next asks for it itself, and says why.
            if (!namedNext || again !== null) unread = error;
          }
          assertCurrentOperation(revision);
        }
        if (opened !== null) {
          connecting = false;
          let ready;
          try {
            ownChange = true;
            try {
              activationIntent = datasetIntents.begin({ label: `Loading ${opened.name}…`, value: null });
            } finally {
              ownChange = false;
            }
            ready = await datasetIntents.activate(
              activationIntent,
              opened.id,
              sourceType,
              clickLoadMethod,
              candidate
            );
          } finally {
            if (activationIntent !== null) datasetIntents.settle(activationIntent);
            // Settled by the activation that joined it; closed otherwise.
            dataLoad.cancel();
            // Registered with its dataset's publication, which let go of the
            // displaced connection: this is the connection from then on, also
            // when a newer choice replaced that dataset since.
            if (dataSourceManager.getSource(sourceType) === candidate) {
              source = candidate;
              candidatePublished = true;
              showConnection();
            }
          }
          assertCurrentOperation(revision);
          if (ready === false) {
            // The activation explained its failure next to the dataset
            // select; the connection is not adopted and says nothing more.
            disconnectCandidateOnce();
            showConnection();
            dismissShownOpening(connectOpening);
            return;
          }
          if (!candidatePublished) {
            throw Object.assign(new Error(
              `${inputLabel} activation did not adopt its connection candidate.`
            ), { code: 'dataset-connection-not-adopted' });
          }
          settleShownOpening('complete', connectOpening, `Opened ${opened.name}`);
          void refreshDatasetList();
          return;
        }

        // A catalog of several datasets: the dataset list offers them.
        dataLoad.cancel();
        if (takesSlot) {
          await emptySlot();
          assertCurrentOperation(revision);
        }
        connecting = false;
        const adoption = await adoptMultipleCandidate(
          priorSource,
          candidate,
          datasets,
          revision,
          namedNext
        );
        candidatePublished = true;
        if (adoption.cleanupError !== null) {
          settleShownOpening(
            'fail',
            connectOpening,
            saidFailure(
              `Connected: ${formatCountOf(adoption.count, 'dataset')} found, but the earlier ` +
              'connection could not be released.',
              adoption.cleanupError
            )
          );
          return;
        }
        if (unread !== null) {
          settleShownOpening(
            'fail',
            connectOpening,
            saidFailure(describeOpeningFailure(LINK_DATASET_UNREAD, unread, { withoutLink: false }).summary, unread)
          );
          return;
        }
        if (namedNext) {
          dismissShownOpening(connectOpening);
          return;
        }
        settleShownOpening(
          'complete',
          connectOpening,
          `Connected: ${formatCountOf(adoption.count, 'dataset')} found. Choose one ` +
            `from the dataset list.`,
          { listed: adoption.count }
        );
      } catch (error) {
        if (destroyed) {
          dataLoad.cancel();
          if (
            candidate !== null &&
            dataSourceManager.getSource(sourceType) === candidate
          ) {
            candidatePublished = true;
            source = candidate;
          }
          disconnectCandidateOnce();
          return;
        }
        const failureErrors = [error];
        const cleanupError = endingFailure ?? disconnectCandidateOnce();
        if (cleanupError !== null) failureErrors.push(cleanupError);
        // Stopped (Cancel, a newer connection or choice): it ends in silence,
        // also when its host fails it after that (an answer that never came).
        // A cancellation while it was not stopped reached it from under it,
        // and the connection failed (`unaskedStopFailure`).
        const ownStop = revision !== operationRevision || isChangeStop(error, false);
        if (ownStop && failureErrors.length === 1) {
          dataLoad.cancel();
          dismissShownOpening(connectOpening);
          return;
        }
        // An address without a name led to a session file: opened as one, its dataset with it.
        if (error?.code === LINK_IS_A_SESSION && failureErrors.length === 1) {
          dataLoad.cancel();
          dismissShownOpening(connectOpening);
          showConnection();
          await openSession(inputValue);
          return;
        }
        if (isCancellation(error) && !ownStop) failureErrors[0] = unaskedStopFailure(error);
        try {
          showConnection();
        } catch (uiError) {
          failureErrors.push(uiError);
        }
        const exactError = failureErrors.length === 1
          ? failureErrors[0]
          : new AggregateError(
              failureErrors,
              `${inputLabel} connection recovery failed.`
            );
        dataLoad.fail(exactError);
        const said = describeDataSourceFailure(failureSubject, failureVerb, exactError);
        // A host's problem that may pass (it fails, limits or refuses this
        // network for now; this computer was offline) offers Try again, as
        // the panel over the empty viewer does: the same address, asked again.
        const fault = describeHostFault(exactError);
        settleShownOpening(
          'fail',
          connectOpening,
          saidFailure(said, exactError),
          fault !== null && PASSING_HOST_FAULTS.has(fault.kind)
            ? { summary: said, actions: [{ label: 'Try again', run: () => void open(inputValue, clickLoadMethod) }] }
            : undefined
        );
        debug.error(`[UI] ${inputLabel} connection error: ${failureDetailsText(exactError)}`, exactError);
      } finally {
        addressesOpening.delete(running);
      }
    }

    /**
     * End this connection, its dataset closed first when it is shown.
     *
     * @param {{asked?: boolean, says?: boolean}} [options] - `asked`: the person was asked already about the work
     *   this loses; `says`: whether it says here how it ended (not where whoever asked for it does)
     * @returns {Promise<boolean>} Whether it is ended
     */
    async function disconnect({ asked = false, says = true } = {}) {
      const revision = ++operationRevision;
      const connectedSource = source;
      disconnectButton.disabled = true;
      try {
        // One of its datasets still opening stops with it; what is shown stays.
        datasetIntents.stopOpeningFrom(sourceType);
        const wasActive =
          dataSourceManager.getCurrentSourceType() === sourceType;
        if (wasActive) {
          const cleared = await clearDataset({ asked });
          assertCurrentOperation(revision);
          if (cleared !== true) {
            if (says) notifications.error(
              `${inputLabel} remains connected because the active dataset could not be cleared.`,
              {
                category: 'connectivity',
                duration: 0,
                title: 'Disconnect blocked'
              }
            );
            return false;
          }
        }

        assertCurrentOperation(revision);
        const disconnectedSource =
          connectedSource.createConnectionCandidate();
        requireSource(
          disconnectedSource,
          sourceType,
          `${inputLabel} disconnected replacement`
        );
        connectedSource.disconnect();
        dataSourceManager.unregisterSource(sourceType);
        dataSourceManager.registerSource(sourceType, disconnectedSource);
        const forgotten = linksOneFile(connectedSource);
        source = disconnectedSource;
        showConnection();
        if (says) notifications.success(forgotten ? 'The link is forgotten.' : `Disconnected from ${inputLabel}.`, {
          category: 'connectivity'
        });
        void refreshDatasetList();
        return true;
      } catch (error) {
        if (destroyed || isCancellation(error)) return false;
        recoveryBlocked = true;
        disconnectButton.disabled = true;
        notifications.error(
          `${inputLabel} disconnect could not finish safely. Reload the ` +
          'page before reconnecting.',
          {
            category: 'connectivity',
            details: failureDetailsText(error),
            duration: 0,
            title: 'Disconnect recovery blocked'
          }
        );
        debug.error(`[UI] ${inputLabel} disconnect error: ${failureDetailsText(error)}`, error);
        return false;
      } finally {
        // An address opened meanwhile ended this: what is connected then is
        // the newer one, or still this one, and either can be disconnected.
        if (!destroyed && !recoveryBlocked) disconnectButton.disabled = false;
      }
    }
    listen(disconnectButton, 'click', () => {
      return launchOperation(
        disconnect,
        `${inputLabel} disconnect handler rejected`
      );
    });

    /**
     * Connect to `value`. The dataset on screen stays until the new one is
     * ready, which then replaces it, even when it comes from another
     * connection of this kind; on failure or Cancel it stays. Failures are
     * reported by the connect path itself.
     *
     * @param {string} value
     * @param {string} openLoadMethod
     * @param {{again?: string|null, dataset?: string|null, title?: string|null}} [options] -
     *   `again`: the dataset of the open connection to show as its host has it
     *   now; the connection is made anew though it is open. `dataset`: the one
     *   a catalog of several opens, in place of its default. `title`: what the
     *   opening is called, where the caller knows the data by its name
     * @returns {Promise<boolean>} Whether `value` is now connected.
     */
    async function open(value, openLoadMethod, { again = null, dataset = null, title = null } = {}) {
      assertAlive();
      if (again !== null) {
        const before = source;
        await handleConnect(value, openLoadMethod, { again, title });
        return !destroyed && source !== before;
      }
      const connectedTo = () =>
        sourceConnected(source) && sourceInputValue(source) === value;
      if (connectedTo()) return true;
      // The address bar shows what a session (or anything else) opened.
      if (addressInputElement !== null) addressInputElement.value = value;
      await handleConnect(value, openLoadMethod, { dataset, title });
      return !destroyed && connectedTo();
    }
    openers.set(sourceType, (value, options) =>
      launchOperation(
        () => open(value, DATA_LOAD_METHODS.SESSION_SOURCE, options),
        `${inputLabel} open rejected`
      )
    );

    /**
     * Show the dataset of a connection that is still open: it was replaced
     * on screen by another choice, and its address was opened again.
     */
    async function reopenConnected(requestLoadMethod) {
      const listing = new AbortController();
      let intent = null;
      const running = {
        supersede() {
          listing.abort();
          intent?.transaction.cancel();
        },
        letGo() {}
      };
      addressesOpening.add(running);
      try {
        const datasets = requireDatasetInventory(
          await awaitWithSignal(source.listDatasets(), AbortSignal.any([lifecycleController.signal, listing.signal])),
          sourceType
        );
        if (datasets.length + unlistedOf(source).length !== 1) {
          datasetSelect.focus();
          notifications.info(
            `${inputLabel} is open. Choose one of its datasets in the dataset list.`,
            { category: 'connectivity' }
          );
          return;
        }
        // Its own change is no newer choice (`onAction`).
        addressesOpening.delete(running);
        intent = datasetIntents.begin({
          label: `Loading ${datasets[0].name}…`,
          value: null
        });
        addressesOpening.add(running);
        await datasetIntents.activate(
          intent,
          datasets[0].id,
          sourceType,
          requestLoadMethod,
          source
        );
      } catch (error) {
        if (!isCancellation(error)) throw error;
      } finally {
        addressesOpening.delete(running);
        if (intent !== null) datasetIntents.settle(intent);
      }
    }

    connectors.set(sourceType, Object.freeze({
      /**
       * Open `value` from the address bar: show it again when it is the open
       * connection, else connect to it; what is on screen stays until it is
       * ready.
       */
      async request(value) {
        assertAlive();
        if (recoveryBlocked) {
          notifications.error(
            `${inputLabel} cannot be opened again until the page is reloaded.`,
            { category: 'connectivity' }
          );
          return;
        }
        if (sourceConnected(source) && sourceInputValue(source) === value) {
          supersedeAddresses()();
          if (dataSourceManager.getCurrentSourceType() === sourceType) {
            // A dataset loading in its place ends too: what is open stays.
            if (!datasetIntents.settled()) datasetIntents.settle(datasetIntents.begin({ label: 'Keeping the open dataset…', value: null }));
            notifications.info(`${value} is already open.`, { category: 'connectivity' });
            return;
          }
          await reopenConnected(loadMethod);
          return;
        }
        await open(value, loadMethod);
      }
    }));

    showConnection();
    // `showConnection` shows the connection; Disconnect has no other
    // owner until an operation runs, so admission is its.
    admitControls(disconnectButton);
    return Object.freeze({
      disconnect,
      connectedValue: () => (sourceConnected(source) ? sourceInputValue(source) : null)
    });
  }

  const remote = requireControlGroup(
    dom,
    [
      'remoteDisconnectBtn',
      'remoteDisconnectContainer',
      'remoteConnectionTarget'
    ],
    'Remote'
  );
  const remoteConnection = remote === null
    ? null
    : wireConnection({
        connectionTarget: remote.remoteConnectionTarget,
        describeInputProblem: describeRemoteAddressProblem,
        disconnectButton: remote.remoteDisconnectBtn,
        disconnectContainer: remote.remoteDisconnectContainer,
        emptyInputMessage:
          'Enter a server address, such as localhost:8765, before opening it.',
        failureSubject: 'The Cellucid server',
        failureVerb: 'could not be reached',
        inputLabel: 'Server',
        loadMethod: DATA_LOAD_METHODS.REMOTE_CONNECT,
        sourceType: 'remote'
      });

  const dataLink = requireControlGroup(
    dom,
    [
      'dataLinkDisconnectBtn',
      'dataLinkDisconnectContainer',
      'dataLinkConnectionTarget'
    ],
    'Data link'
  );
  const linkConnection = dataLink === null
    ? null
    : wireConnection({
        connectionTarget: dataLink.dataLinkConnectionTarget,
        describeInputProblem: describeDataLinkProblem,
        disconnectButton: dataLink.dataLinkDisconnectBtn,
        disconnectContainer: dataLink.dataLinkDisconnectContainer,
        emptyInputMessage:
          'Paste a link or an id, such as a CELLxGENE dataset link, GSE123456, '
          + 'or owner/repo/folder, before opening it.',
        failureSubject: 'The linked data',
        failureVerb: 'could not be opened',
        inputLabel: 'Link',
        loadMethod: DATA_LOAD_METHODS.LINK_CONNECT,
        sourceType: 'link'
      });

  // One address bar for a server and for linked data: what is typed decides
  // which (`address-routing.js`).
  const addressBar = requireControlGroup(
    dom,
    ['dataAddressInput', 'dataAddressOpenBtn'],
    'Address bar'
  );
  if (addressBar !== null) {
    const { dataAddressInput, dataAddressOpenBtn } = addressBar;
    addressInputElement = dataAddressInput;
    const shown = remoteConnection?.connectedValue() ?? linkConnection?.connectedValue() ?? null;
    if (shown !== null && dataAddressInput.value.length === 0) {
      dataAddressInput.value = shown;
    }

    /**
     * Open what the bar holds. A web address the text cannot settle is asked
     * whether it is a Cellucid server before anything is connected.
     */
    async function openAddress() {
      // The person typed or pasted it: an agent may open it later without
      // asking them (`seen-addresses.js`).
      noteSeenAddress(dataAddressInput.value);
      // Asking the address whether it is a server is the opening's first
      // step: the connection that follows joins this opening, and how the
      // opening ends is that connection's (`saysOutcome: false`), its
      // failure included. A newer opening stops the question as it stops a
      // connection; an address refused as typed stops nothing.
      const probe = new AbortController();
      let asking = null;
      const running = {
        supersede: () => probe.abort(),
        letGo: () => { if (asking !== null) dismissShownOpening(asking); }
      };
      // Taken once, before this opening is one of them: asked for again, it
      // would end itself.
      let letGoOfOlder = () => {};
      if (routeAddress(dataAddressInput.value).kind !== 'invalid') {
        letGoOfOlder = supersedeAddresses();
        addressesOpening.add(running);
      }
      try {
        const route = await routeTypedAddress(dataAddressInput.value, {
          signal: probe.signal,
          asking: ask => {
            asking = beginOpening({
              title: ask.value,
              step: 'Checking for a Cellucid server',
              onCancel: () => probe.abort(),
              saysOutcome: false
            });
            activeOpenings.set(asking, () => probe.abort());
            letGoOfOlder();
          }
        });
        addressesOpening.delete(running);
        if (route.kind === 'invalid') {
          notifications.error(route.message, { category: 'connectivity' });
          return;
        }
        if (destroyed || probe.signal.aborted) return;
        await openKind(route.kind, route.value);
      } catch (error) {
        if (probe.signal.aborted && isCancellation(error)) return;
        throw error;
      } finally {
        addressesOpening.delete(running);
        running.letGo();
      }
    }

    /** Hand one routed address to its connection. */
    async function openKind(kind, value) {
      if (kind === 'session') {
        await openSession(value);
        return;
      }
      const connector = connectors.get(kind);
      if (connector === undefined) {
        notifications.error(
          kind === 'remote'
            ? 'This page cannot connect to a Cellucid server.'
            : 'This page cannot open linked data.',
          { category: 'connectivity' }
        );
        return;
      }
      await connector.request(value);
    }

    listen(dataAddressOpenBtn, 'click', () => launchOperation(
      openAddress,
      'Address bar open rejected'
    ));
    listen(dataAddressInput, 'keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return undefined;
      event.preventDefault();
      if (dataAddressOpenBtn.disabled) return undefined;
      return launchOperation(openAddress, 'Address bar open rejected');
    });
    admitControls(dataAddressInput, dataAddressOpenBtn);
  }

  function destroy() {
    if (destroyPromise !== null) return destroyPromise;
    destroyed = true;
    const cleanupErrors = [];
    try {
      lifecycleController.abort();
    } catch (error) {
      cleanupErrors.push(error);
    }
    try {
      // The listeners are gone, so the controls must stop offering the actions
      // those listeners would have carried out.
      retireAdmittedControls();
    } catch (error) {
      cleanupErrors.push(error);
    }
    try {
      retireDatasetDrop?.();
    } catch (error) {
      cleanupErrors.push(error);
    }
    stopHearingActions();
    for (const showLine of connectionLines) {
      try {
        dataSourceManager.offDatasetChange(showLine);
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    connectionLines.clear();
    for (const invalidate of operationInvalidators) {
      try {
        invalidate();
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    operationInvalidators.clear();
    for (const [opening, stop] of activeOpenings) {
      try {
        stop();
      } catch (error) {
        cleanupErrors.push(error);
      }
      try {
        opening.dismiss();
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    activeOpenings.clear();
    destroyPromise = Promise.allSettled(
      [...activeOperations]
    ).then(() => {
      if (cleanupErrors.length === 1) throw cleanupErrors[0];
      if (cleanupErrors.length > 1) {
        throw new AggregateError(
          cleanupErrors,
          'Dataset connection controls could not release every owner.'
        );
      }
    });
    return destroyPromise;
  }

  /**
   * The file or folder kept for the dataset `datasetId` (its handle,
   * `app/library/local-file-handles.js`): its name, its kind, and whether the browser
   * lets it be read without asking the person; null when none is kept, or
   * the browser gives no handles. Fails where its storage gives no answer in
   * time.
   *
   * @param {string} datasetId
   * @returns {Promise<{name: string, kind: 'file'|'folder', granted: boolean}|null>}
   */
  async function keptLocalFileOf(datasetId) {
    if (!localHandlesAvailable(view)) return null;
    const record = await keptLocalFileInTime(datasetId);
    if (record === null) return null;
    return Object.freeze({
      name: record.name,
      kind: record.kind,
      granted: await readPermissionOf(record) === 'granted'
    });
  }

  /**
   * Open the dataset `datasetId` again from the file or folder kept for it,
   * as a picked one opens. The browser asks the person for leave to read it
   * unless it is already given, and asks only inside the person's click:
   * call it from one. Refused, gone or changed since, the opening fails
   * saying to choose it with Open…. Resolves whether it is the dataset open
   * now.
   *
   * @param {string} datasetId
   * @returns {Promise<boolean>}
   */
  async function reopenLocalFile(datasetId) {
    const record = localHandlesAvailable(view) ? await keptLocalFileInTime(datasetId) : null;
    if (record === null || destroyed) return false;
    const layout = record.kind === 'folder'
      ? 'folder'
      : localFileLayout({ name: record.name }) ?? 'file';
    return loadLocalUserSelection({
      label: record.name,
      readFiles: ({ signal }) => readKeptLocalFile(datasetId, record, { signal }),
      handle: record.handle
    }, LOCAL_LOADERS[layout]);
  }

  /**
   * What typed text opens, as the address bar decides it
   * (`address-routing.js`): a Cellucid server (`remote`) or linked data
   * (`link`), a session file (`session`), or why it opens nothing (`invalid`). A web address the text
   * cannot settle is asked whether it is a Cellucid server (`asking` is told
   * first, so an opening can show that step).
   *
   * @param {string} text
   * @param {{signal?: AbortSignal|null, asking?: (route: {url: string, value: string}) => void}} [options]
   * @returns {Promise<{kind: 'remote'|'link'|'session', value: string}|{kind: 'invalid', message: string}>}
   */
  async function routeTypedAddress(text, { signal = null, asking = () => {} } = {}) {
    const route = routeAddress(text);
    if (route.kind === 'invalid') return route;
    if (route.kind === 'server') return { kind: 'remote', value: route.url };
    if (route.kind === 'link' || route.kind === 'session') return { kind: route.kind, value: route.value };
    asking(route);
    const isServer = await probeRemoteServer(route.url, {
      signal: signal === null ? lifecycleController.signal : AbortSignal.any([lifecycleController.signal, signal])
    });
    return isServer ? { kind: 'remote', value: route.url } : { kind: 'link', value: route.value };
  }

  /**
   * Open the connection of one source type at `value` (a data link's
   * locator, a server address).
   *
   * @param {string} sourceType
   * @param {string} value
   * @param {{again?: string|null, dataset?: string|null, title?: string|null}} [options] - As `open`
   * @returns {Promise<boolean>} Whether it is now connected.
   */
  function openConnection(sourceType, value, options = {}) {
    const opener = openers.get(sourceType);
    if (opener === undefined) {
      throw Object.assign(new Error(`No ${sourceType} connection control is wired.`), { code: 'dataset-connection-not-wired' });
    }
    validateDatasetId(value, `${sourceType} connection value`);
    return opener(value, options);
  }

  /**
   * The dataset list offers the datasets of these sources now: a connection
   * among them keeps its line (`showConnection`).
   *
   * @param {string[]} sourceTypes
   */
  function followPicker(sourceTypes) {
    pickerSourceTypes = new Set(sourceTypes);
    for (const showLine of connectionLines) showLine();
  }

  return Object.freeze({
    destroy,
    followPicker,
    openConnection,
    /** Forget the open link, whoever asks having asked about its work and saying how it ended (`disconnect`). */
    forgetLink: () => (linkConnection === null ? Promise.resolve(false)
      : launchOperation(() => linkConnection.disconnect({ asked: true, says: false }), 'Forgetting the link rejected')),
    /** End every connection, the dataset shown closed already. */
    endConnections: () => launchOperation(async () => {
      for (const connection of [linkConnection, remoteConnection]) {
        if ((connection?.connectedValue() ?? null) !== null) await connection.disconnect({ asked: true, says: false });
      }
    }, 'Ending the connections rejected'),
    routeTypedAddress,
    keptLocalFile: keptLocalFileOf,
    reopenLocalFile,
    /** @see createLocalPicks: call it inside the click. A page without the Open… controls picks nothing. */
    pickLocal: kind => localPicks?.pick(kind) ?? Promise.resolve(null),
    openLocalPick: pick => (localPicks === null ? Promise.resolve(false)
      : launchOperation(() => localPicks.open(pick), 'Opening what was picked failed'))
  });
}
