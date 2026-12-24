/**
 * The renderer's spatial trees off the main thread.
 *
 * Every tree the renderer needs for drawing -- for LOD, frustum culling, or
 * a 3D view's stored order -- is built in a worker (`spatial-tree-worker.js`,
 * the same `buildSpatialTreeJob` either way), a 3D one with its draw order, so
 * turning LOD or culling on, loading a dataset, keeping a view or showing
 * another representation never blocks a frame. Until a view's tree lands,
 * the view draws from its store as it is, every cell on screen or not; when it
 * lands, it is installed through the same publication a direct build takes and
 * `onAsyncTreeReady` asks the viewer for a frame, in which a 3D store adopts
 * the tree's order (`_ensureStoreDrawOrder`); a flat map keeps the order it
 * has (`map-orders.js`). A build whose positions were replaced before it
 * returned is dropped, never installed.
 *
 * A method group of `HighPerfRenderer` (`high-perf-renderer.js`), mixed
 * onto its prototype: `this` is the renderer.
 *
 * @module rendering/high-perf/spatial-tree-builds
 */

import { notices } from '../../utils/notices.js';
import { requireViewId } from './renderer-contracts.js';
import { settleCalculationNotification } from './calculation-notifications.js';
import {
  ContractError,
  InternalError,
  failureDetails,
  failureSentence,
  joinFailure,
  sayFailure,
} from '../../utils/errors.js';
import { SpatialIndex } from './spatial-index.js';
import { buildSpatialTreeJob, decodeSpatialTreeJobResult } from './spatial-tree-job.js';
import { GeometryWorker } from './geometry-worker.js';
import { formatCountOf } from '../../utils/format-units.js';
import { realmHosts } from '../../formats/io/hosts.js';
import { samePriority } from '../../data/cell-priority.js';
import { drawsByAreas } from './draw-order.js';
import { requireLodBuildHeapHeadroom } from './lod-build.js';

export class SpatialTreeBuildMethods {
  /** @this {import('../high-perf-renderer.js').HighPerfRenderer} */
  _getOrBuildSpatialIndexForDimension(
    dim,
    forceReplacement,
    { tree: prebuiltTree, order: prebuiltOrder } = { tree: null, order: null }
  ) {
    if (typeof forceReplacement !== 'boolean') {
      throw new ContractError('exact-boolean',
        'HighPerfRenderer spatial-index forceReplacement must be a boolean.'
      );
    }
    const pos = this._positions;
    const col = this._colors;

    if (!pos || !col) {
      return null;
    }
    // The live positions hold exactly the live dimension's components, so
    // only that dimension's tree can be built over them.
    if (dim !== this.currentDimensionLevel) {
      throw new InternalError('render-spatial-dimension',
        `HighPerfRenderer live positions are ${this.currentDimensionLevel}D; ` +
        `a ${dim}D spatial index cannot be built over them.`
      );
    }

    // Check if we have a cached spatial index for this dimension
    const previousSpatialIndices = this.spatialIndices;
    const cached = previousSpatialIndices.get(dim) ?? null;
    if (cached !== null && !forceReplacement) {
      // Geometry cache reuse requires the exact live publication identity,
      // dimension, and count. A same-sized replacement is a new owner.
      if (
        cached.positions === pos &&
        cached.dimensionLevel === dim &&
        cached.pointCount === this.pointCount
      ) {
        return cached;
      }
      console.log(`[HighPerfRenderer] Spatial index for ${dim}D is stale, rebuilding...`);
    } else if (cached !== null) {
      console.log(
        `[HighPerfRenderer] Replacing the exact ${dim}D spatial index...`
      );
    }

    // A tree built off the main thread was announced by its request.
    const announce = prebuiltTree === null;
    if (announce) {
      requireLodBuildHeapHeadroom(this.pointCount, `the live view (${dim}D)`);
    }
    // Build a complete CPU candidate off-state. The prior exact CPU/GPU
    // generation remains authoritative until both candidate stages succeed.
    // The spatial index serves drawing (levels of detail) and cell lookup.
    // Its build is said in those words while it runs past NOTICE_AFTER_MS
    // (notification-center.js), and ends without a word: the view is its
    // answer. A failure is said.
    const notifications = notices;
    const cellCount = this.pointCount;
    const notifId = announce
      ? notifications.loading('Preparing drawing and cell lookup', {
        step: `Indexing ${formatCountOf(cellCount, 'cell')}`,
        category: 'spatial',
      })
      : null;

    let candidateSpatialIndex = null;
    let candidateCpuPublished = false;
    try {
      candidateSpatialIndex = new SpatialIndex(
        pos,
        col,
        dim,
        this.options.LOD_MAX_POINTS_PER_NODE,
        this.options.LOD_MAX_DEPTH,
        {
          prebuiltTree,
          prebuiltOrder: prebuiltOrder ?? this._flatOrderOf(pos, dim),
          priority: this._cellPriority,
        }
      );

      // Publishing the tree is the whole publication: a 3D store adopts its
      // draw order at the next render (`_ensureStoreDrawOrder`), and until
      // then still holds a complete, consistent order of its own.
      const candidateSpatialIndices = new Map(previousSpatialIndices);
      candidateSpatialIndices.set(dim, candidateSpatialIndex);
      this.spatialIndices = candidateSpatialIndices;
      candidateCpuPublished = true;

      if (announce) settleCalculationNotification(notifications, notifId, 'dismiss');
      return candidateSpatialIndex;
    } catch (error) {
      if (!candidateCpuPublished) {
        this.spatialIndices = previousSpatialIndices;
      }
      if (announce) {
        settleCalculationNotification(
          notifications,
          notifId,
          'fail',
          failureSentence(error),
          failureDetails(error)
        );
      }
      throw error;
    }
  }

  /**
   * Build a view's spatial tree in a worker, then install it. A hover reader
   * asks for this instead of building on the main thread.
   *
   * Resolves true when the view has an index for its current positions, built
   * now or already there; false when the positions changed before the tree
   * came back, or a build for them already failed. Rejects with the build's
   * error when this build fails (it is also notified).
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {string} viewId - 'live' or a snapshot id.
   * @returns {Promise<boolean>}
   */
  buildSpatialIndexInBackground(viewId) {
    this._assertOperational('build a spatial index in the background');
    const exactId = requireViewId(viewId, 'HighPerfRenderer background spatial-index view id');
    const target = this._spatialIndexTarget(exactId);
    if (target === null) return Promise.resolve(true);
    return new Promise((resolve, reject) => {
      this._requestSpatialIndex(
        target.live ? { kind: 'live' } : { kind: 'snapshot', id: exactId },
        (installed, error) => (error === null ? resolve(installed) : reject(error))
      );
    });
  }

  /**
   * The positions a view's index would be built over, or null when it already
   * has one for them. A snapshot drawn with the live geometry uses the live
   * index.
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   */
  _spatialIndexTarget(viewId) {
    if (viewId !== 'live') {
      const snapshot = this.snapshotBuffers.get(viewId);
      if (!snapshot) {
        throw new InternalError('render-no-such-view', `HighPerfRenderer snapshot "${viewId}" does not exist.`);
      }
      if (!this._snapshotUsesLiveGeometry(snapshot)) {
        if (snapshot.spatialIndex && snapshot.spatialIndex.positions === snapshot.positions) return null;
        return { positions: snapshot.positions, dimensionLevel: snapshot.dimensionLevel, live: false };
      }
    }
    const positions = this._positions;
    if (!positions || this.pointCount === 0) return null;
    const dimensionLevel = this.currentDimensionLevel;
    const existing = this.spatialIndices.get(dimensionLevel);
    if (existing && existing.positions === positions && existing.pointCount === this.pointCount) return null;
    return { positions, dimensionLevel, live: true };
  }

  /**
   * The live view's tree for drawing; null while a worker builds it.
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {number} dimensionLevel - The live dimension.
   * @returns {SpatialIndex|null}
   */
  _liveSpatialIndexForDraw(dimensionLevel) {
    const current = () => {
      const index = this.spatialIndices.get(dimensionLevel) ?? null;
      return index !== null && index.positions === this._positions && index.pointCount === this.pointCount
        ? index
        : null;
    };
    const index = current();
    if (index !== null) return index;
    this._requestSpatialIndex({ kind: 'live' });
    // An inline build (no worker) has installed it already.
    return current();
  }

  /**
   * A custom-position snapshot's tree for drawing, as `_liveSpatialIndexForDraw`:
   * its pooled geometry's tree when one serves, else a worker builds it.
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {string} id
   * @param {object} snapshot
   * @param {number} dimensionLevel
   * @returns {SpatialIndex|null}
   */
  _snapshotSpatialIndexForDraw(id, snapshot, dimensionLevel) {
    const serves = index => (
      index !== null &&
      index !== undefined &&
      index.positions === snapshot.positions &&
      index.dimensionLevel === dimensionLevel
    );
    if (serves(snapshot.spatialIndex)) return snapshot.spatialIndex;
    // Another view of the same geometry may have its tree already.
    const geometry = this._getSnapshotGeometryRecord(snapshot.geometryGeneration, snapshot.positions);
    const pooled = geometry.spatialIndices.get(dimensionLevel) ?? null;
    if (serves(pooled)) {
      snapshot.spatialIndex = pooled;
      return pooled;
    }
    this._requestSpatialIndex({ kind: 'snapshot', id });
    const now = snapshot.spatialIndex;
    return now !== null && now !== undefined && now.positions === snapshot.positions && now.dimensionLevel === dimensionLevel
      ? now
      : null;
  }

  /**
   * Ask for the tree of a view's positions to be built off the main thread
   * and installed. One build per positions array is in flight at a time. A
   * failed build is reported once and not retried until LOD or culling is
   * toggled.
   *
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @param {{kind: 'live'}|{kind: 'snapshot', id: string}} target
   * @param {(installed: boolean, error: Error|null) => void} [settled] -
   *   Called once with whether a tree for the target's current positions is
   *   installed, and the error of a build that failed.
   * @private
   */
  _requestSpatialIndex(target, settled = null) {
    // Builds for positions replaced since (a representation change, a kept
    // view moved) stop before this one queues behind them.
    this._cancelStaleSpatialTreeBuilds();
    const snapshot = target.kind === 'snapshot' ? this.snapshotBuffers.get(target.id) : null;
    const positions = target.kind === 'live' ? this._positions : snapshot?.positions;
    const dimensionLevel = target.kind === 'live' ? this.currentDimensionLevel : snapshot?.dimensionLevel;
    if (!(positions instanceof Float32Array) || positions.length === 0) {
      settled?.(false, null);
      return;
    }
    this._treeBuilds ??= new WeakMap();
    this._treeBuildFailures ??= new WeakMap();
    const priority = this._cellPriority;
    const inflight = this._treeBuilds.get(positions);
    if (inflight && samePriority(inflight.priority, priority)) {
      if (settled) inflight.settled.push(settled);
      return;
    }
    // A failed build is not retried for the same positions until memory has
    // been released since it failed; then the next request tries again. One
    // that failed while this browser was offline (the worker's code could
    // not be loaded) is tried again once it is online.
    const failed = this._treeBuildFailures.get(positions);
    if (
      failed !== undefined &&
      failed.epoch === (this._releaseEpoch ?? 0) &&
      !(failed.offline && realmHosts.online())
    ) {
      settled?.(false, null);
      return;
    }
    const pointCount = target.kind === 'live' ? this.pointCount : snapshot.pointCount;
    const label = `${target.kind === 'live' ? 'the live' : 'a kept'} view`;
    const notifications = notices;
    const build = { priority, settled: settled ? [settled] : [] };
    const finish = (installed, error = null) => {
      if (this._treeBuilds?.get(positions) === build) this._treeBuilds.delete(positions);
      for (const callback of build.settled) callback(installed, error);
    };
    let notifId = null;
    try {
      // The build runs in the tree worker wherever there is one
      // (`_buildSpatialTreeJob`): this thread then only receives its result.
      requireLodBuildHeapHeadroom(pointCount, `${label} (${dimensionLevel}D)`, {
        inWorker: typeof Worker === 'function',
      });
    } catch (error) {
      this._treeBuildFailures.set(positions, { epoch: this._releaseEpoch ?? 0 });
      notifications.error(`${joinFailure(`Cellucid could not prepare drawing and cell lookup`, sayFailure(error))}`, { category: 'spatial', ...failureDetails(error) });
      finish(false, error);
      return;
    }
    this._treeBuilds.set(positions, build);
    notifId = notifications.loading('Preparing drawing and cell lookup', {
      step: `Indexing ${formatCountOf(pointCount, 'cell')}`,
      category: 'spatial',
    });
    const failBuild = error => {
      this._treeBuildFailures.set(positions, {
        epoch: this._releaseEpoch ?? 0,
        offline: !realmHosts.online(),
      });
      settleCalculationNotification(notifications, notifId, 'fail', failureSentence(error), failureDetails(error));
      finish(false, error);
    };
    // The build was dropped because its positions are no longer drawn (a
    // dataset or representation replaced them): nothing failed, nothing is
    // installed, and a later request for them builds again.
    const cancelBuild = () => {
      settleCalculationNotification(notifications, notifId, 'dismiss');
      finish(false);
    };
    try {
      const land = result => {
        if (this._disposed === true || this._contextLost === true) {
          finish(false);
          return;
        }
        // A tree whose order was made by a priority the cells no longer have:
        // the next frame that needs one asks again.
        if (!samePriority(build.priority, this._cellPriority)) {
          cancelBuild();
          this.onAsyncTreeReady?.();
          return;
        }
        let installed = false;
        try {
          installed = this._installBuiltSpatialIndex(target, positions, dimensionLevel, result);
        } catch (error) {
          failBuild(error);
          return;
        }
        settleCalculationNotification(notifications, notifId, 'dismiss');
        finish(installed);
        if (installed) this.onAsyncTreeReady?.();
      };
      this._buildSpatialTreeJob(positions, dimensionLevel, priority, land, failBuild, cancelBuild);
    } catch (error) {
      // Handing the positions to the worker failed before it could answer.
      failBuild(error);
    }
  }

  /**
   * Install a tree built off the main thread, if its positions are still
   * the target's. Returns whether it was installed.
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @private
   */
  _installBuiltSpatialIndex(target, positions, dimensionLevel, built) {
    if (target.kind === 'live') {
      if (this._positions !== positions || this.currentDimensionLevel !== dimensionLevel) return false;
      const cached = this.spatialIndices.get(dimensionLevel) ?? null;
      if (cached !== null && cached.positions === positions) return true;
      this._getOrBuildSpatialIndexForDimension(dimensionLevel, cached !== null, built);
      return true;
    }
    const snapshot = this.snapshotBuffers.get(target.id);
    if (!snapshot || snapshot.positions !== positions || snapshot.dimensionLevel !== dimensionLevel) return false;
    this.rebuildSnapshotSpatialIndex(target.id, dimensionLevel, built);
    return true;
  }

  /**
   * Run one tree build: in the worker, or inline where there is none.
   * `onDone` gets `{tree, order}`; an inline build calls it before returning.
   * `onCancel` is called instead when the build is dropped because its
   * positions are no longer drawn (`_cancelStaleSpatialTreeBuilds`).
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   * @private
   */
  _buildSpatialTreeJob(positions, dimensionLevel, priority, onDone, onError, onCancel) {
    const request = {
      dimensionLevel,
      maxPointsPerNode: this.options.LOD_MAX_POINTS_PER_NODE,
      maxDepth: this.options.LOD_MAX_DEPTH,
      // What a 3D tree's order is made by; a ranked priority's original
      // positions are copied to the worker with the build request.
      priority: drawsByAreas(dimensionLevel) ? undefined : { seed: priority.seed, originals: priority.originals },
    };
    if (typeof Worker !== 'function') {
      let result;
      try {
        result = buildSpatialTreeJob({ ...request, positions });
      } catch (error) {
        onError(error);
        return;
      }
      onDone(result);
      return;
    }
    // A 3D tree's adoption gathers the store on the GPU: its programs compile
    // while the worker builds.
    this._getPermuter().prewarm(['w1', `w${dimensionLevel}`, 'source']);
    this._treeWorker ??= new GeometryWorker('spatial index');
    this._treeWorker.queue({ kind: 'build', request, positions }, reply => onDone(decodeSpatialTreeJobResult(reply)), onError, onCancel);
  }

  /**
   * Drop the background tree builds whose positions no view draws any more
   * (`GeometryWorker#dropAllUnless`): a dataset or representation replacement
   * leaves the builds it started in the worker, and the new positions' tree
   * would wait behind them while the new data draws without culling. The
   * builds still wanted are asked for again by the next frame that needs
   * their tree.
   * @this {import('../high-perf-renderer.js').HighPerfRenderer}
   */
  _cancelStaleSpatialTreeBuilds() {
    if (!this._treeWorker?.busy) return;
    const drawn = new Set([this._positions]);
    for (const snapshot of this.snapshotBuffers.values()) drawn.add(snapshot.positions);
    this._treeWorker.dropAllUnless(positions => drawn.has(positions));
  }

  /** @this {import('../high-perf-renderer.js').HighPerfRenderer} */
  _retireSpatialTreeWorker() {
    this._treeWorker?.dispose(new InternalError('render-disposed', 'HighPerfRenderer was disposed before the background spatial index finished.'));
  }
}
