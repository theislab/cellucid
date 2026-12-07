/**
 * @fileoverview The cell-cycle gene lists of Tirosh et al. 2016: 43 genes
 * of S phase and 54 of G2/M phase (Science 352, 189-196, Table S5), as
 * scvelo 0.3.4 ships them (`scvelo/tools/score_genes_cell_cycle.py`,
 * BSD-3-Clause) and Seurat's `cc.genes` hold them, in human symbols. A
 * dataset of mouse genes finds them by case (`Mcm5`), as every gene list
 * is matched (`app/analysis/shared/gene-sets.js` `resolveGenes`).
 *
 * Three symbols of the lists were renamed by HGNC after the paper; a list
 * naming the old symbol finds the gene under its current one
 * (`RENAMED_SYMBOLS`), so a dataset annotated after the rename finds all
 * 97 genes.
 *
 * What the method `score-genes-cell-cycle` scores by default, and what the
 * gene-set editor offers as built-in sets.
 *
 * @module data/gene-sets/cell-cycle
 */

/** The genes of S phase, in the paper's order. */
const S_PHASE = Object.freeze([
  'MCM5', 'PCNA', 'TYMS', 'FEN1', 'MCM2', 'MCM4', 'RRM1', 'UNG', 'GINS2', 'MCM6', 'CDCA7', 'DTL', 'PRIM1', 'UHRF1', 'MLF1IP',
  'HELLS', 'RFC2', 'RPA2', 'NASP', 'RAD51AP1', 'GMNN', 'WDR76', 'SLBP', 'CCNE2', 'UBR7', 'POLD3', 'MSH2', 'ATAD2', 'RAD51',
  'RRM2', 'CDC45', 'CDC6', 'EXO1', 'TIPIN', 'DSCC1', 'BLM', 'CASP8AP2', 'USP1', 'CLSPN', 'POLA1', 'CHAF1B', 'BRIP1', 'E2F8',
]);

/** The genes of G2/M phase, in the paper's order. */
const G2M_PHASE = Object.freeze([
  'HMGB2', 'CDK1', 'NUSAP1', 'UBE2C', 'BIRC5', 'TPX2', 'TOP2A', 'NDC80', 'CKS2', 'NUF2', 'CKS1B', 'MKI67', 'TMPO', 'CENPF',
  'TACC3', 'FAM64A', 'SMC4', 'CCNB2', 'CKAP2L', 'CKAP2', 'AURKB', 'BUB1', 'KIF11', 'ANP32E', 'TUBB4B', 'GTSE1', 'KIF20B',
  'HJURP', 'CDCA3', 'HN1', 'CDC20', 'TTK', 'CDC25C', 'KIF2C', 'RANGAP1', 'NCAPD2', 'DLGAP5', 'CDCA2', 'CDCA8', 'ECT2',
  'KIF23', 'HMMR', 'AURKA', 'PSRC1', 'ANLN', 'LBR', 'CKAP5', 'CENPE', 'CTCF', 'NEK2', 'G2E3', 'GAS2L3', 'CBX5', 'CENPA',
]);

/** Symbols of these lists HGNC renamed since, each to its current symbol. */
export const RENAMED_SYMBOLS = Object.freeze({ MLF1IP: 'CENPU', FAM64A: 'PIMREG', HN1: 'JPT1' });

/** The paper the lists are of. */
export const TIROSH_2016_CITE = Object.freeze({
  text: 'Tirosh, I. et al. Dissecting the multicellular ecosystem of metastatic melanoma by single-cell RNA-seq. Science 352, 189-196 (2016).',
  doi: '10.1126/science.aad0501',
});

/** The two lists as gene sets (`{name, genes}`, the `gene-sets` option kind's value). */
export const S_PHASE_SET = Object.freeze({ name: 'S phase (Tirosh 2016)', genes: S_PHASE });
export const G2M_PHASE_SET = Object.freeze({ name: 'G2/M phase (Tirosh 2016)', genes: G2M_PHASE });
