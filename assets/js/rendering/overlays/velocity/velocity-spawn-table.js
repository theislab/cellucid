/**
 * The velocity overlay's spawn tables: the cells a view's particles start
 * from (visible, placed, of the level of detail drawn), sampled in slices
 * between frames, uploaded as a texture, and refilled each particle lifetime
 * so that every visible cell has its turn.
 *
 * A method group of `VelocityOverlay` (`velocity-overlay.js`), mixed onto
 * its prototype: `this` is the overlay. It writes the entries of
 * `_spawnByView`.
 *
 * @module rendering/overlays/velocity/velocity-spawn-table
 */

import { notices } from '../../../utils/notices.js';
import {
  createOrUpdatePackedUintTexture,
  createOrUpdatePackedVisibilityTexture,
  packedTextureFits,
} from '../shared/packed-texture.js';
import { POINT_VISIBILITY_THRESHOLD } from '../../alpha-visibility.js';
import { isUnplacedCell, unplacedCountOf } from '../../../data/unplaced-cells.js';
import { requireLodMembership } from '../../high-perf/renderer-contracts.js';
import { ContractError, InternalError, failureDetails, sayFailure } from '../../../utils/errors.js';
import { appendFailure, requireViewId } from './velocity-contracts.js';

/**
 * The cells particles may spawn from at a view's level of detail
 * (`LodMembership`): every cell at full detail, else the level's cells, in
 * the order the level draws them (`indices`) or as its first `count` cells.
 * Candidate `k` is cell `lodIndices[k]`, or cell `k` when `lodIndices` is null.
 *
 * @param {import('../../high-perf/renderer-contracts.js').LodMembership|null} lodMembership
 * @param {number} cellCount
 * @returns {{lodIndices: Uint32Array|null, candidateCount: number}}
 */
function spawnCandidatesOf(lodMembership, cellCount) {
  const membership = requireLodMembership(lodMembership, {
    pointCount: cellCount,
    owner: 'VelocityOverlay LOD spawn candidates',
  });
  if (membership === null) return { lodIndices: null, candidateCount: cellCount };
  return { lodIndices: membership.indices, candidateCount: membership.count };
}

const SPAWN_BUILD_BATCH_ITEMS = 2_048;
const SPAWN_BUILD_MIN_ITEMS_PER_SLICE = 4_096;
const SPAWN_BUILD_MAX_ITEMS_PER_SLICE = 65_536;
const SPAWN_BUILD_TIME_BUDGET_MS = 4;
const SPAWN_BUILD_IDLE_FLOOR_MS = 1;

/**
 * The step of the order spawn candidates are visited in: candidate
 * `(start + j * step) mod count` for j = 0, 1, ... (the spawn-table build's
 * `build.position += build.stride`).
 * Coprime with the count, so the order visits every candidate once a cycle;
 * near the golden ratio of the count, so consecutive candidates lie far
 * apart and any run of them spreads evenly over the cells.
 *
 * @param {number} count
 * @returns {number}
 */
function spawnStrideOf(count) {
  if (count <= 2) return 1;
  let step = Math.max(1, Math.round(count * 0.6180339887498949));
  const gcd = (a, b) => { while (b !== 0) [a, b] = [b, a % b]; return a; };
  while (gcd(step, count) !== 1) step++;
  return step % count;
}

export class VelocitySpawnTableMethods {
  /**
   * A spawn-table build: the next `spawnTableSize` visible, placed candidates
   * (the level's cells, or every cell) in the visiting order
   * (`spawnStrideOf`) from position `start`. A view's table is refilled each
   * respawn epoch from where the last one stopped (`reseed`: the same
   * inputs, already validated), so over successive epochs every visible
   * cell is a spawn source, each once a cycle; when one build visits every
   * candidate it holds every visible cell and is not refilled. A build that
   * is not a refill first checks every transparency value.
   *
   * @this {import('./velocity-overlay.js').VelocityOverlay}
   * @param {Uint8Array} transparency
   * @param {number} cellCount
   * @param {object|null} lodMembership
   * @param {{positions: Float32Array, dimension: number}|null} placement -
   *   The view's positions when some cells are unplaced (they never spawn).
   * @param {number} [start] - The first position visited
   * @param {boolean} [reseed] - A refill of the same inputs
   * @private
   */
  _createSpawnTableBuild(transparency, cellCount, lodMembership, placement, start = 0, reseed = false) {
    if (
      !(transparency instanceof Uint8Array) ||
      !Number.isSafeInteger(cellCount) ||
      cellCount < 0 ||
      transparency.length !== cellCount
    ) {
      throw new ContractError('velocity-transparency',
        'VelocityOverlay spawn sampling requires exactly one Uint8 transparency value per cell.'
      );
    }
    const { lodIndices, candidateCount } = spawnCandidatesOf(lodMembership, cellCount);
    const maxSize = Math.min(this.config.spawnTableSize, candidateCount);
    return {
      candidateCount,
      cellCount,
      filled: 0,
      lodIndices,
      // The visiting order: position `position`, then `+ stride` mod count.
      position: candidateCount === 0 ? 0 : start % candidateCount,
      // Where this build's visits began (the table's `tableStart`).
      start: candidateCount === 0 ? 0 : start % candidateCount,
      stride: spawnStrideOf(candidateCount),
      visited: 0,
      // Whether the build visited every candidate (its table is every visible cell).
      coversAll: false,
      phase: reseed ? 'sample' : 'validate',
      reseed,
      // Textures allocated for this build's tables, awaiting the error read
      // that publishes them (`runBuildSlice`).
      staged: null,
      table: new Uint32Array(maxSize),
      transparency,
      placement,
      validationIndex: 0,
    };
  }

  /**
   * Advance one bounded portion of an asynchronous spawn-table build
   * (`_createSpawnTableBuild`): the transparency check, then the visits.
   *
   * @this {import('./velocity-overlay.js').VelocityOverlay}
   * @param {object} build
   * @param {IdleDeadline|null|undefined} idleDeadline
   * @returns {boolean} true once the complete table is ready
   */
  _advanceSpawnTableBuild(build, idleDeadline) {
    const startedAt = (
      typeof performance === 'object' &&
      performance !== null &&
      typeof performance.now === 'function'
    ) ? performance.now() : Date.now();
    let processed = 0;

    const shouldYield = () => {
      if (processed >= SPAWN_BUILD_MAX_ITEMS_PER_SLICE) return true;
      if (processed < SPAWN_BUILD_MIN_ITEMS_PER_SLICE) return false;

      const now = (
        typeof performance === 'object' &&
        performance !== null &&
        typeof performance.now === 'function'
      ) ? performance.now() : Date.now();
      if (now - startedAt >= SPAWN_BUILD_TIME_BUDGET_MS) return true;

      if (
        idleDeadline?.didTimeout !== true &&
        typeof idleDeadline?.timeRemaining === 'function' &&
        idleDeadline.timeRemaining() <= SPAWN_BUILD_IDLE_FLOOR_MS
      ) {
        return true;
      }
      return false;
    };

    while (build.phase !== 'complete') {
      const remainingCapacity =
        SPAWN_BUILD_MAX_ITEMS_PER_SLICE - processed;
      const batchSize = Math.min(
        SPAWN_BUILD_BATCH_ITEMS,
        remainingCapacity
      );

      if (build.phase === 'validate') {
        const start = build.validationIndex;
        const end = Math.min(
          build.transparency.length,
          build.validationIndex + batchSize
        );
        for (; build.validationIndex < end; build.validationIndex++) {
          const alpha = build.transparency[build.validationIndex];
          if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
            throw Object.assign(new RangeError(
              `VelocityOverlay transparency value ${build.validationIndex} must be finite and between 0 and 1.`
            ), { code: 'velocity-transparency-value' });
          }
        }
        processed += end - start;
        if (build.validationIndex === build.transparency.length) {
          build.phase = 'sample';
        }
      } else {
        const start = build.visited;
        const end = Math.min(build.candidateCount, build.visited + batchSize);
        for (; build.visited < end && build.filled < build.table.length; build.visited++) {
          const position = build.position;
          build.position += build.stride;
          if (build.position >= build.candidateCount) build.position -= build.candidateCount;
          const idx = build.lodIndices ? build.lodIndices[position] : position;
          if (idx >= build.cellCount) {
            throw Object.assign(new RangeError(
              `VelocityOverlay LOD spawn index ${idx} exceeds the ${build.cellCount}-cell field.`
            ), { code: 'velocity-spawn-index' });
          }
          if (build.transparency[idx] < POINT_VISIBILITY_THRESHOLD) continue;
          // A cell its embedding does not place: no particle starts there.
          if (build.placement !== null && isUnplacedCell(build.placement.positions, build.placement.dimension, idx)) {
            continue;
          }
          build.table[build.filled++] = idx;
        }
        processed += build.visited - start;
        if (build.visited === build.candidateCount || build.filled === build.table.length) {
          build.coversAll = build.visited === build.candidateCount;
          build.phase = 'complete';
        }
      }

      if (build.phase !== 'complete' && shouldYield()) return false;
    }
    return true;
  }

  /**
   * Delete the textures a build allocated and has not published. Returns the
   * deletion failures (their textures stay queued for retry), or null.
   *
   * @this {import('./velocity-overlay.js').VelocityOverlay}
   * @param {object|null} build
   * @param {object} state - The view's spawn state (its published textures
   *   are never deleted here).
   * @returns {Error[]|null}
   */
  _releaseStagedSpawnTextures(build, state) {
    const staged = build?.staged ?? null;
    if (staged === null) return null;
    build.staged = null;
    // A lost context has already invalidated them.
    if (this._contextLost || this.gl === null) return null;
    let failures = null;
    for (const [info, published, bytesPerPixel] of [
      [staged.visibilityTextureInfo, state.visibilityTextureInfo, 1],
      [staged.textureInfo, state.textureInfo, 4],
    ]) {
      if (!info?.texture || info === published) continue;
      try {
        this._queueDerivedTextureDelete(info, bytesPerPixel);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    const deletionFailures = this._flushPendingDerivedTextureDeletes();
    if (deletionFailures !== null) {
      for (const error of deletionFailures) {
        failures = appendFailure(failures, error);
      }
    }
    return failures;
  }

  /**
   * Release a build's unpublished textures, then throw `error`.
   * @this {import('./velocity-overlay.js').VelocityOverlay}
   */
  _discardStagedSpawnTextures(build, state, key, error) {
    const cleanupFailures = this._releaseStagedSpawnTextures(build, state);
    if (cleanupFailures !== null) {
      throw Object.assign(new AggregateError(
        [error, ...cleanupFailures],
        `VelocityOverlay view "${key}" spawn-table allocation and cleanup both failed.`
      ), { code: 'velocity-spawn-table-cleanup' });
    }
    throw error;
  }

  /** @this {import('./velocity-overlay.js').VelocityOverlay} */
  _finishSpawnTableBuild(build) {
    if (build.phase !== 'complete') {
      throw new InternalError('velocity-spawn-table-incomplete',
        'VelocityOverlay cannot publish an incomplete spawn-table build.'
      );
    }
    // A view of the filled entries (the build is dropped once its table is
    // uploaded, so nothing else reads the rest), in cell order: the visiting
    // order says which cells, not where in the table.
    const table = build.filled === build.table.length
      ? build.table
      : build.table.subarray(0, build.filled);
    return table.sort();
  }

  /**
   * @this {import('./velocity-overlay.js').VelocityOverlay}
   * @param {string} viewId
   * @param {object} ctx
   * @param {number} cellCount
   * @param {Float32Array} positions - The view's positions: a cell its
   *   embedding does not place (NaN, `unplaced-positions.js`) never spawns.
   * @param {number} dimension
   */
  _ensureSpawnTable(viewId, ctx, cellCount, positions, dimension) {
    const key = requireViewId(viewId);
    let state = this._spawnByView.get(key);

    if (!state) {
      state = {
        dirty: true,
        version: 0,
        building: false,
        buildToken: null,
        notificationId: null,
        textureInfo: null,
        visibilityTextureInfo: null,
        tableSize: 0,
        lastLod: null,
        ready: false,
        generation: -1,
        cellCount: null,
        layoutKey: null,
        placement: null,
        // The respawn epoch (`_createSpawnTableBuild`): where the next refill
        // starts, whether the table holds every visible cell, and when the
        // table was published (overlay time, s).
        spawnNext: 0,
        coversAll: true,
        epochStartedAt: -Infinity,
        // Where the published table's visits began, and a count of the
        // tables published (a refill keeps the generation): a still picture
        // is of one table (`_renderFlow`).
        tableStart: 0,
        tableEpoch: 0,
      };
      this._spawnByView.set(key, state);
    }
    // Positions with unplaced cells are a table of their own; between
    // positions that place every cell the table is kept.
    const placement = unplacedCountOf(positions, dimension) > 0 ? { positions, dimension } : null;
    const previousPlacement = state.placement ?? null;
    if (previousPlacement === null ? placement !== null : previousPlacement.positions !== placement?.positions) {
      state.placement = placement;
      state.dirty = true;
      state.version++;
      state.ready = false;
      this._invalidateViewGeneration(key);
    }
    if (typeof ctx.layoutKey === 'string' && ctx.layoutKey.length > 0) {
      state.layoutKey = ctx.layoutKey;
    }

    // Check LOD change
    if (typeof ctx.getLodLevel !== 'function') {
      throw new ContractError('velocity-context-method', 'VelocityOverlay context getLodLevel() is required.');
    }
    const lod = ctx.getLodLevel();
    if (this.config.syncWithLOD && state.lastLod !== null && lod !== state.lastLod) {
      state.dirty = true;
      state.version++;
      state.ready = false;
      this._invalidateViewGeneration(key);
    }
    state.lastLod = lod;

    // A respawn epoch over (one particle lifetime): the table is refilled
    // from where the last one stopped, so every visible cell becomes a spawn
    // source in turn, unless it already holds every one. The table drawn
    // stays until the refill lands. A still picture (reduced motion) has no
    // epochs: it is drawn from the table that begins the visiting order, so
    // it is the same picture whenever it is drawn.
    if (
      !state.dirty && !state.building && state.ready && state.coversAll === false
    ) {
      if (ctx.reducedMotion === true) {
        if (state.tableStart !== 0) {
          state.spawnNext = 0;
          state.dirty = true;
        }
      } else if (
        Number.isFinite(ctx.time)
        && ctx.time - state.epochStartedAt >= this.config.lifetime
      ) {
        state.dirty = true;
      }
    }

    if (!state.dirty || state.building) return state;

    const scheduledVersion = state.version;
    const buildToken = {};
    state.building = true;
    state.buildToken = buildToken;

    const notifications = notices;
    const showNotif = !state.textureInfo;
    const notifId = showNotif ? notifications.loading('Preparing the velocity overlay', { category: 'render' }) : null;
    state.notificationId = notifId;

    const schedule = typeof requestIdleCallback === 'function'
      ? fn => requestIdleCallback(fn, { timeout: 100 })
      : fn => setTimeout(
          () => fn({ didTimeout: true, timeRemaining: () => 0 }),
          0
        );
    let build = null;

    const ownsBuild = () => (
      this._spawnByView.get(key) === state &&
      state.buildToken === buildToken
    );

    const settle = success => {
      if (ownsBuild()) {
        state.building = false;
        state.buildToken = null;
        state.dirty = !(success && state.version === scheduledVersion);
        state.ready = success && state.version === scheduledVersion;
      }

      let notificationFailure;
      try {
        // Disabling the overlay fences a failed build and dismisses its active
        // notification. Only publish a terminal transition while this exact
        // build still owns that notification; NotificationCenter deliberately
        // rejects updates for IDs evicted under pressure or manually dismissed.
        if (
          notifId !== null &&
          state.notificationId === notifId &&
          notifications.hasNotification(notifId)
        ) {
          if (success) {
            // The particles appearing say a quick build ended; with no
            // visible cell nothing appears, so that outcome is said even
            // when the build was too quick for its card to show.
            notifications.complete(
              notifId,
              state.tableSize > 0
                ? 'Velocity overlay ready'
                : 'Velocity overlay ready (no visible cells)',
              { announce: state.tableSize === 0 }
            );
          } else {
            notifications.fail(notifId, 'Velocity overlay unavailable');
          }
        }
      } catch (error) {
        notificationFailure = error instanceof Error
          ? error
          : Object.assign(new Error(
            'Velocity overlay terminal notification failed with a non-Error value.'
          ), { code: 'velocity-non-error-failure' });
      } finally {
        if (state.notificationId === notifId) {
          state.notificationId = null;
        }
        build = null;
      }
      if (notificationFailure !== undefined) {
        // Spawn/visibility publication is authoritative; optional UI delivery
        // must not roll a ready generation back or disable rendering.
        try {
          console.error(notificationFailure);
        } catch {
          // Optional diagnostics cannot replace the resource outcome.
        }
      }
    };

    const abortStaleBuild = () => {
      this._reportDerivedRetirementFailures(
        'velocity-spawn-table-retirement',
        this._releaseStagedSpawnTextures(build, state),
        `VelocityOverlay view "${key}" stale spawn-table cleanup was incomplete.`
      );
      if (ownsBuild()) {
        state.building = false;
        state.buildToken = null;
        state.dirty = true;
      }
      let notificationFailure;
      try {
        if (state.notificationId === notifId && notifId !== null) {
          notifications.dismiss(notifId);
        }
      } catch (error) {
        notificationFailure = error instanceof Error
          ? error
          : Object.assign(new Error(
              'Velocity overlay stale-build notification dismissal failed with a non-Error value.'
            ), { code: 'velocity-non-error-failure' });
      } finally {
        if (state.notificationId === notifId) {
          state.notificationId = null;
        }
        build = null;
      }
      if (notificationFailure !== undefined) {
        // Cancellation is already authoritative. A notification observer must
        // not escape its idle callback and become an uncaught page error.
        try {
          console.error(notificationFailure);
        } catch {
          // Optional diagnostics cannot reopen a fenced build.
        }
      }
    };

    const reportFailure = err => {
      this._reportDerivedRetirementFailures(
        'velocity-spawn-table-retirement',
        this._releaseStagedSpawnTextures(build, state),
        `VelocityOverlay view "${key}" failed spawn-table cleanup was incomplete.`
      );
      try {
        if (this._failureHandler !== null) {
          // The owner turns the overlay off, the one way that says which views
          // stop drawing it (`viewer.js` `settleVelocityRenderFailure`).
          try {
            this._failureHandler(err);
          } catch (observerError) {
            queueMicrotask(() => {
              throw observerError;
            });
          }
        } else {
          try {
            this.setEnabled(false);
          } catch (cleanupError) {
            try {
              console.error(
                Object.assign(new AggregateError(
                  [err, cleanupError],
                  'Velocity overlay preparation and shutdown both failed.'
                ), { code: 'velocity-preparation-shutdown' })
              );
            } catch {
              // Cleanup ownership is preserved by setEnabled(); diagnostics are
              // optional and must not prevent the build from settling below.
            }
          }
          notifications.error(
            `Velocity overlay preparation failed: ${sayFailure(err)}`,
            { ...failureDetails(err), category: 'render' }
          );
        }
      } finally {
        settle(false);
      }
    };

    const runBuildSlice = idleDeadline => {
      if (
        this._disposed ||
        this._contextLost ||
        this.enabled === false ||
        !ownsBuild() ||
        state.version !== scheduledVersion
      ) {
        abortStaleBuild();
        return;
      }

      try {
        if (build === null) {
          if (typeof ctx.getViewTransparency !== 'function') {
            throw new ContractError('velocity-context-method',
              'VelocityOverlay context getViewTransparency() is required.'
            );
          }
          const transparency = ctx.getViewTransparency();
          if (
            !(transparency instanceof Uint8Array) ||
            transparency.length !== cellCount
          ) {
            throw new ContractError('velocity-transparency',
              `VelocityOverlay transparency for view "${key}" must contain exactly one Uint8 value per field cell.`
            );
          }

          if (typeof ctx.getLodMembership !== 'function') {
            throw new ContractError('velocity-context-method',
              'VelocityOverlay context getLodMembership() is required.'
            );
          }
          const lodMembership =
            this.config.syncWithLOD ? ctx.getLodMembership() : null;
          // A refill of the table published for these inputs (an epoch's).
          const reseed = state.ready && state.generation === scheduledVersion;
          build = this._createSpawnTableBuild(
            transparency,
            cellCount,
            lodMembership,
            state.placement ?? null,
            reseed ? state.spawnNext : 0,
            reseed
          );
        }

        if (!this._advanceSpawnTableBuild(build, idleDeadline)) {
          schedule(runBuildSlice);
          return;
        }

        const table = this._finishSpawnTableBuild(build);
        if (table.length <= 0) {
          const previousTextureInfo = state.textureInfo;
          const previousVisibilityTextureInfo =
            state.visibilityTextureInfo;
          state.tableSize = 0;
          state.textureInfo = null;
          state.visibilityTextureInfo = null;
          state.generation = scheduledVersion;
          state.cellCount = cellCount;
          state.ready = true;
          state.coversAll = true;

          let retirementFailures = null;
          if (previousTextureInfo?.texture) {
            try {
              this._queueDerivedTextureDelete(
                previousTextureInfo,
                4
              );
            } catch (error) {
              retirementFailures = appendFailure(
                retirementFailures,
                error
              );
            }
          }
          if (previousVisibilityTextureInfo?.texture) {
            try {
              this._queueDerivedTextureDelete(
                previousVisibilityTextureInfo,
                1
              );
            } catch (error) {
              retirementFailures = appendFailure(
                retirementFailures,
                error
              );
            }
          }
          const deletionFailures =
            this._flushPendingDerivedTextureDeletes();
          if (deletionFailures !== null) {
            for (const error of deletionFailures) {
              retirementFailures = appendFailure(
                retirementFailures,
                error
              );
            }
          }
          this._reportDerivedRetirementFailures(
            'velocity-particle-retirement',
            retirementFailures,
            `VelocityOverlay view "${key}" empty-generation retirement was incomplete.`
          );
        } else {
          // A view's tables keep their storage across rebuilds: rows are
          // rewritten in place (no allocation, no GPU round trip), and only a
          // new shape -- the first build, another cell count or level of
          // detail -- allocates. The table texture is shaped for the build's
          // capacity, so a refill with fewer visible cells keeps it too. New
          // storage is allocated in one slice and published in the next, and
          // checked once the GPU has run it and every frame
          // (`_checkWritesLater`): a read now waits for every frame queued
          // before it (28_decisions_rendering_layers.md).
          const previousTextureInfo = state.textureInfo;
          const previousVisibilityTextureInfo =
            state.visibilityTextureInfo;
          if (build.staged === null) {
            // A refill keeps the visibility texture: its inputs are the same.
            const visibilityFits = build.reseed || packedTextureFits(
              this.gl, previousVisibilityTextureInfo, cellCount, 1
            );
            const tableFits = packedTextureFits(
              this.gl, previousTextureInfo, build.table.length, 1
            );
            build.staged = {
              visibilityTextureInfo: visibilityFits ? previousVisibilityTextureInfo : null,
              textureInfo: tableFits ? previousTextureInfo : null,
            };
            if (!visibilityFits || !tableFits) {
              try {
                if (!visibilityFits) {
                  build.staged.visibilityTextureInfo =
                    createOrUpdatePackedVisibilityTexture(this.gl, {
                      texture: null,
                      data: build.transparency,
                      itemCount: cellCount,
                    });
                }
                if (!tableFits) {
                  build.staged.textureInfo = createOrUpdatePackedUintTexture(this.gl, {
                    texture: null,
                    data: table,
                    itemCount: table.length,
                    capacity: build.table.length,
                  });
                }
              } catch (error) {
                this._discardStagedSpawnTextures(build, state, key, error);
              }
              schedule(runBuildSlice);
              return;
            }
          } else {
            this._checkWritesLater(`The particle spawn table of view "${key}"`);
          }
          // Storage that already had the shape takes its rows now, as the
          // generation is published.
          const visibilityTextureInfo =
            build.reseed
              ? previousVisibilityTextureInfo
              : build.staged.visibilityTextureInfo === previousVisibilityTextureInfo
              ? createOrUpdatePackedVisibilityTexture(this.gl, {
                texture: previousVisibilityTextureInfo,
                data: build.transparency,
                itemCount: cellCount,
              })
              : build.staged.visibilityTextureInfo;
          const textureInfo =
            build.staged.textureInfo === previousTextureInfo
              ? createOrUpdatePackedUintTexture(this.gl, {
                texture: previousTextureInfo,
                data: table,
                itemCount: table.length,
                capacity: build.table.length,
              })
              : build.staged.textureInfo;
          build.staged = null;

          state.textureInfo = textureInfo;
          state.visibilityTextureInfo = visibilityTextureInfo;
          state.tableSize = table.length;
          state.generation = scheduledVersion;
          state.cellCount = cellCount;
          state.ready = true;
          state.spawnNext = build.position;
          state.coversAll = build.coversAll;
          state.epochStartedAt = ctx.time;
          state.tableStart = build.start;
          state.tableEpoch += 1;

          let retirementFailures = null;
          if (
            previousTextureInfo?.texture &&
            previousTextureInfo !== textureInfo
          ) {
            try {
              this._queueDerivedTextureDelete(
                previousTextureInfo,
                4
              );
            } catch (error) {
              retirementFailures = appendFailure(
                retirementFailures,
                error
              );
            }
          }
          if (
            previousVisibilityTextureInfo?.texture &&
            previousVisibilityTextureInfo !== visibilityTextureInfo
          ) {
            try {
              this._queueDerivedTextureDelete(
                previousVisibilityTextureInfo,
                1
              );
            } catch (error) {
              retirementFailures = appendFailure(
                retirementFailures,
                error
              );
            }
          }
          const deletionFailures =
            this._flushPendingDerivedTextureDeletes();
          if (deletionFailures !== null) {
            for (const error of deletionFailures) {
              retirementFailures = appendFailure(
                retirementFailures,
                error
              );
            }
          }
          this._reportDerivedRetirementFailures(
            'velocity-particle-retirement',
            retirementFailures,
            `VelocityOverlay view "${key}" replaced-generation retirement was incomplete.`
          );
        }
      } catch (err) {
        reportFailure(err);
        return;
      }
      settle(true);
    };

    try {
      schedule(runBuildSlice);
    } catch (error) {
      reportFailure(error);
    }

    return state;
  }
}
