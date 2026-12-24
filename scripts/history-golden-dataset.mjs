/**
 * The dataset the golden histories are made against
 * (`scripts/generate-history-golden.mjs`), said once: 600 cells of three
 * types, two stored clusterings, the samples the cells were captured in
 * and the condition of each sample, a stored embedding, and the counts of
 * 40 genes, drawn from a counter-based generator (`numerics/rng.js` `key3`,
 * `draw`), so every machine draws the same integers.
 *
 * The counts hold what the Prepare methods are run for: B cells and T
 * cells differ in six genes (four up in T and NK cells, two up in B
 * cells), NK cells raise two more; two mitochondrial genes (`MT-`), three
 * ribosomal protein genes (`RPS`/`RPL`), one gene no cell expresses; every
 * cell's depth is its own. The raw matrix's genes (`raw.var`) are every
 * gene var has and two more among them, as scanpy keeps them when a subset
 * of genes is taken after `adata.raw = adata`. The second modality of the
 * MuData golden (`adt`, 12 antibodies) measures the first 500 cells.
 *
 * Pure: importable in Node, where the golden is made.
 */

import { exp } from '../assets/js/numerics/det-math.js';
import { draw, key3, unit } from '../assets/js/numerics/rng.js';

export const N = 600;
export const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
export const CELL_TYPES = ['B cell', 'T cell', 'NK cell'];
export const cellTypeOf = i => (i < 200 ? 0 : i < 450 ? 1 : 2);
export const LEIDEN = ['0', '1', '2', '3', '4', '5'];
export const leidenOf = i => i % 6;
/**
 * The samples: the cells dealt to the first four in turns of five, so that every sample holds cells of every type and
 * none follows the stored clustering; and a fifth, a capture of the first six cells alone, too few for its simulated
 * doublets' scores to part in two modes (doublets find no threshold there).
 */
export const SAMPLES = ['s1', 's2', 's3', 's4', 's5'];
/** The cells of the fifth sample: the first six. */
const SMALL_SAMPLE = 6;
export const sampleOf = i => (i < SMALL_SAMPLE ? 4 : [0, 1, 2, 0, 1, 2, 3, 0, 1, 2][Math.floor(i / 5) % 10]);
/** The condition of each sample, one value a sample: the first two are controls, the others stimulated. */
export const CONDITIONS = ['ctrl', 'stim'];
export const conditionOf = i => (sampleOf(i) < 2 ? 0 : 1);
export const OBS_NAMES = range(0, N).map(i => `cell_${i}`);

/** The genes: the marker genes the steps name first, then the families, then the rest. */
export const GENES = Object.freeze([
  'CD3E', 'MS4A1', 'NKG7', 'LYZ', 'CD79A', 'IL7R', 'CCR7', 'CD8A', 'GNLY', 'GZMB',
  'MT-CO1', 'MT-ND1', 'RPS3', 'RPL13', 'RPS27',
  'ACTB', 'GAPDH', 'B2M', 'MALAT1', 'TMSB4X', 'EEF1A1', 'FTL', 'FTH1', 'TPT1', 'HLA-A',
  'HLA-B', 'S100A4', 'S100A6', 'VIM', 'PFN1', 'CFL1', 'MYL6', 'ARHGDIB', 'CORO1A', 'LCP1',
  'PTPRC', 'SRGN', 'CD52', 'CD74', 'SILENT1',
]);
/** The raw matrix's genes (`raw.var_names`): var's, in their order, with `XIST` and `NEAT1` among them. */
export const RAW_GENES = Object.freeze(['XIST', ...GENES.slice(0, 3), 'NEAT1', ...GENES.slice(3)]);
/** `var['gene_ids']`: a stored var column, so a computed var column's key is decided against the file's. */
export const GENE_IDS = Object.freeze(GENES.map((_, gene) => `GOLD${String(gene + 1).padStart(5, '0')}`));

const SEED = 20_261_117;
/** Each gene's mean count in a cell of depth 1, before its type raises it. */
const BASE = Object.freeze(GENES.map((name, gene) => {
  if (name === 'SILENT1') return 0;
  if (name.startsWith('MT-')) return 1.2;
  if (/^RP[SL]/.test(name)) return 2.5;
  return 0.15 + 2 * unit(draw(key3(SEED, 1, gene), 0));
}));
/** How much each type raises a gene (B, T, NK). */
const RAISED = Object.freeze({
  MS4A1: [6, 1, 1], CD79A: [6, 1, 1],
  CD3E: [1, 6, 4], IL7R: [1, 6, 3], CCR7: [1, 5, 1], CD8A: [1, 5, 4],
  NKG7: [1, 1, 8], GNLY: [1, 1, 8],
});

/** A Poisson draw of mean `mean` from the uniform `u`, by its inverse distribution. */
function poisson(mean, u) {
  if (mean === 0) return 0;
  let k = 0;
  let p = exp(-mean);
  let cumulative = p;
  // The terms' sum reaches `u` below 1; a term that is 0 in float64 adds nothing more.
  while (u > cumulative && p > 0) {
    k += 1;
    p *= mean / k;
    cumulative += p;
  }
  return k;
}

/**
 * The counts of every cell (rows) and gene, as a CSR of int32 counts with
 * float64 pointers' values: `{shape, indptr, indices, data}`.
 */
export function goldenCounts() {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < N; cell++) {
    const type = cellTypeOf(cell);
    const depth = 0.5 + 1.5 * unit(draw(key3(SEED, 2, cell), 0));
    for (let gene = 0; gene < GENES.length; gene++) {
      const raised = RAISED[GENES[gene]]?.[type] ?? 1;
      const count = poisson(BASE[gene] * raised * depth, unit(draw(key3(SEED, 3, cell), gene)));
      if (count === 0) continue;
      indices.push(gene);
      data.push(count);
    }
    indptr.push(indices.length);
  }
  return Object.freeze({ shape: [N, GENES.length], indptr, indices, data });
}

/** How many cells further on a cell's unspliced counts are of: what its spliced ones will be. */
const AHEAD = 6;

/**
 * The unspliced counts of every cell (rows) and gene, as `goldenCounts`
 * gives the spliced ones (the counts themselves): half of what a cell a
 * little further on holds of the gene, its own at the end.
 */
export function goldenUnspliced({ shape, indptr, indices, data } = goldenCounts()) {
  const out = { shape, indptr: [0], indices: [], data: [] };
  for (let cell = 0; cell < shape[0]; cell++) {
    const of = Math.min(shape[0] - 1, cell + AHEAD);
    for (let entry = indptr[of]; entry < indptr[of + 1]; entry++) {
      const count = Math.floor(data[entry] / 2);
      if (count === 0) continue;
      out.indices.push(indices[entry]);
      out.data.push(count);
    }
    out.indptr.push(out.indices.length);
  }
  return Object.freeze(out);
}

/** The antibodies of the MuData golden's second modality. */
export const PROTEINS = Object.freeze(['CD3', 'CD4', 'CD8', 'CD14', 'CD16', 'CD19', 'CD56', 'CD45RA', 'CD45RO', 'HLA-DR', 'CD27', 'IgG1']);
/** The cells the second modality measured: the first 500. */
export const ADT_CELLS = 500;

/** The antibody counts of the cells `adt` measured (rows), as `goldenCounts` gives a modality. */
export function goldenProteinCounts() {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < ADT_CELLS; cell++) {
    const type = cellTypeOf(cell);
    for (let protein = 0; protein < PROTEINS.length; protein++) {
      const raised = (PROTEINS[protein] === 'CD19' && type === 0) || (PROTEINS[protein] === 'CD3' && type === 1) || (PROTEINS[protein] === 'CD56' && type === 2) ? 12 : 1;
      const count = poisson((1 + 4 * unit(draw(key3(SEED, 4, protein), 0))) * raised, unit(draw(key3(SEED, 5, cell), protein)));
      if (count === 0) continue;
      indices.push(protein);
      data.push(count);
    }
    indptr.push(indices.length);
  }
  return Object.freeze({ shape: [ADT_CELLS, PROTEINS.length], indptr, indices, data });
}

/** The rows `rows` of a CSR (`goldenCounts`'s form), as one of their own. */
export function rowsOf({ shape, indptr, indices, data }, rows) {
  const out = { shape: [rows.length, shape[1]], indptr: [0], indices: [], data: [] };
  for (const row of rows) {
    for (let at = indptr[row]; at < indptr[row + 1]; at++) {
      out.indices.push(indices[at]);
      out.data.push(data[at]);
    }
    out.indptr.push(out.indices.length);
  }
  return out;
}
