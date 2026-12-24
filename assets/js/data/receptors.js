/**
 * @fileoverview The receptors of T and B cells: from a table with a row for
 * each chain (Cell Ranger's `filtered_contig_annotations.csv`, an AIRR
 * rearrangement table) to columns of the cells, first of them each cell's
 * clone.
 *
 * **What a chain is.** A productive one, of a cell and read with confidence
 * where the table says so.
 *
 * **What a clone is.** Within a sample, the table's own (`raw_clonotype_id`,
 * `clone_id`) where it names one: B cells mutate, and the programs that
 * wrote it allow for that. Else the cells whose every chain has the same V
 * gene and the same CDR3, by its nucleotides. Between samples of one donor,
 * two clones are one where a cell of each has the same receptor. Donors
 * have no clone in common.
 *
 * Cell Ranger numbers clones anew in each run, so its names say nothing
 * between samples.
 *
 * **Which cells have none.**
 * - A receptor without a beta, delta or heavy chain says too little: cells
 *   that share an alpha chain may be of several clones, those of MAIT cells
 *   most of all. An alpha chain alone counts where the table's own clone
 *   holds a cell with more.
 * - A receptor of two cells (two beta or two heavy chains, three alpha or
 *   three light chains, or chains of a T and of a B cell) is two cells in one
 *   droplet, unless another cell of the sample has the very same.
 *
 * What was measured for each: developer docs, `41_decisions_clones.md`.
 *
 * Pure.
 *
 * @module data/receptors
 */

import { countNoun, formatCount, formatCountOf } from '../utils/format-units.js';
import { allocateTypedArray } from '../utils/large-arrays.js';

/** The loci, in the order a receptor is said: the chain without a D segment first, as its pairs are written. */
const LOCI = Object.freeze(['TRA', 'TRB', 'TRG', 'TRD', 'IGH', 'IGK', 'IGL']);
/** The loci whose chain tells a clone: with a D segment, one in a cell. */
const TELLING = Object.freeze(new Set(['TRB', 'TRD', 'IGH']));

/**
 * Where a table of chains holds what is read of it, each a column's place.
 *
 * @typedef {object} ChainColumns
 * @property {number} cell
 * @property {number} v
 * @property {number} nt - The CDR3's nucleotides, with the residues that hold it (AIRR's junction); -1: none
 * @property {number} aa - Its amino acids; -1: none
 * @property {number} chain - What names the locus; -1: none
 * @property {number[]} locus - What says it by a gene's name, surest first
 * @property {number} c - -1: none
 * @property {number} clone - The table's own clone; -1: none
 * @property {number[]} weight - How much of the chain was read: molecules, then reads
 * @property {number[]} whether - What must be true of a row
 */

/**
 * The columns of a table of chains, or null for any other table.
 *
 * @param {ReadonlyArray<string>} names
 * @returns {ChainColumns|null}
 */
export function chainColumnsOf(names) {
  const lower = names.map(name => name.trim().toLowerCase());
  const at = (...wanted) => wanted.map(name => lower.indexOf(name)).find(place => place >= 0) ?? -1;
  const all = (...wanted) => wanted.map(name => lower.indexOf(name)).filter(place => place >= 0);
  const cell = at('barcode', 'cell_id', 'cell_barcode');
  const v = at('v_gene', 'v_call');
  // Of AIRR, `cdr3` holds nucleotides; beside `cdr3_nt` it holds amino acids.
  const [nt, aa] = at('cdr3_nt') >= 0 ? [at('cdr3_nt'), at('cdr3', 'cdr3_aa')] : [at('junction', 'cdr3'), at('junction_aa', 'cdr3_aa')];
  if (cell < 0 || v < 0 || (nt < 0 && aa < 0) || at('contig_id', 'sequence_id', 'chain', 'locus') < 0) return null;
  return {
    cell, v, nt, aa,
    chain: at('chain', 'locus'), locus: [...all('c_gene', 'c_call', 'j_gene', 'j_call'), v],
    c: at('c_gene', 'c_call'), clone: at('raw_clonotype_id', 'clone_id', 'clonotype_id'),
    weight: all('umis', 'umi_count', 'duplicate_count', 'reads', 'consensus_count'),
    whether: all('is_cell', 'high_confidence', 'productive'),
  };
}

/**
 * One chain of a cell.
 *
 * @typedef {object} Chain
 * @property {string} locus
 * @property {string} v
 * @property {string} c
 * @property {string} aa
 * @property {string} same - What another chain must have to be the same: its locus, V gene and CDR3
 * @property {number[]} weight
 */

/**
 * @typedef {object} Receptors
 * @property {Array<Chain[]|null>} ofCell - Each cell's chains, the most read of each locus first; null for none
 * @property {Array<string|null>} own - The table's own clone of each cell
 * @property {number} cells - The cells with a chain
 */

/**
 * What a column of the table says at a row, as `read` makes it of the text
 * ('' for none). A text is read once, however many rows hold it.
 *
 * @template T
 * @param {{numbers: Array<Float64Array|null>, text: Array<{codes: Int32Array, labels: string[]}|null>}} table
 * @param {number} at - -1: a column the table lacks
 * @param {(text: string) => T} read
 * @returns {(row: number) => T}
 */
function columnRead(table, at, read) {
  const none = read('');
  if (at < 0) return () => none;
  const text = table.text[at];
  if (text !== null) {
    const said = text.labels.map(label => read(label.trim()));
    return row => (text.codes[row] < 0 ? none : said[text.codes[row]]);
  }
  const numbers = table.numbers[at];
  return row => (numbers === null || Number.isNaN(numbers[row]) ? none : read(String(numbers[row])));
}
const isTrue = said => /^(true|t|yes|1)$/i.test(said);
/** A gene without its allele, the first of several (`IGHV1-2*01,IGHV1-2*02`). */
const geneOf = call => call.split(',')[0].split('*')[0].trim();
const byWeight = (left, right) => {
  for (let at = 0; at < left.weight.length; at++) if (left.weight[at] !== right.weight[at]) return right.weight[at] - left.weight[at];
  return 0;
};
/** A cell's chains by their loci, the most read of each first. */
const inOrder = chains => chains.sort((left, right) => LOCI.indexOf(left.locus) - LOCI.indexOf(right.locus) || byWeight(left, right));

/**
 * @param {{numbers: Array<Float64Array|null>, text: Array<{codes: Int32Array, labels: string[]}|null>}} table - As `readTable` reads it
 * @param {ChainColumns} columns
 * @param {Int32Array} cellOf - The cell of each row, -1 for none
 * @param {number} nCells
 * @returns {Receptors}
 */
export function receptorsOfCells(table, columns, cellOf, nCells) {
  /** @type {Array<Chain[]|null>} */
  const ofCell = new Array(nCells).fill(null);
  const own = new Array(nCells).fill(null);
  let cells = 0;
  const whether = columns.whether.map(at => columnRead(table, at, isTrue));
  const locusOf = text => LOCI.find(locus => text.toUpperCase().startsWith(locus));
  // A chain of parts of two loci (`Multi`) is of none, whatever its genes say.
  const chainOf = columnRead(table, columns.chain, text => (text === '' || /^none$/i.test(text) ? undefined : locusOf(text) ?? null));
  const loci = columns.locus.map(at => columnRead(table, at, locusOf));
  const [ntOf, aaOf] = [columns.nt, columns.aa].map(at => columnRead(table, at, text => text.toUpperCase()));
  const [vOf, cOf] = [columns.v, columns.c].map(at => columnRead(table, at, geneOf));
  const weights = columns.weight.map(at => (table.numbers[at] !== null ? row => table.numbers[at][row] || 0 : columnRead(table, at, text => Number(text) || 0)));
  const cloneOf = columnRead(table, columns.clone, text => (text === '' || /^none$/i.test(text) ? null : text));
  for (let row = 0; row < cellOf.length; row++) {
    const cell = cellOf[row];
    if (cell < 0 || !whether.every(isSo => isSo(row))) continue;
    let locus = chainOf(row);
    for (let at = 0; at < loci.length && locus === undefined; at++) locus = loci[at](row);
    const [nt, aa, v] = [ntOf(row), aaOf(row), vOf(row)];
    if (locus == null || (nt === '' && aa === '')) continue;
    const same = `${locus} ${v} ${nt || aa}`;
    if (ofCell[cell] === null) {
      ofCell[cell] = [];
      cells += 1;
    }
    if (!ofCell[cell].some(chain => chain.same === same)) ofCell[cell].push({ locus, v, c: cOf(row), aa, same, weight: weights.map(weightOf => weightOf(row)) });
    own[cell] ??= cloneOf(row);
  }
  for (const chains of ofCell) if (chains !== null) inOrder(chains);
  return { ofCell, own, cells };
}

/**
 * The receptors of the same cells from several tables (T and B cells apart,
 * a table a sample). A clone's name is its table's own: two tables that name
 * one alike name two clones.
 *
 * @param {Receptors[]} each
 * @returns {Receptors}
 */
export function receptorsTogether(each) {
  if (each.length === 1) return each[0];
  const nCells = each[0].ofCell.length;
  const ofCell = new Array(nCells).fill(null);
  const own = new Array(nCells).fill(null);
  let cells = 0;
  each.forEach((receptors, at) => {
    for (let cell = 0; cell < nCells; cell++) {
      const chains = receptors.ofCell[cell];
      if (chains === null) continue;
      if (ofCell[cell] === null) cells += 1;
      const before = ofCell[cell] ?? [];
      ofCell[cell] = inOrder([...before, ...chains.filter(({ same }) => !before.some(chain => chain.same === same))]);
      if (receptors.own[cell] !== null) own[cell] ??= `${at}\t${receptors.own[cell]}`;
    }
  });
  return { ofCell, own, cells };
}

const tells = chains => chains.some(({ locus }) => TELLING.has(locus));
/** Whether a receptor is more than one cell has: of the chains that tell a clone one is read of a cell, of the others up to two. */
function isOfTwoCells(chains) {
  let telling = 0;
  let mixed = false;
  for (const { locus } of chains) {
    if (TELLING.has(locus)) telling += 1;
    if (locus[0] !== chains[0].locus[0]) mixed = true;
  }
  return telling > 1 || chains.length - telling > 2 || mixed;
}

/** Texts as numbers, each its place among the different ones; -1 for null. */
function numbered(texts) {
  const places = new Map();
  return {
    of: Int32Array.from(texts, text => {
      if (text === null) return -1;
      const known = places.get(text);
      if (known !== undefined) return known;
      places.set(text, places.size);
      return places.size - 1;
    }),
    count: () => places.size,
  };
}

/** How many times each key is met. */
function counted() {
  /** @type {Map<number, number>} */
  const counts = new Map();
  return { add: key => { counts.set(key, (counts.get(key) ?? 0) + 1); }, of: key => counts.get(key) ?? 0 };
}

/**
 * @typedef {object} Clones
 * @property {Int32Array} cloneOf - Each cell's place in `names`, -1 for none
 * @property {string[]} names - A donor's together, its largest first
 * @property {Float64Array} size - The cells of its clone in its own sample; NaN for none
 * @property {number} twoCells - Cells without a clone whose receptor is of two cells
 * @property {number} oneChain - Cells without a clone for having no beta, delta or heavy chain
 * @property {number} joined - Clones found in several samples of a donor
 */

/**
 * @param {Receptors} receptors
 * @param {{sampleOf?: ArrayLike<number>|null, donorOf?: ArrayLike<number>|null, sampleNames?: ReadonlyArray<string>|null, donorNames?: ReadonlyArray<string>|null}} [of] -
 *   Each cell's sample and donor by their places (-1: none), null where the cells are of one sample, or where nothing says the donor:
 *   then no two samples have a clone in common
 * @returns {Clones}
 */
export function clonesOf({ ofCell, own }, { sampleOf = null, donorOf = null, sampleNames = null, donorNames = null } = {}) {
  const nCells = ofCell.length;
  // The same number for two cells whose every chain is the same.
  const receptor = numbered(ofCell.map(chains => (chains === null ? null : chains.length === 1 ? chains[0].same : chains.map(({ same }) => same).sort().join('|'))));
  const named = numbered(own);
  const span = receptor.count() + named.count();
  const sample = cell => (sampleOf === null ? 0 : sampleOf[cell] + 1);
  /** The cells of each receptor in its sample. */
  const alike = counted();
  for (let cell = 0; cell < nCells; cell++) if (receptor.of[cell] >= 0) alike.add(sample(cell) * span + receptor.of[cell]);

  // A clone of a sample, by the table's own name or by the receptor.
  /** @type {Map<number, number>} */
  const numbers = new Map();
  const group = allocateTypedArray(Int32Array, nCells, 'the clone of each cell').fill(-1);
  let twoCells = 0;
  for (let cell = 0; cell < nCells; cell++) {
    if (receptor.of[cell] < 0) continue;
    if (isOfTwoCells(ofCell[cell]) && alike.of(sample(cell) * span + receptor.of[cell]) < 2) {
      twoCells += 1;
      continue;
    }
    const key = sample(cell) * span + (named.of[cell] < 0 ? receptor.of[cell] : receptor.count() + named.of[cell]);
    if (!numbers.has(key)) numbers.set(key, numbers.size);
    group[cell] = numbers.get(key);
  }
  const told = allocateTypedArray(Uint8Array, numbers.size, 'clones with a chain that tells them');
  for (let cell = 0; cell < nCells; cell++) if (group[cell] >= 0 && tells(ofCell[cell])) told[group[cell]] = 1;
  let oneChain = 0;
  for (let cell = 0; cell < nCells; cell++) {
    if (group[cell] < 0 || told[group[cell]] === 1) continue;
    group[cell] = -1;
    oneChain += 1;
  }

  // One clone in several samples of a donor: joined by a receptor they share.
  const first = Int32Array.from(told, (_, at) => at);
  const root = at => {
    while (first[at] !== at) at = first[at] = first[first[at]];
    return at;
  };
  if (donorOf !== null && sampleOf !== null) {
    /** @type {Map<number, number>} */
    const held = new Map();
    for (let cell = 0; cell < nCells; cell++) {
      if (group[cell] < 0 || !(donorOf[cell] >= 0) || !tells(ofCell[cell])) continue;
      const key = donorOf[cell] * span + receptor.of[cell];
      const [left, right] = [root(held.get(key) ?? group[cell]), root(group[cell])];
      held.set(key, left);
      if (left !== right) first[Math.max(left, right)] = Math.min(left, right);
    }
  }
  for (let cell = 0; cell < nCells; cell++) if (group[cell] >= 0) group[cell] = root(group[cell]);

  const whoseOf = donorOf ?? sampleOf;
  const count = numbers.size;
  const ofClone = (/** @type {any} */ Type, /** @type {string} */ what) => allocateTypedArray(Type, count, `${what} of each clone`);
  const [cells, firstCell, seenIn] = [ofClone(Uint32Array, 'the cells'), ofClone(Int32Array, 'the first cell').fill(-1), ofClone(Int32Array, 'the first sample').fill(-1)];
  const inSeveral = ofClone(Uint8Array, 'the samples');
  const inSample = counted();
  for (let cell = 0; cell < nCells; cell++) {
    const clone = group[cell];
    if (clone < 0) continue;
    cells[clone] += 1;
    if (firstCell[clone] < 0) [firstCell[clone], seenIn[clone]] = [cell, sample(cell)];
    else if (seenIn[clone] !== sample(cell)) inSeveral[clone] = 1;
    inSample.add(sample(cell) * count + clone);
  }
  const whose = clone => whoseOf?.[firstCell[clone]] ?? 0;
  const ordered = Array.from(cells, (_, clone) => clone).filter(clone => cells[clone] > 0)
    .sort((left, right) => whose(left) - whose(right) || cells[right] - cells[left] || firstCell[left] - firstCell[right]);
  // Of one sample and one table, its own names, as another program shows them.
  const keepsNames = whoseOf === null && ordered.every(clone => own[firstCell[clone]] !== null && !own[firstCell[clone]].includes('\t'));
  const whoseNames = donorOf === null ? sampleNames : donorNames;
  const placeOf = ofClone(Int32Array, 'the place').fill(-1);
  const ranks = counted();
  const names = ordered.map((clone, place) => {
    placeOf[clone] = place;
    if (keepsNames) return own[firstCell[clone]];
    ranks.add(whose(clone));
    const name = whoseNames?.[whose(clone)];
    return `${name === undefined ? '' : `${name} `}clone ${ranks.of(whose(clone))}`;
  });
  const cloneOf = allocateTypedArray(Int32Array, nCells, 'the clones of the cells').fill(-1);
  const size = allocateTypedArray(Float64Array, nCells, 'the clone sizes of the cells').fill(NaN);
  for (let cell = 0; cell < nCells; cell++) {
    if (group[cell] < 0) continue;
    cloneOf[cell] = placeOf[group[cell]];
    size[cell] = inSample.of(sample(cell) * count + group[cell]);
  }
  return { cloneOf, names, size, twoCells, oneChain, joined: inSeveral.reduce((sum, is) => sum + is, 0) };
}

/** A cell's chains in words: `TRA + TRB`, `2 TRA + TRB`. */
function chainsSaid(chains) {
  return LOCI.map(locus => [locus, chains.filter(chain => chain.locus === locus).length]).filter(([, count]) => count > 0)
    .map(([locus, count]) => (count === 1 ? locus : `${count} ${locus}`)).join(' + ');
}

/** What is added of a chain, the most read of its loci in a cell. */
const OF_CHAINS = Object.freeze([
  { name: 'TRA', loci: ['TRA'] }, { name: 'TRB', loci: ['TRB'] }, { name: 'TRG', loci: ['TRG'] }, { name: 'TRD', loci: ['TRD'] },
  { name: 'IGH', loci: ['IGH'], constant: true }, { name: 'IG_light', loci: ['IGK', 'IGL'] },
]);

/** Labels by their place, in the order they are first met. */
function coded(texts) {
  const places = new Map();
  const codes = Int32Array.from(texts, text => {
    if (text === null || text === '') return -1;
    if (!places.has(text)) places.set(text, places.size);
    return places.get(text);
  });
  return { codes, labels: [...places.keys()], held: codes.reduce((count, code) => count + Number(code >= 0), 0) };
}

/** What stays with the clones: how many cells have none, and why. Its first sentence is short enough for one line, the rest says it whole. */
function noteOfClones(twoCells, oneChain) {
  const without = [
    [twoCells, countNoun(twoCells, 'doublet'), 'the receptors of two cells in one droplet'],
    [oneChain, 'one chain', 'no beta, delta or heavy chain'],
  ].filter(([cells]) => cells > 0);
  if (without.length === 0) return null;
  return `No clone: ${without.map(([cells, short]) => `${formatCount(cells)} ${short}`).join(', ')}. Without one are ${without.map(([cells, , why]) => `${formatCountOf(cells, 'cell')} with ${why}`).join(', ')}, and every cell no receptor was read of (counted when the receptors were added).`;
}

/**
 * What the receptors say of each cell, as columns to be added.
 *
 * @param {Receptors} receptors
 * @param {Clones} clones
 * @returns {import('./cells-table.js').CellColumn[]}
 */
export function columnsOfReceptors({ ofCell }, { cloneOf, names, size, twoCells, oneChain }) {
  const held = cloneOf.reduce((count, clone) => count + Number(clone >= 0), 0);
  const labeled = (name, texts) => ({ name, numbers: null, ...coded(texts) });
  const main = loci => ofCell.map(chains => chains?.find(({ locus }) => loci.includes(locus)) ?? null);
  const columns = [
    { name: 'clone', numbers: null, codes: cloneOf, labels: names, held, inOrder: true, note: noteOfClones(twoCells, oneChain) },
    { name: 'clone_size', numbers: size, codes: null, labels: [], held, isShown: true },
    labeled('chains', ofCell.map(chains => (chains === null ? null : chainsSaid(chains)))),
    ...OF_CHAINS.flatMap(({ name, loci, constant = false }) => {
      const chains = main(loci);
      return [
        labeled(`${name}_cdr3`, chains.map(chain => chain?.aa ?? null)),
        labeled(`${name}_v`, chains.map(chain => chain?.v ?? null)),
        ...(constant ? [labeled(`${name}_c`, chains.map(chain => chain?.c ?? null))] : []),
      ];
    }),
  ];
  return columns.map((column, at) => ({ at, differ: null, ...column })).filter(column => column.held > 0);
}
