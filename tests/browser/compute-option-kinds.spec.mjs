/**
 * The controls of the option kinds whose value names what the data holds
 * (a matrix, a labeling, a gene column, a result), of a choice the data
 * rules out and of gene families, walked as a person meets them in a
 * Compute row of the Analysis panel, on a method that uses every one
 * (`tests/helpers/compute-example-method.mjs`).
 *
 * - Each such option is one native select: Automatic first, in the words
 *   the context gives of what it reads now, then what the data offers; a
 *   select's `auto` choice says what it resolves to.
 * - A choice the data rules out stays in its control, disabled, its reason
 *   in its label; when the data changes so that it is ruled out, the
 *   control follows (`setContext`), and a value held stays held and is
 *   refused with the same reason when it is run.
 * - Gene families say how many genes of the matrix read each one names,
 *   and follow the matrix chosen.
 * - What the form hands its Run is a record the method's own validation
 *   and its action's parameters accept.
 * - One cell of a category (a root): a field and its category, then a cell
 *   picked on the plot or found by its obs name, said by a state word of a
 *   known length; another category clears the cell, another field keeps it
 *   and takes its category there (refused where it has none); Clear goes
 *   back to the earliest cell. Some categories of a field (terminal states):
 *   found automatically, or categories named one by one. A pseudotime: the
 *   numeric fields, Automatic first.
 * - Every kind `option-schema.js` knows is drawn as a control: a kind added
 *   there with no control fails here, whichever method first uses it.
 *
 * The context stands in for the row's (`app/compute/ui/family-row.js`): its
 * lists are fixed here, since what is shown is the form's rule, not the
 * data's. Every state is held to the interface's rule by `look`
 * (`helpers/compute-rows.mjs`) at the sidebar's narrowest and widest widths.
 */
import { expect, test } from './helpers/test.mjs';
import { look, openRows } from './helpers/compute-rows.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';
import { lookAt } from './helpers/walk.mjs';

/** Draw the example method's form in the Clustering row, with a context the spec can change, and keep each record it hands on. */
const drawForm = page => page.evaluate(async () => {
  const { renderOptionsForm } = await import('/assets/js/app/analysis/ui/components/render-options-form.js');
  const { defineMethod, sharedTipKey } = await import('/assets/js/app/compute/methods/define-method.js');
  const { EXAMPLE_SPEC } = await import('/tests/helpers/compute-example-method.mjs');
  const { optionParamSchema } = await import('/assets/js/app/actions/definitions/analysis.js');
  const { schemaProblem } = await import('/assets/js/app/actions/schema.js');

  const families = record => (record.matrix === 'raw' ? { mt: 15, ribo: 1234 } : { mt: 13, ribo: 0 });
  // The example's own options with tips the app has, a segmented choice and a family the data can rule out.
  const method = defineMethod({
    ...EXAMPLE_SPEC,
    options: [
      ...EXAMPLE_SPEC.options.map(option => {
        const tip = sharedTipKey('cells');
        if (option.key !== 'qc_vars') return { ...option, tip };
        const choices = option.choices.map(choice => (choice.value === 'ribo'
          ? { ...choice, unusable: (context, record) => (context.familyCounts({ key: 'qc_vars' }, record).ribo === 0 ? 'no gene name matches' : null) }
          : choice));
        return { ...option, tip, choices };
      }),
      {
        key: 'values', kind: 'segmented', label: 'Values', default: 'log', scanpy: null, tip: sharedTipKey('cells'),
        choices: [{ value: 'log', label: 'Log' }, { value: 'pearson', label: 'Pearson', unusable: context => (context.holdsCounts ? null : 'needs counts') }],
        help: 'The values it reads: log-normalized, or Pearson residuals of the counts.',
      },
    ],
  });
  const base = {
    holdsCounts: true,
    cellsChoices: () => ({ pages: [], fields: ['cell_type'] }),
    categoriesOf: () => [],
    matrixChoices: () => ({
      automatic: 'Automatic: layers[\'counts\']',
      choices: [{ value: 'X', label: 'X' }, { value: 'layer:counts', label: 'layers[\'counts\']' }, { value: 'raw', label: 'raw.X' }],
    }),
    labelingChoices: () => ({ automatic: 'Automatic: sample', choices: [{ value: 'sample', label: 'sample' }, { value: 'cell_type', label: 'cell_type' }] }),
    genesChoices: (entry, record) => ({
      automatic: 'Automatic: highly_variable',
      choices: record.matrix === 'raw'
        ? [{ value: 'highly_variable', label: 'highly_variable' }]
        : [{ value: 'highly_variable', label: 'highly_variable' }, { value: 'hv_mine', label: 'hv_mine' }],
    }),
    resultChoices: () => ({
      automatic: 'Automatic: computes one',
      choices: [{ value: 'obs/leiden', label: 'obs/leiden' }, { value: 'obs/leiden_3', label: 'obs/leiden_3', unusable: 'not made yet' }],
    }),
    familyCounts: (entry, record) => (entry.key === 'qc_vars' ? families(record) : null),
    matrixRefusal: value => (['X', 'raw', 'layer:counts'].includes(value) ? null : 'no such matrix'),
    labelingRefusal: key => (['sample', 'cell_type'].includes(key) ? null : 'no such field'),
    genesRefusal: key => (['highly_variable', 'hv_mine'].includes(key) ? null : 'no such gene column'),
    resultRefusal: name => (name === 'obs/leiden' ? null : name === 'obs/leiden_3' ? 'not made yet' : 'no such result'),
  };
  const contextOf = holdsCounts => ({ ...base, holdsCounts, resolvedChoice: entry => (entry.key === 'flavor' ? (holdsCounts ? 'plain' : 'stored') : null) });
  let context = contextOf(true);
  const host = document.createElement('div');
  host.className = 'compute-family';
  host.dataset.family = 'option-kinds';
  document.querySelector('#analysis-panel-clustering').append(host);
  const form = renderOptionsForm({ schema: method.options, value: method.options.defaults(), context, onChange: record => { window.__record = record; } });
  host.append(form.root);
  window.__optionKinds = {
    form,
    setHoldsCounts(holds) {
      context = contextOf(holds);
      form.setContext(context);
    },
    // What a dispatch checks first: each parameter against its action schema, then the method's own options.
    dispatchProblems(record) {
      const problems = method.options.entries.map(entry => schemaProblem(optionParamSchema(entry, { labelled: false }), record[entry.key], entry.key)).filter(problem => problem !== null);
      return [...problems, ...method.options.validate(record, context).errors];
    },
  };
});

const record = page => page.evaluate(() => window.__optionKinds.form.getValue());
const dispatchProblems = (page, value) => page.evaluate(given => window.__optionKinds.dispatchProblems(given), value);
const optionTexts = select => select.locator('option').evaluateAll(options => options.map(option => [option.value, option.textContent, option.disabled]));

test('the controls of a matrix, a labeling, a gene column and a result offer what the data holds, say what Automatic reads, rule out what the data rules out, and hand Run a record its action accepts', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const { header } = await openRows(page, 'compute-option-kinds');
  await header('clustering').click();
  await drawForm(page);
  const form = page.locator('.compute-family[data-family="option-kinds"]');
  const at = { at: '.compute-family[data-family="option-kinds"]' };

  // Each kind is one labelled select, Automatic first in the context's words; a flavour's Automatic says what it takes.
  const groups = form.getByRole('combobox', { name: 'Per sample', exact: true });
  const genes = form.getByRole('combobox', { name: 'Genes', exact: true });
  const clusters = form.getByRole('combobox', { name: 'Clusters', exact: true });
  const flavor = form.getByRole('combobox', { name: 'Flavor', exact: true });
  expect(await optionTexts(groups)).toEqual([['', 'Automatic: sample', false], ['sample', 'sample', false], ['cell_type', 'cell_type', false]]);
  expect(await optionTexts(genes)).toEqual([['', 'Automatic: highly_variable', false], ['highly_variable', 'highly_variable', false], ['hv_mine', 'hv_mine', false]]);
  expect(await optionTexts(clusters)).toEqual([['', 'Automatic: computes one', false], ['obs/leiden', 'obs/leiden', false], ['obs/leiden_3', 'obs/leiden_3 · not made yet', true]]);
  await expect(flavor.locator('option').first()).toHaveText('Automatic: Plain');
  for (const select of [groups, genes, clusters]) await expect(select).toHaveValue('');

  // Gene families count the genes of the matrix read; one that names none cannot be turned on, and says why.
  const mito = form.getByRole('button', { name: 'Mitochondrial (13)' });
  const ribo = form.getByRole('button', { name: 'Ribosomal (0)' });
  await expect(mito).toHaveAttribute('aria-pressed', 'true');
  await expect(ribo).toBeDisabled();
  await expect(ribo).toHaveAttribute('title', 'no gene name matches');
  await look(page, testInfo, 'option-kinds-drawn', 'clustering', at);

  // A person chooses: the record holds the keys chosen, and Automatic is null again.
  await groups.selectOption('cell_type');
  await genes.selectOption('hv_mine');
  await clusters.selectOption('obs/leiden');
  expect(await record(page)).toMatchObject({ groupby: 'cell_type', mask: 'hv_mine', metrics: 'obs/leiden' });
  await groups.selectOption('');
  expect((await record(page)).groupby).toBeNull();

  // The matrix, under More options: the gene columns and the families follow it, and a column it lacks is held, marked missing.
  await form.getByRole('button', { name: /^More options/ }).click();
  const matrix = form.getByRole('combobox', { name: 'Matrix', exact: true });
  expect(await optionTexts(matrix)).toEqual([['', 'Automatic: layers[\'counts\']', false], ['X', 'X', false], ['layer:counts', 'layers[\'counts\']', false], ['raw', 'raw.X', false]]);
  await matrix.selectOption('raw');
  expect(await optionTexts(genes)).toEqual([['', 'Automatic: highly_variable', false], ['highly_variable', 'highly_variable', false], ['hv_mine', 'hv_mine (missing)', false]]);
  await expect(genes).toHaveValue('hv_mine');
  await expect(genes).toHaveAttribute('aria-invalid', 'true');
  await form.getByRole('button', { name: 'Ribosomal (1,234)' }).click();
  await expect(form.getByRole('button', { name: 'Ribosomal (1,234)' })).toHaveAttribute('aria-pressed', 'true');
  await genes.selectOption('highly_variable');
  await expect(genes).not.toHaveAttribute('aria-invalid', 'true');
  await look(page, testInfo, 'option-kinds-raw', 'clustering', at);

  const chosen = await record(page);
  expect(chosen).toMatchObject({ matrix: 'raw', groupby: null, mask: 'highly_variable', metrics: 'obs/leiden', qc_vars: ['mt', 'ribo'], flavor: 'auto', values: 'log' });
  expect(await dispatchProblems(page, chosen)).toEqual([]);

  // The data changes so that counts are not read: the flavour and the values that need them are ruled out, Automatic says what it takes now.
  await flavor.selectOption('paper');
  await form.getByRole('button', { name: 'Pearson' }).click();
  await page.evaluate(() => window.__optionKinds.setHoldsCounts(false));
  expect(await optionTexts(flavor)).toEqual([['auto', 'Automatic: As stored', false], ['plain', 'Plain', false], ['paper', 'As the paper · needs counts', true], ['stored', 'As stored', false]]);
  await expect(flavor).toHaveValue('paper');
  const pearson = form.getByRole('button', { name: 'Pearson · needs counts' });
  await expect(pearson).toHaveAttribute('aria-pressed', 'true');
  await expect(pearson).toBeEnabled();
  await expect(form.getByRole('button', { name: 'Log', exact: true })).toBeEnabled();
  await look(page, testInfo, 'option-kinds-not-counts', 'clustering', at);
  // Held, they are refused with the reason the controls show.
  const held = await record(page);
  expect(await dispatchProblems(page, held)).toEqual(['Flavor: needs counts', 'Values: needs counts']);
  await flavor.selectOption('auto');
  await form.getByRole('button', { name: 'Log', exact: true }).click();
  await expect(form.getByRole('button', { name: 'Pearson · needs counts' })).toBeDisabled();
  expect(await dispatchProblems(page, await record(page))).toEqual([]);
});

test('every option kind the schema knows is drawn as a control a person can reach', async ({ page }) => {
  await openPlotHarness(page);
  const drawn = await page.evaluate(async () => {
    const { OPTION_KINDS, defineOptions } = await import('/assets/js/app/analysis/options/option-schema.js');
    const { DATA_CHOICES, renderOptionsForm } = await import('/assets/js/app/analysis/ui/components/render-options-form.js');
    const two = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
    // What an entry of each kind needs beside its kind; a kind naming what the data holds is null, left to the data.
    const parts = {
      select: { choices: two, default: 'a' }, segmented: { choices: two, default: 'a' }, flags: { choices: two, default: [] },
      number: { default: 1 }, boolean: { default: false }, text: { default: '' }, groups: { default: { mode: 'all' } },
      'gene-sets': { default: [] }, variable: { types: ['continuous_obs'], default: null }, cells: { default: 'all' },
      labeling: { automatic: 'sample', default: null },
    };
    const schema = defineOptions({
      id: 'every-kind', groups: [],
      options: OPTION_KINDS.map(kind => ({ key: kind, kind, label: `Of kind ${kind}`, tip: 'compute-cells', group: 'essentials', default: null, ...parts[kind] })),
    });
    // The context each kind asks: a kind whose call is missing here throws, naming it, and fails the test.
    const context = {
      groupsFor: () => [], minCellsFor: () => 0, getGenes: () => [], getMarkerSets: () => [], getNotebookSets: () => [],
      cellsChoices: () => ({ pages: [], fields: [] }), categoriesOf: () => [],
      labelingCategories: () => [], defaultCategoricalField: () => null,
      cellOf: () => ({ open: false, categoryIn: () => null }), cellName: async () => null, cellsNamed: async () => [],
      pickCell: () => ({ cancel() {} }), pickCellUnavailable: () => null,
      createVariableControl: () => { const root = document.createElement('div'); root.append(document.createElement('select')); return { root, set() {} }; },
      ...Object.fromEntries(Object.values(DATA_CHOICES).map(call => [call, () => ({ automatic: 'Automatic', choices: [] })])),
    };
    const form = renderOptionsForm({ schema, value: schema.defaults(), context });
    document.querySelector('#plot-host').append(form.root);
    return Object.fromEntries(OPTION_KINDS.map(kind => {
      const block = form.root.querySelector(`[data-option="${kind}"]`);
      return [kind, block === null ? 'no block' : block.querySelector('select, input, button, textarea') === null ? 'no control' : 'drawn'];
    }));
  });
  expect(Object.entries(drawn).filter(([, how]) => how !== 'drawn')).toEqual([]);
});

/**
 * Draw the example trajectory method's form (a root, terminal states, a pseudotime) in the Clustering row, with a
 * context standing in for the row's: the fields `cell_type` (cell i is in T cells, B cells or Monocytes by i mod 3)
 * and `sample` (s1 or s2 by i mod 2; cell 5 has none); cells 0 to 299 open; each named cell<i>, and two cells, 7
 * and 40, named `twin`. A pick waits for the spec to click a cell (`window.__trajectory.click(original)`).
 */
const drawTrajectoryForm = page => page.evaluate(async () => {
  const { renderOptionsForm } = await import('/assets/js/app/analysis/ui/components/render-options-form.js');
  const { defineMethod, sharedTipKey } = await import('/assets/js/app/compute/methods/define-method.js');
  const { EXAMPLE_TRAJECTORY_SPEC } = await import('/tests/helpers/compute-example-method.mjs');
  const { optionParamSchema } = await import('/assets/js/app/actions/definitions/analysis.js');
  const { schemaProblem } = await import('/assets/js/app/actions/schema.js');
  const method = defineMethod({ ...EXAMPLE_TRAJECTORY_SPEC, options: EXAMPLE_TRAJECTORY_SPEC.options.map(option => ({ ...option, tip: sharedTipKey('cells') })) });
  const CATEGORIES = {
    cell_type: original => ['T cells', 'B cells', 'Monocytes'][original % 3],
    sample: original => (original === 5 ? null : `s${(original % 2) + 1}`),
  };
  const groups = field => (field === 'cell_type' ? ['T cells', 'B cells', 'Monocytes'] : ['s1', 's2']).map((id, at) => ({ id, name: id, count: 100, color: ['#1f77b4', '#ff7f0e', '#2ca02c'][at] }));
  const heard = { picks: 0, pick: null };
  const context = {
    cellsChoices: () => ({ pages: [], fields: ['cell_type', 'sample'] }),
    categoriesOf: groups,
    labelingChoices: () => ({ automatic: 'Automatic: none', choices: [{ value: 'cell_type', label: 'cell_type' }, { value: 'sample', label: 'sample' }] }),
    labelingCategories: groups,
    defaultCategoricalField: () => 'cell_type',
    cellOf: original => ({ open: original < 300, categoryIn: field => CATEGORIES[field](original) }),
    cellName: async original => (original === 7 || original === 40 ? 'twin' : `cell${original}`),
    cellsNamed: async name => (name === 'twin' ? [7, 40] : /^cell\d+$/.test(name) && Number(name.slice(4)) < 300 ? [Number(name.slice(4))] : []),
    pickCell: request => {
      heard.picks += 1;
      heard.pick = request;
      request.announce(`${request.label}: click a cell in any view. Escape cancels.`);
      return { cancel: () => { heard.pick = null; request.onEnded('cancelled'); } };
    },
    pickCellUnavailable: () => null,
    pseudotimeChoices: () => ({ automatic: 'Automatic: dpt_pseudotime', choices: [{ value: 'dpt_pseudotime', label: 'dpt_pseudotime', group: 'Computed' }, { value: 'latent_time', label: 'latent_time' }] }),
    matrixChoices: () => ({ automatic: 'Automatic: X', choices: [{ value: 'X', label: 'X' }] }),
    genesChoices: () => ({ automatic: 'Automatic: every gene', choices: [] }),
    resultChoices: () => ({ automatic: 'Automatic: computes one', choices: [] }),
    familyCounts: () => null,
  };
  const host = document.createElement('div');
  host.className = 'compute-family';
  host.dataset.family = 'trajectory-kinds';
  document.querySelector('#analysis-panel-clustering').append(host);
  const form = renderOptionsForm({ schema: method.options, value: method.options.defaults(), context, onChange: () => {} });
  host.append(form.root);
  window.__trajectory = {
    form,
    heard,
    // A click on cell `original` while a pick is armed: offered to the form, which takes it or says why not.
    click(original) {
      const request = heard.pick;
      const refusal = request.accept(original);
      if (refusal !== null) {
        request.announce(refusal);
        return refusal;
      }
      heard.pick = null;
      request.onPicked({ original, viewId: 'live' });
      request.onEnded('picked');
      return null;
    },
    dispatchProblems(record) {
      const problems = method.options.entries.map(entry => schemaProblem(optionParamSchema(entry, { labelled: false }), record[entry.key], entry.key)).filter(problem => problem !== null);
      return [...problems, ...method.options.validate(record, context).errors];
    },
  };
});

test('a root is a category\'s earliest cell, a cell picked on the plot or one found by its name; terminal states are found or named; a pseudotime is a numeric field', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const { header } = await openRows(page, 'compute-option-kinds-trajectory');
  await header('clustering').click();
  await drawTrajectoryForm(page);
  const form = page.locator('.compute-family[data-family="trajectory-kinds"]');
  const root = form.locator('[data-option="root"]');
  const value = async key => (await page.evaluate(() => window.__trajectory.form.getValue()))[key];
  const field = root.getByRole('combobox', { name: 'Root: field' });
  const category = root.getByRole('combobox', { name: 'Root: category' });
  const pick = root.getByRole('button', { name: 'Pick on the plot' });
  const state = root.locator('.options-cell-state');
  const live = root.locator('[aria-live="polite"]');
  const now = root.locator('.options-cell-now');
  const lookRoot = name => lookAt(page, testInfo, name, {
    subject: '#page-analysis-section .analysis-mode[data-mode="clustering"]', part: '.compute-family[data-family="trajectory-kinds"]',
    oneLine: '.options-cell-state, .compute-family .field-label', oneRow: '.options-cell-pickers, .options-cell-actions, .options-cell-name', controls: 'button, select, input',
  });

  await test.step('nothing chosen: the field the view is colored by, its categories to choose from; Run would be refused', async () => {
    expect(await value('root')).toBeNull();
    await expect(field).toHaveValue('cell_type');
    expect(await category.locator('option').evaluateAll(options => options.map(option => [option.value, option.textContent, option.disabled])))
      .toEqual([['', 'Choose…', true], ['T cells', 'T cells', false], ['B cells', 'B cells', false], ['Monocytes', 'Monocytes', false]]);
    await expect(state).toHaveText('');
    const problems = await page.evaluate(record => window.__trajectory.dispatchProblems(record), await page.evaluate(() => window.__trajectory.form.getValue()));
    expect(problems.some(problem => problem.startsWith('Root is needed'))).toBe(true);
    await lookRoot('trajectory-root-unchosen');
  });

  await test.step('a category: its earliest cell', async () => {
    await category.selectOption('B cells');
    expect(await value('root')).toEqual({ field: 'cell_type', category: 'B cells', cell: null });
    await expect(state).toHaveText('Earliest cell');
    await expect(now).toHaveText('Root: the earliest cell of B cells (cell_type), found when it runs.');
    await expect(root.getByRole('button', { name: 'Root: back to the earliest cell' })).toBeHidden();
  });

  await test.step('a pick: armed and disarmed by its button; a cell clicked is taken with its category', async () => {
    await pick.click();
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    await expect(state).toHaveText('Click a cell · Esc');
    await expect(live).toHaveText('Root: click a cell in any view. Escape cancels.');
    await pick.click();
    await expect(pick).toHaveAttribute('aria-pressed', 'false');
    expect(await value('root')).toEqual({ field: 'cell_type', category: 'B cells', cell: null });
    await pick.click();
    expect(await page.evaluate(() => window.__trajectory.click(300))).toBe('Root: cell 300 is not open.');
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.__trajectory.click(5))).toBeNull();
    expect(await value('root')).toEqual({ field: 'cell_type', category: 'Monocytes', cell: 5 });
    await expect(pick).toHaveAttribute('aria-pressed', 'false');
    await expect(state).toHaveText('Picked cell');
    await expect(live).toHaveText('Root: a cell of Monocytes (cell_type).');
    await expect(now).toHaveText('Root: cell 5 (cell5), of Monocytes (cell_type), picked on the plot.');
    await lookRoot('trajectory-root-picked');
  });

  await test.step('another field keeps the cell and takes its category there; a field it has none in is refused', async () => {
    await field.selectOption('sample');
    await expect(field).toHaveValue('cell_type');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(await value('root')).toEqual({ field: 'cell_type', category: 'Monocytes', cell: 5 });
    await pick.click();
    await page.evaluate(() => window.__trajectory.click(4));
    await field.selectOption('sample');
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
    expect(await value('root')).toEqual({ field: 'sample', category: 's1', cell: 4 });
    await expect(state).toHaveText('Picked cell');
  });

  await test.step('another category clears the cell; Clear goes back to the earliest cell', async () => {
    await root.getByRole('button', { name: 'Root: back to the earliest cell' }).click();
    expect(await value('root')).toEqual({ field: 'sample', category: 's1', cell: null });
    await expect(state).toHaveText('Earliest cell');
    await pick.click();
    await page.evaluate(() => window.__trajectory.click(8));
    expect(await value('root')).toEqual({ field: 'sample', category: 's1', cell: 8 });
    await category.selectOption('s2');
    expect(await value('root')).toEqual({ field: 'sample', category: 's2', cell: null });
  });

  await test.step('by name: a name no open cell has is refused; one two cells share takes the first, and says so', async () => {
    const byName = root.getByRole('button', { name: 'By name' });
    await byName.click();
    // The name line takes the buttons' place, its box ready to type in.
    const input = root.getByRole('textbox', { name: 'Root: cell name' });
    await expect(input).toBeFocused();
    await expect(byName).toBeHidden();
    await input.fill('nobody');
    await input.press('Enter');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toHaveAttribute('title', 'Root: no open cell is named nobody.');
    expect(await value('root')).toEqual({ field: 'sample', category: 's2', cell: null });
    await lookRoot('trajectory-root-by-name');
    await input.fill('twin');
    await root.getByRole('button', { name: 'Find' }).click();
    expect(await value('root')).toEqual({ field: 'sample', category: 's2', cell: 7 });
    await expect(state).toHaveText('Named cell');
    await expect(byName).toBeFocused();
    await expect(byName).toHaveAttribute('aria-expanded', 'false');
    await expect(now).toHaveText('Root: cell 7 (twin), of s2 (sample), found by its name. 2 open cells are named twin; the first is taken.');
    // Escape closes the name line and changes nothing.
    await byName.click();
    await input.fill('cell9');
    await input.press('Escape');
    await expect(input).toBeHidden();
    expect(await value('root')).toEqual({ field: 'sample', category: 's2', cell: 7 });
  });

  await test.step('terminal states: found automatically, or categories named one by one (the root\'s field first)', async () => {
    const which = form.getByRole('combobox', { name: 'Terminal states', exact: true });
    expect(await which.locator('option').evaluateAll(options => options.map(option => option.textContent))).toEqual(['Found automatically', 'Categories of…']);
    await expect(which).toHaveValue('found');
    await which.selectOption('categories');
    const states = form.locator('[data-option="terminal_states"]');
    await expect(states.getByRole('combobox', { name: 'Terminal states: field' })).toHaveValue('sample');
    expect(await value('terminal_states')).toBeNull();
    await states.locator('.group-picker-toggle').click();
    const s1 = page.getByRole('checkbox', { name: /^s1/ });
    await s1.check();
    expect(await value('terminal_states')).toEqual({ field: 'sample', categories: ['s1'] });
    await page.getByRole('checkbox', { name: /^s2/ }).check();
    expect(await value('terminal_states')).toEqual({ field: 'sample', categories: ['s1', 's2'] });
    await s1.uncheck();
    await page.getByRole('checkbox', { name: /^s2/ }).uncheck();
    expect(await value('terminal_states')).toBeNull();
    await page.keyboard.press('Escape');
    // None named: the field stays open, waiting for one.
    await expect(which).toHaveValue('categories');
    await which.selectOption('found');
    await expect(states.locator('.options-categories')).toBeHidden();
    expect(await value('terminal_states')).toBeNull();
  });

  await test.step('a pseudotime: Automatic first, then the numeric fields, the computed ones under their heading', async () => {
    const time = form.getByRole('combobox', { name: 'Pseudotime', exact: true });
    expect(await optionTexts(time)).toEqual([['', 'Automatic: dpt_pseudotime', false], ['latent_time', 'latent_time', false], ['dpt_pseudotime', 'dpt_pseudotime', false]]);
    // The option is the column's name alone, which the select shows whole: where it is from is its heading.
    expect(await time.locator('optgroup').evaluateAll(groups => groups.map(group => [group.label, [...group.children].map(option => option.value)]))).toEqual([['Computed', ['dpt_pseudotime']]]);
    await time.selectOption('dpt_pseudotime');
    expect(await value('pseudotime')).toBe('dpt_pseudotime');
    await time.selectOption('latent_time');
    expect(await value('pseudotime')).toBe('latent_time');
  });

  await test.step('what the form hands its Run is a record the action and the method accept', async () => {
    const record = await page.evaluate(() => window.__trajectory.form.getValue());
    expect(await page.evaluate(given => window.__trajectory.dispatchProblems(given), record)).toEqual([]);
  });
});
