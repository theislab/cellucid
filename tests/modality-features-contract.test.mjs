/**
 * The features of a modality the data mapping does not map
 * (`state/managers/modality-features.js`), on a real DataState over a file
 * whose proteins are in `obsm`: a protein is found by the gene search and
 * colored by under its modality's name, holds its own modality's values,
 * as stored, as their centered log ratio or as a stored matrix of dsb and
 * never divided by a total, keeps its view, its filter and its values when the other modality is mapped, and is no gene of the mapped
 * matrix to anything that walks those; an analysis that names one gene reads
 * it in the same values.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { CLR_VALUES, DSB_VALUES, RAW_VALUES, STORED_SETTING } from '../assets/js/data/expression-transform.js';
import { captureViewActiveField } from '../assets/js/app/state/domains/active-field.js';
import { createActiveFieldDomain } from '../assets/js/app/state/domains/active-field.js';
import { createFieldOverlaysDomain } from '../assets/js/app/state/domains/field-overlays.js';
import { createFiltersDomain } from '../assets/js/app/state/domains/filters.js';
import { openFeatureFields, requireFieldNamed, resolveField } from '../assets/js/app/actions/targets/fields.js';
import { readOnlyFieldRefusal } from '../assets/js/app/actions/definitions/fields.js';
import { fieldWords } from '../assets/js/app/actions/definitions/params.js';
import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { rankGenesNamed } from '../assets/js/app/utils/gene-lookup.js';
import { recordNotices } from './helpers/recorded-notices.mjs';
import { GENES, N, PROTEINS, citeState, gene, protein, showGene, totalOf } from './helpers/cite-state.mjs';

/** A page of the live view alone, as a domain asks its viewer. */
const LIVE_ONLY = { getSnapshotViews: () => [] };
const cells = Array.from({ length: N }, (_, p) => p);
const near = (values, expected) => {
  assert.equal(values.length, expected.length);
  expected.forEach((value, p) => assert.ok(Math.abs(values[p] - value) <= 1e-6 * Math.max(1, Math.abs(value)), `cell ${p}: ${values[p]} for ${value}`));
};
const normalized = (at, width, j) => cells.map(p => Math.log1p(at(p, j) * 1e4 / totalOf(at, width, p)));
const LOG_NORMALIZED = Object.freeze({ ...STORED_SETTING, normalize: true, log1p: true });
/** The centered log ratio of protein `j` within each cell. */
const clr = j => cells.map(p => {
  const mean = PROTEINS.reduce((sum, _, k) => sum + Math.log1p(protein(p, k)), 0) / PROTEINS.length;
  return Math.log1p(protein(p, j) / Math.exp(mean));
});

test('a protein beside the mapped genes is shown under its modality\'s name, in its own values', async t => {
  const { state, events } = await citeState(t);
  assert.equal(state.getDataMapping().modality, 'rna');
  assert.deepEqual(state.featureModalities(), ['prot']);
  assert.equal(state.otherFeaturesRead(), null, 'nothing is read before it is asked');
  const field = await showGene(state, 'prot:CD4');
  assert.deepEqual([...field.values], cells.map(p => protein(p, 1)));
  assert.equal(field.kind, 'continuous');
  assert.deepEqual(events.map(({ source, changeType }) => [source, changeType]), [['var', 'create']]);
  // The gene of the same name is another field.
  assert.deepEqual([...(await showGene(state, 'CD4')).values], cells.map(p => gene(p, 1)));
  // Opened again, it is the same field; no gene of the mapped matrix.
  await state.openFeatures(['prot:CD4', 'prot:CD4']);
  assert.equal(state.varData.fields.filter(({ key }) => key === 'prot:CD4').length, 1);
  assert.equal(state.getVarAxisGeneCount(), GENES.length);
});

test('a search looks through both modalities, the mapped genes first among equals', async t => {
  const { state } = await citeState(t);
  const others = await state.otherFeatures();
  assert.deepEqual(others.map(({ name }) => name), PROTEINS.map(name => `prot:${name}`));
  assert.equal(state.otherFeaturesRead(), others, 'made once');
  const list = { keys: GENES, loweredKeys: GENES.map(name => name.toLowerCase()), features: others };
  const found = query => rankGenesNamed(list, query).matches.map(({ position }) => (position < GENES.length ? GENES[position] : others[position - GENES.length].name));
  assert.deepEqual(found('cd4'), ['CD4', 'prot:CD4']);
  assert.deepEqual(found('cd3'), ['prot:CD3', 'CD3E']);
  assert.deepEqual(found('prot:cd4'), ['prot:CD4']);
  assert.deepEqual(found('Prot:'), PROTEINS.map(name => `prot:${name}`));
});

test('the genes and the proteins each take their own values, in every view, whichever is mapped', async t => {
  const { state } = await citeState(t);
  const counts = cells.map(p => protein(p, 0));
  await showGene(state, 'prot:CD3');
  // Normalizing is of the genes: a protein has no library size.
  await state.setExpressionTransform(LOG_NORMALIZED);
  assert.deepEqual([...state.getActiveField().values], counts);
  assert.equal(state.valuesShownOf(state.getActiveField()), RAW_VALUES);
  near((await showGene(state, 'CD3E')).values, normalized(gene, GENES.length, 0));
  // The proteins' centered log ratio, the genes as they were.
  await showGene(state, 'prot:CD3');
  const changed = await state.setExpressionTransform({ ...LOG_NORMALIZED, proteins: 'clr' }, { requireOffered: ['proteins'] });
  assert.equal(changed.changed, true);
  assert.equal(state.getActiveField().key, 'prot:CD3', 'the view keeps the protein');
  near(state.getActiveField().values, clr(0));
  assert.equal(state.valuesShownOf(state.getActiveField()), CLR_VALUES);
  near((await showGene(state, 'CD3E')).values, normalized(gene, GENES.length, 0));
  // With the proteins mapped the setting stands, each part for its own.
  await state.applyDataMapping(state.followMappingChanges(state.getDataMapping(), { modality: 'prot' }), { origin: 'user' });
  near((await showGene(state, 'CD3')).values, clr(0));
  near((await showGene(state, 'rna:CD3E')).values, normalized(gene, GENES.length, 0));
  await assert.rejects(state.setExpressionTransform({ ...STORED_SETTING, proteins: 'clr' }, { requireOffered: ['genes'] }), { code: 'expression-values-not-offered' });
  await state.setExpressionTransform(STORED_SETTING);
  assert.deepEqual([...(await showGene(state, 'CD3')).values], counts);
  assert.deepEqual([...(await showGene(state, 'rna:CD3E')).values], cells.map(p => gene(p, 0)));
});

test('a stored matrix of dsb is what the proteins are shown in, and is told from their counts', async t => {
  // A protein far below its background: values of dsb are negative as often as not.
  const dsb = (p, j) => Math.fround((protein(p, j) - 3) / (j + 1));
  const { state } = await citeState(t, { layers: { dsb, dsb_counts: protein } });
  assert.deepEqual([state.proteinValuesOffer().now, state.proteinValuesOffer().dsb], ['raw', null]);
  const legend = () => state.getLegendModel(state.getActiveField());
  await showGene(state, 'prot:CD3');
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'dsb' }, { requireOffered: ['dsb'] });
  assert.deepEqual([...state.getActiveField().values], cells.map(p => dsb(p, 0)), 'a layer of counts is none of dsb, whatever its name');
  assert.deepEqual([legend().values, legend().clr, legend().dsb], [DSB_VALUES, true, false], 'the legend offers the values not shown');
  await state.applyDataMapping(state.followMappingChanges(state.getDataMapping(), { modality: 'prot' }), { origin: 'user' });
  assert.equal(state.getDataMapping().expression, 'layer:dsb');
  assert.equal(state.getShownExpressionTransform(), DSB_VALUES);
  assert.deepEqual([...(await showGene(state, 'CD4')).values], cells.map(p => dsb(p, 1)));
  // Another values chosen for the proteins reads their counts; a matrix mapped by hand stays until then.
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'clr' }, { followProteins: true });
  assert.equal(state.getDataMapping().expression, 'X');
  near((await showGene(state, 'CD4')).values, clr(1));
  assert.deepEqual([legend().values, legend().clr, legend().dsb], [CLR_VALUES, false, true]);
  await state.applyDataMapping(state.followMappingChanges(state.getDataMapping(), { expression: 'layer:dsb' }), { origin: 'user' });
  assert.deepEqual([state.getExpressionTransform().proteins, state.getShownExpressionTransform()], ['clr', DSB_VALUES]);
  assert.equal(state.proteinValuesOffer().now, 'dsb', 'the control says what is shown');

  // Without one, they are refused with what makes one.
  const without = (await citeState(t)).state;
  await assert.rejects(without.setExpressionTransform({ ...STORED_SETTING, proteins: 'dsb' }, { requireOffered: ['dsb'] }), { code: 'expression-values-not-offered', message: /run Compute › Prepare › DSB/ });
});

test('a protein first opened while proteins are shown as their centered log ratio is read in it', async t => {
  const { state } = await citeState(t);
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'clr' });
  near((await showGene(state, 'prot:CD4')).values, clr(1));
  near((await showGene(state, 'prot:CD3')).values, clr(0));
  // Mapped, the proteins read their panel before the first of them too.
  await state.applyDataMapping(state.followMappingChanges(state.getDataMapping(), { modality: 'prot' }), { origin: 'user' });
  near((await showGene(state, 'CD8a')).values, clr(2));
});

test('a protein shown again is in the values chosen since, whether another protein was shown meanwhile or none', async t => {
  const { state } = await citeState(t);
  await showGene(state, 'prot:CD3');
  await showGene(state, 'CD3E');
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'clr' });
  near((await showGene(state, 'prot:CD3')).values, clr(0));
  // Another protein is the one shown while the values change.
  await showGene(state, 'prot:CD4');
  await state.setExpressionTransform(STORED_SETTING);
  assert.deepEqual([...state.getActiveField().values], cells.map(p => protein(p, 1)));
  assert.deepEqual([...(await showGene(state, 'prot:CD3')).values], cells.map(p => protein(p, 0)));
});

test('a color range and a filter of a protein go with its old units; a gene\'s stay', async t => {
  const { state } = await citeState(t);
  state.applyContinuousFilter(await showGene(state, 'CD3E'), 1, 2);
  state.applyContinuousFilter(await showGene(state, 'prot:CD3'), 2, 4);
  const said = recordNotices();
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'clr' });
  assert.equal(said.length, 1);
  assert.match(String(said[0][1]), /prot:CD3/);
  const shown = await showGene(state, 'prot:CD3');
  assert.deepEqual(shown._continuousFilter, { min: Math.min(...shown.values), max: Math.max(...shown.values) }, 'every value is in');
  assert.deepEqual((await showGene(state, 'CD3E'))._continuousFilter, { min: 1, max: 2 });
});

test('mapping the other modality keeps a protein colored and filtered by as it is', async t => {
  const { state } = await citeState(t);
  const field = await showGene(state, 'prot:CD8a');
  state.applyContinuousFilter(field, 4, 13);
  const before = [...field.values];
  await state.applyDataMapping(state.followMappingChanges(state.getDataMapping(), { modality: 'prot' }), { origin: 'user' });
  assert.equal(state.getDataMapping().modality, 'prot');
  assert.deepEqual(state.varData.fields.filter(({ _isUserDefined: own }) => own !== true).map(({ key }) => key), PROTEINS);
  const kept = state.getActiveField();
  assert.equal(kept.key, 'prot:CD8a');
  assert.deepEqual([...kept.values], before);
  assert.deepEqual(kept._continuousFilter, { min: 4, max: 13 });
  // The genes are the others now, and a gene is shown beside the proteins the same way.
  assert.deepEqual(state.featureModalities(), ['rna']);
  assert.deepEqual([...(await showGene(state, 'rna:MS4A1')).values], cells.map(p => gene(p, 2)));
});

test('mapping the other modality keeps a gene the gene it is, though a protein has its name, and a copy of it a copy of the gene', async t => {
  const { state } = await citeState(t);
  await showGene(state, 'CD4');
  const { newKey } = await state.duplicateField('var', state.varData.fields.findIndex(({ key }) => key === 'CD4'));
  const field = await showGene(state, 'CD4');
  state.applyContinuousFilter(field, 1, 2);
  const values = cells.map(p => gene(p, 1));
  await state.applyDataMapping(state.followMappingChanges(state.getDataMapping(), { modality: 'prot' }), { origin: 'user' });
  const kept = state.getActiveField();
  assert.equal(kept.key, 'rna:CD4');
  assert.deepEqual([...kept.values], values);
  assert.deepEqual(kept._continuousFilter, { min: 1, max: 2 });
  assert.equal(state.varData.fields.find(({ key }) => key === newKey)._sourceField.sourceKey, 'rna:CD4');
  assert.deepEqual([...(await showGene(state, newKey)).values], values);
  assert.deepEqual([...(await showGene(state, 'CD4')).values], cells.map(p => protein(p, 1)));
});

test('a copy of a protein is the person\'s own field, and is read again from the protein', async t => {
  const { state } = await citeState(t);
  await showGene(state, 'prot:CD3');
  const index = state.varData.fields.findIndex(({ key }) => key === 'prot:CD3');
  const { newKey, newFieldIndex } = await state.duplicateField('var', index);
  const copy = state.varData.fields[newFieldIndex];
  assert.equal(copy._sourceField.sourceKey, 'prot:CD3');
  assert.equal(state.featureOf(copy).key, 'prot:CD3');
  const domain = createFieldOverlaysDomain({ state, viewer: LIVE_ONLY, refreshUi: () => {} });
  const kept = domain.capture();
  assert.deepEqual(kept.userFields.map(({ key }) => key), [newKey], 'the protein itself is the dataset\'s, not the person\'s');
  copy.loaded = false;
  copy.values = null;
  assert.deepEqual([...(await state.ensureVarFieldLoaded(newFieldIndex, { silent: true })).values], cells.map(p => protein(p, 0)));
});

test('an analysis of one gene reads a protein as it is shown, over its pages, and a run over the genes never meets it', async t => {
  const { state } = await citeState(t);
  const pages = ['a', 'b'].map((id, half) => {
    const cellIndices = Uint32Array.from(cells.filter(cell => cell % 2 === half));
    return { id, name: `Page ${id}`, highlightedGroups: [{ id: `${id}-group`, type: 'lasso', label: id, enabled: true, cellIndices, cellCount: cellIndices.length }] };
  });
  state.highlightPages = pages;
  state.getHighlightPages = () => pages;
  const layer = new DataLayer(state, { enableNotifications: false });
  t.after(() => layer.destroy());
  const read = async key => {
    const data = await layer.getDataForPages({ type: 'gene_expression', variableKey: key, pageIds: ['a', 'b'], silent: true });
    const values = [];
    for (const page of data) page.cellIndices.forEach((cell, at) => { values[cell] = page.values[at]; });
    return { values, info: data[0].variableInfo };
  };
  // Named before anyone opened it, and before the names are read.
  assert.equal(layer.holdsGene('prot:CD3'), true);
  assert.deepEqual(layer.geneChoices(), { entries: layer.getAvailableVariables('gene_expression'), features: [], read: false });
  const counts = await read('prot:CD3');
  assert.deepEqual(counts.values, cells.map(p => protein(p, 0)));
  assert.deepEqual([counts.info.values, counts.info.counts], [null, true]);
  assert.deepEqual(layer.valuesOfGene('prot:CD3'), { transform: RAW_VALUES, counts: true, mixed: null });
  // The genes a run tests, and those a list is matched to, are the mapped matrix's.
  assert.deepEqual(layer.getAvailableVariables('gene_expression').map(({ key }) => key), GENES);
  assert.deepEqual(await layer.getGeneKeys(), GENES);
  // Both are chosen from one list, each with whose it is.
  await state.otherFeatures();
  assert.deepEqual(layer.geneChoices().entries.map(({ key, label }) => [key, label]), [...GENES.map(name => [name, `${name} · rna`]), ...PROTEINS.map(name => [`prot:${name}`, `${name} · prot`])]);
  assert.equal(layer.holdsGene('prot:CD99'), false);
  // Shown in other values, it is read in those, and so is a copy of it that was let go.
  const { newKey, newFieldIndex } = await state.duplicateField('var', state.varData.fields.findIndex(({ key }) => key === 'prot:CD3'));
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'clr' });
  Object.assign(state.varData.fields[newFieldIndex], { loaded: false, values: null });
  for (const key of ['prot:CD3', newKey]) {
    const ratio = await read(key);
    near(ratio.values, clr(0));
    assert.deepEqual([ratio.info.values.target.rule, ratio.info.counts], ['clr', false], key);
    assert.equal(layer.valuesOfGene(key).transform, CLR_VALUES);
  }
  assert.deepEqual((await read('CD3E')).values, cells.map(p => gene(p, 0)));
  await assert.rejects(read('prot:CD99'), { code: 'analysis-field-not-found' });
});

test('names no gene has are told apart: features of another modality, by either name, and names of none', async t => {
  const { state } = await citeState(t);
  const asked = ['prot:CD3', 'cd8A', 'CD99', 'prot:CD99'];
  // Its names not read, a feature named by its modality is taken at its word.
  assert.deepEqual(state.featuresAmong(asked).map(({ name }) => name), ['prot:CD3', 'prot:CD99']);
  const found = await state.findNamesElsewhere(asked);
  assert.deepEqual(found, { features: [{ asked: 'prot:CD3', name: 'prot:CD3', modality: 'prot' }, { asked: 'cd8A', name: 'prot:CD8a', modality: 'prot' }], names: ['prot:CD3', 'cd8A'] });
  assert.deepEqual(state.featuresAmong(asked), found.features);
  // Of what reads the proteins, none of them is of another modality.
  assert.deepEqual(state.featuresAmong(['prot:CD3', 'rna:CD3E'], 'prot').map(({ name }) => name), ['rna:CD3E']);
  assert.equal(await state.findNamesElsewhere(['CD99']), null);
});

test('a value of the history names a protein, and opens it on a dataset just read', async t => {
  const first = (await citeState(t)).state;
  const field = await showGene(first, 'prot:CD3');
  first.applyContinuousFilter(field, 3, 5);
  assert.deepEqual(captureViewActiveField(first), { source: 'var', key: 'prot:CD3' });
  const filters = createFiltersDomain({ state: first, viewer: LIVE_ONLY, refreshUi: () => {} }).capture();
  const colored = createActiveFieldDomain({ state: first, viewer: LIVE_ONLY, refreshUi: () => {} }).capture();

  const { state } = await citeState(t);
  await createFiltersDomain({ state, viewer: LIVE_ONLY, refreshUi: () => {} }).restore(filters);
  await createActiveFieldDomain({ state, viewer: LIVE_ONLY, refreshUi: () => {} }).restore(colored);
  assert.equal(state.getActiveField().key, 'prot:CD3');
  assert.deepEqual([...state.getActiveField().values], cells.map(p => protein(p, 0)));
  assert.deepEqual(state.getActiveField()._continuousFilter, { min: 3, max: 5 });
});

test('a step calls a protein by what it is, never a gene', () => {
  assert.equal(fieldWords({ source: 'var', key: 'prot:CD3' }), 'protein CD3');
  assert.equal(fieldWords({ source: 'var', key: 'Antibody Capture:CD3' }), 'protein CD3');
  assert.equal(fieldWords({ source: 'var', key: 'hto:Hashtag 1' }), 'hashtag Hashtag 1');
  assert.equal(fieldWords({ source: 'var', key: 'rna:CD3E' }), 'gene rna:CD3E');
  assert.equal(fieldWords({ source: 'var', key: 'CD3E' }), 'gene CD3E');
  assert.equal(fieldWords({ source: 'obs', key: 'prot:total' }), 'prot:total');
});

test('a protein no one opened yet is a name to color by, and one its modality has not is refused once its names are read', async t => {
  const { state } = await citeState(t);
  const named = key => () => requireFieldNamed(state, { source: 'var', key });
  const refused = error => error.code === 'no-such-gene';
  // Its names not read, any of them may be there; reading them is the load's.
  assert.doesNotThrow(named('prot:CD8a'));
  assert.doesNotThrow(named('prot:CD99'));
  await state.otherFeatures();
  assert.doesNotThrow(named('prot:CD8a'));
  assert.doesNotThrow(named('CD3E'));
  assert.throws(named('prot:CD99'), refused);
  assert.throws(named('CD99'), refused);
});

test('a name that is no gene says which modality has it, and a protein is not renamed or deleted', async t => {
  const { state } = await citeState(t);
  const missing = { source: 'var', key: 'cd8A' };
  await openFeatureFields(state, [missing]);
  assert.throws(() => resolveField(state, missing), error => error.code === 'no-such-gene' && /did you mean "?prot:CD8a"?/.test(error.message));
  const field = await showGene(state, 'prot:CD8a');
  const refusal = readOnlyFieldRefusal(field);
  assert.equal(refusal.code, 'field-other-modality');
  assert.match(refusal.message, /duplicate it/);
  assert.equal(readOnlyFieldRefusal(state.varData.fields[0]), null);
});
