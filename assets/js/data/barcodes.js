/**
 * The barcodes in the names of cells and droplets: a droplet's name is a run
 * of the letters A, C, G and T, which the kit gave it, and what a pipeline
 * wrote around it (`AAACCTGAGAAACCAT-1`, `S3_AAACCTGAGAAACCAT-1-0`). The run
 * is what the names of a dataset's cells and those of the file of all its
 * droplets share whatever a pipeline did to either, so it tells which file is
 * a sample's own (`library/droplets.js`).
 *
 * @module data/barcodes
 */

/** The shortest run that is a barcode: the kits' own have 14 letters or more, and no word a person writes has as many. */
const BARCODE_LETTERS = 14;

/** The letters a code holds, and how many the longer barcodes have: one of the droplet's and one of the probes a sample was given. */
const CODE_LETTERS = 16;
const LONG_LETTERS = 24;

/** An odd number of evenly spread bits: the first letters of a longer barcode times it change its whole code. */
const SPREAD = 0x9e3779b1;

/** The code of a name with no barcode in it: sixteen T, which no kit has as a barcode. */
export const NO_BARCODE = 0xffffffff;

/** Two bits a letter, by its character code; 4 for any other. */
const LETTER = new Uint8Array(128).fill(4);
[...'ACGT'].forEach((letter, bits) => { LETTER[letter.charCodeAt(0)] = bits; });

/**
 * Where the barcode of a name starts and ends and its code: two bits a
 * letter of its last sixteen, so a barcode of the usual sixteen is its code
 * and no other's, and one of twenty-four is told by its first eight too,
 * which are the droplet's (its last eight are its sample's, alike in every
 * cell). The longest run of a name of several, the first of those
 * alike.
 *
 * @param {string} name
 * @returns {{code: number, start: number, end: number}} `code`: `NO_BARCODE` where the name holds none
 */
export function barcodeOf(name) {
  const found = { code: NO_BARCODE, start: 0, end: 0 };
  let start = 0;
  let code = 0;
  for (let at = 0; at <= name.length; at++) {
    const bits = at < name.length ? LETTER[name.charCodeAt(at)] ?? 4 : 4;
    if (bits < 4) {
      code = ((code << 2) | bits) >>> 0;
      continue;
    }
    if (at - start >= BARCODE_LETTERS && at - start > found.end - found.start) Object.assign(found, { code, start, end: at });
    start = at + 1;
    code = 0;
  }
  if (found.end - found.start >= LONG_LETTERS) {
    let before = 0;
    for (let at = found.end - LONG_LETTERS; at < found.end - CODE_LETTERS; at++) before = (before << 2) | LETTER[name.charCodeAt(at)];
    found.code = (found.code ^ Math.imul(before, SPREAD)) >>> 0;
  }
  return found;
}
