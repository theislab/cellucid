/**
 * A row of the Analysis accordion that is not an analysis.
 *
 * The accordion's rows come from one registry (`analysisRows`,
 * `app/analysis/options/analysis-rows.js`). Given the method families it
 * holds a Compute section whose rows are no analyses: each is drawn by the
 * renderer registered for it (`ComparisonModule.registerRowRenderer`), and
 * is otherwise a row like any other. This walk holds that with a panel made
 * over the page's own state from rows with one family: the row is drawn in
 * its section with its title and its (i) and no window to copy, opens by a
 * click and by the keyboard, one row open at a time whatever its kind, is
 * reported as the person's change, is the open row of the panel's state, and
 * lets go of what it drew when the panel leaves.
 *
 * The page's own accordion (the analyses alone) is held by
 * `analysis-controls-accessibility.spec.mjs`.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=analysis-accordion-rows-ci`;

test('a row that is not an analysis: drawn from the registry, opened by click and keyboard, one row open at a time, filled by its renderer', async ({ page, browserName }) => {
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));

  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await page.waitForFunction(() => window._comparisonModule?.getAnalysisWindowManager?.() != null);

  // The panel under test stands in the Analysis section, in place of the
  // page's own accordion (taken out of the document, so no id is there twice).
  await page.evaluate(async () => {
    const { createComparisonModule } = await import('/assets/js/app/analysis/comparison-module.js');
    const { analysisRows } = await import('/assets/js/app/analysis/options/analysis-rows.js');
    const section = document.getElementById('page-analysis-section');
    section.open = true;
    section.querySelector('.analysis-mode-sections').remove();
    const host = document.createElement('div');
    host.id = 'rows-under-test';
    const content = document.createElement('div');
    content.className = 'accordion-content';
    host.append(content);
    section.querySelector('.accordion-content').append(host);

    const panel = createComparisonModule({
      state: window._comparisonModule.state,
      container: host,
      colorByGene: async () => {},
      rows: analysisRows({
        families: [{ id: 'clustering', title: 'Clustering', tip: 'analysis-quick' }],
        computedTip: 'analysis-detailed',
      }),
    });
    const log = [];
    const rendererOf = id => ({
      mount(container) {
        log.push(`${id}:mount`);
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = `Run ${id}`;
        container.append(button);
      },
      shown(inSight) { log.push(`${id}:${inSight ? 'shown' : 'hidden'}`); },
      unmount() { log.push(`${id}:unmount`); },
    });
    panel.registerRowRenderer('clustering', rendererOf('clustering'));
    panel.registerRowRenderer('computed', rendererOf('computed'));
    const changes = [];
    panel.setChangeRecorder((ui, kind, detail) => changes.push(`${kind}:${detail.mode}`));
    window.rowsUnderTest = { panel, log, changes };
  });

  const host = page.locator('#rows-under-test');
  const header = id => host.locator(`#analysis-header-${id}`);
  const region = id => host.locator(`#analysis-panel-${id}`);
  const log = () => page.evaluate(() => [...window.rowsUnderTest.log]);

  await test.step('the Compute section follows the analyses; its rows have a title and an (i), and no window to copy', async () => {
    await expect(host.locator('.analysis-mode-section .section-title')).toHaveText(['Genes', 'Cells', 'Explore', 'Compute']);
    const rows = await host.locator('.analysis-mode-section').last().locator('.analysis-mode').evaluateAll(items => items.map(item => ({
      id: item.dataset.mode,
      title: item.querySelector('.disclosure-title').textContent,
      about: item.querySelector(':scope > .disclosure-header-row > .info-btn').getAttribute('aria-label'),
      copies: item.querySelectorAll('.analysis-mode-copy-btn').length,
      region: document.getElementById(item.querySelector('.disclosure-header').getAttribute('aria-controls'))?.getAttribute('role') ?? null,
    })));
    expect(rows).toEqual([
      { id: 'clustering', title: 'Clustering', about: 'About clustering', copies: 0, region: 'region' },
      { id: 'computed', title: 'Computed', about: 'About computed', copies: 0, region: 'region' },
    ]);
    // An analysis keeps its window.
    await expect(host.locator('.analysis-mode[data-mode="composition"] .analysis-mode-copy-btn')).toHaveCount(1);
    await expect(region('clustering')).toBeHidden();
    expect(await log(), 'a closed row is not mounted').toEqual([]);
  });

  await test.step('a click opens the row, filled by its renderer; an analysis opened by the keyboard closes it', async () => {
    await header('clustering').scrollIntoViewIfNeeded();
    await header('clustering').click();
    await expect(header('clustering')).toHaveAttribute('aria-expanded', 'true');
    await expect(region('clustering').getByRole('button', { name: 'Run clustering' })).toBeVisible();
    expect(await log()).toEqual(['clustering:mount', 'clustering:shown']);

    await header('composition').focus();
    await page.keyboard.press('Enter');
    await expect(header('composition')).toHaveAttribute('aria-expanded', 'true');
    await expect(header('clustering')).toHaveAttribute('aria-expanded', 'false');
    await expect(region('clustering')).toBeHidden();
    await expect(region('composition')).not.toHaveAttribute('aria-busy', 'true');
    expect(await log()).toEqual(['clustering:mount', 'clustering:shown', 'clustering:hidden']);
  });

  await test.step('Tab walks a row as header, then (i), then the next row; Space opens it again without drawing it twice', async () => {
    await header('clustering').focus();
    await page.keyboard.press(tabKey(browserName));
    await expect(host.locator('.analysis-mode[data-mode="clustering"] > .disclosure-header-row > .info-btn')).toBeFocused();
    await page.keyboard.press(tabKey(browserName));
    await expect(header('computed')).toBeFocused();

    await header('clustering').focus();
    await page.keyboard.press('Space');
    await expect(header('clustering')).toHaveAttribute('aria-expanded', 'true');
    await expect(header('composition')).toHaveAttribute('aria-expanded', 'false');
    await expect(region('clustering').getByRole('button', { name: 'Run clustering' })).toHaveCount(1);
    expect(await log()).toEqual(['clustering:mount', 'clustering:shown', 'clustering:hidden', 'clustering:shown']);
    expect(await host.locator('.analysis-mode .disclosure-header[aria-expanded="true"]').count(), 'one row open at a time').toBe(1);
  });

  await test.step('each opening is reported as the person\'s change, and the row is the open row of the panel\'s state', async () => {
    expect(await page.evaluate(() => [...window.rowsUnderTest.changes])).toEqual([
      'open:clustering', 'open:composition', 'open:clustering',
    ]);
    const state = await page.evaluate(() => {
      const exported = window.rowsUnderTest.panel.exportSessionState();
      return { openMode: exported.openMode, modes: Object.keys(exported.modes) };
    });
    expect(state).toEqual({ openMode: 'clustering', modes: ['composition'] });

    // The state put back with Computed open opens that row, as a click does.
    await page.evaluate(async () => {
      const { panel } = window.rowsUnderTest;
      await panel.importSessionState({ ...panel.exportSessionState(), openMode: 'computed' });
    });
    await expect(header('computed')).toHaveAttribute('aria-expanded', 'true');
    await expect(header('clustering')).toHaveAttribute('aria-expanded', 'false');
    await expect(region('computed').getByRole('button', { name: 'Run computed' })).toBeVisible();
  });

  await test.step('the controls a renderer drew are no part of the page\'s control inventory, and leave with the panel', async () => {
    await expect(region('computed')).toHaveAttribute('data-state-serializer-skip', 'true');
    await page.evaluate(() => window.rowsUnderTest.panel.destroy());
    expect((await log()).slice(-3)).toEqual(['computed:shown', 'clustering:unmount', 'computed:unmount']);
    await expect(region('clustering').locator('button')).toHaveCount(0);
    await expect(region('computed').locator('button')).toHaveCount(0);
  });

  expect(errors).toEqual([]);
});
