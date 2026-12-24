/**
 * @fileoverview What the Communication page draws of one or two tables of
 * ligand-receptor interactions (`compute/interactions.js`): how many
 * interactions each two cell types have, and the strongest interactions of
 * some types.
 *
 * - **Pairs of types** (`typesPicture`): a sender a row, a receiver a column,
 *   the color how many interactions pass the filters. A second result stands
 *   beside the first, its receivers as a second block of columns, over the
 *   same types, one color scale for both.
 * - **Interactions** (`interactionsPicture`): the `top` strongest that pass,
 *   each by its strongest row; across them the pairs of types they are
 *   strongest in, at most `top` too: first the one each interaction is
 *   strongest in, then the next strongest. An interaction that passes in one
 *   pair is drawn in every pair shown, as LIANA draws it, so its color and
 *   size say where else it stands and how weakly. A second result has a
 *   column beside each of the first's.
 *
 * Pure (importable in Node).
 *
 * @module analysis/communication/communication-picture
 */

import { log10 } from '../../../numerics/det-math.js';
import { formatCount, formatCountOf, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { escapeHtml } from '../../utils/dom-utils.js';
import { RANKINGS, countsByTypes, orderOf, rowsPassing } from '../../compute/interactions.js';

/** The smallest rank a logarithm is taken of: a rank of 0 is one too small to write. */
const LEAST_RANK = 1e-300;

/**
 * One result as it is drawn.
 *
 * @typedef {Object} Side
 * @property {string} name - What a person knows it by
 * @property {import('../../compute/interactions.js').InteractionTable} table
 * @property {number|null} shuffles - The shuffles behind CellPhoneDB's p; null for none
 */

/** From a sender to a receiver, and from a ligand to its receptor. */
export const arrow = (from, to) => `${from} → ${to}`;

/** The rows' filter the options name; the page's pairs of types are always every one, so a person can come back from a few. */
export function filterOf({ show, from, to, maxSpecificity }, genes) {
  const named = groups => (show === 'pairs' || groups.mode === 'all' ? null : groups.ids);
  return { from: named(from), to: named(to), genes, maxSpecificity };
}

/** The cell types of every side, the first's in their order, then those only another has. */
export function typesOf(sides) {
  return [...new Set(sides.flatMap(({ table }) => table.types))];
}

/**
 * How many interactions each two cell types have, as the dot plot's matrix
 * draws it (`plots/types/dotplot.js`).
 *
 * @param {Side[]} sides
 * @param {import('../../compute/interactions.js').InteractionFilter} filter
 * @param {string[]} [types] - Every type of the sides, in the order drawn
 */
export function typesPicture(sides, filter, types = typesOf(sides)) {
  const count = types.length;
  const across = sides.length * count;
  const color = new Float64Array(across * count).fill(NaN);
  const hover = new Array(color.length);
  sides.forEach(({ name, table }, side) => {
    const place = table.types.map(type => types.indexOf(type));
    const own = table.types.length;
    const passing = countsByTypes(table, rowsPassing(table, 'magnitude', filter));
    const every = countsByTypes(table, orderOf(table, 'magnitude'));
    const placeOf = (sender, receiver) => (side * count + receiver) * count + sender;
    const title = (sender, receiver) => `<b>${escapeHtml(arrow(types[sender], types[receiver]))}</b>${sides.length === 1 ? '' : `<br>${escapeHtml(name)}`}<br>`;
    // A square of a type only the other side has holds no count.
    for (let sender = 0; sender < count; sender++) {
      for (let receiver = 0; receiver < count; receiver++) hover[placeOf(sender, receiver)] = `${title(sender, receiver)}not in this result`;
    }
    for (let at = 0; at < passing.length; at++) {
      const [sender, receiver] = [place[Math.floor(at / own)], place[at % own]];
      const [some, all] = [passing[at], every[at]];
      color[placeOf(sender, receiver)] = some;
      hover[placeOf(sender, receiver)] = `${title(sender, receiver)}${all === 0 ? 'no interaction' : some === all ? formatCountOf(all, 'interaction') : `${formatCount(some)} of ${formatCountOf(all, 'interaction')}`}`;
    }
  });
  return {
    // The dot plot's columns are its genes, its rows its groups: here receivers and senders.
    genes: sides.flatMap(() => types.map(type => `→ ${type}`)), groups: types.map(type => `${type} →`), splits: null,
    geneSets: sides.map(({ name }, side) => ({ name: sides.length === 1 ? '' : name, start: side * count, end: (side + 1) * count })),
    parts: [{ modality: null, fields: false, start: 0, end: across, scale: 0, counted: '', cutoff: 0, values: '' }],
    scales: [{ label: 'Interactions', map: 'Blues', from: 0 }],
    color, hover, layout: 'matrix', swap: false, maxDotSize: 'auto', cellSizePx: 0,
    /** The cell types a mark stands for, by its place across and down. */
    pairAt: (column, row) => ({ from: types[row], to: types[column % count] }),
  };
}

/** Two names as one key, and back: no name holds the character between them. */
const keyOf = (first, second) => `${first}\u0000${second}`;
const textsOf = key => /** @type {[string, string]} */ (key.split('\u0000'));

/** How the plot names its pairs of types: the sender or the receiver they all share is left out, but never both. */
function pairName(pairs) {
  const [senders, receivers] = [new Set(pairs.map(({ from }) => from)), new Set(pairs.map(({ to }) => to))];
  if (pairs.length > 1 && senders.size === 1) return ({ to }) => `→ ${to}`;
  if (pairs.length > 1 && receivers.size === 1) return ({ from }) => `${from} →`;
  return ({ from, to }) => arrow(from, to);
}

/**
 * The strongest of what the sides found, `count` at most, each once by its
 * best value; what is `needed` comes before what is not, whatever its value.
 *
 * @template {{key: string, value: number, needed?: boolean}} T
 * @param {T[][]} found - By side
 * @param {{small: boolean}} ranking
 * @param {number} count
 * @returns {T[]}
 */
function strongestOf(found, { small }, count) {
  // A value that is no number is weaker than every one that is.
  const weight = ({ value }) => (Number.isNaN(value) ? Infinity : small ? value : -value);
  const byValue = (a, b) => (weight(a) === weight(b) ? 0 : weight(a) < weight(b) ? -1 : 1);
  /** @type {Map<string, T>} */
  const best = new Map();
  for (const entry of found.flat()) {
    const held = best.get(entry.key);
    const needed = entry.needed === true || held?.needed === true;
    best.set(entry.key, { ...(held !== undefined && byValue(held, entry) <= 0 ? held : entry), needed });
  }
  return [...best.values()].sort((a, b) => Number(b.needed) - Number(a.needed) || byValue(a, b)).slice(0, count);
}

/** Every interaction among a side's rows (from the strongest on), once, by its strongest row. */
function interactionsAmong({ table: { ligand, receptor, numbers } }, rows, column) {
  const seen = new Set();
  const found = [];
  for (const row of rows) {
    const code = ligand.codes[row] * receptor.texts.length + receptor.codes[row];
    if (seen.has(code)) continue;
    seen.add(code);
    const [from, to] = [ligand.texts[ligand.codes[row]], receptor.texts[receptor.codes[row]]];
    found.push({ key: keyOf(from, to), value: numbers[column][row] });
  }
  return found;
}

/** Where a side holds the interactions `shown`, by their two codes (`ligand * receptors + receptor`): their places among them. */
function placesShown({ table: { ligand, receptor } }, shown) {
  const codeOf = texts => new Map(texts.map((text, code) => [text, code]));
  const [ligands, receptors] = [codeOf(ligand.texts), codeOf(receptor.texts)];
  /** @type {Map<number, number>} */
  const places = new Map();
  shown.forEach(({ key }, at) => {
    const [from, to] = textsOf(key);
    if (ligands.has(from) && receptors.has(to)) places.set(ligands.get(from) * receptor.texts.length + receptors.get(to), at);
  });
  return places;
}

/** The pairs of types a side's rows of the shown interactions are in, by their strongest; the pair an interaction is strongest in is `needed`. */
function pairsAmong({ table: { types, source, target, ligand, receptor, numbers } }, rows, column, places) {
  /** @type {Map<number, {key: string, value: number, needed: boolean}>} */
  const pairs = new Map();
  const met = new Set();
  for (const row of rows) {
    const code = ligand.codes[row] * receptor.texts.length + receptor.codes[row];
    if (!places.has(code)) continue;
    const at = source[row] * types.length + target[row];
    const needed = !met.has(code);
    met.add(code);
    const held = pairs.get(at);
    if (held === undefined) pairs.set(at, { key: keyOf(types[source[row]], types[target[row]]), value: numbers[column][row], needed });
    else if (needed) held.needed = true;
  }
  return [...pairs.values()];
}

/** What a mark's color and size say, by what the rows are ordered by. */
function scaleOf(sides, rankBy) {
  const bySpecificity = { strengthLabel: 'Specificity rank', strengthShort: 'specificity rank', strength: ({ table }, row) => table.numbers.specificity_rank[row] };
  if (rankBy !== 'cellphonedb') {
    return { ...bySpecificity, effectLabel: 'Magnitude (−log10)', effect: ({ table }, row) => -log10(Math.max(table.numbers.magnitude_rank[row], LEAST_RANK)) };
  }
  return {
    // A p is there where the run shuffled the cells: of every result shown, or of none.
    ...(sides.every(({ table }) => table.shuffled) ? { strengthLabel: 'CellPhoneDB p', strengthShort: 'p', strength: (side, row) => shuffledP(side, row) } : bySpecificity),
    effectLabel: 'Mean expression', effect: ({ table }, row) => table.numbers.lr_means[row],
  };
}

/** CellPhoneDB's p of a row as a mark stands for it: where no shuffle reached the mean it is under one of them, never nothing. */
const shuffledP = ({ table, shuffles }, row) => Math.max(table.numbers.cellphone_pvals[row], 1 / shuffles);

/** What a mark's hover says of its row, a line each, under the names. */
function factsOf(side, row) {
  const { numbers, shuffled } = side.table;
  const p = shuffled ? numbers.cellphone_pvals[row] : NaN;
  return [
    `magnitude rank ${formatSignificant(numbers.magnitude_rank[row])}`,
    `specificity rank ${formatSignificant(numbers.specificity_rank[row])}`,
    `mean ${formatSignificant(numbers.lr_means[row])}${Number.isNaN(p) ? '' : `, p ${p === 0 ? `under ${formatSignificant(1 / side.shuffles)}` : formatSignificant(p)}`}`,
    `in ${formatPercent(100 * numbers.ligand_props[row])} and ${formatPercent(100 * numbers.receptor_props[row])} of the cells`,
  ];
}

/**
 * The strongest interactions of some types, as the enrichment's plot draws
 * them (`plots/types/enrichment-plot.js`): interactions down, pairs of types
 * across, bars for one pair.
 *
 * @param {Side[]} sides
 * @param {import('../../compute/interactions.js').InteractionFilter} filter
 * @param {{rankBy: keyof typeof RANKINGS, top: number}} options
 * @param {string[]} [types] - Every type of the sides, in the order drawn
 * @returns {import('../enrichment/enrichment-table.js').MarksPicture & {marks: Array<{side: number, row: number}|null>,
 *   of: {interactions: number, pairs: number}}} `marks`: the row a mark is of; `of`: how many interactions pass, and
 *   how many pairs of types those shown pass in
 */
export function interactionsPicture(sides, filter, { rankBy, top }, types = typesOf(sides)) {
  const ranking = RANKINGS[rankBy];
  const { column } = ranking;
  const passing = sides.map(({ table }) => rowsPassing(table, rankBy, filter));
  const found = sides.map((side, at) => interactionsAmong(side, passing[at], column));
  const shown = strongestOf(found, ranking, top);
  const places = sides.map(side => placesShown(side, shown));
  const paired = sides.map((side, at) => pairsAmong(side, passing[at], column, places[at]));
  const placeOf = ({ from, to }) => types.indexOf(from) * types.length + types.indexOf(to);
  const pairs = strongestOf(paired, ranking, top).map(({ key }) => {
    const [from, to] = textsOf(key);
    return { from, to };
  }).sort((a, b) => placeOf(a) - placeOf(b));
  const width = pairs.length * sides.length;
  const count = shown.length * width;
  const { effect: effectOf, strength: strengthOf, ...labels } = scaleOf(sides, rankBy);
  const effect = new Float64Array(count).fill(NaN);
  const strength = new Float64Array(count).fill(NaN);
  /** @type {Array<string[]|null>} */
  const facts = new Array(count).fill(null);
  /** @type {Array<{side: number, row: number}|null>} */
  const marks = new Array(count).fill(null);
  sides.forEach((side, at) => {
    const { rows, types: own, source, target, ligand, receptor } = side.table;
    const across = new Int32Array(own.length * own.length).fill(-1);
    pairs.forEach(({ from, to }, pair) => {
      const [sender, receiver] = [own.indexOf(from), own.indexOf(to)];
      if (sender >= 0 && receiver >= 0) across[sender * own.length + receiver] = pair * sides.length + at;
    });
    for (let row = 0; row < rows; row++) {
      const x = across[source[row] * own.length + target[row]];
      const y = x < 0 ? undefined : places[at].get(ligand.codes[row] * receptor.texts.length + receptor.codes[row]);
      if (y === undefined) continue;
      const mark = y * width + x;
      effect[mark] = effectOf(side, row);
      strength[mark] = strengthOf(side, row);
      facts[mark] = factsOf(side, row);
      marks[mark] = { side: at, row };
    }
  });
  const named = pairName(pairs);
  return {
    layout: width === 1 ? 'bars' : 'dots', signed: false, effectFrom: 0, ...labels, absentText: 'in too few of the cells', emptyText: 'No interaction passes',
    sets: shown.map(({ key }) => ({ name: arrow(...textsOf(key)), label: arrow(...textsOf(key)) })),
    columns: pairs.flatMap(pair => sides.map(({ name }) => ({ name: sides.length === 1 ? named(pair) : `${named(pair)} · ${name}` }))),
    effect, strength, facts, marks,
    of: { interactions: countOf(found), pairs: countOf(paired) },
  };
}

/** How many of what the sides found are different ones. */
const countOf = found => new Set(found.flat().map(({ key }) => key)).size;
