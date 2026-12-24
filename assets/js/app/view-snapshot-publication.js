/**
 * @fileoverview Atomic application ownership for viewer snapshot generations.
 *
 * A snapshot is usable by the app only when the renderer inventory, DataState
 * context, and DimensionManager mapping all describe the same generation.
 * These helpers publish, retire, and reconcile those owners as one operation.
 */

import { ContractError } from '../utils/errors.js';
import { requireMethod } from '../utils/exact-record.js';

function requireViewId(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ContractError('view-keep-text', `${label} must be a non-empty string.`);
  }
  return value;
}

function requireSnapshotInventory(viewer) {
  const snapshots = viewer.getSnapshotViews();
  if (!Array.isArray(snapshots)) {
    throw new ContractError('view-keep-inventory', 'Viewer snapshot inventory must be an array.');
  }
  const ids = new Set();
  for (const snapshot of snapshots) {
    const id = requireViewId(snapshot?.id, 'Viewer snapshot id');
    if (ids.has(id)) {
      throw new ContractError('view-keep-twice', `Viewer published duplicate snapshot id "${id}".`);
    }
    ids.add(id);
  }
  return snapshots;
}

function snapshotIds(viewer) {
  return requireSnapshotInventory(viewer).map(snapshot => snapshot.id);
}

function requireSnapshotOwners(state, viewer) {
  for (const methodName of [
    'applySnapshotConfigToView',
    'createViewFromSource',
    'getDimensionManager',
    'getViewDimensionLevel',
    'removeView',
    'syncSnapshotContexts',
  ]) {
    requireMethod(state, methodName, 'Snapshot state owner');
  }
  for (const methodName of [
    'clearSnapshotViews',
    'createSnapshotView',
    'getSnapshotViews',
    'getViewLayoutKey',
    'removeSnapshotView',
  ]) {
    requireMethod(viewer, methodName, 'Snapshot viewer owner');
  }
}

function throwWithCleanupFailures(error, cleanupFailures, message) {
  if (cleanupFailures.length === 0) throw error;
  throw new AggregateError(
    [error, ...cleanupFailures],
    message
  );
}

function removeStateViewWithRetry(state, viewId, cleanupFailures) {
  try {
    state.removeView(viewId);
  } catch (error) {
    cleanupFailures.push(error);
    try {
      state.removeView(viewId);
    } catch (retryError) {
      cleanupFailures.push(retryError);
    }
  }
}

/**
 * The configuration of a view kept from `sourceViewId` as it stands, as
 * `publishSnapshotView` and `viewer.createSnapshotView` take it: the live
 * coloring the state hands a kept view (`state.getSnapshotPayload()`) with
 * the source view's camera. Keep view, the views domain's restore and the
 * browser specs all build it here, so a key the viewer comes to require is
 * one edit.
 *
 * @param {{
 *   label: string, fieldKey: string|null, fieldKind: string|null,
 *   colors: Uint8Array, transparency: Uint8Array,
 *   centroidPositions: Float32Array|null, centroidColors: Uint8Array|null,
 *   dimensionLevel: number, filtersText: string[],
 * }} payload - `state.getSnapshotPayload()`
 * @param {{sourceViewId: string, cameraState: object}} source - the view kept
 *   and its camera now (`viewer.getViewCameraState(sourceViewId)`)
 * @returns {object}
 */
export function keptViewConfigOf(payload, { sourceViewId, cameraState }) {
  return {
    label: payload.label,
    fieldKey: payload.fieldKey,
    fieldKind: payload.fieldKind,
    colors: payload.colors,
    transparency: payload.transparency,
    centroidPositions: payload.centroidPositions,
    centroidColors: payload.centroidColors,
    dimensionLevel: payload.dimensionLevel,
    sourceViewId,
    meta: { filtersText: [...payload.filtersText] },
    cameraState,
  };
}

export function publishSnapshotView({ state, viewer, config }) {
  requireSnapshotOwners(state, viewer);
  if (
    config === null ||
    typeof config !== 'object' ||
    Array.isArray(config)
  ) {
    throw new ContractError('view-keep-options',
      'Snapshot application publication requires one configuration object.'
    );
  }
  const sourceViewId = requireViewId(
    config.sourceViewId,
    'Snapshot source view id'
  );
  const sourceDimension = state.getViewDimensionLevel(sourceViewId);
  // Keep view is unavailable while the live view shows no layout
  // (`app/compute/no-embedding.js`): a kept view always shows one.
  if (sourceDimension === null) {
    throw Object.assign(new Error(`View "${sourceViewId}" shows no layout: it cannot be kept.`), { code: 'view-keep-no-layout' });
  }
  if (config.dimensionLevel !== sourceDimension) {
    throw Object.assign(new Error(
      `Snapshot dimension ${String(config.dimensionLevel)} does not match ` +
      `source view "${sourceViewId}" dimension ${sourceDimension}.`
    ), { code: 'view-keep-dimension-differs' });
  }
  const beforeIds = new Set(snapshotIds(viewer));
  let createdId = null;
  let stateContextCreated = false;
  try {
    const created = viewer.createSnapshotView(config);
    if (
      created === null ||
      typeof created !== 'object' ||
      Array.isArray(created)
    ) {
      throw new ContractError('view-keep-record',
        'Viewer snapshot creation must return one identity record.'
      );
    }
    createdId = requireViewId(created.id, 'Created snapshot id');
    if (beforeIds.has(createdId)) {
      throw Object.assign(new Error(
        `Viewer reused existing snapshot identity "${createdId}".`
      ), { code: 'view-keep-id-reused' });
    }
    if (created.label !== config.label) {
      throw Object.assign(new Error(
        'Viewer changed the exact snapshot label during publication.'
      ), { code: 'view-keep-label-changed' });
    }
    const after = requireSnapshotInventory(viewer);
    if (
      after.length !== beforeIds.size + 1 ||
      !after.some(snapshot => snapshot.id === createdId)
    ) {
      throw Object.assign(new Error(
        `Viewer did not publish exactly one snapshot "${createdId}".`
      ), { code: 'view-keep-not-one' });
    }

    state.createViewFromSource(sourceViewId, createdId);
    stateContextCreated = true;
    state.applySnapshotConfigToView(createdId, config);
    const dimensionManager = state.getDimensionManager();
    requireMethod(
      dimensionManager,
      'copyViewLayout',
      'Snapshot layout owner'
    );
    requireMethod(
      dimensionManager,
      'getViewDimension',
      'Snapshot layout owner'
    );
    requireMethod(
      dimensionManager,
      'getViewLayout',
      'Snapshot layout owner'
    );
    dimensionManager.copyViewLayout(sourceViewId, createdId);
    if (
      dimensionManager.getViewDimension(createdId) !==
      config.dimensionLevel
    ) {
      throw Object.assign(new Error(
        `Dimension owner published the wrong dimension for snapshot "${createdId}".`
      ), { code: 'view-keep-dimension-published' });
    }
    // The kept view shows the source's layout, which the viewer copied too.
    if (
      viewer.getViewLayoutKey(createdId) !==
      dimensionManager.getViewLayout(createdId)
    ) {
      throw Object.assign(new Error(
        `Viewer and dimension owner disagree on the layout of snapshot "${createdId}".`
      ), { code: 'view-keep-layout-differs' });
    }
    state.syncSnapshotContexts(after.map(snapshot => snapshot.id));
    return created;
  } catch (error) {
    const cleanupFailures = [];
    const cleanup = operation => {
      try {
        operation();
      } catch (cleanupError) {
        cleanupFailures.push(cleanupError);
      }
    };
    let rollbackIds = createdId === null ? [] : [createdId];
    cleanup(() => {
      rollbackIds = requireSnapshotInventory(viewer)
        .map(snapshot => snapshot.id)
        .filter(id => !beforeIds.has(id));
    });
    for (const rollbackId of rollbackIds) {
      cleanup(() => viewer.removeSnapshotView(rollbackId));
    }
    let survivingIds = [];
    let survivingInventoryRead = false;
    cleanup(() => {
      survivingIds = snapshotIds(viewer);
      survivingInventoryRead = true;
    });
    const survivingIdSet = new Set(survivingIds);
    if (survivingInventoryRead) {
      for (const rollbackId of rollbackIds) {
        if (!survivingIdSet.has(rollbackId)) {
          cleanup(() => {
            removeStateViewWithRetry(
              state,
              rollbackId,
              cleanupFailures
            );
          });
        }
      }
    }
    if (
      stateContextCreated &&
      createdId !== null &&
      survivingIdSet.has(createdId)
    ) {
      cleanupFailures.push(
        Object.assign(new Error(
          `Snapshot "${createdId}" remains published after rollback.`
        ), { code: 'view-keep-rollback' })
      );
    }
    if (survivingInventoryRead) {
      cleanup(() => state.syncSnapshotContexts(survivingIds));
    }
    throwWithCleanupFailures(
      error,
      cleanupFailures,
      'Snapshot publication failed and ownership rollback was incomplete.'
    );
  }
}

export function retireSnapshotView({ state, viewer, snapshotId }) {
  requireSnapshotOwners(state, viewer);
  const exactId = requireViewId(snapshotId, 'Retired snapshot id');
  const before = requireSnapshotInventory(viewer);
  if (!before.some(snapshot => snapshot.id === exactId)) {
    throw Object.assign(new RangeError(`Snapshot "${exactId}" does not exist.`), { code: 'view-not-kept' });
  }

  let retirementError = null;
  try {
    viewer.removeSnapshotView(exactId);
  } catch (error) {
    retirementError = error;
  }
  const cleanupFailures = [];
  let after;
  try {
    after = requireSnapshotInventory(viewer);
  } catch (inventoryError) {
    if (retirementError !== null) {
      throw new AggregateError(
        [retirementError, inventoryError],
        `Snapshot "${exactId}" retirement left its viewer inventory unknown.`
      );
    }
    throw inventoryError;
  }
  if (!after.some(snapshot => snapshot.id === exactId)) {
    removeStateViewWithRetry(state, exactId, cleanupFailures);
  }
  try {
    state.syncSnapshotContexts(after.map(snapshot => snapshot.id));
  } catch (error) {
    cleanupFailures.push(error);
  }
  if (retirementError !== null) {
    throwWithCleanupFailures(
      retirementError,
      cleanupFailures,
      `Snapshot "${exactId}" retired with incomplete state reconciliation.`
    );
  }
  if (cleanupFailures.length > 0) {
    throw new AggregateError(
      cleanupFailures,
      `Snapshot "${exactId}" retired with incomplete state reconciliation.`
    );
  }
  if (after.some(snapshot => snapshot.id === exactId)) {
    throw Object.assign(new Error(`Viewer did not remove snapshot "${exactId}".`), { code: 'view-not-removed' });
  }
  return after;
}

export function clearPublishedSnapshotViews({ state, viewer }) {
  requireSnapshotOwners(state, viewer);
  const before = requireSnapshotInventory(viewer);
  let retirementError = null;
  try {
    viewer.clearSnapshotViews();
  } catch (error) {
    retirementError = error;
  }

  const cleanupFailures = [];
  let after = [];
  let afterInventoryRead = false;
  try {
    after = requireSnapshotInventory(viewer);
    afterInventoryRead = true;
  } catch (error) {
    cleanupFailures.push(error);
  }
  if (afterInventoryRead) {
    const survivingIds = new Set(after.map(snapshot => snapshot.id));
    for (const snapshot of before) {
      if (survivingIds.has(snapshot.id)) continue;
      removeStateViewWithRetry(
        state,
        snapshot.id,
        cleanupFailures
      );
    }
    try {
      state.syncSnapshotContexts(after.map(snapshot => snapshot.id));
    } catch (error) {
      cleanupFailures.push(error);
    }
  }

  if (retirementError !== null) {
    throwWithCleanupFailures(
      retirementError,
      cleanupFailures,
      'Snapshot clearing failed with incomplete state reconciliation.'
    );
  }
  if (cleanupFailures.length > 0) {
    throw new AggregateError(
      cleanupFailures,
      'Snapshot clearing completed with incomplete state reconciliation.'
    );
  }
  if (after.length !== 0) {
    throw Object.assign(new Error(
      `Viewer retained ${after.length} snapshot(s) after clearSnapshotViews().`
    ), { code: 'views-not-cleared' });
  }
  return after;
}
