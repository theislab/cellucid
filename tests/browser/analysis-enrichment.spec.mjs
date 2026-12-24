/**
 * Enrichment, walked from a dataset to "these processes are": the form with
 * a set library chosen from its list, Run (Marker genes runs first, and the
 * page comes back to where Run was pressed), the strongest sets of each
 * group, a dot pressed, which opens that set in full with its running score
 * and the genes behind it, the table saved with whose sets they are, a file
 * of the person's own few of whose genes the result has, warned of before it
 * runs, and the same analysis in a window of its own. Each state is held to the
 * interface's rule at the sidebar's narrowest and widest widths
 * (`helpers/walk.mjs`).
 *
 * The library is the suite's own (`tests/fixtures/library/`), its sets of two
 * and three genes. The numbers are held to fgsea's in
 * `analysis-enrichment-engine`; here the engine's own workers must give what
 * one task after another gives in Node, bit for bit.
 */
import { runEnrichment } from '../../assets/js/app/analysis/enrichment/enrichment-run.js';
import { executeOperation } from '../../assets/js/app/analysis/operations/operation-handlers.js';
import { expect, test } from './helpers/test.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { look, lookInWindow } from './helpers/compute-rows.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { emptyAreas } from './helpers/expanded-view.mjs';
import { appUrl } from './helpers/origins.mjs';
import { pressWithoutFocus } from './helpers/press-without-focus.mjs';
import { linesUnderRun, resultFacts, resultLine } from './helpers/result-line.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { notificationsShown } from './helpers/what-pages-said.mjs';

const DATASET = 'analysis-enrichment';
const ROOT = appUrl('/tests/browser/fixtures/generated-analysis-enrichment/');
const GROUPS = ['T cell', 'B cell', 'Fibroblast', 'Platelet'];
const SIZES = [60, 50, 40, 4];
const CELLS = SIZES.reduce((sum, size) => sum + size, 0);
/** The genes each group makes most of; every other gene is a little higher in one group or another. */
const OWN = { 'T cell': ['CD3E', 'NKG7', 'CD8A'], 'B cell': ['MS4A1', 'CD79A'] };
const GENES = ['CD3E', 'NKG7', 'CD8A', 'MS4A1', 'CD79A', 'GAPDH', 'ACTB', ...Array.from({ length: 33 }, (_, gene) => `COL${gene}`)];
/** The plot a person sees: one drawn to take its place is hidden until it does. */
const SHOWN_PLOT = '.js-plotly-plot:not([aria-hidden="true"])';

function fixture() {
  const codes = Int8Array.from(SIZES.flatMap((size, group) => Array.from({ length: size }, () => group)));
  const X = new Float32Array(CELLS * GENES.length);
  codes.forEach((group, cell) => {
    GENES.forEach((gene, at) => {
      const own = OWN[GROUPS[group]]?.includes(gene) === true;
      X[cell * GENES.length + at] = own ? 8 + (cell % 7) : (cell * 7 + at * 5) % 11 < 4 + ((at + group) % 3) ? 1 + ((cell + at) % 3) : 0;
    });
  });
  return anndataZarrZip({
    cells: CELLS, genes: GENES, X, obs: { cell_type: { categories: GROUPS, codes } },
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, i) => Math.sin(i * 0.37) * 4), columns: 2 } },
    uns: { cellucid: { schema: 1, id: DATASET, name: 'Enrichment fixture' } },
  });
}

async function openEnrichment(page) {
  const bytes = fixture();
  const file = `${DATASET}.zarr.zip`;
  await page.route(`${ROOT}**`, route => (new URL(route.request().url()).pathname.endsWith('/datasets.json')
    ? route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify({ schema: 2, default: DATASET, datasets: [{ id: DATASET, path: file }] }) })
    : fulfillFile(route, bytes)));
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await page.waitForFunction(count => window._comparisonModule?.state?.pointCount === count, CELLS);
  await waitForPageAtRest(page);
  await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
  await page.locator('#analysis-header-enrichment').click();
  const panel = page.locator('#analysis-panel-enrichment');
  await expect(panel).toBeVisible();
  return panel;
}

const NUMBERS = ['es', 'nes', 'p', 'log2err', 'adjusted'];

/** What the last run read, and the numbers it gave. */
const resultOf = page => page.evaluate(keys => {
  const { raw } = window._comparisonModule.getUI('enrichment')._lastResult;
  return {
    options: raw.parameters, setStart: Array.from(raw.sets.setStart), setGene: Array.from(raw.sets.setGene),
    values: raw.columns.map(column => Array.from(column.values)), numbers: raw.columns.map(column => Object.fromEntries(keys.map(key => [key, Array.from(column[key])]))),
  };
}, NUMBERS);

/** The same run in Node, one task at a time. */
async function inNode({ options, setStart, setGene, values }) {
  const tables = await runEnrichment({
    columns: values.map(each => ({ values: Float64Array.from(each), state: null })), library: { setStart: Int32Array.from(setStart), setGene: Int32Array.from(setGene) },
    options, compute: async (operation, payload) => executeOperation(operation, payload), atOnce: 1,
  });
  return tables.map(table => Object.fromEntries(NUMBERS.map(key => [key, Array.from(table[key])])));
}

/** What the plot on screen draws: its sets top first, its groups, and each dot's effect as a sign. */
const drawn = page => page.evaluate(() => {
  const { sets, columns, effect } = window._comparisonModule.getUI('enrichment')._viewedResult().data;
  return { sets: sets.map(set => set.name), groups: columns.map(column => column.name), signs: Array.from(effect, Math.sign) };
});

/** Enrichment opened, pressed as in Safari on macOS throughout: the button that opens another analysis hands the focus on without having had it. */
async function beginWalk(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const panel = await openEnrichment(page);
  await pressWithoutFocus(page);
  return {
    panel,
    async expectNoErrors() {
      const failed = (await notificationsShown(page)).filter(notice => notice.states.some(state => state.type === 'error'));
      expect([...errors, ...failed.map(notice => `${notice.title}: ${notice.message}`)]).toEqual([]);
    },
  };
}

/** Choose a file of sets in the form: `press` works its list, `name` is how the form then calls it. */
async function chooseSets(page, panel, name, press) {
  await panel.getByRole('button', { name: /^Gene sets: / }).click();
  await press(page.locator('.popup-menu'));
  await expect(panel.getByRole('button', { name: new RegExp(`^Gene sets: ${name}`) })).toBeVisible();
}

const SIGNALS = ['Signals, human', menu => menu.getByRole('group', { name: 'Human' }).getByText('Signals').click()];

/** The form filled as the first walk fills it, and its result. */
async function runSignals(page, panel) {
  await panel.locator('.analysis-run-row').getByRole('button', { name: 'Open Marker genes' }).click();
  await expect(page.locator('#analysis-panel-genesPanel').getByRole('combobox', { name: 'Group by', exact: true })).toHaveValue('cell_type');
  await page.locator('#analysis-header-enrichment').click();
  await chooseSets(page, panel, ...SIGNALS);
  await page.evaluate(() => window._comparisonModule.getUI('enrichment').setOptions({ minSize: 2 }));
  await runForItsResult(panel, 'Run enrichment');
  await expect(resultLine(panel)).toHaveText('3 sets · 3 groups');
}

test('from marker genes to the sets of genes behind them: the form, and the strongest sets of each group', async ({ page }, testInfo) => {
  const { panel, expectNoErrors } = await beginWalk(page);
  const run = panel.getByRole('button', { name: 'Run enrichment' });

  await test.step('with Marker genes never opened, the form says it comes first and opens it; seen, it runs by itself; the sets are chosen from the library\'s list', async () => {
    const row = panel.locator('.analysis-run-row');
    await expect(row).toContainText('Run Marker genes first');
    await expect(run).toBeDisabled();
    await look(page, testInfo, 'enrichment-empty', 'enrichment');
    await row.getByRole('button', { name: 'Open Marker genes' }).click();
    await expect(page.locator('#analysis-header-genesPanel')).toBeFocused();
    const markers = page.locator('#analysis-panel-genesPanel');
    await expect(markers.getByRole('combobox', { name: 'Group by', exact: true })).toHaveValue('cell_type');
    await page.locator('#analysis-header-enrichment').click();
    // The set the form takes by itself is not in the tests' library: no run can use it, and Run says so until another is chosen.
    await expect(panel.locator('.analysis-run-reason')).toHaveText('Cannot run as set');
    await expect(run).toBeDisabled();
    await chooseSets(page, panel, ...SIGNALS);
    await expect(row).toContainText('Marker genes will run first');
    await expect(run).toBeEnabled();
    // The library's sets have two and three genes.
    await panel.locator('.analysis-more-options > .disclosure-header').click();
    for (const group of await panel.locator('.analysis-options-group > .disclosure-header-row > .disclosure-header').all()) {
      if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
    }
    const least = panel.getByLabel('Min genes in a set', { exact: true });
    // A number the option refuses holds Run, which would take the one before unsaid: it says why, and opens and focuses the box.
    await least.fill('0');
    await least.press('Enter');
    await panel.locator('.analysis-more-options > .disclosure-header').click();
    await expect(least).toBeHidden();
    await expect(row.getByRole('status')).toHaveText('A value needs correcting');
    await expect(row).toContainText('Min genes in a set must be at least 1');
    await run.click();
    await expect(least).toBeFocused();
    await expect(run).not.toHaveAttribute('data-running', 'true');
    await look(page, testInfo, 'enrichment-refused-number', 'enrichment');
    await least.fill('2');
    await least.press('Enter');
    await expect(row).toContainText('Marker genes will run first');
    await look(page, testInfo, 'enrichment-form', 'enrichment');
    await panel.locator('.analysis-more-options > .disclosure-header').click();
  });

  await test.step('Run runs Marker genes first, its own row open throughout, and draws the strongest sets', async () => {
    const opened = await page.evaluateHandle(() => {
      const rows = [];
      new MutationObserver(changes => rows.push(...changes.map(({ target }) => target.id)))
        .observe(document.getElementById('page-analysis-section'), { subtree: true, attributeFilter: ['aria-expanded'] });
      return rows;
    });
    await runForItsResult(panel, 'Run enrichment');
    expect(await opened.evaluate(rows => rows.filter(id => id.startsWith('analysis-header-')))).toEqual([]);
    await expect(resultLine(panel)).toHaveText('3 sets · 3 groups');
    expect(await linesUnderRun(panel)).toEqual(['3 sets · 3 groups']);
    const { sets, groups, signs } = await drawn(page);
    expect(groups).toEqual(['T cell', 'B cell', 'Fibroblast']);
    expect(sets.toSorted()).toEqual(['B_CELL', 'HOUSEKEEPING', 'T_CELL']);
    expect(['T_CELL', 'B_CELL'].map(set => groups.map((_, at) => signs[sets.indexOf(set) * groups.length + at]).slice(0, 2))).toEqual([[1, -1], [-1, 1]]);
    const { numbers, ...read } = await resultOf(page);
    expect(await inNode(read)).toEqual(numbers);
    await look(page, testInfo, 'enrichment-result', 'enrichment');
    const { facts, close } = await resultFacts(page, panel);
    expect(facts['Read from']).toBe('Marker genes of cell_type.');
    expect(facts['Not tested']).toContain('Platelet');
    expect(Object.values(facts).join(' ')).toContain('CC-BY-4.0');
    await close();
  });

  await expectNoErrors();
});

test('an enrichment read further: one set in full, its table, its colors in another theme, and its genes scored as a signature', async ({ page }, testInfo) => {
  const { panel, expectNoErrors } = await beginWalk(page);
  await runSignals(page, panel);

  const modal = page.locator('.analysis-modal.open');
  await test.step('a dot pressed opens its set in its group: the running score, the genes, and all sets again', async () => {
    const plot = panel.locator(SHOWN_PLOT);
    await plot.scrollIntoViewIfNeeded();
    const { sets, groups } = await drawn(page);
    const at = await plot.evaluate((graph, [column, row]) => {
      const { xaxis, yaxis } = graph._fullLayout;
      const box = graph.getBoundingClientRect();
      const { x, y } = graph.data[0]._cellucidPoints;
      const point = row * 3 + column;
      return { x: box.left + xaxis._offset + xaxis.d2p(x[point]), y: box.top + yaxis._offset + yaxis.d2p(y[point]) };
    }, [groups.indexOf('B cell'), sets.indexOf('B_CELL')]);
    await page.mouse.click(at.x, at.y);
    await expect(modal).toBeVisible();
    const curve = modal.locator(`.analysis-modal-plot ${SHOWN_PLOT}`);
    await expect(curve).toContainText('B CELL, B cell');
    // Whose sets they are leaves with the picture.
    await expect(curve).toContainText('CC-BY-4.0');
    const genes = modal.locator('.data-table-under');
    await expect(genes.getByRole('button', { name: 'MS4A1' })).toBeVisible();
    await expect(genes.getByRole('button', { name: 'CD79A' })).toBeVisible();
    await expect.poll(() => emptyAreas(modal)).toEqual([]);
    await look(page, testInfo, 'enrichment-set', 'enrichment', { with: '.analysis-modal' });
    await modal.getByRole('button', { name: 'All sets' }).click();
    await expect(curve).not.toContainText('B CELL, B cell');
    await expect(modal.getByRole('table', { name: 'Gene sets' }).locator('tbody tr')).toHaveCount(3);
  });

  await test.step('the table is saved whole, under whose sets they are', async () => {
    const download = page.waitForEvent('download');
    await modal.getByRole('button', { name: 'CSV' }).click();
    const file = await download;
    await expectDownloadNamed(file, /^Enrichment, .*\.csv$/);
    const lines = (await (await file.createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString('utf8'))).trim().split('\n');
    const credit = lines.filter(line => line.startsWith('#')).join('\n');
    for (const said of ['CC-BY-4.0', 'https://doi.org/10.1000/example', 'Marker genes of cell_type']) expect(credit).toContain(said);
    const table = lines.filter(line => !line.startsWith('#'));
    expect(table).toHaveLength(1 + 3 * 3);
    expect(table[0]).toMatch(/^group,set,.*,genes$/);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  });

  await test.step('the names and the color bar follow the theme a person switches to', async () => {
    const colors = () => page.evaluate(selector => {
      const fill = element => getComputedStyle(element).fill;
      const plot = document.querySelector(`#analysis-panel-enrichment ${selector}`);
      return { tick: fill(plot.querySelector('.cbaxis text')), legend: fill(plot.querySelector('.annotation text')) };
    }, SHOWN_PLOT);
    const light = await colors();
    await page.evaluate(async () => (await import('/assets/js/utils/theme-manager.js')).ThemeManager.setTheme('dark'));
    await expect.poll(async () => (await colors()).legend).not.toBe(light.legend);
    await expect.poll(async () => (await colors()).tick).not.toBe(light.tick);
    await page.evaluate(async () => (await import('/assets/js/utils/theme-manager.js')).ThemeManager.setTheme('light'));
    await expect.poll(colors).toEqual(light);
  });

  await test.step('Score as signature closes the expanded view and opens Gene signature with the set\'s genes', async () => {
    await panel.getByRole('button', { name: /^Expand/ }).click();
    await modal.getByRole('table', { name: 'Gene sets' }).getByRole('button', { name: 'B CELL', exact: true }).click();
    await modal.getByRole('button', { name: 'Score as signature' }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.locator('#analysis-panel-signature')).toBeVisible();
    const { geneSets, groupBy, cells } = await page.evaluate(() => window._comparisonModule.getUI('signature').getOptions());
    expect(geneSets.map(({ name, genes }) => [name, genes.toSorted()])).toEqual([['B CELL', ['CD79A', 'MS4A1']]]);
    expect(groupBy).toBe('cell_type');
    expect(cells, 'the cells Marker genes ran on').toBe('all');
    await page.locator('#analysis-header-enrichment').click();
  });

  await expectNoErrors();
});

test('an enrichment by sets of a person\'s own, and in a window of its own', async ({ page }, testInfo) => {
  const { panel, expectNoErrors } = await beginWalk(page);
  await runSignals(page, panel);

  await test.step('sets of a person\'s own, few of whose genes the result has, are warned of on the Run row before a run', async () => {
    const said = panel.locator('.analysis-run-reason');
    await expect(said).toHaveText('');
    await chooseSets(page, panel, 'mine.gmt', async menu => {
      const picked = page.waitForEvent('filechooser');
      await menu.getByText('Open a GMT file…').click();
      await (await picked).setFiles({ name: 'mine.gmt', mimeType: 'text/plain', buffer: Buffer.from('Mine\t\tCD3E\tNKG7\tGZMB\tPRF1\tGNLY\n') });
    });
    await expect(said).toHaveText('2/5 genes');
    await expect(said).toHaveAttribute('data-tone', 'warning');
    await look(page, testInfo, 'enrichment-few-genes', 'enrichment');
    await chooseSets(page, panel, ...SIGNALS);
    await expect(said).toHaveText('');
  });

  await test.step('in a window of its own it reads the same Marker genes result', async () => {
    const copy = page.locator('.analysis-mode[data-mode="enrichment"] .analysis-mode-copy-btn');
    await copy.evaluate(button => button.scrollIntoView({ block: 'center' }));
    await copy.click();
    const window = page.locator('.analysis-window-panel[data-analysis-mode="enrichment"]');
    // The window has the panel's form; its result is of its own Run.
    await expect(window.locator('.analysis-run-row')).not.toContainText('Marker genes');
    const runs = window.getByRole('button', { name: 'Run enrichment' });
    await runs.click();
    await expect(resultLine(window)).toHaveText('3 sets · 3 groups');
    await expect(runs).not.toHaveAttribute('data-running', 'true');
    await expect(window.locator(SHOWN_PLOT)).toBeVisible();
    await lookInWindow(page, testInfo, 'enrichment-window', 'enrichment');
  });

  await expectNoErrors();
});
