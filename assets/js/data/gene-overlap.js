/**
 * How many of the genes something is made of the data hold: those a library
 * file names (a model, a network, gene sets, ligand-receptor pairs), or
 * those of a reference dataset's components; and of a file that tells of
 * every gene (their positions), how many of the data's genes it lists. A
 * result rests on these genes, so a form says the number before a run and a
 * result after it. Of a library file both warn where they are few, by one
 * rule. Of a reference's components the number is said and never warned of:
 * no share of them tells labels that are right from labels that are wrong
 * (developer docs, `40_decisions_compute/22_reference_mapping.md`).
 *
 * @module data/gene-overlap
 */

import { formatCount, formatCountOf, formatShare } from '../utils/format-units.js';

/**
 * @typedef {Object} GeneOverlap
 * @property {number|null} held - How many of them the data hold; null while that is known only once a file is downloaded
 * @property {number} of - How many there are
 * @property {string|null} from - The library file that names them; null: they are of the reference's components
 * @property {true} [listed] - The genes are the data's, and `held` those of them `from` lists
 */

/** The share under which few of a file's genes are held: the data are cut to selected genes, or of another organism. */
const FEW = 0.5;

/**
 * Whether the data hold so few of a library file's genes that a person is warned.
 *
 * @param {number} held - Of the file's genes, those of the data
 * @param {number} of - Of the file
 */
export const fewGenesHeld = (held, of) => held < of * FEW;

/** Whose genes they are, in a sentence. */
const owned = ({ from }) => (from === null ? 'the reference\'s components' : from);

/**
 * The few words a status line says of them, of a known length: "4,120/6,147
 * genes" where some are missing, "Up to 6,147 genes" while that is not
 * known; null where every one is held, which needs no word.
 *
 * @param {GeneOverlap} overlap
 * @returns {string|null}
 */
export function genesHeldLine({ held, of, listed }) {
  if (held === null) return listed === true ? null : `Up to ${formatCountOf(of, 'gene')}`;
  return held < of ? `${formatCount(held)}/${formatCountOf(of, 'gene')}` : null;
}

/** The same in full, a part of a longer line; null where every one is held. @param {GeneOverlap} overlap */
export function genesHeldWords(overlap) {
  const { held, of, from, listed } = overlap;
  if (listed === true) return held === null || held === of ? null : `${fewGenesSentence(overlap) === null ? '' : 'only '}${formatCount(held)} of the data's ${formatCountOf(of, 'gene')} listed in ${from}`;
  if (held === null) return `up to ${formatCountOf(of, 'gene')} of ${owned(overlap)}`;
  return held < of ? `${fewGenesSentence(overlap) === null ? '' : 'only '}${formatCount(held)} of the ${formatCountOf(of, 'gene')} of ${owned(overlap)} held` : null;
}

/**
 * The warning before a run on few of a library file's genes, a sentence; null where there is none to give.
 *
 * @param {GeneOverlap} overlap
 */
export function fewGenesSentence({ held, of, from, listed }) {
  if (from === null || held === null || !fewGenesHeld(held, of)) return null;
  if (listed === true) return `Only ${formatShare(held, of)} of the data's genes are in ${from}, so the result would rest on few of them. Choose a file for the organism of the data, or open your own.`;
  const what = 'Read a matrix with every gene, or choose a file for the organism of the data.';
  return held === 0 ? `The data hold none of the genes of ${from}. ${what}`
    : `The data hold only ${formatShare(held, of)} of the genes of ${from}, so the result would rest on few of them. ${what}`;
}

/** The row of a table of facts. @param {GeneOverlap} overlap @returns {{label: string, value: string}} */
export function genesHeldRow({ held, of, from, listed }) {
  return {
    label: from === null ? 'Component genes held' : listed === true ? 'Genes listed' : 'Genes held',
    value: held === null ? `known once downloaded (${formatCountOf(of, 'gene')} to find)` : `${formatCount(held)} of ${formatCount(of)}`,
  };
}
