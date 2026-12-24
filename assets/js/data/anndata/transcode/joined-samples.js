/**
 * Several samples as one dataset: whatever files they came in (MatrixMarket
 * sets, 10x and Loom files, `.h5ad`), their cells one sample under the other,
 * as `anndata.concat(samples, label="sample", index_unique="_")` has them.
 * Tables only: which entry goes where is read off `genesOf`, and the matrices
 * stream through the one pass every transcoded matrix takes
 * (`matrix-market.js` `collectMatrix`).
 *
 * - **Cells** keep their sample's order and are named `<name>_<sample>`, every
 *   one of them, so a barcode two samples share is two names. `sample` is a
 *   categorical column, its categories in the samples' order; a file's own
 *   column of that name is kept as `sample_in_file`.
 * - **Genes** are those every sample has, in the first sample's order, matched
 *   by their ids (by their names where a list has no ids): what a count of 0 means is known only where the gene was
 *   counted. How many fell away, and whose lists lack them, is said; where it
 *   is more than one in ten, that the samples were counted against different
 *   references is said too.
 * - **Columns of the cells** are kept whether every sample has them or not: a
 *   cell of a sample without one has no value there, and that is said.
 * - **What each sample was given for itself** is left out and said: its
 *   embeddings and its clusters (`utils/field-names.js` `fieldRole`), whose
 *   places and numbers mean nothing beside another sample's. Those one table
 *   gives several samples (a study's `metadata.csv`) are of all their cells
 *   together and are kept, as an annotation is.
 * - **Refused**, in a sentence: samples that share no gene id, a list that
 *   names a gene twice where the lists differ, samples that measured different
 *   kinds of features, and two files of the same cells.
 *
 * @module data/anndata/transcode/joined-samples
 */

import { RObjectRefusal } from './refusals.js';
import { compareCodePoints } from '../../data-mapping.js';
import { fieldRole } from '../../../utils/field-names.js';
import { ensemblAccession } from '../../gene-sets/ensembl-id.js';
import { countNoun, formatCount, formatCountOf, formatNamesTogether } from '../../../utils/format-units.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';

/** The column that says which sample a cell is of. */
export const SAMPLE_COLUMN = 'sample';
/** What a file's own column of that name is kept as. */
const OWN_SAMPLE_COLUMN = 'sample_in_file';
/** More of the genes than this fallen away: the samples were counted against different references. */
const DIFFERENT_REFERENCES = 0.1;
/** A droplet's barcode, one of millions: the same list of them is the same cells. The wells of a plate have the same names on every plate, by a number or a barcode of a few letters. */
const DROPLET = /^[ACGTN]{12,}/i;

/**
 * What a sample's lists say, read before its matrix.
 *
 * @typedef {Object} SampleLists
 * @property {string} name - What tells it from the others (`folder-samples.js`)
 * @property {string} path - The file its matrix is in
 * @property {string[]} cells - Its cells' names, in the matrix's order
 * @property {SampleFeatures} features
 * @property {number} entries - What its matrix stores
 *
 * @typedef {Object} SampleFeatures
 * @property {string[]} ids - What tells a gene from the others: its id, else its name
 * @property {string[]} names
 * @property {string[]|null} types - Of what kind each is, where the list says it
 * @property {Array<{name: string, values: string[]}>} columns - What else it says of them
 * @property {boolean} [named] - The ids are the names: the list has no ids
 *
 * What a sample says of its cells.
 * @typedef {Object} SampleCells
 * @property {string} name
 * @property {string[]} cells
 * @property {Array<{name: string, column: Object, table?: string}>} columns - Of its cells, as a model has them (`anndata-model.js`);
 *   `table`: the file of a table beside the matrix it is of, which may be another sample's too
 * @property {Array<{name: string, table?: string, columns?: number, values?: Float64Array}>} embeddings - By name; those of a
 *   `table` with their values, one column after the other
 */

/** The refusal of samples that cannot be one dataset, and what to do instead. */
function refused(message, reason) {
  return new RObjectRefusal(`${message} Open the samples one at a time, or keep in the folder only those that belong together.`, { reason });
}

/** The kinds of features a list names, in order of first appearance; a list that names none is of genes. */
const kindsOf = types => (types === null ? ['Gene Expression'] : [...new Set(types)]);

/** That every sample measured the same kinds of features: what one has and another lacks is refused by name. */
function requireSameKinds(samples) {
  const kinds = samples.map(sample => kindsOf(sample.features.types));
  const every = [...new Set(kinds.flat())];
  for (const kind of every) {
    const without = samples.filter((_, i) => !kinds[i].includes(kind));
    if (without.length === 0) continue;
    const some = without.length < samples.length / 2 ? without : samples.filter(sample => !without.includes(sample));
    throw refused(some === without
      ? `${formatNamesTogether(some.map(sample => sample.name))} ${some.length === 1 ? 'has' : 'have'} no ${kind} features, which the other samples have.`
      : `Only ${formatNamesTogether(some.map(sample => sample.name))} ${some.length === 1 ? 'has' : 'have'} ${kind} features.`, 'samples-other-features');
  }
}

/** Two of the samples that are of the same cells, or null: the same names in the same order, of droplets or with as many stored values. */
function sameCells(samples) {
  const seen = new Map();
  for (const sample of samples) {
    const { cells } = sample;
    if (cells.length < 2) continue;
    const key = `${cells.length}\n${cells[0]}\n${cells[cells.length >> 1]}\n${cells[cells.length - 1]}`;
    for (const other of seen.get(key) ?? []) {
      if ((other.entries === sample.entries || DROPLET.test(cells[0])) && cells.every((cell, i) => cell === other.cells[i])) return [other, sample];
    }
    seen.set(key, [...(seen.get(key) ?? []), sample]);
  }
  return null;
}

/**
 * Whether a list of names is one of ids: every one is an Ensembl accession.
 *
 * @param {ReadonlyArray<string>} names
 */
export const areGeneIds = names => names.length > 0 && names.every(name => ensemblAccession(name) !== null);

/** Whether two feature lists are one list: the same ids in the same order. */
const sameList = (a, b) => a === b || (a.length === b.length && a.every((id, i) => id === b[i]));

/**
 * Whether two samples' feature lists say the same: such a list is held once,
 * however many samples have it.
 *
 * @param {SampleFeatures} a
 * @param {SampleFeatures} b
 */
export function sameFeatures(a, b) {
  return sameList(a.ids, b.ids) && sameList(a.names, b.names) && (a.types === null) === (b.types === null) && sameList(a.types ?? [], b.types ?? []) &&
    a.named === b.named && a.columns.length === b.columns.length && a.columns.every(({ name, values }, i) => name === b.columns[i].name && sameList(values, b.columns[i].values));
}

/**
 * The features every sample has, by id, in the first's order, and the row of
 * each sample's own features among them.
 *
 * @param {ReadonlyArray<SampleLists>} samples
 * @returns {{kept: number[]|null, genesOf: Array<Int32Array|null>, lacking: number[], all: number, left: string[]}}
 *   `kept`: the first sample's features that are kept (null: all of them); `genesOf`: for each sample, the joined row of
 *   each of its features (-1: left out), null where they are the joined ones as they stand; `lacking`: how many of `all`,
 *   the features any sample has, each lacks; `left`: the names of those left out, the ones most samples have first
 */
function joinedFeatures(samples) {
  // By the ids, as `anndata.concat` matches its samples by the names of their genes; a list without ids is matched by the names in all of them.
  const withoutIds = samples.filter(({ features }) => features.named && !areGeneIds(features.names));
  const byName = withoutIds.length > 0 && !samples.every(({ features }) => features.named);
  const lists = samples.map(({ features }) => (byName ? features.names : features.ids));
  if (lists.every(list => sameList(list, lists[0]))) {
    return { kept: null, genesOf: lists.map(() => null), lacking: lists.map(() => 0), all: lists[0].length, left: [] };
  }
  /** How many samples have each id. Each list names a feature once, so a count is of samples. */
  const held = new Map();
  samples.forEach((sample, i) => {
    const own = new Set();
    for (const id of lists[i]) {
      if (own.has(id)) {
        throw refused(`The features of ${sample.name} name ${id} twice, and the samples' lists are not the same, so which of the two is another sample's cannot be told.`, 'samples-gene-twice');
      }
      own.add(id);
      held.set(id, (held.get(id) ?? 0) + 1);
    }
  });
  const kept = [];
  const rowOf = new Map();
  lists[0].forEach((id, i) => {
    if (held.get(id) !== samples.length) return;
    rowOf.set(id, kept.length);
    kept.push(i);
  });
  if (kept.length === 0) {
    const other = lists.findIndex((list, i) => i > 0 && !list.some(id => rowOf.has(id)));
    throw refused(`The samples have no gene in common: ${samples[0].name} names its genes like ${lists[0][0] ?? ''}, ${samples[Math.max(1, other)].name} like ${lists[Math.max(1, other)][0] ?? ''}. They are of other genomes, or name the genes otherwise.`, 'samples-no-gene-in-common');
  }
  const genesOf = lists.map(list => {
    if (list.length === kept.length && list.every((id, i) => rowOf.get(id) === i)) return null;
    return Int32Array.from(list, id => rowOf.get(id) ?? -1);
  });
  const names = new Map();
  samples.forEach(({ features }, i) => lists[i].forEach((id, row) => { if (!rowOf.has(id) && !names.has(id)) names.set(id, features.names[row]); }));
  const left = [...names.keys()].sort((a, b) => held.get(b) - held.get(a)).map(id => names.get(id));
  return { kept: kept.length === lists[0].length ? null : kept, genesOf, lacking: lists.map(list => held.size - list.length), all: held.size, left };
}

/** What a sample's list says of its features, by joined row: its own order where `genes` is null. */
function byJoinedRow(values, genes, count) {
  if (genes === null) return values;
  const out = new Array(count);
  values.forEach((value, row) => { if (genes[row] >= 0) out[genes[row]] = value; });
  return out;
}

/** What a list says of its features beside their names, where every sample says the same of those kept. */
function sharedFeatureColumns(samples, genesOf, count) {
  return samples[0].features.columns.filter(({ name }) => {
    const said = samples.map(sample => sample.features.columns.find(column => column.name === name)?.values);
    if (said.includes(undefined)) return false;
    const joined = said.map((values, i) => byJoinedRow(values, genesOf[i], count));
    return joined.every(values => sameList(values, joined[0]));
  });
}

/** The labels of a column by row (null: no value), and whether it is text; a number is its shortest decimal. */
function labelsOf(column) {
  if (column.kind === 'categorical') return row => (column.codes[row] < 0 ? null : column.categories[column.codes[row]]);
  if (column.kind === 'strings') return row => column.values[row];
  if (column.kind === 'booleans') return row => (column.values[row] ? 'True' : 'False');
  if (column.mask !== undefined) return row => (column.mask[row] ? null : column.kind === 'nullable-boolean' ? (column.values[row] ? 'True' : 'False') : String(column.values[row]));
  return row => (Number.isNaN(column.values[row]) ? null : String(column.values[row]));
}

/** @returns {'numbers'|'booleans'|'text'} What a column's values are */
function sortOf({ kind }) {
  if (kind === 'numbers' || kind === 'nullable-integer') return 'numbers';
  return kind === 'booleans' || kind === 'nullable-boolean' ? 'booleans' : 'text';
}

/**
 * One column of every sample's cells, one sample under the other; a sample
 * without it (null) has no value there. Numbers stay numbers and answers stay
 * answers where every sample's are; anything else is text, a categorical of
 * every sample's categories: in order where each sample's are, else as they
 * come.
 *
 * @param {ReadonlyArray<Object|null>} columns
 * @param {ReadonlyArray<number>} counts - Each sample's cells
 */
export function stackedColumn(columns, counts) {
  const total = counts.reduce((sum, count) => sum + count, 0);
  const present = columns.filter(column => column !== null);
  const sorts = new Set(present.map(sortOf));
  const each = visit => {
    let from = 0;
    columns.forEach((column, i) => {
      visit(column, from, counts[i]);
      from += counts[i];
    });
  };
  const whole = present.length === columns.length;
  if (sorts.size === 1 && sorts.has('numbers')) {
    const Type = present[0].values.constructor;
    // One type of every sample, no value missing: as it is. Numbers of two types, or an integer that is missing somewhere, are doubles.
    const plain = whole && present.every(column => column.kind === 'numbers' && column.values.constructor === Type);
    const values = allocateTypedArray(plain ? Type : Float64Array, total, 'Cell column');
    each((column, from, count) => {
      if (plain) values.set(column.values, from);
      else for (let row = 0; row < count; row++) values[from + row] = column === null || column.mask?.[row] ? Number.NaN : Number(column.values[row]);
    });
    return { kind: 'numbers', values };
  }
  if (sorts.size === 1 && sorts.has('booleans')) {
    const values = allocateTypedArray(Uint8Array, total, 'Cell column');
    const mask = allocateTypedArray(Uint8Array, total, 'Cell column');
    each((column, from, count) => {
      for (let row = 0; row < count; row++) {
        mask[from + row] = column === null || column.mask?.[row] ? 1 : 0;
        values[from + row] = mask[from + row] === 0 && column.values[row] ? 1 : 0;
      }
    });
    return mask.includes(1) ? { kind: 'nullable-boolean', values, mask } : { kind: 'booleans', values };
  }
  // Text: the codes of each sample's labels among every sample's.
  const place = new Map();
  const codes = allocateTypedArray(Int32Array, total, 'Category codes').fill(-1);
  each((column, from, count) => {
    if (column === null) return;
    if (column.kind === 'categorical') {
      const own = column.categories.map(label => {
        if (!place.has(label)) place.set(label, place.size);
        return place.get(label);
      });
      for (let row = 0; row < count; row++) if (column.codes[row] >= 0) codes[from + row] = own[column.codes[row]];
      return;
    }
    const labelOf = labelsOf(column);
    for (let row = 0; row < count; row++) {
      const label = labelOf(row);
      if (label === null || label === '') continue;
      if (!place.has(label)) place.set(label, place.size);
      codes[from + row] = place.get(label);
    }
  });
  const found = [...place.keys()];
  const categorical = present.every(column => column.kind === 'categorical');
  const inOrder = !categorical || present.every(({ categories }) => categories.every((label, i) => i === 0 || compareCodePoints(categories[i - 1], label) < 0));
  const categories = inOrder ? [...found].sort(compareCodePoints) : found;
  const at = new Map(categories.map((label, i) => [label, i]));
  const Codes = categories.length < 128 ? Int8Array : categories.length < 32768 ? Int16Array : Int32Array;
  const placed = found.map(label => at.get(label));
  return {
    kind: 'categorical',
    codes: allocateTypedArray(Codes, total, 'Category codes').map((_, row) => (codes[row] < 0 ? -1 : placed[codes[row]])),
    categories,
    // Ordered where every sample has the same categories in the same order.
    ordered: categorical && present.every(({ ordered, categories: own }) => ordered && sameList(own, present[0].categories)),
  };
}

/**
 * The genes several samples have together, and where each one's own are
 * among them. Refuses samples that are not of one kind (above).
 *
 * @param {ReadonlyArray<SampleLists>} samples - Two or more, in the order the dataset has them
 * @returns {{features: SampleFeatures, genesOf: Array<Int32Array|null>, readAs: string, notes: string[], differ: import('./samples-values.js').Said|null}}
 *   `differ`: that not every sample has all of the genes; `genesOf`: for each sample, the joined row of each of its features (-1: left out), or null where they are the same;
 *   `readAs`: how the dataset was made, which stays with it
 */
export function joinedGenes(samples) {
  const [first] = samples;
  requireSameKinds(samples);
  const twice = sameCells(samples);
  if (twice !== null) {
    throw new RObjectRefusal(`${twice[0].path} and ${twice[1].path} hold the same cells, so they are not two samples. Open one of them, or move the other out of the folder.`, { reason: 'samples-same-cells' });
  }
  const { kept, genesOf, lacking, all, left } = joinedFeatures(samples);
  const count = kept?.length ?? first.features.ids.length;
  const pick = values => (kept === null ? values : kept.map(row => values[row]));
  // A list whose names are only ids takes the names another sample has for the same genes.
  const namer = Math.max(0, samples.findIndex(({ features: { names } }) => !areGeneIds(names)));
  const features = {
    ...first.features,
    ids: pick(first.features.ids),
    names: byJoinedRow(samples[namer].features.names, genesOf[namer], count),
    types: first.features.types === null ? null : pick(first.features.types),
    columns: sharedFeatureColumns(samples, genesOf, count).map(({ name, values }) => ({ name, values: pick(values) })),
  };
  const notes = [];
  const dropped = all - count;
  const noun = kindsOf(first.features.types).length > 1 ? 'feature' : 'gene';
  /** @type {import('./samples-values.js').Said|null} */
  let differ = null;
  if (dropped > 0) {
    const without = samples.map((sample, i) => ({ name: sample.name, lacks: lacking[i] })).filter(({ lacks }) => lacks > 0).sort((a, b) => b.lacks - a.lacks);
    notes.push(`${formatCount(dropped)} of ${formatCountOf(all, noun)} ${dropped === 1 ? 'is not in every sample and was' : 'are not in every sample and were'} left out: ${formatNamesTogether(left)} (${formatNamesTogether(without.map(({ name, lacks }) => `${name} lacks ${formatCount(lacks)}`))}).${
      dropped > DIFFERENT_REFERENCES * all ? ' That is more than one in ten: the samples were counted against different references.' : ''}`);
    for (const kind of kindsOf(first.features.types)) {
      if (!kindsOf(features.types).includes(kind)) notes.push(`No ${kind} feature is in every sample, so none of them is here.`);
    }
    differ = {
      text: `${formatCount(count)} of ${formatCountOf(all, noun)} ${samples.length === 2 ? 'in both' : 'in all'}${dropped > DIFFERENT_REFERENCES * all ? ': different references' : ''}`,
      detail: notes.join(' '),
      ...(dropped > DIFFERENT_REFERENCES * all ? { tone: /** @type {'warning'} */ ('warning') } : {}),
    };
  }
  const readAs = `${formatCountOf(samples.length, 'sample')} as one dataset, told apart by the column ${SAMPLE_COLUMN}, with the ${dropped > 0 ? `${formatCount(count)} of ${formatCountOf(all, noun)} every one of them has` : `${formatCountOf(count, noun)} they share`}`;
  return { features, genesOf, readAs, notes, differ };
}

/** Columns some samples lack, those the same samples lack together: whose cells have no value there. */
function columnsLacking(samples, partial) {
  const without = new Map();
  for (const { name, lack } of partial) {
    const names = formatNamesTogether(lack.map(i => samples[i].name));
    without.set(names, [...(without.get(names) ?? []), name]);
  }
  return [...without].map(([names, some]) => `Not in ${names}, whose cells have no value there: ${countNoun(some.length, 'the column', 'the columns')} ${some.join(', ')}.`);
}

/** That each sample's own embeddings and clusters are left out. */
function leftToEach(embeddings, clusters) {
  const left = [
    ...(embeddings.length === 0 ? [] : [`${countNoun(embeddings.length, 'the embedding', 'the embeddings')} ${embeddings.join(', ')}`]),
    ...(clusters.length === 0 ? [] : [`the clusters ${clusters.join(', ')}`]),
  ];
  return `Left out, since each sample was given its own: ${left.join(', and ')}. Compute ${embeddings.length === 1 && clusters.length === 0 ? 'it' : 'them'} on all the cells together.`;
}

/** A few names, or how many they are. */
const namesOrCount = (names, noun) => (names.length > 3 ? formatCountOf(names.length, noun) : names.join(', '));

/**
 * What differs between the samples' cells, said by the names of what each
 * file has: the columns only some have, and each one's own embeddings and
 * clusters, which are left out. A sample whose tables are still to be read
 * names nothing, and then nothing is said.
 *
 * @param {ReadonlyArray<{name: string, columnNames?: string[], embeddingNames?: string[]}>} samples
 * @returns {Array<import('./samples-values.js').Said>}
 */
export function columnsApart(samples) {
  if (samples.some(({ columnNames }) => columnNames === undefined)) return [];
  const names = [...new Set(samples.flatMap(({ columnNames }) => columnNames))].filter(name => name !== SAMPLE_COLUMN);
  const clusters = names.filter(name => fieldRole(name)?.role === 'cluster');
  const partial = names.filter(name => !clusters.includes(name))
    .map(name => ({ name, lack: samples.flatMap(({ columnNames }, i) => (columnNames.includes(name) ? [] : [i])) }))
    .filter(({ lack }) => lack.length > 0);
  const embeddings = [...new Set(samples.flatMap(({ embeddingNames = [] }) => embeddingNames))];
  return [
    ...(partial.length === 0 ? [] : [{
      text: `Not in ${samples.length === 2 ? 'both' : 'all'}: ${namesOrCount(partial.map(({ name }) => name), 'column')}`,
      detail: columnsLacking(samples, partial).join(' '),
    }]),
    ...(embeddings.length + clusters.length === 0 ? [] : [{
      text: `Left out: each one's ${[...(embeddings.length === 0 ? [] : [namesOrCount(embeddings, 'embedding')]), ...(clusters.length === 0 ? [] : [namesOrCount(clusters, 'clustering')])].join(', ')}`,
      detail: leftToEach(embeddings, clusters),
    }]),
  ];
}

/**
 * Several samples' cells as one dataset's: their names, the sample of each,
 * and what the samples say of them.
 *
 * @param {ReadonlyArray<SampleCells>} samples - In the order of `joinedGenes`
 * @returns {{cells: string[], columns: Array<{name: string, column: Object}>,
 *   embeddings: Array<{name: string, rows: number, columns: number, values: Float64Array}>, notes: string[]}}
 */
export function joinedCells(samples) {
  const counts = samples.map(sample => sample.cells.length);
  const notes = [];
  const names = [...new Set(samples.flatMap(sample => sample.columns.map(({ name }) => name)))];
  const clusters = names.filter(name => fieldRole(name)?.role === 'cluster' && !ofOneTable(samples.map(sample => sample.columns.find(column => column.name === name))));
  let ownSample = OWN_SAMPLE_COLUMN;
  while (names.includes(ownSample)) ownSample += '_';
  const columns = [{ name: SAMPLE_COLUMN, column: stackedSamples(samples, counts) }];
  const partial = [];
  for (const name of names) {
    if (clusters.includes(name)) continue;
    const own = samples.map(sample => sample.columns.find(column => column.name === name)?.column ?? null);
    if (name === SAMPLE_COLUMN) {
      if (own.every((column, i) => column === null || namesSample(column, samples[i]))) continue;
      notes.push(`The files' own column ${SAMPLE_COLUMN} is kept as ${ownSample}.`);
    }
    columns.push({ name: name === SAMPLE_COLUMN ? ownSample : name, column: stackedColumn(own, counts) });
    if (own.includes(null)) partial.push({ name, lack: own.flatMap((column, i) => (column === null ? [i] : [])) });
  }
  notes.push(...columnsLacking(samples, partial));
  const embeddings = [];
  const ofEach = [];
  for (const name of new Set(samples.flatMap(sample => sample.embeddings.map(embedding => embedding.name)))) {
    const each = samples.map(sample => sample.embeddings.find(embedding => embedding.name === name));
    if (ofOneTable(each)) embeddings.push(stackedEmbedding(name, each, counts));
    else ofEach.push(name);
  }
  if (ofEach.length + clusters.length > 0) notes.push(leftToEach(ofEach, clusters));
  const cells = new Array(counts.reduce((sum, each) => sum + each, 0));
  let at = 0;
  for (const sample of samples) for (const cell of sample.cells) cells[at++] = `${cell}_${sample.name}`;
  return { cells, columns, embeddings, notes };
}

/** Whether a sample's own column says nothing but the sample's name: the one that tells the samples apart in a study's table. */
function namesSample(column, { name, cells }) {
  const labelOf = labelsOf(column);
  return cells.every((_, row) => (labelOf(row) ?? name) === name);
}

/** Whether what several samples have of one name (undefined: not there) is one table's, of their cells together. */
function ofOneTable(each) {
  const held = each.filter(one => one !== undefined);
  return held.length > 1 && held[0].table !== undefined && held.every(({ table }) => table === held[0].table);
}

/** One table's embedding of several samples, one sample under the other; a cell of a sample it does not hold has no place. */
function stackedEmbedding(name, each, counts) {
  const rows = counts.reduce((sum, count) => sum + count, 0);
  const width = each.find(one => one !== undefined).columns;
  const values = allocateTypedArray(Float64Array, rows * width, `obsm['${name}']`).fill(Number.NaN);
  let from = 0;
  each.forEach((one, i) => {
    for (let c = 0; one !== undefined && c < width; c++) values.set(one.values.subarray(c * counts[i], (c + 1) * counts[i]), c * rows + from);
    from += counts[i];
  });
  return { name, rows, columns: width, values };
}

/** The sample of every cell, its categories in the samples' order. */
function stackedSamples(samples, counts) {
  const Codes = samples.length < 128 ? Int8Array : samples.length < 32768 ? Int16Array : Int32Array;
  const codes = allocateTypedArray(Codes, counts.reduce((sum, count) => sum + count, 0), 'Category codes');
  let from = 0;
  counts.forEach((count, i) => {
    codes.fill(i, from, from + count);
    from += count;
  });
  return { kind: 'categorical', codes, categories: samples.map(sample => sample.name), ordered: false };
}

/**
 * A map of features (`genesOf`) as runs `[row, length]`, the row the first of
 * the run has (-1: none of them is kept): what a pass is told by, kept with
 * the dataset's map as text.
 *
 * @param {Int32Array|null} genes
 * @returns {Array<[number, number]>|null}
 */
export function geneRuns(genes) {
  if (genes === null) return null;
  const runs = [];
  for (const row of genes) {
    const last = runs.at(-1);
    if (last !== undefined && (row < 0 ? last[0] < 0 : last[0] >= 0 && row === last[0] + last[1])) last[1]++;
    else runs.push([row, 1]);
  }
  return runs;
}

/**
 * The map again of its runs.
 *
 * @param {Array<[number, number]>|null} runs
 * @returns {Int32Array|null}
 */
export function genesOfRuns(runs) {
  if (runs === null) return null;
  const genes = allocateTypedArray(Int32Array, runs.reduce((sum, [, length]) => sum + length, 0), 'Joined genes');
  let at = 0;
  for (const [row, length] of runs) for (let i = 0; i < length; i++) genes[at++] = row < 0 ? -1 : row + i;
  return genes;
}
