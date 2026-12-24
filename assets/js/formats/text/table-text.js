/**
 * A small table a person has as text: rows copied in a spreadsheet, or a
 * CSV or TSV file of one, read whole. (`lines.js` reads a table of cells,
 * which may be of any size, a line at a time.)
 *
 * Written as spreadsheets write: fields parted by tabs, semicolons (where a
 * comma is the decimal point) or commas; a quoted field may hold the
 * separator, a doubled quote and line breaks; a first line `sep=;` names the
 * separator; empty rows and columns stand at the ends; a title may stand
 * alone over the header.
 *
 * @module formats/text/table-text
 */

/** Of separators that fit a table alike, the first: a comma may be a decimal point in a table of the others. */
const SEPARATORS = Object.freeze(['\t', ';', ',']);

/**
 * The text of a file's bytes: UTF-8 or UTF-16 by its mark, UTF-8 without
 * one, else the code page spreadsheets write in Western Europe.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function textOfBytes(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** The rows of `text`, each its fields, trimmed; a quoted field may hold the separator and line breaks. */
function rowsOf(text, separator) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const endField = () => {
    row.push(field.trim());
    field = '';
  };
  for (let at = 0; at < text.length; at++) {
    const c = text[at];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[at + 1] === '"') field += text[at++];
      else quoted = false;
    } else if (c === '"' && field.trim() === '') {
      field = '';
      quoted = true;
    } else if (c === separator) endField();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[at + 1] === '\n') at++;
      endField();
      rows.push(row);
      row = [];
    } else field += c;
  }
  endField();
  rows.push(row);
  return rows.filter(fields => fields.some(each => each !== ''));
}

/** The rows from the header on (the first of two filled fields or more), or none. */
function tableFrom(rows) {
  const header = rows.findIndex(row => row.filter(field => field !== '').length > 1);
  return header < 0 ? [] : rows.slice(header);
}

/**
 * The table `text` is: its rows, the header's first, all as wide as the
 * widest that says anything. No rows when no line has two fields.
 *
 * @param {string} text
 * @returns {{rows: string[][], separator: string}}
 */
export function tableOfText(text) {
  const named = /^\uFEFF?sep=(.)\r?\n/i.exec(text);
  const body = named === null ? text.replace(/^\uFEFF/, '') : text.slice(named[0].length);
  let best = { rows: [], separator: ',', even: 0 };
  for (const separator of named === null ? SEPARATORS : [named[1]]) {
    const rows = tableFrom(rowsOf(body, separator));
    // As many rows as the header is wide: a separator that stands in some values only fits fewer.
    const even = rows.filter(row => row.length === rows[0].length).length;
    if (even > best.even) best = { rows, separator, even };
  }
  const { rows, separator } = best;
  const width = Math.max(0, ...rows.map(row => row.findLastIndex(field => field !== '') + 1));
  return { rows: rows.map(row => Array.from({ length: width }, (_, at) => row[at] ?? '')), separator };
}
