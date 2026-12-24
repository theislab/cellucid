/**
 * A JSON file that is one long list of records (GeoJSON's `features`), read
 * a record at a time: a slide's segmented cells are hundreds of megabytes
 * of it, more than an engine makes one string of.
 *
 * @module formats/text/json-items
 */

import { allocateTypedArray } from '../../utils/large-arrays.js';
import { textPieces } from './lines.js';

const [QUOTE, ESCAPE, OPEN_RECORD, CLOSE_RECORD, OPEN_LIST, CLOSE_LIST] = Array.from('"\\{}[]', letter => letter.charCodeAt(0));

/** Several runs of bytes as one. */
function joined(parts) {
  if (parts.length === 1) return parts[0];
  const all = allocateTypedArray(Uint8Array, parts.reduce((sum, part) => sum + part.length, 0), 'A record of a JSON file');
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/**
 * Each record that lies in a list of the file's one record, parsed by
 * itself, in order. A file that is no such JSON, or ends early, throws a
 * `SyntaxError`, as `JSON.parse` does.
 *
 * @param {{size: number, read: Function}} reader
 * @param {(item: Record<string, any>) => void} onItem
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} [options]
 */
export async function forEachJsonItem(reader, onItem, { signal = null, activity = null } = {}) {
  const decoder = new TextDecoder();
  /** What is open around the byte read: records and lists. */
  const open = [];
  let inText = false;
  let escaped = false;
  let seen = false;
  /** The parts of the record being read that earlier pieces held; null between records. */
  let parts = null;
  for await (const bytes of await textPieces(reader, { signal, activity })) {
    let start = 0;
    for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i];
      if (inText) {
        if (escaped) escaped = false;
        else if (byte === ESCAPE) escaped = true;
        else if (byte === QUOTE) inText = false;
      } else if (byte === QUOTE) {
        inText = true;
      } else if (byte === OPEN_RECORD || byte === OPEN_LIST) {
        if (byte === OPEN_RECORD && open.length === 2 && open[0] === OPEN_RECORD && open[1] === OPEN_LIST) {
          start = i;
          parts = [];
        }
        if (seen && open.length === 0) throw new SyntaxError('More than one value.');
        seen = true;
        open.push(byte);
      } else if (byte === CLOSE_RECORD || byte === CLOSE_LIST) {
        if (open.pop() !== (byte === CLOSE_RECORD ? OPEN_RECORD : OPEN_LIST)) throw new SyntaxError('What closes was not open.');
        if (parts !== null && open.length === 2) {
          onItem(JSON.parse(decoder.decode(joined([...parts, bytes.subarray(start, i + 1)]))));
          parts = null;
        }
      }
    }
    if (parts !== null) parts.push(bytes.slice(start));
  }
  if (!seen || open.length > 0) throw new SyntaxError('The file ends early.');
}
