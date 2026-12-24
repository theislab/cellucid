/**
 * A person's own pairs of a ligand and a receptor, or those a caller gives,
 * as a file of the library (`ligand-receptor.js`): a table of the two
 * columns, in any order, among any others. LIANA's, OmniPath's, CellTalkDB's
 * and connectomeDB's names of them are known; nothing in it is guessed.
 */

import { formatCountOf } from '../../utils/format-units.js';
import { readTableRows } from '../gene-sets/gene-set-files.js';
import { unreadableFile } from './library-refused.js';
import { PAIR_COLUMNS, partsOfPartner } from './ligand-receptor.js';
import { textOfOwnFile } from './own-text.js';
import { bytesOfText } from './table-text.js';

/** The names a column of a person's own table goes by, small letters, the plainest first. */
const NAMES = Object.freeze({
  ligand: ['ligand', 'ligand_complex', 'ligand_gene_symbol', 'ligand gene symbol', 'source_genesymbol'],
  receptor: ['receptor', 'receptor_complex', 'receptor_gene_symbol', 'receptor gene symbol', 'target_genesymbol'],
});

/** The pairs `rows` in the library's form; `at(row)` says where a row was read. */
function writtenPairs(name, rows, at) {
  const seen = new Set();
  const lines = [PAIR_COLUMNS.join('\t')];
  let empty = 0;
  let repeated = 0;
  rows.forEach(({ ligand, receptor }, row) => {
    if (ligand === '' || receptor === '') {
      empty++;
      return;
    }
    const parts = [ligand, receptor].map(partsOfPartner);
    const broken = parts.findIndex(each => each.includes(''));
    if (broken >= 0) throw unreadableFile(name, `has the complex "${[ligand, receptor][broken]}" ${at(row)}: a complex is the names of its genes with one _ between them.`);
    // The parts of a complex are the same complex in any order.
    const pair = parts.map(each => each.sort().join('_')).join('\t');
    if (seen.has(pair)) {
      repeated++;
      return;
    }
    seen.add(pair);
    lines.push(`${ligand}\t${receptor}`);
  });
  if (seen.size === 0) throw unreadableFile(name, 'holds no pair of a ligand and a receptor.');
  const notes = [];
  if (empty > 0) notes.push(`Left out: ${formatCountOf(empty, 'row')} without a ligand or a receptor.`);
  if (repeated > 0) notes.push(`${formatCountOf(repeated, 'repeated pair')} read once.`);
  return { content: bytesOfText(`${lines.join('\n')}\n`), notes };
}

/**
 * A person's own table as a file of pairs.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {import('./kinds.js').OwnContent}
 */
export function readOwnLigandReceptor(name, bytes) {
  const { text, note } = textOfOwnFile(name, bytes);
  const [header = [], ...rows] = readTableRows(text);
  const names = header.map(cell => cell.toLowerCase());
  const [ligand, receptor] = PAIR_COLUMNS.map(column => names.indexOf(NAMES[column].find(known => names.includes(known)) ?? '\0'));
  if (ligand < 0 || receptor < 0) throw unreadableFile(name, 'names no columns "ligand" and "receptor": its first line names them, and each row holds a pair\'s gene names.');
  const read = writtenPairs(name, rows.map(row => ({ ligand: row[ligand] ?? '', receptor: row[receptor] ?? '' })), row => `in row ${row + 2}`);
  if (note !== null) read.notes.unshift(note);
  return read;
}

/** The shape of the pairs a caller gives in place of a file (`{name, pairs}`), as an action's parameters are written. */
export const GIVEN_LIGAND_RECEPTOR = Object.freeze({
  type: 'object', additionalProperties: false, required: ['name', 'pairs'],
  description: 'Your own pairs of a ligand and a receptor, by the name they go under; a complex is its genes with _ between them.',
  properties: {
    name: { type: 'string', minLength: 1, description: 'What they are called.' },
    pairs: {
      type: 'array', minItems: 1,
      items: {
        type: 'object', additionalProperties: false, required: ['ligand', 'receptor'],
        properties: {
          ligand: { type: 'string', minLength: 1 },
          receptor: { type: 'string', minLength: 1 },
        },
      },
    },
  },
});

/** Pairs a caller gave (`GIVEN_LIGAND_RECEPTOR`) as a file of pairs. */
export function readGivenLigandReceptor({ name, pairs }) {
  const cellOf = value => value.replace(/[\t\r\n]+/g, ' ').trim();
  return writtenPairs(name, pairs.map(({ ligand, receptor }) => ({ ligand: cellOf(ligand), receptor: cellOf(receptor) })), row => `in pair ${row + 1}`);
}
