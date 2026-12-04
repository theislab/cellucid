/**
 * Palantir through its two methods, computed in this thread as the page
 * computes them (`compute-inline.mjs`): its diffusion maps of a latent space
 * (`palantir-diffmap`), then its pseudotime, entropy and fates from them
 * (`palantir`), as the page runs it once the maps are stored. What Palantir's
 * validation and the validation of what reads its results (gene trends)
 * both run.
 */
import { computeInline } from './compute-inline.mjs';
import { elementOf, resolvedMethod } from './compute-run.mjs';

/**
 * The run of `palantir-diffmap` on a latent space (`width` columns a row),
 * its options at their default but those given, with what it resolved.
 *
 * @param {Float32Array} latent
 * @param {number} width
 * @param {Object} [options]
 */
export function palantirDiffmapOf(latent, width, options = {}) {
  const entry = resolvedMethod('palantir-diffmap', options, { cells: latent.length / width, width });
  const [made] = computeInline([{ ...entry, arrays: { rep: { values: latent } } }]);
  return { ...made, resolved: entry.resolved };
}

/**
 * Palantir's diffusion maps of a latent space (`palantirDiffmapOf`), as the
 * method `palantir` reads them.
 *
 * @param {Float32Array} latent
 * @param {number} width
 * @param {Object} [options]
 */
export function diffusionOf(latent, width, options = {}) {
  const made = palantirDiffmapOf(latent, width, options);
  return {
    components: elementOf(made, 'obsm', 'DM_EigenVectors').array,
    multiscaled: elementOf(made, 'obsm', 'DM_EigenVectors_multiscaled').array,
    evals: elementOf(made, 'uns', 'DM_EigenValues').value,
  };
}

/**
 * Palantir from its diffusion maps, as the page runs it once they are
 * stored: its own chain, in two parts, the multiscale space's columns as
 * made.
 *
 * @param {{components: {values: Float32Array, shape: number[]}, multiscaled: {values: Float32Array, shape: number[]}, evals: Float64Array}} maps
 * @param {{codes: Int32Array, categories: string[]}} field - The root's field (and the named categories')
 * @param {Object} options - Palantir's options not at their default
 * @param {{cell?: number}} [root] - The root's placing: a scope row named outright (−1: the earliest)
 */
export function palantirFrom(maps, field, options, { cell = -1 } = {}) {
  const cells = field.codes.length;
  const code = field.categories.indexOf(options.root.category);
  const named = options.terminal_states ?? null;
  const shape = {
    cells, originals: null,
    result: { roles: ['components', 'multiscaled', 'evals'], widths: { components: maps.components.shape[1], multiscaled: maps.multiscaled.shape[1] } },
    cell: { field: options.root.field, category: options.root.category, code, row: cell, cells: 1 },
    categories: named === null ? null : { field: named.field, categories: named.categories, codes: named.categories.map(category => field.categories.indexOf(category)) },
  };
  const entry = resolvedMethod('palantir', options, shape);
  const answers = { codes: { categories: field.categories } };
  const [made] = computeInline([{
    ...entry,
    arrays: {
      root: { codes: field.codes },
      diffusion: { components: maps.components.values, evals: maps.evals, multiscaled: maps.multiscaled.values },
      terminals: { codes: named === null ? new Int32Array(0) : field.codes },
    },
    answers: { root: answers, terminals: answers },
  }]);
  return made;
}
