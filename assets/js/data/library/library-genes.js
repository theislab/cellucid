/**
 * The genes of a library file found in the dataset open, with the table of
 * gene names read when it is needed: what every method that reads gene sets
 * or a network starts with, so each finds the same genes and says the same
 * of them. Which gene of the data each is, and by which tables, is decided in
 * `gene-match.js` and `gene-tables.js`; here they are read, and what was found
 * is said.
 *
 * Names are matched first as they are (`gene-match.js`). Only when genes are
 * left over, and the file's organism is the data's, is the organism's table
 * of gene names read (`gene-names`, an entry like any other: its size said,
 * its download checked and kept), and the names matched again with it.
 *
 * A file of human genes and mouse data, or the reverse, share few names, and
 * a name in another case is not always the same gene. A method that asks for
 * it (`orthologs`) finds the genes of such a file by the library's table of
 * orthologs: each gene that has one ortholog in the data's organism, and is
 * its only one, is that gene, found among the data's as above; the others
 * are not found.
 *
 * A file that tells something of every gene there is (where it lies) is read
 * the other way round: the data's genes are looked up in it
 * (`findGenesListed`), and what was found is counted of the data's.
 *
 * Which tables were used is part of the answer, for a step to record: making
 * it again reads those, never today's.
 */

import { formatCount, formatCountOf } from '../../utils/format-units.js';
import { isCancellation } from '../../utils/abort.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { readLibraryCatalog } from './catalog.js';
import { matchGenes, matchSteps } from './gene-match.js';
import { acrossTo, matchOfFile, matchOfWords, namesTableOf, onlyOrthologs, organismOfGenes, otherOrganism, wordsOfGenes } from './gene-tables.js';
import { LIBRARY_REFUSALS, LibraryRefused } from './library-refused.js';
import { describeLibraryFile, getLibraryFile } from './store.js';

/**
 * @typedef {Object} LibraryGenesFound
 * @property {import('./gene-match.js').GeneMatch} match
 * @property {import('./library-value.js').LibraryEntryValue|null} names - The table of gene names used, for a step or a
 *   result to record; null when none was
 * @property {string} text - What was found, as a result's line says it: "4,378 of 4,384 genes (53 by Ensembl id)"
 * @property {string|null} note - What a person should know of it, a sentence or two; null when nothing
 * @property {{table: import('./library-value.js').LibraryEntryValue, genes: number}|null} orthologs - The table of orthologs
 *   the genes were found by, and how many of the file's have one; null when they were found by their own names
 * @property {import('./store.js').LibraryFileSaid|null} needs - The table a run reads first, not in this browser while nothing
 *   is fetched (`fetches`): what is found is then without it
 */

/** What was found, in words: how many, how many of the file's have an ortholog, and how many were found by another way than their name. */
function foundText({ genes, found, byId, byOtherName, byCase }, orthologs) {
  const ways = [[byId, 'by Ensembl id'], [byOtherName, 'by another name'], [byCase, 'ignoring case']]
    .filter(([count]) => count > 0).map(([count, way]) => `${formatCount(count)} ${way}`);
  if (orthologs !== null) ways.unshift(`${formatCount(orthologs.genes)} have one ortholog`);
  return `${formatCount(found)} of ${formatCountOf(genes, 'gene')}${ways.length === 0 ? '' : ` (${ways.join(', ')})`}`;
}

/**
 * How many of a library file's genes the data hold, as a form says it before a run (`gene-overlap.js`): what a run
 * would record, or how many there are to look for while the file, or a table its genes are found by, is not here.
 *
 * @param {{name: string, counts?: Readonly<Record<string, number>>|null}} said - The file, or what is known of it without reading it (`store.js` `LibraryFileSaid`)
 * @param {LibraryGenesFound|null} found - Null while the file was not read
 * @returns {import('../gene-overlap.js').GeneOverlap}
 */
export function libraryOverlap({ name, counts }, found) {
  if (found === null || found.needs !== null) return { held: null, of: counts.genes, from: name };
  return { held: found.match.counts.found, of: found.match.counts.genes, from: name };
}

/**
 * The same of a file the data's genes are looked up in (`findGenesListed`).
 *
 * @param {{name: string}} said
 * @param {LibraryGenesFound|null} found - Null while the file was not read
 * @param {number} genes - The data's
 * @returns {import('../gene-overlap.js').GeneOverlap}
 */
export function listedOverlap({ name }, found, genes) {
  return { held: found === null || found.needs !== null ? null : found.match.counts.found, of: genes, from: name, listed: true };
}

/** The newest table of `kind` the library has of `organism`, or null when it has none. */
export async function newestTable(kind, organism, ask) {
  const entry = (await readLibraryCatalog(ask)).entries.find(each => each.kind === kind && each.organism === organism);
  return entry === undefined ? null : { entry: entry.id, version: entry.versions[0].version, sha256: entry.versions[0].sha256 };
}

/** `matchGenes` with the page's thread handed back before it and after each of its steps. */
async function matchedInSteps(wanted, among, table) {
  const steps = matchSteps(wanted, among, table);
  for (;;) {
    await yieldToMacrotask();
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/**
 * What finds the genes a first match left over: the organism's table of gene
 * names, read where one is needed (`namesTableOf`) or was recorded.
 *
 * @param {ReadonlyArray<string>} wanted - The names looked for
 * @param {import('./gene-match.js').DatasetGenes} among - The genes they are looked for among
 * @param {string|null} organism - Of the genes looked for
 * @param {{known: 'human'|'mouse'|null}} data - Of the genes looked among (`organismOfGenes`)
 * @param {{names: import('./library-value.js').LibraryEntryValue|null|undefined, fetches: boolean, onDownload: ((said: import('./store.js').LibraryFileSaid) => void)|null, ask: Object}} by
 * @returns {Promise<{match: import('./gene-match.js').GeneMatch, table: import('./library-value.js').LibraryEntryValue|null,
 *   needs: import('./store.js').LibraryFileSaid|null, unread: string|null}>} `needs`: the table, not in this browser while nothing is
 *   fetched; `unread`: that it could not be downloaded, a sentence
 */
async function matchByNames(wanted, among, organism, data, { names, fetches, onDownload, ask }) {
  const match = await matchedInSteps(wanted, among, null);
  const namesOf = namesTableOf(match, organism, data);
  const without = { match, table: null, needs: null, unread: null };
  if (names === null || (names === undefined && namesOf === null)) return without;
  try {
    const table = names ?? await newestTable('gene-names', /** @type {string} */ (namesOf), ask);
    if (table === null) return without;
    const said = fetches ? null : await describeLibraryFile(table, { kind: 'gene-names', ...ask });
    if (said !== null && !said.kept) return { ...without, needs: said };
    const { data: known } = await getLibraryFile(table, { kind: 'gene-names', onDownload, ...ask });
    return { ...without, match: await matchedInSteps(wanted, among, known), table };
  } catch (error) {
    // What was found without it stands, unless it was asked for by name or nothing was found.
    if (isCancellation(error) || names !== undefined || match.counts.found === 0) throw error;
    return { ...without, unread: 'Genes the data name differently were not looked for: the table of gene names could not be downloaded.' };
  }
}

/**
 * Find a library file's genes among a dataset's.
 *
 * @param {import('./store.js').LibraryFile} file - What was read (`getLibraryFile`)
 * @param {Iterable<string>} genes - The genes it names (a network's targets, the genes of every set)
 * @param {import('./gene-match.js').DatasetGenes} dataset - The genes there are to find, by the names shown and their identifiers
 * @param {{names?: import('./library-value.js').LibraryEntryValue|null, orthologs?: import('./library-value.js').LibraryEntryValue|'needed'|null, signal?: AbortSignal|null,
 *   onDownload?: ((said: import('./store.js').LibraryFileSaid) => void)|null, fetches?: boolean, address?: string|null, environment?: Object}} [ask] -
 *   `names`: the table a step recorded, or null where it recorded that none was used; left out, one is read when it is
 *   needed; `orthologs`: the table of orthologs a step recorded; `needed`: the library's, where the file is of human genes
 *   and the data's look like a mouse's, or the reverse; null: the genes are found by their own names; `fetches`: false to
 *   read a table only where this browser has it (a price downloads nothing)
 * @returns {Promise<LibraryGenesFound>} Refused (`library-no-genes`) when not one gene is found, with every table it needs read
 */
export async function findLibraryGenes(file, genes, dataset, { names = undefined, orthologs = null, signal = null, onDownload = null, fetches = true, address = undefined, environment = globalThis } = {}) {
  const ofFile = [...new Set(genes)];
  const data = organismOfGenes(dataset);
  const ask = { signal, address, environment };
  const fileOrganism = file.facts?.organism ?? null;
  const other = otherOrganism(fileOrganism);
  const across = orthologs !== 'needed' ? orthologs : acrossTo(fileOrganism, data) === null ? null : await newestTable('orthologs', 'human-mouse', ask);
  if (across !== null && !fetches) {
    const said = await describeLibraryFile(across, { kind: 'orthologs', ...ask });
    if (!said.kept) return { match: matchGenes(ofFile, dataset), names: null, orthologs: null, text: '', note: null, needs: said };
  }
  const partnerOf = across === null ? null : onlyOrthologs((await getLibraryFile(across, { kind: 'orthologs', onDownload, ...ask })).data, fileOrganism);
  // What is looked for among the data's genes, and the organism it is of.
  const wanted = partnerOf === null ? ofFile : ofFile.flatMap(name => partnerOf.get(name) ?? []);
  const organism = partnerOf === null ? fileOrganism : other;
  const { match: found, table, needs, unread } = await matchByNames(wanted, dataset, organism, data, { names, fetches, onDownload, ask });
  const match = partnerOf === null ? found : matchOfFile(ofFile, partnerOf, found);
  const byOrthologs = across === null ? null : { table: across, genes: wanted.length };
  const { counts } = match;
  if (counts.found === 0 && needs === null) {
    const whose = fileOrganism === null || fileOrganism === 'human-mouse' ? '' : `: its genes are ${fileOrganism}${data.looks === null || data.looks === fileOrganism ? '' : `, the data looks ${data.looks}`}`;
    throw new LibraryRefused(LIBRARY_REFUSALS.noGenes, `None of the ${formatCountOf(counts.genes, 'gene')} of ${file.name} is in this dataset${whose}.`);
  }
  const notes = [];
  if (byOrthologs !== null) {
    notes.push(`The genes of ${file.name} are ${fileOrganism} and the data's ${other}: ${formatCount(wanted.length)} of its ${formatCountOf(ofFile.length, 'gene')} have one ortholog each and were looked for by it.`);
  }
  if (counts.byCase * 2 > counts.found) {
    notes.push(`${organism === null ? 'Most genes match the data' : `The file's genes are ${organism}: most match the data`} only when capital letters are ignored.`);
  }
  if (match.shared.length > 0) {
    const one = match.shared.length === 1;
    notes.push(`${formatCountOf(match.shared.length, 'gene')} ${one ? 'is' : 'are'} left out because this dataset gives ${one ? 'its name' : 'each of their names'} to several genes: ${match.shared.join(', ')}.`);
  }
  if (unread !== null) notes.push(unread);
  return { match, names: table, orthologs: byOrthologs, text: foundText(counts, byOrthologs), note: notes.length === 0 ? null : notes.join(' '), needs };
}

/**
 * Look a dataset's genes up in a library file that tells something of every
 * gene, each by its Ensembl id, else by its name (`gene-tables.js`
 * `wordsOfGenes`).
 *
 * @param {import('./store.js').LibraryFile} file - What was read
 * @param {import('./gene-match.js').DatasetGenes} listed - The file's genes
 * @param {import('./gene-match.js').DatasetGenes} dataset
 * @param {{names?: import('./library-value.js').LibraryEntryValue|null, signal?: AbortSignal|null, onDownload?: ((said: import('./store.js').LibraryFileSaid) => void)|null,
 *   fetches?: boolean, address?: string|null, environment?: Object}} [ask] - As `findLibraryGenes` takes them
 * @returns {Promise<LibraryGenesFound>} Its `match` is of the dataset's genes (`matchOfWords`): each found, to what the file's
 *   gene is called in `listed`. Refused (`library-no-genes`) when the file is of another organism, or lists none of them
 */
export async function findGenesListed(file, listed, dataset, { names = undefined, signal = null, onDownload = null, fetches = true, address = undefined, environment = globalThis } = {}) {
  // What the file lists was laid out in the task that asks: the words of the data's genes are made in the next.
  await yieldToMacrotask();
  const organism = file.facts?.organism ?? null;
  const data = organismOfGenes(dataset);
  const words = wordsOfGenes(dataset);
  const genes = formatCountOf(dataset.names.length, 'gene');
  const elsewhere = organism !== null && data.known !== null && data.known !== organism;
  const { match: found, table, needs, unread } = elsewhere ? { match: null, table: null, needs: null, unread: null }
    : await matchByNames(words.flat(), listed, organism, organismOfGenes(listed), { names, fetches, onDownload, ask: { signal, address, environment } });
  const match = found === null ? null : matchOfWords(dataset.names, words, found);
  // Another organism's genes are found only in another case, and what the file tells is not true of them.
  if (match === null || (needs === null && match.counts.byCase * 2 >= match.counts.found)) {
    const looks = data.known ?? data.looks;
    throw new LibraryRefused(LIBRARY_REFUSALS.noGenes, organism !== null && looks !== null && looks !== organism
      ? `${file.name} is of the ${organism} genome, and the data look ${looks}: choose the file of the ${looks} genome.`
      : `${file.name} lists none of the ${genes} of this dataset: choose the file of the data's organism, or open your own.`);
  }
  const notes = [];
  if (match.shared.length > 0) {
    const one = match.shared.length === 1;
    notes.push(`${formatCountOf(match.shared.length, 'gene')} ${one ? 'is' : 'are'} left out because ${file.name} gives ${one ? 'its name' : 'each of their names'} to several genes: ${match.shared.join(', ')}.`);
  }
  if (unread !== null) notes.push(unread);
  return { match, names: table, orthologs: null, text: foundText(match.counts, null), note: notes.length === 0 ? null : notes.join(' '), needs };
}
