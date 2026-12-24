/**
 * @fileoverview What the Genome heatmap says of what it shows: its one line,
 * the facts behind the line's (i), the statistics of its expanded view and an
 * agent's read (`analysis.result`), all from here.
 *
 * Pure (importable in Node).
 *
 * @module analysis/copy-number/genome-words
 */

import { fileTerms, fileTitle, fileWords } from '../../../data/library/library-words.js';
import { formatCount, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { listNames, plainSentence } from '../../actions/targets/names.js';
import { armsListed } from '../../compute/genome-table.js';

/** What the picture says, and what it does not. */
export const WHAT_IT_SAYS = 'Where the genes of a stretch of the genome are expressed more or less than in the normal cells. It is an inference from expression: not a measurement of DNA, nor a diagnosis.';

/** How many arms the facts name. */
const ARMS_NAMED = 3;

/**
 * What is on screen.
 *
 * @typedef {Object} Shown
 * @property {import('../../compute/copy-number-reads.js').CopyNumberRead} read
 * @property {string} field - The field whose groups are the rows
 * @property {import('./genome-picture.js').GenomePicture} picture
 * @property {Object} options - The page's options
 */

/** A change with its side: "+0.12", "−0.08". */
export const changeText = value => (value > 0 ? `+${formatSignificant(value, 2)}` : value < 0 ? `−${formatSignificant(-value, 2)}` : '0');

/** Which result it is, and whose groups are the rows. */
const readWords = ({ result, cells }, field) => `${result}, by ${field}${cells.length === 0 ? '' : `, on ${cells.join(', ')}`}`;

/** The arms furthest from the normal cells, of the rows and the chromosomes shown. @param {Shown} shown */
function strongestArms({ picture: { rows, arms, table } }) {
  const drawn = new Set(arms.map(({ arm }) => arm));
  return armsListed(table, rows.filter(row => !row.normal).map(({ group }) => group)).filter(({ arm }) => drawn.has(arm));
}

/** An arm of a group and its change: "1q in epithelial (+0.12)". */
const armWords = ({ groups, arms }, { group, arm, mean }) => `${arms[arm].name} in ${groups[group]} (${changeText(mean)})`;

/** The normal cells the result was read against. */
const normalWords = ({ normal: { field, categories } }) => plainSentence(`${listNames(categories)} of ${field}`);

/** What is noise, in words. */
const bandWords = ({ record: { params, quiet_width: width } }) => (params.dynamic_threshold === null || params.dynamic_threshold === undefined
  ? 'None: every window keeps its value.'
  : `Within ${formatSignificant(width)} of the normal cells' mean a cell's window is noise and counts as 0.`);

/**
 * The line of what is shown and the facts behind its (i).
 *
 * @param {Shown} shown
 * @returns {import('../shared/result-facts.js').ResultSay}
 */
export function wordsOf(shown) {
  const { read, field, picture: { rows, columns, table, limit, beyond, others } } = shown;
  const noun = table.genes === null ? 'arm' : 'window';
  const strongest = strongestArms(shown).slice(0, ARMS_NAMED).filter(({ mean }) => mean !== 0);
  const every = columns.length === table.windows;
  return {
    text: rows.length === 0 ? 'No group is chosen' : columns.length === 0 ? 'No chromosome is chosen' : `${formatCountOf(rows.length, 'group')} · ${formatCountOf(columns.length, noun)}`,
    facts: [
      ...(strongest.length === 0 ? [] : [{ label: 'Most changed', value: `${strongest.map(each => armWords(table, each)).join(', ')}.` }]),
      { label: 'Shown', value: `The mean of ${every ? `every ${noun}` : `${formatCount(columns.length)} of ${formatCountOf(table.windows, noun)}`} in ${rows.length === table.groups.length ? 'every group' : `${formatCount(rows.length)} of ${formatCountOf(table.groups.length, 'group')}`}; the darkest colors are ${formatSignificant(limit, 2)} from normal${beyond ? ' or more' : ''}.` },
      { label: 'Normal cells', value: `${normalWords(read)}${others < rows.length ? ', below the line' : ''}.` },
      { label: 'Quiet band', value: bandWords(read) },
      { label: 'Read from', value: `${readWords(read, field)}.` },
      { label: 'Gene positions', value: fileWords(read.record.positions) },
      ...read.notes.map(value => ({ label: 'Note', value })),
      { label: 'It says', value: WHAT_IT_SAYS, tone: /** @type {'info'} */ ('info') },
    ],
  };
}

/**
 * The expanded view's statistics, as facts (`ui/components/controls.js` `renderFactList`).
 *
 * @param {Shown} shown
 * @returns {Array<{label: string, value: string, href?: string}>}
 */
export function statisticsOf({ read, field, picture: { rows, columns, table } }) {
  return [
    { label: 'Read from', value: readWords(read, field) },
    { label: 'Normal cells', value: normalWords(read) },
    { label: 'Groups', value: rows.length === table.groups.length ? formatCount(rows.length) : `${formatCount(rows.length)} of ${formatCount(table.groups.length)}` },
    { label: table.genes === null ? 'Chromosome arms' : 'Windows', value: columns.length === table.windows ? formatCount(columns.length) : `${formatCount(columns.length)} of ${formatCount(table.windows)}` },
    { label: 'Genes', value: formatCount(read.record.n_genes) },
    { label: 'Gene positions', value: fileTitle(read.record.positions) },
    ...fileTerms(read.record.positions),
    ...read.notes.map(value => ({ label: 'Note', value })),
    { label: 'It says', value: WHAT_IT_SAYS },
  ];
}
