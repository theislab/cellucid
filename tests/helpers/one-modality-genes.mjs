/**
 * What a stand-in data layer of one modality answers of a gene named by
 * itself (`DataLayer`): one of its list, in the values its matrix is shown
 * in, read for the cells every gene is.
 */
export const ONE_MODALITY_GENES = Object.freeze({
  holdsGene(key) { return this.getVariableInfo('gene_expression', key) !== null; },
  valuesOfGene() { return { transform: this.expressionTransformOf('mapped'), counts: this.matrixHoldsCounts('mapped') }; },
  geneSampleOf() { return this.state.getGeneSample?.() ?? null; },
  openGenes: async () => {},
});
