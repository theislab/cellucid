/**
 * Unified Operation Definitions for Compute Module
 *
 * SINGLE SOURCE OF TRUTH for all compute operations.
 * All operation types and backend capabilities are defined here.
 *
 * This module is designed to be imported by:
 * - compute-manager.js (orchestrator)
 * - worker-tasks.js (a pool worker's tasks)
 * - operation-handlers.js (shared implementations)
 */

// ============================================================================
// Operation Type Enum
// ============================================================================

/**
 * Supported operation types - use these constants instead of strings.
 */
export const OperationType = {
  COMPUTE_CORRELATION: 'COMPUTE_CORRELATION',
  COMPUTE_DIFFERENTIAL: 'COMPUTE_DIFFERENTIAL',
  SET_TWO_GROUP_CONTEXT: 'SET_TWO_GROUP_CONTEXT',
  COMPUTE_DIFFERENTIAL_OF_COLUMNS: 'COMPUTE_DIFFERENTIAL_OF_COLUMNS',
  CLEAR_TWO_GROUP_CONTEXT: 'CLEAR_TWO_GROUP_CONTEXT',
  COMPUTE_DIFFERENTIAL_OF_SUBSET: 'COMPUTE_DIFFERENTIAL_OF_SUBSET',
  COMPUTE_KERNEL_DENSITY: 'COMPUTE_KERNEL_DENSITY',
  COMPUTE_BOX_STATISTICS: 'COMPUTE_BOX_STATISTICS',
  COMPUTE_VIOLIN_PLAN: 'COMPUTE_VIOLIN_PLAN',
  COMPUTE_VIOLIN_DENSITY: 'COMPUTE_VIOLIN_DENSITY',
  COMPUTE_SUMMARY_STATISTICS: 'COMPUTE_SUMMARY_STATISTICS',
  COMPUTE_STATISTICAL_TESTS: 'COMPUTE_STATISTICAL_TESTS',
  COMPUTE_ORDER_STATISTICS: 'COMPUTE_ORDER_STATISTICS',
  COMPUTE_MEDIAN: 'COMPUTE_MEDIAN',
  COMPUTE_NEIGHBOR_MEANS: 'COMPUTE_NEIGHBOR_MEANS',
  COMPUTE_HISTOGRAM_SAMPLES: 'COMPUTE_HISTOGRAM_SAMPLES',
  COMPUTE_SCATTER_DENSITY: 'COMPUTE_SCATTER_DENSITY',
  COMPUTE_DENSITY_PLAN: 'COMPUTE_DENSITY_PLAN',
  COMPUTE_PAIRWISE_DISTANCES: 'COMPUTE_PAIRWISE_DISTANCES',
  COMPUTE_AGGLOMERATION: 'COMPUTE_AGGLOMERATION',
  COMPUTE_CSV_EXPORT: 'COMPUTE_CSV_EXPORT',
  // --- composition and dot plot ---
  COMPOSITION_COUNTS: 'COMPOSITION_COUNTS',
  GROUP_SUMMARY_SET_CONTEXT: 'GROUP_SUMMARY_SET_CONTEXT',
  GROUP_SUMMARY_COMPUTE_GENES: 'GROUP_SUMMARY_COMPUTE_GENES',
  GROUP_SUMMARY_CLEAR_CONTEXT: 'GROUP_SUMMARY_CLEAR_CONTEXT',
  // --- a test across samples (stats/pseudobulk.js) ---
  FIT_SAMPLES: 'FIT_SAMPLES',
  FIT_SAMPLES_AS_COUNTS: 'FIT_SAMPLES_AS_COUNTS',
  MAP_SAMPLES: 'MAP_SAMPLES',
  COUNT_CLONES: 'COUNT_CLONES',
  // --- enrichment (gene-set-tests.js) ---
  ENRICHMENT_FIRST_DRAWS: 'ENRICHMENT_FIRST_DRAWS',
  ENRICHMENT_SECOND_DRAWS: 'ENRICHMENT_SECOND_DRAWS',
  ENRICHMENT_GENE_LIST: 'ENRICHMENT_GENE_LIST',
  ENRICHMENT_ACTIVITY: 'ENRICHMENT_ACTIVITY',
  // --- a run's values: its cells' factors (task-values.js) ---
  SET_CELL_SCALE: 'SET_CELL_SCALE',
  CLEAR_CELL_SCALE: 'CLEAR_CELL_SCALE'
};

// ============================================================================
// Operation Definitions
// ============================================================================

/**
 * Operation definitions with backend capabilities.
 *
 * Each operation includes:
 * - id: Unique identifier (matches OperationType)
 * - name: Human-readable name
 * - description: Brief description of what the operation does
 * - workerCapable: Whether operation can run in Web Worker
 * - cpuCapable: Whether operation can run on the main thread
 */
const Operations = {
  [OperationType.COMPUTE_CORRELATION]: {
    id: OperationType.COMPUTE_CORRELATION,
    name: 'Compute Correlation',
    description: 'Compute Pearson or Spearman correlation coefficient with p-value',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_DIFFERENTIAL]: {
    id: OperationType.COMPUTE_DIFFERENTIAL,
    name: 'Compute Differential Expression',
    description: 'Compute differential expression statistics (Mann-Whitney U or Welch t-test)',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.SET_TWO_GROUP_CONTEXT]: {
    id: OperationType.SET_TWO_GROUP_CONTEXT,
    name: 'Set Two-Group Context',
    description: 'Hold the two groups of a differential expression run, cell by cell, for its genes',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS]: {
    id: OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS,
    name: 'Compute Differential Expression of Gene Columns',
    description: 'Differential expression of a batch of whole gene columns between the two held groups',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.CLEAR_TWO_GROUP_CONTEXT]: {
    id: OperationType.CLEAR_TWO_GROUP_CONTEXT,
    name: 'Clear Two-Group Context',
    description: 'Release the two groups held for a differential expression run',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET]: {
    id: OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET,
    name: 'Compute Differential Expression of a Cell Subset',
    description: 'Differential expression of a run of genes read in the cells of the two held groups',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_KERNEL_DENSITY]: {
    id: OperationType.COMPUTE_KERNEL_DENSITY,
    name: 'Compute Kernel Density',
    description: 'Evaluate a Gaussian kernel density at a slice of evaluation points',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_BOX_STATISTICS]: {
    id: OperationType.COMPUTE_BOX_STATISTICS,
    name: 'Compute Box Statistics',
    description: 'The calcdata entry of a box or violin and its values in order, as Plotly computes them from raw values',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_VIOLIN_PLAN]: {
    id: OperationType.COMPUTE_VIOLIN_PLAN,
    name: 'Compute Violin Plan',
    description: 'The box entry, kernel density grid and kernel of a violin, as Plotly computes them',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_VIOLIN_DENSITY]: {
    id: OperationType.COMPUTE_VIOLIN_DENSITY,
    name: 'Compute Violin Density',
    description: 'A slice of the kernel density grid a violin draws, as Plotly computes it',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_SUMMARY_STATISTICS]: {
    id: OperationType.COMPUTE_SUMMARY_STATISTICS,
    name: 'Compute Summary Statistics',
    description: 'Count, mean, median, standard deviation, minimum and maximum of one page',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_STATISTICAL_TESTS]: {
    id: OperationType.COMPUTE_STATISTICAL_TESTS,
    name: 'Compute Statistical Tests',
    description: 'The two-group or multi-group tests of continuous pages',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_ORDER_STATISTICS]: {
    id: OperationType.COMPUTE_ORDER_STATISTICS,
    name: 'Compute Order Statistics',
    description: 'Values at given positions of the ascending order of finite values',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_MEDIAN]: {
    id: OperationType.COMPUTE_MEDIAN,
    name: 'Compute Median',
    description: 'The median of the finite values among values of any kind',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_NEIGHBOR_MEANS]: {
    id: OperationType.COMPUTE_NEIGHBOR_MEANS,
    name: 'Compute Neighbor Means',
    description: 'Columns scaled to each cell\'s total and averaged over a graph\'s neighbors',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_HISTOGRAM_SAMPLES]: {
    id: OperationType.COMPUTE_HISTOGRAM_SAMPLES,
    name: 'Compute Histogram Samples',
    description: 'Shared histogram bins and each page\'s representative sample',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_SCATTER_DENSITY]: {
    id: OperationType.COMPUTE_SCATTER_DENSITY,
    name: 'Compute Scatter Density',
    description: 'A scatter page\'s density grid, the sample drawn over it and its trend line\'s band sums',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_DENSITY_PLAN]: {
    id: OperationType.COMPUTE_DENSITY_PLAN,
    name: 'Compute Density Plan',
    description: 'A page\'s density curve, or the plan its kernel sum is split by',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_PAIRWISE_DISTANCES]: {
    id: OperationType.COMPUTE_PAIRWISE_DISTANCES,
    name: 'Compute Pairwise Distances',
    description: 'A block of rows of the condensed distance matrix of a clustering',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_AGGLOMERATION]: {
    id: OperationType.COMPUTE_AGGLOMERATION,
    name: 'Compute Agglomeration',
    description: 'Hierarchical clustering merges and leaf order from condensed distance blocks',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.COMPUTE_CSV_EXPORT]: {
    id: OperationType.COMPUTE_CSV_EXPORT,
    name: 'Compute CSV Export',
    description: 'The lines of a range of rows of a per-cell CSV file, as a Blob',
    workerCapable: true,
    cpuCapable: true
  },

  // --- composition and dot plot ---
  [OperationType.COMPOSITION_COUNTS]: {
    id: OperationType.COMPOSITION_COUNTS,
    name: 'Composition Counts',
    description: 'Cells of each cell type in each sample or condition, in one pass over the cells',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.GROUP_SUMMARY_SET_CONTEXT]: {
    id: OperationType.GROUP_SUMMARY_SET_CONTEXT,
    name: 'Set Group Summary Context',
    description: 'Hold the group of every cell for a dot plot run',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.GROUP_SUMMARY_COMPUTE_GENES]: {
    id: OperationType.GROUP_SUMMARY_COMPUTE_GENES,
    name: 'Group Summary of Genes',
    description: 'Per-group cells with a value, sum, cells above the expression cutoff and their sum, for a run of genes',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.GROUP_SUMMARY_CLEAR_CONTEXT]: {
    id: OperationType.GROUP_SUMMARY_CLEAR_CONTEXT,
    name: 'Clear Group Summary Context',
    description: 'Release the groups of a dot plot run',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.FIT_SAMPLES]: {
    id: OperationType.FIT_SAMPLES,
    name: 'Fit Samples',
    description: 'The linear model of every gene over the samples of a test, from their summed values',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.FIT_SAMPLES_AS_COUNTS]: {
    id: OperationType.FIT_SAMPLES_AS_COUNTS,
    name: 'Fit Samples as Counts',
    description: 'One step of the negative-binomial models of the samples of a test, from their summed counts, over all its genes or some',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.MAP_SAMPLES]: {
    id: OperationType.MAP_SAMPLES,
    name: 'Map Samples',
    description: 'Where the samples lie, by the expression of a cell type or by their shares of the types, and what of it their fields explain',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.COUNT_CLONES]: {
    id: OperationType.COUNT_CLONES,
    name: 'Count Clones',
    description: 'How far the cells of each group are expanded in each sample, compared between conditions, and the largest clones',
    workerCapable: true,
    cpuCapable: true
  },

  [OperationType.ENRICHMENT_FIRST_DRAWS]: {
    id: OperationType.ENRICHMENT_FIRST_DRAWS,
    name: 'Enrichment First Draws',
    description: 'One group\'s genes ranked, and every set of a size asked for scored against random sets',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.ENRICHMENT_SECOND_DRAWS]: {
    id: OperationType.ENRICHMENT_SECOND_DRAWS,
    name: 'Enrichment Second Draws',
    description: 'The p-values of one group\'s sets of one size that the first draws are too few for',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.ENRICHMENT_GENE_LIST]: {
    id: OperationType.ENRICHMENT_GENE_LIST,
    name: 'Enrichment of a Gene List',
    description: 'One group\'s gene list against the background, set by set (hypergeometric)',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.ENRICHMENT_ACTIVITY]: {
    id: OperationType.ENRICHMENT_ACTIVITY,
    name: 'Enrichment Activity',
    description: 'One group\'s activity of every source of a network (univariate linear model)',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.SET_CELL_SCALE]: {
    id: OperationType.SET_CELL_SCALE,
    name: 'Set Cell Scale',
    description: 'Hold a run\'s per-cell library-size factors, which its tasks that name them normalize their delivered genes by',
    workerCapable: true,
    cpuCapable: true
  },
  [OperationType.CLEAR_CELL_SCALE]: {
    id: OperationType.CLEAR_CELL_SCALE,
    name: 'Clear Cell Scale',
    description: 'Release a run\'s per-cell library-size factors',
    workerCapable: true,
    cpuCapable: true
  }
};

/**
 * Set of operations that can run in Web Workers.
 * All current operations have the same shared implementation in a worker.
 */
export const WORKER_CAPABLE_OPERATIONS = new Set(
  Object.values(Operations)
    .filter(op => op.workerCapable)
    .map(op => op.id)
);

/**
 * Set of operations with an exact main-thread implementation.
 */
export const CPU_CAPABLE_OPERATIONS = new Set(
  Object.values(Operations)
    .filter(op => op.cpuCapable)
    .map(op => op.id)
);

/**
 * Check if operation exists
 * @param {string} operationId - Operation ID
 * @returns {boolean} True if operation exists
 */
export function isValidOperation(operationId) {
  return Object.hasOwn(Operations, operationId);
}
