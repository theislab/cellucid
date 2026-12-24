/**
 * The text of a person's own file, which may be what a spreadsheet writes,
 * and what its name says it holds.
 */

import { unreadableFile } from './library-refused.js';

/**
 * The text of a person's own file: UTF-8, or what its byte order mark says,
 * and else Windows-1252, the other encoding spreadsheets write (`note` says
 * so). A file that holds no text (a workbook, an archive) is refused.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {{text: string, note: string|null}}
 */
export function textOfOwnFile(name, bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw unreadableFile(name, 'is a workbook or an archive, not text: save its sheet as CSV or TSV.');
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), note: null };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes), note: null };
  if (bytes.includes(0)) throw unreadableFile(name, 'is not text: give a table saved as CSV or TSV.');
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), note: null };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), note: 'Read as Windows-1252 text, for it is not UTF-8.' };
  }
}

/** The last part of a file's name that says what it holds, without `.gz` and without a `.txt` a browser added: `h.gmt.txt` is a GMT file. */
export function ownFileType(name) {
  const parts = name.toLowerCase().replace(/\.gz$/, '').split('.').slice(1);
  if (parts.length > 1 && parts.at(-1) === 'txt' && ['gmt', 'csv', 'tsv'].includes(parts.at(-2) ?? '')) parts.pop();
  return parts.at(-1) ?? '';
}
