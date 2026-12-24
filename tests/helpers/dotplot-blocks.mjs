/**
 * What a dot plot keeps, and draws, of each modality it reads
 * (`analysis/ui/analysis-types/dotplot-blocks.js`, `analysis/plots/types/dotplot.js`),
 * for a test that makes a summary or a plot's data by hand.
 */

/** The genes of one matrix as a summary's `blocks` keep them: those of the mapped one, their values as stored. */
export function blockOf(genes, block = {}) {
  const { start = 0, values = null } = block;
  return { modality: null, matrix: 'mapped', matrixLabel: 'X', corrected: false, counts: true, cutoff: 0, end: start + genes.length, ...block, start, values };
}

/** How a plot's data say one modality's `names`, each of whose dots counts the cells expressing it. */
export function drawnAlone(names, { label = 'Mean expression', map = 'Reds' } = {}) {
  return {
    genes: names, keys: names, sizeLabel: 'Fraction of cells expressing', scales: [{ label, map }],
    parts: [{ modality: null, fields: false, start: 0, end: names.length, scale: 0, counted: 'expressing', cutoff: 0, values: '' }],
  };
}

/** How they say `genes` and, in a block, a scale and a unit of their own, `proteins`. */
export function drawnBeside(genes, proteins) {
  const all = genes.length + proteins.length;
  return {
    genes: [...genes, ...proteins], keys: [...genes, ...proteins.map(name => `prot:${name}`)],
    sizeLabel: 'Fraction of cells: rna expressing, prot above their own mean protein',
    scales: [{ label: 'Mean of rna · log1p(norm.)', map: 'Reds' }, { label: 'Mean of prot · CLR', map: 'Blues' }],
    parts: [
      { modality: 'rna', fields: false, start: 0, end: genes.length, scale: 0, counted: 'expressing', cutoff: 0, values: 'log1p(norm.)' },
      { modality: 'prot', fields: false, start: genes.length, end: all, scale: 1, counted: 'above their own mean protein', cutoff: Math.LN2, values: 'CLR' },
    ],
  };
}
