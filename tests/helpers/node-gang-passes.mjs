/**
 * How a gang member thread (`node-gang-worker.mjs`,
 * `node-gang-watched-worker.mjs`) is passed what a peer posts it, by the
 * thread that started the gang (`node-gang.mjs`), and posts its own messages
 * to that thread.
 *
 * Of each piece of an input it is passed (`feed`, or `held`: a window's), it
 * says it has landed (`{ landed: true }`), and the gang's thread then counts
 * the piece no longer in flight (`fedInFlight`). What the member posts as it
 * takes the piece is posted after that: among it is the `took` that lets the
 * piece's sender send another, and the gang's thread, which passes that on,
 * must have counted this piece landed first, or it would count the next one
 * beside it, one piece more than is ever under way.
 */
import { parentPort } from 'node:worker_threads';

import { deliverToMember } from '../../assets/js/numerics/engine/member.js';

/** A piece of an input: fed down the gang, or of a window held by rows. */
const isInputPiece = message => message?.values !== undefined && (message.feed !== undefined || message.held !== undefined);

/**
 * @param {{stallMs?: number}} [options] - `stallMs`: the thread stalls that long after it takes each piece of an input,
 *   before it says so: a thread the machine runs late, which a test makes so at every piece
 * @returns {{post: (message: Object, transfer?: Transferable[]) => void, deliver: (pass: {run: number, from: number, message: Object}) => void}}
 *   `post`: posts a message of the member's to the gang's thread; `deliver`: gives the member a message passed to it
 */
export function memberPasses({ stallMs = 0 } = {}) {
  /** What the member posts while it takes a piece of an input, posted once the piece is said landed. @type {Array<[Object, Transferable[]]>|null} */
  let taking = null;
  const stall = stallMs > 0 ? new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)) : null;
  return {
    post(message, transfer = []) {
      if (taking === null) parentPort.postMessage(message, transfer);
      else taking.push([message, transfer]);
    },
    deliver({ run, from, message }) {
      if (!isInputPiece(message)) {
        deliverToMember(run, from, message);
        return;
      }
      taking = [];
      try {
        deliverToMember(run, from, message);
      } finally {
        const posted = taking;
        taking = null;
        if (stall !== null) Atomics.wait(stall, 0, 0, stallMs);
        // Copied (or passed on) by now: landed before anything the member said as it took it.
        parentPort.postMessage({ landed: true });
        for (const [each, transfer] of posted) parentPort.postMessage(each, transfer);
      }
    },
  };
}
