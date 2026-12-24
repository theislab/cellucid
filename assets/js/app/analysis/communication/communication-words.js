/**
 * @fileoverview What the Communication page says of what it shows: its one
 * line, the facts behind the line's (i), the statistics of its expanded view
 * and an agent's read (`analysis.result`), all from here.
 *
 * Two results side by side are two rankings: each run ranks its own
 * interactions against each other, so neither a larger count nor a smaller
 * rank tests a change between them, and every place that shows two says so.
 *
 * Pure (importable in Node).
 *
 * @module analysis/communication/communication-words
 */

import { fileTerms, fileTitle, fileWords } from '../../../data/library/library-words.js';
import { formatCount, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { lowerFirst } from '../../../utils/text-case.js';
import { listNames, plainSentence } from '../../actions/targets/names.js';
import { rowsPassing } from '../../compute/interactions.js';
import { COMMUNICATION_OPTIONS } from '../options/communication-options.js';

/** What a ranking says, and what it does not. */
export const WHAT_IT_SAYS = 'Which pairs stand out in these cells. It is not evidence that the cells signal, nor a test across donors.';

/** What two of them side by side say. */
const SIDE_BY_SIDE = 'Two rankings, each of its own interactions: a larger count or a smaller rank in one is no test of a change between the two.';

/**
 * What is on screen.
 *
 * @typedef {Object} Shown
 * @property {Array<import('./communication-picture.js').Side & {read: import('../../compute/interaction-reads.js').InteractionsRead}>} sides
 * @property {import('../../compute/interactions.js').InteractionFilter} filter
 * @property {Object} options - The page's options
 * @property {{interactions: number, pairs: number}|null} of - Of the interactions drawn, how many pass and in how many pairs of types; null where the pairs of types are drawn
 */

/** How many rows pass of each side. */
const passingOf = ({ sides, filter }) => sides.map(({ table }) => rowsPassing(table, 'magnitude', filter).length);

const sum = counts => counts.reduce((total, count) => total + count, 0);

/** The lists of pairs the sides were asked of, each once. */
export const listsOf = ({ sides }) => [...new Map(sides.map(({ read: { list } }) => [fileTitle(list), list])).values()];

/** Which result a side is, and whose types it is of. */
const readWords = read => `${read.result}, by ${read.field}${read.cells.length === 0 ? '' : `, on ${read.cells.join(', ')}`}`;

/** What an interaction needs to be shown, in words: "a specificity rank up to 0.05, a sender among "B cells"". */
function limitWords({ filter: { maxSpecificity, genes, from, to } }) {
  return [
    ...(maxSpecificity === null ? [] : [`a specificity rank up to ${formatSignificant(maxSpecificity)}`]),
    ...(genes === null ? [] : [plainSentence(`a ligand or a receptor among ${listNames(genes)}`)]),
    ...(from === null ? [] : [plainSentence(`a sender among ${listNames(from)}`)]),
    ...(to === null ? [] : [plainSentence(`a receiver among ${listNames(to)}`)]),
  ].join(', ');
}

/** The ranking's name as its option shows it. */
const rankingWords = ({ options: { rankBy } }) => lowerFirst(COMMUNICATION_OPTIONS.entry('rankBy').choices.find(({ value }) => value === rankBy).label);

/** What is drawn of what passes, in one sentence. */
function shownWords(shown) {
  const { sides, of, options } = shown;
  const passing = sum(passingOf(shown));
  const limits = limitWords(shown);
  const all = sum(sides.map(({ table }) => table.rows));
  const counted = passing === all ? `All ${formatCountOf(all, 'interaction')}` : `${formatCount(passing)} of ${formatCountOf(all, 'interaction')}${limits === '' ? '' : `, with ${limits}`}`;
  if (of === null) return `${counted}, counted by sender and receiver.`;
  const strongest = of.interactions > options.top ? `the ${formatCount(options.top)} strongest by ${rankingWords(shown)} of ${formatCount(of.interactions)} ligands with their receptor` : 'every one of them';
  const across = of.pairs > options.top ? `, in ${formatCount(options.top)} of the ${formatCount(of.pairs)} pairs of types they pass in` : '';
  return `${counted}: ${strongest}${across}.`;
}

/**
 * The line of what is shown and the facts behind its (i).
 *
 * @param {Shown} shown
 * @returns {import('../shared/result-facts.js').ResultSay}
 */
export function wordsOf(shown) {
  const { sides, of, options } = shown;
  const passing = sum(passingOf(shown));
  const all = sum(sides.map(({ table }) => table.rows));
  const types = new Set(sides.flatMap(({ table }) => table.types)).size;
  const caution = /** @type {'info'} */ ('info');
  let text;
  if (passing === 0) text = 'No interaction passes';
  else if (sides.length > 1) text = 'Two rankings, not a test';
  else if (of !== null && of.interactions > options.top) text = `${formatCount(options.top)} strongest of ${formatCount(of.interactions)}`;
  else if (of !== null) text = `${formatCountOf(of.interactions, 'interaction')} · ${formatCountOf(of.pairs, 'pair')}`;
  // Two counts of six digits fill the line in the sidebar; the plot's axes name the types.
  else if (passing < all) text = `${formatCount(passing)} of ${formatCountOf(all, 'interaction')}`;
  else text = `${formatCountOf(all, 'interaction')} · ${formatCountOf(types, 'type')}`;
  return {
    text,
    facts: [
      ...(sides.length > 1 ? [{ label: 'Side by side', value: SIDE_BY_SIDE, tone: caution }] : []),
      { label: 'Shown', value: passing === 0 ? `None of ${formatCountOf(all, 'interaction')} has ${limitWords(shown)}: raise the limit, or choose other types or genes.` : shownWords(shown) },
      { label: 'Read from', value: `${sides.map(({ read }) => readWords(read)).join('; ')}.` },
      ...listsOf(shown).map(list => ({ label: 'List', value: fileWords(list) })),
      ...notesOf(shown).map(value => ({ label: 'Note', value })),
      { label: 'It says', value: WHAT_IT_SAYS, tone: caution },
    ],
  };
}

/** What a run's own notes say, each once; of two results, whose it is. */
function notesOf({ sides }) {
  return sides.flatMap(({ name, read }) => read.notes.map(note => (sides.length === 1 ? note : `${name}: ${note}`)));
}

/**
 * The expanded view's statistics, as facts (`ui/components/controls.js` `renderFactList`).
 *
 * @param {Shown} shown
 * @returns {Array<{label: string, value: string, href?: string}>}
 */
export function statisticsOf(shown) {
  const { sides } = shown;
  const passing = passingOf(shown);
  return [
    ...sides.flatMap(({ name, read, table, shuffles }, at) => [
      ...(sides.length === 1 ? [] : [{ label: 'Result', value: name }]),
      { label: 'Read from', value: readWords(read) },
      { label: 'List', value: fileTitle(read.list) },
      { label: 'Interactions', value: `${formatCount(passing[at])} of ${formatCount(table.rows)}` },
      { label: 'Cell types', value: formatCount(table.types.length) },
      { label: 'Shuffles', value: shuffles === null ? 'None: no CellPhoneDB p' : formatCount(shuffles) },
    ]),
    ...listsOf(shown).flatMap(fileTerms),
    ...notesOf(shown).map(value => ({ label: 'Note', value })),
    ...(sides.length === 1 ? [] : [{ label: 'Side by side', value: SIDE_BY_SIDE }]),
    { label: 'It says', value: WHAT_IT_SAYS },
  ];
}
