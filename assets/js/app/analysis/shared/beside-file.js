/**
 * The library file made of what lies beside the open dataset in the folder
 * it was opened from: what an option whose null is `beside` reads
 * (`option-schema.js` `automatic`). Of the kinds of file the library has,
 * one lies there: the droplets of a capture, in Cell Ranger's own folder.
 *
 * It is read when it is first asked for, once for every form, price and run
 * that waits for it, and kept as a person's own file is, under its digest.
 * One the person removed from this browser is read again here; one this
 * browser's storage gives no answer about, by the store (`store.js`).
 */

import { LIBRARY_REFUSALS, LibraryRefused } from '../../../data/library/library-refused.js';
import { describeLibraryFile, openOwnLibraryFiles } from '../../../data/library/store.js';
import { createListenerSet } from '../../../utils/listener-set.js';
import { SharedWork } from '../../../utils/abort.js';

/** By kind of library file, the files of this computer it is made of, of the open dataset's adapter; null where there are none. */
const BESIDE = Object.freeze({ droplets: adapter => adapter?.rawDroplets ?? null });

/**
 * What lies beside the open dataset an option of a kind reads: the same one each time it is asked for.
 *
 * @param {Object|null} adapter
 * @param {string} kind - `LIBRARY_KINDS`
 * @returns {import('../../../data/library/kinds.js').OwnPart|null}
 */
export const fileBeside = (adapter, kind) => BESIDE[kind]?.(adapter) ?? null;

/** By what is read, its reading: under way, or what it came to. @type {WeakMap<Object, {work: SharedWork, heard: ReturnType<typeof createListenerSet>}>} */
const readings = new WeakMap();

/** Whether what a reading came to is still in this browser: a person may have removed it. */
async function isKept(value, kind, environment) {
  try {
    await describeLibraryFile(value, { kind, environment });
    return true;
  } catch (error) {
    if (error instanceof LibraryRefused && error.code === LIBRARY_REFUSALS.fileMissing) return false;
    throw error;
  }
}

/**
 * The full name of the library file made of what lies beside, read now where it was not.
 *
 * @param {import('../../../data/library/kinds.js').OwnPart} file - `fileBeside`'s
 * @param {{kind: string, signal?: AbortSignal|null, onProgress?: ((done: number) => void)|null, environment?: Object}} ask -
 *   `onProgress`: told the part read so far, 0 to 1
 * @returns {Promise<import('../../../data/library/library-value.js').OwnFileValue>}
 */
export async function readBeside(file, { kind, signal = null, onProgress = null, environment = globalThis }) {
  let reading = readings.get(file);
  // One that cannot be read is refused alike each time; one the person removed from this browser is read again.
  if (reading !== undefined && reading.work.settled && !await reading.work.promise.then(({ value }) => isKept(value, kind, environment), () => true)) reading = undefined;
  if (reading === undefined || reading.work.abandoned) {
    const heard = createListenerSet('the reading of a file beside the dataset');
    reading = { heard, work: new SharedWork(working => openOwnLibraryFiles([file], { kind, signal: working, onProgress: done => heard.notify(done), environment })) };
    readings.set(file, reading);
  }
  const stop = onProgress === null ? null : reading.heard.add(onProgress);
  try {
    return (await reading.work.join(signal)).value;
  } finally {
    stop?.();
  }
}
