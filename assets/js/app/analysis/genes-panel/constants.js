/**
 * Marker genes constants: the heatmap's display defaults, the progress
 * phases, and the shapes of a result. Why a run has no result:
 * `shared/run-refusals.js`.
 *
 * The analysis options (groups, test, filters, ranking) are declared in
 * `options/marker-options.js`; nothing here duplicates them. A run sizes
 * itself (`shared/run-tuner.js`): there is no batch, memory or parallelism
 * setting.
 *
 * @module genes-panel/constants
 */

// =============================================================================
// DISPLAY DEFAULTS (the expanded view's heatmap)
// =============================================================================

export const DEFAULTS = Object.freeze({
  /** Heatmap value transform and colors: by what is drawn (`expression-matrix-builder.js`). */
  transform: 'auto',
  colorscale: 'auto',
  showValues: false,
  /** Heatmap clustering (the expanded view's plot options). */
  distance: 'correlation',
  linkage: 'average',
  clusterGenes: true,
  clusterGroups: true,
});

// =============================================================================
// PHASE NAMES (job steps)
// =============================================================================

export const ANALYSIS_PHASES = {
  INIT: 'Preparing groups',
  DISCOVERY: 'Testing genes',
  CORRECTION: 'Correcting for multiple testing',
  CLUSTERING: 'Clustering',
  RENDER: 'Drawing the result'
};

// =============================================================================
// RESULT SHAPES
// =============================================================================

/**
 * @typedef {Object} MarkerGroup
 * @property {string} groupId - `category:<JSON of its label>` (`marker-groups.js`), or `pooled:small`
 * @property {string|number|boolean} groupName - The category's label when the run read the column
 * @property {number} cellCount - Cells in scope
 * @property {string} color
 * @property {boolean} tested - Tested against its reference
 * @property {boolean} small - Fewer cells than the minimum
 * @property {'skipped'|'pooled'|null} smallFate - What the small-group policy did
 * @property {boolean} reference - The group the tested groups were compared with; none is, against the rest
 */

/**
 * The full statistics of a marker run: every tested gene for every group,
 * so filters, ranking and the number shown are re-applied without testing
 * again (`marker-selection.js`).
 *
 * @typedef {Object} MarkerStatistics
 * @property {string[]} genes - The genes tested, in dataset order
 * @property {MarkerGroup[]} groups
 * @property {Float64Array[]} pValuesByGroup - NaN where untested
 * @property {Float64Array[]} adjustedPValuesByGroup
 * @property {Float32Array[]} scoresByGroup - Rank-sum z or Welch t
 * @property {Float32Array[]} log2FoldChangeByGroup
 * @property {Float32Array[]} meanInGroupByGroup
 * @property {Float32Array[]} pctInByGroup - % of the group's cells non-zero
 * @property {Float32Array[]} pctRefByGroup - % of the reference's cells non-zero
 * @property {Float32Array[]} aurocByGroup - NaN for t-tests
 * @property {number[]} genesTestedByGroup - The multiple-testing family size
 */

/**
 * @typedef {Object} ExpressionMatrix
 * @property {string[]} genes - Row labels (gene symbols)
 * @property {string[]} groupIds - Column identifiers
 * @property {(string|number|boolean)[]} groupNames - Exact categorical display labels
 * @property {string[]} groupColors - Column colors
 * @property {Float32Array} values - Row-major flattened matrix
 * @property {Float32Array|null} rawValues - The means before the transform
 * @property {number} nRows - Number of rows
 * @property {number} nCols - Number of columns
 * @property {'none'|'zscore'|'log1p'} transform - The transform the values have, whatever was chosen (`auto` is none of these)
 */

/**
 * @typedef {Object} ClusteringResult
 * @property {number[]} rowOrder - Permutation of row indices
 * @property {number[]} colOrder - Permutation of column indices
 * @property {Object|null} rowDendrogram - Tree structure for rows
 * @property {Object|null} colDendrogram - Tree structure for columns
 * @property {'correlation'|'euclidean'|'cosine'} distance - Metric used
 * @property {'average'|'complete'|'single'} linkage - Linkage used
 */
