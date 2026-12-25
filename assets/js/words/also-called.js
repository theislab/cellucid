/**
 * @fileoverview What people call the analyses, methods and settings beside
 * the names the page gives them: the find field (`app/ui/find/`) finds each
 * by these words too. "batch correction" finds Harmony, "volcano"
 * Differential expression, "dark mode" the theme.
 *
 * A key is an analysis's or a row's id (`row:`), a method's (`method:`), or
 * the id of an element of the panel (`#`); a word the name itself holds is
 * not repeated here. `tests/find-field-contract.test.mjs` holds every key to
 * what the page has.
 *
 * @module words/also-called
 */

/** @type {Readonly<Record<string, readonly string[]>>} */
export const ALSO_CALLED = Object.freeze({
  // The analyses.
  'row:genesPanel': ['cluster markers', 'top genes', 'rank genes groups', 'find markers'],
  'row:differential': ['compare groups', 'de', 'deg', 'dge', 'volcano', 'fold change', 'pseudobulk', 'treated against control'],
  'row:enrichment': ['pathways', 'go terms', 'gene ontology', 'kegg', 'reactome', 'gsea', 'ora', 'over-representation'],
  'row:dotplot': ['bubble plot', 'matrix plot'],
  'row:signature': ['gene set score', 'module score'],
  'row:samples': ['donors', 'patients', 'replicates', 'sample map'],
  'row:composition': ['proportions', 'cell type proportions', 'abundance', 'fractions', 'cell counts', 'bar plot'],
  'row:communication': ['cell-cell communication', 'interactions', 'cellchat', 'cellphonedb', 'signaling'],
  'row:genomeHeatmap': ['cnv', 'infercnv', 'chromosomes'],
  'row:simple': ['summary', 'histogram', 'violin plot'],
  'row:detailed': ['violin plot', 'box plot', 'histogram', 'distribution'],
  'row:correlation': ['scatter plot', 'gene against gene', 'pearson', 'spearman'],
  'row:prepare': ['preprocessing', 'normalize', 'filter cells'],
  'row:integration': ['batch correction', 'batch effect', 'merge samples'],
  'row:neighbors': ['make a map', 'dimensionality reduction'],
  'row:tissue': ['spatial', 'visium', 'xenium', 'merfish'],
  'row:trajectory': ['pseudotime', 'lineage', 'development'],
  'row:cell-types': ['annotate cells', 'annotation', 'label transfer', 'name clusters'],
  'row:perturbation': ['crispr', 'perturb-seq', 'guides'],
  // The methods.
  'method:qc-metrics': ['quality control', 'mitochondrial', 'total counts', 'genes per cell'],
  'method:qc-flags': ['quality control', 'filter cells', 'low quality cells', 'mitochondrial'],
  'method:normalize-total': ['normalize', 'normalization', 'log1p', 'cpm'],
  'method:highly-variable-genes': ['highly variable genes', 'hvg', 'variable features'],
  'method:pca': ['principal components', 'dimensionality reduction'],
  'method:harmony': ['batch correction', 'integrate'],
  'method:bbknn': ['batch correction', 'integrate'],
  'method:combat': ['batch correction', 'integrate'],
  'method:neighbors': ['knn', 'nearest neighbors', 'graph'],
  'method:weighted-neighbors': ['wnn', 'multiome', 'cite-seq'],
  'method:umap': ['make a map', 'map', 'embedding'],
  'method:tsne': ['tsne', 'map', 'embedding'],
  'method:draw-graph': ['force directed layout', 'fa2'],
  'method:diffmap': ['diffusion components'],
  'method:spatial-genes': ['moran', 'svg'],
  'method:niches': ['cellular neighborhoods', 'spatial domains'],
  'method:leiden': ['cluster cells', 'clustering', 'louvain', 'community detection'],
  'method:dendrogram': ['hierarchical clustering', 'tree'],
  'method:label-propagation': ['label transfer'],
  'method:dpt': ['pseudotime', 'diffusion pseudotime'],
  'method:palantir': ['pseudotime', 'fate probabilities'],
  'method:velocity': ['scvelo', 'spliced', 'unspliced'],
  'method:velocity-fates': ['cellrank'],
  'method:score-genes': ['module score', 'gene set score'],
  'method:score-genes-cell-cycle': ['g2m', 's phase', 'proliferation'],
  'method:ulm': ['transcription factors', 'regulons', 'pathway activity', 'decoupler', 'progeny'],
  'method:copy-number': ['cnv', 'infercnv', 'tumor cells', 'malignant'],
  'method:gene-programs': ['nmf', 'cnmf', 'factors'],
  'method:scrublet': ['doublet detection', 'multiplets', 'scrublet'],
  'method:decontx': ['soupx', 'decontx', 'contamination'],
  'method:batch-mixing': ['lisi', 'kbet'],
  'method:condition-enrichment': ['milo', 'differential abundance'],
  'method:mixscape': ['mixscape', 'crispr'],
  'method:liana': ['cell-cell communication', 'cellchat', 'cellphonedb'],
  'method:celltypist': ['annotate cells', 'annotation', 'celltypist', 'automatic annotation'],
  'method:ingest': ['label transfer', 'annotation', 'azimuth', 'project onto a reference', 'atlas'],
  // The panel.
  '#theme-select': ['dark mode', 'light mode', 'system theme'],
  '#background-select': ['black background', 'white background', 'canvas'],
  '#point-size': ['dot size', 'cell size', 'marker size'],
  '#figure-export-section': ['save picture', 'download image', 'png', 'svg', 'pdf', 'screenshot', 'publication figure'],
  '#session-state-title': ['save my work', 'load session'],
  '#history-title': ['undo', 'redo', 'steps', 'what i did'],
  '#agent-connect-title': ['ai', 'mcp', 'assistant', 'connect claude', 'connect chatgpt'],
  '#subsample-percent': ['downsample', 'fewer cells'],
  '#split-by-select': ['side by side', 'small multiples', 'facet'],
  '#highlight-selection-title': ['select cells', 'lasso', 'draw around cells'],
  '#highlights-title': ['selected cells', 'groups of cells'],
  '#cinematic-camera-section': ['video', 'movie', 'animation', 'fly through'],
  '#velocity-field': ['arrows', 'rna velocity', 'streamlines'],
  '#community-annotation-section': ['vote', 'annotate together'],
  '#active-filter-scope-title': ['hide cells', 'show only', 'subset'],
  '#color-by-title': ['colour'],
});
