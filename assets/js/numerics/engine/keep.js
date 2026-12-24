/**
 * @fileoverview How a run's units take room for the entries they keep of a
 * stream (`../program.js` `keptOf`): one after another from the start of the
 * room, never given back while the run lasts.
 *
 * In one thread the room is the whole buffer, and on handed-over buffers
 * each member's own parts of it: what is taken is a number of its own. On
 * shared memory the members take from one buffer, so it is a word of the
 * gang's control block (`control.js` `takeRoom`).
 *
 * @module numerics/engine/keep
 */

import { keepOf } from '../program.js';

/**
 * What a unit is handed as `c.keep` (`../program.js` `UnitContext`), or null
 * for a run that keeps nothing.
 *
 * @param {Readonly<Record<string, Readonly<import('../program.js').BufferSpec>>>} specs
 * @param {Record<string, any>} v - This worker's buffers (`layout.js` `viewsOf`)
 * @param {import('./control.js').Control|null} [control] - The gang's control block, on shared memory
 * @param {((first: number, count: number) => void)|null} [onTaken] - Told what is taken, by a run that checks what its units write
 * @returns {((count: number) => number)|null}
 */
export function keepIn(specs, v, control = null, onTaken = null) {
  const spec = keepOf(specs);
  if (spec === null) return null;
  const { length } = v[spec.name];
  if (control !== null) return count => control.takeRoom(count, length);
  let taken = 0;
  return count => {
    if (taken + count > length) return -1;
    const first = taken;
    taken += count;
    onTaken?.(first, count);
    return first;
  };
}
