/**
 * A person's own gene sets, or those a caller gives, as a file of the
 * library (`gene-sets.js`): a GMT file, a table (a set column and a gene
 * column, or a column a set) or a list of genes
 * (`data/gene-sets/gene-set-files.js`). They are written as the GMT file they
 * say, so after this one form is read, and the same sets are the same file
 * whatever they were typed in. Any text reads as a list of genes: that it was
 * read as one is said, with how many it names.
 */

import { geneTableColumns, parseGeneFile, readTableRows } from '../gene-sets/gene-set-files.js';
import { formatGmt, parseGmt } from '../gene-sets/gmt.js';
import { formatCountOf } from '../../utils/format-units.js';
import { unreadableFile } from './library-refused.js';
import { ownFileType, textOfOwnFile } from './own-text.js';
import { bytesOfText } from './table-text.js';

/** Sets in the library's form, those without a gene left out and counted. */
function writtenSets(name, sets, notes) {
  const filled = sets.map(set => ({ ...set, genes: set.genes.map(gene => gene.trim()).filter(gene => gene !== '') })).filter(set => set.genes.length > 0);
  if (filled.length === 0) throw unreadableFile(name, 'holds no gene set: a GMT file has a set a line, its name, an address and its genes, separated by tabs.');
  if (filled.length < sets.length) notes.push(`Left out: ${formatCountOf(sets.length - filled.length, 'set')} with no gene.`);
  return bytesOfText(formatGmt(filled));
}

/** A number with a fraction: a fold change or a p-value, never a gene. */
const MEASURE = /^[-+]?\d*\.\d+(e[-+]?\d+)?$/i;

/**
 * Refuse a table that is not of gene sets: one that names its gene column
 * and none that says the set (a table of marker genes with their numbers), or
 * one whose columns hold measures. Read a column a set, it would make sets of
 * its numbers.
 *
 * @param {string} name
 * @param {string[][]} rows
 */
function requireGeneTable(name, [header = [], first = []]) {
  const { set, gene } = geneTableColumns(header);
  if (set >= 0 && gene >= 0) return;
  if (header.length > 1 && (gene >= 0 || first.some(cell => MEASURE.test(cell)))) {
    throw unreadableFile(name, 'does not say which set a gene is of: name the columns "set" and "gene", or give each set a column of its own.');
  }
}

/**
 * A person's own file as a GMT file.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {import('./kinds.js').OwnContent}
 */
export function readOwnGeneSets(name, bytes) {
  const { text, note } = textOfOwnFile(name, bytes);
  const type = ownFileType(name);
  // A plain list has no tab in it: a table saved as text would else be read as one list of its set names and genes.
  if (type !== 'gmt' && type !== 'csv' && type !== 'tsv' && text.includes('\t')) {
    throw unreadableFile(name, 'is a table that does not say which: name it .gmt (a set a line), .tsv or .csv.');
  }
  const rows = type === 'csv' || type === 'tsv' ? readTableRows(text) : null;
  if (rows !== null) requireGeneTable(name, rows);
  const notes = note === null ? [] : [note];
  const plain = name.replace(/\.gz$/i, '');
  const base = plain.replace(/\.[^.]+$/, '') || plain;
  const sets = type === 'gmt' ? parseGmt(text) : parseGeneFile(`${base}.${type}`, text);
  const content = writtenSets(name, sets, notes);
  if (type !== 'gmt' && (rows === null || rows.every(row => row.length === 1))) notes.push(`Read as a list: one set of ${formatCountOf(sets[0].genes.length, 'gene')}.`);
  return { content, notes };
}

/** The shape of gene sets a caller gives in place of a file (`{name, sets}`), as an action's parameters are written. */
export const GIVEN_GENE_SETS = Object.freeze({
  type: 'object', additionalProperties: false, required: ['name', 'sets'],
  description: 'Your own gene sets, by the name they go under.',
  properties: {
    name: { type: 'string', minLength: 1, description: 'What they are called.' },
    sets: {
      type: 'array', minItems: 1,
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'genes'],
        properties: {
          name: { type: 'string', minLength: 1 },
          genes: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 }, description: 'Gene names or identifiers.' },
        },
      },
    },
  },
});

/** Gene sets a caller gave (`GIVEN_GENE_SETS`) as a GMT file. */
export function readGivenGeneSets({ name, sets }) {
  const notes = [];
  return { content: writtenSets(name, sets, notes), notes };
}
