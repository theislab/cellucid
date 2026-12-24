/**
 * The gang's side of a stream a test fills itself: what a writer of the
 * stream (`numerics/engine/handoff.js` `openStreamWriter`, as `fillStream`
 * and the computed store's `streamSpill` make one) posts is placed in one
 * array a traversal, and each block is said landed once it is whole, as
 * every member a block is delivered to says it. A writer posts no more
 * than `STREAM_WINDOW` blocks that have not landed, so a stand-in that
 * never says so waits for ever. Every block has a slot of its own, so the
 * gang's release is never waited for.
 *
 * Plain JavaScript with no import: Node's contract tests import it, and a
 * page's worker imports it from the test server.
 *
 * @module tests/helpers/stream-reading
 */

/**
 * A wire for `traversals` traversals of a stream of rows (`head` and
 * `rows` its parts), every block of them in a slot of its own, and what
 * reads it: `post(message)` takes each message its writer posts, saying
 * each whole block landed through `landed(block)`; `read` holds each
 * traversal's rows.
 *
 * @param {{id: string, rows: number, row: number, blockRows: number, traversals?: number, Type?: Float32ArrayConstructor|Float64ArrayConstructor|Int32ArrayConstructor, head?: string, part?: string, landed: (block: number) => void}} stream
 * @returns {{wire: Object, post: (message: {block: number, whole?: boolean, offset?: number, values?: ArrayLike<number>}) => void, read: ArrayLike<number>[]}}
 */
export function readsStream({ id, rows, row, blockRows, traversals = 1, Type = Float32Array, head = 'RHead', part = 'RRows', landed }) {
  const blocks = Math.ceil(rows / blockRows);
  const type = { Float32Array: 'f32', Float64Array: 'f64', Int32Array: 'i32' }[Type.name];
  const wire = {
    id, name: part.slice(0, 1), slots: Math.max(1, blocks * traversals), blocks: blocks * traversals, head, to: 1, shares: null, form: null,
    parts: { [head]: { type: 'i32', length: 4 }, [part]: { type, length: blockRows * row } },
  };
  const read = Array.from({ length: traversals }, () => new Type(rows * row));
  const post = message => {
    if (message.whole === true) landed(message.block);
    else read[Math.floor(message.block / blocks)].set(message.values, (message.block % blocks) * blockRows * row + message.offset);
  };
  return { wire, post, read };
}
