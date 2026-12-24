/**
 * @fileoverview View Manager.
 *
 * Hosts view-context and dimension orchestration logic for DataState.
 *
 * @module state/managers/view-manager
 */

import { clearPublishedSnapshotViews } from '../../view-snapshot-publication.js';
import { BaseManager } from '../core/base-manager.js';
import { viewContextCoreMethods } from './view-context-core.js';
import { viewContextViewerSyncMethods } from './view-context-viewer-sync.js';
import { readDatasetGeneration } from './field/field-checks.js';
import { notices } from '../../../utils/notices.js';
import { MappingLoadError } from '../../../data/data-mapping-candidates.js';
import { PLACES } from '../../../words/place-names.js';
import { isAbortSignal } from '../../../utils/abort.js';
import { stillFieldText, unplacedCellsText } from '../../unplaced-cells-notice.js';
import { representationOptionText } from '../../../data/representation-names.js';
import { VELOCITY_STILL_SPEED } from '../../../rendering/overlays/velocity/velocity-shaders.js';
import { awaitWithSignal, cancelled, throwIfAborted } from '../../../utils/abort.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';
import { ContractError } from '../../../utils/errors.js';
import { requireMethod } from '../../../utils/exact-record.js';
import { untilGraphicsBack } from '../../../rendering/graphics-return.js';

/** @typedef {import('../../../data/dimension-manager.js').DimensionManager} DimensionManager */

const SUPPORTED_DIMENSIONS = new Set([1, 2, 3]);
function requireDimensionLevel(level, label = 'Dimension') {
  if (!Number.isInteger(level) || !SUPPORTED_DIMENSIONS.has(level)) {
    throw Object.assign(new RangeError(`${label} must be exactly 1, 2, or 3.`), { code: 'layout-dimension' });
  }
  return level;
}

/** The layout under `layoutKey`, refused when the data mapping leaves it out: what a view shows is an enabled one. */
function requireEnabledLayout(dimensionManager, layoutKey) {
  const layout = dimensionManager.getLayout(layoutKey);
  if (dimensionManager.isEnabled(layout.layoutKey)) return layout;
  throw Object.assign(new RangeError(
    `${layout.label} is not enabled for this dataset. Enable it in ${PLACES.dataMapping.name} first.`
  ), { code: 'representation-not-enabled' });
}

function requireViewId(viewId) {
  if (typeof viewId !== 'string' || viewId.trim().length === 0) {
    throw new ContractError('layout-view-id', 'Dimension view id must be a non-empty string.');
  }
  return viewId;
}

function requireRepresentationOptions(options) {
  if (
    options === null ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    Object.keys(options).some(key => key !== 'followsDefault' && key !== 'signal' && key !== 'again') ||
    typeof options.followsDefault !== 'boolean' ||
    !(options.again === undefined || typeof options.again === 'boolean') ||
    !(options.signal === undefined || options.signal === null || isAbortSignal(options.signal))
  ) {
    throw new ContractError('representation-options',
      'Representation options must contain exactly one boolean "followsDefault" (and an optional AbortSignal "signal" and boolean "again").'
    );
  }
  return Object.freeze({ followsDefault: options.followsDefault, signal: options.signal ?? null, again: options.again === true });
}

/** A view load a newer dataset or runtime owner replaced: a `superseded` cancellation. */
function datasetViewLoadSuperseded(operation) {
  return cancelled('superseded', `${operation} was superseded by a dataset or runtime-owner replacement.`);
}

function viewerIsTerminal(viewer) {
  if (typeof viewer.isDisposed !== 'function') return false;
  return viewer.isDisposed() !== false;
}

/**
 * The view, its layout and the cells the coordinates were asked for are still
 * the state's. What the view is colored by and which view is focused may
 * change meanwhile (a dataset's first coloring, a person's choice): they are
 * read once the coordinates are in.
 */
function assertCurrentDimensionLoadOwner(state, owner) {
  if (
    readDatasetGeneration(state) !== owner.datasetGeneration
    || state.dimensionManager !== owner.dimensionManager
    || state.viewer !== owner.viewer
    || state.viewContexts !== owner.viewContexts
    || owner.viewContexts.get(owner.targetViewId) !== owner.context
    || state.pointCount !== owner.pointCount
    || owner.dimensionManager.getViewLayout(owner.targetViewId) !== owner.previousLayoutKey
    || viewerIsTerminal(owner.viewer)
  ) {
    throw datasetViewLoadSuperseded(
      'Representation coordinate loading'
    );
  }
}

function isCurrentVectorLoadOwner(state, owner) {
  return (
    readDatasetGeneration(state) === owner.datasetGeneration
    && state.vectorFieldManager === owner.vectorFieldManager
    && state.viewer === owner.viewer
    && state.viewContexts === owner.viewContexts
    && owner.viewContexts.get('live') === owner.liveContext
    && state.pointCount === owner.pointCount
    && !viewerIsTerminal(owner.viewer)
  );
}

function assertCurrentVectorLoadOwner(state, owner) {
  if (!isCurrentVectorLoadOwner(state, owner)) {
    throw datasetViewLoadSuperseded(
      'Vector-field loading'
    );
  }
}

function cloneCentroidState(owner) {
  return Object.freeze({
    positions: owner.centroidPositions === null
      ? null
      : new Float32Array(owner.centroidPositions),
    colors: owner.centroidColors === null
      ? null
      : new Uint8Array(owner.centroidColors),
    labels: owner.centroidLabels.map(label => (
      label === null ? null : { ...label }
    )),
  });
}

function requireStagedCentroids(owner, label) {
  if (
    !(owner.centroidPositions instanceof Float32Array) ||
    owner.centroidPositions.length % 3 !== 0 ||
    !(owner.centroidColors instanceof Uint8Array) ||
    owner.centroidColors.length !==
      (owner.centroidPositions.length / 3) * 4 ||
    !Array.isArray(owner.centroidLabels)
  ) {
    throw new ContractError('centroid-buffers', `${label} produced incomplete centroid buffers.`);
  }
  return cloneCentroidState(owner);
}

export class DataStateViewMethods {

  // --- Batch mode for bulk operations -----------------------------------------

  /**
   * Enter batch mode to suppress expensive recomputations during bulk filter changes.
   * Call endBatch() when done to apply all changes in a single recompute.
   * @this {import('../core/data-state.js').DataState}
   */
  beginBatch() {
    this._batchDepth++;
    if (this._batchDepth === 1) {
      this._batchMode = true;
      this._batchDirty = { visibility: false, colors: false, affectedFields: new Set() };
    }
  }

  /**
   * Exit batch mode and perform a single consolidated recomputation.
   * Reapplies colors for affected fields and recomputes global visibility once.
   * @this {import('../core/data-state.js').DataState}
   */
  endBatch() {
    if (this._batchDepth <= 0) return;
    this._batchDepth--;
    if (this._batchDepth > 0) return; // Still nested, don't flush yet
    this._batchMode = false;

    // Reapply colors for all affected fields (handles color array updates)
    if (this._batchDirty.colors && this._batchDirty.affectedFields.size > 0) {
      for (const field of this._batchDirty.affectedFields) {
        if (field) this._reapplyCategoryColorsNoRecompute(field);
      }
    }

    // Single visibility recomputation after all filter changes
    if (this._batchDirty.visibility || this._batchDirty.colors) {
      this.computeGlobalVisibility();
    }

    this._batchDirty = { visibility: false, colors: false, affectedFields: new Set() };
  }

  // --- Representations: the layout each view shows ---------------------------

  /**
   * Set the dimension manager instance
   * @this {import('../core/data-state.js').DataState}
   * @param {DimensionManager} manager - The dimension manager
   */
  setDimensionManager(manager) {
    for (const methodName of [
      'getDefaultLayoutKey',
      'getEnabledLayoutKeys',
      'getLayout',
      'getPositions',
      'getViewLayout',
      'setViewLayout',
    ]) {
      requireMethod(manager, methodName, 'Dimension manager');
    }
    this.dimensionManager = manager;
    // Another dataset, or none: what a computation made is mounted after the
    // dataset is shown (`adoptComputedArrays`, `adoptSignedColumns`).
    this._computedArrays = null;
    this._signedColumns = null;
    // Geometry the renderer keeps for representations no view shows is
    // released with their CPU positions, and all of it under memory pressure.
    if (typeof manager.setResidencyListener === 'function') {
      manager.setResidencyListener({
        onEvict: positions => this.viewer?.releaseRepresentationGeometry?.(positions),
        onPressure: () => this.viewer?.releaseRetainedGeometry?.(),
      });
    }
    // The live view opens on the dataset's opening layout, or on none when
    // its mapping enables no embedding (it then follows the first default
    // the mapping names, `planRepresentationMoves`).
    const openingLayout = manager.getDefaultLayoutKey();
    manager.setViewLayout('live', openingLayout);
    const liveContext = this.viewContexts?.get?.('live');
    if (liveContext) liveContext.followsDefault = true;
  }

  /**
   * Attach a vector field manager for dimension-specific per-cell displacement vectors
   * (e.g. scVelo velocity, CellRank drift vectors).
   *
   * The manager is optional: most datasets do not provide vector fields.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {import('../../../data/vector-field-manager.js').VectorFieldManager | null} manager
   */
  setVectorFieldManager(manager) {
    if (
      manager !== null &&
      (
        typeof manager !== 'object' ||
        typeof manager.hasAny !== 'function' ||
        typeof manager.getAvailableFields !== 'function' ||
        typeof manager.getDefaultFieldId !== 'function' ||
        typeof manager.hasField !== 'function' ||
        typeof manager.hasFieldLayout !== 'function' ||
        typeof manager.loadField !== 'function' ||
        typeof manager.dispose !== 'function'
      )
    ) {
      throw new ContractError('vector-field-manager-interface',
        'setVectorFieldManager requires null or the exact vector-field manager interface.'
      );
    }
    const previous = this.vectorFieldManager;
    this.vectorFieldManager = manager;
    // The replaced manager's dataset is gone; stop its downloads.
    if (previous !== null && previous !== manager) {
      previous.dispose();
    }
    this.emit(
      'vectorFields:changed',
      manager === null ? [] : manager.getAvailableFields()
    );
  }

  /** @this {import('../core/data-state.js').DataState} */
  getVectorFieldManager() {
    return this.vectorFieldManager;
  }

  /**
   * @this {import('../core/data-state.js').DataState}
   * @returns {{ id: string, label: string, layoutKeys: string[] }[]}
   */
  getAvailableVectorFields() {
    return this.vectorFieldManager === null
      ? []
      : this.vectorFieldManager.getAvailableFields();
  }

  /**
   * @this {import('../core/data-state.js').DataState}
   * @returns {string|null}
   */
  getDefaultVectorFieldId() {
    return this.vectorFieldManager === null
      ? null
      : this.vectorFieldManager.getDefaultFieldId();
  }

  /**
   * Ensure vector field data is loaded and uploaded to the viewer for one
   * representation (a layout some view shows). Each layout's data is loaded
   * once and drawn by every view that shows that layout.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} fieldId
   * @param {string} layoutKey
   * @param {{ silent: boolean }} options
   * @returns {Promise<boolean>}
   */
  async ensureVectorField(fieldId, layoutKey, options) {
    if (typeof fieldId !== 'string' || fieldId.length === 0) {
      throw new ContractError('vector-field-id', 'Vector field id must be a non-empty string.');
    }
    if (
      options === null ||
      typeof options !== 'object' ||
      Array.isArray(options) ||
      Object.keys(options).length !== 1 ||
      !Object.hasOwn(options, 'silent') ||
      typeof options.silent !== 'boolean'
    ) {
      throw new ContractError('vector-field-options',
        'ensureVectorField options must contain exactly one boolean "silent".'
      );
    }
    const vectorFieldManager = this.vectorFieldManager;
    const viewer = this.viewer;
    if (vectorFieldManager === null) {
      throw Object.assign(new Error('No vector-field manager is active.'), { code: 'vector-field-manager-none' });
    }
    if (!vectorFieldManager.hasField(fieldId)) {
      throw Object.assign(new Error(`Unknown vector field "${fieldId}".`), { code: 'vector-field-unknown' });
    }
    const layout = this.dimensionManager.getLayout(layoutKey);
    const level = layout.dimension;
    if (!vectorFieldManager.hasFieldLayout(fieldId, layout.layoutKey)) {
      throw Object.assign(new Error(
        `Vector field "${fieldId}" has no data bound to ${layout.label}.`
      ), { code: 'vector-field-unbound' });
    }
    if (
      viewer === null ||
      typeof viewer !== 'object' ||
      typeof viewer.setVectorFieldData !== 'function' ||
      typeof viewer.hasVectorFieldForLayout !== 'function'
    ) {
      throw new ContractError('vector-field-viewer-methods',
        'The active viewer must provide vector-field upload and query methods.'
      );
    }
    if (viewer.hasVectorFieldForLayout(fieldId, layoutKey)) return true;
    if (
      !(this.viewContexts instanceof Map) ||
      !this.viewContexts.has('live')
    ) {
      throw new ContractError('vector-field-live-context',
        'Vector-field loading requires the exact live view context.'
      );
    }

    const silent = options.silent;
    const notifications = silent ? null : notices;
    const descriptor = vectorFieldManager
      .getAvailableFields()
      .find((field) => field.id === fieldId);
    if (descriptor === undefined) {
      throw Object.assign(new Error(
        `Vector field "${fieldId}" has no public field descriptor.`
      ), { code: 'vector-field-descriptor-missing' });
    }
    const notifId = notifications === null
      ? null
      : notifications.loading(
          `Load ${level}D ${descriptor.label}`,
          { shortTitle: `Load ${level}D vectors`, category: 'data' }
        );

    const loadOwner = Object.freeze({
      datasetGeneration: readDatasetGeneration(this),
      liveContext: this.viewContexts.get('live'),
      pointCount: this.pointCount,
      vectorFieldManager,
      viewer,
      viewContexts: this.viewContexts,
    });
    let readReported = false;
    try {
      const fieldData = await vectorFieldManager.loadField(fieldId, layoutKey);
      await untilGraphicsBack();
      assertCurrentVectorLoadOwner(this, loadOwner);
      // The notification reports the read; drawing the field is the overlay's,
      // which reports its own failure (its caller shows it once).
      if (notifications !== null) {
        notifications.complete(notifId, `Loaded ${level}D ${descriptor.label}`);
        readReported = true;
        // Cells without a vector (NaN rows) are drawn without an arrow.
        if (fieldData.unplacedCount > 0) {
          notifications.info(unplacedCellsText({
            kind: 'vectors', label: descriptor.label, count: fieldData.unplacedCount, names: fieldData.unplacedNames,
            modality: this.partialModalityOf(layout),
          }), { category: 'data' });
        }
        // A field too short everywhere to draw shows nothing: say why.
        if (fieldData.maxMagnitude < VELOCITY_STILL_SPEED) {
          notifications.info(stillFieldText({
            label: descriptor.label,
            embedding: representationOptionText({ name: this.representationNameOf(layout), dimension: level }),
            longest: fieldData.maxMagnitude,
          }), { category: 'data' });
        }
      }
      viewer.setVectorFieldData(fieldId, layoutKey, fieldData);
      return true;
    } catch (error) {
      // A replaced manager aborts its downloads; a load whose owner is gone
      // is superseded, whatever the aborted download rejected with.
      const terminalError = isCurrentVectorLoadOwner(this, loadOwner)
        ? error
        : datasetViewLoadSuperseded('Vector-field loading');
      // A vector array whose values cannot be drawn stays unusable, with the
      // reason, in the data-mapping panel for the rest of this dataset.
      if (terminalError instanceof MappingLoadError) {
        this._markMappingChoiceUnusable('vectorFields', terminalError.key, terminalError.reason);
      }
      // The loading notice goes; the caller says the failure once, with its
      // details ("The vector field could not be shown: …"). Failing the notice
      // here as well would say the same failure twice.
      if (notifications !== null && !readReported) notifications.dismiss(notifId);
      throw terminalError;
    }
  }

  /**
   * Get dimension manager
   * @this {import('../core/data-state.js').DataState}
   * @returns {DimensionManager|null}
   */
  getDimensionManager() {
    return this.dimensionManager;
  }

  /**
   * The dimension of the representation the active view shows; null when it
   * shows none.
   * @this {import('../core/data-state.js').DataState}
   * @returns {1|2|3|null}
   */
  getDimensionLevel() {
    return this.getViewDimensionLevel(requireViewId(this.activeViewId));
  }

  /**
   * The dimension of the representation one view shows: always the
   * dimension of its layout, never a separately stored value. Null exactly
   * when the view shows no layout (only the live view can: no embedding is
   * enabled).
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId - View identifier
   * @returns {1|2|3|null}
   */
  getViewDimensionLevel(viewId) {
    const targetViewId = this._requireKnownView(viewId);
    requireMethod(this.dimensionManager, 'getViewLayout', 'Dimension manager');
    const layoutKey = this.dimensionManager.getViewLayout(targetViewId);
    if (layoutKey === null) return null;
    return requireDimensionLevel(
      this.dimensionManager.getLayout(layoutKey).dimension,
      `View "${targetViewId}" dimension`
    );
  }

  /**
   * The layout key of the representation a view shows, as the dimension
   * manager published it; null for a live view that shows none.
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId - View identifier
   * @returns {string|null}
   */
  getViewLayoutKey(viewId) {
    const targetViewId = requireViewId(viewId);
    requireMethod(
      this.dimensionManager,
      'getViewLayout',
      'Dimension manager'
    );
    return this.dimensionManager.getViewLayout(targetViewId);
  }

  /**
   * Whether a view shows its dimension's default because nothing else was
   * chosen for it (it follows the default when the mapping changes it), as
   * opposed to a representation the user picked.
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @returns {boolean}
   */
  viewFollowsDefault(viewId) {
    const targetViewId = this._requireKnownView(viewId);
    return this.viewContexts.get(targetViewId).followsDefault === true;
  }

  /** @this {import('../core/data-state.js').DataState} */
  _requireKnownView(viewId) {
    const targetViewId = requireViewId(viewId);
    if (!(this.viewContexts instanceof Map)) {
      throw new ContractError('view-context-map', 'View lookup requires the exact view-context map.');
    }
    const context = this.viewContexts.get(targetViewId);
    if (
      context === null ||
      typeof context !== 'object' ||
      Array.isArray(context) ||
      context.id !== targetViewId
    ) {
      throw Object.assign(new RangeError(`View "${targetViewId}" does not exist.`), { code: 'view-unknown' });
    }
    return targetViewId;
  }

  /**
   * Show one dimension's default representation in a view (its first
   * enabled representation when the mapping names no default for it). The
   * view then follows that dimension's default.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @param {number} level
   * @param {{signal?: AbortSignal|null}} [how] - What stops the change (`setViewRepresentation`)
   * @returns {Promise<string>} The layout key now shown.
   */
  async showDefaultRepresentation(viewId, level, { signal = null } = {}) {
    const dimension = requireDimensionLevel(level);
    requireMethod(this.dimensionManager, 'getOpeningLayout', 'Dimension manager');
    const layoutKey = this.dimensionManager.getOpeningLayout(dimension);
    if (layoutKey === null) {
      throw Object.assign(new RangeError(`No ${dimension}D representation is enabled for this dataset.`), { code: 'representation-none-enabled' });
    }
    await this.setViewRepresentation(viewId, layoutKey, {
      followsDefault: this.dimensionManager.getDefaultLayout(dimension) === layoutKey,
      signal,
    });
    return layoutKey;
  }

  /**
   * The keyboard gesture for one dimension: a view showing another dimension
   * switches to this dimension's default; a view already showing this
   * dimension moves to its next enabled representation, wrapping around.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @param {number} level
   * @param {{signal?: AbortSignal|null}} [how] - What stops the change (`setViewRepresentation`)
   * @returns {Promise<{layoutKey: string, position: number, count: number}>}
   *   What the view shows now, and its 1-based place among the enabled
   *   representations of that dimension.
   */
  async cycleRepresentation(viewId, level, { signal = null } = {}) {
    const dimension = requireDimensionLevel(level);
    const targetViewId = this._requireKnownView(viewId);
    // The dimension's default first, then its other representations in the
    // mapping's order: the order the picker lists them in.
    const defaultLayout = this.dimensionManager.getDefaultLayout(dimension);
    const choices = this.dimensionManager
      .getEnabledLayoutsForDimension(dimension)
      .map(layout => layout.layoutKey)
      .sort((left, right) => (right === defaultLayout) - (left === defaultLayout));
    if (choices.length === 0) {
      throw Object.assign(new RangeError(`No ${dimension}D representation is enabled for this dataset.`), { code: 'representation-none-enabled' });
    }
    const current = this.getViewLayoutKey(targetViewId);
    let layoutKey;
    if (this.getViewDimensionLevel(targetViewId) !== dimension) {
      layoutKey = await this.showDefaultRepresentation(targetViewId, dimension, { signal });
    } else {
      const index = choices.indexOf(current);
      layoutKey = choices[(index + 1) % choices.length];
      await this.setViewRepresentation(targetViewId, layoutKey, {
        followsDefault: this.dimensionManager.getDefaultLayout(dimension) === layoutKey,
        signal,
      });
    }
    return { layoutKey, position: choices.indexOf(layoutKey) + 1, count: choices.length };
  }

  /**
   * The layout one embedding reference names, which a view can show: refused
   * (`RangeError`) when the dataset cannot plot it, or the data mapping
   * leaves it out. Nothing is loaded.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{key: string, columns: number[]|null}} ref
   * @returns {string} Its layout key
   */
  requireEmbeddingShown(ref) {
    requireMethod(this.dimensionManager, 'resolveRepresentation', 'Dimension manager');
    return requireEnabledLayout(this.dimensionManager, this.dimensionManager.resolveRepresentation(ref)).layoutKey;
  }

  /**
   * Show the representation one embedding reference names in a view: an
   * explicit choice, which the view keeps when the mapping's defaults
   * change. The reference must name an enabled representation.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @param {{key: string, columns: number[]|null}} ref
   * @param {{signal?: AbortSignal|null}} [how] - What stops the change (`setViewRepresentation`)
   * @returns {Promise<string>} The layout key now shown.
   */
  async setViewEmbedding(viewId, ref, { signal = null } = {}) {
    const layoutKey = this.requireEmbeddingShown(ref);
    await this.setViewRepresentation(viewId, layoutKey, { followsDefault: false, signal });
    return layoutKey;
  }

  /**
   * Set the representation one view shows, as one transaction: coordinates
   * and centroids are staged first, then the renderer, the dimension manager
   * and the viewer publish the new layout, and any failure restores all of
   * them. A request for the layout the view already shows only records
   * whether it follows the default, unless `again` asks for its coordinates
   * to be read and published once more (another array is under the
   * layout's key: a computed embedding replaced).
   *
   * Every view, active or not, announces a change with
   * `view:representation-changed` `{viewId, layoutKey, dimension,
   * previousLayoutKey}` once it is committed.
   *
   * `signal` (an action's or a history move's): stopped while it waits
   * for its turn or for the coordinates, it throws why at once and
   * nothing is published (the load goes on for whoever else waits for it,
   * and keeps it for the next asker); once the coordinates are in, the
   * publication is synchronous and is never cut in half.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId - Exact target view
   * @param {string} layoutKey - An enabled layout
   * @param {{followsDefault: boolean, signal?: AbortSignal|null, again?: boolean}} options
   * @returns {Promise<void>}
   */
  async setViewRepresentation(viewId, layoutKey, options) {
    const targetViewId = requireViewId(viewId);
    const { followsDefault, signal, again } = requireRepresentationOptions(options);

    // Serialize layout transactions so their staged coordinates and
    // centroid buffers cannot overlap across an await boundary.
    while (this._dimensionChangeLock) {
      await awaitWithSignal(this._dimensionChangeLock, signal);
    }
    throwIfAborted(signal);

    const { promise: dimensionChangeLock, resolve: unlockDimensionChange } = promiseWithResolvers();
    this._dimensionChangeLock = dimensionChangeLock;
    let releaseLayoutPin = null;

    try {
      const dimensionManager = this.dimensionManager;
      const viewer = this.viewer;
      for (const methodName of [
        'getLayout',
        'getPositions',
        'getViewLayout',
        'isEnabled',
        'pinLayout',
        'residentLayouts',
        'setViewLayout',
      ]) {
        requireMethod(
          dimensionManager,
          methodName,
          'Dimension manager'
        );
      }
      requireMethod(this, 'getFieldForView', 'DataState');
      requireMethod(viewer, 'beginDrawOrder', 'Viewer');
      requireMethod(viewer, 'prepareDrawOrder', 'Viewer');
      requireMethod(viewer, 'setViewEmbedding', 'Viewer');
      this._requireKnownView(targetViewId);
      const context = this.viewContexts.get(targetViewId);
      const nextLayout = requireEnabledLayout(dimensionManager, layoutKey);
      const nextLayoutKey = nextLayout.layoutKey;
      const nextLevel = requireDimensionLevel(nextLayout.dimension);
      const previousLayoutKey =
        dimensionManager.getViewLayout(targetViewId);
      // A live view with no layout takes its first one: no previous
      // positions, level or centroid transition.
      const fromNoLayout = previousLayoutKey === null;
      const previousLevel = fromNoLayout
        ? null
        : requireDimensionLevel(dimensionManager.getLayout(previousLayoutKey).dimension);
      const previousFollowsDefault = context.followsDefault === true;
      if (nextLayoutKey === previousLayoutKey && !again) {
        context.followsDefault = followsDefault;
        return;
      }

      const isLiveView = targetViewId === 'live';
      if (isLiveView) {
        requireMethod(viewer, 'updatePositions', 'Viewer');
      } else {
        requireMethod(viewer, 'getViewPositions', 'Viewer');
        requireMethod(viewer, 'setViewPositions', 'Viewer');
      }

      // Coordinates and derived centroid buffers are complete before any
      // layout owner publishes the new layout. The pin keeps the staged
      // coordinates resident while other loads run before publication.
      const loadOwner = Object.freeze({
        context,
        datasetGeneration: readDatasetGeneration(this),
        dimensionManager,
        pointCount: this.pointCount,
        previousLayoutKey,
        targetViewId,
        viewer,
        viewContexts: this.viewContexts,
      });
      releaseLayoutPin = dimensionManager.pinLayout(nextLayoutKey);
      if (!dimensionManager.residentLayouts().some(layout => layout.layoutKey === nextLayoutKey)) {
        // Beside the reading, what of the new map's order needs no positions.
        viewer.beginDrawOrder(this.pointCount);
      }
      const nextPositions =
        await awaitWithSignal(dimensionManager.getPositions(nextLayoutKey), signal);
      // A map is shown in the order of its cells, or not yet.
      if (nextPositions instanceof Float32Array) {
        await awaitWithSignal(viewer.prepareDrawOrder(nextPositions, nextLevel), signal);
      }
      // Shown once the plot can take them: its graphics may be reset meanwhile.
      await untilGraphicsBack(signal);
      assertCurrentDimensionLoadOwner(this, loadOwner);

      // Read here, not before the wait: both may have changed meanwhile.
      const isActiveView = targetViewId === requireViewId(this.activeViewId);
      const field = this.getFieldForView(targetViewId);
      if (
        field !== null &&
        (
          typeof field !== 'object' ||
          Array.isArray(field) ||
          !['category', 'continuous'].includes(field.kind)
        )
      ) {
        throw new ContractError('view-active-field',
          `View "${targetViewId}" has an invalid active field.`
        );
      }
      const hasCategoricalField =
        field !== null && field.kind === 'category';
      if (hasCategoricalField) {
        requireMethod(
          this,
          '_ensureUserDefinedCentroidsForLayout',
          'DataState'
        );
        requireMethod(this, 'buildCentroidsForField', 'DataState');
        requireMethod(viewer, 'setCentroidLabels', 'Viewer');
        requireMethod(
          viewer,
          isLiveView ? 'setCentroids' : 'updateSnapshotAttributes',
          'Viewer'
        );
      }

      if (
        !(nextPositions instanceof Float32Array) ||
        nextPositions.length !== this.pointCount * nextLevel
      ) {
        throw new ContractError('render-positions',
          `${nextLevel}D positions must contain exactly ` +
          `${this.pointCount * nextLevel} Float32 values.`
        );
      }
      if (isLiveView && this.positionsDimension !== previousLevel) {
        throw Object.assign(new Error(
          'Live positions are not published in the live view dimension.'
        ), { code: 'live-positions-dimension' });
      }
      const previousPositions = isLiveView
        ? this.positionsArray
        : viewer.getViewPositions(targetViewId);
      if (
        !fromNoLayout &&
        (!(previousPositions instanceof Float32Array) ||
          previousPositions.length !== this.pointCount * previousLevel)
      ) {
        throw new ContractError('view-positions-incomplete',
          `Published positions for view "${targetViewId}" are incomplete.`
        );
      }

      const previousGlobalCentroids = cloneCentroidState(this);
      const previousContextCentroids = cloneCentroidState(context);
      let stagedCentroids = null;
      if (hasCategoricalField) {
        try {
          this._ensureUserDefinedCentroidsForLayout(
            field,
            nextLayoutKey,
            nextPositions
          );
          this.buildCentroidsForField(field, {
            viewId: targetViewId,
            layoutKey: nextLayoutKey,
          });
          stagedCentroids = requireStagedCentroids(
            this,
            `View "${targetViewId}"`
          );
        } finally {
          this.centroidPositions = previousGlobalCentroids.positions;
          this.centroidColors = previousGlobalCentroids.colors;
          this.centroidLabels = previousGlobalCentroids.labels;
        }
      }
      assertCurrentDimensionLoadOwner(this, loadOwner);

      let positionPublicationAttempted = false;
      let centroidPublicationAttempted = false;
      let managerPublicationAttempted = false;
      let viewerLayoutPublicationAttempted = false;
      try {
        positionPublicationAttempted = true;
        if (isLiveView) {
          viewer.updatePositions(nextPositions, nextLevel, nextLayoutKey);
        } else {
          viewer.setViewPositions(
            targetViewId,
            nextPositions,
            nextLevel
          );
        }

        if (stagedCentroids !== null) {
          centroidPublicationAttempted = true;
          if (isLiveView) {
            viewer.setCentroids({
              positions: stagedCentroids.positions,
              colors: stagedCentroids.colors,
            });
          } else {
            viewer.updateSnapshotAttributes(targetViewId, {
              centroidPositions: stagedCentroids.positions,
              centroidColors: stagedCentroids.colors,
            });
          }
          viewer.setCentroidLabels(
            stagedCentroids.labels,
            targetViewId
          );
        }

        managerPublicationAttempted = true;
        dimensionManager.setViewLayout(targetViewId, nextLayoutKey);
        viewerLayoutPublicationAttempted = true;
        viewer.setViewEmbedding(targetViewId, {
          dimension: nextLevel,
          layoutKey: nextLayoutKey,
        });

        if (isLiveView) {
          this.positionsArray = nextPositions;
          this.positionsDimension = nextLevel;
        }
        context.followsDefault = followsDefault;
        if (stagedCentroids !== null) {
          context.centroidPositions = stagedCentroids.positions;
          context.centroidColors = stagedCentroids.colors;
          context.centroidLabels = stagedCentroids.labels;
          if (isActiveView) {
            this.centroidPositions = stagedCentroids.positions;
            this.centroidColors = stagedCentroids.colors;
            this.centroidLabels = stagedCentroids.labels;
          }
        }
      } catch (error) {
        context.followsDefault = previousFollowsDefault;
        if (isLiveView) {
          this.positionsArray = previousPositions;
          this.positionsDimension = previousLevel;
        }
        context.centroidPositions = previousContextCentroids.positions;
        context.centroidColors = previousContextCentroids.colors;
        context.centroidLabels = previousContextCentroids.labels;
        this.centroidPositions = previousGlobalCentroids.positions;
        this.centroidColors = previousGlobalCentroids.colors;
        this.centroidLabels = previousGlobalCentroids.labels;

        const publicationErrors = [];
        const restore = operation => {
          try {
            operation();
          } catch (restoreError) {
            publicationErrors.push(restoreError);
          }
        };
        if (positionPublicationAttempted) {
          restore(() => {
            if (isLiveView && fromNoLayout) {
              viewer.clearPositions();
            } else if (isLiveView) {
              viewer.updatePositions(
                previousPositions,
                previousLevel
              );
            } else {
              viewer.setViewPositions(
                targetViewId,
                previousPositions,
                previousLevel
              );
            }
          });
        }
        if (centroidPublicationAttempted) {
          restore(() => {
            if (isLiveView) {
              viewer.setCentroids({
                positions: previousContextCentroids.positions,
                colors: previousContextCentroids.colors,
              });
            } else {
              viewer.updateSnapshotAttributes(targetViewId, {
                centroidPositions:
                  previousContextCentroids.positions,
                centroidColors: previousContextCentroids.colors,
              });
            }
            viewer.setCentroidLabels(
              previousContextCentroids.labels,
              targetViewId
            );
          });
        }
        if (managerPublicationAttempted) {
          restore(() => {
            dimensionManager.setViewLayout(
              targetViewId,
              previousLayoutKey
            );
          });
        }
        if (viewerLayoutPublicationAttempted && !fromNoLayout) {
          restore(() => {
            viewer.setViewEmbedding(targetViewId, {
              dimension: previousLevel,
              layoutKey: previousLayoutKey,
            });
          });
        }
        if (publicationErrors.length > 0) {
          throw new AggregateError(
            [error, ...publicationErrors],
            `Representation publication for view "${targetViewId}" failed ` +
            'and state restoration was incomplete.'
          );
        }
        throw error;
      }
      // Listeners observe an already committed generation. A listener failure
      // must not drive the reversible renderer/manager publication backward
      // after another listener may already have observed the new layout.
      this._notifyRepresentationChange(targetViewId, previousLayoutKey);
    } finally {
      if (typeof releaseLayoutPin === 'function') {
        releaseLayoutPin();
      }
      unlockDimensionChange();
      this._dimensionChangeLock = null;
    }
  }

  /**
   * Announce that the representation one view shows changed: a committed
   * `setViewRepresentation`, or the active view moving to a view that shows
   * another representation (`previousLayoutKey` is then the representation
   * the previously active view showed).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {string} viewId
   * @param {string|null} previousLayoutKey
   */
  _notifyRepresentationChange(viewId, previousLayoutKey) {
    const layoutKey = this.dimensionManager.getViewLayout(viewId);
    this.emit('view:representation-changed', Object.freeze({
      viewId,
      layoutKey,
      dimension: layoutKey === null ? null : this.dimensionManager.getLayout(layoutKey).dimension,
      previousLayoutKey,
    }));
  }

  /**
   * Take the live view back to no layout: the data mapping no longer
   * enables an embedding it could show (`planRepresentationMoves`). Every
   * kept view is retired first, since a kept view always shows a layout (a
   * step's `views` value holds them, for Undo). The cells stay as they are:
   * colors, filters and highlights; their centroids go. Announced with
   * `view:representation-changed` (layout and dimension null).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {'live'} viewId
   * @returns {Promise<void>}
   */
  async clearViewRepresentation(viewId) {
    if (viewId !== 'live') {
      throw Object.assign(new RangeError(`Only the live view can show no layout; view "${viewId}" always shows one.`), { code: 'layout-none-live-only' });
    }
    while (this._dimensionChangeLock) {
      await this._dimensionChangeLock;
    }
    const previousLayoutKey = this.dimensionManager.getViewLayout('live');
    if (previousLayoutKey === null) return;
    const { promise: dimensionChangeLock, resolve: unlockDimensionChange } = promiseWithResolvers();
    this._dimensionChangeLock = dimensionChangeLock;
    try {
      await untilGraphicsBack();
      if (this.viewContexts.size > 1) clearPublishedSnapshotViews({ state: this, viewer: this.viewer });
      this.viewer.clearPositions();
      this.dimensionManager.setViewLayout('live', null);
      this.positionsArray = null;
      this.positionsDimension = null;
      this.viewContexts.get('live').followsDefault = true;
      this.clearCentroids();
    } finally {
      unlockDimensionChange();
      this._dimensionChangeLock = null;
    }
    this._notifyRepresentationChange('live', previousLayoutKey);
  }

  /**
   * Get available dimensions from dimension manager
   * @this {import('../core/data-state.js').DataState}
   * @returns {number[]} Array of available dimension levels
   */
  getAvailableDimensions() {
    requireMethod(
      this.dimensionManager,
      'getAvailableDimensions',
      'Dimension manager'
    );
    const dimensions = this.dimensionManager.getAvailableDimensions();
    if (!Array.isArray(dimensions)) {
      throw new ContractError('dimensions-list',
        'Dimension manager available dimensions must be an array.'
      );
    }
    let previousDimension = 0;
    for (const dimension of dimensions) {
      requireDimensionLevel(dimension, 'Available dimension');
      if (dimension <= previousDimension) {
        throw new ContractError('dimensions-order',
          'Available dimensions must be strictly increasing.'
        );
      }
      previousDimension = dimension;
    }
    return dimensions;
  }

  /**
   * Check if a specific dimension is available
   * @this {import('../core/data-state.js').DataState}
   * @param {number} dim - Dimension level
   * @returns {boolean}
   */
  hasDimension(dim) {
    const dimension = requireDimensionLevel(dim);
    requireMethod(this.dimensionManager, 'hasDimension', 'Dimension manager');
    const result = this.dimensionManager.hasDimension(dimension);
    if (typeof result !== 'boolean') {
      throw new ContractError('dimension-answer', 'Dimension manager hasDimension() must return a boolean.');
    }
    return result;
  }

}

Object.assign(DataStateViewMethods.prototype, viewContextCoreMethods, viewContextViewerSyncMethods);

export class ViewManager extends BaseManager {
  constructor(coordinator) {
    super(coordinator);
  }
}
