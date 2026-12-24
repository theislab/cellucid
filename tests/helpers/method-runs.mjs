/**
 * Runs of every method of Compute on one planted dataset, for a contract
 * that holds of any method: what a person's own copy of a field gives
 * (`compute-run-contract.test.mjs`), what the same cells give stored in
 * another order (`compute-cell-order-contract.mjs`).
 */
import { createHash } from 'node:crypto';

import { readOwnCelltypistModel } from '../../assets/js/data/library/own-celltypist-model.js';
import { EMPTY_MOST } from '../../assets/js/data/library/droplets.js';
import { readOwnDroplets } from '../../assets/js/data/library/own-droplets.js';
import { openOwnLibraryFile, takeLibraryFile } from '../../assets/js/data/library/store.js';
import { PASS_GENES, plantedCounts, plantedLayers } from './compute-counts.mjs';
import { GROUPS } from './compute-page.mjs';
import { array, categorical, dense, strings } from './anndata-store.mjs';

/** The columns of the planted cells, each of its own numbers over the cells. */
export const FIELDS = Object.freeze(['types', 'sample', 'condition', 'site', 'age', 'time']);

/** Each cell's sample. */
const sampleOf = cell => (cell >> 2) % 6;

/**
 * The planted columns that are numbers: a pseudotime with no value on a few cells (the cells' order is not theirs by
 * it), and each sample's age, one of them with none.
 *
 * @type {Readonly<Record<string, (n: number) => Float32Array>>}
 */
export const PLANTED_NUMBERS = Object.freeze({
  time: n => Float32Array.from({ length: n }, (_, cell) => (cell % 41 === 7 ? NaN : ((cell * 7) % n) / n)),
  age: n => Float32Array.from({ length: n }, (_, cell) => [31.1, 44.7, 52.3, 39.9, 61.25, NaN][sampleOf(cell)]),
});

/** Each cell's place in a square of 100 by 100: steps of two irrational numbers, so no two distances are equal. */
const plantedPlaces = n => Float32Array.from({ length: 2 * n }, (_, at) => 100 * (((at >> 1) + 1) * (at % 2 === 0 ? Math.SQRT2 : Math.sqrt(3)) % 1));

/**
 * The options of `plantedDataset` for `n` cells with counts, the spliced
 * and unspliced ones too, a neighbor graph and `FIELDS`: a cell type a few cells have none of, a sample, its
 * condition, its site and its age, a pseudotime; `part`, four fifths of the cells
 * `in`; and `spatial`, a place in the tissue, the samples' sections on top
 * of each other.
 *
 * @param {number} [n]
 */
export function fieldsDataset(n = 300) {
  const types = Int8Array.from({ length: n }, (_, cell) => (cell % 37 === 5 ? -1 : cell % GROUPS.length));
  const samples = Int8Array.from({ length: n }, (_, cell) => sampleOf(cell));
  return {
    n, X: plantedCounts(n, 'csr').X, layers: plantedLayers(n, 'csr'), genes: [...PASS_GENES], graph: true, categorical: false,
    obs: {
      types: categorical(types, [...GROUPS]), sample: categorical(samples, ['s0', 's1', 's2', 's3', 's4', 's5']),
      condition: categorical(samples.map(sample => sample % 2), ['control', 'treated']), site: categorical(samples.map(sample => (sample >> 1) % 2), ['east', 'west']),
      time: array(PLANTED_NUMBERS.time(n), { dtype: '<f4' }),
      // Stored wider than the page holds it.
      age: array(Float64Array.from(PLANTED_NUMBERS.age(n), age => Number(age.toFixed(2))), { dtype: '<f8' }), part: categorical(Int8Array.from({ length: n }, (_, cell) => (cell % 5 === 0 ? 1 : 0)), ['in', 'out']),
    },
    obsm: { spatial: dense(plantedPlaces(n), [n, 2]) },
  };
}

/** A person's own model of three cell types over the genes of the planted counts, as a file: a page opens it before a run names it (`openRunFiles`). */
const MODEL_FILE = Object.freeze({
  name: 'planted model.json',
  bytes: new TextEncoder().encode(JSON.stringify({
    cells: 90, types: ['one', 'two', 'three'], genes: PASS_GENES.slice(0, 6), intercepts: [-0.5, -0.25, -0.75], means: [6, 6, 6, 6, 6, 6], scales: [1, 1.5, 1, 2, 1, 1],
    weights: [[1, -0.5, 0.25, 0, -1, 0.5], [-1, 0.75, 0, 0.5, 0.25, -0.5], [0.25, 0, -0.75, -0.25, 1, 0.5]],
  })),
});
const MODEL = Object.freeze({ file: MODEL_FILE.name, sha256: createHash('sha256').update(readOwnCelltypistModel(MODEL_FILE.name, MODEL_FILE.bytes).content).digest('hex') });

/** The panel of the planted cells: a table of `obsm`, so a modality of the dataset, two of it isotype controls. */
const PANEL = Object.freeze(['CD3', 'CD4', 'CD8a', 'CD19', 'IgG1_control', 'IgG2a_control']);

/** What `n` planted cells hold beside their genes for the methods that read surface proteins: the counts of the panel. */
export const proteinsOf = n => ({
  obsm: { protein_expression: dense(Float32Array.from({ length: n * PANEL.length }, (_, at) => 2 + ((at * 7) % 13) + (at % 5 === 0 ? 60 : 0)), [n, PANEL.length]) },
  uns: { protein_names: strings([...PANEL]) },
});

/** What the panel reads in a planted raw file: two droplets of each number of molecules a capture sums. */
function panelRead() {
  const droplets = new Float64Array(EMPTY_MOST).fill(2);
  const sums = Float64Array.from({ length: EMPTY_MOST * PANEL.length }, (_, at) => 0.5 + (at % 5) / 10);
  return { droplets, sums, squares: sums.map(sum => sum * sum), near: { barcodes: new Uint32Array(0), molecules: new Uint16Array(0), counts: new Uint8Array(0) } };
}

/** What a raw file says of the soup of the planted cells and of their proteins: droplets that no barcode names, so of whatever cells are asked of. */
const { content: SOUP } = await readOwnDroplets([new File([], 'planted droplets.h5')], {
  createReader: () => ({
    readDroplets: async () => ({
      ids: [...PASS_GENES], names: [...PASS_GENES], droplets: 60, proteins: { ids: [...PANEL], names: [...PANEL] },
      captures: [{ around: '', droplets: 60, molecules: 280, sums: Float64Array.of(70, 60, 50, 40, 30, 20, 10), barcodes: new Uint32Array(0), proteins: panelRead() }],
    }),
    close() {},
  }),
});
const DROPLETS = Object.freeze({ file: 'planted droplets.h5', sha256: createHash('sha256').update(SOUP).digest('hex') });

/** Keep on `page` (`compute-page.mjs`) the files of a person's own that the runs here name. */
export async function openRunFiles(page) {
  const { environment } = page.disk;
  await openOwnLibraryFile(MODEL_FILE.name, MODEL_FILE.bytes, { kind: 'celltypist-model', environment });
  await takeLibraryFile({ ...DROPLETS, name: DROPLETS.file, kind: 'droplets', content: SOUP }, environment);
}

const category = (field, name) => ({ field, category: name, cell: null });
const categories = (field, ...names) => ({ field, categories: names });
const comparison = (field, reference, test) => ({ field, reference, test });

/** A person's own ligands and receptors over the genes of the planted counts, one receptor a complex. */
export const INTERACTION_LIST = Object.freeze({ name: 'planted pairs', pairs: [[0, 1], [1, 0], [2, 3], [4, 0], [5, 5]].map(([ligand, receptor], at) => ({ ligand: PASS_GENES[ligand], receptor: at === 2 ? `${PASS_GENES[receptor]}_${PASS_GENES[1]}` : PASS_GENES[receptor] })) });

/** A person's own positions of the genes of the planted counts, along two chromosomes. */
const POSITIONS = Object.freeze({ name: 'planted positions', genes: PASS_GENES.map((gene, at) => ({ gene, chromosome: at < 5 ? '1' : '2', start: 1000 * at + 1, end: 1000 * at + 900 })) });

/**
 * One a kind of input a method reads a field of the cells by, and each
 * method that reads one: its parameters, by the names of the fields (`of`),
 * those of a run before it by what that was named (`suffix`).
 *
 * @type {ReadonlyArray<[string, (of: Record<string, string>, suffix: string) => Object]>}
 */
export const FIELD_RUNS = Object.freeze([
  ['paga', of => ({ groups: of.types })],
  ['dendrogram', of => ({ groupby: of.types })],
  ['label-purity', of => ({ labels: of.types })],
  ['label-agreement', of => ({ labels: of.types, reference: of.site })],
  ['label-propagation', of => ({ labels: of.types, unlabeled: categories(of.types, 'delta') })],
  ['leiden', of => ({ restrict_to: categories(of.types, 'alpha', 'beta') })],
  ['dpt', of => ({ root: category(of.types, 'alpha') })],
  ['palantir', of => ({ root: category(of.types, 'alpha'), terminal_states: categories(of.types, 'beta', 'gamma') })],
  ['velocity-fates', of => ({ terminal_states: categories(of.types, 'beta', 'gamma'), min_r2: 0 })],
  ['batch-mixing', of => ({ batch_key: of.sample, label_key: of.types })],
  ['highly-variable-genes', of => ({ batch_key: of.sample })],
  ['scrublet', of => ({ batch_key: of.condition })],
  ['decontx', of => ({ batch_key: of.condition, groupby: of.types, max_iter: 5 })],
  ['qc-flags', of => ({ groupby: of.sample })],
  ['embedding-density', of => ({ groupby: of.types })],
  ['arrange-sections', of => ({ section_key: of.sample, section_order: categories(of.sample, 's4', 's2'), within_key: of.site })],
  ['tissue-neighbors', of => ({ section_key: of.sample, within_key: of.site, n_neighs: 5 })],
  ['neighborhood-enrichment', of => ({ groupby: of.types, section_key: of.sample, within_key: of.site })],
  ['co-occurrence', of => ({ groupby: of.types, section_key: of.sample, within_key: of.site, n_steps: 5 })],
  ['neighborhood-change', of => ({ groupby: of.types, condition: comparison(of.condition, 'control', 'treated'), sample_key: of.sample, section_key: of.sample, within_key: of.site })],
  ['spatial-genes', of => ({ section_key: of.sample, within_key: of.site })],
  ['niches', of => ({ groupby: of.types, section_key: of.sample, within_key: of.site, n_neighs: 6, n_niches: 3 })],
  ['liana', of => ({ groupby: of.types, resource: INTERACTION_LIST, n_perms: 40 })],
  ['copy-number', of => ({ reference: categories(of.types, 'alpha', 'beta'), groupby: of.site, positions: POSITIONS, window_size: 4, step: 1, n_comps: 2 })],
  ['condition-enrichment', of => ({ condition: comparison(of.condition, 'control', 'treated'), sample_key: of.sample, covariates: [of.site, of.age] })],
  ['condition-enrichment', of => ({ condition: comparison(of.condition, 'control', 'treated'), sample_key: false })],
  ['edistance', of => ({ control: categories(of.types, 'alpha'), permutations: 30 })],
  ['mixscape', of => ({ control: categories(of.types, 'alpha'), split_by: of.sample, min_de_genes: 1 })],
  ['gene-trends', of => ({ pseudotime: of.time })],
  ['value-axes', of => ({ x: { type: 'gene_expression', key: 'g0' }, y: { type: 'continuous_obs', key: of.time } })],
  ['gene-programs', of => ({ sample_key: of.sample, n_programs: 2, restarts: 3, outlier_cut: 1.4, use_mask: false })],
  ['celltypist', of => ({ model: MODEL, over_clustering: of.types })],
  // The groups of a graph of groups, which its own result reads by the field.
  ['umap', (of, suffix) => ({ init_pos: 'paga', init_paga: `uns/paga_${suffix}`, maxiter: 5 })],
  // Last: a correction is what a method after it would read; one that names what it reads is not that of another before it.
  ['harmony', of => ({ batch_key: [of.sample, of.site], nclust: 4 })],
  ['combat', of => ({ batch_key: of.condition, covariates: [of.site], use_mask: false, n_comps: 2 })],
  // Under a name of its own: its graph is the one a method after it would read.
  ['bbknn', (of, suffix) => ({ batch_key: of.sample, key_added: `bbknn_${suffix}` })],
]);

/** A person's own network of two sources, over the genes of the planted counts. */
const NETWORK = Object.freeze({ name: 'planted network', edges: PASS_GENES.slice(0, 6).map((gene, at) => ({ source: at % 2 === 0 ? 'one' : 'two', target: gene, weight: at % 3 === 0 ? -1 : 1 })) });

/** The reference a method that reads one is mapped onto (`compute-page.mjs` `referencesOf`). */
export const REFERENCE = 'planted reference';

/**
 * A run of each other method, and of a method of `FIELD_RUNS` without the
 * fields it may leave out: by fields of the dataset only, as (`of`) names
 * them.
 */
export const OTHER_RUNS = Object.freeze([
  ['qc-metrics', () => ({ qc_vars: [] })],
  ['ulm', () => ({ network: NETWORK, tmin: 1 })],
  ['gene-programs', () => ({ sample_key: false, n_programs: 3, restarts: 3, outlier_cut: 1.4, use_mask: false })],
  ['celltypist', () => ({ model: MODEL, majority_voting: false, mode: 'prob match', probabilities: true })],
  ['normalize-total', () => ({})],
  ['highly-variable-genes', () => ({ flavor: 'seurat', n_top_genes: 4 })],
  ['pca', () => ({ use_mask: false, n_comps: 3 })],
  ['neighbors', () => ({ n_neighbors: 12 })],
  ['tsne', () => ({ n_iter: 20, early_exaggeration_iter: 10 })],
  ['draw-graph', () => ({ maxiter: 5 })],
  ['diffmap', () => ({})],
  ['palantir-diffmap', () => ({})],
  ['score-genes', () => ({ gene_list: { name: 'set', genes: ['g0', 'g1', 'g2'] } })],
  ['score-genes-cell-cycle', () => ({ s_genes: { name: 'S', genes: ['g0', 'g1', 'g2'] }, g2m_genes: { name: 'G2M', genes: ['g3', 'g4', 'g5'] } })],
  ['layout-quality', () => ({})],
  ['tissue-neighbors', () => ({ section_key: false, rule: 'radius', radius: 20 })],
  ['neighborhood-enrichment', of => ({ groupby: of.types, section_key: false })],
  ['co-occurrence', of => ({ groupby: of.types, section_key: false, radius: 30, n_steps: 8 })],
  ['neighborhood-change', of => ({ groupby: of.types, condition: comparison(of.condition, 'treated', 'control'), sample_key: of.sample, section_key: false })],
  ['spatial-genes', () => ({ section_key: false, use_mask: true, min_cells: 0 })],
  ['niches', of => ({ groupby: of.types, section_key: false, n_niches: 4, n_init: 2 })],
  ['mixscape', of => ({ control: categories(of.types, 'alpha'), split_by: false, min_de_genes: 1 })],
  ['ingest', () => ({ reference: REFERENCE, labels: ['types'] })],
  ['label-propagation', of => ({ labels: of.types, unlabeled: null })],
  ['batch-mixing', of => ({ batch_key: of.sample, label_key: null })],
  ['scrublet', () => ({ batch_key: false })],
  ['decontx', of => ({ batch_key: false, groupby: of.types, max_iter: 5 })],
  ['decontx', of => ({ batch_key: false, groupby: of.types, droplets: DROPLETS, max_iter: 5 })],
  ['embedding-density', () => ({ groupby: null })],
  ['combat', of => ({ batch_key: of.sample, covariates: null, use_mask: false, n_comps: 2 })],
  ['velocity', () => ({ min_r2: 0 })],
  ['dsb', () => ({ droplets: DROPLETS })],
  ['hashtags', () => ({ tags: 'CD3, CD4, CD8a' })],
  // Of two spaces the file stores; last, for its graph takes the mapped one's place.
  ['weighted-neighbors', () => ({ rna_rep: 'X_scVI', protein_rep: 'X_umap_2d', n_neighbors: 8, n_multineighbors: 40 })],
]);
