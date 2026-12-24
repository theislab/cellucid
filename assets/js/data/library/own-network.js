/**
 * A person's own network, or one a caller gives, as a file of the library
 * (`network.js`): a table with the columns of one, in any order, among any
 * others. Nothing in it is guessed: a column is known by its name, a weight
 * is a number, and one pair with two weights is refused.
 */

import { formatCountOf } from '../../utils/format-units.js';
import { readTableRows } from '../gene-sets/gene-set-files.js';
import { unreadableFile } from './library-refused.js';
import { NETWORK_COLUMNS, NETWORK_COLUMNS_WITH_P } from './network.js';
import { textOfOwnFile } from './own-text.js';
import { bytesOfText } from './table-text.js';

/** The names a column of a person's own table goes by, small letters: decoupler's own, and what they stand for. */
const NAMES = Object.freeze({
  source: ['source', 'tf', 'regulator', 'pathway'],
  target: ['target', 'gene', 'symbol'],
  weight: ['weight', 'mor'],
  padj: ['padj', 'p_adj'],
});

/** The pairs `rows` in the library's form; `at(row)` says where a row was read. */
function writtenNetwork(name, rows, hasP, at) {
  const notes = [];
  /** @type {Map<string, {weight: string, padj: string}>} */
  const pairs = new Map();
  const lines = [(hasP ? NETWORK_COLUMNS_WITH_P : NETWORK_COLUMNS).join('\t')];
  let empty = 0;
  let repeated = 0;
  rows.forEach(({ source, target, weight, padj }, row) => {
    if (source === '' || target === '') {
      empty++;
      return;
    }
    if (weight === '' || !Number.isFinite(Number(weight))) throw unreadableFile(name, `has the weight "${weight}" ${at(row)}: a weight is a number with a decimal point.`);
    if (hasP && !(padj !== '' && Number(padj) >= 0 && Number(padj) <= 1)) throw unreadableFile(name, `has the padj "${padj}" ${at(row)}: an adjusted p-value is a number from 0 to 1.`);
    const pair = `${source}\t${target}`;
    const before = pairs.get(pair);
    if (before !== undefined) {
      if (Number(before.weight) !== Number(weight) || Number(before.padj) !== Number(padj)) {
        throw unreadableFile(name, `gives ${source} and ${target} two weights (${before.weight} and ${weight}): keep one of them.`);
      }
      repeated++;
      return;
    }
    pairs.set(pair, { weight, padj });
    lines.push(hasP ? `${pair}\t${weight}\t${padj}` : `${pair}\t${weight}`);
  });
  if (pairs.size === 0) throw unreadableFile(name, 'holds no pair of a source and a target.');
  if (empty > 0) notes.push(`Left out: ${formatCountOf(empty, 'row')} without a source or a target.`);
  if (repeated > 0) notes.push(`${formatCountOf(repeated, 'repeated pair')} read once.`);
  return { content: bytesOfText(`${lines.join('\n')}\n`), notes };
}

/**
 * A person's own table as a network file.
 *
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {import('./kinds.js').OwnContent}
 */
export function readOwnNetwork(name, bytes) {
  const { text, note } = textOfOwnFile(name, bytes);
  const rows = readTableRows(text);
  const header = (rows[0] ?? []).map(cell => cell.toLowerCase());
  const at = Object.fromEntries(Object.entries(NAMES).map(([column, names]) => [column, header.findIndex(cell => names.includes(cell))]));
  if (at.source < 0 || at.target < 0 || at.source === at.target) {
    throw unreadableFile(name, 'names no columns "source" and "target": its first line names the columns source, target and weight.');
  }
  const cell = (row, column, otherwise = '') => (column < 0 ? otherwise : row[column] ?? '');
  const read = writtenNetwork(name, rows.slice(1).map(row => ({
    source: cell(row, at.source),
    target: cell(row, at.target),
    weight: cell(row, at.weight, '1.0'),
    padj: cell(row, at.padj),
  })), at.padj >= 0, row => `in row ${row + 2}`);
  if (at.weight < 0) read.notes.unshift('No column "weight": every pair counts 1.');
  if (note !== null) read.notes.unshift(note);
  return read;
}

/** The shape of a network a caller gives in place of a file (`{name, edges}`), as an action's parameters are written. */
export const GIVEN_NETWORK = Object.freeze({
  type: 'object', additionalProperties: false, required: ['name', 'edges'],
  description: 'Your own network, by the name it goes under.',
  properties: {
    name: { type: 'string', minLength: 1, description: 'What it is called.' },
    edges: {
      type: 'array', minItems: 1,
      items: {
        type: 'object', additionalProperties: false, required: ['source', 'target'],
        properties: {
          source: { type: 'string', minLength: 1, description: 'A pathway or a regulator.' },
          target: { type: 'string', minLength: 1, description: 'A gene it acts on.' },
          weight: { type: 'number', default: 1, description: 'How strongly; its sign is the direction.' },
        },
      },
    },
  },
});

/** A name of a caller's network as a cell of the table. */
const cellOf = value => value.replace(/[\t\r\n]+/g, ' ').trim();

/** A network a caller gave (`GIVEN_NETWORK`) as a network file. */
export function readGivenNetwork({ name, edges }) {
  return writtenNetwork(name, edges.map(({ source, target, weight = 1 }) => ({
    source: cellOf(source), target: cellOf(target), weight: String(weight), padj: '',
  })), false, row => `in pair ${row + 1}`);
}
