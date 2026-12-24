/**
 * @fileoverview The GPU stores of the next cells shown, made and filled
 * before the cells are published, and the order their map is drawn in, so the
 * page is held for neither.
 *
 * An allocation's refusal is only told by an answer that waits until the GPU
 * has done it and every command before it. So the GPU is first let finish the
 * work queued so far (startup's programs, the frames drawn), then the stores
 * are asked for, and the answer is read once the GPU has made them, each wait
 * between tasks. The positions are then sent a part a task. The publication
 * that follows adopts the stores and reads nothing back, and a dataset the
 * device cannot hold is refused while the one shown still stands.
 *
 * The order is made in a worker meanwhile (`viewer.prepareDrawOrder`), and the
 * publication waits for it: a map shown before it would change when it came.
 *
 * Every change of the cells shown goes through it: a dataset opened
 * (`reload.js`) and the benchmark's generated cells
 * (`../ui/modules/benchmark/benchmark-controls.js`). A change that stops here
 * lets go of the stores it made; one that resolves is published in the same task.
 *
 * @module app/dataset/stores-ahead
 */

import { untilGraphicsBack } from '../../rendering/graphics-return.js';
import { awaitWithSignal } from '../../utils/abort.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { DEFAULT_CELL_PRIORITY } from '../../data/cell-priority.js';

/** Milliseconds of one task that sends positions, a scheduling choice: a frame and an input fit between two. */
const SEND_SLICE_MS = 8;

/**
 * Make the stores the cells at `positions` are published into, and fill them;
 * resolves in a task in which they can be published. The graphics may be reset
 * at any of the waits, so each step begins with them here.
 *
 * @param {{
 *   whenGpuIdle: () => Promise<void>,
 *   prepareDrawOrder: (positions: Float32Array, dimension: number, priority: Readonly<{seed: number|null, originals: Uint32Array|null}>) => Promise<void>,
 *   prepareDataStores: (cells: number, dimension: number) => void,
 *   settlePreparedDataStores: () => void,
 *   fillPreparedDataStores: (positions: Float32Array, deadline: number) => boolean,
 *   releasePreparedDataStores: () => void,
 * }} viewer
 * @param {{positions: Float32Array, dimension: number, priority?: Readonly<{seed: number|null, originals: Uint32Array|null}>}} cells -
 *   `dimension` 0 (no layout), or positions that are not whole cells: nothing is made, the
 *   publication itself answers for them. `priority`: the cells' (`data/cell-priority.js`).
 * @param {{
 *   signal: AbortSignal, assertCurrent: () => void,
 *   step?: (text: string) => void, onAllocating?: () => void,
 * }} change - The change they are for: its signal, its own check that no newer
 *   one replaced it, how it names a wait, and what it notes as the cells begin to be shown.
 * @returns {Promise<void>}
 */
export async function makeStoresAhead(viewer, { positions, dimension, priority = DEFAULT_CELL_PRIORITY }, { signal, assertCurrent, step = () => {}, onAllocating = () => {} }) {
  const untilNext = async (/** @type {Promise<void>} */ wait) => {
    await wait;
    await untilGraphicsBack(signal);
    assertCurrent();
  };
  const cells = dimension === 0 ? 0 : positions.length / dimension;
  const none = !Number.isSafeInteger(cells) || cells === 0;
  const ordered = none ? Promise.resolve() : viewer.prepareDrawOrder(positions, dimension, priority);
  step('Waiting for the GPU to finish the frames already queued');
  await untilGraphicsBack(signal);
  await untilNext(viewer.whenGpuIdle());
  if (none) return;
  step('Allocating the GPU memory for the cells');
  onAllocating();
  viewer.prepareDataStores(cells, dimension);
  try {
    await untilNext(viewer.whenGpuIdle());
    viewer.settlePreparedDataStores();
    step('Sending the cells to the GPU');
    while (viewer.fillPreparedDataStores(positions, performance.now() + SEND_SLICE_MS)) await untilNext(yieldToMacrotask());
    step('Putting the cells in the order they are drawn in');
    await untilNext(awaitWithSignal(ordered, signal));
    // The publication runs in a task of its own.
    await untilNext(yieldToMacrotask());
  } catch (error) {
    try {
      viewer.releasePreparedDataStores();
    } catch (releaseError) {
      throw new AggregateError([error, releaseError], 'The change of the cells shown stopped, and the GPU stores made for it could not be released.');
    }
    throw error;
  }
}
