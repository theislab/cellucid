/**
 * Counts of a few genes planted in a compute page's dataset
 * (`compute-page.mjs`), for the contract tests of a method that reads the
 * expression matrix (`compute-run-contract`, `compute-run-paths-contract`,
 * `compute-history-contract`): the counts (`plantedCounts`, cell `c`
 * holding `(c + 3g) % 5` of gene `g`), the same held in this thread
 * (`countsHeld`), a page whose dataset stores them with the method that
 * sums them in a pass (`openPassPage`) or with its highly variable genes
 * and no latent space (`openCountsPage`), and what PCA and the methods fed
 * by it make of them in one thread (`inlineFromCounts`).
 */
import { priceOfPlans } from '../../assets/js/app/compute/price.js';
import { keysAt } from '../../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../../assets/js/app/compute/methods/index.js';
import { memoryReport } from '../../assets/js/data/memory-budget.js';
import { inMemoryMatrix } from '../../assets/js/numerics/pass/blocks.js';
import { array, sparse } from './anndata-store.mjs';
import { computeInline } from './compute-inline.mjs';
import { DATASET_KEY, openComputePage } from './compute-page.mjs';
import { TOTALS_METHOD, installPassMethod, passAction } from './compute-run.mjs';

/** The genes of the counts a pass reads here. */
export const PASS_GENES = Object.freeze(['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6']);

/**
 * Counts of `n` cells over `genes` (`PASS_GENES`), stored by cells (`csr`) or by
 * genes (`csc`): cell `c` holds `(c + 3g) % 5` of gene `g`, none where
 * that is 0; with each cell's total. `scale`: each value stored times it
 * (0.5: a matrix of the same entries that holds no counts).
 */
export function plantedCounts(n, format, scale = 1, genes = PASS_GENES) {
  return countsOf(n, format, plantedCount, scale, genes);
}

/** How many of gene `gene` cell `cell` holds. */
const plantedCount = (cell, gene) => (cell + 3 * gene) % 5;

/** The two layers of a velocity over the cells and genes of `plantedCounts`: the spliced counts these, the unspliced about half of them. */
export const plantedLayers = (n, format) => ({
  spliced: plantedCounts(n, format).X,
  unspliced: countsOf(n, format, (cell, gene) => (plantedCount(cell, gene) >> 1) + ((cell + gene) % 7 === 0 ? 1 : 0)).X,
});

/** The counts `value(cell, gene)` of `n` cells over `genes`, as `plantedCounts` says. */
function countsOf(n, format, value, scale = 1, genes = PASS_GENES) {
  const G = genes.length;
  const [majors, minors] = format === 'csr' ? [n, G] : [G, n];
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let major = 0; major < majors; major++) {
    for (let minor = 0; minor < minors; minor++) {
      const counts = format === 'csr' ? value(major, minor) : value(minor, major);
      if (counts === 0) continue;
      indices.push(minor);
      data.push(counts * scale);
    }
    indptr.push(indices.length);
  }
  const totals = Float64Array.from({ length: n }, (_, cell) => genes.reduce((sum, _gene, gene) => sum + value(cell, gene) * scale, 0));
  return {
    X: sparse({ format, indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data), shape: [n, G] }),
    totals, entries: indices.length,
  };
}

/** A compute page whose dataset stores `plantedCounts`, with the method that reads its matrix installed. */
export async function openPassPage(t, { isolated = true, n = 300, format = 'csr' } = {}) {
  const counts = plantedCounts(n, format);
  const page = await openComputePage(t, { isolated, extra: [passAction(TOTALS_METHOD)], dataset: { n, X: counts.X, genes: [...PASS_GENES] } });
  const pass = installPassMethod(page, TOTALS_METHOD, DATASET_KEY);
  t.after(() => pass.remove());
  const price = async (params = {}) => priceOfPlans(await pass.resolver.runPlans(TOTALS_METHOD, { ...TOTALS_METHOD.options.defaults(), ...params }, { pricing: true }));
  return { ...page, ...counts, pass, price };
}

/** What the reader holds for passes now, by part of the working set (`compute read matrix <n>`). */
export const readerParts = () => Object.keys(memoryReport().workingSet).filter(part => part.startsWith('compute read'));

/** The genes of `PASS_GENES` the dataset's `highly_variable` marks. */
export const MARKED = Object.freeze([0, 1, 2, 4, 5]);

/** `plantedCounts` held here (`numerics/pass/blocks.js`), as the page's dataset stores them by cells. */
export function countsHeld(n) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < n; cell++) {
    for (let gene = 0; gene < PASS_GENES.length; gene++) {
      const counts = (cell + 3 * gene) % 5;
      if (counts === 0) continue;
      indices.push(gene);
      data.push(counts);
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [n, PASS_GENES.length], indptr, indices, data });
}

/**
 * A compute page whose dataset stores `plantedCounts` and its highly variable genes, and no latent space; `obs`: columns of
 * its cells beside their groups; `page`: what else the page is opened with (`compute-page.mjs` `openComputePage`: toy actions, their handlers, owners).
 */
export async function openCountsPage(t, { isolated = true, n = 300, format = 'csr', X = undefined, obs = {}, ...page } = {}) {
  const highly = array(PASS_GENES.map((_, gene) => MARKED.includes(gene)), { dtype: '|b1' });
  return openComputePage(t, { ...page, isolated, dataset: { n, X: X ?? plantedCounts(n, format).X, genes: [...PASS_GENES], latent: false, vars: { highly_variable: highly }, obs } });
}

/** What PCA, and the methods after it fed by it, make in one thread on `countsHeld`: the page's values. */
export function inlineFromCounts(n, later = []) {
  const pca = methodOf('pca');
  const matrix = countsHeld(n);
  const shape = {
    cells: n, genesSelected: MARKED.length, target_sum: 10_000, totals: { source: 'summed' },
    expression: { genes: PASS_GENES.length, selected: PASS_GENES.length, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  };
  const params = pca.options.defaults();
  const resolved = pca.kernel.resolve(params, shape);
  const run = [{
    method: pca, resolved, shape, keys: keysAt(pca, { params: { ...params, ...resolved.params } }).written,
    inputs: { matrix: { key: null, columns: null }, mask: { key: 'highly_variable', columns: null } },
    arrays: { matrix: { matrix }, mask: { positions: Int32Array.from(MARKED) } },
  }];
  for (const [id, options] of later) {
    const method = methodOf(id);
    const asked = { ...method.options.defaults(), ...options };
    const width = resolved.params.n_comps;
    const at = { cells: n, width };
    const made = method.kernel.resolve(asked, at);
    run.push({
      method, resolved: made, shape: at, feeds: { rep: { method: 0, output: 'latent' } }, keys: keysAt(method, { params: { ...asked, ...made.params } }).written,
      inputs: { rep: { key: 'X_pca', columns: made.columns.rep ?? null } },
    });
  }
  return computeInline(run);
}
