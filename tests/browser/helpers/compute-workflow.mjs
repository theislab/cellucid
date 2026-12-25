/**
 * What the workflow specs of Compute share (`compute-workflow-counts.spec.mjs`,
 * workflow 1; `compute-workflow-trajectory.spec.mjs`, workflow 2;
 * `compute-workflow-embeddings.spec.mjs`, the embeddings): a method
 * run from its family's row as a person runs it, priced and timed from Run
 * to its result landed, an option of its form chosen; each open cell's values read by original position;
 * the session saved as the Save dialog saves it; and each step's time held
 * to its price by the scale spec's rule (`compute-run-measure.mjs`
 * `timeHeldToPrice`).
 */
import os from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';

import { expect } from './test.mjs';
import { whenActionsDone } from './dataset-ready.mjs';
import { act, look } from './compute-rows.mjs';
import { outsideChangeSteps } from './session-files.mjs';
import { timeHeldToPrice } from './compute-run-measure.mjs';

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
  await window._cellucidActions.whenPrepared();
  await window._cellucidCompute.queue.whenIdle();
  await window._cellucidHistories?.current()?.idle();
});

/** The results the page computed, by name, with their states. */
export const resultsOf = page => page.evaluate(() => Object.fromEntries(window._cellucidCompute.results().map(row => [row.result, row.state])));

/**
 * Wait until the run just started from `region`'s Run has ended (`idle`), however long this machine takes for it, and
 * hold it to its result: a run that failed is told at once, in the words its row says.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} region - The row's
 * @param {string} result - The name it lands under
 */
export async function runLands(page, region, result) {
  await idle(page);
  await whenActionsDone(page);
  const said = await region.locator('.compute-status').textContent();
  expect((await resultsOf(page))[result] ?? null, `${result} is there once its run has ended (the row says "${said}")`).toBe('ready');
}

/** A family's row of the Analysis panel, opened. */
export async function openRow(page, family) {
  const panel = page.locator('#page-analysis-section');
  const header = panel.locator(`#analysis-header-${family}`);
  await header.scrollIntoViewIfNeeded();
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
  return panel.locator(`#analysis-panel-${family}`);
}

/** An option's select in the form set to `value` (a field's or a layout's key, or `{label}` of a choice). */
export const choose = (region, label, value) => region.getByRole('combobox', { name: label, exact: true }).selectOption(value);

/**
 * A categories option set to `categories` of `field`, as a person sets it: Categories of…, the field, then in the list
 * it opens each category found by its name in the search (a field of many categories draws only the rows in view)
 * and ticked; Done.
 *
 * @param {import('@playwright/test').Locator} region - The row's
 * @param {string} key - The option's
 * @param {string} label - Its label
 * @param {string} field
 * @param {string[]} categories
 */
export async function chooseCategories(region, key, label, field, categories) {
  await choose(region, label, 'categories');
  const option = region.locator(`[data-option="${key}"]`);
  await option.getByRole('combobox', { name: `${label}: field` }).selectOption(field);
  await option.locator('.group-picker-toggle').click();
  const list = region.page().getByRole('dialog', { name: `${label}: categories` });
  // The list opens with its search empty and the cursor in it: a person types there once it has the cursor.
  const search = list.getByRole('searchbox');
  await expect(search).toBeFocused();
  for (const category of categories) {
    await search.fill(category);
    // A row is named by its category and its cells: the one whose name is the category.
    const name = region.page().locator('.group-picker-name').filter({ hasText: new RegExp(`^${category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
    await list.locator('.group-picker-row').filter({ has: name }).getByRole('checkbox').check();
  }
  await list.getByRole('button', { name: 'Done' }).click();
  await expect(list).toBeHidden();
}

/**
 * Run a method from its family's row as a person does: the row opened, the method chosen, the rest of the form (its
 * Cells too, which stand on Automatic unless `cells` says others) filled by `fill` (the row's region handed to it), the price of that run taken (what its status line
 * says), Run, and the wait until `lands` is a ready result. `params` is the record the form makes, which the price
 * is asked of. It answers the price, whether it is "up to" (`upTo`) and what most runs take then (`usualMs`), and the time from the press of Run to the
 * landing, both read in the page (a frame apart at most); for a price "up to", the landed result's summary too
 * (`outcome`), which says whether the run did its most work (`compute-run-measure.mjs` `didMostWork`).
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {{family: string, method?: string|null, cells?: string, type: string, lands: string, picture: string,
 *   params?: Object, fill?: (region: import('@playwright/test').Locator) => Promise<void>}} step
 */
export async function runFromRow(page, testInfo, { family, method = null, cells = null, type, lands, picture, params = {}, fill = null }) {
  const region = await openRow(page, family);
  if (method !== null) await region.getByRole('combobox', { name: 'Method' }).selectOption(method);
  if (cells !== null) await region.getByRole('combobox', { name: 'Cells', exact: true }).selectOption(cells);
  if (fill !== null) await fill(region);
  const run = region.locator('.compute-run');
  await expect(run).toBeEnabled();
  // Priced, with a time to run (`priceKeys`): not refused, not needing an option, not computed already.
  await expect(region.locator('.compute-status')).toHaveAttribute('data-time', /^(estimate|usual|ceiling|floor|unknown)$/);
  await look(page, testInfo, `${picture}-priced`, family);
  const price = await page.evaluate(([actionType, record]) => window._cellucidCompute.priceRun(actionType, record), [type, { ...(cells === null ? {} : { cells }), ...params }]);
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
  await runLands(page, region, lands);
  // The page's own watch sees the result in the next frame.
  await page.waitForFunction(() => window.__workflowRun.landed !== null);
  const ms = await page.evaluate(() => window.__workflowRun.landed - window.__workflowRun.pressed);
  let outcome = null;
  if (price.upTo) {
    const read = await act(page, 'compute.result', { result: lands });
    expect(read.refused, `${lands}: its summary is read`).toBeUndefined();
    outcome = read.summary;
  }
  return { step: picture, priceMs: price.ms, upTo: price.upTo, usualMs: price.usualMs, outcome, ms: Math.round(ms) };
}

/**
 * Each step's time held to its price (`timeHeldToPrice`: an exact price within twice the time both ways, a price "up
 * to" a ceiling unless the run did its most work), each step on its own so one mispriced step does not hide another;
 * the times said beside the machine's load.
 *
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} name - The spec's name, as its log line starts
 * @param {Array<{step: string, priceMs: number, upTo: boolean, usualMs: number|null, outcome: Object|null, ms: number}>} steps
 * @param {number[]} loadBefore
 */
export function expectWithinPrice(testInfo, name, steps, loadBefore) {
  const held = steps.map(step => ({ step: step.step, ...timeHeldToPrice(step) }));
  const timed = `${held.map(step => `${step.step} ${step.words}`).join('; ')}; `
    + `load ${loadBefore.join(' ')} before, ${loadNow().join(' ')} after, on ${os.availableParallelism()} cores`;
  testInfo.annotations.push({ type: 'steps', description: timed });
  console.log(`[${name}] ${timed}`);
  for (const step of held) expect.soft(step.holds, `${step.step}: ${step.words}`).toBe(true);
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
 * The session saved as a person saves it (State › Save…, intermediates included unless no result of it keeps
 * any, Save file), written to the test's output as `name`: its path and bytes. The walk changed nothing behind the history's back: every step it
 * saved is one an action made.
 */
export async function saveSession(page, testInfo, name, { intermediates = true } = {}) {
  await page.locator('#state-section').evaluate(section => { section.open = true; });
  const share = page.locator('#history-share-btn');
  await expect(share).toBeEnabled();
  const download = page.waitForEvent('download');
  await share.click();
  await expect(page.locator('#history-share-dialog')).toBeVisible();
  if (intermediates) await page.locator('[data-share-choice="intermediates"]').getByRole('button', { name: 'Include' }).click();
  await page.locator('#history-share-save').click();
  const path = testInfo.outputPath(name);
  const bytes = await readFile(await (await download).path());
  await writeFile(path, bytes);
  expect(await outsideChangeSteps(bytes), 'the saved history holds no change made outside it').toEqual([]);
  return { path, bytes };
}
