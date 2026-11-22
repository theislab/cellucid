/**
 * The first-class matrix, said once: for each structure a Compute method
 * writes, the fixture it runs on, the stored element of it the computed
 * one is held against (its twin),
 * the computation that makes one, and the walks that must show the same
 * thing on both. `tests/browser/compute-first-class.spec.mjs` runs the walks;
 * `tests/compute-methods-contract.test.mjs` reads the rows, so a structure a
 * method adds has a row here or that contract fails.
 *
 * Every walk runs and must pass: a walk the app cannot do yet is a defect
 * of the app, never a walk marked as owed (a mark would hide any other
 * failure the walk meets behind the one it names). The walks
 * called `undo` are held once for all structures (the spec takes every
 * computed step back and brings it again before its other walks), and so
 * are those called `reread` (the spec reads a share of the cells and then
 * every cell while a view is colored by the computed column, shows the
 * computed embedding and maps the computed graph, and asks each row's walk
 * again after each reading).
 */

/**
 * The fixture of the latent-space methods' rows (neighbors, UMAP, Leiden):
 * 300 cells; it stores a twin of every structure those methods write
 * (`scripts/generate-data-mapping-fixtures.py` `first_class_fixture`: the
 * full data-mapping fixture with the record scanpy writes beside a graph).
 */
export const FIRST_CLASS_FIXTURE = 'compute-first-class.h5ad';
export const FIRST_CLASS_CELLS = 300;

/**
 * The fixture of the Prepare rows: the counts of 600 cells and 300 genes
 * with scanpy's stored twin of every structure QC metrics, QC flags, gene
 * selection and PCA write (`scripts/generate-counts-fixtures.py`
 * `first_class_anndata`).
 */
export const PREPARE_FIXTURE = 'compute-counts-first-class.h5ad';
export const PREPARE_CELLS = 600;

/**
 * The fixture of the raw-mapped row: `X` the log-normalised values of 150
 * selected genes, `raw` the counts of all 300 with the selection stored in
 * `raw.var` (`scripts/generate-counts-fixtures.py` `raw_anndata`). Its
 * expression is mapped to `raw`, so a selection computed on its counts is a
 * column of `raw.var`.
 */
export const RAW_FIXTURE = 'compute-counts-raw.h5ad';
export const RAW_CELLS = 600;

/** The computations that make the computed twins, in the order they run; each names what it writes on this fixture. */
export const FIRST_CLASS_RUNS = Object.freeze([
  // The file stores `distances` and `connectivities`: the usual name takes the first number it does not store.
  { type: 'compute.neighbors', params: { use_rep: 'X_scVI' } },
  { type: 'compute.leiden', params: { graph: 'neighbors_2_connectivities' } },
  { type: 'compute.umap', params: { graph: 'neighbors_2_connectivities', maxiter: 30 } },
]);

/**
 * The computations of the Prepare rows on their fixture, in order. The file
 * stores a twin of each set of keys, so each set is numbered as one
 * (`total_counts_2`, …).
 */
export const PREPARE_RUNS = Object.freeze([
  { type: 'compute.qc-metrics', params: {} },
  { type: 'compute.qc-flags', params: {} },
  { type: 'compute.highly-variable-genes', params: { flavor: 'seurat', n_top_genes: 100, batch_key: 'sample' } },
  // The file stores scanpy's PCA under `pca`: the set takes `pca_2`, the key scanpy writes all three under
  // (`key_added`: obsm, varm and uns alike).
  { type: 'compute.pca', params: { n_comps: 20, mask_var: 'highly_variable_2' } },
]);

/** The computation of the raw-mapped row: a selection on the counts of `raw`, numbered as the file stores `raw.var['highly_variable']`. */
export const RAW_RUNS = Object.freeze([
  { type: 'compute.highly-variable-genes', params: { flavor: 'seurat', n_top_genes: 100 } },
]);

/** Each fixture of the matrix, the cells it opens with and the computations that make its computed twins. */
export const FIRST_CLASS_FIXTURES = Object.freeze({
  [FIRST_CLASS_FIXTURE]: Object.freeze({ cells: FIRST_CLASS_CELLS, runs: FIRST_CLASS_RUNS }),
  [PREPARE_FIXTURE]: Object.freeze({ cells: PREPARE_CELLS, runs: PREPARE_RUNS }),
  [RAW_FIXTURE]: Object.freeze({ cells: RAW_CELLS, runs: RAW_RUNS }),
});

/**
 * @type {ReadonlyArray<{fixture: string, structure: string, stored: {slot: string, key: string}, computed: {slot: string, key: string},
 *   walks: ReadonlyArray<{id: string, says: string, refused?: boolean}>}>} `fixture`: the file the row
 *   runs on (a key of `FIRST_CLASS_FIXTURES`); `stored`: the file's own element; `refused`: what the walk asks for is
 *   refused, of both twins alike
 */
export const FIRST_CLASS_MATRIX = Object.freeze([
  {
    structure: 'obs.labels',
    stored: { slot: 'obs', key: 'cell_type' },
    computed: { slot: 'obs', key: 'leiden' },
    walks: [
      { id: 'listed', says: 'it is a categorical field of the dataset' },
      // Before it is read a computed clustering says its count (the spec holds that as the runs land); a stored
      // column of an `.h5ad` says none until it is read, so the twins are compared once both are.
      { id: 'counted', says: 'once it is read, the field list says as many categories as it has' },
      { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
      { id: 'filter', says: 'hiding one of its categories hides that category\'s cells, and showing it brings them back' },
      { id: 'rename', says: 'a category of it is renamed, and Undo takes the name back' },
      { id: 'summary', says: 'another field is summarized by its categories' },
      { id: 'undo', says: 'Undo across the step that made it takes it out of every list, and Redo brings it back' },
      { id: 'markers', says: 'Marker genes run on it: every one of its categories has its genes, and the run is out of date once other clusters are computed under its key (still so after another analysis changed and its result was drawn another way), not when another result lands' },
      // A result is the groups it ran on: what the column under its key holds since (other clusters, none) is
      // never read to say what the result is, when the analyses are captured or when a result is put back.
      { id: 'markers-kept', says: 'with Marker genes run on it, the result stays as it ran across other clusters computed under its key, Undo, the clustering removed, and a result put back while it is gone' },
      { id: 'composition', says: 'Composition runs on it as the field of cell types' },
      { id: 'composition-kept', says: 'with Composition run on it, the result stays as it ran across the same' },
      // What a person chose of the data is theirs: a setting that names the column is kept as it is while other
      // clusters are under its key or none, says so while the column is gone, and is put back by every move.
      { id: 'quick-set-kept', says: 'with Quick showing its composition, the choice stays across other clusters computed under its key (shown at once, the step that set it out of date), Undo, the clustering removed (said, the other fields still shown), a setting changed and undone while it is gone, and the removal undone' },
      { id: 'detailed-set-kept', says: 'with Detailed plotting it, the choice stays across the same' },
      { id: 'markers-set-kept', says: 'with Marker genes set to group by it, the option stays across the same, and a run while it is gone is refused' },
      { id: 'reread', says: 'after the cells are read again it is still a result the Computed list names, and the view colored by it still is' },
      { id: 'session', says: 'a saved session reopens it, with its values and from its recipe alone' },
      { id: 'anndata', says: 'Save AnnData writes it, anndata reads it, and the packages apply the session onto the object' },
    ],
  },
  {
    structure: 'obsm.embedding',
    stored: { slot: 'obsm', key: 'X_umap' },
    computed: { slot: 'obsm', key: 'X_umap_2' },
    walks: [
      { id: 'enabled', says: 'it is an embedding the data mapping offers' },
      { id: 'shown', says: 'a view shows it, every cell placed' },
      { id: 'undo', says: 'Undo across the step that made it takes it out of the mapping, and Redo brings it back' },
      { id: 'figure', says: 'the figure Export would download draws it' },
      { id: 'reread', says: 'after the cells are read again the view that shows it still shows it, every open cell placed' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    structure: 'obsp.connectivities',
    stored: { slot: 'obsp', key: 'connectivities' },
    computed: { slot: 'obsp', key: 'neighbors_2_connectivities' },
    walks: [
      { id: 'mapped', says: 'it is mapped as the neighbor graph' },
      { id: 'read', says: 'a method reads it: clusters are computed from it' },
      { id: 'edges', says: 'its edges are drawn in a view: the screen with them on is another picture' },
      { id: 'reread', says: 'after the cells are read again it is still the mapped graph, and its edges are drawn among the open cells' },
      { id: 'session', says: 'a share carries it or computes it again on opening' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    structure: 'obsp.distances',
    stored: { slot: 'obsp', key: 'distances' },
    computed: { slot: 'obsp', key: 'neighbors_2_distances' },
    walks: [
      // A matrix of distances is no neighbor graph (it is not symmetric): the mapping refuses the file's and the computed one alike.
      { id: 'mapped', says: 'mapping it as the neighbor graph is refused the same way', refused: true },
      { id: 'session', says: 'a share carries it or computes it again on opening' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    structure: 'uns.record',
    stored: { slot: 'uns', key: 'scvi' },
    computed: { slot: 'uns', key: 'neighbors_2' },
    walks: [
      { id: 'record', says: 'it is read as the record of a neighbor graph: where its matrices are and how it was made' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'reread', says: 'after the cells are read again it is still read as that record' },
      { id: 'anndata', says: 'Save AnnData writes it and scanpy reads it' },
    ],
  },
  // The Prepare rows, on the counts fixture.
  {
    fixture: PREPARE_FIXTURE,
    structure: 'obs.numbers',
    stored: { slot: 'obs', key: 'total_counts' },
    computed: { slot: 'obs', key: 'total_counts_2' },
    walks: [
      { id: 'listed-continuous', says: 'it is a continuous field of the dataset' },
      { id: 'color-continuous', says: 'the view is colored by it, every cell given a value' },
      { id: 'range-filter', says: 'a visible range of it shows only the cells whose value lies in the range, as many as a summary within the range counts, and its reset shows every cell again' },
      { id: 'summarized', says: 'it is summarized by the categories of another field, every cell counted once' },
      { id: 'session', says: 'a saved session reopens it, with its values and from its recipe alone' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'obs.counts',
    stored: { slot: 'obs', key: 'n_genes_by_counts' },
    computed: { slot: 'obs', key: 'n_genes_by_counts_2' },
    walks: [
      { id: 'listed-continuous', says: 'it is a continuous field of the dataset' },
      { id: 'color-continuous', says: 'the view is colored by it, every cell given a value' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'obs.flags',
    stored: { slot: 'obs', key: 'outlier' },
    computed: { slot: 'obs', key: 'outlier_2' },
    walks: [
      { id: 'listed', says: 'it is a field of the dataset' },
      { id: 'color', says: 'the view is colored by it, and its legend counts every cell once' },
      { id: 'filter', says: 'hiding one of its values hides those cells, and showing it brings them back' },
      { id: 'highlight-page', says: 'a highlight page made from one of its values holds every cell of that value' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'var.numbers',
    stored: { slot: 'var', key: 'means' },
    computed: { slot: 'var', key: 'means_2' },
    walks: [
      // A column of numbers marks no genes: the mapping refuses the file's and the computed one alike.
      { id: 'mapped-genes', says: 'mapping it as the highly variable genes is refused the same way', refused: true },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'var.selection',
    stored: { slot: 'var', key: 'highly_variable' },
    computed: { slot: 'var', key: 'highly_variable_2' },
    walks: [
      { id: 'mapped-genes', says: 'it is mapped as the highly variable genes' },
      // Another selection under its key is asked of the computed twin alone (no computation replaces a column of the file).
      { id: 'markers-genes', says: 'mapped, Marker genes with "Only genes in: Highly variable" tests only the genes it marks, and the run is out of date once another selection is computed under its key, up to date again when that is undone' },
      { id: 'diagnostic', says: 'its gene plot draws the genes it marks apart from the others, with a row of its table for every gene' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: RAW_FIXTURE,
    structure: 'var.selection',
    stored: { slot: 'raw.var', key: 'highly_variable' },
    computed: { slot: 'raw.var', key: 'highly_variable_2' },
    walks: [
      { id: 'candidate', says: 'with the expression mapped to raw, it is a highly variable genes candidate of raw.var, and mapped as the highly variable genes' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'var.flags',
    stored: { slot: 'var', key: 'highly_variable_intersection' },
    computed: { slot: 'var', key: 'highly_variable_intersection_2' },
    walks: [
      { id: 'mapped-genes', says: 'it marks genes: it is mapped as the highly variable genes' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'obsm.latent',
    stored: { slot: 'obsm', key: 'X_pca' },
    computed: { slot: 'obsm', key: 'pca_2' },
    walks: [
      { id: 'mapped-latent', says: 'it is mapped as the latent space' },
      { id: 'latent-outliers', says: 'mapped as the latent space, the outlier filter of a field hides the cells of each category furthest from it there, as many of each, and its threshold of 1 shows them again' },
      { id: 'neighbors', says: 'a method reads it: neighbors are computed in it' },
      { id: 'layout', says: 'its first two columns are a layout Data mapping offers, and once enabled a view shows them, every cell placed' },
      { id: 'session', says: 'a saved session reopens it' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'varm.loadings',
    stored: { slot: 'varm', key: 'PCs' },
    computed: { slot: 'varm', key: 'pca_2' },
    walks: [
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'session', says: 'a saved session reopens it: saved again from there, the copy holds it as it holds the stored one' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
  {
    fixture: PREPARE_FIXTURE,
    structure: 'uns.decomposition',
    stored: { slot: 'uns', key: 'pca' },
    computed: { slot: 'uns', key: 'pca_2' },
    walks: [
      { id: 'decomposition', says: 'it is read as the record of a decomposition: its variance and the share of it each component explains' },
      { id: 'diagnostic', says: 'the variance plot draws from it: a bar a component, its share, the cumulative share, and a table row a component (for the computed twin, what its Computed details draw)' },
      { id: 'result', says: 'the result that holds it lists it among its elements' },
      { id: 'anndata', says: 'Save AnnData writes it and anndata reads it' },
    ],
  },
].map(row => Object.freeze({ fixture: FIRST_CLASS_FIXTURE, ...row, walks: Object.freeze(row.walks.map(walk => Object.freeze(walk))) })));
