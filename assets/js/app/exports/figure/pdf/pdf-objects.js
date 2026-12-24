/**
 * @fileoverview The parts of a PDF file: its numbered objects, the streams
 * among them packed as they are written, and the table at its end that says
 * where each one lies.
 *
 * An object is written once, whole, when it is known; its number is given
 * before that (`reserve`), so one object may name another that is not written
 * yet. A stream is packed in pieces while it grows (`PackedStream`), so a
 * drawing of a million marks never stands in memory as text.
 *
 * @module app/exports/figure/pdf/pdf-objects
 */

import { streamBytes } from '../../../../formats/io/whole-bytes.js';

/** Text waiting in a stream before it is packed, in characters. */
const PIECE = 1 << 16;

const encoder = new TextEncoder();

/** A number as a PDF writes it: at most `digits` places, no exponent, no trailing zeros. */
export function pdfNumber(value, digits = 3) {
  const text = value.toFixed(digits);
  if (!text.includes('.')) return text;
  let end = text.length;
  while (text.charCodeAt(end - 1) === 48) end -= 1;
  if (text.charCodeAt(end - 1) === 46) end -= 1;
  const short = text.slice(0, end);
  return short === '-0' ? '0' : short;
}

/** A text of the file's own description (its title), in UTF-16 with its mark, as every reader takes it. */
export function pdfText(text) {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i += 1) hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  return `<${hex}>`;
}

/** The bytes of a stream packed by zlib (`FlateDecode`), written a piece at a time. */
export class PackedStream {
  constructor() {
    const packer = new CompressionStream('deflate');
    this.writer = packer.writable.getWriter();
    this.packed = streamBytes(packer.readable);
    // A packer that fails says so at the next write too: this promise is read at the end, and is not unheard until then.
    this.packed.catch(() => {});
    /** @type {string[]} */
    this.waiting = [];
    this.length = 0;
  }

  /** @param {string} text - ASCII */
  add(text) {
    this.waiting.push(text);
    this.length += text.length;
  }

  /** Whether there is a piece to pack. */
  get full() {
    return this.length >= PIECE;
  }

  /** Packs what waits. */
  async pack() {
    if (this.length === 0) return;
    const bytes = encoder.encode(this.waiting.join('\n').concat('\n'));
    this.waiting = [];
    this.length = 0;
    await this.writer.write(bytes);
  }

  /** @returns {Promise<Uint8Array>} the packed bytes */
  async end() {
    await this.pack();
    await this.writer.close();
    return this.packed;
  }
}

/** Bytes packed by zlib. */
export async function packed(bytes) {
  return streamBytes(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate')));
}

/** Bytes packed by zlib, unpacked. */
export async function unpacked(bytes) {
  return streamBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')));
}

/** A PDF file being written. */
export class PdfFile {
  constructor() {
    /** @type {Uint8Array[]} */
    this.parts = [];
    this.size = 0;
    /** Where each object lies, by its number; object 0 is the head of the free list. */
    this.offsets = [0];
    // The second line's bytes are above 127, so that nothing takes the file for text.
    this.write(new Uint8Array([...encoder.encode('%PDF-1.7\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  }

  /** @param {Uint8Array|string} part */
  write(part) {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    this.parts.push(bytes);
    this.size += bytes.length;
  }

  /** A number for an object that is written later. */
  reserve() {
    return this.offsets.push(-1) - 1;
  }

  /**
   * Writes an object.
   * @param {string} body
   * @param {number} [number] - The one reserved for it
   * @returns {number}
   */
  object(body, number = this.reserve()) {
    this.offsets[number] = this.size;
    this.write(`${number} 0 obj\n${body}\nendobj\n`);
    return number;
  }

  /**
   * Writes a stream.
   * @param {string} entries - Its dictionary's, beside its length
   * @param {Uint8Array} bytes
   * @param {number} [number]
   * @returns {number}
   */
  stream(entries, bytes, number = this.reserve()) {
    this.offsets[number] = this.size;
    this.write(`${number} 0 obj\n<<${entries} /Length ${bytes.length}>>\nstream\n`);
    this.write(bytes);
    this.write('\nendstream\nendobj\n');
    return number;
  }

  /**
   * The end of the file, and the file.
   * @param {{root: number, info: number}} named
   * @returns {Blob}
   */
  end({ root, info }) {
    const start = this.size;
    const lines = this.offsets.map((offset, number) => (number === 0 ? '0000000000 65535 f \n' : `${String(offset).padStart(10, '0')} 00000 n \n`));
    this.write(`xref\n0 ${this.offsets.length}\n${lines.join('')}trailer\n<</Size ${this.offsets.length} /Root ${root} 0 R /Info ${info} 0 R>>\nstartxref\n${start}\n%%EOF\n`);
    return new Blob(/** @type {BlobPart[]} */ (this.parts), { type: 'application/pdf' });
  }
}
