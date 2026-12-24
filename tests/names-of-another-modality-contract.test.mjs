/**
 * Wherever a person or an agent names a gene, `prot:CD3` (a feature of a
 * modality the data mapping does not map) is taken, or refused in the one
 * sentence that says whose it is and what to do (`utils/other-modality.js`):
 * never called missing from the dataset.
 *
 * Which places name genes is read of the product: each option of each
 * analysis (`ANALYSIS_MODES`) and of each method of Compute (`METHODS`) that
 * chooses one gene or lists several. One gene chosen takes the feature; so
 * does the list of an analysis that draws each modality in values of its own
 * (the dot plot: `analysis-dotplot-proteins.test.mjs`); any other list reads
 * one matrix, and says it. On a dataset opened and published as the page does
 * it, its proteins beside the genes, which are mapped.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { analysisOf, CELLS, openTwoModalities, runOf } from './helpers/two-modalities.mjs';

const { ANALYSIS_MODES } = await import('../assets/js/app/analysis/options/analysis-modes.js');
const { METHODS } = await import('../assets/js/app/compute/methods/index.js');
const { plainSentence } = await import('../assets/js/app/actions/targets/names.js');
const { upperFirst } = await import('../assets/js/utils/text-case.js');
const { STORED_SETTING } = await import('../assets/js/data/expression-transform.js');
const { CancellableJob } = await import('../assets/js/app/jobs/cancellable-job.js');

const PROTEIN = 'prot:CD3';
/** The one sentence of a list with `names` of the proteins, as an analysis titled `title` says it. */
const says = (names, title, what = 'map "prot" in Data mapping to use') => {
  const [is, it] = names.length === 1 ? ['is', 'it'] : ['are', 'them'];
  return `${names.map(name => `"${name}"`).join(' and ')} ${is} of "prot", and ${title} reads one modality at a time, "rna" now: ${what} ${it}`;
};

/** The options of the analysis `mode` that name genes: one (`variable`), or a list. One that draws a result Compute keeps names those of the result. */
const naming = mode => (mode.options === null || mode.shows !== undefined ? [] : mode.options.entries).filter(entry => entry.kind === 'variable' || entry.kind === 'gene-sets' || entry.genes === true);

/** `options` with the choices `entry` is shown under in a form that knows `context`. */
function showing(schema, entry, options, context) {
  if (entry.when === undefined || entry.when(options) === true) return options;
  for (const other of schema.entries) {
    for (const value of valuesOf(other, context, options)) {
      const next = { ...options, [other.key]: value };
      if (entry.when(next) === true) return next;
    }
  }
  throw new Error(`No one choice shows the option "${entry.key}".`);
}

/** What the option `entry` may be, where it is one of a few. */
function valuesOf({ kind, choices }, context, options) {
  if (kind === 'boolean') return [true, false];
  return ((typeof choices === 'function' ? choices(context, options) : choices) ?? []).map(({ value }) => value);
}

/** What the option `entry` holds of `genes`: gene sets, one set, or a list as it is typed. */
function listOf(entry, genes) {
  if (entry.kind !== 'gene-sets') return genes.join(', ');
  return entry.single === true ? { name: 'S', genes } : [{ name: 'S', genes }];
}

test('an option of an analysis that lists genes says of a protein which modality it is of and what to do, with a gene beside it and alone', async t => {
  const { state, layer } = await openTwoModalities(t);
  const asked = [];
  for (const mode of ANALYSIS_MODES) {
    for (const entry of naming(mode).filter(({ kind }) => kind !== 'variable')) {
      const ui = analysisOf(layer, mode);
      const title = ui._getTitle();
      const schema = ui._getOptionsSchema();
      const options = genes => ({ ...showing(schema, entry, { ...ui.getOptions(), ...(schema.entries.some(({ key }) => key === 'groupBy') ? { groupBy: 'cell_type' } : {}) }, ui._contextNow()), [entry.key]: listOf(entry, genes) });
      ui._options = options([PROTEIN]);
      await state.otherFeatures();
      if (ui._takesFeatures()) {
        assert.equal(ui._otherModalityNotice(ui._options), null, `${mode.name}.${entry.key} draws it`);
        await ui.destroy();
        continue;
      }
      const notice = plainSentence(ui._otherModalityNotice(ui._options)?.warning ?? '');
      assert.equal(notice, `${says([PROTEIN], title)} here.`, `${mode.name}.${entry.key}`);
      ui._options = options(['CD4', 'prot:CD3', 'prot:CD8']);
      assert.equal(plainSentence(ui._otherModalityNotice(ui._options).warning), `${says(['prot:CD3', 'prot:CD8'], title)} here.`, `${mode.name}.${entry.key}`);
      ui._options = options(['CD4', 'no such gene']);
      assert.equal(ui._otherModalityNotice(ui._options), null, 'a name of no modality is none of another');
      asked.push(`${mode.name}.${entry.key}`);
      await ui.destroy();
    }
  }
  assert.ok(asked.length >= 3, asked.join(', '));
});

test('an analysis of one list of genes that are all proteins does not run, and says it on Run and in the refusal', async t => {
  const { layer } = await openTwoModalities(t);
  // Compare results reads results, not genes: its list only chooses which are drawn.
  const cases = ANALYSIS_MODES.filter(mode => mode.name !== 'compare' && naming(mode).some(({ kind, single }) => kind === 'gene-sets' && single !== true));
  assert.ok(cases.length >= 2);
  for (const mode of cases) {
    const ui = analysisOf(layer, mode);
    ui._options = { ...ui.getOptions(), groupBy: 'cell_type', geneSets: [{ name: 'S', genes: [PROTEIN] }] };
    if (ui._takesFeatures()) {
      assert.equal(await ui.readyToRun(), null, mode.name);
      await ui.destroy();
      continue;
    }
    const sentence = `Of another modality. ${says([PROTEIN], ui._getTitle())} here.`;
    assert.equal(plainSentence(await ui.readyToRun()), sentence, mode.name);
    // One that reads what a method of Compute keeps is refused by the method (below).
    if (mode.computes === undefined) {
      const job = new CancellableJob({ title: mode.title, notifyAfterMs: Infinity, failureNotice: false, notifications: { success: () => null } });
      const taken = ui._optionsTaken();
      await assert.rejects(ui._runAnalysisImpl(taken, 1, job, ui._cellsNow(taken)), error => {
        assert.equal(plainSentence(error.message), sentence, mode.name);
        return error.code === 'genes-of-another-modality';
      }, mode.name);
    }
    // A name no modality has is not in the dataset.
    ui._options = { ...ui.getOptions(), geneSets: [{ name: 'S', genes: ['no such gene'] }] };
    assert.equal(await ui.readyToRun(), 'None of the genes is in this dataset');
    await ui.destroy();
  }
});

test('an option of an analysis that chooses one gene takes a protein, and a name its modality has not is refused', async t => {
  const { layer } = await openTwoModalities(t);
  const cases = ANALYSIS_MODES.flatMap(mode => naming(mode).filter(({ kind }) => kind === 'variable').map(entry => [mode, entry]));
  assert.ok(cases.length >= 2);
  await layer.state.otherFeatures();
  for (const [mode, entry] of cases) {
    const ui = analysisOf(layer, mode);
    ui.setOptions({ [entry.key]: { type: 'gene_expression', key: PROTEIN } });
    assert.deepEqual(ui.getOptions()[entry.key], { type: 'gene_expression', key: PROTEIN });
    assert.equal(ui._goneReason(ui.getOptions()), null);
    assert.throws(() => ui.setOptions({ [entry.key]: { type: 'gene_expression', key: 'prot:CD99' } }), { code: 'options-refused', missing: { kind: 'gene', name: 'prot:CD99', field: null } }, `${mode.name}.${entry.key}`);
    await ui.destroy();
  }
});

test('a gene is correlated with a protein, each as it is shown: the result says it is stale once the protein is shown in other values, and is put back in another page of the dataset', async t => {
  const { state, layer } = await openTwoModalities(t);
  const mode = ANALYSIS_MODES.find(({ name }) => name === 'correlation');
  const highlight = page => {
    const cellIndices = Uint32Array.from({ length: CELLS }, (_, cell) => cell);
    const pages = [{ id: 'a', name: 'Page a', highlightedGroups: [{ id: 'a-group', type: 'lasso', label: 'a', enabled: true, cellIndices, cellCount: CELLS }] }];
    Object.assign(page, { highlightPages: pages, getHighlightPages: () => pages, getHighlightPageColor: () => '#112233' });
  };
  highlight(state);
  const ui = analysisOf(layer, mode);
  ui._selectedPages = ['a'];
  ui.setOptions({ variableX: { type: 'gene_expression', key: 'CD4' }, variableY: { type: 'gene_expression', key: PROTEIN } });
  const result = await runOf(ui, mode);
  assert.deepEqual([...result.data[0].yValues.slice(0, 6)], Array.from({ length: 6 }, (_, cell) => (3 * cell * 5) % 7), 'the counts of the first protein');
  assert.deepEqual(await ui.getChanges(), []);
  await state.setExpressionTransform({ ...STORED_SETTING, proteins: 'clr' });
  assert.equal((await ui.getChanges()).length, 1);
  await state.setExpressionTransform({ ...STORED_SETTING, log1p: true });
  assert.equal((await ui.getChanges()).length, 1, 'the gene is in other values, the protein as it was');
  await state.setExpressionTransform(STORED_SETTING);
  assert.deepEqual(await ui.getChanges(), []);

  const elsewhere = await openTwoModalities(t);
  highlight(elsewhere.state);
  const put = analysisOf(elsewhere.layer, mode);
  put._showResult = async () => {};
  await put.importResult(structuredClone(ui.exportResult()));
  assert.deepEqual(put._lastResult.data[0].yValues, result.data[0].yValues);
  assert.ok(elsewhere.state.varData.fields.some(({ key }) => key === PROTEIN), 'opened to be read');
  await ui.destroy();
  await put.destroy();
});

test('a method of Compute that lists genes refuses a list of proteins with whose they are and which option to change, and says it of one beside its genes', async t => {
  const { act } = await openTwoModalities(t);
  const lists = METHODS.flatMap(method => method.inputs.filter(({ kind }) => kind === 'geneList').map(input => [method, method.options.entry(input.option)]));
  assert.ok(lists.length >= 2);
  for (const [method, entry] of lists) {
    const matrix = method.options.entry(method.inputs.find(({ kind }) => kind === 'expression').option).label;
    const sentence = `${says([PROTEIN], upperFirst(method.title), `choose a matrix of "prot" (${matrix}) to use`)}.`;
    await assert.rejects(act(`compute.${method.id}`, { [entry.key]: { name: 'S', genes: [PROTEIN] } }), error => {
      assert.equal(plainSentence(error.message), sentence, method.id);
      return error.code === 'genes-of-another-modality';
    }, method.id);
  }
  // Beside genes of the matrix it is left out, and the answer says so.
  const scored = await act('compute.score-genes', { gene_list: { name: 'S', genes: ['CD4', 'LYZ', PROTEIN] }, ctrl_size: 2, n_bins: 2 });
  const [note, ...others] = scored.notes.map(plainSentence).filter(text => text.includes(PROTEIN));
  assert.equal(note, `${says([PROTEIN], 'Gene score', 'choose a matrix of "prot" (Matrix) to use')}.`);
  assert.deepEqual(others, []);
});
