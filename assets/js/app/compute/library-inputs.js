/**
 * @fileoverview The library files a method reads (an input of kind
 * `library`: a network, gene sets, a model): each read from this browser or
 * downloaded, its genes found among those of the matrix the method reads,
 * and laid over them by the method's kernel (`kernel.libraries[role]`).
 *
 * - **What is found is one answer for every method**: the genes by the
 *   library's rule (`data/library/library-genes.js`), what was not found, and
 *   the file's name, version and licence, which a result records
 *   (`fileRecord`). A method's kernel says the rest: which genes of the file
 *   it looks for, and what arrays its steps take of it.
 * - **Of a file that tells of every gene** (where it lies), it is the
 *   matrix's genes that are looked up in the file (`listed`), and what was
 *   found is counted of the matrix's.
 * - **A price downloads nothing.** A plan made for one, or to find what a
 *   run needs first, reads a file only where this browser has it; of
 *   another it knows what the library's list says, by which the kernel lays
 *   its chain out at the most (`most`), and what its download takes.
 * - **Found once a dataset.** The file and its genes are kept while the
 *   gene names they were found among are, the last of each kind: a form
 *   prices its method at every option that moves, and matching tens of
 *   thousands of names takes a tenth of a second.
 *
 * @module app/compute/library-inputs
 */

import { identitiesOf } from '../../data/gene-names.js';
import { placesOf } from '../../data/library/gene-match.js';
import { findGenesListed, findLibraryGenes, libraryOverlap, listedOverlap } from '../../data/library/library-genes.js';
import { fileRecord } from '../../data/library/library-words.js';
import { describeLibraryFile, getLibraryFile, libraryValueOf } from '../../data/library/store.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';

/**
 * How a kernel lays the library file an input reads over the genes of the
 * matrix (`kernel.libraries[role]`). A kernel refuses a file it cannot use
 * by a `KernelRefusal`, in its method's words.
 *
 * @typedef {Object} LibraryReading
 * @property {(data: any, dataset: import('../../data/library/gene-match.js').DatasetGenes) => ReadonlyArray<string>} [genes] - The
 *   genes looked for, of what the file's parser read (`data/library/kinds.js`); `dataset`: those of the matrix, for a file
 *   that names each of its genes in two ways
 * @property {(data: any) => import('../../data/library/gene-match.js').DatasetGenes} [listed] - In place of `genes`, of a file
 *   that tells of every gene: the file's genes, among which the matrix's are looked up
 * @property {true} [orthologs] - A file of the other organism's genes is found by their orthologs (`library-genes.js`);
 *   left out, by names that differ only in case
 * @property {true} [selects] - A stream of the kernel's chain holds the genes the file is laid over and no other: `place`
 *   answers their `positions`, and the sizes hold how many as `genes`
 * @property {true} [barcodes] - A kernel sized by the file (`sizedBy`) is handed the barcode of each cell of the run with it
 *   (`data/barcodes.js`)
 * @property {true} [ownGenes] - The file is of the capture the cells are of: its genes are found by the names it gives them, with
 *   no table of others, and that the data keep fewer of them is not said
 * @property {(found: {data: any, positionOf: ReadonlyMap<string, number>, listedAs?: ReadonlyMap<string, string>, genes: number, names: ReadonlyArray<string>}, params: Object) =>
 *   {parts: Record<string, ArrayBufferView>, sizes: Record<string, number>, said: Object, positions?: Int32Array, sizing?: Object}} place -
 *   `positionOf`: by gene of the file found, its place on the matrix's gene axis, of `genes`, whose names are `names`; two may
 *   lead to one place; `listedAs`: of a reading that gives `listed`, by gene of the matrix found, the file's gene it is (and
 *   `positionOf` is empty). `positions`: of a reading that `selects`, the places it reads, ascending. `sizing`: what a kernel sized
 *   by the file is handed of it. `parts`: what its
 *   steps take, by the parts its chain names; `sizes`: what its chain is laid out by (`shape.libraries[role]`); `said`:
 *   what its elements and summary say of it (`filled[role][part]`, with `file` and `found`, `LibrarySaid`)
 * @property {(most: {counts: Record<string, number>, genes: number}, params: Object) => Record<string, number>} most - The
 *   sizes at most, of a file known by what the library's list counts in it
 */

/**
 * What a fill of a library input answers beside the kernel's own `said`.
 *
 * @typedef {{file: Record<string, unknown>, found: {genes: number, found: number, byName: number, byId: number, byOtherName: number, byCase: number, shared: number}}} LibrarySaid
 *   `file`: what a result's record says of it (`fileRecord`); `found`: the genes found, by each way, and those
 *   left out for a name several genes of the data have (`shared`)
 */

/**
 * The tables a library file's genes are found by, as a recipe records them:
 * the SHA-256 of the table of gene names (null: none was needed) and, of a
 * method that finds genes by their orthologs, of the table of those (null:
 * the file is of the data's organism).
 *
 * @typedef {{genesBy?: string|null, orthologsBy?: string|null}} FoundBy
 */

/**
 * By list of gene names (the adapter keeps one an axis), the last file of
 * each kind found among them.
 * @type {WeakMap<ReadonlyArray<string>, Map<string, {sha256: string, foundBy: FoundBy|undefined, file: import('../../data/library/store.js').LibraryFile,
 *   found: import('../../data/library/library-genes.js').LibraryGenesFound, positionOf: Map<string, number>, listedAs: Map<string, string>}>>}
 */
const lastFound = new WeakMap();

/** The file `value` names and its genes among `genes`, as they were found last or found now. */
async function foundFile(reading, value, { kind, genes, foundBy, signal, onDownload }) {
  let kinds = lastFound.get(genes.names);
  if (kinds === undefined) lastFound.set(genes.names, kinds = new Map());
  const held = kinds.get(kind);
  if (held !== undefined && held.sha256 === value.sha256 && held.foundBy?.genesBy === foundBy?.genesBy && held.foundBy?.orthologsBy === foundBy?.orthologsBy && (held.found.needs === null || onDownload === null)) return held;
  const file = held?.sha256 === value.sha256 ? held.file : await getLibraryFile(value, { kind, signal, onDownload });
  // A file of every gene takes tens of milliseconds to read, to look up and to lay out: a task each on the page's thread.
  await yieldToMacrotask();
  /** A table a recipe records: an entry of the library, never a person's own file. */
  const recorded = async (sha256, of) => (sha256 === null ? null : /** @type {import('../../data/library/library-value.js').LibraryEntryValue} */ (await libraryValueOf(sha256, { kind: of, signal })));
  const names = reading.ownGenes === true ? null : foundBy?.genesBy === undefined ? undefined : await recorded(foundBy.genesBy, 'gene-names');
  const dataset = { names: genes.names, identities: identitiesOf(genes.names, genes) };
  const ask = { names, signal, onDownload, fetches: onDownload !== null };
  const orthologs = reading.orthologs !== true ? null : foundBy?.orthologsBy === undefined ? 'needed' : await recorded(foundBy.orthologsBy, 'orthologs');
  const found = reading.listed === undefined ? await findLibraryGenes(file, reading.genes(file.data, dataset), dataset, { ...ask, orthologs })
    : await findGenesListed(file, reading.listed(file.data), dataset, ask);
  const of = reading.listed === undefined ? { positionOf: placesOf(found.match.geneOf, genes.names), listedAs: new Map() } : { positionOf: new Map(), listedAs: found.match.geneOf };
  const made = { sha256: value.sha256, foundBy, file, found, ...of };
  kinds.set(kind, made);
  return made;
}

/**
 * What an input of a plan reads of the library file `value` names.
 *
 * @param {Object} method
 * @param {{role: string, option: string}} input
 * @param {import('../../data/library/library-value.js').LibraryValue} value - Its full name
 * @param {Object} params - The method's, or its recipe's
 * @param {{genes: import('../../data/gene-names.js').AxisGeneNames, foundBy?: FoundBy, signal: AbortSignal|null,
 *   onDownload: ((said: import('../../data/library/store.js').LibraryFileSaid) => void)|null}} ask - `genes`: of the matrix's axis;
 *   `foundBy`: the tables a recipe records (left out: those needed now); `onDownload`: told what is about to be downloaded; null: nothing is
 * @returns {Promise<{input: Object, sizes: Record<string, number>, note: string|null, download: {name: string, bytes: number}|null}>}
 *   `input`: the plan's, its arrays under `laid` where the file was read (`parts`, `said`; `sizing`, and whether the cells' `barcodes` go with it) and, of a reading that `selects`,
 *   the `positions` of its genes, and `overlap`: how many of the file's genes the matrix holds, where that is said; `download`: what a run would download first
 */
export async function libraryInput(method, input, value, params, { genes, foundBy = undefined, signal, onDownload }) {
  const reading = /** @type {LibraryReading} */ (method.kernel.libraries[input.role]);
  const kind = method.options.entry(input.option).accepts;
  const read = { slot: null, key: null, modality: null, from: { library: value.sha256 }, columns: null, value };
  // What a plan that fetches nothing knows of a file: what the library's list says, `needed` downloaded first by a run.
  const listed = onDownload === null ? await describeLibraryFile(value, { kind, signal }) : null;
  const by = (genesBy, orthologsBy) => ({ genesBy, ...(reading.orthologs === true ? { orthologsBy } : {}) });
  const overlap = (said, found) => (reading.listed === undefined ? libraryOverlap(said, found) : listedOverlap(said, found, genes.names.length));
  const atMost = needed => ({
    input: { ...read, ...by(foundBy?.genesBy ?? null, foundBy?.orthologsBy ?? null), file: { value, name: listed.name, facts: listed.facts }, laid: null, overlap: overlap(listed, null) },
    sizes: reading.most({ counts: listed.counts, genes: genes.names.length }, params), note: null, download: { name: needed.name, bytes: needed.bytes },
  });
  if (listed?.kept === false) return atMost(listed);
  const { file, found, positionOf, listedAs } = await foundFile(reading, value, { kind, genes, foundBy, signal, onDownload });
  if (listed !== null && found.needs !== null) return atMost(found.needs);
  await yieldToMacrotask();
  const { parts, sizes, said, positions, sizing } = reading.place({ data: file.data, positionOf, listedAs, genes: genes.names.length, names: genes.names }, params);
  return {
    input: {
      ...read, ...by(found.names?.sha256 ?? null, found.orthologs?.table.sha256 ?? null), file: { value, name: file.name, facts: file.facts },
      laid: { parts, said: { ...said, file: fileRecord(file, found), found: found.match.counts }, ...(sizing === undefined ? {} : { sizing, barcodes: reading.barcodes === true }) },
      ...(reading.ownGenes === true ? {} : { overlap: overlap(file, found) }),
      ...(reading.selects === true ? { positions } : {}),
    },
    sizes, note: found.note, download: null,
  };
}
