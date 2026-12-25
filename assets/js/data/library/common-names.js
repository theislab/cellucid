/**
 * The gene a common name is of: `PD-1` of PDCD1, `CD20` of MS4A1, `HER2` of
 * ERBB2, by the library's table of them (`gene-aliases.js`). For a name a
 * person or an agent writes, where no gene of the data has it: the genes of a
 * library file are found by `gene-match.js`, by names of one gene alone.
 *
 * Nothing is guessed. A name is looked for as it is written, then ignoring
 * case, then by its letters and digits (`PD1`, `HER-2`, `TNF-α`), and what it
 * is of at the first of these that finds any is what it means: one gene, or
 * several, which are all told (`CD25` is IL2RA, and ISG20 too). A symbol in
 * use is its gene's before it is a name another goes by.
 *
 * Pure: the table is read, and a dataset's genes given, by `dataset-common-names.js`.
 */

import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { matchGenes } from './gene-match.js';

/** How near a name typed is to one a gene has, the nearest first. */
const ITS_SYMBOL = 0;
const AS_WRITTEN = 1;
const IGNORING_CASE = 2;
const LETTERS_AND_DIGITS = 3;
const GREEK_SHORT = 4;
const BEGINS = 5;

/** The Greek letters genes are named with, by how they are written out. */
const GREEK = Object.freeze({ α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', κ: 'kappa', λ: 'lambda', μ: 'mu', σ: 'sigma', τ: 'tau', ω: 'omega' });
const GREEK_LETTER = new RegExp(`[${Object.keys(GREEK).join('')}]`, 'g');
/** A Greek letter written out, where a symbol has its first letter: `IFN-gamma` is IFNG, `IL-1beta` IL1B. */
const GREEK_WORD = /(alpha|beta|gamma|delta|epsilon|zeta|kappa)(?![a-z])/g;

/** A name in small letters, its Greek letters written out. */
const lowered = name => name.toLowerCase().replace(GREEK_LETTER, letter => GREEK[/** @type {keyof typeof GREEK} */ (letter)]);

/** A name's letters and digits, in small letters: `PD-1` and `pd1` are one. */
const lettersOf = name => {
  const lower = name.toLowerCase();
  // Most names hold nothing else, and there are over a hundred thousand.
  return /^[a-z0-9]*$/.test(lower) ? lower : lowered(lower).replace(/[^a-z0-9]+/g, '');
};

/** Names are kept together by this many of their first letters: what is looked for among the names that begin so. */
const FIRST_LETTERS = 2;

/** How many genes' names are put in the index before the page has a turn: a few milliseconds of work. */
const GENES_A_TURN = 1024;

/**
 * @typedef {Object} CommonNames - The names of an organism's genes, to look one up in
 * @property {string[]} symbols
 * @property {string[]} names - Their full names
 * @property {string[][]} aliases
 * @property {Map<string, Array<{row: number, said: string}>>} byLetters - Every name of every gene, its symbol and its full name among them, by `lettersOf`
 * @property {Map<string, string[]>} byFirst - The keys of `byLetters` by their first letters
 */

/**
 * The names of a table, to look one up in; the page goes on between the parts of the work.
 *
 * @param {import('./gene-aliases.js').GeneAliases} table
 * @returns {Promise<CommonNames>}
 */
export async function indexCommonNames({ symbols, names, aliases }) {
  const byLetters = new Map();
  const byFirst = new Map();
  const put = (said, row) => {
    const letters = lettersOf(said);
    if (letters === '') return;
    const held = byLetters.get(letters);
    if (held !== undefined) {
      held.push({ row, said });
      return;
    }
    byLetters.set(letters, [{ row, said }]);
    if (letters.length < FIRST_LETTERS) return;
    const first = letters.slice(0, FIRST_LETTERS);
    const begun = byFirst.get(first);
    if (begun === undefined) byFirst.set(first, [letters]);
    else begun.push(letters);
  };
  for (let row = 0; row < symbols.length; row++) {
    if (row > 0 && row % GENES_A_TURN === 0) await yieldToMacrotask();
    put(symbols[row], row);
    for (const said of aliases[row]) put(said, row);
    put(names[row], row);
  }
  return { symbols, names, aliases, byLetters, byFirst };
}

/**
 * @typedef {Object} CommonName - A gene a name typed is of
 * @property {string|null} gene - The dataset's name of it; null of a gene the data do not have
 * @property {string} symbol
 * @property {string} said - The name of it that was found, as the library writes it
 * @property {string} about - Its full name
 * @property {boolean} begins - Whether what was typed only begins the name
 * @property {boolean} loosely - Whether what was typed is the name only by its letters and digits (`CD8a_` is CD8A)
 */

/**
 * The common names of a dataset's genes.
 *
 * @param {CommonNames} index
 * @param {import('./gene-match.js').DatasetGenes} dataset
 * @param {import('./gene-names.js').GeneNames|null} [table] - The organism's gene names, for data named by Ensembl ids alone
 * @returns {DatasetCommonNames}
 *
 * @typedef {Object} DatasetCommonNames
 * @property {(typed: string) => CommonName[]} called - The genes `typed` is a name of, all as near to it as each other: one where the
 *   name is clear, several where it is not; empty for a name no gene has
 * @property {(typed: string) => CommonName[]} near - The genes of the data `typed` is a name of or begins one of, nearest first
 */
export function commonNamesIn(index, dataset, table = null) {
  const { symbols, names, aliases, byLetters, byFirst } = index;
  const { geneOf } = matchGenes(symbols, dataset, table);
  const shown = new Set(dataset.names);
  /** Whether `said`, exactly as it is written, is a name of one gene alone. */
  const ofOne = said => {
    const rows = new Set(byLetters.get(lettersOf(said))?.filter(each => each.said === said).map(each => each.row));
    return rows.size === 1;
  };
  // Data named years ago call a gene by a name it had then: that name finds it, where it is of no other gene.
  symbols.forEach((symbol, row) => {
    if (geneOf.has(symbol)) return;
    const held = aliases[row].filter(said => shown.has(said) && ofOne(said));
    if (held.length === 1) geneOf.set(symbol, held[0]);
  });

  /** Every gene `typed` is a name of, or begins one of (`begins`), with how near: the nearest first, each gene once. */
  function found(typed, begins) {
    const text = typed.trim();
    const small = lowered(text);
    const letters = lettersOf(text);
    /** @type {Map<number, {row: number, said: string, near: number}>} */
    const nearest = new Map();
    const take = (key, nearOf) => {
      for (const { row, said } of byLetters.get(key) ?? []) {
        const near = nearOf(said, symbols[row]);
        if (near < (nearest.get(row)?.near ?? BEGINS + 1)) nearest.set(row, { row, said, near });
      }
    };
    if (letters === '') return [];
    take(letters, (said, symbol) => {
      if (lowered(said) !== small) return LETTERS_AND_DIGITS;
      return said === symbol ? ITS_SYMBOL : said === text ? AS_WRITTEN : IGNORING_CASE;
    });
    const short = lettersOf(small.replace(GREEK_WORD, word => word[0]));
    if (short !== letters) take(short, () => GREEK_SHORT);
    if (begins && letters.length >= FIRST_LETTERS) {
      for (const key of byFirst.get(letters.slice(0, FIRST_LETTERS)) ?? []) {
        if (key.length > letters.length && key.startsWith(letters)) take(key, () => BEGINS);
      }
    }
    return [...nearest.values()].sort((a, b) => a.near - b.near || a.said.length - b.said.length || a.row - b.row);
  }

  /** @returns {CommonName} */
  const told = ({ row, said, near }) => ({ gene: geneOf.get(symbols[row]) ?? null, symbol: symbols[row], said, about: names[row], begins: near === BEGINS, loosely: near === LETTERS_AND_DIGITS || near === GREEK_SHORT });

  return Object.freeze({
    called(typed) {
      const all = found(typed, false);
      return all.filter(each => each.near === all[0].near).map(told);
    },
    near(typed) {
      const genes = new Set();
      return found(typed, true).map(told).filter(({ gene }) => gene !== null && !genes.has(gene) && genes.add(gene) !== undefined);
    },
  });
}

/**
 * A gene found by a common name, in a few words beside it: the name, and the symbol where the data call the gene otherwise; its
 * full name where the name found is the one the data have (`IFN-gamma` is IFNG).
 * @param {CommonName} found
 */
export const commonNameNote = ({ gene, symbol, said, about }) => (said === gene ? about : gene === symbol || said === symbol ? said : `${said}, ${symbol}`);

/** The gene of a common name in full, and the names it goes by: "PDCD1: programmed cell death 1". @param {CommonName} found */
export const commonNameTitle = ({ symbol, about }) => `${symbol}: ${about}`;
