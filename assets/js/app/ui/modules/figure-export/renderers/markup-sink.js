/**
 * @fileoverview Where the figure-export worker writes the markup of a vector
 * SVG's cells and edges: Blob parts, never one string.
 *
 * Each element is encoded straight into one reused buffer of
 * `MARKUP_BUFFER_BYTES`, and every full buffer is copied into a Blob part, so
 * the worker's memory is the Blob store the file needs plus one buffer, and
 * no markup is too long for a string (a browser refuses one of half a
 * billion characters). The bytes are those of the whole markup encoded at
 * once.
 *
 * @module ui/modules/figure-export/renderers/markup-sink
 */

/** Bytes of markup encoded before they are copied into a Blob part. */
const MARKUP_BUFFER_BYTES = 1024 * 1024;

/**
 * @returns {{write: (text: string) => void, finish: () => Blob}} `write` one short piece of markup after
 *   another; `finish` gives them all, in order
 */
export function createMarkupSink() {
  const encoder = new TextEncoder();
  const buffer = new Uint8Array(MARKUP_BUFFER_BYTES);
  const parts = [];
  let used = 0;
  const flush = () => {
    if (used === 0) return;
    // The Blob copies the bytes; the buffer is reused.
    parts.push(new Blob([buffer.subarray(0, used)]));
    used = 0;
  };
  return {
    write(text) {
      // UTF-8 takes at most three bytes per UTF-16 unit.
      if (text.length * 3 > buffer.length - used) flush();
      if (text.length * 3 > buffer.length) {
        parts.push(new Blob([encoder.encode(text)]));
        return;
      }
      used += encoder.encodeInto(text, buffer.subarray(used)).written;
    },
    finish() {
      flush();
      return new Blob(parts);
    },
  };
}
