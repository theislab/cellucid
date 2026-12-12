/**
 * @fileoverview The kernel programs of the app, said once: every program a
 * worker of the pool can run is in this list, and nowhere else.
 *
 * A program joins by its line here: its id and the module that defines it.
 * From the list follow, with no further edit: the workers that can run it
 * (`engine/member.js` is handed `loadProgram`, which loads a run's program
 * by its id), and the comparison that holds its bytes to be the same in one
 * thread and on gangs over both transports (`tests/numerics-programs.test.mjs`,
 * which refuses a program without examples by name).
 *
 * A worker loads the code of the programs it runs and of no other: every
 * chain ends its gang's workers and starts new ones (that is how its arena
 * is given back), so what a worker loads to start is paid on every chain
 * (measured: developer doc 40, the engine and the worker gang).
 *
 * @module numerics/programs
 */

/** By id, the program's module and its export, in the order `loadPrograms` answers them. */
const LOADERS = Object.freeze({
  'neighbor-search': () => import('./neighbor-search.js').then(module => module.NEIGHBOR_SEARCH),
  'neighbor-exact': () => import('./neighbor-exact.js').then(module => module.NEIGHBOR_EXACT),
  'neighbor-weights': () => import('./neighbor-weights.js').then(module => module.NEIGHBOR_WEIGHTS),
  'neighbor-graph-weights': () => import('./neighbor-weights.js').then(module => module.NEIGHBOR_GRAPH_WEIGHTS),
  'query-weights': () => import('./query-weights.js').then(module => module.QUERY_WEIGHTS),
  'label-vote': () => import('./label-vote.js').then(module => module.LABEL_VOTE),
  lisi: () => import('./lisi.js').then(module => module.LISI),
  'graph-order': () => import('./graph-order.js').then(module => module.GRAPH_ORDER),
  'ordered-graph': () => import('./ordered-graph.js').then(module => module.ORDERED_GRAPH),
  'graph-eigen': () => import('./graph-eigen.js').then(module => module.GRAPH_EIGEN),
  'latent-start': () => import('./latent-start.js').then(module => module.LATENT_START),
  'spectral-start': () => import('./spectral-start.js').then(module => module.SPECTRAL_START),
  'paga-start': () => import('./paga-start.js').then(module => module.PAGA_START),
  'shortest-paths': () => import('./shortest-paths.js').then(module => module.SHORTEST_PATHS),
  'umap-layout': () => import('./umap-layout.js').then(module => module.UMAP_LAYOUT),
  leiden: () => import('./leiden.js').then(module => module.LEIDEN),
  'leiden-search': () => import('./leiden-search.js').then(module => module.LEIDEN_SEARCH),
  'matrix-totals': () => import('./matrix-totals.js').then(module => module.MATRIX_TOTALS),
  'highly-expressed': () => import('./highly-expressed.js').then(module => module.HIGHLY_EXPRESSED),
  'size-factors': () => import('./size-factors.js').then(module => module.SIZE_FACTORS),
  'pca-krylov': () => import('./pca-krylov.js').then(module => module.PCA_KRYLOV),
  'latent-columns': () => import('./latent-columns.js').then(module => module.LATENT_COLUMNS),
  'latent-stack': () => import('./latent-columns.js').then(module => module.LATENT_STACK),
  'rows-gather': () => import('./latent-columns.js').then(module => module.ROWS_GATHER),
  'qc-pass': () => import('./qc-pass.js').then(module => module.QC_PASS),
  'qc-flags': () => import('./qc-flags.js').then(module => module.QC_FLAGS),
  'hvg-pass': () => import('./hvg-pass.js').then(module => module.HVG_PASS),
  'hvg-select': () => import('./hvg-select.js').then(module => module.HVG_SELECT),
  'group-medians': () => import('./group-medians.js').then(module => module.GROUP_MEDIANS),
  'scrublet-scores': () => import('./scrublet-scores.js').then(module => module.SCRUBLET_SCORES),
  'group-means': () => import('./group-means.js').then(module => module.GROUP_MEANS),
  paga: () => import('./paga.js').then(module => module.PAGA),
  'multiscale-space': () => import('./multiscale-space.js').then(module => module.MULTISCALE_SPACE),
  'root-of-category': () => import('./root-of-category.js').then(module => module.ROOT_OF_CATEGORY),
  'diffusion-pseudotime': () => import('./diffusion-pseudotime.js').then(module => module.DIFFUSION_PSEUDOTIME),
  waypoints: () => import('./waypoints.js').then(module => module.WAYPOINTS),
  'palantir-order': () => import('./palantir-order.js').then(module => module.PALANTIR_ORDER),
  'palantir-fates': () => import('./palantir-fates.js').then(module => module.PALANTIR_FATES),
  'palantir-cells': () => import('./palantir-cells.js').then(module => module.PALANTIR_CELLS),
  'codes-at': () => import('./codes-at.js').then(module => module.CODES_AT),
  'codes-subset': () => import('./codes-subset.js').then(module => module.CODES_SUBSET),
  'gene-trends-pass': () => import('./gene-trends-pass.js').then(module => module.GENE_TRENDS_PASS),
  'gene-score': () => import('./gene-score.js').then(module => module.GENE_SCORE),
  'cell-phase': () => import('./cell-phase.js').then(module => module.CELL_PHASE),
  'grid-convolution': () => import('./grid-convolution.js').then(module => module.GRID_CONVOLUTION),
  'space-tree': () => import('./space-tree.js').then(module => module.SPACE_TREE),
  'tsne-layout': () => import('./tsne-layout.js').then(module => module.TSNE_LAYOUT),
  'layout-neighbors': () => import('./layout-neighbors.js').then(module => module.LAYOUT_NEIGHBORS),
  'kept-share': () => import('./kept-share.js').then(module => module.KEPT_SHARE),
  'label-purity': () => import('./label-purity.js').then(module => module.LABEL_PURITY),
  'label-spreading': () => import('./label-spreading.js').then(module => module.LABEL_SPREADING),
  'label-agreement': () => import('./label-agreement.js').then(module => module.LABEL_AGREEMENT),
  forceatlas2: () => import('./forceatlas2.js').then(module => module.FORCEATLAS2),
  'embedding-density': () => import('./embedding-density.js').then(module => module.EMBEDDING_DENSITY),
  neighborhoods: () => import('./neighborhoods.js').then(module => module.NEIGHBORHOODS),
  'nhood-counts': () => import('./nhood-counts.js').then(module => module.NHOOD_COUNTS),
  'abundance-test': () => import('./abundance-test.js').then(module => module.ABUNDANCE_TEST),
  'nhood-spread': () => import('./nhood-spread.js').then(module => module.NHOOD_SPREAD),
});

/**
 * The program of `id`, its module loaded (once: a module is loaded once a
 * thread).
 *
 * @param {string} id
 * @returns {Promise<Readonly<import('../program.js').Program>>}
 */
export async function loadProgram(id) {
  if (typeof id !== 'string' || !Object.hasOwn(LOADERS, id)) throw new RangeError(`No program is named '${String(id)}'.`);
  const program = await LOADERS[id]();
  if (program?.id !== id) throw new TypeError(`The program listed as '${id}' is named '${String(program?.id)}'.`);
  return program;
}

/**
 * Every program of the app, in the list's order.
 *
 * @returns {Promise<ReadonlyArray<Readonly<import('../program.js').Program>>>}
 */
export async function loadPrograms() {
  return Object.freeze(await Promise.all(Object.keys(LOADERS).map(loadProgram)));
}
