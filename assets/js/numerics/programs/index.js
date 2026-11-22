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
 * (measured: developer doc 40).
 *
 * @module numerics/programs
 */

/** By id, the program's module and its export, in the order `loadPrograms` answers them. */
const LOADERS = Object.freeze({
  'neighbor-search': () => import('./neighbor-search.js').then(module => module.NEIGHBOR_SEARCH),
  'neighbor-exact': () => import('./neighbor-exact.js').then(module => module.NEIGHBOR_EXACT),
  'fuzzy-graph': () => import('./fuzzy-graph.js').then(module => module.FUZZY_GRAPH),
  'umap-layout': () => import('./umap-layout.js').then(module => module.UMAP_LAYOUT),
  leiden: () => import('./leiden.js').then(module => module.LEIDEN),
  'matrix-totals': () => import('./matrix-totals.js').then(module => module.MATRIX_TOTALS),
  'pca-krylov': () => import('./pca-krylov.js').then(module => module.PCA_KRYLOV),
  'latent-columns': () => import('./latent-columns.js').then(module => module.LATENT_COLUMNS),
  'qc-pass': () => import('./qc-pass.js').then(module => module.QC_PASS),
  'qc-flags': () => import('./qc-flags.js').then(module => module.QC_FLAGS),
  'hvg-pass': () => import('./hvg-pass.js').then(module => module.HVG_PASS),
  'hvg-select': () => import('./hvg-select.js').then(module => module.HVG_SELECT),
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
