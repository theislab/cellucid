/**
 * @fileoverview An enrichment's answer as it is read: the order of its sets,
 * the genes that make a set's, its running-score curve, the sets a plot shows,
 * the rows of sets somebody names and the CSV with the library's credit. What is said of it in words:
 * `enrichment-words.js`.
 *
 * What is kept is each column's numbers once and the sets' genes once
 * (`Enrichment`); a leading edge or a curve is taken from them when it is
 * asked for.
 *
 * **A set's place never moves.** `strongestFirst` orders a column by what the
 * first draws know: the sets they cannot tell from the strongest there are, by
 * their effect, then the others by p. The second stage writes the p-values of
 * the first of these, so a table read while they come stays as it is.
 *
 * Pure (importable in Node).
 *
 * @module analysis/enrichment/enrichment-table
 */

import { leadingEdge, runningSum } from '../../../numerics/enrichment/enrichment-score.js';
import { placesOfSet, rankGenes } from '../../../numerics/enrichment/ranking.js';
import { formatCountOf, formatPValue, formatSignificant } from '../../../utils/format-units.js';
import { csvText, toCSVCell } from '../operations/csv-export.js';
import { genesWithValue } from '../operations/gene-set-tests.js';
import { testedAgainst } from './enrichment-library.js';

/**
 * @typedef {import('./enrichment-source.js').EnrichmentColumn & import('./enrichment-run.js').EnrichmentTable} EnrichedColumn
 */

/**
 * @typedef {Object} Enrichment - What a run gives and a session keeps
 * @property {'gsea'|'ora'|'ulm'} method
 * @property {Record<string, any>} parameters - The options it ran with, its library file by its full name
 * @property {any} filters - A list: the filters its genes passed (`ListFilters`), or a program's list's length (`ProgramLists`); null: no list
 * @property {{analysis: 'markers'|'differential'|'programs', result?: string, of: string, within: ReturnType<typeof import('../shared/cells-taken.js').cellsOfResult>, scope: string|null, grouping: import('../shared/dendrogram-order.js').Grouping|null, matrix: string, foldChange: import('../operations/gene-statistics.js').FoldChange|null, read: import('./enrichment-source.js').SourceRead, notes: string|null, notTested: import('./enrichment-source.js').EnrichmentSource['notTested'], cells: boolean, lists: string|null}} source -
 *   The result read; `within`: the cells it is of; `scope`: its Cells or Within, for another analysis of the same ones; `matrix`: the option it ran with, whose genes `genes` are; `cells`: its test took each cell as an observation
 * @property {import('./enrichment-words.js').EnrichmentLibrary} library
 * @property {{text: string, note: string|null}} found - The library's genes in the data, in words
 * @property {string[]} genes - The result's genes, in the dataset's order
 * @property {import('./enrichment-steps.js').SetsOnGenes|import('../../../data/library/network-genes.js').NetworkOnGenes} sets
 * @property {EnrichedColumn[]} columns
 */

/** The effect of a set by method: the array of a column that holds it, and its name on an axis and in a table. */
export const EFFECTS = Object.freeze({
  gsea: { key: 'nes', label: 'NES' },
  ora: { key: 'fold', label: 'Fold enrichment' },
  ulm: { key: 'score', label: 'Activity score' },
});

/** @param {Enrichment} enrichment */
export const effectLabel = ({ method }) => EFFECTS[method].label;

/** Each set's effect in a column: NES, fold enrichment or activity score. */
export const effectsOf = ({ method }, column) => column[EFFECTS[method].key];

/**
 * What `make` makes of `arrays`, made once in `cache`. It is kept by every
 * array it is made of, never by the column or by one array of it: a result
 * read back from a session holds one array wherever two of its columns, or
 * two results, have equal ones.
 *
 * @template T
 * @param {WeakMap<object, any>} cache
 * @param {ReadonlyArray<object>} arrays
 * @param {() => T} make
 * @returns {T}
 */
function madeOnce(cache, arrays, make) {
  let kept = cache;
  arrays.forEach((array, at) => {
    if (!kept.has(array)) kept.set(array, at < arrays.length - 1 ? new WeakMap() : make());
    kept = kept.get(array);
  });
  return /** @type {any} */ (kept);
}

/** Columns' orders. A run writes p on into the array it gave (module overview), so an order stays as its column's first draws made it. */
const orders = new WeakMap();

/**
 * A column's sets, strongest first (module overview), as places in its table.
 * A set whose p cannot be taken comes last.
 *
 * @param {Enrichment} enrichment
 * @param {EnrichedColumn} column
 * @returns {Int32Array}
 */
export function strongestFirst(enrichment, column) {
  const effect = effectsOf(enrichment, column);
  const { p, refined = null } = column;
  return madeOnce(orders, [effect, p, refined ?? p], () => {
    const strength = place => Math.abs(effect[place]) || 0;
    const rank = place => (refined?.[place] === 1 ? 0 : Number.isNaN(p[place]) ? 2 : 1);
    return Int32Array.from(column.set.keys()).sort((a, b) => (
      rank(a) - rank(b) || (rank(a) === 1 ? p[a] - p[b] : 0) || strength(b) - strength(a) || a - b
    ));
  });
}

/** Columns' rankings, by their values and then by the score weight. */
const rankings = new WeakMap();

/** A column's ranking, as its run made it: `genes` their places in the result's list. */
function rankingOf({ parameters }, column) {
  /** @type {Map<number, ReturnType<typeof genesWithValue> & {ranked: ReturnType<typeof rankGenes>}>} */
  const byWeight = madeOnce(rankings, [column.values], () => new Map());
  let ranking = byWeight.get(parameters.weight);
  if (ranking === undefined) {
    const held = genesWithValue(column.values);
    ranking = { ...held, ranked: rankGenes(held.values, parameters.weight) };
    byWeight.set(parameters.weight, ranking);
  }
  return ranking;
}

/** @typedef {import('./enrichment-steps.js').SetsOnGenes} SetsOnGenes */
/** @typedef {import('../../../data/library/network-genes.js').NetworkOnGenes} NetworkOnGenes */

/** The genes of a set, places in the result's list. @param {SetsOnGenes} sets @param {number} set */
const genesOfSet = ({ setStart, setGene }, set) => setGene.subarray(setStart[set], setStart[set + 1]);

/** Where a set's genes stand in a column's ranking. */
function placesIn({ sets }, { placeOf, ranked }, set) {
  return placesOfSet(genesOfSet(/** @type {SetsOnGenes} */ (sets), set).map(gene => placeOf[gene]), ranked.placeOf);
}

/** @type {WeakMap<NetworkOnGenes, number[][]>} */
const targets = new WeakMap();

/** The edges of each source of a network. @param {NetworkOnGenes} network */
function edgesBySource(network) {
  let edges = targets.get(network);
  if (edges === undefined) {
    edges = network.names.map(() => []);
    for (let edge = 0; edge < network.source.length; edge++) edges[network.source[edge]].push(edge);
    targets.set(network, edges);
  }
  return edges;
}

/**
 * The genes that make a set's result, the one that weighs most first: a
 * ranking's leading edge, a list's genes that are in the set, a source's
 * targets that pull its score its way.
 *
 * @param {Enrichment} enrichment
 * @param {EnrichedColumn} column
 * @param {number} place - In the column's table
 * @returns {string[]}
 */
export function genesBehind(enrichment, column, place) {
  const { method, sets, genes } = enrichment;
  const set = column.set[place];
  if (method === 'gsea') {
    const ranking = rankingOf(enrichment, column);
    return Array.from(leadingEdge(placesIn(enrichment, ranking, set), ranking.ranked.weights), at => genes[ranking.genes[ranking.ranked.order[at]]]);
  }
  const { values } = column;
  if (method === 'ora') {
    const hits = Array.from(genesOfSet(/** @type {SetsOnGenes} */ (sets), set)).filter(gene => column.state[gene] === 2);
    return hits.sort((a, b) => Math.abs(values[b]) - Math.abs(values[a]) || a - b).map(gene => genes[gene]);
  }
  const side = Math.sign(column.score[place]);
  const network = /** @type {NetworkOnGenes} */ (sets);
  const pulls = edgesBySource(network)[set]
    .map(edge => ({ gene: network.gene[edge], pull: network.weight[edge] * values[network.gene[edge]] * side }))
    .filter(({ pull }) => pull > 0);
  return pulls.sort((a, b) => b.pull - a.pull || a.gene - b.gene).map(({ gene }) => genes[gene]);
}

/** How many genes `genesBehind` gives, without naming them; null where that takes as long as naming them. */
export function countBehind({ method }, column, place) {
  if (method === 'gsea') return column.edge[place];
  return method === 'ora' ? column.overlap[place] : null;
}

/**
 * A set's running score down a column's ranking, as fgsea's
 * `plotEnrichmentData` gives it, with its genes and the ranking's values.
 *
 * @param {Enrichment} enrichment
 * @param {EnrichedColumn} column
 * @param {number} place
 */
export function curveOf(enrichment, column, place) {
  const ranking = rankingOf(enrichment, column);
  const { order, weights } = ranking.ranked;
  const places = placesIn(enrichment, ranking, column.set[place]);
  const { at, sum } = runningSum(places, weights);
  return {
    at, sum, places,
    genes: Array.from(places, each => enrichment.genes[ranking.genes[order[each]]]),
    values: Float64Array.from(order, each => ranking.values[each]),
  };
}

/** What the names of a file's sets all begin with ("HALLMARK_"), '' when nothing. */
function sharedPrefix(names) {
  if (names.length < 2) return '';
  let shared = names[0];
  for (const name of names) while (!name.startsWith(shared)) shared = shared.slice(0, -1);
  return shared.slice(0, shared.lastIndexOf('_') + 1);
}

/** @type {WeakMap<string[], string[]>} */
const labels = new WeakMap();

/**
 * The sets' names as a person reads them: without what they all begin with,
 * their underscores as spaces, their letters as the file has them.
 *
 * @param {Enrichment} enrichment
 * @returns {string[]} One a set of the library
 */
export function setLabels({ sets: { names } }) {
  let words = labels.get(names);
  if (words === undefined) {
    const { length } = sharedPrefix(names);
    words = names.map(name => name.slice(length).replaceAll('_', ' ').trim() || name);
    labels.set(names, words);
  }
  return words;
}

/** The sets shown a column when none is asked for: enough of each of several to tell them apart, ten of one. */
const topSetsOf = ({ topSets }, columns) => topSets ?? (columns === 1 ? 10 : 3);

/**
 * @typedef {Object} MarksPicture - What the plot of marks draws (`plots/types/enrichment-plot.js`): a mark a set and column, set-major
 * @property {'dots'|'bars'} layout
 * @property {string} effectLabel
 * @property {boolean} signed - An effect has a side
 * @property {number} effectFrom - The low end of the colors of an effect without one
 * @property {string} strengthLabel - What a mark's size says, over its legend
 * @property {string} strengthShort - The same in a word or two, inside a line
 * @property {Array<{name: string, label: string}>} sets - Top to bottom
 * @property {Array<{name: string}>} columns
 * @property {Float64Array} effect - NaN where there is none
 * @property {Float64Array} strength - How sure a mark is, small where it is: an adjusted p, or a rank between 0 and 1
 * @property {Array<string[]|null>} facts - What a mark's hover says under its names, a line each; null where there is no mark
 * @property {string} absentText - What the hover says there
 * @property {string} emptyText - What stands in the place of a plot with no set
 * @property {string} [credit] - Where the figure leaves the app: whose sets they are, at its foot
 */

/**
 * @typedef {MarksPicture & {sets: Array<{set: number, name: string, label: string}>,
 *   columns: Array<{name: string, up: string, down: string}>, pending: Uint8Array}} EnrichmentPicture - What the plot draws;
 *   `set`: its place in the library; `pending`: the second stage writes this mark's p yet
 */

/** How the plot words an enrichment's marks: their size is the adjusted p, and a fold enrichment starts at 1. */
const PLOT_WORDS = Object.freeze({ strengthLabel: 'Adjusted p', strengthShort: 'adj. p', effectFrom: 1, absentText: 'not tested', emptyText: 'No set to show' });

/**
 * The strongest sets of each column, and what every column says of them.
 *
 * @param {Enrichment} enrichment
 * @param {{sense: 'both'|'up'|'down', topSets: number|null}} display
 * @returns {EnrichmentPicture}
 */
export function pictureOf(enrichment, { sense, topSets }) {
  const { method, columns, sets } = enrichment;
  const signed = method !== 'ora';
  const top = topSetsOf({ topSets }, columns.length);
  const shown = new Set();
  for (const column of columns) {
    const effect = effectsOf(enrichment, column);
    const isWanted = place => (signed ? effect[place] !== 0 && !Number.isNaN(effect[place]) && (sense === 'both' || (effect[place] > 0) === (sense === 'up')) : column.overlap[place] > 0);
    let taken = 0;
    for (const place of strongestFirst(enrichment, column)) {
      if (taken === top) break;
      if (!isWanted(place)) continue;
      shown.add(column.set[place]);
      taken++;
    }
  }
  const words = setLabels(enrichment);
  let rows = [...shown];
  if (columns.length === 1) {
    const effect = effectsOf(enrichment, columns[0]);
    const effectOf = new Map(Array.from(columns[0].set, (set, place) => [set, effect[place]]));
    rows = rows.sort((a, b) => effectOf.get(b) - effectOf.get(a));
  }
  const width = columns.length;
  const picture = {
    layout: /** @type {'dots'|'bars'} */ (width === 1 ? 'bars' : 'dots'),
    effectLabel: effectLabel(enrichment), signed, ...PLOT_WORDS,
    sets: rows.map(set => ({ set, name: sets.names[set], label: words[set] })),
    columns: columns.map(({ name, up, down }) => ({ name, up, down })),
    effect: new Float64Array(rows.length * width).fill(NaN),
    strength: new Float64Array(rows.length * width).fill(NaN),
    pending: new Uint8Array(rows.length * width),
    facts: new Array(rows.length * width).fill(null),
  };
  const rowOf = new Map(rows.map((set, row) => [set, row]));
  columns.forEach((column, c) => {
    const effect = effectsOf(enrichment, column);
    column.set.forEach((set, place) => {
      const row = rowOf.get(set);
      if (row === undefined) return;
      const at = row * width + c;
      picture.effect[at] = effect[place];
      picture.strength[at] = column.adjusted[place];
      picture.pending[at] = column.pending?.[place] ?? 0;
      picture.facts[at] = [
        `${picture.effectLabel} ${formatSignificant(effect[place])}`,
        `adjusted p ${formatPValue(column.adjusted[place])}${picture.pending[at] === 1 ? ' (refining)' : ''}`,
        formatCountOf(column.size[place], 'gene'),
      ];
    });
  });
  return picture;
}

/** The numbers of a set in the table a file, an AnnData and an agent get, by method: each by its name there, and the array of a column that holds it. */
export const NUMBERS_OF_SET = Object.freeze({
  gsea: Object.freeze({ size: 'size', es: 'es', nes: 'nes', pval: 'p', padj: 'adjusted', log2err: 'log2err' }),
  ora: Object.freeze({ size: 'size', overlap: 'overlap', fold_enrichment: 'fold', pval: 'p', padj: 'adjusted' }),
  ulm: Object.freeze({ size: 'size', score: 'score', pval: 'p', padj: 'adjusted' }),
});

/** The names of the numbers a set has, in the table's order. */
export const numberNames = ({ method }) => Object.keys(NUMBERS_OF_SET[method]);

/** The numbers of a set, as `numberNames` names them; null where there is none. */
export const numbersOf = ({ method }, column, place) => Object.values(NUMBERS_OF_SET[method]).map(array => {
  const value = column[array][place];
  return Number.isFinite(value) ? value : null;
});

/** A set's name as it is matched: any case, its underscores as spaces. */
const matchedName = name => name.trim().toLowerCase().replaceAll('_', ' ');

/**
 * The sets somebody names, by their name in the library or as a person reads
 * it (`setLabels`), whatever the case.
 *
 * @param {Enrichment} enrichment
 * @param {ReadonlyArray<string>} asked
 * @returns {{names: string[], unmatched: string[]}} `names`: the library's, in the order asked, each once
 */
export function setsNamed(enrichment, asked) {
  const { names } = enrichment.sets;
  const known = new Map();
  for (const list of [setLabels(enrichment), names]) list.forEach((name, set) => known.set(matchedName(name), names[set]));
  const found = asked.map(name => (names.includes(name) ? name : known.get(matchedName(name)) ?? null));
  return { names: [...new Set(found.filter(name => name !== null))], unmatched: asked.filter((_name, at) => found[at] === null) };
}

/**
 * The rows of named sets in every column, each set's numbers and the genes
 * behind it; a set the test left out has its row too, with why.
 *
 * @param {Enrichment} enrichment
 * @param {ReadonlyArray<string>} sets - By their names in the library
 * @param {{genes: number}} how - How many of the genes behind a set are named
 * @returns {{columns: string[], rows: Array<Array<string|number|null>>}}
 */
export function namedSetsTable(enrichment, sets, { genes }) {
  const leftOut = `Left out: ${testedAgainst(enrichment).leftOut(enrichment.parameters)} here`;
  const numbers = numberNames(enrichment);
  return {
    columns: ['set', 'group', ...numbers, 'strongest_genes', 'not_tested_because'],
    rows: sets.flatMap(name => {
      const set = enrichment.sets.names.indexOf(name);
      return enrichment.columns.map(column => {
        const place = column.set.indexOf(set);
        return place < 0 ? [name, column.name, ...numbers.map(() => null), null, leftOut]
          : [name, column.name, ...numbersOf(enrichment, column, place), genesBehind(enrichment, column, place).slice(0, genes).join(', '), null];
      });
    }),
  };
}

/**
 * The whole table as CSV, in steps: first the credit, a line each behind a
 * `#` (pandas `comment='#'`, R `comment.char="#"`), then a row a group and
 * set, strongest first, with the genes that make it.
 *
 * @param {Enrichment} enrichment
 * @param {{idOf: (gene: string) => string, credit: string[]}} words - `idOf`: a gene's identifier, as every file names it
 * @returns {Generator<void, Blob, void>}
 */
export function* csvSteps(enrichment, { idOf, credit }) {
  const parts = [`${credit.map(line => `# ${line}`).join('\n')}\n${['group', 'set', ...numberNames(enrichment), 'genes'].join(',')}\n`];
  let rows = [];
  for (const column of enrichment.columns) {
    const group = csvText(column.name);
    for (const place of strongestFirst(enrichment, column)) {
      rows.push(`${group},${csvText(enrichment.sets.names[column.set[place]])},${numbersOf(enrichment, column, place).map(toCSVCell).join(',')},${csvText(genesBehind(enrichment, column, place).map(idOf).join(';'))}\n`);
      if (rows.length === 1000) {
        parts.push(rows.join(''));
        rows = [];
      }
      yield;
    }
  }
  parts.push(rows.join(''));
  return new Blob(parts, { type: 'text/csv' });
}
