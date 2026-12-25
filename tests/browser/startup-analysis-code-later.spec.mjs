/**
 * The analysis code is asked for once the first view stands and never holds
 * startup (`app/main.js`): with the code held back, startup reaches `ready`,
 * the dataset's history starts, a person colors, highlights and filters, and
 * the Analysis panel says its tools are loading; once the code arrives the
 * panel is usable, and its arrival changes nothing the history holds. So does
 * the engine of Compute (`app/compute/engine.js`): with it held back a form stands, a run asked for
 * waits and one stopped meanwhile never starts; once it is here the form says
 * its price and the run that waited lands its result, one step.
 */
import { expect, test } from './helpers/test.mjs';

import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { ROWS_FIXTURE, expectPriced, headStep, openRows } from './helpers/compute-rows.mjs';
import { idle, openRow, resultsOf } from './helpers/compute-workflow.mjs';
import { expectStarted } from './helpers/start.mjs';
import { takeSteps, waitForHistory } from './helpers/state-history.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`;
const ANALYSIS_CODE = '**/assets/js/app/analysis/comparison-module.js?v=*';
const ENGINE_CODE = '**/assets/js/app/compute/engine.js?v=*';
const CELL_TYPE = { source: 'obs', key: 'cell_type' };

/** The state fingerprint of every domain (`state/domains/fingerprint.js`). */
function fingerprint(page) {
  return page.evaluate(async () => {
    const { getStateDomains } = await import('/assets/js/app/actions/index.js');
    const { stateFingerprint } = await import('/assets/js/app/state/domains/fingerprint.js');
    return stateFingerprint(getStateDomains());
  });
}

function differing(page, a, b) {
  return page.evaluate(async ([before, after]) => {
    const { differingDomains } = await import('/assets/js/app/state/domains/fingerprint.js');
    return differingDomains(before, after);
  }, [a, b]);
}

test('startup is ready, and the page usable, while the analysis code is still loading', async ({ page }) => {
  const held = [];
  let seen;
  const requested = new Promise(resolve => { seen = resolve; });
  await page.route(ANALYSIS_CODE, route => {
    held.push(route);
    seen();
  });
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await requested;

  expect(await page.locator('html').getAttribute('data-startup-phase'), 'asked for once the first view stands').toBe('ready');
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  const panel = page.locator('#page-analysis-section .accordion-content');
  await expect(panel.getByRole('status')).toHaveText('Loading the analysis tools…');
  await expect(page.locator('#analysis-header-genesPanel')).toHaveCount(0);

  // Each change is a step of the history while the code is held.
  const steps = await takeSteps(page, [
    ['color.by', { field: { source: 'obs', key: 'score' } }],
    ['highlight.category', { field: CELL_TYPE, categories: ['alpha'] }],
    ['filter.category.visibility', { field: CELL_TYPE, categories: ['beta'], visible: false }],
  ]);
  expect(steps.map(id => id !== null)).toEqual([true, true, true]);
  await expect(page.locator('#filter-count')).not.toHaveText('Showing all 120 cells');
  const heldPrint = await fingerprint(page);
  expect(held.length).toBeGreaterThan(0);
  // What a script asks of the analyses meanwhile waits for them.
  await page.evaluate(() => {
    window.__asked = window._cellucidActions.dispatch('analysis.list').then(({ outcome }) => Object.keys(outcome).length, error => error.message);
  });

  await page.unroute(ANALYSIS_CODE);
  await Promise.all(held.splice(0).map(route => route.fallback()));

  // The panel is usable once its code has arrived.
  const header = page.locator('#analysis-header-genesPanel');
  await expect(header).toBeVisible();
  await expect(panel.getByRole('status')).toHaveCount(0);
  expect(await page.evaluate(() => window.__asked)).toBeGreaterThan(0);
  expect(await differing(page, heldPrint, await fingerprint(page))).toEqual([]);
  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
});

test('a form stands and a run waits while Compute\'s engine is still loading; once it is here the run lands, and one stopped before never starts', async ({ page }) => {
  const held = [];
  await page.route(ENGINE_CODE, route => { held.push(route); });
  await openRows(page, 'engine-later', { file: ROWS_FIXTURE, engineHeld: true });
  await expect.poll(() => held.length, 'the engine is asked for at the start').toBeGreaterThan(0);

  const region = await openRow(page, 'clustering');
  const status = region.locator('.compute-status');
  await expect(region.getByRole('combobox', { name: 'Method' })).toBeVisible();
  await expect(status).not.toHaveAttribute('data-time');
  const before = await headStep(page);

  // Two runs asked for: the first is stopped before the engine is here.
  await page.evaluate(() => {
    const run = (params, signal) => window._cellucidActions.dispatch('compute.leiden', params, { signal }).then(() => 'landed', error => error.name);
    const stop = new AbortController();
    window.__asked = { stopped: run({ resolution: 0.5, key_added: 'stopped' }, stop.signal), waited: run({ key_added: 'waited' }, undefined) };
    stop.abort();
  });
  expect(await page.evaluate(() => window.__asked.stopped)).toBe('AbortError');
  expect(await resultsOf(page)).toEqual({});
  expect(await headStep(page)).toBe(before);

  await page.unroute(ENGINE_CODE);
  await Promise.all(held.splice(0).map(route => route.fallback()));
  expect(await page.evaluate(() => window.__asked.waited)).toBe('landed');
  await idle(page);
  expect(Object.values(await resultsOf(page))).toEqual(['ready']);
  expect(Object.keys(await resultsOf(page))[0]).toContain('waited');
  expect(await headStep(page)).not.toBe(before);
  await expectPriced(status, { time: /^(estimate|unknown)$/ });
});
