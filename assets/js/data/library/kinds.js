/**
 * The kinds of file the library holds, one line each: the parser of the
 * library's own form of it, how much it holds in words, and what a person's
 * own file of it may be. Everything else (the catalog, what is kept, the
 * option, the picker, a session) reads this table, so a kind of file is added
 * by its line here and its parser.
 *
 * An own file is read once, as it is opened, into the library's own form of
 * its kind (`OwnContent`): what is kept, digested, carried in a session and
 * parsed is that form, whichever door the file came in by.
 */

import { formatCountOf } from '../../utils/format-units.js';
import { rawDropletsAmong } from '../raw-droplets-files.js';
import { parseCelltypistModel } from './celltypist-model.js';
import { parseDroplets, sizeOfDroplets } from './droplets.js';
import { parseGeneAliases } from './gene-aliases.js';
import { parseGeneNames, parseOrthologs } from './gene-names.js';
import { parseGenePositions } from './gene-positions.js';
import { parseGeneSets } from './gene-sets.js';
import { parseLigandReceptor } from './ligand-receptor.js';
import { parseNetwork } from './network.js';
import { readOwnCelltypistModel } from './own-celltypist-model.js';
import { readOwnDroplets } from './own-droplets.js';
import { GIVEN_GENE_POSITIONS, readGivenGenePositions, readOwnGenePositions } from './own-gene-positions.js';
import { GIVEN_GENE_SETS, readGivenGeneSets, readOwnGeneSets } from './own-gene-sets.js';
import { GIVEN_LIGAND_RECEPTOR, readGivenLigandReceptor, readOwnLigandReceptor } from './own-ligand-receptor.js';
import { GIVEN_NETWORK, readGivenNetwork, readOwnNetwork } from './own-network.js';

/**
 * @typedef {Object} OwnContent - A person's own file as a file of the library
 * @property {Uint8Array} content - The library's own form of its kind
 * @property {string[]} notes - What was left out or taken as said, a sentence each
 */

/** @typedef {{name: string, size: number}} OwnPart - One sample's files, by what they are called and how many bytes they are; the rest is its kind's */

/**
 * @typedef {Object} OwnFiles - What a person's own file of a kind may be
 * @property {string} noun - With its article: "a GMT file"
 * @property {string} accept - What the file picker offers
 * @property {((name: string, bytes: Uint8Array) => OwnContent|Promise<OwnContent>)|null} read - Of one file; null where
 *   `several` is
 * @property {{among: (files: Map<string, File>, ask: {folder: boolean}) => OwnPart[],
 *   read: (parts: ReadonlyArray<any>, ask: {createReader: () => import('../anndata-reader-client.js').AnnDataReaderClient,
 *   signal: AbortSignal|null, onProgress: ((done: number) => void)|null}) => Promise<OwnContent>,
 *   folderNoun: string, folderHolds: string}} [several] - Of a kind whose own files may be some a sample and each too
 *   large for the page to hold: what of it is among some files by their paths, chosen or all of a folder; their reading,
 *   together, as one file of the library, by a reader it makes (`createReader`), which this module does not load; what such
 *   a folder is called ("a folder of samples") and what is looked for in it, a sentence
 * @property {{schema: Object, read: (given: any) => OwnContent}|null} given - The shape a caller (an agent, Python, R) may
 *   give in place of a file (`{name, …}`), as an action's parameters are written, and its reading
 */

/**
 * @typedef {Object} LibraryKind
 * @property {string} noun - What one file of it is, in the plural words of a sentence: "gene sets"
 * @property {(content: Uint8Array) => {counts: Object<string, number>}|null} parse - What the library's own form holds; null of
 *   a file that is not in that form
 * @property {(counts: Object<string, number>, tells?: string) => string} size - How much it holds: "50 sets"; of a part of it
 *   (`tells`), how much of that
 * @property {ReadonlyArray<string>} [tells] - The parts `size` may be asked of, where a method reads one alone
 * @property {OwnFiles|null} own - Null for a kind no person brings
 * @property {true} [ownOnly] - The library itself has none: every file of it is a person's own
 */

/** @type {Readonly<Record<string, LibraryKind>>} */
export const LIBRARY_KINDS = Object.freeze({
  'gene-sets': Object.freeze({
    noun: 'gene sets',
    parse: parseGeneSets,
    size: counts => formatCountOf(counts.sets, 'set'),
    own: Object.freeze({
      noun: 'a GMT file', accept: '.gmt,.csv,.tsv,.txt,.gz', read: readOwnGeneSets,
      given: Object.freeze({ schema: GIVEN_GENE_SETS, read: readGivenGeneSets }),
    }),
  }),
  network: Object.freeze({
    noun: 'network',
    parse: parseNetwork,
    size: counts => formatCountOf(counts.sources, 'source'),
    own: Object.freeze({
      noun: 'a network table', accept: '.csv,.tsv,.txt,.gz', read: readOwnNetwork,
      given: Object.freeze({ schema: GIVEN_NETWORK, read: readGivenNetwork }),
    }),
  }),
  'ligand-receptor': Object.freeze({
    noun: 'ligand and receptor pairs',
    parse: parseLigandReceptor,
    size: counts => formatCountOf(counts.pairs, 'pair'),
    own: Object.freeze({
      noun: 'a table of pairs', accept: '.csv,.tsv,.txt,.gz', read: readOwnLigandReceptor,
      given: Object.freeze({ schema: GIVEN_LIGAND_RECEPTOR, read: readGivenLigandReceptor }),
    }),
  }),
  'celltypist-model': Object.freeze({
    noun: 'cell type model',
    parse: parseCelltypistModel,
    size: counts => formatCountOf(counts.types, 'type'),
    own: Object.freeze({ noun: 'a model file', accept: '.pkl,.json,.gz', read: readOwnCelltypistModel, given: null }),
  }),
  droplets: Object.freeze({
    noun: 'raw droplets',
    parse: parseDroplets,
    size: sizeOfDroplets,
    tells: Object.freeze(['proteins']),
    own: Object.freeze({
      noun: 'raw droplets', accept: '.h5,.h5ad,.loom,.mtx,.tsv,.txt,.csv,.gz', read: null, given: null,
      several: Object.freeze({ among: rawDropletsAmong, read: readOwnDroplets, folderNoun: 'a folder of samples', folderHolds: 'In every folder inside it a raw_feature_bc_matrix was looked for, one file (.h5) or a folder of three (.mtx), and matrices with raw in their names.' }),
    }),
    ownOnly: true,
  }),
  'gene-names': Object.freeze({ noun: 'gene names', parse: parseGeneNames, size: counts => formatCountOf(counts.genes, 'gene'), own: null }),
  'gene-aliases': Object.freeze({ noun: 'common names of genes', parse: parseGeneAliases, size: counts => formatCountOf(counts.genes, 'gene'), own: null }),
  'gene-positions': Object.freeze({
    noun: 'gene positions',
    parse: parseGenePositions,
    size: counts => formatCountOf(counts.genes, 'gene'),
    own: Object.freeze({
      noun: 'a table of positions', accept: '.csv,.tsv,.txt,.gz', read: readOwnGenePositions,
      given: Object.freeze({ schema: GIVEN_GENE_POSITIONS, read: readGivenGenePositions }),
    }),
  }),
  orthologs: Object.freeze({ noun: 'orthologs', parse: parseOrthologs, size: counts => formatCountOf(counts.pairs, 'pair'), own: null }),
});

/** Whose genes an entry names; `macaque` is a cynomolgus or a rhesus monkey. */
export const LIBRARY_ORGANISMS = Object.freeze(['human', 'mouse', 'human-mouse', 'macaque', 'pig']);

/** Whether `kind` is one the app reads: a catalog may list others, which a newer page reads. */
export function isLibraryKind(kind) {
  return typeof kind === 'string' && Object.hasOwn(LIBRARY_KINDS, kind);
}
