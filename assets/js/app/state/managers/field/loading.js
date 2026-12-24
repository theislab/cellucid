/**
 * @fileoverview DataState field loading + activation.
 *
 * Responsibilities:
 * - Materialize obs/var field arrays via loader functions (byte-bounded
 *   residency: see ./residency.js)
 * - Support user-defined continuous aliases by copying from stable source keys
 * - Activate a field as the current coloring/filter driver
 *
 * Mixed into DataState via `state/managers/field-manager.js`.
 *
 * @module state/managers/field/loading
 */

import { notices } from '../../../../utils/notices.js';
import { isChangedOnHost, isExplainedFailure } from '../../../../data/data-source.js';
import { getReadActivityLog, readPartsOf, showReadsOn } from '../../../../data/read-activity-log.js';
import { factsText, geneReadPlanFacts } from '../../../../data/gene-read-plan.js';
import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { abortReason, awaitWithSignal, cancel, cancelled, cancellationKind, isCancellation, onAbort, requireSignalOrNull } from '../../../../utils/abort.js';
import { cellsSteady, trackCellWork } from '../../../../data/open-cells-work.js';
import { isColumnForm, noteCellsRead, requireColumnForm, unreadTailOf } from '../../../../data/column-forms.js';
import { UndrawableContinuousPayloadError } from '../../../../data/continuous-payload-diagnosis.js';
import { FieldKind, FieldSource } from '../../../utils/field-constants.js';
import { datasetFieldIndex, fieldIdentity, isModalityFeature } from '../../../utils/field-identity.js';
import { getFieldRegistry } from '../../../utils/field-registry.js';
import { adoptScientificFieldDescriptors } from './descriptor-ownership.js';
import { growFieldCategories } from './category-growth.js';
import { readDatasetGeneration } from './field-checks.js';
import { forgetGeneRead, noteGeneRead } from './genes-read.js';
import { resetRangesWords } from '../carried-choices.js';
import { requireOutlierQuantiles } from '../color-outliers.js';
import {
  FetchScheduler,
  requirePriority
} from '../../../../data/fetch-scheduler.js';
import {
  compactedColumn,
  hasFilterState,
  releaseInactiveFieldsOverBudget,
  touchFieldResidency,
} from './residency.js';
import { ContractError, markReported } from '../../../../utils/errors.js';
import { createListenerSet } from '../../../../utils/listener-set.js';

/**
 * Say that a field or gene could not be read: why, in one sentence (a
 * failure written for the person is said as it is; any other is named, its
 * raw text under Details), and Try again, which reads it again and shows it
 * (the load that failed was the person's to see it). A store that changed on
 * its host offers none: this session keeps its validators, so reading again
 * can only meet the same answer, and the sentence says to open it again.
 *
 * @param {import('../../../../utils/notices.js').NoticeCards} notifications
 * @param {string} what - `field cell_type`, `gene CD3E`
 * @param {unknown} error
 * @param {() => void} again
 */
function announceLoadFailure(notifications, what, error, again) {
  // Said here, once: a caller that would say it again skips it (`isReported`).
  markReported(error);
  const raw = error instanceof Error ? error.message : String(error);
  notifications.error(
    isExplainedFailure(error) ? `Cellucid could not read ${what}: ${raw}` : `Cellucid could not read ${what}.`,
    {
      category: 'data',
      ...(isExplainedFailure(error) ? {} : { details: raw }),
      ...(isChangedOnHost(error) ? {} : { action: { label: 'Try again', run: again } })
    }
  );
}

/**
 * A field's values are in again after they were let go of. What it kept from
 * before, its statistics and the ranges set within them, is of the cells
 * read then, which may be others now: its statistics are measured over these
 * values and its ranges carried (`carriedRange`). A column with no value to
 * draw is loaded all the same: picking it says why.
 *
 * @param {import('../../core/data-state.js').DataState} state
 * @param {Object} field
 */
function measureAgain(state, field) {
  if (field._continuousStats === undefined) return;
  const resetRanges = [];
  try {
    state._carryContinuousRanges(field, state.pointCount, { resetRanges });
  } catch (error) {
    if (!(error instanceof UndrawableContinuousPayloadError)) throw error;
  }
  if (resetRanges.length > 0) notices.info(resetRangesWords(resetRanges), { category: 'data' });
}

const sharedLoadOwners = new WeakMap();

/** @type {WeakMap<object, {generation: number, scheduler: FetchScheduler}>} */
const fetchSchedulers = new WeakMap();

/**
 * The download scheduler of the state's current dataset generation, made on
 * its first download. The generation's start closes the one before
 * (`beginDatasetGeneration`), which aborts and rejects every download it
 * still held: no key, slot or in-flight count of one dataset reaches the next.
 */
function fetchSchedulerOf(state) {
  const generation = readDatasetGeneration(state);
  let entry = fetchSchedulers.get(state);
  if (entry?.generation !== generation) {
    // A scheduler still here from an earlier generation is closed before the next starts.
    entry?.scheduler.close(cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.'));
    entry = { generation, scheduler: new FetchScheduler() };
    fetchSchedulers.set(state, entry);
  }
  return entry.scheduler;
}

/** An `openExpressionMatrix` handle of the state's current dataset generation. */
function requireOpenMatrix(state, matrix) {
  if (
    matrix === null || typeof matrix !== 'object' ||
    !Array.isArray(matrix.fields) || typeof matrix.loader?.readSparseColumn !== 'function'
  ) {
    throw new ContractError('expression-matrix-handle', 'An expression matrix is read through its openExpressionMatrix() handle.');
  }
  if (matrix.generation !== readDatasetGeneration(state)) throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
  return matrix;
}

/** The descriptors of genes of an `openExpressionMatrix` handle, by position. */
function matrixDescriptors(matrix, genes) {
  return genes.map(gene => {
    const descriptor = matrix.fields[gene];
    if (descriptor === undefined) throw Object.assign(new RangeError(`${matrix.expression} has no gene ${gene}.`), { code: 'matrix-gene-missing' });
    return descriptor;
  });
}

/** Each shared load's key: its reads carry it, so a job joining the load adopts them. */
let nextSharedLoadKey = 1;

function createSharedLoadOwner() {
  return {
    controller: new AbortController(),
    settled: false,
    task: null,
    waiters: new Set(),
    // Who hears a gene on more cells as they are read (`onPartial`).
    partials: createListenerSet('a gene read on more cells'),
    readKey: `field-load-${nextSharedLoadKey++}`
  };
}

function subscribeToSharedLoad(owner, signal) {
  if (
    owner === null
    || typeof owner !== 'object'
    || !(owner.controller instanceof AbortController)
    || owner.task === null
  ) {
    throw new ContractError('field-load-owner', 'Shared field load owner is invalid.');
  }
  const lease = {};
  let released = false;
  let stopListening = () => {};
  const release = () => {
    if (released) return;
    released = true;
    stopListening();
    owner.waiters.delete(lease);
    if (
      owner.settled === false
      && owner.waiters.size === 0
      && owner.controller.signal.aborted === false
    ) {
      // The person's Cancel (the last to leave) says the load was stopped by
      // them; any other way of leaving -- a supersession, a failure the
      // waiter's own signal carried -- is the load no longer wanted, never a
      // failure of the load itself.
      owner.controller.abort(
        signal?.aborted === true && isCancellation(signal.reason)
          ? signal.reason
          : cancelled('superseded', 'Field loading has no remaining consumers.')
      );
    }
  };
  owner.waiters.add(lease);
  stopListening = onAbort(signal, release);
  return awaitWithSignal(owner.task, signal).finally(release);
}

function observeSharedLoad(field, owner) {
  const settle = () => {
    owner.settled = true;
    if (sharedLoadOwners.get(field) === owner) {
      sharedLoadOwners.delete(field);
    }
  };
  owner.task.then(settle, settle);
}

function requireCurrentSharedLoad(field, task) {
  if (field._loadingPromise !== task) {
    throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
  }
}

function abortSharedLoad(field, message) {
  const owner = sharedLoadOwners.get(field);
  if (
    owner?.task === field?._loadingPromise
    && owner.settled === false
    && owner.controller.signal.aborted === false
  ) {
    owner.controller.abort(cancelled('closed', message));
  }
}

function captureLoadOwner(
  state,
  {
    descriptor,
    field,
    fieldIndex,
    loader,
    source
  }
) {
  return Object.freeze({
    datasetGeneration: readDatasetGeneration(state),
    descriptor,
    field,
    fieldIndex,
    loader,
    pointCount: state.pointCount,
    source
  });
}

/**
 * Whether an open view lists `owner`'s field at its position: every view holds
 * field objects of its own, and the focus may have moved since.
 */
function isListedInAView(state, owner) {
  const lists = owner.source === FieldSource.OBS ? 'obsData' : 'varData';
  return [state, ...(state.viewContexts?.values() ?? [])]
    .some(view => view[lists]?.fields?.[owner.fieldIndex] === owner.field);
}

/**
 * Whether what a load reads is still what its field holds. A field read from
 * the dataset is judged by its descriptor and its reader, not by the view in
 * focus: the person may select another view while it is read, and its values
 * are every view's (the value caches).
 */
function isCurrentLoadOwner(state, owner) {
  const isObservation = owner.source === FieldSource.OBS;
  const descriptors = isObservation
    ? state._obsFieldDescriptors
    : state._varFieldDescriptors;
  const loader = isObservation
    ? state.fieldLoader
    : isModalityFeature(owner.field) ? state.featureLoaderNow(owner.field) : state.varFieldLoader;
  return (
    readDatasetGeneration(state) === owner.datasetGeneration
    && state.pointCount === owner.pointCount
    && (
      owner.descriptor === null
        ? isListedInAView(state, owner)
        : descriptors?.[owner.fieldIndex] === owner.descriptor
    )
    && (
      owner.loader === null
      || loader === owner.loader
    )
  );
}

function assertCurrentLoadOwner(state, owner) {
  if (!isCurrentLoadOwner(state, owner)) {
    throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
  }
}

function validateLoadedLength(values, pointCount, message) {
  if (
    values !== null
    && values !== undefined
    && values.length !== pointCount
  ) {
    throw Object.assign(new Error(`${message} (${values.length} vs ${pointCount}).`), { code: 'field-values-length' });
  }
}

/** Every view's copy of the obs field at `fieldIndex`, each once: the state's own list first, then the views' lists. */
function viewCopiesOf(state, fieldIndex) {
  const lists = [state.obsData?.fields, ...[...(state.viewContexts?.values() ?? [])].map(context => context?.obsData?.fields)];
  return [...new Set(lists.filter(Array.isArray))].map(fields => fields[fieldIndex]).filter(Boolean);
}

/**
 * Give a categorical field the categories its first load found (an AnnData
 * column publishes none until it is read: a string or boolean column's are
 * its labels among the open cells, a categorical's its stored dictionary,
 * or, when that has more categories than there are open cells, the ones its
 * open cells hold, `storedCategoryCount` of them stored), with their colors
 * (the file's for a categorical, the ones its labels name for a text
 * column), shown under their display names. A field whose categories are
 * known keeps them: the dataset codes a column one way for its whole life,
 * a text column's (and a categorical coded by the categories its open cells
 * hold) growing by label when cells opened since hold labels it had not
 * shown (`category-growth.js`).
 *
 * The centroids cached per layout are one Map the views' copies share, and
 * name categories as they are shown, so a copy given its categories takes the
 * cache of a copy that has them already: before, what the cache names is
 * unknown to it (renamed while another view showed the field).
 */
function adoptFoundCategories(state, fieldIndex, field, categories, palette = null, storedCategoryCount = undefined) {
  if (categories === undefined) return;
  if (!Array.isArray(categories)) {
    throw new ContractError('field-found-categories', `Field "${field.key}" found categories must be an array.`);
  }
  if (storedCategoryCount !== undefined) {
    // More categories stored than cells open: its categories are the ones
    // its open cells hold (a saved category it lacks is held until cells
    // holding it open, `pending-categories.js`), of `storedCategoryCount`.
    field.discovered = true;
    field.storedCategoryCount = storedCategoryCount;
  }
  const owner = { source: FieldSource.OBS, originalKey: field._originalKey || field.key, label: `obs field "${field.key}"` };
  if (field.categories !== null) {
    const shown = Object.hasOwn(field, '_originalCategories') ? field._originalCategories : field.categories;
    if (categories.length > shown.length) growFieldCategories(state, field, { categories, palette }, owner);
    return;
  }
  if (Array.isArray(palette) && palette.length === categories.length) field.palette = palette;
  const known = viewCopiesOf(state, fieldIndex).find(copy => copy !== field && Array.isArray(copy.categories));
  field.centroidsByLayout = new Map();
  field._normalizedLayouts = new Set();
  field.categories = [...categories];
  state._applyCategoryOverlay(field, owner.source, owner.originalKey, owner.label);
  if (known !== undefined) {
    field.centroidsByLayout = known.centroidsByLayout;
    field._normalizedLayouts = known._normalizedLayouts;
  }
}

/**
 * The obs field at `fieldIndex`, listed as numbers, made the text column
 * `descriptor` describes (an integer column whose first load found
 * identifiers past 2^53, `readExactIntegers`): its descriptor replaced, and
 * each view's copy of the field given the kind, the categories to be found
 * and the codes of a text column, its numbers dropped. The selectors list
 * it with the categorical fields from now on (`field:changed`, sent by the
 * load once the field holds its codes).
 */
function adoptTextColumn(state, fieldIndex, descriptor, asText) {
  const descriptors = [...(state._obsFieldDescriptors ?? [])];
  descriptors[fieldIndex] = descriptor;
  state._obsFieldDescriptors = Object.freeze(descriptors);
  // A categorical field's centroids, cached per layout: one Map every view's
  // copy shares, as a field listed categorical has (`view-context-viewer-sync.js`).
  const centroidsByLayout = new Map();
  for (const copy of viewCopiesOf(state, fieldIndex)) {
    if (copy.kind === FieldKind.CATEGORY) continue;
    copy.kind = FieldKind.CATEGORY;
    copy.centroidsByLayout = centroidsByLayout;
    for (const key of ['categories', 'categoryCount', 'codesDtype', 'codesMissingValue', 'palette', 'discovered', 'outlierQuantilesPath']) copy[key] = descriptor[key];
    delete copy.values;
    delete copy.outlierQuantiles;
    // A color map is a continuous field's; a categorical's id names a palette.
    delete copy._colormapId;
    copy.asText = asText;
    copy.loaded = false;
  }
}

export class FieldLoadingMethods {
  /**
   * Begin the next dataset generation: another dataset (or none) is
   * published, or the open cells change under the loads. Every read of the
   * generation before stops now, where it is: its download scheduler is
   * closed, which aborts each download it holds and rejects its waiters, so a
   * field or gene still loading ends (its notice with it) even when its source
   * never answers, and the outlier jobs reading its latent space are retired.
   * Nothing of the replaced generation waits for a later load to close it.
   * @this {import('../../core/data-state.js').DataState}
   */
  beginDatasetGeneration() {
    this._datasetGeneration = readDatasetGeneration(this) + 1;
    const replaced = fetchSchedulers.get(this);
    fetchSchedulers.delete(this);
    replaced?.scheduler.close(cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.'));
    this.retireOutlierJobs();
  }

  /** @this {import('../../core/data-state.js').DataState} */
  setFieldLoader(loaderFn) {
    this.fieldLoader = loaderFn;
  }

  /**
   * The gene loader of the mapped matrix: one that shows the expression
   * transform (`expression-values.js` `shownVarLoader`), taken as it is, or
   * the matrix's own loader (a dataset just published: its values as
   * stored, the transform off).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {Function|null} loaderFn
   */
  setVarFieldLoader(loaderFn) {
    this.varFieldLoader = loaderFn;
    // The open cells its genes are read for (`gene-sample.js`).
    void this.refreshGeneSample();
  }

  /**
   * Run one read through the state's download scheduler
   * (`data/fetch-scheduler.js`), as the state's own reads are: what a read
   * of a loader that is not installed yet (a transform's cells' totals,
   * `expression-values.js`) waits on.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{priority?: string, signal?: AbortSignal|null, start: (signal: AbortSignal, priority: string) => Promise<*>}} read
   * @returns {Promise<*>}
   */
  scheduleLoaderRead({ priority = 'bulk', signal = null, start }) {
    return fetchSchedulerOf(this).run({ key: {}, priority, signal: requireSignalOrNull(signal ?? null, 'Field loading signal'), start });
  }

  /** @this {import('../../core/data-state.js').DataState} */
  getDatasetGeneration() {
    return readDatasetGeneration(this);
  }

  /** @this {import('../../core/data-state.js').DataState} */
  initVarData(geneList) {
    if (!geneList) return;
    const geneFields = geneList?.fields || [];
    this._varFieldDescriptors = adoptScientificFieldDescriptors(geneFields);
    const normalizedFields = geneFields.map((field) => ({
      ...field,
      loaded: Boolean(field?.values),
      _loadingPromise: null,
      _loadingSignal: null
    }));
    // The modality whose genes these are, by which a name may call them (`prot:CD3`, `geneIdentities`).
    this.varData = { ...geneList, fields: normalizedFields, modality: this.dataMapping?.modality ?? null };
    // The list as read: the expression transform shows it again under
    // another loader (`expression-values.js`).
    this._varGeneList = geneList;
    this._varFieldDataCache.clear();
    // The genes listed: the open cells they are read for (`gene-sample.js`).
    void this.refreshGeneSample();
  }

  /**
   * Where the column of the file, or the gene, that a copy of a numeric field
   * names (`_sourceField`) is in its source's list, or -1. A copy of any
   * other field holds its own values: what a notebook pushed and what a
   * computation made can be replaced or go (`overlay-public.js`
   * `duplicateField`), so a name never finds those here.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {object} field
   * @returns {number}
   */
  copiedFieldIndex(field) {
    const gene = field._fieldSource === FieldSource.VAR;
    const fields = (gene ? this.varData : this.obsData)?.fields ?? [];
    const index = datasetFieldIndex(fields, field._sourceField.sourceKey);
    return index >= 0 && !gene && this.isComputedField(fields[index]) ? -1 : index;
  }

  /**
   * Ensure a field is loaded before use.
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex - Index of the field in obsData.fields
   * @param {Object} [options] - Options
   * @param {boolean} [options.silent=false] - If true, suppress notifications (for batch operations)
   * @returns {Promise<Object>} The loaded field object
   */
  async ensureFieldLoaded(fieldIndex, options = {}) {
    const {
      signal: rawSignal = null,
      silent = false
    } = options;
    const signal = requireSignalOrNull(rawSignal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    // The open cells being changed in place: loaded on the cells after it
    // (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await awaitWithSignal(steady, signal);
    const field = this.obsData?.fields?.[fieldIndex];
    if (!field) throw Object.assign(new Error(`Obs field ${fieldIndex} is not available.`), { code: 'obs-field-unavailable' });
    const cacheKey = fieldIdentity(field);

    // A field that holds its own values (a pushed column) has nothing to
    // read: its values come with it, or with its session chunk.
    if (
      field.loaded !== true &&
      field._isUserDefined === true &&
      field.kind === FieldKind.CONTINUOUS &&
      field._sourceField === null
    ) {
      throw Object.assign(new Error(`The values of "${field.key}" were not restored with the session.`), { code: 'field-values-not-restored' });
    }

    // A copy of a column of the file reads that column's values.
    if (
      field.loaded !== true &&
      field._isUserDefined === true &&
      field._userDefinedId &&
      field.kind === FieldKind.CONTINUOUS &&
      field._sourceField?.sourceKey
    ) {
      const { sourceKey } = field._sourceField;
      const sourceIndex = this.copiedFieldIndex(field);
      if (sourceIndex < 0) {
        throw Object.assign(new Error(`"${field.key}" copies "${sourceKey}", which is no column of this file, and holds no numbers of its own.`), { code: 'field-copy-source-missing' });
      }

      const aliasOwner = captureLoadOwner(this, {
        descriptor: null,
        field,
        fieldIndex,
        loader: null,
        source: FieldSource.OBS
      });
      const sourceField = await this.ensureFieldLoaded(sourceIndex, options);
      if (signal?.aborted) throw abortReason(signal);
      assertCurrentLoadOwner(this, aliasOwner);
      if (this.obsData?.fields?.[sourceIndex] !== sourceField) {
        throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
      }
      const values = sourceField?.values;
      if (!values || typeof values.length !== 'number') {
        throw Object.assign(new Error(`Source field "${sourceKey}" has no values to copy`), { code: 'field-copy-source-unread' });
      }

      // The one array of both: a field's values are never written in place.
      field.values = values;
      if (sourceField?.outlierQuantiles) field.outlierQuantiles = sourceField.outlierQuantiles;
      field.loaded = true;
      measureAgain(this, field);
      field._loadingPromise = null;
      this._fieldDataCache.set(cacheKey, { values: field.values, outlierQuantiles: field.outlierQuantiles });
      touchFieldResidency(this, FieldSource.OBS, cacheKey);
      return field;
    }

    if (field.loaded) {
      if (!this._fieldDataCache.has(cacheKey)) {
        this._fieldDataCache.set(cacheKey, {
          values: field.values,
          codes: field.codes,
          outlierQuantiles: field.outlierQuantiles
        });
      }
      touchFieldResidency(this, FieldSource.OBS, cacheKey);
      return field;
    }
    if (field._loadingPromise) {
      const activeOwner = sharedLoadOwners.get(field);
      if (
        activeOwner?.task === field._loadingPromise
        && activeOwner.controller.signal.aborted === false
      ) {
        return subscribeToSharedLoad(activeOwner, signal);
      }
      if (activeOwner?.task !== field._loadingPromise) {
        return awaitWithSignal(field._loadingPromise, signal);
      }
    }
    if (!this.fieldLoader) throw Object.assign(new Error(`No loader configured for field "${field.key}".`), { code: 'field-loader-missing' });

    const cached = this._fieldDataCache.get(cacheKey);
    if (cached) {
      if (cached.values) field.values = cached.values;
      if (cached.codes) field.codes = cached.codes;
      if (cached.outlierQuantiles) field.outlierQuantiles = cached.outlierQuantiles;
      adoptFoundCategories(this, fieldIndex, field, cached.categories, cached.palette, cached.storedCategoryCount);
      field.loaded = true;
      measureAgain(this, field);
      touchFieldResidency(this, FieldSource.OBS, cacheKey);
      return field;
    }

    const loaderField = this._obsFieldDescriptors?.[fieldIndex];
    if (!loaderField) {
      throw Object.assign(new Error(
        `No immutable scientific descriptor is available for obs field "${field.key}".`
      ), { code: 'field-descriptor-missing' });
    }
    const loader = this.fieldLoader;
    const owner = captureLoadOwner(this, {
      descriptor: loaderField,
      field,
      fieldIndex,
      loader,
      source: FieldSource.OBS
    });

    const sharedOwner = createSharedLoadOwner();
    const sharedSignal = sharedOwner.controller.signal;
    // Its notification (unless silent, batch operations) can stop it, as a
    // gene's can: at 10M cells a field is a long read too.
    const notifications = notices;
    const notifId = silent ? null : notifications.loading(`Load field: ${field.key}`, {
      shortTitle: 'Load a field',
      category: 'data',
      onCancel: () => cancel(sharedOwner.controller, 'user', `Loading "${field.key}" was canceled.`)
    });
    // Its card shows the column's read itself, how far and how fast, so the read gets no card of its own beside it.
    const stopReadNotice = notifId === null ? () => {} : showReadsOn(`field-notification-${notifId}`, {
      owns: activity => activity.kind === 'field' && activity.label.includes(`obs['${loaderField.key}']`),
      show: ({ share, ...parts }) => {
        if (notifications.hasNotification(notifId)) notifications.updateProgress(notifId, share, parts);
      },
    });
    let task;
    task = Promise.resolve()
      .then(() => {
        if (sharedSignal.aborted) throw abortReason(sharedSignal);
        // An observation field is what a view is about to show: it goes
        // through the download scheduler as a foreground load, so a long
        // analysis run's gene downloads wait while it arrives
        // (data/fetch-scheduler.js).
        return awaitWithSignal(
          fetchSchedulerOf(this).run({
            key: sharedOwner,
            priority: 'normal',
            signal: sharedSignal,
            start: downloadSignal => loader(loaderField, { signal: downloadSignal })
          }),
          sharedSignal
        );
      })
      .then((loadedData) => {
        if (sharedSignal.aborted) throw abortReason(sharedSignal);
        requireCurrentSharedLoad(field, task);
        assertCurrentLoadOwner(this, owner);
        const nextValues = loadedData?.values ?? field.values;
        const nextCodes = loadedData?.codes ?? field.codes;
        const nextOutlierQuantiles =
          loadedData?.outlierQuantiles ?? field.outlierQuantiles;
        validateLoadedLength(
          nextValues,
          owner.pointCount,
          `Field "${field.key}" values length mismatch`
        );
        validateLoadedLength(
          nextCodes,
          owner.pointCount,
          `Field "${field.key}" codes length mismatch`
        );
        validateLoadedLength(
          nextOutlierQuantiles,
          owner.pointCount,
          `Field "${field.key}" outlier length mismatch`
        );
        if (sharedSignal.aborted) throw abortReason(sharedSignal);
        requireCurrentSharedLoad(field, task);
        assertCurrentLoadOwner(this, owner);
        // A column listed as numbers that its first load found to hold
        // identifiers past 2^53 is a text column from now on, in every view
        // (data-loaders.js `textColumnDescriptor`); a text column says why.
        const becameText = loadedData?.descriptor !== undefined;
        if (becameText) adoptTextColumn(this, fieldIndex, loadedData.descriptor, loadedData.asText);
        if (typeof loadedData?.asText === 'string') field.asText = loadedData.asText;
        // The categories a column has are found by its first load when its
        // field list could not state them (data-loaders.js).
        const foundCategories = loadedData?.categories;
        adoptFoundCategories(this, fieldIndex, field, foundCategories, loadedData?.palette ?? null, loadedData?.storedCategoryCount);
        if (nextValues !== undefined) field.values = nextValues;
        if (nextCodes !== undefined) field.codes = nextCodes;
        if (nextOutlierQuantiles !== undefined) {
          field.outlierQuantiles = nextOutlierQuantiles;
        }
        field.loaded = true;
        measureAgain(this, field);
        if (becameText) {
          getFieldRegistry().invalidate();
          this._notifyFieldChange?.(FieldSource.OBS, fieldIndex, 'kind');
        }
        if (field._loadingPromise === task) {
          field._loadingPromise = null;
          field._loadingSignal = null;
        }
        this._fieldDataCache.set(cacheKey, {
          values: field.values,
          codes: field.codes,
          outlierQuantiles: field.outlierQuantiles,
          ...(foundCategories === undefined
            ? {}
            : { categories: foundCategories, palette: loadedData?.palette ?? null, storedCategoryCount: loadedData?.storedCategoryCount })
        });
        touchFieldResidency(this, FieldSource.OBS, cacheKey);
        if (notifId) notifications.complete(notifId, `Loaded field: ${field.key}`);
        return field;
      })
      .catch((err) => {
        if (field._loadingPromise === task) {
          field._loadingPromise = null;
          field._loadingSignal = null;
        }
        if (notifId) {
          if (cancellationKind(sharedSignal.reason) === 'user' || cancellationKind(err) === 'user') {
            notifications.cancelled(notifId);
          } else if (sharedSignal.aborted || isCancellation(err)) {
            // Superseded, or its dataset's caches released under it: never a failure.
            notifications.dismiss(notifId);
          } else {
            notifications.dismiss(notifId);
            announceLoadFailure(notifications, `field ${field.key}`, err, () => {
              void this.ensureFieldLoaded(fieldIndex)
                .then(() => this.setActiveField(fieldIndex))
                .catch(() => {});
            });
          }
        }
        throw err;
      });

    sharedOwner.task = task;
    sharedLoadOwners.set(field, sharedOwner);
    observeSharedLoad(field, sharedOwner);
    task.then(stopReadNotice, stopReadNotice);
    field._loadingPromise = trackCellWork(task);
    field._loadingSignal = sharedSignal;
    return subscribeToSharedLoad(sharedOwner, signal);
  }

  /**
   * Ensure a var field (gene) is loaded before use.
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex - Index of the field in varData.fields
   * @param {Object} [options] - Options
   * @param {boolean} [options.silent=false] - If true, suppress notifications (for batch operations)
   * @param {'high'|'normal'|'bulk'|'low'} [options.priority='normal'] - How
   *   urgently the gene is needed (data/fetch-scheduler.js): `high` for a gene
   *   the user chose and waits to see, `bulk` for one of a long run's genes,
   *   `low` for a prefetch. A caller joining a load already under way raises
   *   its priority.
   * @param {string|null} [options.owner=null] - The job (an analysis's) a
   *   load it starts is read for, whose notification shows it; a job joining
   *   a load already under way adopts its reads
   *   (`data/read-activity-log.js`, `adopt`)
   * @param {((column: Float32Array|import('../../../../data/column-forms.js').ColumnForm, cells: number) => void)|null} [options.onPartial=null] -
   *   While the gene index of a matrix indexed in segments is built (a
   *   subsample's: `anndata/prefix-column-index.js`), the gene on the first
   *   `cells` open cells (a sample of them), the rest not read, each time it
   *   has more: its sparse form when smaller (`data/column-forms.js`), else
   *   one value an open cell, NaN on the rest; the field itself loads only
   *   whole (`showPartialVarField`)
   * @returns {Promise<Object>} The loaded field object
   */
  async ensureVarFieldLoaded(fieldIndex, options = {}) {
    const {
      signal: rawSignal = null,
      silent = false,
      priority = 'normal',
      owner: readOwner = null,
      onPartial = null
    } = options;
    requirePriority(priority);
    const signal = requireSignalOrNull(rawSignal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    const steady = cellsSteady();
    if (steady !== null) await awaitWithSignal(steady, signal);
    const field = this.varData?.fields?.[fieldIndex];
    if (!field) throw Object.assign(new Error(`Var field ${fieldIndex} is not available.`), { code: 'gene-unavailable' });
    noteGeneRead(this, fieldIndex);
    const cacheKey = fieldIdentity(field);

    // A copy of a gene reads that gene's values.
    if (
      field.loaded !== true &&
      field._isUserDefined === true &&
      field._userDefinedId &&
      field.kind === FieldKind.CONTINUOUS &&
      field._sourceField?.sourceKey &&
      !isModalityFeature(field)
    ) {
      const { sourceKey } = field._sourceField;
      // A copy of a feature of another modality made in an earlier session: the feature is a field again first.
      await this.openFeatures([sourceKey], { signal });
      const sourceIndex = this.copiedFieldIndex(field);
      if (sourceIndex < 0) {
        throw Object.assign(new Error(`"${field.key}" copies the gene "${sourceKey}", which is not among the genes shown.`), { code: 'gene-copy-source-missing' });
      }

      const aliasOwner = captureLoadOwner(this, {
        descriptor: null,
        field,
        fieldIndex,
        loader: null,
        source: FieldSource.VAR
      });
      const sourceField = await this.ensureVarFieldLoaded(sourceIndex, options);
      if (signal?.aborted) throw abortReason(signal);
      assertCurrentLoadOwner(this, aliasOwner);
      if (this.varData?.fields?.[sourceIndex] !== sourceField) {
        throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
      }
      const values = sourceField?.values;
      if (!values || typeof values.length !== 'number') {
        throw Object.assign(new Error(`Source gene "${sourceKey}" has no values to copy`), { code: 'gene-copy-source-unread' });
      }

      // The one array of both, as above.
      field.values = values;
      field.loaded = true;
      measureAgain(this, field);
      field._loadingPromise = null;
      this._varFieldDataCache.set(cacheKey, { values: field.values });
      touchFieldResidency(this, FieldSource.VAR, cacheKey);
      return field;
    }

    // A feature of another modality is read by its own modality's loader (`modality-features.js`).
    const feature = isModalityFeature(field) && field.loaded !== true ? await awaitWithSignal(this.readingOfFeature(field), signal) : null;
    if (feature !== null && this.varData?.fields?.[fieldIndex] !== field) {
      throw cancelled('superseded', 'Field loading was superseded by a replacement dataset generation.');
    }

    if (field.loaded) {
      if (!this._varFieldDataCache.has(cacheKey)) {
        this._varFieldDataCache.set(cacheKey, { values: field.values });
      }
      touchFieldResidency(this, FieldSource.VAR, cacheKey);
      await this.completeGene?.(field, signal);
      return field;
    }
    if (field._loadingPromise) {
      const activeOwner = sharedLoadOwners.get(field);
      if (
        activeOwner?.task === field._loadingPromise
        && activeOwner.controller.signal.aborted === false
      ) {
        // A gene prefetched, or queued by a long run, that the user now
        // waits for goes first.
        fetchSchedulerOf(this).raise(activeOwner, priority);
        // A job joining a load a view started takes its reads as its own:
        // one notification for the run, the job's.
        if (readOwner !== null) getReadActivityLog().adopt(activeOwner.readKey, readOwner);
        if (typeof onPartial === 'function') activeOwner.partials.add(onPartial);
        return subscribeToSharedLoad(activeOwner, signal);
      }
      if (activeOwner?.task !== field._loadingPromise) {
        return awaitWithSignal(field._loadingPromise, signal);
      }
    }
    if (feature === null && !this.varFieldLoader) throw Object.assign(new Error(`No loader configured for var field "${field.key}".`), { code: 'gene-loader-missing' });

    const cached = this._varFieldDataCache.get(cacheKey);
    if (cached) {
      if (cached.values) {
        field.values = cached.values;
      } else if (cached.form) {
        // Kept as its sparse form while inactive (`field/residency.js`): its
        // column made again from it, no read.
        field.values = compactedColumn(cached);
        this._varFieldDataCache.set(cacheKey, { values: field.values });
      }
      field.loaded = true;
      measureAgain(this, field);
      touchFieldResidency(this, FieldSource.VAR, cacheKey);
      await this.completeGene?.(field, signal);
      return field;
    }

    const loaderField = feature === null ? this._varFieldDescriptors?.[fieldIndex] : feature.descriptor;
    if (!loaderField) {
      throw Object.assign(new Error(
        `No immutable scientific descriptor is available for var field "${field.key}".`
      ), { code: 'gene-descriptor-missing' });
    }
    const loader = feature === null ? this.varFieldLoader : feature.loader;
    const owner = captureLoadOwner(this, {
      descriptor: feature === null ? loaderField : null,
      field,
      fieldIndex,
      loader,
      source: FieldSource.VAR
    });

    const sharedOwner = createSharedLoadOwner();
    // When the read started: a gene sample's first gene times the link
    // (`topUpGeneSample`).
    const startedAt = performance.now();
    // Genes read for more cells in the gene time wait while this one is read.
    const resumeTopUp = this.yieldGeneSampleTopUp?.() ?? (() => {});
    // The caller that starts the load hears its partial answers too, as one
    // that joins it does (above).
    if (typeof onPartial === 'function') sharedOwner.partials.add(onPartial);
    const sharedSignal = sharedOwner.controller.signal;
    // Show loading notification for gene expression (unless silent mode for
    // batch operations), with Cancel: a gene of a matrix stored cell by cell
    // may read the whole matrix, and the person who waits decides.
    const notifications = notices;
    const notifId = silent ? null : notifications.loading(`Load gene: ${field.key}`, {
      shortTitle: 'Load a gene',
      category: 'data',
      onCancel: () => sharedOwner.controller.abort(cancelled('user', `Loading \"${field.key}\" was canceled.`))
    });
    // What its card says: its reads (how far, how fast, a wait its host named),
    // the cells colored so far, and what the read costs, behind the (i).
    /** @type {{read: Object|null, colored: {share: number, remainingMs: number|null, amount: string}|null, cost: string|null}} */
    const said = { read: null, colored: null, cost: null };
    const showGeneRead = () => {
      if (notifId === null || sharedOwner.settled || !notifications.hasNotification(notifId)) return;
      const { share = null, rate = null, remainingMs = null, amount = null, state = null, notes = null } = said.read ?? {};
      notifications.updateProgress(notifId, said.colored === null ? share : said.colored.share, {
        rate,
        remainingMs: said.colored === null ? remainingMs : said.colored.remainingMs,
        amount: [said.colored?.amount, amount].filter(Boolean).join(' · ') || null,
        state,
        notes: [notes, said.cost].filter(Boolean).join('\n') || null,
      });
    };
    // This card shows the gene's reads: the read notifications leave them out
    // (`read-progress-notifications.js`), so a wait is said once.
    if (notifId !== null) getReadActivityLog().adopt(sharedOwner.readKey, `gene-notification-${notifId}`);
    // What the read costs is said before it runs, when it is the whole matrix.
    if (notifId !== null && typeof loader.readPlan === 'function') {
      Promise.resolve()
        .then(() => loader.readPlan(loaderField))
        .then((plan) => {
          // What it reads and how long, then why (from the file's layout) and what follows.
          const facts = geneReadPlanFacts(plan);
          if (facts === null) return;
          said.cost = `${facts.summary}\n${factsText(facts.rows)}`;
          showGeneRead();
        })
        .catch((error) => {
          // The read itself reports what failed; the plan only describes it,
          // and a plan stopped with its read is no failure.
          if (!isCancellation(error)) console.warn(`Could not tell what loading gene "${field.key}" costs:`, error);
        });
    }
    // A wait its host named (a served store laying the matrix out, a host's
    // request budget, `formats/io/byte-source.js`) is said in the host's own
    // words, until the gene's bytes come. Not a failure.
    const stopReadNotice = notifId === null ? () => {} : getReadActivityLog().subscribe((activity) => {
      if (activity.status !== 'running' || !activity.keys?.includes(sharedOwner.readKey)) return;
      said.read = readPartsOf(activity);
      showGeneRead();
    });
    // The first partial answer (`onPartial`): when, and on how many cells.
    let partialsSeen = null;
    let task;
    // What the values shown need beside the gene (`shownVarLoader`'s `prepare`), before the gene takes its turn.
    const prepared = typeof loader.prepare === 'function' ? awaitWithSignal(loader.prepare({ signal: sharedSignal }), sharedSignal) : undefined;
    task = Promise.resolve(prepared)
      .then(() => {
        if (sharedSignal.aborted) throw abortReason(sharedSignal);
        // One download scheduler for every gene load (data/fetch-scheduler.js):
        // a gene the user waits for starts at once and holds back new
        // downloads of long runs and prefetches until it has arrived.
        return awaitWithSignal(
          fetchSchedulerOf(this).run({
            key: sharedOwner,
            priority,
            signal: sharedSignal,
            start: (downloadSignal, startPriority, aside) => loader(loaderField, {
              signal: downloadSignal,
              priority: startPriority,
              aside,
              owner: readOwner,
              key: sharedOwner.readKey,
              // The gene on more cells as they are read: said on its
              // notification, and handed to whoever asked to see it.
              onPartial: (column, cells) => {
                if (sharedOwner.settled || sharedSignal.aborted || column.length !== owner.pointCount) return;
                if (notifId !== null && notifications.hasNotification(notifId)) {
                  // The whole gene's time left, from the cells colored since
                  // the first colors (every open cell's rows are read: the
                  // time goes with the cells, `geneLayoutReason`). A gene read
                  // for a sample of the open cells (`gene-sample.js`) is read
                  // for those only: they are its whole.
                  const readFor = Math.min(owner.pointCount, this.geneSampleOfField(field)?.cells ?? owner.pointCount);
                  const now = performance.now();
                  partialsSeen ??= { at: now, cells };
                  const rate = cells > partialsSeen.cells ? (cells - partialsSeen.cells) / (now - partialsSeen.at) : null;
                  // A sample of the cells; the others show as missing until read (said behind the (i)).
                  said.colored = {
                    share: Math.min(100, (100 * cells) / readFor),
                    remainingMs: rate === null ? null : Math.max(0, readFor - cells) / rate,
                    amount: `${formatCount(cells)} of ${formatCountOf(readFor, 'cell')} colored`,
                  };
                  showGeneRead();
                }
                sharedOwner.partials.notify(column, cells);
              }
            })
          }),
          sharedSignal
        );
      })
      .then(async (loadedData) => {
        const requireCurrent = () => {
          if (sharedSignal.aborted) throw abortReason(sharedSignal);
          requireCurrentSharedLoad(field, task);
          assertCurrentLoadOwner(this, owner);
        };
        requireCurrent();
        let nextValues = loadedData?.values ?? field.values;
        validateLoadedLength(
          nextValues,
          owner.pointCount,
          `Var field "${field.key}" values length mismatch`
        );
        requireCurrent();
        // The open cells its values were read for (`gene-sample.js`): all of them, or a sample. Where genes were read
        // for more meanwhile, it is read on as far as the others before it lands.
        const says = loadedData !== null && typeof loadedData === 'object' && Object.hasOwn(loadedData, 'geneSample');
        let geneSample = says ? loadedData.geneSample : null;
        if ((says || feature !== null) && nextValues !== undefined) {
          let cells = geneSample?.cells ?? owner.pointCount;
          for (let to = this.geneFilledPast?.(loader, cells) ?? null; to !== null; to = this.geneFilledPast(loader, cells)) {
            nextValues = await this.geneReadTo(loaderField, nextValues, cells, to, { loader, signal: sharedSignal });
            requireCurrent();
            cells = to;
            geneSample = to >= owner.pointCount ? null : { ...geneSample, cells: to };
          }
          noteCellsRead(nextValues, cells);
        }
        if (nextValues !== undefined) field.values = nextValues;
        field.loaded = true;
        measureAgain(this, field);
        // A feature's cells read are its own matrix's: its values say them.
        if (says && feature === null) {
          this.noteGeneSample(geneSample);
          // The sample's first gene read its rows: the rest of the gene time
          // reads genes for more cells (once per sample; later genes read
          // the index).
          if (geneSample !== null) void this.topUpGeneSample?.(performance.now() - startedAt);
        }
        if (field._loadingPromise === task) {
          field._loadingPromise = null;
          field._loadingSignal = null;
        }
        this._varFieldDataCache.set(cacheKey, { values: field.values });
        touchFieldResidency(this, FieldSource.VAR, cacheKey);
        if (notifId) notifications.complete(notifId, `Loaded gene: ${field.key}`);
        return field;
      })
      .catch((err) => {
        if (field._loadingPromise === task) {
          field._loadingPromise = null;
          field._loadingSignal = null;
        }
        // Canceled by the person: every waiter learns it was, whatever the
        // read stopped with.
        const personsReason = sharedSignal.aborted && cancellationKind(sharedSignal.reason) === 'user'
          ? sharedSignal.reason
          : null;
        const stoppedByPerson = personsReason !== null || cancellationKind(err) === 'user';
        if (notifId && notifications.hasNotification(notifId)) {
          if (stoppedByPerson) {
            notifications.cancelled(notifId);
          } else if (
            sharedSignal.aborted
            // Superseded, or its dataset's caches released under it: never a failure.
            || isCancellation(err)
          ) {
            notifications.dismiss(notifId);
          } else {
            notifications.dismiss(notifId);
            announceLoadFailure(notifications, `gene ${field.key}`, err, () => {
              void this.ensureVarFieldLoaded(fieldIndex)
                .then(() => this.setActiveVarField(fieldIndex))
                .catch(() => {});
            });
          }
        }
        throw personsReason ?? err;
      });

    sharedOwner.task = task;
    sharedLoadOwners.set(field, sharedOwner);
    observeSharedLoad(field, sharedOwner);
    task.then(stopReadNotice, stopReadNotice);
    task.then(resumeTopUp, resumeTopUp);
    field._loadingPromise = trackCellWork(task);
    field._loadingSignal = sharedSignal;
    return subscribeToSharedLoad(sharedOwner, signal);
  }

  /**
   * One gene's non-zero entries (`{length, indices, values}`), read from the
   * source without installing anything in field state: what an analysis
   * computes from. The caller owns the arrays. Null when the source cannot
   * (no AnnData loader) or the field is a user-defined copy (its values are
   * already loaded). Scheduled at `priority` (data/fetch-scheduler.js);
   * `owner` is the job the read is for (`app/jobs/cancellable-job.js`).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex
   * @param {{signal?: AbortSignal|null, priority?: string, owner?: string|null}} [options]
   * @returns {Promise<{length: number, indices: Uint32Array, values: Float32Array}|null>}
   */
  async readVarSparseColumn(fieldIndex, options = {}) {
    const signal = requireSignalOrNull(options.signal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    const loader = this.varFieldLoader;
    const descriptor = this._varFieldDescriptors?.[fieldIndex];
    if (
      typeof loader?.readSparseColumn !== 'function' ||
      !descriptor ||
      this.varData?.fields?.[fieldIndex]?._isUserDefined === true
    ) {
      return null;
    }
    return fetchSchedulerOf(this).run({
      key: {},
      priority: options.priority ?? 'normal',
      signal,
      start: downloadSignal => loader.readSparseColumn(descriptor, {
        signal: downloadSignal,
        owner: options.owner ?? null
      })
    });
  }

  /**
   * One gene's non-zero entries from an expression matrix other than the
   * mapped one (`openExpressionMatrix`), scheduled as `readVarSparseColumn`.
   * The caller owns the arrays.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{generation: number, fields: ReadonlyArray<Object>, loader: Function}} matrix
   * @param {number} gene - The gene's position in `matrix.fields`
   * @param {{signal?: AbortSignal|null, priority?: string, owner?: string|null}} [options]
   * @returns {Promise<{length: number, indices: Uint32Array, values: Float32Array}>}
   */
  async readMatrixSparseColumn(matrix, gene, options = {}) {
    const signal = requireSignalOrNull(options.signal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    const descriptor = requireOpenMatrix(this, matrix).fields[gene];
    if (descriptor === undefined) throw Object.assign(new RangeError(`${matrix.expression} has no gene ${gene}.`), { code: 'matrix-gene-missing' });
    return fetchSchedulerOf(this).run({
      key: {},
      priority: options.priority ?? 'normal',
      signal,
      start: downloadSignal => matrix.loader.readSparseColumn(descriptor, {
        signal: downloadSignal,
        owner: options.owner ?? null
      })
    });
  }

  /**
   * Some genes of an expression matrix other than the mapped one
   * (`openExpressionMatrix`) in some cells, as `readVarCellSubset` reads them.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{generation: number, fields: ReadonlyArray<Object>, loader: Function}} matrix
   * @param {number[]} genes - Distinct positions in `matrix.fields`
   * @param {ArrayLike<number>} cells - Distinct cell positions
   * @param {{signal?: AbortSignal|null, owner?: string|null, runGenes?: number|null}} [options]
   * @returns {Promise<{pointers: Float64Array, cellIndex: Int32Array, values: Float32Array}>}
   */
  async readMatrixCellSubset(matrix, genes, cells, options = {}) {
    const signal = requireSignalOrNull(options.signal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    const { fields } = requireOpenMatrix(this, matrix);
    const descriptors = genes.map(gene => {
      const descriptor = fields[gene];
      if (descriptor === undefined) throw Object.assign(new RangeError(`${matrix.expression} has no gene ${gene}.`), { code: 'matrix-gene-missing' });
      return descriptor;
    });
    return fetchSchedulerOf(this).run({
      key: {},
      priority: 'bulk',
      signal,
      start: downloadSignal => matrix.loader.readCellSubset(descriptors, cells, {
        signal: downloadSignal,
        owner: options.owner ?? null,
        runGenes: options.runGenes ?? null
      })
    });
  }

  /**
   * Some genes' values in some cells, as a gene-major block (`pointers`,
   * `cellIndex` into `cells`, `values`), read by cell or by gene, whichever
   * costs less (an AnnData source). Null when the source cannot, or when a
   * field is a user-defined copy (which has no payload of its own). One of a
   * long run's reads: the user's own loads go first (data/fetch-scheduler.js).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number[]} fieldIndices - Distinct var field positions
   * @param {ArrayLike<number>} cells - Distinct cell positions
   * @param {{signal?: AbortSignal|null, owner?: string|null, runGenes?: number|null}} [options] -
   *   `owner`: the job the read is for
   * @returns {Promise<{pointers: Float64Array, cellIndex: Int32Array, values: Float32Array}|null>}
   */
  async readVarCellSubset(fieldIndices, cells, options = {}) {
    const signal = requireSignalOrNull(options.signal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    const loader = this.varFieldLoader;
    if (typeof loader?.readCellSubset !== 'function') return null;
    const descriptors = fieldIndices.map(index => this._varFieldDescriptors?.[index]);
    if (
      descriptors.some(descriptor => !descriptor) ||
      fieldIndices.some(index => this.varData?.fields?.[index]?._isUserDefined === true)
    ) {
      return null;
    }
    return fetchSchedulerOf(this).run({
      key: {},
      priority: 'bulk',
      signal,
      start: downloadSignal => loader.readCellSubset(descriptors, cells, {
        signal: downloadSignal,
        owner: options.owner ?? null,
        runGenes: options.runGenes ?? null
      })
    });
  }

  /**
   * Whether this dataset's genes can be delivered to analysis workers over a
   * gene route (`data/gene-delivery.js`): its reader runs in a worker. The
   * genes an analysis computes in its workers then never cross this thread.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {boolean}
   */
  deliversGenes() {
    const loader = this.varFieldLoader;
    return typeof loader?.deliverSparseColumns === 'function' && loader.deliversGenes() === true;
  }

  /**
   * Whether var field `fieldIndex` is read from the source, and so can be
   * delivered: a user-defined copy has no payload of its own.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex
   * @returns {boolean}
   */
  isVarFieldDeliverable(fieldIndex) {
    return Boolean(this._varFieldDescriptors?.[fieldIndex]) &&
      this.varData?.fields?.[fieldIndex]?._isUserDefined !== true;
  }

  /**
   * Open gene route `id` in this dataset's reader: `ports`, one per
   * analysis worker, are the reader's ends of its channels.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {string} id
   * @param {MessagePort[]} ports
   * @returns {Promise<void>}
   */
  openGeneRoute(id, ports) {
    if (!this.deliversGenes()) throw Object.assign(new Error('This dataset cannot deliver genes to analysis workers.'), { code: 'gene-delivery-unavailable' });
    return this.varFieldLoader.openGeneRoute(id, ports);
  }

  /**
   * The new port of route `id`'s worker `worker`, which the pool replaced.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {Promise<void>}
   */
  replaceGeneRoutePort(id, worker, port, generation) {
    if (!this.deliversGenes()) throw Object.assign(new Error('This dataset cannot deliver genes to analysis workers.'), { code: 'gene-delivery-unavailable' });
    return this.varFieldLoader.replaceGeneRoutePort(id, worker, port, generation);
  }

  /**
   * Let route `id` go; a dataset that no longer delivers holds none.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {string} id
   * @returns {Promise<void>}
   */
  async closeGeneRoute(id) {
    if (!this.deliversGenes()) return;
    await this.varFieldLoader.closeGeneRoute(id);
  }

  /**
   * Some genes' non-zero entries delivered to analysis workers over a gene
   * route (`data/gene-delivery.js`): what returns is only each gene's bytes.
   * Scheduled at `priority` like `readVarSparseColumn`.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number[]} fieldIndices - Deliverable var fields (`isVarFieldDeliverable`)
   * @param {Object} delivery
   * @param {{signal?: AbortSignal|null, priority?: string, owner?: string|null}} [options]
   * @returns {Promise<{bytes: number[]}>}
   */
  async deliverVarSparseColumns(fieldIndices, delivery, options = {}) {
    const signal = requireSignalOrNull(options.signal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    return this._deliverWith(this.varFieldLoader, this._deliverableDescriptors(fieldIndices), options, signal,
      (loader, descriptors, downloadSignal, owner) => loader.deliverSparseColumns(descriptors, delivery, { signal: downloadSignal, owner }));
  }

  /**
   * `deliverVarSparseColumns` from an expression matrix other than the
   * mapped one (`openExpressionMatrix`).
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{generation: number, fields: ReadonlyArray<Object>, loader: Function}} matrix
   * @param {number[]} genes - Positions in `matrix.fields`
   * @param {Object} delivery
   * @param {{signal?: AbortSignal|null, priority?: string, owner?: string|null}} [options]
   * @returns {Promise<{bytes: number[]}>}
   */
  async deliverMatrixSparseColumns(matrix, genes, delivery, options = {}) {
    const signal = requireSignalOrNull(options.signal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    return this._deliverWith(requireOpenMatrix(this, matrix).loader, matrixDescriptors(matrix, genes), options, signal,
      (loader, descriptors, downloadSignal, owner) => loader.deliverSparseColumns(descriptors, delivery, { signal: downloadSignal, owner }));
  }

  /**
   * Some genes in some cells (`readVarCellSubset`), each run of genes
   * delivered to its analysis worker. One of a long run's reads.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number[]} fieldIndices - Deliverable var fields
   * @param {ArrayLike<number>} cells
   * @param {Object} delivery
   * @param {{signal?: AbortSignal|null, owner?: string|null, runGenes?: number|null}} [options]
   * @returns {Promise<{bytes: number}>}
   */
  async deliverVarCellSubset(fieldIndices, cells, delivery, options = {}) {
    const signal = requireSignalOrNull(options.signal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    return this._deliverWith(this.varFieldLoader, this._deliverableDescriptors(fieldIndices), { ...options, priority: 'bulk' }, signal,
      (loader, descriptors, downloadSignal, owner) => loader.deliverCellSubset(descriptors, cells, delivery, { signal: downloadSignal, owner, runGenes: options.runGenes ?? null }));
  }

  /**
   * `deliverVarCellSubset` from an expression matrix other than the mapped one.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @returns {Promise<{bytes: number}>}
   */
  async deliverMatrixCellSubset(matrix, genes, cells, delivery, options = {}) {
    const signal = requireSignalOrNull(options.signal ?? null, 'Field loading signal');
    if (signal?.aborted) throw abortReason(signal);
    return this._deliverWith(requireOpenMatrix(this, matrix).loader, matrixDescriptors(matrix, genes), { ...options, priority: 'bulk' }, signal,
      (loader, descriptors, downloadSignal, owner) => loader.deliverCellSubset(descriptors, cells, delivery, { signal: downloadSignal, owner, runGenes: options.runGenes ?? null }));
  }

  /** The descriptors of deliverable var fields. @this {import('../../core/data-state.js').DataState} @private */
  _deliverableDescriptors(fieldIndices) {
    return fieldIndices.map(index => {
      if (!this.isVarFieldDeliverable(index)) {
        throw Object.assign(new RangeError(`Var field ${index} has no payload of its own to deliver.`), { code: 'gene-payload-missing' });
      }
      return this._varFieldDescriptors[index];
    });
  }

  /** One delivery, through the download scheduler. @this {import('../../core/data-state.js').DataState} @private */
  _deliverWith(loader, descriptors, options, signal, start) {
    if (typeof loader?.deliverSparseColumns !== 'function') {
      throw Object.assign(new Error('This dataset cannot deliver genes to analysis workers.'), { code: 'gene-delivery-unavailable' });
    }
    return fetchSchedulerOf(this).run({
      key: {},
      priority: options.priority ?? 'normal',
      signal,
      start: downloadSignal => start(loader, descriptors, downloadSignal, options.owner ?? null)
    });
  }

  /**
   * Unload a var field (gene) to free memory.
   *
   * Note: Genes loaded for bulk analyses (e.g., differential expression) can otherwise
   * accumulate in memory because loaded arrays are referenced from `varData.fields`.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex - Index of the field in varData.fields
   * @param {Object} [options]
   * @param {boolean} [options.preserveActive=true] - If true, do not unload a gene a view
   *   colors by or filters by: a filter reads its values whatever is colored, a
   *   deleted gene's again when the gene is restored
   * @returns {boolean} True if unloaded
   */
  unloadVarField(fieldIndex, options = {}) {
    const { preserveActive = true } = options;

    if (!Number.isInteger(fieldIndex) || fieldIndex < 0) return false;

    const isActiveInCurrent =
      this.activeFieldSource === 'var' && this.activeVarFieldIndex === fieldIndex;

    const shown = this.varData?.fields?.[fieldIndex];
    if (preserveActive && (isActiveInCurrent || (shown && hasFilterState(shown)))) {
      return false;
    }

    // The same in every other view.
    if (preserveActive) {
      for (const ctx of this.viewContexts.values()) {
        if (!ctx) continue;
        if (ctx.activeFieldSource === 'var' && ctx.activeVarFieldIndex === fieldIndex) {
          return false;
        }
        const own = ctx.varData?.fields?.[fieldIndex];
        if (own && hasFilterState(own)) return false;
      }
    }

    const field = this.varData?.fields?.[fieldIndex];
    if (!field) return false;

    const cacheKey = fieldIdentity(field);

    // Clear LRU reference first so it doesn't keep the ArrayBuffer alive.
    this._varFieldDataCache?.delete?.(cacheKey);
    abortSharedLoad(
      field,
      `Gene "${field.key}" was unloaded before loading completed.`
    );

    const clearFieldState = (f) => {
      if (!f) return;
      f.values = null;
      f.loaded = false;
      f._loadingPromise = null;
      f._loadingSignal = null;
    };

    // Clear from current varData
    clearFieldState(field);

    // Clear from all stored view contexts (they clone field objects but may share values refs)
    for (const ctx of this.viewContexts.values()) {
      const ctxField = ctx?.varData?.fields?.[fieldIndex];
      if (!ctxField) continue;
      if (fieldIdentity(ctxField) === cacheKey) clearFieldState(ctxField);
    }
    forgetGeneRead(this, fieldIndex);

    // If the gene was active and we were asked to unload anyway, reset active state.
    if (isActiveInCurrent && !preserveActive && typeof this.clearActiveField === 'function') {
      try {
        this.clearActiveField();
      } catch (err) {
        console.warn('[DataState] Failed to clear active field after unload:', err);
      }
    }

    return true;
  }

  /** @this {import('../../core/data-state.js').DataState} */
  setActiveField(fieldIndex) {
    const nextField = this.obsData?.fields?.[fieldIndex];
    if (!nextField || nextField._isDeleted === true) return null;
    const field = nextField;
    // Refused before anything changes: the view stays what it shows.
    if (!field.loaded) {
      throw Object.assign(new Error(`Field "${field.key}" not loaded yet.`), { code: 'field-not-loaded' });
    }
    // A column with nothing to draw is refused here too, before the active
    // field changes (`ensureContinuousMetadata`): not after, leaving the
    // refused field chosen.
    if (field.kind === 'continuous') this.ensureContinuousMetadata(field);
    this.activeFieldIndex = fieldIndex;
    this.activeVarFieldIndex = -1;
    this.activeFieldSource = 'obs';

    if (field.kind === 'continuous') {
      this.updateColorsContinuous(field);
      this.clearCentroids();
    } else {
      this.updateColorsCategorical(field);
      // Its colors are now written whole; a recolor this batch still owes
      // it (restored filter colors) is already in them.
      if (this._batchMode === true) this._batchDirty.affectedFields.delete(field);
      this.buildCentroidsForField(field, {
        viewId: this.activeViewId,
        layoutKey: this.getViewLayoutKey(this.activeViewId)
      });
    }

    if (field.outlierQuantiles !== undefined && field.outlierQuantiles !== null) {
      // Proven once per decoded array; every later filter pass reads it as is.
      requireOutlierQuantiles(field.outlierQuantiles, this.pointCount);
      if (field.outlierQuantiles.length > 0 && field._outlierThreshold == null) {
        field._outlierThreshold = 1.0;
      }
    }

    this._pushColorsToViewer();
    this._pushCentroidsToViewer();
    this.computeGlobalVisibility();
    this._syncActiveContext();
    this._pushActiveViewLabelToViewer();
    releaseInactiveFieldsOverBudget(this);

    const currentCentroids = this._getCentroidsForActiveLayout(field);
    const centroidInfo =
      field.kind === 'category' && currentCentroids.length > 0 ? ` • Centroids: ${currentCentroids.length}` : '';
    return {
      field,
      pointCount: this.pointCount,
      centroidInfo
    };
  }

  /** @this {import('../../core/data-state.js').DataState} */
  setActiveVarField(fieldIndex) {
    const nextField = this.varData?.fields?.[fieldIndex];
    if (!nextField || nextField._isDeleted === true) return null;
    const field = nextField;
    // Refused before anything changes: the view stays what it shows.
    if (!field.loaded) {
      throw Object.assign(new Error(`Var field "${field.key}" not loaded yet.`), { code: 'gene-not-loaded' });
    }
    // A gene with nothing to draw is refused here too, before the active
    // gene changes (`ensureContinuousMetadata`): not after, leaving the
    // refused gene chosen.
    this.ensureContinuousMetadata(field);
    this.activeVarFieldIndex = fieldIndex;
    this.activeFieldIndex = -1;
    this.activeFieldSource = 'var';

    // Gene expression is always continuous
    this.updateColorsContinuous(field);
    this.clearCentroids();

    this._pushColorsToViewer();
    this._pushCentroidsToViewer();
    this.computeGlobalVisibility();
    this._syncActiveContext();
    this._pushActiveViewLabelToViewer();
    releaseInactiveFieldsOverBudget(this);

    return {
      field,
      pointCount: this.pointCount,
      centroidInfo: ''
    };
  }

  /**
   * Color the view by a gene's values on the cells read so far, while its
   * gene index is built (`ensureVarFieldLoaded`'s `onPartial`): the cells
   * not read yet are NaN and are drawn as not read (`UNREAD_ALPHA_BYTE`,
   * faded beneath the cells read). Only the colors change -- the
   * gene is not loaded, so nothing else (filters, analysis, sessions) ever
   * sees partial values -- and once it is loaded whole, showing it
   * (`setActiveVarField`) writes every color again.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {number} fieldIndex
   * @param {Float32Array|import('../../../../data/column-forms.js').ColumnForm} column -
   *   The cells read so far: their sparse form (`readRows` the cells read),
   *   or one value an open cell (NaN on the cells not read)
   * @returns {boolean} Whether the colors were written
   */
  showPartialVarField(fieldIndex, column) {
    const field = this.varData?.fields?.[fieldIndex];
    if (!field || field.loaded === true) return false;
    if (isColumnForm(column)) requireColumnForm(column, this.pointCount);
    else if (!(column instanceof Float32Array) || column.length !== this.pointCount) return false;
    // A form says which cells it read; a column's NaN tail is its cells not read.
    const readRows = isColumnForm(column) ? column.readRows : unreadTailOf(column);
    // The values stand in for the field's own, so what the gene list says of the gene is asked of the field itself.
    const soFar = { ...field, values: column, _zeroGray: this._zeroGrayOn(field), _useLogScale: false };
    const { positiveStats } = this.ensureContinuousMetadata(soFar);
    // A log scale has nothing to color until a cell read has a value above 0.
    soFar._useLogScale = positiveStats !== null && this._logScaleOn(field, positiveStats);
    this.updateColorsContinuous(soFar, { expression: true, readRows });
    this._pushColorsToViewer();
    return true;
  }

  /**
   * Write the colors of the field shown again: a gene's partial colors
   * (`showPartialVarField`) were drawn and its load stopped or failed.
   * @this {import('../../core/data-state.js').DataState}
   */
  restoreActiveFieldColors() {
    if (this.activeFieldSource === 'var' && this.activeVarFieldIndex >= 0) return this.setActiveVarField(this.activeVarFieldIndex);
    if (this.activeFieldSource === 'obs' && this.activeFieldIndex >= 0) return this.setActiveField(this.activeFieldIndex);
    return this.clearActiveField();
  }

  /** @this {import('../../core/data-state.js').DataState} */
  getContinuousFieldRef(fieldIndex) {
    if (this.activeFieldSource === 'var' && this.activeVarFieldIndex >= 0) {
      const field = this.varData?.fields?.[this.activeVarFieldIndex];
      return { field, source: 'var', index: this.activeVarFieldIndex };
    }
    const idx = fieldIndex != null ? fieldIndex : this.activeFieldIndex;
    if (idx == null || idx < 0) return { field: null, source: null, index: -1 };
    const field = this.obsData?.fields?.[idx];
    return { field, source: 'obs', index: idx };
  }
}
