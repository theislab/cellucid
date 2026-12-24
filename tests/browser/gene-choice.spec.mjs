/**
 * Every way a gene is chosen in the Gene expression search colors by it or
 * says why not (`app/utils/gene-lookup.js`,
 * `ui/modules/field-selector-gene-expression.js`).
 *
 * Enter colors by a gene id with a dot (`AC058791.1`), a symbol typed in
 * another case, and an Ensembl accession typed with another version than
 * the one listed; a name that is no gene is said, and so is a name the file
 * gives to two genes. Such a name is one gene, the first, wherever it is
 * typed: here, in a dot plot, in a gene list Compute scores, and in the
 * session of them reopened. A name people use for a gene (`CD20`) finds it
 * in each place one is typed, once the library's table of them (the suite's
 * own, `tests/fixtures/library/`) is read, which no gene's own name asks for;
 * what is run and recorded names the gene. What a choice does while
 * the gene names are read, the open cells grow or the gene list is replaced
 * is held by `tests/gene-choice-contract.test.mjs`.
 *
 * Fixture: a synthetic `.zarr.zip` of 2,400 cells and 40 genes with a
 * `counts` layer, served by a stub host.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL, SAMPLE_ORIGIN } from './helpers/origins.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { chooseSessionFile } from './helpers/dataset-loading.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { clickSaveSession } from './helpers/session-buttons.mjs';

test.beforeEach(async ({ page }) => {
  await openSessionSectionsOnLoad(page);
});

const CELLS = 2400;
const NAMED = ['AC058791.1', 'CD3E', 'ENSG00000141510', 'MS4A1', 'ENSG00000168484.12', 'MATR3', 'MATR3'];
const GENES = [...NAMED, ...Array.from({ length: 33 }, (_, g) => `g${g + 7}`)];
/** The names the page shows: the second of the two genes named MATR3 under one of its own. */
const GENES_SHOWN = GENES.map((name, gene) => (GENES.indexOf(name) === gene ? name : `${name}-1`));
const URL_OF_FILE = `${SAMPLE_ORIGIN}/gene-choice/genes.zarr.zip`;

/** X: `cell % 7 + gene`; the counts layer: `100 + cell % 5 + gene`. */
function dataset() {
  const X = new Float32Array(CELLS * GENES.length);
  const counts = new Float32Array(CELLS * GENES.length);
  for (let cell = 0; cell < CELLS; cell++) {
    for (let gene = 0; gene < GENES.length; gene++) {
      X[cell * GENES.length + gene] = (cell % 7) + gene;
      counts[cell * GENES.length + gene] = 100 + (cell % 5) + gene;
    }
  }
  return anndataZarrZip({
    cells: CELLS,
    genes: GENES,
    X,
    layers: { counts },
    obs: { cluster: { categories: ['a', 'b', 'c'], codes: Int8Array.from({ length: CELLS }, (_, i) => i % 3) } },
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, i) => Math.sin(i * 0.37) * 10), columns: 2 } },
  });
}

function collectBrowserErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/** Serve the fixture from a stub host. */
async function serve(page) {
  const bytes = dataset();
  await page.route(URL_OF_FILE, route => fulfillFile(route, bytes));
}

async function open(page, query = '') {
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(URL_OF_FILE)}${query}`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 60_000 }).toBeGreaterThan(0);
  await openCollapsedPanels(page);
}

/** The gene the cells are colored by, with its values read, or null. */
function shownGene(page) {
  return page.evaluate(() => {
    const state = window._cellucidState;
    if (state.activeFieldSource !== 'var') return null;
    const field = state.varData.fields[state.activeVarFieldIndex];
    if (!(field?.values instanceof Float32Array) || field.values.length !== state.pointCount) return null;
    let min = Infinity;
    for (const value of field.values) if (value < min) min = value;
    return { key: field.key, cells: field.values.length, min };
  });
}

async function typeAndEnter(page, text) {
  const search = page.locator('#gene-expression-search');
  await search.click();
  await search.fill(text);
  await search.press('Enter');
}

const geneStatus = page => page.locator('#gene-expression-container [role="status"]');

test('Enter colors by a dotted id, a symbol in any case and an Ensembl accession of another version, and says when a name is no gene', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await serve(page);
  await open(page);
  await expect(page.locator('#gene-expression-search')).toBeEnabled({ timeout: 60_000 });

  for (const [typed, gene] of [
    ['AC058791.1', 'AC058791.1'],
    ['cd3e', 'CD3E'],
    ['ENSG00000141510.17', 'ENSG00000141510'],
    ['ENSG00000168484.3', 'ENSG00000168484.12'],
  ]) {
    await typeAndEnter(page, typed);
    await expect.poll(async () => (await shownGene(page))?.key ?? null, { message: typed }).toBe(gene);
    await expect(page.locator('#gene-expression-search')).toHaveValue(gene);
  }

  await typeAndEnter(page, 'NOTAGENE1');
  await expect(geneStatus(page)).toHaveText('NOTAGENE1 is not a gene in this dataset.');
  await expect(page.locator('#gene-expression-dropdown')).toBeVisible();
  await expect(page.locator('#gene-expression-dropdown .dropdown-no-results')).toContainText('No gene matches');
  // What was shown stays shown.
  expect((await shownGene(page))?.key).toBe('ENSG00000168484.12');

  // A name of two genes is the first of them, said under the box; the list tells them apart.
  const line = page.locator('#gene-expression-container .gene-namesakes');
  await expect(line).toBeHidden();
  await typeAndEnter(page, 'matr3');
  await expect.poll(async () => (await shownGene(page))?.key ?? null).toBe('MATR3');
  await expect(line).toHaveText('1 of 2 genes named MATR3');
  await page.locator('#gene-expression-search').fill('matr3');
  const options = page.locator('#gene-expression-dropdown .dropdown-item');
  await expect(options).toHaveText(['MATR3 1 of 2', 'MATR3-1 2 of 2']);
  await options.nth(1).click();
  await expect.poll(async () => (await shownGene(page))?.key ?? null).toBe('MATR3-1');
  await expect(line).toHaveText('2 of 2 genes named MATR3');
  await expect(line).toHaveAttribute('title', /^MATR3 names 2 genes of this file, shown as MATR3 and MATR3-1\./);
  expect(errors).toEqual([]);
});

test('a name of two genes is the same gene in the gene box, a dot plot, a gene list Compute scores and their session reopened, and each says so', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await serve(page);
  await open(page);
  await expect(page.locator('#gene-expression-search')).toBeEnabled({ timeout: 60_000 });
  const act = (type, params) => page.evaluate(async ([name, asked]) => {
    const { outcome } = await window._cellucidActions.dispatch(name, asked);
    return outcome;
  }, [type, params]);
  const line = page.locator('#gene-expression-container .gene-namesakes');
  const listed = { name: 'Listed', genes: ['CD3E', 'MATR3'] };
  // X is `cell % 7 + gene`: the first MATR3 is gene 5, the second 6, CD3E 1.
  const [first, second] = ['MATR3', 'MATR3-1'].map(name => GENES_SHOWN.indexOf(name));
  const both = { requested: 'MATR3', genes: ['MATR3', 'MATR3-1'] };

  await typeAndEnter(page, 'MATR3');
  await expect.poll(() => shownGene(page)).toEqual({ key: 'MATR3', cells: CELLS, min: first });
  await act('analysis.dotplot.set', { options: { groupBy: 'cluster', geneSets: [listed] }, show: true });
  await act('analysis.run', { analysis: 'dotplot' });
  await act('compute.score-genes', { gene_list: listed, flavor: 'mean', values: 'stored' });

  /** What the page holds of each: the dot plot's genes, the names it says two genes have, and cell 0's score. */
  const held = () => page.evaluate(async () => {
    const drawn = window._comparisonModule.getUI('dotplot')._lastResult;
    const { outcome } = await window._cellucidActions.dispatch('cells.values', { cells: [0], fields: [{ source: 'obs', key: 'Listed' }] });
    return {
      genes: drawn?.data.genes ?? null, shared: drawn?.summary.shared.map(({ requested, genes }) => ({ requested, genes })) ?? null,
      score: outcome.columns[0].values[0],
    };
  });
  const expected = { genes: ['CD3E', 'MATR3'], shared: [both], score: (GENES_SHOWN.indexOf('CD3E') + first) / 2 };
  expect(await held()).toEqual(expected);

  const download = page.waitForEvent('download');
  await clickSaveSession(page);
  const session = testInfo.outputPath('two-genes.cellucid-session');
  await (await download).saveAs(session);

  await open(page);
  expect(await shownGene(page)).toBe(null);
  await chooseSessionFile(page, session);
  await expect.poll(() => shownGene(page), { timeout: 60_000 }).toEqual({ key: 'MATR3', cells: CELLS, min: first });
  await expect(line).toHaveText('1 of 2 genes named MATR3');
  await expect.poll(held).toEqual(expected);
  // Made again on the page that opened it, the plot reads the same gene.
  await act('analysis.run', { analysis: 'dotplot' });
  expect(await held()).toEqual(expected);
  // The other of the two is asked for by the name it is shown under.
  await typeAndEnter(page, 'MATR3-1');
  await expect.poll(() => shownGene(page)).toEqual({ key: 'MATR3-1', cells: CELLS, min: second });
  expect(errors).toEqual([]);
});

test('a gene typed by the name people use for it is found in the gene box, a dot plot\'s list and the list markers keep to, and recorded by its own name', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const asked = [];
  page.on('request', request => { if (request.url().includes('/fixtures/library/')) asked.push(new URL(request.url()).pathname.split('/fixtures/library/')[1]); });
  await serve(page);
  await open(page);
  const search = page.locator('#gene-expression-search');
  await expect(search).toBeEnabled({ timeout: 60_000 });
  await typeAndEnter(page, 'CD3E');
  await expect.poll(async () => (await shownGene(page))?.key ?? null).toBe('CD3E');
  expect(asked).toEqual([]);

  await search.fill('');
  await search.pressSequentially('CD20', { delay: 20 });
  await expect(page.locator('#gene-expression-dropdown .dropdown-item')).toHaveText(['MS4A1 CD20']);
  await search.press('Enter');
  await expect.poll(async () => (await shownGene(page))?.key ?? null).toBe('MS4A1');
  await expect(search).toHaveValue('MS4A1');
  expect(asked).toEqual(['library.json', 'gene-aliases-human/1/gene-aliases-human.tsv.gz']);
  // The name of a gene these data lack says which, and colors by no other.
  await search.click();
  await search.fill('CD8');
  await expect(page.locator('#gene-expression-dropdown .dropdown-no-results')).toContainText('“CD8” is CD8A, which is not in this dataset.');
  await search.press('Escape');

  // The find field says the same: Enter takes the gene that goes by the name, and none where these data lack it.
  await typeAndEnter(page, 'CD3E');
  await expect.poll(async () => (await shownGene(page))?.key ?? null).toBe('CD3E');
  const find = page.locator('#find-field');
  await find.fill('CD8');
  await expect(page.locator('#find-list')).toContainText('“CD8” is CD8A, which is not in this dataset.');
  await find.press('Enter');
  await find.fill('CD20');
  await expect(page.locator('#find-list [role="option"]')).toHaveText([/^MS4A1\s+CD20$/]);
  expect((await shownGene(page))?.key).toBe('CD3E');
  await find.press('Enter');
  await expect.poll(async () => (await shownGene(page))?.key ?? null).toBe('MS4A1');

  await page.locator('#analysis-header-dotplot').click();
  const listed = async list => {
    const box = list.getByRole('combobox', { name: /^Add genes to/ });
    await box.fill('CD20');
    await expect(list.getByRole('listbox').getByRole('option')).toHaveText([/^MS4A1\s*CD20/]);
    await box.fill('CD20, CD3E');
    await box.press('Enter');
    await expect(list.locator('.gene-chip')).toHaveText([/^MS4A1 CD20/, /^CD3E/]);
  };
  await listed(page.locator('#analysis-panel-dotplot .gene-set-editor'));
  await page.locator('#analysis-header-dotplot').click();

  await page.locator('#analysis-header-genesPanel').click();
  const markers = page.locator('#analysis-panel-genesPanel');
  await markers.getByRole('button', { name: 'More options' }).click();
  await markers.getByRole('button', { name: 'Filters', exact: true }).click();
  await markers.getByLabel('Only genes in', { exact: true }).selectOption('list');
  await listed(markers.locator('.gene-set-editor'));

  const recorded = await page.evaluate(async () => {
    const { outcome } = await window._cellucidActions.dispatch('history.get', {});
    return JSON.stringify(outcome);
  });
  expect(recorded).toContain('MS4A1');
  expect(recorded).not.toContain('CD20');
  expect(errors).toEqual([]);
});
