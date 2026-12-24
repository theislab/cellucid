/**
 * A person's own gene positions, or those a caller gives, as a file of the
 * library (`gene-positions.js`): a table with a column each for the gene,
 * its chromosome, its start and its end, in any order, among any others; or
 * the four of inferCNV's gene order file, which has no header. What another
 * species, another assembly or genes named another way need.
 */

import { formatCountOf } from '../../utils/format-units.js';
import { ensemblStableId } from '../gene-sets/ensembl-id.js';
import { readTableRows } from '../gene-sets/gene-set-files.js';
import { POSITION_COLUMNS } from './gene-positions.js';
import { unreadableFile } from './library-refused.js';
import { textOfOwnFile } from './own-text.js';
import { bytesOfText } from './table-text.js';

/** The names a column of a person's own table goes by, small letters: AnnData's, inferCNV's and a GTF's. */
const NAMES = Object.freeze({
  id: ['id', 'gene_id', 'gene_ids', 'ensembl_id', 'ensembl', 'ensg'],
  symbol: ['symbol', 'gene', 'gene_name', 'gene_symbol', 'name', 'index', ''],
  chromosome: ['chromosome', 'chr', 'chrom', 'seqname'],
  start: ['start', 'start_position', 'gene_start'],
  end: ['end', 'stop', 'end_position', 'gene_end'],
  arm: ['arm', 'chromosome_arm'],
});

/** A mitochondrial genome, by the names assemblies give it: not a chromosome that is gained or lost. */
const MITOCHONDRIAL = new Set(['M', 'MT', 'Mt', 'mt']);

/** Whether a sequence is a loose scaffold, a patch or an alternative haplotype: Ensembl's have a version (`KI270711.1`), UCSC's an underscore (`1_KI270706v1_random`). */
const isLoose = chromosome => /[._]/.test(chromosome);

/** `1` for `chr1`. */
const chromosomeOf = cell => cell.replace(/^chr/i, '');

/** Chromosomes in their usual order: by number, then those of letters by name, with X, Y and others after numbers. */
const inOrder = new Intl.Collator('en', { numeric: true });

/** Whether a cell of the table is a base's place: a whole number from 0 (a BED file's first base) up, `1.0` as a spreadsheet or pandas writes it too. */
const isPlace = cell => /^\d+(\.0+)?$/.test(cell);

/**
 * The genes `rows` in the library's form; `at(row)` says where a row was read.
 *
 * @param {string} name
 * @param {Array<{id: string, symbol: string, chromosome: string, start: string, end: string, arm: string}>} rows
 * @param {boolean} hasArms
 * @param {(row: number) => string} at
 * @returns {import('./kinds.js').OwnContent}
 */
function writtenPositions(name, rows, hasArms, at) {
  /** @type {Array<{gene: {id: string, symbol: string}, chromosome: string, start: number, end: number, arm: string}>} */
  const genes = [];
  const seen = new Set();
  const left = { nowhere: 0, loose: 0, repeated: 0 };
  rows.forEach((row, place) => {
    const chromosome = chromosomeOf(row.chromosome);
    // A gene in one column alone may be called by an Ensembl id there.
    const gene = row.id === '' && ensemblStableId(row.symbol) !== null ? { id: row.symbol, symbol: '' } : { id: row.id, symbol: row.symbol };
    const word = gene.id === '' ? gene.symbol : gene.id;
    if (word === '' || chromosome === '' || row.start === '' || /^nan?$/i.test(chromosome) || /^nan?$/i.test(row.start)) {
      left.nowhere++;
      return;
    }
    const end = row.end === '' || /^nan?$/i.test(row.end) ? row.start : row.end;
    if (!isPlace(row.start) || !isPlace(end)) throw unreadableFile(name, `puts ${word} from "${row.start}" to "${row.end}" ${at(place)}: a start and an end are whole numbers of bases.`);
    if (Number(end) < Number(row.start)) throw unreadableFile(name, `puts the end of ${word} (${row.end}) before its start (${row.start}) ${at(place)}.`);
    if (MITOCHONDRIAL.has(chromosome) || isLoose(chromosome)) {
      left.loose++;
      return;
    }
    if (seen.has(word)) {
      left.repeated++;
      return;
    }
    seen.add(word);
    const written = chromosomeOf(row.arm);
    const arm = !hasArms || written === '' ? chromosome : written === 'p' || written === 'q' ? `${chromosome}${written}` : written;
    if (![chromosome, `${chromosome}p`, `${chromosome}q`].includes(arm)) throw unreadableFile(name, `puts ${word} of chromosome ${chromosome} on the arm "${row.arm}" ${at(place)}: an arm is p or q.`);
    genes.push({ gene, chromosome, start: Math.max(1, Number(row.start)), end: Math.max(1, Number(end)), arm });
  });
  if (genes.length === 0) throw unreadableFile(name, 'places no gene on a chromosome.');
  // The sort keeps the file's order of genes that begin at one base.
  genes.sort((a, b) => inOrder.compare(a.chromosome, b.chromosome) || a.start - b.start);
  const lines = [POSITION_COLUMNS, ...genes.map(({ gene, chromosome, start, end, arm }) => [gene.id, gene.symbol, chromosome, start, end, arm])];
  const notes = [];
  if (left.nowhere > 0) notes.push(`Left out: ${formatCountOf(left.nowhere, 'row')} without a gene, a chromosome or a start.`);
  if (left.loose > 0) notes.push(`Left out: ${formatCountOf(left.loose, 'gene')} on no chromosome (the mitochondrial genome, or a loose scaffold).`);
  if (left.repeated > 0) notes.push(`${formatCountOf(left.repeated, 'repeated gene')} read once: the first place stands.`);
  if (!hasArms) notes.push('No column "arm": each chromosome is one arm.');
  return { content: bytesOfText(`${lines.map(cells => cells.join('\t')).join('\n')}\n`), notes };
}

/**
 * A person's own table as a file of gene positions.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {import('./kinds.js').OwnContent}
 */
export function readOwnGenePositions(name, bytes) {
  const { text, note } = textOfOwnFile(name, bytes);
  const rows = readTableRows(text);
  const first = rows[0] ?? [];
  const cell = (row, column) => (column < 0 ? '' : row[column] ?? '');
  const headed = !(first.length === 4 && isPlace(first[2]) && isPlace(first[3]));
  const header = first.map(each => each.toLowerCase());
  const at = headed ? Object.fromEntries(Object.entries(NAMES).map(([column, names]) => [column, header.findIndex(each => names.includes(each))]))
    : { id: -1, symbol: 0, chromosome: 1, start: 2, end: 3, arm: -1 };
  if ((at.id < 0 && at.symbol < 0) || at.chromosome < 0 || at.start < 0) {
    throw unreadableFile(name, 'names no columns "gene", "chromosome", "start" and "end": its first line names them, or it is a gene order file of inferCNV\'s four columns.');
  }
  const read = writtenPositions(name, rows.slice(headed ? 1 : 0).map(row => ({
    id: cell(row, at.id), symbol: cell(row, at.symbol), chromosome: cell(row, at.chromosome), start: cell(row, at.start), end: cell(row, at.end), arm: cell(row, at.arm),
  })), at.arm >= 0, row => `in row ${row + (headed ? 2 : 1)}`);
  if (note !== null) read.notes.unshift(note);
  return read;
}

/** The shape of positions a caller gives in place of a file (`{name, genes}`), as an action's parameters are written. */
export const GIVEN_GENE_POSITIONS = Object.freeze({
  type: 'object', additionalProperties: false, required: ['name', 'genes'],
  description: 'Your own gene positions, by the name they go under: for a species or an assembly the library has none of.',
  properties: {
    name: { type: 'string', minLength: 1, description: 'What they are called.' },
    genes: {
      type: 'array', minItems: 1,
      items: {
        type: 'object', additionalProperties: false, required: ['gene', 'chromosome', 'start', 'end'],
        properties: {
          gene: { type: 'string', minLength: 1, description: 'Its name in the data, or its Ensembl id.' },
          chromosome: { type: 'string', minLength: 1, description: 'As 1 or chr1.' },
          start: { type: 'integer', minimum: 0, description: 'Its first base.' },
          end: { type: 'integer', minimum: 0, description: 'Its last base.' },
          arm: { type: 'string', enum: ['p', 'q'], description: 'The chromosome arm it is on; left out, the chromosome is one arm.' },
        },
      },
    },
  },
});

/** A name of a caller's as a cell of the table. */
const cellOf = value => value.replace(/[\t\r\n]+/g, ' ').trim();

/** Positions a caller gave (`GIVEN_GENE_POSITIONS`) as a file of them. */
export function readGivenGenePositions({ name, genes }) {
  return writtenPositions(name, genes.map(({ gene, chromosome, start, end, arm = '' }) => ({
    id: '', symbol: cellOf(gene), chromosome: cellOf(chromosome), start: String(start), end: String(end), arm,
  })), genes.some(({ arm }) => arm !== undefined), row => `in gene ${row + 1}`);
}
