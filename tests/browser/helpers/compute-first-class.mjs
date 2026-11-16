/**
 * The first-class matrix, said once: for each structure a Compute method
 * writes, the stored element of the fixture it is held against (its twin),
 * the computation that makes one, and the walks that must show the same
 * thing on both. `tests/browser/compute-first-class.spec.mjs` runs the walks;
 * `tests/compute-methods-contract.test.mjs` reads the rows, so a structure a
 * method adds has a row here or that contract fails.
 *
 * A walk with `waits` is written and not yet run: the package named makes it
 * pass, and takes the mark away. The walks called `undo` are held once for
 * all structures (the spec takes every computed step back and brings it
 * again before its other walks), and so are those called `reread` (the spec
 * reads a share of the cells and then every cell while a view is colored by
 * the computed column, shows the computed embedding and maps the computed
 * graph, and asks each row's walk again after each reading).
 */

/**
 * The fixture: 300 cells; it stores a twin of every structure below
 * (`scripts/generate-data-mapping-fixtures.py` `first_class_fixture`: the full
 * data-mapping fixture with the record scanpy writes beside a graph).
 */
export const FIRST_CLASS_FIXTURE = 'compute-first-class.h5ad';
export const FIRST_CLASS_CELLS = 300;

/** The computations that make the computed twins, in the order they run; each names what it writes on this fixture. */
export const FIRST_CLASS_RUNS = Object.freeze([
  // The file stores `distances` and `connectivities`: the usual name takes the first number it does not store.
  { type: 'compute.neighbors', params: { use_rep: 'X_scVI' } },
  { type: 'compute.leiden', params: { graph: 'neighbors_2_connectivities' } },
  { type: 'compute.umap', params: { graph: 'neighbors_2_connectivities', maxiter: 30 } },
]);

/**
 * @type {ReadonlyArray<{structure: string, stored: {slot: string, key: string}, computed: {slot: string, key: string},
 *   walks: ReadonlyArray<{id: string, says: string, waits?: string, refused?: boolean}>}>} `stored`: the file's
 *   own element; `refused`: what the walk asks for is refused, of both twins alike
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
].map(row => Object.freeze({ ...row, walks: Object.freeze(row.walks.map(walk => Object.freeze(walk))) })));
