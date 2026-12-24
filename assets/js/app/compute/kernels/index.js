/**
 * @fileoverview Every method's kernel, given to it (`giveKernel`,
 * `../methods/define-method.js`): the numbers of Compute, with the programs
 * they run. The engine imports this module, so the page loads it beside its
 * start and no first view waits for it; what reads a method's `kernel`
 * imports it too.
 *
 * @module app/compute/kernels/index
 */

import { giveKernel } from '../methods/define-method.js';
import { methodOf } from '../methods/index.js';
import { ARRANGE_SECTIONS_KERNEL } from './arrange-sections.js';
import { BATCH_MIXING_KERNEL } from './batch-mixing.js';
import { BBKNN_KERNEL } from './bbknn.js';
import { CELLTYPIST_KERNEL } from './celltypist.js';
import { CO_OCCURRENCE_KERNEL } from './co-occurrence.js';
import { COMBAT_KERNEL } from './combat.js';
import { CONDITION_ENRICHMENT_KERNEL } from './condition-enrichment.js';
import { COPY_NUMBER_KERNEL } from './copy-number.js';
import { DECONTX_KERNEL } from './decontx.js';
import { DENDROGRAM_KERNEL } from './dendrogram.js';
import { DIFFMAP_KERNEL } from './diffmap.js';
import { DPT_KERNEL } from './dpt.js';
import { DRAW_GRAPH_KERNEL } from './draw-graph.js';
import { DSB_KERNEL } from './dsb.js';
import { EDISTANCE_KERNEL } from './edistance.js';
import { EMBEDDING_DENSITY_KERNEL } from './embedding-density.js';
import { GENE_PROGRAMS_KERNEL } from './gene-programs.js';
import { GENE_TRENDS_KERNEL } from './gene-trends.js';
import { HARMONY_KERNEL } from './harmony.js';
import { HASHTAGS_KERNEL } from './hashtags.js';
import { HIGHLY_VARIABLE_GENES_KERNEL } from './highly-variable-genes.js';
import { INGEST_KERNEL } from './ingest.js';
import { LABEL_AGREEMENT_KERNEL } from './label-agreement.js';
import { LABEL_PROPAGATION_KERNEL } from './label-propagation.js';
import { LABEL_PURITY_KERNEL } from './label-purity.js';
import { LAYOUT_QUALITY_KERNEL } from './layout-quality.js';
import { LEIDEN_KERNEL } from './leiden.js';
import { LIANA_KERNEL } from './liana.js';
import { MIXSCAPE_KERNEL } from './mixscape.js';
import { NEIGHBORHOOD_CHANGE_KERNEL } from './neighborhood-change.js';
import { NEIGHBORHOOD_ENRICHMENT_KERNEL } from './neighborhood-enrichment.js';
import { NEIGHBORS_KERNEL } from './neighbors.js';
import { NICHES_KERNEL } from './niches.js';
import { NORMALIZE_TOTAL_KERNEL } from './normalize-total.js';
import { PAGA_KERNEL } from './paga.js';
import { PALANTIR_KERNEL } from './palantir.js';
import { PALANTIR_DIFFMAP_KERNEL } from './palantir-diffmap.js';
import { PCA_KERNEL } from './pca.js';
import { QC_FLAGS_KERNEL } from './qc-flags.js';
import { QC_METRICS_KERNEL } from './qc-metrics.js';
import { SCORE_GENES_KERNEL } from './score-genes.js';
import { SCORE_GENES_CELL_CYCLE_KERNEL } from './score-genes-cell-cycle.js';
import { SCRUBLET_KERNEL } from './scrublet.js';
import { SPATIAL_GENES_KERNEL } from './spatial-genes.js';
import { TISSUE_NEIGHBORS_KERNEL } from './tissue-neighbors.js';
import { TSNE_KERNEL } from './tsne.js';
import { ULM_KERNEL } from './ulm.js';
import { UMAP_KERNEL } from './umap.js';
import { VALUE_AXES_KERNEL } from './value-axes.js';
import { VELOCITY_KERNEL } from './velocity.js';
import { VELOCITY_FATES_KERNEL } from './velocity-fates.js';
import { WEIGHTED_NEIGHBORS_KERNEL } from './weighted-neighbors.js';

/** By method id. */
const KERNELS = Object.freeze({
  'arrange-sections': ARRANGE_SECTIONS_KERNEL,
  'batch-mixing': BATCH_MIXING_KERNEL,
  bbknn: BBKNN_KERNEL,
  celltypist: CELLTYPIST_KERNEL,
  'co-occurrence': CO_OCCURRENCE_KERNEL,
  combat: COMBAT_KERNEL,
  'condition-enrichment': CONDITION_ENRICHMENT_KERNEL,
  'copy-number': COPY_NUMBER_KERNEL,
  decontx: DECONTX_KERNEL,
  dendrogram: DENDROGRAM_KERNEL,
  diffmap: DIFFMAP_KERNEL,
  dpt: DPT_KERNEL,
  'draw-graph': DRAW_GRAPH_KERNEL,
  dsb: DSB_KERNEL,
  edistance: EDISTANCE_KERNEL,
  'embedding-density': EMBEDDING_DENSITY_KERNEL,
  'gene-programs': GENE_PROGRAMS_KERNEL,
  'gene-trends': GENE_TRENDS_KERNEL,
  harmony: HARMONY_KERNEL,
  hashtags: HASHTAGS_KERNEL,
  'highly-variable-genes': HIGHLY_VARIABLE_GENES_KERNEL,
  ingest: INGEST_KERNEL,
  'label-agreement': LABEL_AGREEMENT_KERNEL,
  'label-propagation': LABEL_PROPAGATION_KERNEL,
  'label-purity': LABEL_PURITY_KERNEL,
  'layout-quality': LAYOUT_QUALITY_KERNEL,
  leiden: LEIDEN_KERNEL,
  liana: LIANA_KERNEL,
  mixscape: MIXSCAPE_KERNEL,
  'neighborhood-change': NEIGHBORHOOD_CHANGE_KERNEL,
  'neighborhood-enrichment': NEIGHBORHOOD_ENRICHMENT_KERNEL,
  neighbors: NEIGHBORS_KERNEL,
  niches: NICHES_KERNEL,
  'normalize-total': NORMALIZE_TOTAL_KERNEL,
  paga: PAGA_KERNEL,
  palantir: PALANTIR_KERNEL,
  'palantir-diffmap': PALANTIR_DIFFMAP_KERNEL,
  pca: PCA_KERNEL,
  'qc-flags': QC_FLAGS_KERNEL,
  'qc-metrics': QC_METRICS_KERNEL,
  'score-genes': SCORE_GENES_KERNEL,
  'score-genes-cell-cycle': SCORE_GENES_CELL_CYCLE_KERNEL,
  scrublet: SCRUBLET_KERNEL,
  'spatial-genes': SPATIAL_GENES_KERNEL,
  'tissue-neighbors': TISSUE_NEIGHBORS_KERNEL,
  tsne: TSNE_KERNEL,
  ulm: ULM_KERNEL,
  umap: UMAP_KERNEL,
  'value-axes': VALUE_AXES_KERNEL,
  velocity: VELOCITY_KERNEL,
  'velocity-fates': VELOCITY_FATES_KERNEL,
  'weighted-neighbors': WEIGHTED_NEIGHBORS_KERNEL,
});

for (const [id, kernel] of Object.entries(KERNELS)) giveKernel(methodOf(id), kernel);
