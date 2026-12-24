/**
 * @fileoverview Add facts from a table: the bytes of what is given, a file as
 * it is or compressed (GEO's are `.csv.gz`), or text pasted.
 *
 * A table of expression may be of any size and be dropped as well, so a
 * file's start is read by itself, and the rest only once that shows a table
 * of facts.
 *
 * @module ui/modules/from-table-files
 */

import { compressionOf } from '../../../formats/rds/stream.js';
import { textPieces } from '../../../formats/text/lines.js';
import { tableOfText, textOfBytes } from '../../../formats/text/table-text.js';
import { blobReader } from '../../../formats/zarr/stores/mapped.js';

/** What a file's first part must show for the rest to be read: whether a column names a category, or the cells. */
const HEAD_BYTES = 1 << 18;

const isCompressed = async blob => compressionOf(new Uint8Array(await blob.slice(0, 8).arrayBuffer())) !== 'none';

/** The first `most` bytes of a file, decompressed. */
async function startOf(blob, most) {
  if (!await isCompressed(blob)) return new Uint8Array(await blob.slice(0, most).arrayBuffer());
  const pieces = [];
  let length = 0;
  for await (const piece of await textPieces(blobReader(blob), { head: true })) {
    pieces.push(piece.slice());
    length += piece.length;
    if (length >= most) break;
  }
  return new Uint8Array(await new Blob(pieces).slice(0, most).arrayBuffer());
}

/** A file's first rows, and what parts their fields. */
export async function headOfTable(blob) {
  const bytes = await startOf(blob, HEAD_BYTES);
  // Whole lines: a letter cut in two would pass for another encoding.
  return tableOfText(textOfBytes(bytes.length < HEAD_BYTES ? bytes : bytes.subarray(0, bytes.lastIndexOf(0x0a) + 1 || bytes.length)));
}

/** A small table, read whole. */
export const wholeTable = async blob => tableOfText(textOfBytes(await startOf(blob, Infinity)));

/**
 * The table as the reader of cells' tables takes it: UTF-8, whose first
 * line is its header. Any other is written so.
 */
export async function plainTable(blob) {
  if (await isCompressed(blob)) return blob;
  const head = await startOf(blob, 1 << 16);
  let start = null;
  try {
    // Streamed: the last letter may be cut.
    start = new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
  } catch { /* another encoding */ }
  if (start !== null && !/^sep=/i.test(start)) return blob;
  return new Blob([textOfBytes(new Uint8Array(await blob.arrayBuffer())).replace(/^\uFEFF?sep=.\r?\n/i, '')]);
}
