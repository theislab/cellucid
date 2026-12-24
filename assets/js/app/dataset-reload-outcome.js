import { requireExactObjectKeys } from '../utils/exact-record.js';
import { cancellationWords, cancelled, isCancellation, cancel, onAbort, requireSignal } from '../utils/abort.js';
import { ContractError, InternalError } from '../utils/errors.js';
import { promiseWithResolvers } from '../utils/promise-resolvers.js';
import { createListenerSet } from '../utils/listener-set.js';

function attachSecondaryFailure(primaryError, secondaryError) {
  if (
    secondaryError === undefined ||
    secondaryError === null ||
    (
      (typeof primaryError !== 'object' || primaryError === null) &&
      typeof primaryError !== 'function'
    )
  ) {
    return primaryError;
  }
  try {
    if (
      !Object.hasOwn(primaryError, 'cause') ||
      primaryError.cause === undefined
    ) {
      Object.defineProperty(primaryError, 'cause', {
        configurable: true,
        value: secondaryError,
        writable: true
      });
      return primaryError;
    }
    const previous = Array.isArray(primaryError.secondaryErrors)
      ? primaryError.secondaryErrors
      : [];
    Object.defineProperty(primaryError, 'secondaryErrors', {
      configurable: true,
      value: Object.freeze([...previous, secondaryError]),
      writable: true
    });
  } catch {
    // A frozen/host error still remains the exact primary rejection.
  }
  return primaryError;
}

/**
 * Whether `error`, which ended a dataset change, is that change's own stop,
 * which ends it in silence: a cancellation while the change was stopped
 * (`stopped`: a newer choice, its opening's Cancel, the page closing), or
 * the person's own (kind `user`: a sign-in they dismissed). Any other
 * cancellation reached the change from under it (`unaskedStopFailure`).
 *
 * @param {unknown} error
 * @param {boolean} stopped - Whether the change itself was stopped
 * @returns {boolean}
 */
export function isChangeStop(error, stopped) {
  return isCancellation(error) && (stopped || /** @type {{kind?: string}} */ (error).kind === 'user');
}

/**
 * A cancellation that reached a dataset change the change itself did not
 * stop (`isChangeStop` false): its transaction still the newest and
 * current, its opening not cancelled, so something under it stopped (a
 * reader closed, a worker ended) and the change failed. Made a failure,
 * said as one, and never taken for the change's own stop on the way out
 * (`isCancellation` is false of it): its words are the cancellation's, and
 * the cancellation is its cause. A choice that ended in silence would leave
 * the person not knowing why the dataset shown is still the old one.
 *
 * @param {Error} error - The cancellation
 * @returns {Error}
 */
export function unaskedStopFailure(error) {
  return Object.assign(new Error(cancellationWords(error), { cause: error }), { code: 'dataset-change-stopped' });
}

/**
 * Report a required dataset reload failure, then preserve that same rejection
 * for callers that own the final ready/failed notification.
 *
 * @param {unknown} error
 * @param {(error: unknown) => Promise<void>|void} reportFailure
 * @returns {Promise<never>}
 */
export async function reportRequiredDatasetReloadFailure(
  error,
  reportFailure
) {
  if (typeof reportFailure !== 'function') {
    throw new ContractError('dataset-reload-reporter',
      'Required dataset reload failure reporter must be a function.'
    );
  }
  try {
    await reportFailure(error);
  } catch (reportingError) {
    attachSecondaryFailure(error, reportingError);
  }
  throw error;
}

const SUPPORTED_EMBEDDING_DIMENSIONS = new Set([1, 2, 3]);
const RELOAD_SUPERSEDED_MESSAGE =
  'Dataset reload was superseded by a newer selection.';

/**
 * Validate one advertised embedding payload against the canonical cell axis:
 * exactly `n_cells * dimension` coordinates, the layout every later owner
 * holds (`data/position-layout.js`).
 *
 * Finiteness is not re-checked here: every coordinate is refused at the one
 * decode boundary it enters through (the AnnData adapter for a dataset, the
 * in-memory DimensionManager for a synthetic scene), before any
 * normalization can see it.
 *
 * @param {object} options
 * @param {Float32Array} options.positions
 * @param {object} options.identity
 * @param {number} options.dimension
 * @returns {Float32Array}
 */
export function validateDatasetPositionPayload(options) {
  requireExactObjectKeys(
    options,
    ['positions', 'identity', 'dimension'],
    'dataset position validation'
  );
  const { positions, identity, dimension } = options;
  const nCells = identity?.stats?.n_cells;
  if (!Number.isSafeInteger(nCells) || nCells <= 0) {
    throw Object.assign(new Error(
      'The dataset identity stats.n_cells must be a positive safe integer.'
    ), { code: 'dataset-cell-count' });
  }
  if (
    !Number.isSafeInteger(dimension) ||
    !SUPPORTED_EMBEDDING_DIMENSIONS.has(dimension)
  ) {
    throw Object.assign(new Error(
      'Dataset position dimension must be exactly 1, 2, or 3.'
    ), { code: 'dataset-position-dimension' });
  }
  if (
    !(positions instanceof Float32Array) ||
    positions.byteLength !==
      positions.length * Float32Array.BYTES_PER_ELEMENT
  ) {
    throw Object.assign(new Error(
      `${dimension}D dataset positions must be an exact Float32Array.`
    ), { code: 'dataset-positions-type' });
  }
  const expectedLength = nCells * dimension;
  if (
    !Number.isSafeInteger(expectedLength) ||
    positions.length !== expectedLength
  ) {
    throw Object.assign(new Error(
      `${dimension}D dataset positions contain ${positions.length} ` +
      `coordinates; the dataset identity stats.n_cells (${nCells}) ` +
      `requires exactly ${expectedLength} (${nCells} × ${dimension}).`
    ), { code: 'dataset-positions-length' });
  }
  return positions;
}

/**
 * Load and validate a generation's default raw embedding before producing its
 * normalized render buffer. A dataset whose mapping enables no embedding
 * opens on no layout: nothing is read, and the stage holds no positions
 * (`defaultDimension` and `positions` null). Nothing in DataState or Viewer
 * is published by this staging operation.
 *
 * @param {object} options
 * @param {object} options.generation
 * @param {object} options.dimensionManager
 * @param {AbortSignal} options.signal
 * @returns {Promise<Readonly<{
 *   defaultDimension: number|null,
 *   positions: Float32Array|null
 * }>>}
 */
export async function stageDatasetPositionPayload(options) {
  requireExactObjectKeys(
    options,
    ['generation', 'dimensionManager', 'signal'],
    'dataset position staging'
  );
  const {
    generation,
    dimensionManager,
    signal
  } = options;
  if (
    typeof dimensionManager?.getDefaultLayoutKey !== 'function' ||
    typeof dimensionManager?.getLayout !== 'function' ||
    typeof dimensionManager?.loadLayout !== 'function' ||
    typeof dimensionManager?.getPositions !== 'function' ||
    typeof dimensionManager?.clearCache !== 'function'
  ) {
    throw new ContractError('dataset-position-manager',
      'Dataset position staging requires a DimensionManager.'
    );
  }
  requireSignal(signal, 'Dataset position staging signal');
  if (signal.aborted) {
    throw cancelled('superseded',
      RELOAD_SUPERSEDED_MESSAGE
    );
  }

  const stopStaging = onAbort(signal, () => dimensionManager.clearCache());

  try {
    const defaultLayoutKey = dimensionManager.getDefaultLayoutKey();
    if (defaultLayoutKey === null) {
      return Object.freeze({ defaultDimension: null, positions: null });
    }
    const defaultDimension = dimensionManager.getLayout(defaultLayoutKey).dimension;
    const rawPositions = await dimensionManager.loadLayout(defaultLayoutKey);
    if (signal.aborted) {
      throw cancelled('superseded',
        RELOAD_SUPERSEDED_MESSAGE
      );
    }
    validateDatasetPositionPayload({
      positions: rawPositions,
      identity: generation.identity,
      dimension: defaultDimension
    });

    const positions = await dimensionManager.getPositions(defaultLayoutKey);
    if (signal.aborted) {
      throw cancelled('superseded',
        RELOAD_SUPERSEDED_MESSAGE
      );
    }
    validateDatasetPositionPayload({
      positions,
      identity: generation.identity,
      dimension: defaultDimension
    });
    if (dimensionManager.nCells !== generation.identity.stats.n_cells) {
      throw new InternalError('reload-cell-count-mismatch',
        `DimensionManager cell count (${dimensionManager.nCells}) must equal ` +
        `the dataset identity stats.n_cells ` +
        `(${generation.identity.stats.n_cells}).`
      );
    }

    return Object.freeze({
      defaultDimension,
      positions
    });
  } finally {
    stopStaging();
  }
}

function captureReloadIdentity(captureIdentity) {
  const identity = captureIdentity();
  requireExactObjectKeys(
    identity,
    ['source', 'baseUrl', 'datasetId', 'selectionIdentity'],
    'dataset reload identity'
  );
  const {
    source,
    baseUrl,
    datasetId,
    selectionIdentity
  } = identity;
  if (
    source !== null &&
    (typeof source !== 'object' || Array.isArray(source))
  ) {
    throw new ContractError('dataset-reload-source',
      'Dataset reload identity source must be an object or null.'
    );
  }
  if (
    baseUrl !== null &&
    (typeof baseUrl !== 'string' || baseUrl.length === 0)
  ) {
    throw new ContractError('dataset-reload-base-url',
      'Dataset reload identity baseUrl must be a non-empty string or null.'
    );
  }
  if (
    datasetId !== null &&
    (typeof datasetId !== 'string' || datasetId.length === 0)
  ) {
    throw new ContractError('dataset-reload-dataset-id',
      'Dataset reload identity datasetId must be a non-empty string or null.'
    );
  }
  if (
    selectionIdentity !== null &&
    (
      !Number.isSafeInteger(selectionIdentity) ||
      selectionIdentity < 0
    )
  ) {
    throw new ContractError('dataset-reload-selection-identity',
      'Dataset reload identity selectionIdentity must be a ' +
      'non-negative safe integer or null.'
    );
  }
  if (
    (source === null) !== (baseUrl === null) ||
    (source === null) !== (datasetId === null) ||
    (source === null && selectionIdentity !== null)
  ) {
    throw Object.assign(new Error(
      'Dataset reload identity must describe either one exact selection ' +
      'or four explicit null fields.'
    ), { code: 'dataset-reload-identity-partial' });
  }
  return Object.freeze({
    source,
    baseUrl,
    datasetId,
    selectionIdentity
  });
}

function reloadIdentitiesMatch(left, right) {
  return (
    left.source === right.source &&
    left.baseUrl === right.baseUrl &&
    left.datasetId === right.datasetId &&
    left.selectionIdentity === right.selectionIdentity
  );
}

/**
 * The one owner of "which dataset change does the user want". Every change of
 * the displayed dataset — the startup selection, a sample pick, None, a local
 * file or folder, a connection that opens its only dataset, the synthetic
 * benchmark — begins one transaction here at the moment the user acts, before
 * any of its own I/O. Beginning a transaction aborts the previous one, so the
 * newest choice always wins and an older load can neither keep fetching nor
 * publish late over it.
 *
 * A transaction remains current only while it is the newest one and its
 * captured source identity is unchanged. Its owner calls `finish()` once its
 * work has settled; `whenSettled()` resolves when the newest transaction has
 * finished, which is how a session file chosen during a load waits for the
 * dataset it will be applied to.
 *
 * Every user action that decides what the dataset should be advances one
 * `actionSequence`: each transaction begun, and each action that settles the
 * dataset without changing it — applying a session file — through
 * `recordAction()`. Each is told to `onAction`'s listeners as it happens: a
 * connection still waiting for its server to answer is no change yet, and
 * ends when the person does something newer (`dataset-connections.js`), so
 * the change it begins once answered never replaces a later choice.
 *
 * `beginStartup()` begins the one change the page starts by itself (the
 * dataset startup opens: the person's last one, or the one its address names).
 * It supersedes like any change but is no action of the person's: a
 * connection the person asked for before it began goes on, and replaces it
 * when its server answers (a link typed before the last dataset began to
 * open would otherwise lose to it, its beginning counting as a newer choice).
 *
 * When the application is torn down, `retire()` stops the change in flight
 * as a newer choice would (its reads end, its opening lets go) and refuses
 * every later one. Teardown then waits only for work that has been told to
 * stop, never for a read to answer on its own: a read that never answers
 * would otherwise hold the teardown forever.
 *
 * @param {() => object} captureIdentity
 * @returns {Readonly<{
 *   readonly actionSequence: number,
 *   readonly settled: boolean,
 *   begin: () => DatasetChangeTransaction,
 *   beginStartup: () => DatasetChangeTransaction,
 *   recordAction: () => number,
 *   onAction: (listener: () => void) => (() => void),
 *   retire: () => void,
 *   whenSettled: () => Promise<void>
 * }>}
 *
 * @typedef {Readonly<{
 *   generation: number,
 *   isLatest: () => boolean,
 *   isCurrent: () => boolean,
 *   assertCurrent: () => void,
 *   finish: () => void,
 *   signal: AbortSignal
 * }>} DatasetChangeTransaction
 */
export function createLatestDatasetReloadCoordinator(captureIdentity) {
  if (typeof captureIdentity !== 'function') {
    throw new ContractError('dataset-reload-capture', 'Dataset reload identity capture must be a function.');
  }

  let latestGeneration = 0;
  let actionSequence = 0;
  let latest = null;
  let retired = false;
  const actions = createListenerSet('a dataset action');

  function recordAction() {
    if (actionSequence >= Number.MAX_SAFE_INTEGER) {
      throw Object.assign(new RangeError('Dataset action sequence is exhausted.'), { code: 'dataset-action-sequence-exhausted' });
    }
    actionSequence += 1;
    actions.notify();
    return actionSequence;
  }

  function settle(record) {
    if (record.settled) return;
    record.settled = true;
    record.resolveSettled();
  }

  function begin({ choice = true } = {}) {
    if (retired) {
      throw cancelled('superseded',
        'The application was closed; no dataset change can begin.'
      );
    }
    const identity = captureReloadIdentity(captureIdentity);
    if (latestGeneration >= Number.MAX_SAFE_INTEGER) {
      throw Object.assign(new RangeError('Dataset change generation is exhausted.'), { code: 'dataset-change-generation-exhausted' });
    }
    const previous = latest;
    const controller = new AbortController();
    const generation = ++latestGeneration;
    const { promise: settled, resolve: resolveSettled } = promiseWithResolvers();
    const record = {
      controller,
      generation,
      resolveSettled,
      settled: false,
      settledPromise: settled
    };
    latest = record;
    // A superseded transaction can no longer publish anything, so nothing
    // waits on it any more even while its own unwinding is still running.
    if (previous !== null) {
      cancel(previous.controller, 'superseded', RELOAD_SUPERSEDED_MESSAGE);
      settle(previous);
    }
    if (choice) recordAction();
    return Object.freeze({
      generation,
      signal: controller.signal,
      isLatest() {
        return generation === latestGeneration;
      },
      isCurrent() {
        return (
          !controller.signal.aborted &&
          generation === latestGeneration &&
          reloadIdentitiesMatch(
            identity,
            captureReloadIdentity(captureIdentity)
          )
        );
      },
      assertCurrent() {
        if (
          controller.signal.aborted ||
          generation !== latestGeneration ||
          !reloadIdentitiesMatch(
            identity,
            captureReloadIdentity(captureIdentity)
          )
        ) {
          throw cancelled('superseded',
            RELOAD_SUPERSEDED_MESSAGE
          );
        }
      },
      finish() {
        settle(record);
      },
      /**
       * Stop this change where it is (the person cancelled it): it ends as a
       * superseded one does, and the dataset on screen stays.
       */
      cancel() {
        cancel(controller, 'user', 'The dataset change was canceled.');
      }
    });
  }

  return Object.freeze({
    get actionSequence() {
      return actionSequence;
    },
    /** True when no dataset change is in flight. */
    get settled() {
      return latest === null || latest.settled;
    },
    begin: () => begin(),
    beginStartup: () => begin({ choice: false }),
    /**
     * Record a user action that decides the dataset without changing it, so
     * a slower change the user started earlier cannot override it. It begins
     * no transaction and supersedes nothing that is loading.
     */
    recordAction,
    /** Hear each action as it happens; returns what stops hearing them. */
    onAction: listener => actions.add(listener),
    /**
     * The application is closing: the change in flight stops now, as one a
     * newer choice replaced, and no other begins.
     */
    retire() {
      retired = true;
      if (latest === null) return;
      cancel(latest.controller, 'closed', 'Dataset changes were retired.');
      settle(latest);
    },
    async whenSettled() {
      while (latest !== null && !latest.settled) {
        await latest.settledPromise;
      }
    }
  });
}

/**
 * Own continuations for already-published runtimes independently from staging
 * requests. Starting a newer request does not invalidate the live runtime;
 * only a later successful publication advances this epoch.
 *
 * When the application is torn down, `retire()` ends the live publication as
 * a newer one would: its signal aborts, so work waiting on it (a first
 * frame to record, a read for its cells) stops instead of reaching a
 * disposed viewer, and no publication follows. A first frame queued at the
 * opening that the page closed before would run after dispose() and ask the
 * disposed viewer for its statistics (`open-cells-in-place.spec.mjs`).
 *
 * @returns {Readonly<{
 *   readonly generation: number,
 *   publish: (details?: object) => Readonly<object & {
 *     generation: number,
 *     signal: AbortSignal,
 *     isCurrent: () => boolean,
 *     assertCurrent: () => void
 *   }>,
 *   retire: () => void
 * }>}
 */
export function createLatestDatasetPublicationContinuationOwner() {
  let activeSlot = null;
  let latestGeneration = 0;
  let retired = false;
  const reservedKeys = new Set([
    'assertCurrent',
    'generation',
    'isCurrent',
    'signal'
  ]);

  const owner = {
    get generation() {
      return latestGeneration;
    },
    publish(details = {}) {
      if (retired) {
        throw cancelled('closed', 'Dataset publications were retired.');
      }
      if (
        details === null ||
        typeof details !== 'object' ||
        Array.isArray(details) ||
        Object.getPrototypeOf(details) !== Object.prototype
      ) {
        throw new ContractError('dataset-continuation-details',
          'Dataset publication continuation details must be an object.'
        );
      }
      const detailKeys = Reflect.ownKeys(details);
      if (
        detailKeys.some(
          key => typeof key !== 'string' || reservedKeys.has(key)
        )
      ) {
        throw Object.assign(new Error(
          'Dataset publication continuation details contain a reserved key.'
        ), { code: 'dataset-continuation-reserved-key' });
      }
      if (latestGeneration >= Number.MAX_SAFE_INTEGER) {
        throw Object.assign(new RangeError(
          'Dataset publication continuation generation is exhausted.'
        ), { code: 'dataset-change-generation-exhausted' });
      }

      const generation = latestGeneration + 1;
      const controller = new AbortController();
      let token;
      token = Object.freeze({
        ...details,
        generation,
        signal: controller.signal,
        isCurrent() {
          return (
            activeSlot?.token === token &&
            controller.signal.aborted === false
          );
        },
        assertCurrent() {
          if (
            activeSlot?.token !== token ||
            controller.signal.aborted
          ) {
            throw cancelled('superseded',
              'Dataset continuation was superseded by a newer runtime publication.'
            );
          }
        }
      });

      const previousSlot = activeSlot;
      latestGeneration = generation;
      activeSlot = { controller, token };
      cancel(previousSlot?.controller, 'superseded', RELOAD_SUPERSEDED_MESSAGE);
      return token;
    },
    /**
     * The application is closing: the live publication ends now, as one a
     * newer publication replaced, and no other is made.
     */
    retire() {
      retired = true;
      cancel(activeSlot?.controller, 'closed', 'Dataset publications were retired.');
    }
  };
  return Object.freeze(owner);
}

/**
 * Own the failure boundary for an in-place reload. Superseded work publishes
 * its exact cancellation outcome; only a still-current reload may publish
 * failure UI/analytics. A cancellation is passed on as one: the caller
 * makes one that stopped something under a current change a failure first
 * (`unaskedStopFailure`).
 *
 * @param {object} options
 * @param {unknown} options.error
 * @param {{isCurrent: () => boolean, assertCurrent: () => void}} options.transaction
 * @param {() => void} options.cancel
 * @param {(error: unknown) => Promise<void>|void} options.reportFailure
 * @returns {Promise<never>}
 */
export async function handleDatasetReloadFailure(options) {
  requireExactObjectKeys(
    options,
    ['error', 'transaction', 'cancel', 'reportFailure'],
    'dataset reload failure'
  );
  const {
    error,
    transaction,
    cancel,
    reportFailure
  } = options;
  if (
    typeof transaction?.isCurrent !== 'function' ||
    typeof transaction?.assertCurrent !== 'function'
  ) {
    throw new ContractError('dataset-reload-failure-transaction',
      'Dataset reload failure transaction is invalid.'
    );
  }
  if (
    typeof cancel !== 'function' ||
    typeof reportFailure !== 'function'
  ) {
    throw new ContractError('dataset-reload-failure-handlers',
      'Dataset reload failure handlers must be functions.'
    );
  }
  if (!transaction.isCurrent()) {
    let cancellationError = null;
    try {
      cancel();
    } catch (error) {
      cancellationError = error;
    }
    let assertionError = null;
    try {
      transaction.assertCurrent();
    } catch (error) {
      assertionError = error;
    }
    const supersessionError =
      isCancellation(assertionError)
        ? assertionError
        : cancelled('superseded',
            RELOAD_SUPERSEDED_MESSAGE
          );
    attachSecondaryFailure(supersessionError, cancellationError);
    if (
      assertionError !== null &&
      assertionError !== supersessionError
    ) {
      attachSecondaryFailure(supersessionError, assertionError);
    }
    throw supersessionError;
  }
  if (isCancellation(error)) {
    try {
      cancel();
    } catch (cancellationError) {
      attachSecondaryFailure(error, cancellationError);
    }
    throw error;
  }
  return reportRequiredDatasetReloadFailure(error, reportFailure);
}

const PUBLISHED_STATE_READY_OUTCOMES = new Set([
  'ready',
  'ready-state-canceled',
  'ready-state-error',
  'ready-state-replaced',
  'ready-state-restored'
]);

/**
 * Publish exactly one analytics terminal for the dataset reload that still
 * owns the generation after advertised-state restoration.
 *
 * @param {object} options
 * @param {{status: string}} options.outcome
 * @param {{isCurrent: () => boolean, assertCurrent: () => void}} options.transaction
 * @param {() => void} options.cancel
 * @param {() => void} options.complete
 * @returns {Promise<object>}
 */
export async function settlePublishedDatasetStateOutcome(options) {
  requireExactObjectKeys(
    options,
    ['outcome', 'transaction', 'cancel', 'complete'],
    'published dataset state outcome'
  );
  const {
    outcome,
    transaction,
    cancel,
    complete
  } = options;
  if (
    outcome === null
    || typeof outcome !== 'object'
    || Array.isArray(outcome)
    || typeof outcome.status !== 'string'
  ) {
    throw new ContractError('dataset-outcome-status',
      'Published dataset state outcome must expose one status string.'
    );
  }
  if (
    typeof transaction?.isCurrent !== 'function'
    || typeof transaction?.assertCurrent !== 'function'
    || typeof cancel !== 'function'
    || typeof complete !== 'function'
  ) {
    throw new ContractError('dataset-outcome-owners',
      'Published dataset state settlement owners are invalid.'
    );
  }
  if (
    outcome.status === 'superseded'
    || !transaction.isCurrent()
  ) {
    return handleDatasetReloadFailure({
      error: cancelled('superseded',
        RELOAD_SUPERSEDED_MESSAGE
      ),
      transaction,
      cancel,
      reportFailure() {
        throw Object.assign(new Error(
          'A superseded dataset reload must not publish failure analytics.'
        ), { code: 'dataset-outcome-superseded-analytics' });
      }
    });
  }
  if (!PUBLISHED_STATE_READY_OUTCOMES.has(outcome.status)) {
    throw new ContractError('dataset-outcome-status-unknown',
      `Published dataset state outcome "${outcome.status}" is invalid.`
    );
  }
  transaction.assertCurrent();
  complete();
  return outcome;
}

/**
 * Synchronize non-scientific UI after a complete dataset has already been
 * published. Resource finalization runs exactly once after synchronization,
 * including when synchronization throws. Either error is reported as a ready
 * dataset with impaired controls, never relabeled as a failed scientific
 * reload. A cancellation is the publication superseded only while it is no
 * longer current (`isCurrent`); otherwise it is one of those errors.
 *
 * @param {object} options
 * @param {() => Promise<void>|void} options.synchronize
 * @param {() => Promise<void>|void} options.finalize
 * @param {(error: unknown) => Promise<void>|void} options.reportFailure
 * @param {() => boolean} options.isCurrent - Whether the publication is still the one shown
 * @returns {Promise<
 *   {status: 'ready'} |
 *   {status: 'superseded', finalizationError?: unknown} |
 *   {status: 'ready-ui-error', error: unknown}
 * >}
 */
export async function settlePublishedDatasetUi(options) {
  requireExactObjectKeys(
    options,
    ['synchronize', 'finalize', 'reportFailure', 'isCurrent'],
    'published dataset UI synchronization'
  );
  const { finalize, synchronize, reportFailure, isCurrent } = options;
  if (
    typeof synchronize !== 'function' ||
    typeof finalize !== 'function' ||
    typeof reportFailure !== 'function' ||
    typeof isCurrent !== 'function'
  ) {
    throw new ContractError('dataset-ui-sync-handlers',
      'Published dataset UI synchronization handlers must be functions.'
    );
  }
  const errors = [];
  try {
    await synchronize();
  } catch (error) {
    errors.push(error);
  }
  try {
    await finalize();
  } catch (error) {
    errors.push(error);
  }
  if (errors.length === 0) return { status: 'ready' };
  // Superseded only when a newer publication replaced this one; a
  // cancellation while it is still current stopped something under it.
  const supersessionError = errors.find(error => isChangeStop(error, isCurrent() !== true));
  if (supersessionError !== undefined) {
    const finalizationError = errors.find(
      error => error !== supersessionError
    );
    return finalizationError === undefined
      ? { status: 'superseded' }
      : { status: 'superseded', finalizationError };
  }
  const failures = errors.map(error => (isCancellation(error) ? unaskedStopFailure(error) : error));
  const error = failures.length === 1
    ? failures[0]
    : new AggregateError(
        failures,
        'Dataset UI synchronization and resource retirement failed.'
      );
  try {
    await reportFailure(error);
  } catch (reportingError) {
    if (reportingError === error) throw error;
    throw new AggregateError(
      [error, reportingError],
      'Dataset UI settlement and failure reporting both failed.'
    );
  }
  return { status: 'ready-ui-error', error };
}

/**
 * Create one exact owner for cache-bearing runtime resources. A retirement is
 * attempted at most once even when clearCache() itself throws, preventing
 * failure handlers from repeatedly touching an already-invalid generation.
 *
 * @returns {Readonly<{retire(resource: Object): boolean}>}
 */
export function createDatasetRuntimeRetirementOwner() {
  const retiredResources = new WeakSet();
  return Object.freeze({
    retire(resource) {
      if (
        resource === null ||
        typeof resource !== 'object' ||
        typeof resource.clearCache !== 'function'
      ) {
        throw new ContractError('dataset-runtime-retirement',
          'Dataset runtime retirement requires one cache-bearing resource.'
        );
      }
      if (retiredResources.has(resource)) return false;
      retiredResources.add(resource);
      resource.clearCache();
      return true;
    }
  });
}
