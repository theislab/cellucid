/**
 * The text of the library's files: bytes read as text, and a table read by
 * its header. A file of the library is UTF-8 with line feeds, tab-separated.
 */

const UTF8 = new TextEncoder();

/** `text` as the bytes a library file holds. */
export function bytesOfText(text) {
  return UTF8.encode(text);
}

/** The text of a file in the library's own form (UTF-8). */
export function textOfContent(content) {
  return new TextDecoder().decode(content);
}

/**
 * The rows of a table in the library's form, tab-separated under exactly one
 * of `headers`, by column.
 *
 * @param {string} text
 * @param {ReadonlyArray<ReadonlyArray<string>>} headers
 * @returns {{header: ReadonlyArray<string>, columns: string[][]}|null} Null when it is no such table
 */
export function columnsOfTable(text, headers) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const header = headers.find(names => names.join('\t') === lines[0]);
  if (header === undefined) return null;
  const columns = header.map(() => /** @type {string[]} */ (new Array(lines.length - 1)));
  for (let row = 1; row < lines.length; row++) {
    const cells = lines[row].split('\t');
    if (cells.length !== header.length) return null;
    for (let column = 0; column < cells.length; column++) columns[column][row - 1] = cells[column];
  }
  return { header, columns };
}
