/**
 * What the workflow specs of Compute share (`compute-workflow-counts.spec.mjs`,
 * workflow 1; `compute-workflow-trajectory.spec.mjs`, workflow 2;
 * `compute-workflow-embeddings.spec.mjs`, the embeddings): a method
 * run from its family's row as a person runs it, priced and timed from Run
 * to its result landed; each open cell's values read by original position;
 * the session saved as the Share dialog saves it; and the rule a step's time
 * is held to against its price.
 */
import os from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';

import { expect } from './test.mjs';
import { whenActionsDone } from './dataset-ready.mjs';
import { act, look } from './compute-rows.mjs';
import { outsideChangeSteps } from './session-files.mjs';

/** A step's time and its price are within this factor of each other (the gate's rule for a price). */
export const PRICE_FACTOR = 2;

/** The machine's load averages over 1, 5 and 15 minutes, said beside a time. */
export const loadNow = () => os.loadavg().map(load => Number(load.toFixed(1)));

/**
 * Wait until every run asked of the page has ended: each method's dispatch landed and its step recorded
 * (`whenPrepared`, which holds it from the click on, before its run has joined the queue), each run with no dispatch
 * of its own (a result made again, a search) out of the queue, and every change the history observes recorded. The
 * queue alone is empty for a run whose dispatch is still asking its price or planning, so it is no wait for a Run
 * just clicked.
 */
export const idle = page => page.evaluate(async () => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  await getActions().whenPrepared();
  await window._cellucidCompute.queue.whenIdle();
  await window._cellucidHistories?.current()?.idle();
});

/** The results the page computed, by name, with their states. */
export const resultsOf = page => page.evaluate(() => Object.fromEntries(window._cellucidCompute.results().map(row => [row.result, row.state])));

/** A family's row of the Analysis panel, opened. */
export async function openRow(page, family) {
  const panel = page.locator('#page-analysis-section');
  const header = panel.locator(`#analysis-header-${family}`);
  await header.scrollIntoViewIfNeeded();
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
  return panel.locator(`#analysis-panel-${family}`);
}

/**
 * Run a method from its family's row as a person does: the row opened, the method and the cells chosen, the rest
 * of the form filled by `fill` (the row's region handed to it), the price of that run taken (what its status line
 * says), Run, and the wait until `lands` is a ready result. `params` is the record the form makes, which the price
 * is asked of. It answers the price and the time from the press of Run to the landing, both read in the page (a
 * frame apart at most).
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {{family: string, method?: string|null, cells?: string, type: string, lands: string, picture: string,
 *   params?: Object, fill?: (region: import('@playwright/test').Locator) => Promise<void>}} step
 */
export async function runFromRow(page, testInfo, { family, method = null, cells = 'all', type, lands, picture, params = {}, fill = null }) {
  const region = await openRow(page, family);
  if (method !== null) await region.getByRole('combobox', { name: 'Method' }).selectOption(method);
  await region.getByRole('combobox', { name: 'Cells', exact: true }).selectOption(cells);
  if (fill !== null) await fill(region);
  const run = region.locator('.compute-run');
  await expect(run).toBeEnabled();
  await expect(region.locator('.compute-status')).toHaveText(/(about|time)/);
  await look(page, testInfo, `${picture}-priced`, family);
  const price = await page.evaluate(([actionType, record]) => window._cellucidCompute.priceRun(actionType, record), [type, { cells, ...params }]);
  await run.evaluate((button, result) => {
    const timed = { pressed: null, landed: null };
    window.__workflowRun = timed;
    button.addEventListener('click', () => {
      timed.pressed = performance.now();
      const watch = () => {
        if (window._cellucidCompute.results().some(row => row.result === result && row.state === 'ready')) timed.landed = performance.now();
        else requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    }, { once: true, capture: true });
  }, lands);
  await run.click();
  await page.waitForFunction(() => window.__workflowRun.landed !== null, null, { timeout: 600_000, polling: 250 });
  const ms = await page.evaluate(() => window.__workflowRun.landed - window.__workflowRun.pressed);
  await idle(page);
  await whenActionsDone(page);
  return { step: picture, priceMs: price.ms, ms: Math.round(ms) };
}

/**
 * Each step's time held to its price, both ways, each step on its own so one mispriced step does not hide another;
 * the times said beside the machine's load.
 *
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} name - The spec's name, as its log line starts
 * @param {Array<{step: string, priceMs: number, ms: number}>} steps
 * @param {number[]} loadBefore
 */
export function expectWithinPrice(testInfo, name, steps, loadBefore) {
  const timed = `${steps.map(step => `${step.step} priced ${step.priceMs.toFixed(0)} ms, took ${step.ms} ms`).join('; ')}; `
    + `load ${loadBefore.join(' ')} before, ${loadNow().join(' ')} after, on ${os.cpus().length} cores`;
  testInfo.annotations.push({ type: 'steps', description: timed });
  console.log(`[${name}] ${timed}`);
  for (const step of steps) {
    expect.soft(step.ms / step.priceMs, `${step.step}: took ${step.ms} ms, priced ${step.priceMs.toFixed(0)} ms`).toBeLessThanOrEqual(PRICE_FACTOR);
    expect.soft(step.priceMs / step.ms, `${step.step}: priced ${step.priceMs.toFixed(0)} ms, took ${step.ms} ms`).toBeLessThanOrEqual(PRICE_FACTOR);
  }
}

/**
 * Each open cell's value of each field, by original position: `cells.values`, every cell of the file asked. A
 * column of an `obsm` element is a field (`X_umap[0]`).
 */
export async function valuesByCell(page, cells, keys) {
  const read = await act(page, 'cells.values', { cells: Array.from({ length: cells }, (_, at) => at), fields: keys.map(key => ({ source: 'obs', key })) });
  expect(read.not_open, 'every cell of the file is open').toEqual([]);
  return Object.fromEntries(read.columns.map(column => [column.field.key, new Map(read.cells.map((cell, at) => [cell, column.values[at]]))]));
}

/**
 * The session saved as a person saves it (State › Share…, intermediates included, Save file), written to the
 * test's output as `name`: its path and bytes. The walk changed nothing behind the history's back: every step it
 * saved is one an action made.
 */
export async function saveSession(page, testInfo, name) {
  await page.locator('#state-section').evaluate(section => { section.open = true; });
  const share = page.locator('#history-share-btn');
  await expect(share).toBeEnabled();
  const download = page.waitForEvent('download');
  await share.click();
  await expect(page.locator('#history-share-dialog')).toBeVisible();
  await page.locator('[data-share-choice="intermediates"]').getByRole('button', { name: 'Include' }).click();
  await page.locator('#history-share-save').click();
  const path = testInfo.outputPath(name);
  const bytes = await readFile(await (await download).path());
  await writeFile(path, bytes);
  expect(await outsideChangeSteps(bytes), 'the saved history holds no change made outside it').toEqual([]);
  return { path, bytes };
}
