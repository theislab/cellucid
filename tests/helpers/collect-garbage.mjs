/**
 * A full collection on demand, for a test of what is held and what is not.
 *
 * That something was let go is asked with `letGo`, never by one look after
 * one collection: V8 compiles a function that ran often beside the thread,
 * and that compile holds the objects the function saw until it is done. What
 * the code under test holds is held however often it is asked.
 *
 * @module tests/helpers/collect-garbage
 */
import v8 from 'node:v8';
import vm from 'node:vm';

import { until } from './until.mjs';

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');

/** A collection now, amid what is under way. It sweeps ArrayBuffers before it returns. */
export function collectGarbage() {
  gc({ type: 'major', execution: 'sync', flavor: 'last-resort' });
}

/**
 * A collection from a turn of its own: nothing of the code under way is on
 * the stack, and what a `WeakRef` was made for or asked for is held no longer.
 */
export async function collected() {
  await new Promise(resolve => { setImmediate(resolve); });
  collectGarbage();
}

/**
 * Resolves once nothing holds what `refs` refer to; fails the test where
 * something still does.
 *
 * @param {ReadonlyArray<WeakRef<object>>} refs
 * @param {string} what - What is to be let go, for the failure message
 */
export async function letGo(refs, what) {
  await until(async () => {
    await collected();
    return refs.every(ref => ref.deref() === undefined);
  }, `let go of ${what}`);
}
