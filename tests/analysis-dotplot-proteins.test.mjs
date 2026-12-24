/**
 * Surface proteins on the dot plot, beside genes or alone
 * (`analysis/ui/analysis-types/dotplot-ui.js`, `dotplot-blocks.js`): each
 * modality is a block, genes first, read in values of its own, counted above
 * a cutoff of its own and colored by a scale of its own, and nothing the
 * plot, its file or its methods sentence says holds for both. A protein's
 * numbers and words are the same alone and beside genes. A name no gene has
 * is the protein's, by its full name in what a step keeps. On a dataset
 * opened and published as the page does it.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { analysisOf, CELLS, GENES, openTwoModalities, PROTEIN_COUNTS, PROTEINS, runOf } from './helpers/two-modalities.mjs';

const { ANALYSIS_MODES } = await import('../assets/js/app/analysis/options/analysis-modes.js');
const { DSB_POSITIVE, cutoffOf } = await import('../assets/js/app/analysis/operations/dotplot-summary.js');
const { blocksDrawn, cutoffFacts } = await import('../assets/js/app/analysis/ui/analysis-types/dotplot-blocks.js');
const { papersOfCutoff } = await import('../assets/js/app/analysis/stats/test-papers.js');
const { plainSentence } = await import('../assets/js/app/actions/targets/names.js');

const DOTPLOT = ANALYSIS_MODES.find(({ name }) => name === 'dotplot');
const setsOf = genes => [{ name: 'S', genes }];

/** The dot plot of these genes and proteins by cell type, with its result. */
async function plotOf(layer, geneSets, options = {}) {
  const ui = analysisOf(layer, DOTPLOT);
  ui.setOptions({ groupBy: 'cell_type', geneSets, ...options });
  return { ui, result: await runOf(ui, DOTPLOT) };
}

/** Each protein's CLR in a cell, by its definition: ln(1 + count / the geometric mean of 1 + count over the cell's proteins). */
function clrOf(protein) {
  const own = PROTEINS.indexOf(protein);
  return Float64Array.from({ length: CELLS }, (_, cell) => {
    const counts = PROTEINS.map((_name, at) => PROTEIN_COUNTS[cell * PROTEINS.length + at]);
    // Seurat's CLR sums the logarithms of the counts above 0 and divides by the number of features.
    const mean = Math.exp(counts.reduce((sum, count) => sum + Math.log1p(count), 0) / PROTEINS.length);
    return Math.log1p(counts[own] / mean);
  });
}

/** What a result says of one of its genes in each group. */
function numbersOf({ summary }, gene) {
  const row = summary.genes.indexOf(gene);
  const groups = summary.groups.length;
  return summary.groups.map((_, group) => ({ mean: summary.sum[row * groups + group] / summary.measured[row * groups + group], share: summary.expressing[row * groups + group] / summary.measured[row * groups + group] }));
}

test('genes come first and proteins in a block of their own, each in its values, above its cutoff and on its color scale', async t => {
  const { layer, state } = await openTwoModalities(t);
  const { ui, result } = await plotOf(layer, setsOf(['prot:CD3', 'CD3E', 'CD4', 'prot:CD4']));
  const { summary, data } = result;
  assert.deepEqual(summary.genes, ['CD3E', 'CD4', 'prot:CD3', 'prot:CD4']);
  assert.deepEqual(summary.blocks.map(({ modality, start, end, cutoff, values }) => [modality, start, end, cutoff, values.target.rule]), [['rna', 0, 2, 0, 'fixed'], ['prot', 2, 4, Math.LN2, 'clr']]);

  // The mean CLR of a group, and the share of its cells whose count is above their own mean protein.
  const field = await layer.ensureObsFieldLoaded('cell_type');
  for (const protein of ['CD3', 'CD4']) {
    const values = clrOf(protein);
    numbersOf(result, `prot:${protein}`).forEach(({ mean, share }, group) => {
      const cells = Array.from({ length: CELLS }, (_, cell) => cell).filter(cell => field.categories[field.codes[cell]] === summary.groups[group]);
      const expected = cells.reduce((sum, cell) => sum + values[cell], 0) / cells.length;
      assert.ok(Math.abs(mean - expected) < 1e-5, `${protein} ${summary.groups[group]}: ${mean} vs ${expected}`);
      assert.equal(share, cells.filter(cell => values[cell] > Math.LN2 + 1e-9).length / cells.length, `${protein} ${summary.groups[group]}`);
    });
  }

  // The plot: the names drawn, what stands over them, and no word for both.
  assert.deepEqual(data.genes, ['CD3E', 'CD4', 'CD3', 'CD4']);
  assert.deepEqual(data.geneSets.map(({ name, start, end }) => [name, start, end]), [['rna', 0, 2], ['prot', 2, 4]]);
  assert.deepEqual(data.scales, [{ label: 'Mean of rna · log1p(norm.)', map: 'Reds' }, { label: 'Mean of prot · CLR', map: 'Blues' }]);
  assert.equal(data.sizeLabel, 'Fraction of cells: rna expressing, prot above their own mean protein');
  // A block's colors are its own: another map for the proteins leaves the genes as they were.
  assert.deepEqual((await ui._rebuildForDisplay({ ...ui.getOptions(), proteinColorMap: 'Viridis' })).data.scales.map(({ map }) => map), ['Reds', 'Viridis']);

  // What leaves the page names the modality, the values and the cutoff of every row.
  const [header, ...lines] = ui.tableFile().csv.split('\n').map(line => line.split(','));
  assert.deepEqual(header.slice(0, 7), ['group', 'gene', 'gene_group', 'modality', 'values', 'cutoff', 'mean']);
  assert.deepEqual(new Set(lines.map(line => [line[1], line[3], line[4], line[5]].join(' '))), new Set(['CD3E rna log1p(norm.) 0', 'CD4 rna log1p(norm.) 0', `prot:CD3 prot CLR ${Math.LN2}`, `prot:CD4 prot CLR ${Math.LN2}`]));
  const words = plainSentence(ui._runWords(result));
  for (const said of ['2 genes and 2 proteins', 'shares of cells above 0', "above 0.69 (ln 2: each cell's mean protein)"]) assert.ok(words.includes(said), `${said}: ${words}`);
  assert.ok(!words.includes('expression'), words);
  assert.match(cutoffFacts(summary)[0].value, /above their own mean protein: whose CLR of the protein is above 0\.69 \(ln 2\)/);
  await ui.destroy();
  assert.equal(state.getDataMapping().modality, 'rna', 'nothing was mapped to read them');
});

test('a protein has the numbers and the words of itself beside genes when it is drawn alone', async t => {
  const { layer } = await openTwoModalities(t);
  const beside = await plotOf(layer, setsOf(['CD3E', 'prot:CD3', 'prot:CD8']));
  const alone = await plotOf(layer, setsOf(['prot:CD3', 'prot:CD8']));
  for (const protein of ['prot:CD3', 'prot:CD8']) assert.deepEqual(numbersOf(alone.result, protein), numbersOf(beside.result, protein));
  assert.deepEqual(alone.result.data.scales, [{ label: 'Mean · CLR', map: 'Blues' }]);
  assert.equal(alone.result.data.sizeLabel, 'Fraction of cells above their own mean protein');
  assert.deepEqual(alone.result.data.geneSets.map(({ name }) => name), ['prot'], 'the block names its modality');
  assert.deepEqual(cutoffFacts(alone.result.summary), cutoffFacts(beside.result.summary));
  await beside.ui.destroy();
  await alone.ui.destroy();
});

test('a cutoff asked for is the proteins\' alone, and the plot says that one', async t => {
  const { layer } = await openTwoModalities(t);
  const { ui, result } = await plotOf(layer, setsOf(['CD3E', 'prot:CD3']), { proteinCutoff: 1, cutoff: 0.5 });
  assert.deepEqual(result.summary.blocks.map(({ cutoff }) => cutoff), [0.5, 1]);
  assert.equal(result.data.sizeLabel, 'Fraction of cells: rna above 0.5, prot above 1');
  const values = clrOf('CD3');
  const total = numbersOf(result, 'prot:CD3').reduce((sum, { share }, group) => sum + share * result.summary.sizes[group], 0);
  assert.equal(Math.round(total), values.filter(value => value > 1).length);
  await ui.destroy();
});

test('a name no gene has is the protein\'s, and a step keeps the name that says so; a gene and a protein of one name are the gene; a published set names genes', async t => {
  const { layer } = await openTwoModalities(t);
  const ui = analysisOf(layer, DOTPLOT);
  const { options, said } = await ui.withFeaturesNamed({ groupBy: 'cell_type', geneSets: [...setsOf(['CD8', 'CD4', 'nowhere']), { name: 'P', genes: ['CD8'], library: { id: 'x' } }] });
  assert.deepEqual(options.geneSets.map(({ genes }) => genes), [['prot:CD8', 'CD4', 'nowhere'], ['CD8']]);
  assert.deepEqual(said.map(plainSentence), ['No gene of the mapped matrix is called "CD8": "prot:CD8" was taken.']);
  const untouched = { groupBy: 'cell_type', geneSets: setsOf(['CD4']) };
  assert.equal((await ui.withFeaturesNamed(untouched)).options, untouched);
  await ui.destroy();

  // Typed into the form, it is drawn as that protein too.
  const { ui: typed, result } = await plotOf(layer, setsOf(['CD8', 'CD4', 'nowhere']));
  assert.deepEqual([result.summary.genes, result.summary.unmatched], [['CD4', 'prot:CD8'], ['nowhere']]);
  await typed.destroy();
});

test('a name is matched to the genes of the Expression matrix chosen before it is a protein\'s', async t => {
  // raw, the mapped matrix, has a gene CD8 that X lacks.
  const { layer, state } = await openTwoModalities(t, { raw: [...GENES, 'CD8'] });
  assert.equal(state.getDataMapping().expression, 'raw');
  for (const [matrix, genes, from, sentences] of /** @type {const} */ ([
    ['mapped', ['CD8', 'prot:CD3'], 'the mapped matrix', ['CD3']],
    ['X', ['prot:CD8', 'prot:CD3'], 'X · counts', ['CD8', 'CD3']],
  ])) {
    const { ui, result } = await plotOf(layer, setsOf(['CD8', 'CD3']), { matrix });
    // Left as it was typed, and as a step holds it.
    assert.deepEqual(result.summary.genes, genes, matrix);
    const { options, said } = await ui.withFeaturesNamed({ geneSets: setsOf(['CD8', 'CD3']) });
    assert.deepEqual(options.geneSets[0].genes, genes, matrix);
    assert.deepEqual(said.map(plainSentence), sentences.map(name => `No gene of ${from} is called "${name}": "prot:${name}" was taken.`));
    await ui.destroy();
  }
});

test('sets of genes and proteins keep their names in each block, and a gene signature takes the genes of them', async t => {
  const { layer } = await openTwoModalities(t);
  const { ui, result } = await plotOf(layer, [{ name: 'T', genes: ['CD3E', 'prot:CD3'] }, { name: 'B', genes: ['MS4A1'] }]);
  assert.deepEqual(result.data.geneSets.map(({ name, set }) => [name, set]), [['rna · T', 'T'], ['rna · B', 'B'], ['prot · T', 'T']]);
  assert.deepEqual(ui._setsToScore(result.summary), [{ name: 'T', genes: ['CD3E'] }, { name: 'B', genes: ['MS4A1'] }]);
  await ui.destroy();
});

test('a result of both is put back in another page of the dataset, and is refused where a protein is not in it', async t => {
  const { layer } = await openTwoModalities(t);
  const { ui, result } = await plotOf(layer, setsOf(['CD3E', 'prot:CD3']));
  assert.deepEqual(await ui.getChanges(), []);
  const kept = structuredClone(ui.exportResult());
  const elsewhere = await openTwoModalities(t);
  const put = analysisOf(elsewhere.layer, DOTPLOT);
  put._showResult = async () => {};
  await put.importResult(kept);
  assert.deepEqual(put._lastResult.summary, result.summary);
  // The same result, of a protein this dataset has not.
  ui._lastResult = { ...result, summary: { ...result.summary, genes: ['CD3E', 'prot:CD99'] } };
  await assert.rejects(put.importResult(structuredClone(ui.exportResult())), { code: 'analysis-result-genes-missing' });
  await ui.destroy();
  await put.destroy();
});

test('the cutoff of proteins goes by their values: ln 2 of CLR, the authors\' 3.5 of dsb with their paper, 0 of values a file holds in no unit it says', () => {
  const asked = { cutoff: 0.2, proteinCutoff: null };
  assert.equal(cutoffOf('prot', { target: { rule: 'clr' } }, asked), Math.LN2);
  assert.equal(cutoffOf('prot', { target: { rule: 'dsb' } }, asked), DSB_POSITIVE);
  assert.equal(cutoffOf('prot', null, asked), 0);
  assert.equal(cutoffOf('prot', { target: { rule: 'dsb' } }, { ...asked, proteinCutoff: 2 }), 2);
  assert.equal(cutoffOf('rna', { target: { rule: 'fixed' } }, asked), 0.2);
  assert.match(papersOfCutoff({ dsb: true }), /Mulè MP, Martins AJ, Tsang JS\. .* Nature Communications 13, 2099 \(2022\)/);
  assert.equal(papersOfCutoff({ dsb: false }), null);

  // What the plot says of each.
  const block = (values, cutoff) => ({ modality: 'prot', matrix: 'modality:prot', matrixLabel: 'X of prot', corrected: false, counts: false, values, cutoff, start: 0, end: 1 });
  const drawn = (...of) => {
    const summary = { blocks: [block(...of)], genes: ['prot:CD3'], fields: [], cutoff: 0, geneSets: [{ name: 'S', start: 0, end: 1 }], fieldMatrix: null };
    return [blocksDrawn(summary, { scale: 'auto', meanOnlyExpressing: false, colorMap: 'Reds', proteinColorMap: 'Blues' }, []).sizeLabel, cutoffFacts(summary)[0].value];
  };
  const [stored, storedWhy] = drawn(null, 0);
  assert.equal(stored, 'Fraction of cells above 0');
  assert.match(storedWhy, /with a value of the protein above 0\. The file's values are drawn as stored/);
  const [dsb, dsbWhy] = drawn({ normalize: false, log1p: false, target: { rule: 'dsb', sum: 1, cells: null } }, DSB_POSITIVE);
  assert.equal(dsb, 'Fraction of cells above 3.5');
  assert.match(dsbWhy, /3\.5 standard deviations above ambient noise.*Mulè, Martins & Tsang 2022/);
});

test('genes alone say what they always did, and name no modality', async t => {
  const { layer } = await openTwoModalities(t);
  const { ui, result } = await plotOf(layer, setsOf(GENES.slice(0, 2)));
  assert.deepEqual(result.data.scales, [{ label: 'Mean expression · log1p(norm.)', map: 'Reds' }]);
  assert.equal(result.data.sizeLabel, 'Fraction of cells expressing');
  assert.deepEqual(result.data.geneSets.map(({ name }) => name), ['S']);
  assert.equal(ui.tableFile().csv.split('\n')[0], 'group,gene,gene_group,mean · log1p(norm.),fraction_expressing,n_cells,n_measured');
  await ui.destroy();
});
