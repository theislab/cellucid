/**
 * Gene lists and gene sets as people paste and import them: typed text,
 * tables, and files by their names (a GMT file: `gmt.js`). The gene-set
 * editor and a person's own file of the library
 * (`data/library/own-gene-sets.js`) read them here.
 *
 * Nothing here throws on what a person typed or imported: what a line does
 * not hold is left out, and a name no dataset has stays a name
 * (`app/analysis/shared/gene-sets.js` `resolveGenes` matches them).
 */

import { parseGmt, uniqueGeneSetName } from './gmt.js';

/** Separators between gene names in typed or pasted text. */
const GENE_SEPARATOR = /[\s,;]+/;

/**
 * The gene names in typed or pasted text, in order, each once: separated by
 * commas, semicolons, spaces, tabs or new lines.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function parseGeneText(text) {
  if (typeof text !== 'string') throw new TypeError('Gene text must be a string');
  const seen = new Set();
  const genes = [];
  for (const token of text.split(GENE_SEPARATOR)) {
    const gene = token.trim().replace(/^["']|["']$/g, '');
    if (gene.length === 0 || seen.has(gene)) continue;
    seen.add(gene);
    genes.push(gene);
  }
  return genes;
}

function splitRow(line, delimiter) {
  // Quoted cells as spreadsheets write them ("a, b"), with "" for a quote.
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) {
      quoted = true;
    } else if (char === delimiter) {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell.trim());
  return cells;
}

/**
 * The rows of a CSV or TSV table as cells, its blank lines left out: the
 * delimiter is the one its first line holds, a tab, else a comma, else a
 * semicolon.
 *
 * @param {string} text
 * @returns {string[][]}
 */
export function readTableRows(text) {
  const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0);
  if (lines.length === 0) return [];
  const delimiter = lines[0].includes('\t') ? '\t' : (lines[0].includes(',') ? ',' : (lines[0].includes(';') ? ';' : '\t'));
  return lines.map(line => splitRow(line, delimiter));
}

const SET_HEADER = /^(set|gene[ _]?set|signature|term|pathway|module|group|cluster|cell[ _]?type|source)$/i;
const GENE_HEADER = /^(gene|genes|symbol|gene[ _]?symbol|gene[ _]?name|names?|feature|target)$/i;

/** The column of a table's header that names the set of each row, and the one that names its gene (-1: none). */
export function geneTableColumns(header) {
  return { set: header.findIndex(cell => SET_HEADER.test(cell)), gene: header.findIndex(cell => GENE_HEADER.test(cell)) };
}

/**
 * Gene sets of a CSV or TSV table, in any of the shapes such tables come in:
 *
 * - one column: one set of every gene listed (a header naming genes is
 *   skipped);
 * - a set column and a gene column (long format, headed e.g. `set,gene`,
 *   `cluster,names` as scanpy writes it or `source,target` as decoupler
 *   does): one set per set value;
 * - otherwise each column is a set named by its header (wide format).
 *
 * @param {string} text
 * @param {{name?: string}} [options] - `name`: the set name of a one-column
 *   table (the file name)
 * @returns {Array<{name: string, genes: string[]}>}
 */
export function parseGeneTable(text, { name = 'Imported genes' } = {}) {
  if (typeof text !== 'string') throw new TypeError('Gene table text must be a string');
  const rows = readTableRows(text);
  if (rows.length === 0) return [];
  // A loop, not Math.max(...): one argument per row exceeds the engine's
  // argument limit for a table of a whole genome's rows.
  let width = 0;
  for (const row of rows) if (row.length > width) width = row.length;
  const header = rows[0];
  if (width === 1) {
    const body = GENE_HEADER.test(header[0]) ? rows.slice(1) : rows;
    return [{ name, genes: parseGeneText(body.map(row => row[0]).join('\n')) }];
  }
  const { set: setColumn, gene: geneColumn } = geneTableColumns(header);
  if (setColumn >= 0 && geneColumn >= 0 && setColumn !== geneColumn) {
    const bySet = new Map();
    for (const row of rows.slice(1)) {
      const set = row[setColumn] ?? '';
      const gene = row[geneColumn] ?? '';
      if (set.length === 0 || gene.length === 0) continue;
      if (!bySet.has(set)) bySet.set(set, []);
      bySet.get(set).push(gene);
    }
    return [...bySet].map(([setName, genes]) => ({ name: setName, genes: parseGeneText(genes.join('\n')) }));
  }
  const names = new Set();
  const sets = [];
  for (let column = 0; column < width; column++) {
    const setName = uniqueGeneSetName((header[column] ?? '').trim() || `Set ${column + 1}`, names);
    const genes = parseGeneText(rows.slice(1).map(row => row[column] ?? '').join('\n'));
    if (genes.length > 0) sets.push({ name: setName, genes });
  }
  return sets;
}

/**
 * The gene sets of an imported file, by its name: `.gmt` as GMT, `.csv` /
 * `.tsv` as a table, anything else as a gene list.
 *
 * @param {string} fileName
 * @param {string} text
 * @returns {Array<{name: string, genes: string[]}>}
 */
export function parseGeneFile(fileName, text) {
  const base = String(fileName).replace(/\.[^.]+$/, '') || 'Imported genes';
  const extension = /\.([^.]+)$/.exec(String(fileName))?.[1]?.toLowerCase() ?? '';
  if (extension === 'gmt') return parseGmt(text).map(({ name, genes }) => ({ name, genes }));
  if (extension === 'csv' || extension === 'tsv') return parseGeneTable(text, { name: base });
  return [{ name: base, genes: parseGeneText(text) }];
}
