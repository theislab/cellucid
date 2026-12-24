/**
 * The session's own storage step (`app/history/value-parts.js`, as the
 * session file and the autosave keep a history value): the value's skeleton
 * as JSON text, each typed array as its bytes, joined again and checked
 * against the hash the history keeps the value by.
 */
import assert from 'node:assert/strict';

import { joinValue, parseArrayDigest, splitValue } from '../../assets/js/app/history/value-parts.js';
import { hashValue } from '../../assets/js/app/history/value-pool.js';

export async function throughSession(value) {
  const hash = await hashValue(value);
  const arrays = new Map();
  const text = JSON.stringify(await splitValue(value, arrays));
  const restored = joinValue(JSON.parse(text), digest => {
    const { type } = parseArrayDigest(digest);
    const array = arrays.get(digest);
    return new type(new Uint8Array(array.buffer, array.byteOffset, array.byteLength).slice().buffer);
  });
  assert.equal(await hashValue(restored), hash, 'what is read back is the value saved');
  return restored;
}
