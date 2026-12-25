/**
 * Cellucid on a host that serves it under the isolation headers
 * (`Cross-Origin-Opener-Policy: same-origin`,
 * `Cross-Origin-Embedder-Policy: require-corp`,
 * `Cross-Origin-Resource-Policy: cross-origin`): its tabs are cross-origin
 * isolated, so memory can be shared with workers, and everything a person
 * does there works as on a host that sends none.
 *
 * The headers are a host's to send, so the suite runs served either way
 * (`CELLUCID_BROWSER_TEST_ISOLATED`). This spec does not depend on the run:
 * it asks for the headers for its own browser (`helpers/isolation.mjs`).
 *
 * What only an isolated page meets:
 * - the embedder policy refuses a worker whose own script does not declare
 *   it, so every worker the app starts is started here, from its source (a
 *   page on this machine) and from its bundle (a deployed site);
 * - the browser's own memory measurement, which only an isolated page may
 *   ask for (Chromium), runs as the cells are opened.
 * A returning visit under the code cache is `code-cache.spec.mjs`.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { serveIsolated } from './helpers/isolation.mjs';
import { APP_ORIGIN, DEPLOYED_APP_ORIGIN, sampleUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { WORKER_SCRIPTS, workerScriptPath } from './helpers/worker-scripts.mjs';

const LOCAL_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'current-ui-smoke.h5ad');
// The suite's sample catalog on the other origin: a dataset host, which
// sends CORS headers and none of the isolation headers.
const CORS_CATALOG = sampleUrl('/tests/browser/fixtures/catalog/');
const SHARED_MEMORY_WORKER = '/tests/browser/fixtures/isolation/shared-memory-worker.mjs';
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// The page as a deployed site (its bundles) and as a page of this machine (its sources).
const SERVED = Object.freeze([
  Object.freeze({ kind: 'a deployed site', origin: DEPLOYED_APP_ORIGIN }),
  Object.freeze({ kind: 'a page on this machine', origin: APP_ORIGIN }),
]);

const sampleAt = origin => `${origin}/?sampleCatalog=${encodeURIComponent(CORS_CATALOG)}`;

function observeProductErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

test.beforeEach(async ({ context }) => {
  await serveIsolated(context, true);
});

test('an isolated page starts, opens a sample and a local file, runs an analysis and exports a figure', async ({ page }) => {
  const errors = observeProductErrors(page);

  await test.step('it starts isolated and opens the sample from a host that only allows CORS', async () => {
    await page.goto(sampleAt(DEPLOYED_APP_ORIGIN), { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
    expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);
  });

  await test.step('memory shared with a module worker is written there and read here', async () => {
    const shared = await page.evaluate(async script => {
      const cells = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
      const worker = window.__sharing = new Worker(script, { type: 'module' });
      try {
        const said = await new Promise((resolve, reject) => {
          worker.onmessage = event => resolve(event.data);
          worker.onerror = event => reject(new Error(`The worker did not start: ${event.message ?? 'its script was refused'}`));
          worker.postMessage({ cells, value: 42 });
        });
        return { ...said, read: Atomics.load(cells, 0) };
      } finally {
        worker.terminate();
      }
    }, SHARED_MEMORY_WORKER);
    expect(shared).toEqual({ shared: true, isolated: true, read: 42 });
  });

  await test.step('a file of this computer opens', async () => {
    await chooseFiles(page.locator('#user-data-file-input'), LOCAL_FILE);
    await expect(page.locator('#dataset-name')).toHaveText('current-ui-smoke');
    await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
    await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPointCount())).toBe(120);
  });

  await test.step('an analysis runs in the analysis workers', async () => {
    await page.evaluate(() => { document.getElementById('page-analysis-section').open = true; });
    const header = page.locator('#analysis-header-differential');
    await header.scrollIntoViewIfNeeded();
    await header.click();
    const panel = page.locator('#analysis-panel-differential');
    await expect(panel).toBeVisible();
    await page.evaluate(() => {
      const ui = window._comparisonModule.getUI('differential');
      ui.setOptions({
        compare: 'categories',
        field: 'cell_type',
        categoriesA: { mode: 'subset', ids: ['alpha'] },
        categoriesB: { mode: 'subset', ids: ['beta', 'gamma'] },
      });
    });
    const run = panel.getByRole('button', { name: 'Run differential expression' });
    await expect(run).toBeEnabled();
    await run.click();
    await expect(run).toHaveText('Run');
    await expect(panel.locator('.js-plotly-plot')).toBeVisible();
    const sizes = await page.evaluate(() => {
      const { summary } = window._comparisonModule.getUI('differential')._lastResult.full;
      return summary.groupASize + summary.groupBSize;
    });
    expect(sizes).toBe(120);
  });

  await test.step('a figure is exported', async () => {
    await page.locator('#figure-export-section > summary').click();
    await expect(page.locator('#figure-export-section')).toHaveAttribute('open', '');
    await page.getByRole('button', { name: /^Download\b/ }).click();
    await page.getByLabel('Download format').selectOption('png');
    const downloading = page.waitForEvent('download');
    await page.locator('#figure-export-btn').click();
    const download = await downloading;
    expect(await download.failure()).toBeNull();
    const bytes = await readFile(await download.path());
    expect(bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)).toBe(true);
  });

  expect(errors).toEqual([]);
});

for (const { kind, origin } of SERVED) {
  test(`every worker of the app starts on an isolated page of ${kind}`, async ({ page }) => {
    await page.goto(sampleAt(origin), { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    expect(await page.evaluate(() => globalThis.crossOriginIsolated)).toBe(true);

    // The entries a worker is started from (the others are modules a
    // worker imports by their address, which no policy asks anything of).
    const workers = [...WORKER_SCRIPTS.keys()].filter(name => name.endsWith('Worker'));
    expect(workers.length).toBeGreaterThan(0);
    for (const name of workers) {
      const script = workerScriptPath(name, origin);
      // Started as the app starts each of them: a module worker by its
      // address. A script the page refuses fires `error` on the worker; one
      // it starts has a scope, which is isolated as its page is.
      const started = page.waitForEvent('worker', worker => worker.url().split('#')[0] === `${origin}${script}`);
      const refused = page.evaluate(address => new Promise(resolve => {
        const worker = window.__started = new Worker(address, { type: 'module' });
        worker.addEventListener('error', event => resolve(event.message || 'its script was refused'), { once: true });
        (window.__startedWorkers ??= []).push(worker);
      }), `${origin}${script}`);
      // Whichever does not happen never settles: the page is closed on it.
      refused.catch(() => {});
      const outcome = await Promise.race([
        started.then(async worker => ({ isolated: await worker.evaluate(() => self.crossOriginIsolated) })),
        refused.then(reason => ({ refused: reason })),
      ]);
      expect(outcome, `${name} (${script})`).toEqual({ isolated: true });
    }
    await page.evaluate(() => {
      for (const worker of window.__startedWorkers) worker.terminate();
    });
  });
}
