/**
 * @fileoverview The form a run keeps the entries of a stream in
 * (`numerics/program.js` `keptOf`), to read them again without asking for
 * them: about a byte an entry of counts, and cut so that a product touches
 * few rows of its block of columns at a time.
 *
 * **A piece** holds the entries of a run of genes (`grain.js` `geneRunsOf`)
 * in one row unit's rows, as far as one block of the stream holds them: its
 * length in 32-bit words (one of them), then its genes one after another,
 * whole words in all, which are copied four bytes at a time. By genes, piece
 * `(block, run)` is the row unit's piece number `block + run`: along the
 * genes one of the two grows at every cut, so no two pieces share a number
 * and there are fewer than blocks and runs together (`piecesOf`). By cells a
 * block holds every gene of some rows: a unit's pieces of the first block
 * that holds rows of it are its runs in order, then those of the next.
 *
 * **An entry is a byte**: in its high four bits the rows passed over since
 * the entry before it (0 to 14), in its low four bits its value, by its place
 * in the cell's own table (1 to 15), or 0 where the value itself follows, the
 * four bytes of a float32. High bits of 15 are no entry: fifteen rows passed
 * over for each of the low bits, and the end of the gene where those are 0.
 *
 * **A cell's table** holds the first fifteen different values packed of the
 * cell. A cell's counts take few different values, and so do the values made
 * of them, which depend on the count and the cell alone: nearly every entry
 * of counts finds its value there, whatever was made of it. Values that
 * differ from entry to entry follow their bytes.
 *
 * What is read back is the row and the very value that was packed
 * (`scripts/wasm-numerics/tiles.c` `tile_gene`).
 *
 * @module numerics/pass/tiles
 */

import { CELL_GRAIN } from './grain.js';

/** Numbers of a cell's table: how many values it holds, then the values. */
export const TABLE_WIDTH = 16;

/** The bytes a piece's length takes, before its genes: a word. */
export const PIECE_HEAD = 4;

/** The most bytes a piece takes past its genes' end: up to whole words, and to the grain its room is taken in (`../engine/control.js`). */
const PIECE_TAIL = 63;

/** The most different values a cell's table holds, and the most rows one step passes over for each of its count. */
const NIBBLE = 15;
/** The high bits of a byte that is no entry. */
const PASSED = NIBBLE << 4;

/** The bytes of a value that follows its entry. */
const VALUE_BYTES = Float32Array.BYTES_PER_ELEMENT;

/** One float32 and its four bytes. */
const WORD = new Float32Array(1);
const WORD_BYTES = new Uint8Array(WORD.buffer);

/**
 * Past the last piece number of a row unit (module overview), whose block of
 * a by-cells stream holds a grain of rows at the least.
 *
 * @param {boolean} byGenes
 * @param {number} blocks - Of a traversal
 * @param {number} runs - Runs of genes (`geneRunsOf`)
 * @param {number} rowUnit
 * @returns {number}
 */
export const piecesOf = (byGenes, blocks, runs, rowUnit) => (byGenes ? blocks + runs : Math.min(blocks, rowUnit / CELL_GRAIN) * runs);

/**
 * The most bytes a piece of `genes` genes in `rows` rows takes, whole words:
 * a value after every row's byte. A byte that passes over rows stands for fifteen of
 * them or more, so it never adds to that.
 *
 * @param {number} genes
 * @param {number} rows
 * @returns {number}
 */
export const pieceBytesMost = (genes, rows) => PIECE_HEAD * Math.ceil((PIECE_HEAD + genes * (rows * (1 + VALUE_BYTES) + 1)) / PIECE_HEAD);

/**
 * The bytes an entry is expected to take, the bytes between entries and the
 * values outside the tables counted: one made of a count, and one that may
 * be any number (measured: developer doc 40, the Prepare methods). A run is
 * given room for the most where there is so much.
 */
const COUNT_BYTES = 1.5;
const VALUE_ENTRY_BYTES = 5.5;

/**
 * The bytes the entries of a traversal take, kept.
 *
 * `most`: every value after its byte; between the entries of a gene in a row
 * unit a byte for each fifteen rows at the most, or, where the entries are
 * few, one for each of them and one for each fifteen times fifteen rows; the
 * ends of the genes, and the heads and tails of the pieces. `least`: a byte
 * an entry. By cells a unit whose rows two blocks hold has its genes twice,
 * the second time from the unit's first row on: once more for a block at the
 * most.
 *
 * A by-cells stream is kept `whole` or not at all: a block's rows are few
 * units', so on handed-over buffers its entries take one worker's part of
 * the room, and a room for a share of the entries would hold few blocks.
 *
 * @param {{byGenes: boolean, entries: number, rows: number, genes: number, rowUnits: number, rowUnit: number, blocks: number, runs: number, counts: boolean}} of -
 *   `runs`: of genes (`geneRunsOf`); `counts`: whether the values are made of whole counts
 * @returns {{least: number, most: number, expected: number, whole: boolean}}
 */
export function keptBytesOf({ byGenes, entries, rows, genes, rowUnits, rowUnit, blocks, runs, counts }) {
  const lists = byGenes ? rowUnits : rowUnits + blocks;
  const pieces = byGenes ? rowUnits * piecesOf(true, blocks, runs, rowUnit) : lists * runs;
  const ends = lists * genes + (PIECE_HEAD + PIECE_TAIL) * pieces;
  const places = (byGenes ? rows : rows + blocks * rowUnit) * genes;
  const between = Math.min(places / NIBBLE, entries + places / NIBBLE ** 2);
  const most = Math.ceil(entries * (1 + VALUE_BYTES) + between) + ends;
  return { least: entries, most, expected: Math.min(most, Math.ceil(entries * (counts ? COUNT_BYTES : VALUE_ENTRY_BYTES)) + ends), whole: !byGenes };
}

/** Where `value` is in the cell's table at `at`, put there where it is new and there is room; 0 where there is none. */
function placeOf(table, at, value) {
  const held = table[at];
  for (let k = 1; k <= held; k++) if (Object.is(table[at + k], value)) return k;
  if (held === NIBBLE) return 0;
  table[at] = held + 1;
  table[at + held + 1] = value;
  return held + 1;
}

/**
 * Pack a gene's entries in a row unit's rows at `at` of `piece`.
 *
 * @param {Uint8Array} piece
 * @param {number} at
 * @param {Int32Array} rows - Each entry's row, from the unit's first, ascending
 * @param {Float64Array} values - Each entry's value, a float32
 * @param {number} first - The gene's first entry in both
 * @param {number} count - The entries
 * @param {Float32Array} table - The cells' tables
 * @param {number} tables - Where the table of the unit's first row starts
 * @returns {number} Past the gene's last byte
 */
export function packGene(piece, at, rows, values, first, count, table, tables) {
  let next = 0;
  for (let e = first; e < first + count; e++) {
    const row = rows[e];
    let passed = row - next;
    while (passed >= NIBBLE) {
      const steps = Math.min(NIBBLE, (passed / NIBBLE) | 0);
      piece[at++] = PASSED | steps;
      passed -= steps * NIBBLE;
    }
    const place = placeOf(table, tables + row * TABLE_WIDTH, values[e]);
    piece[at++] = (passed << 4) | place;
    if (place === 0) {
      WORD[0] = values[e];
      for (let b = 0; b < VALUE_BYTES; b++) piece[at++] = WORD_BYTES[b];
    }
    next = row + 1;
  }
  piece[at++] = PASSED;
  return at;
}

/** The 32-bit words a packed piece of `bytes` bytes is kept in, its head with them. */
export const pieceWords = bytes => Math.ceil(bytes / PIECE_HEAD);

/**
 * Keep the piece packed in `packed` at `from` of `kept`, 32-bit words: its first says how many it takes (`pieceWords`). A
 * word at a time, since a view for the browser's own copy would be an object a unit makes (`../engine/README.md`, the
 * rules a unit obeys).
 */
export function storePiece(kept, from, packed, words) {
  kept[from] = words;
  for (let w = 1; w < words; w++) {
    const b = 4 * w;
    kept[from + w] = packed[b] | (packed[b + 1] << 8) | (packed[b + 2] << 16) | (packed[b + 3] << 24);
  }
}

/** Bring the piece kept at `from` of `kept` into `piece`, 32-bit words as well: its genes start at byte `PIECE_HEAD`. */
export function loadPiece(kept, from, piece) {
  const words = kept[from];
  for (let w = 1; w < words; w++) piece[w] = kept[from + w];
}
