/**
 * @fileoverview The papers of what tested a result across samples, or of the
 * threshold it counted cells above: what a
 * methods text cites for it (`resultCitation`), by what the run did, not by
 * what it was asked: the filter that ran, the counts it had, the change it
 * tested. A t test, a rank test, an analysis of variance and the correction
 * over the genes are textbook tests, which cite nothing.
 *
 * Papers only: no number of a result depends on them.
 *
 * @module analysis/stats/test-papers
 */

import { partsOf } from './differential-parts.js';

const PAPERS = Object.freeze({
  limma: 'Ritchie ME, et al. limma powers differential expression analyses for RNA-sequencing and microarray studies. Nucleic Acids Research 43, e47 (2015). https://doi.org/10.1093/nar/gkv007',
  // The variance trending with the mean log-CPM: limma-trend.
  trend: 'Law CW, et al. voom: precision weights unlock linear model analysis tools for RNA-seq read counts. Genome Biology 15, R29 (2014). https://doi.org/10.1186/gb-2014-15-2-r29',
  change: 'McCarthy DJ, Smyth GK. Testing significance relative to a fold-change threshold is a TREAT. Bioinformatics 25, 765-771 (2009). https://doi.org/10.1093/bioinformatics/btp053',
  sharedCorrelation: 'Smyth GK, Michaud J, Scott HS. Use of within-array replicate spots for assessing differential expression in microarray experiments. Bioinformatics 21, 2067-2075 (2005). https://doi.org/10.1093/bioinformatics/bti270',
  tmm: 'Robinson MD, Oshlack A. A scaling normalization method for differential expression analysis of RNA-seq data. Genome Biology 11, R25 (2010). https://doi.org/10.1186/gb-2010-11-3-r25',
  edgeR: 'Robinson MD, McCarthy DJ, Smyth GK. edgeR: a Bioconductor package for differential expression analysis of digital gene expression data. Bioinformatics 26, 139-140 (2010). https://doi.org/10.1093/bioinformatics/btp616',
  // edgeR's quasi-likelihood pipeline, and its filter by expression.
  quasiLikelihood: 'Chen Y, Lun ATL, Smyth GK. From reads to genes to pathways: differential expression analysis of RNA-Seq experiments using Rsubread and the edgeR quasi-likelihood pipeline. F1000Research 5, 1438 (2016). https://doi.org/10.12688/f1000research.8987.2',
  // The value of dsb above which a cell is positive for a protein.
  dsb: 'Mulè MP, Martins AJ, Tsang JS. Normalizing and denoising protein expression data from droplet-based single cell profiling. Nature Communications 13, 2099 (2022). https://doi.org/10.1038/s41467-022-29356-8',
  propeller: 'Phipson B, et al. propeller: testing for differences in cell type proportions in single cell data. Bioinformatics 38, 4720-4726 (2022). https://doi.org/10.1093/bioinformatics/btac582',
});

/** Of these papers, in this order, those that hold: "; " apart; null when none does. */
const cited = papers => {
  const held = Object.keys(papers).filter(name => papers[name]);
  return held.length === 0 ? null : held.map(name => PAPERS[name]).join('; ');
};

/**
 * What to cite for a comparison: of cells, nothing; of samples, the test and
 * how their counts were filtered and normalized.
 *
 * @param {Object} full - A result as it is kept (`across-samples.js`); of a run of several comparisons, the models are the tested ones'
 * @returns {string|null}
 */
export function papersOfComparison(full) {
  if (full.summary.replicates === null) return null;
  const { test, change } = full.summary.replicates;
  const fits = (full.results !== undefined ? [full] : partsOf(full).filter(({ table }) => table !== null)).map(({ summary }) => summary.replicates);
  if (fits.length === 0) return null;
  const some = holds => fits.some(holds);
  const quasiLikelihood = test === 'quasi-likelihood';
  return cited({
    limma: !quasiLikelihood,
    trend: !quasiLikelihood && some(({ model }) => model.counts && model.trend),
    change: change > 0,
    edgeR: quasiLikelihood,
    quasiLikelihood: quasiLikelihood || some(({ model }) => model.counts && (model.filter ?? null) !== null),
    tmm: some(({ model }) => model.counts),
    sharedCorrelation: some(({ kept }) => kept > 0),
  });
}

/**
 * What to cite for the cutoff the cells of a dot are counted above: the
 * paper of dsb, where it is that paper's threshold.
 *
 * @param {{dsb: boolean}} cutoffs - Whether one is
 * @returns {string|null}
 */
export const papersOfCutoff = ({ dsb }) => cited({ dsb });

/**
 * What to cite for a composition: of its linear model of the samples'
 * shares, propeller, whose model it is, and limma, which fits it so; for its
 * other tests, nothing.
 *
 * @param {{test: {model: Object|null}|null}} composition
 * @returns {string|null}
 */
export const papersOfComposition = ({ test }) => {
  const modeled = test !== null && test.model !== null;
  return cited({ propeller: modeled, limma: modeled });
};
