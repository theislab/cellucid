/**
 * Why a file's layout did not open, in a few words, by the `reason` its
 * refusal gives (`anndata/views/refusal.js`): the line of a job's card
 * (`refusals-in-brief.js`), and what the reader says of several samples
 * before one is chosen (`anndata/transcode/samples-look.js`), so nothing of
 * a page is imported here.
 *
 * @module data/layout-reasons
 */

export const LAYOUT_REASONS = Object.freeze({
  'damaged': 'The matrix file is damaged',
  'droplets-few-empty': 'No empty droplets in it',
  'droplets-no-lists': 'A matrix without its lists',
  'droplets-no-matrix': 'No matrix in it',
  'droplets-not-counts': 'Its values are not counts',
  'droplets-of-slide': 'Spots of a slide, not droplets',
  'external-matrix': 'Its counts are in another file',
  'genomes-differ': 'Its genomes list other cells',
  'h5seurat': 'Not a format Cellucid reads',
  'loom-shape': 'Its cells do not match',
  'matrix-class': 'A matrix of a class not read',
  'matrix-unnamed': 'Its genes have no names',
  'samples-gene-twice': 'A gene twice in one sample',
  'samples-no-gene-in-common': 'Samples without a common gene',
  'samples-other-features': 'Samples of different kinds',
  'samples-same-cells': 'Two files of the same cells',
  'mismatched-lists': 'The lists do not fit the matrix',
  'molecule-table': 'Molecules, not a count matrix',
  'no-cell-list': 'No cell list beside the matrix',
  'no-gene-list': 'No gene list beside the matrix',
  'no-lists': 'No gene list and no cell list',
  'no-matrix': 'No matrix in the folder',
  'no-modalities': 'It holds no modalities',
  'no-obs': 'It has no table of cells',
  'no-tables': 'It holds no table of cells',
  'no-assay': 'It holds no counts',
  'no-names': 'Its genes or cells have no names',
  'not-a-file': 'It opens as a file',
  'not-a-folder': 'It opens as a folder',
  'not-chosen': 'Nothing was chosen',
  'not-single-cell': 'No single-cell object in it',
  'old-version': 'A Seurat 2 object',
  'outs-csv': 'A table in it is not as expected',
  'outs-json': 'A file in it is not as expected',
  'several-lists': 'Two gene lists for one matrix',
  'several-matrices': 'Two matrices of one sample',
  'several-objects': 'It holds several objects',
  'shared-features': 'Not a MuData of shared cells',
  'split-feature-type': 'A feature type in two parts',
  'unsupported': 'Not a matrix form Cellucid reads',
});
