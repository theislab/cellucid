/**
 * Samples, end to end: what sets the donors of a study apart is seen in one
 * run of every cell type, told by a field that is not what a person compares,
 * and taken out of the comparison by one press; what a person knows of the
 * donors and the file does not is put on them from a table; and a gene is
 * compared by donor, a point each, with brackets over the groups that differ.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { emptyAreas } from './helpers/expanded-view.mjs';
import { middleOfMark } from './helpers/shown-plot.mjs';
import { whenActionsDone, whenRecorded } from './helpers/dataset-ready.mjs';
import { study } from '../helpers/samples-study.mjs';

const DATASET = 'analysis-samples';
const ROOT = appUrl('/tests/browser/fixtures/generated-analysis-samples/');

function fixture(more) {
  const { pointCount, genes, columns, donors, types, fields } = study();
  const stored = ({ categories, codes }) => ({ categories: [...categories], codes: Int8Array.from(codes) });
  const ofDonors = labels => { const categories = [...new Set(labels)]; return { categories, codes: donors.codes.map(donor => categories.indexOf(labels[donor])) }; };
  return anndataZarrZip({
    cells: pointCount,
    genes,
    X: Float32Array.from({ length: pointCount * genes.length }, (_, at) => columns[genes[at % genes.length]][Math.floor(at / genes.length)]),
    obs: {
      cell_type: stored({ categories: types.names, codes: types.codes }), donor_id: stored(donors),
      ...Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, field.categories === undefined ? Float32Array.from(field.values) : stored(field)])),
      ...Object.fromEntries(Object.entries(more).map(([name, of]) => [name, stored(ofDonors(donors.categories.map((_, donor) => of(donor))))])),
    },
    obsm: { X_umap: { data: Float32Array.from({ length: pointCount * 2 }, (_, at) => Math.sin(at * 0.37) * 4), columns: 2 } },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Samples fixture' } },
  });
}

/** @param {Record<string, (donor: number) => string>} [more] - Fields of the donors beside the study's: a label each */
async function open(page, more = {}, analysis = 'samples') {
  const bytes = fixture(more);
  const file = `${DATASET}.zarr.zip`;
  const prefix = new URL(ROOT).pathname;
  await page.route(`${ROOT}**`, route => {
    const relative = new URL(route.request().url()).pathname.slice(prefix.length);
    if (relative === file) return fulfillFile(route, bytes);
    if (relative === 'datasets.json') {
      return route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ schema: 2, default: DATASET, datasets: [{ id: DATASET, path: file }] }) });
    }
    return route.fulfill({ status: 404, body: `Unexpected fixture request: ${relative}\n` });
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await page.waitForFunction(() => window._comparisonModule?.state?.pointCount > 0);
  await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
  const header = page.locator(`#analysis-header-${analysis}`);
  await header.scrollIntoViewIfNeeded();
  await header.click();
  const panel = page.locator(`#analysis-panel-${analysis}`);
  await expect(panel).toBeVisible();
  return panel;
}

/** One action, as an agent asks for it. */
const dispatch = (page, type, params) => page.evaluate(async ([name, given]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  await getActions().dispatch(name, given);
}, [type, params]);

test('samples: one run maps the donors by every cell type, another map and color are a choice, and the site that sets them apart is taken out of a comparison by one press', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  const panel = await open(page, { 'sex · center': donor => 'abcdefgh'[donor % 8] });
  const shown = panel.getByLabel('Map shown');
  const color = panel.getByLabel('Field that colors the samples');

  await test.step('its fields are found, and the first map says what sets the donors apart', async () => {
    await expect(panel.locator('select[name="samples"]')).toHaveValue('donor_id');
    await expect(panel.locator('select[name="cellTypes"]')).toHaveValue('cell_type');
    await runForItsResult(panel, 'Run samples');
    await expect(resultLine(panel)).toHaveText(/^12 samples · a field explains \d+%$/);
    await expect(panel.locator('.js-plotly-plot')).toBeVisible();
    await expect(shown).toHaveValue('T cell');
    await expect(color).toHaveValue('site');
  });

  await test.step('a field of too many categories to say anything stays listed with that reason, and cannot be taken, alone or among several', async () => {
    const fields = panel.locator('select[name="fields"]');
    const named = 'sex · center · 8 categories for 12 samples';
    await expect(fields.locator('option', { hasText: named })).toBeDisabled();
    await fields.selectOption({ label: 'Several…' });
    const toggles = panel.getByRole('group', { name: 'Fields' });
    await expect(toggles.getByRole('button', { name: named })).toBeDisabled();
    await expect(toggles.getByRole('button', { pressed: true })).not.toHaveText('sex · center');
    await fields.selectOption({ label: 'Automatic' });
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'false');
  });

  await test.step('another map and another color are drawn from the same result, and Undo takes each back', async () => {
    await shown.selectOption('B cell');
    await expect(resultLine(panel)).toHaveText(/^10 samples · /);
    await color.selectOption('age');
    // Undo takes the last step recorded: the choice is one by now.
    await whenRecorded(page);
    await expect(color).toHaveValue('age');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(color).not.toHaveValue('age');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(shown).toHaveValue('T cell');
    await expect(resultLine(panel)).toHaveAttribute('data-stale', 'false');
  });

  await test.step('the expanded view lists every map, shows one by a press, and gives the files', async () => {
    await panel.getByRole('button', { name: /Expand/ }).click();
    const modal = page.locator('.analysis-modal.open');
    const maps = modal.getByRole('table', { name: 'Maps' });
    await expect(maps.locator('tbody tr')).toHaveCount(3);
    await expect.poll(() => emptyAreas(modal)).toEqual([]);
    await maps.getByRole('button', { name: 'B cell' }).click();
    await expect(shown).toHaveValue('B cell');
    await maps.getByRole('button', { name: 'T cell' }).click();
    await expect(shown).toHaveValue('T cell');
    for (const [name, file] of [[/^CSV/, 'Samples, donor_id, in each cell_type.csv'], ['Explained CSV', 'Samples, donor_id, in each cell_type, explained.csv'], ['Weights CSV', 'Samples, donor_id, in each cell_type, weights.csv']]) {
      const download = page.waitForEvent('download');
      await modal.getByRole('button', { name }).click();
      await expectDownloadNamed(await download, file);
    }
    // Made narrow while it is open, its parts stand under one another: the map keeps its height, and the view scrolls.
    const mapSize = () => modal.locator('.js-plotly-plot').first().evaluate(({ clientWidth: across, _fullLayout: drawn }) => ({ across, drawnFor: drawn.width, high: drawn.yaxis._length }));
    const { width, height } = page.viewportSize();
    const wide = await mapSize();
    await page.setViewportSize({ width: 760, height: 680 });
    await expect.poll(async () => { const { across, drawnFor, high } = await mapSize(); return across < wide.across && drawnFor === across && high >= 180; }).toBe(true);
    await page.setViewportSize({ width, height });
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  });

  await test.step('Adjust for the site opens Differential expression with these donors, and the comparison takes it out', async () => {
    const said = await resultFacts(page, panel);
    expect(said.facts.site).toMatch(/^Explains \d+% of component 1/);
    await said.tip.getByRole('button', { name: 'Adjust for site' }).click();
    const differential = page.locator('#analysis-panel-differential');
    await expect(differential).toBeVisible();
    await expect(differential.locator('select[name="replicates"]')).toHaveValue('donor_id');
    expect(await page.evaluate(() => window._comparisonModule.getUI('differential').getOptions().adjustFor)).toEqual(['site']);
    await page.evaluate(() => window._comparisonModule.getUI('differential').setOptions({
      compare: 'categories', field: 'sex', categoriesA: { mode: 'subset', ids: ['f'] }, categoriesB: { mode: 'subset', ids: ['m'] },
    }));
    await runForItsResult(differential, 'Run differential expression');
    await expect(resultLine(differential)).toHaveText(/^\d+ significant genes? · 6 vs 6 samples$/);
    expect(errors).toEqual([]);
  });
});

test('facts about the donors: rows copied from a spreadsheet become fields Samples lists, what does not fit is said first, and an age in the labels is compared as a number', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  const panel = await open(page, { development_stage: donor => `${40 + 3 * donor}-year-old stage` });
  const dialog = page.locator('#from-table-dialog');
  const found = dialog.locator('#from-table-found');
  const box = (column, donor) => dialog.getByRole('textbox', { name: `${column} of ${donor}`, exact: true });
  const noteOf = name => dialog.locator('th[data-column]').filter({ has: page.locator(`input[aria-label="Add ${name}"]`) }).locator('.from-table-note').first();
  const offered = () => panel.locator('select[name="fields"] option').allTextContents();
  /** `pressed`: a button pressed just before, so what it starts is under way when the file arrives. */
  const drop = (name, content, pressed = null) => page.locator('body').evaluate((element, [file, bytes, button]) => {
    if (button !== null) document.querySelector(button).click();
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([bytes], file));
    element.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, [name, content, pressed]);
  // Five donors as they are, one spelled otherwise, one twice with two ages; D7 to D11 are not in it, and X1 is no donor here.
  const PATIENTS = [
    ['Patient', 'BMI', 'Smoker'], ['D0', '21,5', 'no'], ['D1', '23,0', 'yes'], ['D2', '>40', 'no'], ['D3', '27', 'no'], ['D4', '29', 'yes'], ['d 5', '31', 'yes'], ['D6', '25', 'no'], ['D6', '26', 'no'], ['X1', '22', 'no'],
  ];
  const text = PATIENTS.map(row => row.join('\t')).join('\n');

  await test.step('Samples offers it, and pasted rows are matched to the donors by their names', async () => {
    // Copied elsewhere with the keys, as from a spreadsheet: an event made by a script carries no clipboard in Firefox.
    await page.evaluate(rows => {
      const elsewhere = document.body.appendChild(Object.assign(document.createElement('textarea'), { id: 'copied-elsewhere', value: rows }));
      elsewhere.select();
    }, text);
    await page.keyboard.press('ControlOrMeta+c');
    await page.locator('#copied-elsewhere').evaluate(element => element.remove());
    await panel.getByRole('button', { name: 'Add facts from a table…' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('#from-table-field')).toHaveValue('donor_id');
    await expect(dialog.locator('#from-table-apply')).toBeDisabled();
    await expect(dialog.locator('#from-table-paste')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+v');
    await expect(found).toHaveText('7 of 12 found');
    await expect(dialog.locator('#from-table-by option:checked')).toHaveText('Patient');
    await expect(dialog.locator('#from-table-notes')).toContainText('d 5 for D5');
    await expect(dialog.locator('#from-table-notes')).toContainText('D7, D8, D9, D10, D11');
    await expect(dialog.locator('#from-table-notes')).toContainText('X1');
    await expect(noteOf('BMI')).toHaveText('not added: D6 has 25 and 26');
    await expect(noteOf('Smoker')).toHaveText('7 values');
  });

  await test.step('a name that is another donor is let go, and a value the table leaves open is typed', async () => {
    const spelled = dialog.getByRole('button', { name: 'd 5' });
    await spelled.click();
    await expect(found).toHaveText('6 of 12 found');
    await expect(box('Smoker', 'D5')).toHaveValue('');
    await spelled.click();
    await expect(box('Smoker', 'D5')).toHaveValue('yes');
    await box('BMI', 'D6').fill('26');
    await expect(noteOf('BMI')).toHaveText('6 numbers, none for >40');
    // Enter goes down the column and adds nothing yet.
    await box('BMI', 'D6').press('Enter');
    await expect(box('BMI', 'D7')).toBeFocused();
    await expect(dialog.locator('#from-table-status')).toHaveText('Adds 2 columns. 5 of 12 stay without a value.');
  });

  await test.step('added, they are fields of the cells: a number with nothing for those without one, listed by Samples; one Undo takes both', async () => {
    await dialog.getByRole('button', { name: 'Add 2 columns' }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(offered).toEqual(expect.arrayContaining(['BMI', 'Smoker']));
    await expect(page.locator('#continuous-field option:checked')).toHaveText('BMI');
    expect(await page.evaluate(() => {
      const state = window._cellucidState;
      const fields = Object.fromEntries(state.getFields().map(field => [field.key, field]));
      const cellOf = donor => donor * 40;
      return [0, 2, 5, 6, 9].map(donor => [Number.isNaN(fields.BMI.values[cellOf(donor)]) ? null : fields.BMI.values[cellOf(donor)], fields.Smoker.categories[fields.Smoker.codes[cellOf(donor)]] ?? null]);
    })).toEqual([[21.5, 'no'], [null, 'no'], [31, 'yes'], [26, 'no'], [null, null]]);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await offered()).filter(name => ['BMI', 'Smoker'].includes(name))).toEqual([]);
  });

  await test.step('a table dropped on the page opens there when it names the donors, and is refused as before when it names nothing', async () => {
    await drop('patients.csv', PATIENTS.map(row => row.map(value => `"${value}"`).join(';')).join('\r\n'));
    await expect(dialog).toBeVisible();
    await expect(found).toHaveText('7 of 12 found');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // Its genes g1 and g2 are called as two of the phases.
    await drop('counts.csv', ['gene,a,b', ...Array.from({ length: 6 }, (_, at) => `g${at},${at},${at + 1}`)].join('\n'));
    await expect(page.getByText('None of the columns of "counts.csv" names the donors or other categories of the open dataset, or its cells (such as cell-0). The nearest, gene, shares only 2 names with phase.')).toBeVisible();
    await expect(dialog).toBeHidden();
    // Counts of cells as an English spreadsheet writes them: 1,250 may be 1.25 as well, so the column asks.
    await drop('sorted.csv', ['Patient,Sorted', ...Array.from({ length: 6 }, (_, at) => `D${at},"${at + 1},250"`)].join('\n'));
    await expect(dialog).toBeVisible();
    await expect(noteOf('Sorted')).toHaveText('not added: does 1,250 mean 1250 or 1.25?');
    await expect(dialog.locator('#from-table-apply')).toBeDisabled();
    await dialog.getByRole('combobox', { name: 'What the column holds' }).selectOption({ label: 'Number, decimal point' });
    await expect(noteOf('Sorted')).toContainText('(1,250 is 1250)');
    await expect(dialog.locator('#from-table-apply')).toBeEnabled();
    // The browser says that a dialog closed when it next draws, on a busy page once the next table is in the window: held here until then.
    await dialog.evaluate(element => {
      window.addEventListener('close', event => {
        if (event.target !== element) return;
        event.stopImmediatePropagation();
        window.sayClosed = () => element.dispatchEvent(new Event('close'));
      }, { capture: true, once: true });
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  await test.step('a table with a row for each cell is one of the cells: matched by their names, each column listed with what it holds, one added again in place', async () => {
    // cell-1 has a row for each chain, which agree but for the chain; cell-9999 is not here.
    const clonotypes = (score = 1.5) => ['barcode,chain,score,clone,note', 'cell-1,TRA,0.5,c1,a', 'cell-1,TRB,0.5,c1,b', `cell-0,TRA,${score},c2,c`, 'cell-2,TRB,2,c1,d', 'cell-3,TRB,2,c1,e', 'cell-9999,TRA,9,c9,f'].join('\n');
    const column = name => dialog.locator('tr[data-column]').filter({ has: page.locator(`input[aria-label="Add ${name}"]`) });
    const values = () => page.evaluate(() => Object.fromEntries(window._cellucidState.getFields().filter(({ key }) => ['chain', 'score', 'clone'].includes(key))
      .map(({ key, kind, values: numbers, codes, categories }) => [key, [0, 1, 2, 4].map(cell => (kind === 'category' ? categories[codes[cell]] ?? null : Number.isNaN(numbers[cell]) ? null : numbers[cell]))])));
    await drop('clonotypes.csv', clonotypes());
    await expect(dialog).toBeVisible();
    await expect(found).toHaveText('4 of 480 cells found');
    await page.waitForFunction(() => window.sayClosed !== undefined);
    await page.evaluate(() => window.sayClosed());
    await expect(dialog.locator('#from-table-by option:checked')).toHaveText('barcode');
    await expect(dialog.locator('#from-table-field option:checked')).toHaveText('cell (barcode)');
    await expect(column('chain').locator('.from-table-note')).toHaveText('TRA, TRB; the rows of 1 cell differ');
    await expect(column('chain').locator('.from-table-note')).toHaveAttribute('title', /\(cell-1: TRA, TRB\)$/);
    await expect(column('score').locator('.from-table-note')).toHaveText('0.5 to 2');
    // A label for each cell names it, and is left out until it is asked for.
    await expect(dialog.getByRole('checkbox', { name: 'Add note' })).not.toBeChecked();
    await expect(dialog.locator('#from-table-notes')).toContainText('Not used: 1 row of no open cell');
    await expect(dialog.locator('#from-table-status')).toHaveText('Adds 3 columns. 476 of 480 cells stay without a value.');
    await dialog.getByRole('button', { name: 'Add 3 columns' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#categorical-field option:checked')).toHaveText('chain');
    await expect.poll(values).toEqual({ chain: ['TRA', null, 'TRB', null], score: [1.5, 0.5, 2, null], clone: ['c2', 'c1', 'c1', null] });
    // The same table with another score: its columns take the place of the ones it gave before.
    await drop('clonotypes.csv', clonotypes(7));
    await expect(dialog.getByRole('button', { name: 'Add 3 columns' })).toBeEnabled();
    // One given while they are being added has the window to itself: the end of that work does not close it.
    await drop('doublets.csv', ['barcode,doublet', 'cell-0,0.25', 'cell-1,0.5', 'cell-2,0.75'].join('\n'), '#from-table-apply');
    await expect.poll(async () => (await values()).score).toEqual([7, 0.5, 2, null]);
    await whenActionsDone(page);
    await expect(found).toHaveText('3 of 480 cells found');
    await expect(dialog.getByRole('button', { name: 'Add column' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // Said to be of the donors while it is still being read, it is read as a table of theirs, and back.
    await drop('clonotypes.csv', clonotypes());
    await expect(found).toHaveText('4 of 480 cells found');
    await page.evaluate(() => {
      const { arrayBuffer } = Blob.prototype;
      const held = new Promise(resolve => { window.letReadsGo = resolve; });
      Blob.prototype.arrayBuffer = async function heldArrayBuffer() { await held; return arrayBuffer.call(this); };
    });
    await drop('doublets.csv', ['barcode,doublet', 'cell-0,0.25', 'cell-1,0.5'].join('\n'));
    await dialog.locator('#from-table-field').selectOption('donor_id');
    await page.evaluate(() => window.letReadsGo());
    await expect(found).toHaveText('0 of 12 found');
    await expect(dialog.locator('#from-table-given-name')).toHaveText('doublets.csv: 2 rows');
    await dialog.locator('#from-table-field').selectOption({ label: 'cell (barcode)' });
    await expect(found).toHaveText('2 of 480 cells found');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  await test.step('receptor files of two donors dropped together: each is given to its own, and the cells get their clones, counted in each and never joined between them', async () => {
    const { donors } = study();
    const [first, second] = [0, 1].map(donor => Array.from(donors.codes).flatMap((code, cell) => (code === donor ? [`cell-${cell}`] : [])).slice(0, 4));
    const contigs = rows => ['barcode,is_cell,high_confidence,chain,v_gene,c_gene,productive,cdr3,cdr3_nt,umis', ...rows.map(([cell, chain, word]) => `${cell},true,true,${chain},${chain}V1,${chain}C,true,C${word}F,TGT${word}TTT,5`)].join('\n');
    const pair = (cell, beta) => [[cell, 'TRA', 'AAA'], [cell, 'TRB', beta]];
    const files = [
      // Two cells of a clone, one of its own, one with an alpha chain alone.
      ['one_contigs.csv', contigs([...pair(first[0], 'GGG'), ...pair(first[1], 'GGG'), ...pair(first[2], 'CCC'), [first[3], 'TRA', 'AAA']])],
      // The same receptor in another donor; and two beta chains in one droplet.
      ['two_contigs.csv', contigs([...pair(second[0], 'GGG'), ...pair(second[1], 'CCC'), [second[1], 'TRB', 'TTT']])],
    ];
    await page.locator('body').evaluate((element, given) => {
      const dataTransfer = new DataTransfer();
      for (const [name, text] of given) dataTransfer.items.add(new File([text], name));
      element.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    }, files);
    await expect(found).toHaveText('6 of 480 cells found');
    await expect(dialog.locator('#from-table-given-name')).toHaveText('2 files: 12 rows');
    for (const [at, [name]] of files.entries()) await expect(dialog.getByRole('combobox', { name: `Sample of ${name}` }).locator('option:checked')).toHaveText(donors.categories[at]);
    await expect(dialog.getByRole('combobox', { name: 'Sizes within' })).toHaveValue('donor_id');
    await expect(dialog.locator('#from-table-notes')).toContainText('No clone: 1 cell with the receptors of two cells in one droplet; 1 cell without a beta, delta or heavy chain');
    await expect(dialog.locator('#from-table-notes')).toContainText('No clone is joined between samples, as no field says their donor');
    // The alpha chains are all one here: a column that says the same of every cell is not ticked.
    await dialog.getByRole('button', { name: 'Add 4 columns' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#continuous-field option:checked')).toHaveText('clone_size');
    expect(await page.evaluate(names => {
      const [clone, size] = ['clone', 'clone_size'].map(key => window._cellucidState.getFields().find(field => field.key === key));
      return names.map(name => Number(name.slice('cell-'.length))).map(cell => [clone.categories[clone.codes[cell]] ?? null, Number.isNaN(size.values[cell]) ? null : size.values[cell]]);
    }, [...first, ...second.slice(0, 2)])).toEqual([
      ...[1, 1, 2].map(rank => [`${donors.categories[0]} clone ${rank}`, rank === 1 ? 2 : 1]), [null, null], [`${donors.categories[1]} clone 1`, 1], [null, null],
    ]);
    // What the window said of the cells without a clone stays with the clones.
    await page.locator('#categorical-field').selectOption({ label: 'clone' });
    await expect(page.locator('.legend-cells-note')).toHaveText('No clone: 1 doublet, 1 one chain.');
    // From the files to the answer: the analysis finds the clones and what their sizes are counted within.
    await page.locator('#analysis-header-clones').click();
    const clones = page.locator('#analysis-panel-clones');
    await expect(clones.locator('select[name="clones"]')).toHaveValue('clone');
    await expect(clones.locator('select[name="samples"]')).toHaveValue('donor_id');
    await clones.locator('select[name="groups"]').selectOption('');
    await clones.getByRole('button', { name: 'More options' }).click();
    await clones.getByRole('button', { name: 'Cells', exact: true }).click();
    await clones.locator('input[name="minCells"]').fill('2');
    await clones.locator('input[name="minCells"]').press('Enter');
    await runForItsResult(clones, 'Run clones');
    await expect(resultLine(clones)).toHaveText('1 expanded clone · 1 sample');
    await page.locator('#analysis-header-clones').click();
  });

  await test.step('an age written in the labels is read, chosen and compared across the donors', async () => {
    const header = page.locator('#analysis-header-differential');
    await header.scrollIntoViewIfNeeded();
    await header.click();
    const differential = page.locator('#analysis-panel-differential');
    await differential.locator('select[name="compare"]').selectOption('number');
    await differential.getByRole('button', { name: 'Take it from development_stage…' }).click();
    await expect(box('development_stage (number)', '43-year-old stage')).toHaveValue('43');
    await dialog.getByRole('button', { name: 'Add column' }).click();
    await expect(differential.locator('select[name="number"]')).toHaveValue('development_stage (number)');
    await differential.locator('select[name="replicates"]').selectOption('donor_id');
    await runForItsResult(differential, 'Run differential expression');
    await expect(resultLine(differential)).toHaveText(/ · 12 samples/);
  });
  expect(errors).toEqual([]);
});

test('a gene by donor: the button beside the warning makes a value of each donor, drawn as a point that says whose it is; the file has a row for each', async ({ page }) => {
  const panel = await open(page, {}, 'detailed');
  const { columns, donors, fields, pointCount } = study();
  /** What the plot must show: each donor's mean of the gene, by site. */
  const means = donors.categories.map((donor, code) => {
    const cells = Array.from({ length: pointCount }, (_, cell) => cell).filter(cell => donors.codes[cell] === code);
    return { donor, site: fields.site.categories[fields.site.codes[cells[0]]], cells: cells.length, value: cells.reduce((sum, cell) => sum + columns.g3[cell], 0) / cells.length };
  });
  await dispatch(page, 'analysis.detailed.set', { variable: { type: 'gene_expression', key: 'g3' }, options: { groupBy: 'site' }, plot: 'boxplot' });
  const samples = panel.getByLabel('Samples', { exact: true });
  await expect(samples).toHaveValue('');
  await expect(panel.locator('.boxlayer path.box')).toHaveCount(2);

  await panel.getByRole('button', { name: 'Expand' }).click();
  const view = page.locator('.analysis-modal');
  await view.getByRole('button', { name: 'Use donor_id' }).click();
  const points = view.locator('.boxlayer path.point');
  await expect(points).toHaveCount(means.length);
  await expect(view.getByRole('button', { name: 'Use donor_id' })).toHaveCount(0);
  await expect(view.getByRole('columnheader', { name: 'Samples' })).toBeVisible();
  // On a slow machine a first pass, of some of the cells, is drawn before.
  await expect(resultLine(view)).toHaveAttribute('data-cells-used', 'all');

  await test.step('a point says whose it is, and stands at its mean', async () => {
    const drawn = await view.locator('.js-plotly-plot').first().evaluate(plot => plot.calcdata.flatMap(([box]) => box.pts.map(({ v }) => v)));
    expect(drawn.map(value => value.toFixed(4)).sort()).toEqual(means.map(({ value }) => value.toFixed(4)).sort());
    const at = await middleOfMark(view, '.boxlayer path.point');
    await page.mouse.move(at.x, at.y);
    const words = view.locator('.hoverlayer .hovertext');
    await expect(words).toContainText(/D\d+ · (north|south)/);
    const said = await words.textContent();
    const { site, cells } = means.find(({ donor }) => said.includes(`${donor} ·`));
    expect(said).toContain(site);
    expect(said).toContain(`${cells} cells`);
  });

  await test.step('the file has a row a donor', async () => {
    const [saved] = await Promise.all([page.waitForEvent('download'), view.getByRole('button', { name: 'CSV', exact: true }).click()]);
    const [columnsOfFile, ...rows] = (await readFile(await saved.path(), 'utf8')).trim().split('\n').map(line => line.split(','));
    expect(columnsOfFile.slice(0, 3)).toEqual(['group', 'donor_id', 'cells']);
    expect(rows.map(([site, donor, cells, value]) => [site, donor, Number(cells), Number(value).toFixed(4)]).sort()).toEqual(means.map(({ site, donor, cells, value }) => [site, donor, cells, value.toFixed(4)]).sort());
  });

  // The form has it, a person's own change to take back; its donors are in both cell types, so each is compared with itself.
  await page.keyboard.press('Escape');
  await expect(samples).toHaveValue('donor_id');
  await expect(panel.locator('.boxlayer path.point')).toHaveCount(means.length);
  await panel.getByLabel('Group by', { exact: true }).selectOption('cell_type');
  await panel.getByRole('button', { name: 'Expand' }).click();
  await expect(view.getByText('Paired t-test')).toBeVisible();
  await expect(view.getByText('11 of the 12 samples (donor_id) are in both groups and compared with themselves; the other one is left out.')).toBeVisible();
});

/**
 * Where a drawing of boxes has them and its brackets, in px: each box's middle across, each bracket's two ends, how
 * high it is over the highest mark, and its words.
 */
const placesIn = root => {
  const box = element => element.getBoundingClientRect();
  const marks = [...root.querySelectorAll('.boxlayer path.box, .boxlayer path.point')].map(mark => box(mark).top);
  return {
    boxes: [...root.querySelectorAll('.boxlayer path.box')].map(path => (box(path).left + box(path).right) / 2).sort((a, b) => a - b),
    brackets: [...root.querySelectorAll('.shapelayer path')].map(path => ({ from: box(path).left, to: box(path).right, over: Math.min(...marks) - box(path).bottom })).sort((a, b) => a.from - b.from),
    words: [...root.querySelectorAll('.annotation-text')].map(text => text.textContent),
  };
};

/** Each bracket of a plot of two parts a group stands over the middles of its two boxes, clear of every mark. */
function expectOverItsBoxes({ boxes, brackets }, groups) {
  expect(brackets).toHaveLength(groups);
  expect(boxes).toHaveLength(2 * groups);
  brackets.forEach(({ from, to, over }, group) => {
    expect(Math.abs(from - boxes[2 * group]), `the first end of bracket ${group}`).toBeLessThan(5);
    expect(Math.abs(to - boxes[2 * group + 1]), `the second end of bracket ${group}`).toBeLessThan(5);
    expect(over).toBeGreaterThan(0);
  });
}

test('brackets over a gene by donor: chosen pairs stand over their boxes, say what the table says, follow the legend, and are in the file', async ({ page }) => {
  const panel = await open(page, {}, 'detailed');
  await dispatch(page, 'analysis.detailed.set', { variable: { type: 'gene_expression', key: 'g3' }, options: { groupBy: 'cell_type', splitBy: 'site' }, plot: 'boxplot' });
  await expect(panel.locator('.boxlayer path.box')).toHaveCount(4);
  await panel.getByRole('button', { name: 'Expand' }).click();
  const view = page.locator('.analysis-modal');
  const plot = view.locator('.js-plotly-plot').first();
  const brackets = view.getByLabel('Brackets', { exact: true });

  await test.step('cells have none, and the control says what they need', async () => {
    await expect(brackets).toBeDisabled();
    await expect(brackets).toHaveAttribute('title', /Samples/);
    await dispatch(page, 'analysis.detailed.set', { options: { samples: 'donor_id' } });
    await expect(brackets).toBeEnabled();
  });

  await test.step('a pair is chosen from those the plot has', async () => {
    await brackets.selectOption({ label: 'Chosen pairs' });
    await view.getByRole('button', { name: /^Pairs/ }).click();
    await page.getByRole('checkbox', { name: 'north – south' }).check();
    await page.keyboard.press('Escape');
    await expect(plot.locator('.shapelayer path')).toHaveCount(2);
    // On a slow machine a first pass, of some of the cells, is drawn before.
    await expect(resultLine(view)).toHaveAttribute('data-cells-used', 'all');
    expectOverItsBoxes(await plot.evaluate(placesIn), 2);
    await expect(plot.locator('.gtitle')).toContainText('one value per donor_id');
  });

  await test.step('a bracket says the p-values of the table beside it', async () => {
    const table = view.getByRole('table', { name: 'Test inside each group' });
    const row = table.getByRole('row').nth(1);
    const group = await row.getByRole('rowheader').textContent();
    const [adjusted, p] = (await row.getByRole('cell').allTextContents()).slice(-2);
    const stars = plot.locator('.annotation-text').first();
    await stars.hover();
    const words = plot.locator('.hoverlayer');
    await expect(words).toContainText(group);
    await expect(words).toContainText(`p = ${p}`);
    await expect(words).toContainText(`Corrected: p = ${adjusted.split(' ')[0]}`);
    expect(adjusted.split(' ')[1]).toBe(await stars.textContent());
  });

  await test.step('the file has them over its boxes', async () => {
    const [saved] = await Promise.all([page.waitForEvent('download'), view.getByRole('button', { name: 'SVG', exact: true }).click()]);
    const file = await page.evaluateHandle(text => {
      const host = document.createElement('div');
      host.innerHTML = text;
      document.body.append(host);
      return host;
    }, await readFile(await saved.path(), 'utf8'));
    const inFile = await file.evaluate(placesIn);
    expectOverItsBoxes(inFile, 2);
    expect(inFile.words).toEqual((await plot.evaluate(placesIn)).words);
    expect(await file.evaluate(host => host.textContent)).toContain('one value per donor_id');
    await file.evaluate(host => host.remove());
  });

  await test.step('a part switched off in the legend takes its brackets with it', async () => {
    const south = plot.locator('.legendtoggle').last();
    await south.click();
    await expect(plot.locator('.shapelayer path')).toHaveCount(0);
    await south.click();
    await expect(plot.locator('.shapelayer path')).toHaveCount(2);
    expectOverItsBoxes(await plot.evaluate(placesIn), 2);
  });

  await test.step('the panel is higher by them, and its boxes keep their room', async () => {
    await page.keyboard.press('Escape');
    await expect(panel.locator('.shapelayer path')).toHaveCount(2);
    const drawn = panel.locator('.js-plotly-plot').first();
    expectOverItsBoxes(await drawn.evaluate(placesIn), 2);
    // The strip is the 25 px one row of brackets takes, whatever margins the names came to; the words over the plot end above it.
    const { strip, words, area } = await drawn.evaluate(element => {
      const { _size: size, yaxis } = element._fullLayout;
      return { strip: size.h * (1 - yaxis.domain[1]), words: element.querySelector('.gtitle').getBoundingClientRect().bottom - element.getBoundingClientRect().top, area: size.t };
    });
    expect(Math.abs(strip - 25)).toBeLessThan(1);
    expect(words).toBeLessThanOrEqual(area);
  });
});
