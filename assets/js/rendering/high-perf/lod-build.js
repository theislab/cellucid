/**
 * What the build of a spatial tree with its levels of detail costs the page's
 * JS heap, and the refusal of one this tab cannot finish.
 *
 * @module rendering/high-perf/lod-build
 */

import { formatBytes, formatCountOf } from '../../utils/format-units.js';
import { upperFirst } from '../../utils/text-case.js';

/**
 * JS heap the level-of-detail build adds per point, over and above what the
 * loaded dataset already occupies, and the transient peak it reaches on top of
 * that.
 *
 * The retained term is the settled heap with the LOD index built less the one
 * without it, fitted from a curve of point counts measured on Chromium
 * (27_decisions_memory_model.md). The transient term is the scratch that is
 * live simultaneously during the build and enumerable from the code: three
 * `Uint32Array(pointCount)` in the ordering pass (12 B: the points by
 * priority, each one's draw unit and the draw order, `draw-order.js`), the leaves and the geometric child chain
 * `buildNode` (`high-perf/spatial-tree.js`) holds (~8.6 B), and a margin of
 * 16 B a point (stores are gathered on the GPU, so no packing scratch of that
 * size exists).
 *
 * A build that fits its settled size but not its peak is the worst outcome
 * available: the engine neither completes nor throws, it collects a multi-GiB
 * heap indefinitely. The peak is therefore what is admitted against, not the
 * settled size.
 */
const LOD_BUILD_RETAINED_HEAP_BYTES_PER_POINT = 27.9;
const LOD_BUILD_TRANSIENT_HEAP_BYTES_PER_POINT = 36.6;
const LOD_BUILD_HEAP_FIXED_BYTES = 4 * 1024 * 1024;

/**
 * JS objects a level-of-detail build run in the tree worker adds to this
 * thread: only the decoded tree's nodes, about one per thousand points. The
 * rest of what comes back (the draw order, the leaves' ids) are typed arrays,
 * whose bytes live outside the JS heap and are not what `jsHeapSizeLimit`
 * bounds (Chromium accepts `ArrayBuffer`s far beyond that limit); the build's
 * scratch is the worker's. Measured in V8 per point after a collection and
 * rounded up (27_decisions_memory_model.md).
 */
const LOD_WORKER_RESULT_HEAP_BYTES_PER_POINT = 2;

/**
 * Peak JS heap a level-of-detail build adds to this thread for `pointCount`
 * points: the whole build when it runs here, the decoded result when it runs
 * in the tree worker.
 */
function projectLodBuildHeapBytes(pointCount, inWorker = false) {
  const perPoint = inWorker
    ? LOD_WORKER_RESULT_HEAP_BYTES_PER_POINT
    : LOD_BUILD_RETAINED_HEAP_BYTES_PER_POINT + LOD_BUILD_TRANSIENT_HEAP_BYTES_PER_POINT;
  return Math.ceil(pointCount * perPoint + LOD_BUILD_HEAP_FIXED_BYTES);
}

/**
 * Refuse a level-of-detail build this tab's heap cannot finish.
 *
 * The texture ceiling above is checked the same way and for the same reason,
 * but it is not the ceiling that bites first: a device reports
 * `MAX_TEXTURE_SIZE` and the renderer can compare against it, whereas the JS
 * heap gives no error at all when it is exceeded during a build. The engine
 * simply mark-compacts a multi-GiB heap for as long as the tab is open --
 * alive, busy, no exception, no console message, nothing ever returned. An
 * unbounded hang is worse than either a clean render or a stated refusal, so
 * the count is admitted before the first allocation instead.
 *
 * The check is skipped where the engine publishes no heap limit. Only
 * Chromium exposes `performance.memory`; WebKit completes the build that
 * Chromium hangs on, and Firefox refuses it through `requireCleanWebGLState`
 * with a real WebGL error, so neither needs a projection and neither may be
 * given a fabricated limit.
 *
 * @param {number} pointCount Points the candidate index will cover.
 * @param {string} label Owner named in the refusal.
 */
export function requireLodBuildHeapHeadroom(pointCount, label, { inWorker = false } = {}) {
  if (!Number.isFinite(pointCount) || pointCount <= 0) return;
  const memory =
    typeof performance !== 'undefined' && performance !== null
      ? performance.memory
      : null;
  if (memory === null || typeof memory !== 'object') return;
  const limitBytes = memory.jsHeapSizeLimit;
  const usedBytes = memory.usedJSHeapSize;
  if (
    !Number.isFinite(limitBytes) ||
    !Number.isFinite(usedBytes) ||
    limitBytes <= 0 ||
    usedBytes < 0
  ) {
    return;
  }
  const projectedBytes = projectLodBuildHeapBytes(pointCount, inWorker);
  if (usedBytes + projectedBytes <= limitBytes) return;
  const affordableBytes =
    limitBytes - usedBytes - LOD_BUILD_HEAP_FIXED_BYTES;
  const affordablePoints = Math.max(
    0,
    Math.floor(
      affordableBytes / (
        inWorker
          ? LOD_WORKER_RESULT_HEAP_BYTES_PER_POINT
          : LOD_BUILD_RETAINED_HEAP_BYTES_PER_POINT + LOD_BUILD_TRANSIENT_HEAP_BYTES_PER_POINT
      )
    )
  );
  throw Object.assign(new RangeError(
    `${upperFirst(label)} cannot build a level-of-detail index for ` +
    `${formatCountOf(pointCount, 'cell')} on this device: the build peaks at ` +
    `about ${formatBytes(projectedBytes)} of JavaScript heap on top ` +
    `of the ${formatBytes(usedBytes)} already in use, and this ` +
    `browser caps the tab at ${formatBytes(limitBytes)}. Turn off ` +
    'Level of detail (LOD) and Frustum culling to draw this dataset at ' +
    `full detail, or open at most ` +
    `${formatCountOf(affordablePoints, 'cell')}.`
  ), { code: 'render-lod-build-memory' });
}
