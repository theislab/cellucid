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

import { ContractError } from '../../utils/errors.js';

/** By id, the program's module and its export, in the order `loadPrograms` answers them. */
const LOADERS = Object.freeze({
  'neighbor-search': () => import('./neighbor-search.js').then(module => module.NEIGHBOR_SEARCH),
  'neighbor-exact': () => import('./neighbor-exact.js').then(module => module.NEIGHBOR_EXACT),
  'neighbor-weights': () => import('./neighbor-weights.js').then(module => module.NEIGHBOR_WEIGHTS),
  'neighbor-graph-weights': () => import('./neighbor-weights.js').then(module => module.NEIGHBOR_GRAPH_WEIGHTS),
  'unit-rows': () => import('./unit-rows.js').then(module => module.UNIT_ROWS),
  'modality-weights': () => import('./modality-weights.js').then(module => module.MODALITY_WEIGHTS),
  'query-weights': () => import('./query-weights.js').then(module => module.QUERY_WEIGHTS),
  'label-vote': () => import('./label-vote.js').then(module => module.LABEL_VOTE),
  'linear-model': () => import('./linear-model.js').then(module => module.LINEAR_MODEL),
  'logged-totals': () => import('./logged-totals.js').then(module => module.LOGGED_TOTALS),
  'label-sets': () => import('./label-sets.js').then(module => module.LABEL_SETS),
  'cluster-vote': () => import('./cluster-vote.js').then(module => module.CLUSTER_VOTE),
  'vote-reasons': () => import('./vote-reasons.js').then(module => module.VOTE_REASONS),
  lisi: () => import('./lisi.js').then(module => module.LISI),
  'set-search': () => import('./set-search.js').then(module => module.SET_SEARCH),
  'pair-distances': () => import('./pair-distances.js').then(module => module.PAIR_DISTANCES),
  'screen-cells': () => import('./screen-cells.js').then(module => module.SCREEN_CELLS),
  'changed-genes': () => import('./changed-genes.js').then(module => module.CHANGED_GENES),
  'nearest-references': () => import('./nearest-references.js').then(module => module.NEAREST_REFERENCES),
  'mixture-classes': () => import('./mixture-classes.js').then(module => module.MIXTURE_CLASSES),
  'balanced-lists': () => import('./balanced-lists.js').then(module => module.BALANCED_LISTS),
  'section-grid': () => import('./section-grid.js').then(module => module.SECTION_GRID),
  'tissue-composition': () => import('./tissue-composition.js').then(module => module.TISSUE_COMPOSITION),
  'pair-rings': () => import('./pair-rings.js').then(module => module.PAIR_RINGS),
  'tissue-neighbors': () => import('./tissue-neighbors.js').then(module => module.TISSUE_NEIGHBORS),
  'edge-types': () => import('./edge-types.js').then(module => module.EDGE_TYPES),
  'edge-groups': () => import('./edge-groups.js').then(module => module.EDGE_GROUPS),
  'pair-changes': () => import('./pair-changes.js').then(module => module.PAIR_CHANGES),
  autocorrelation: () => import('./autocorrelation.js').then(module => module.AUTOCORRELATION),
  'graph-trim': () => import('./graph-trim.js').then(module => module.GRAPH_TRIM),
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
  'type-sums': () => import('./type-sums.js').then(module => module.TYPE_SUMS),
  'genome-windows': () => import('./genome-windows.js').then(module => module.GENOME_WINDOWS),
  'interaction-rows': () => import('./interaction-rows.js').then(module => module.INTERACTION_ROWS),
  'interaction-scores': () => import('./interaction-scores.js').then(module => module.INTERACTION_SCORES),
  'interaction-table': () => import('./interaction-table.js').then(module => module.INTERACTION_TABLE),
  'label-shuffles': () => import('./label-shuffles.js').then(module => module.LABEL_SHUFFLES),
  'rank-aggregate': () => import('./rank-aggregate.js').then(module => module.RANK_AGGREGATE),
  'shuffle-starts': () => import('./shuffle-starts.js').then(module => module.SHUFFLE_STARTS),
  'matrix-totals': () => import('./matrix-totals.js').then(module => module.MATRIX_TOTALS),
  'cell-rows': () => import('./cell-rows.js').then(module => module.CELL_ROWS),
  nmf: () => import('./nmf.js').then(module => module.NMF),
  'program-consensus': () => import('./program-consensus.js').then(module => module.PROGRAM_CONSENSUS),
  'program-usages': () => import('./program-usages.js').then(module => module.PROGRAM_USAGES),
  'highly-expressed': () => import('./highly-expressed.js').then(module => module.HIGHLY_EXPRESSED),
  'size-factors': () => import('./size-factors.js').then(module => module.SIZE_FACTORS),
  'pca-krylov': () => import('./pca-krylov.js').then(module => module.PCA_KRYLOV),
  'combat-moments': () => import('./combat-moments.js').then(module => module.COMBAT_MOMENTS),
  'combat-lines': () => import('./combat-lines.js').then(module => module.COMBAT_LINES),
  'decontx-counts': () => import('./decontx-counts.js').then(module => module.DECONTX_COUNTS),
  decontx: () => import('./decontx.js').then(module => module.DECONTX),
  dsb: () => import('./dsb.js').then(module => module.DSB),
  hashtags: () => import('./hashtags.js').then(module => module.HASHTAGS),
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
  'value-pairs': () => import('./value-pairs.js').then(module => module.VALUE_PAIRS),
  'codes-subset': () => import('./codes-subset.js').then(module => module.CODES_SUBSET),
  'gene-trends-pass': () => import('./gene-trends-pass.js').then(module => module.GENE_TRENDS_PASS),
  harmony: () => import('./harmony.js').then(module => module.HARMONY),
  'gene-score': () => import('./gene-score.js').then(module => module.GENE_SCORE),
  'cell-phase': () => import('./cell-phase.js').then(module => module.CELL_PHASE),
  'grid-convolution': () => import('./grid-convolution.js').then(module => module.GRID_CONVOLUTION),
  'space-tree': () => import('./space-tree.js').then(module => module.SPACE_TREE),
  'tsne-layout': () => import('./tsne-layout.js').then(module => module.TSNE_LAYOUT),
  'layout-neighbors': () => import('./layout-neighbors.js').then(module => module.LAYOUT_NEIGHBORS),
  'kept-share': () => import('./kept-share.js').then(module => module.KEPT_SHARE),
  'label-purity': () => import('./label-purity.js').then(module => module.LABEL_PURITY),
  'label-spreading': () => import('./label-spreading.js').then(module => module.LABEL_SPREADING),
  kmeans: () => import('./kmeans.js').then(module => module.KMEANS),
  'label-agreement': () => import('./label-agreement.js').then(module => module.LABEL_AGREEMENT),
  forceatlas2: () => import('./forceatlas2.js').then(module => module.FORCEATLAS2),
  'embedding-density': () => import('./embedding-density.js').then(module => module.EMBEDDING_DENSITY),
  neighborhoods: () => import('./neighborhoods.js').then(module => module.NEIGHBORHOODS),
  'nhood-counts': () => import('./nhood-counts.js').then(module => module.NHOOD_COUNTS),
  'abundance-test': () => import('./abundance-test.js').then(module => module.ABUNDANCE_TEST),
  'nhood-spread': () => import('./nhood-spread.js').then(module => module.NHOOD_SPREAD),
  ulm: () => import('./ulm.js').then(module => module.ULM),
  'embedding-order': () => import('./embedding-order.js').then(module => module.EMBEDDING_ORDER),
  'layer-rows': () => import('./layer-rows.js').then(module => module.LAYER_ROWS),
  'velocity-ratios': () => import('./velocity-ratios.js').then(module => module.VELOCITY_RATIOS),
  'velocity-arrows': () => import('./velocity-arrows.js').then(module => module.VELOCITY_ARROWS),
  'velocity-walk': () => import('./velocity-walk.js').then(module => module.VELOCITY_WALK),
  'middle-cells': () => import('./middle-cells.js').then(module => module.MIDDLE_CELLS),
  absorption: () => import('./absorption.js').then(module => module.ABSORPTION),
});

/**
 * The program of `id`, its module loaded (once: a module is loaded once a
 * thread).
 *
 * @param {string} id
 * @returns {Promise<Readonly<import('../program.js').Program>>}
 */
export async function loadProgram(id) {
  if (typeof id !== 'string' || !Object.hasOwn(LOADERS, id)) throw Object.assign(new RangeError(`No program is named '${String(id)}'.`), { code: 'program-unknown' });
  const program = await LOADERS[id]();
  if (program?.id !== id) throw new ContractError('program-name-differs', `The program listed as '${id}' is named '${String(program?.id)}'.`);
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
