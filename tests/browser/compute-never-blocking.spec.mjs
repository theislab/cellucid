/**
 * A computation never holds the page, shown on the developing human immune
 * system (Suo, 561,947 cells) with a UMAP of every cell under way: its row
 * says how far it is while a person opens another row, colors the view by
 * a field, takes that back, starts a second method (it waits its turn) and
 * cancels the waiting one. The layout then lands without taking over the
 * view (Show when done off: the view shows what it showed, the embedding is
 * offered); clusters run with Show when done on color the view in focus.
 *
 * Only an engine with the real dataset can show it: the workers at work,
 * the frames of the page meanwhile, the line moving. Its bars are of
 * frames at Suo's size on this machine, so its tests are in the alone set
 * only (`BROWSER_ALONE_TAG`: `CELLUCID_BROWSER_SET=alone`, with nothing else
 * running), and it skips where the datasets repository is not beside the
 * checkout (`CELLUCID_DATASETS_ROOT`).
 *
 * A QC metrics result of every cell opens its diagnostics as a person opens
 * them (the distributions, another metric, then a point a cell) with no
 * task of the page's thread over a frame, and a result landing beside the
 * open details draws none of them again.
 *
 * What a person feels is held: each thing done while the layout runs is
 * answered by frames no longer than `ACTION_FRAME_MS`, and none of it
 * teaches the page to give its later computations fewer workers (the frame
 * rule counts only a frame the page waited for with its thread free and
 * nothing of its own being drawn, `app/worker-pool/frame-watch.js`). The
 * frames of the layout while nothing is done are printed here and held by
 * `compute-scale.spec.mjs`.
 *
 * It draws on the machine's GPU, as a person's browser does
 * (`scripts/lib/browser-launch.mjs`, as the measuring scripts are
 * launched). The suite's headless Chromium draws WebGL on the CPU, where a
 * frame of every cell needs the cores a computation's workers hold: the
 * same recoloring that takes one display frame on the GPU then takes
 * seconds, and what would be measured is the rasterizer (developer doc 38
 * has the numbers). A machine without a GPU cannot run it.
 *
 * And it is opened as a deployed site (`DEPLOYED_APP_ORIGIN`), as a
 * person's browser gets Cellucid: the page runs its bundle and each worker
 * starts from its one bundle file. From this machine's own name a worker
 * starts from tens of source files, and each of those loads crosses the
 * page's thread in WebKit (developer doc 38). No module of a bundled page
 * can be imported by its path: the page is driven through its interface
 * and the globals the app sets for dev tools.
 */
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expect, test } from './helpers/test.mjs';
import { act, look } from './helpers/compute-rows.mjs';
import { DATASETS, serveDatasets } from './helpers/datasets-host.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { serveIsolated } from './helpers/isolation.mjs';
import { DEPLOYED_APP_ORIGIN } from './helpers/origins.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { browserLaunchOptions, requireHardwareRenderer } from '../../scripts/lib/browser-launch.mjs';
import { BROWSER_ALONE_TAG } from '../../scripts/test-suites.mjs';

const CELLS = 561_947;
/** What the frames of the walk's own looks are counted under: its pictures, and a button's name read by the test. */
const WALK = 'the walk\'s own looks';
/** What the frames of the layout with nothing done are counted under. */
const ALONE = 'the run alone';
/** The longest frame that still answers a person at once: a tenth of a second. */
const ACTION_FRAME_MS = 100;
/** The frame rule's budget (`app/worker-pool/frame-watch.js` `FRAME_BUDGET_MS`). */
const FRAME_BUDGET_MS = 50;

test.use({
  device: { hardwareConcurrency: os.cpus().length, gangWorkers: 'measured', kernelNs: 'measured' },
  // Chromium on the GPU; the other engines are launched on it by the suite.
  launchOptions: async ({ browserName, launchOptions }, use) => {
    await use(browserName === 'chromium' ? { ...launchOptions, ...browserLaunchOptions('chromium') } : launchOptions);
  },
});
test.skip(!existsSync(path.join(DATASETS, 'suo.zarr')), `the datasets repository is not at ${DATASETS}`);

/** Every action asked of the page so far is done, with what it reads on the way. */
const whenActionsDone = page => page.evaluate(() => window._cellucidActions.idle());
/**
 * The workers a UMAP of every cell would take now: every worker of the pool, or fewer as the page's frames taught.
 * Priced under a seed no run of this walk uses, so it is a layout to compute before the walk and after it.
 */
const workersNow = page => page.evaluate(async () => (await window._cellucidCompute.priceRun('compute.umap', { random_state: 7919, show: false })).workers);
const queueNow = page => page.evaluate(() => window._cellucidCompute.queue.state().runs.map(run => [run.method, run.state, run.place]));
const shownNow = page => page.evaluate(() => ({
  layout: window._cellucidState.getViewLayoutKey('live'),
  field: window._cellucidState.getActiveField?.()?.key ?? null,
}));

/**
 * Suo opened as a person's browser opens it, every cell of it, at rest, its panels open; answers what draws it.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').BrowserContext} context
 * @param {string} catalog - The datasets' host
 */
async function openSuo(page, context, catalog) {
  await serveIsolated(context, true);
  await page.goto(`${DEPLOYED_APP_ORIGIN}/?sampleCatalog=${encodeURIComponent(catalog)}&dataset=suo`, { waitUntil: 'domcontentloaded' });
  const renderer = await requireHardwareRenderer(page);
  await dismissWelcome(page);
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 240_000 }).toBeGreaterThan(0);
  await whenActionsDone(page);
  if (await page.evaluate(() => window._cellucidState.pointCount) !== CELLS) await act(page, 'cells.open', { mode: 'all' });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 240_000 }).toBe(CELLS);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await openCollapsedPanels(page);
  return renderer;
}

test('with a UMAP of Suo under way the page answers, a second method waits and is cancelled, and the results land as asked', { tag: BROWSER_ALONE_TAG }, async ({ page, context }, testInfo) => {
  test.setTimeout(14 * 60_000);
  const server = await serveDatasets();
  try {
    const renderer = await openSuo(page, context, `http://127.0.0.1:${server.address().port}/`);

    const panel = page.locator('#page-analysis-section');
    await panel.scrollIntoViewIfNeeded();
    const header = id => panel.locator(`#analysis-header-${id}`);
    const region = id => panel.locator(`#analysis-panel-${id}`);
    const before = await shownNow(page);
    const fields = (await act(page, 'fields.list', { kind: 'categorical' })).fields.map(field => field.key);
    const other = fields.find(key => key !== before.field);

    // A UMAP of every cell from the file's own graph, not to be shown when done.
    await header('neighbors').click();
    const neighbors = region('neighbors');
    await neighbors.getByRole('combobox', { name: 'Method' }).selectOption('umap');
    const show = neighbors.getByRole('switch', { name: 'Show when done' });
    await expect(show).toHaveAttribute('aria-checked', 'true');
    await show.click();
    await expect(show).toHaveAttribute('aria-checked', 'false');
    // Three times the usual epochs: the layout is under way for as long as the walk below takes on a busy machine.
    await neighbors.getByRole('button', { name: 'More options' }).click();
    const epochs = neighbors.getByLabel('Epochs', { exact: true });
    await epochs.fill('900');
    await epochs.press('Tab');
    await neighbors.getByRole('button', { name: 'More options' }).click();
    const run = neighbors.locator('.compute-run');
    await expect(run).toBeEnabled();
    await look(page, testInfo, 'suo-priced', 'neighbors');
    await waitForPageAtRest(page);
    // The page's frames from here to the landing, by what a person was doing.
    await page.evaluate(() => {
      window.__frames = { doing: 'before the run', longest: {}, lines: new Set() };
      let last = performance.now();
      const line = () => document.querySelector('#analysis-panel-neighbors .compute-status [aria-hidden="true"]')?.textContent ?? null;
      const frame = now => {
        const record = window.__frames;
        record.longest[record.doing] = Math.max(record.longest[record.doing] ?? 0, now - last);
        last = now;
        const said = line();
        if (said !== null) record.lines.add(said);
        if (record.doing !== null) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    const doing = what => page.evaluate(now => { window.__frames.doing = now; }, what);
    /**
     * The frames what was just done asked for are on screen: the viewer has drawn what it was asked to, and two
     * frames of the page have run since. Only then is the next thing done, so each frame is counted under what
     * asked for it.
     */
    const shown = () => page.evaluate(() => new Promise(resolve => {
      const viewer = window._cellucidViewer;
      const frame = () => {
        if (viewer.getFrameScheduleState().invalidated) requestAnimationFrame(frame);
        else requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      };
      requestAnimationFrame(frame);
    }));
    /**
     * A picture of a row, with the frames of taking it counted apart: the sidebar is resized twice and put back,
     * and the viewer follows it each time (its views move beside the sidebar over several frames of every cell),
     * so the page is at rest again before anything else is counted.
     */
    const pictured = async (name, row) => {
      const was = await page.evaluate(() => window.__frames.doing);
      await doing(WALK);
      await look(page, testInfo, name, row);
      await waitForPageAtRest(page);
      await shown();
      await doing(was);
    };
    /**
     * Resolves once the element `selector` names is shown, or (with `text`) once its text matches: waited for in
     * the page, on the document's own changes. While frames are counted the walk asks nothing again and again from
     * the test: a locator assertion that retries runs the test's script in the page at each try, and on an element
     * that is not there yet that holds Firefox's page a tenth of a second and more a try while a computation runs
     * (developer doc 38).
     */
    const inPage = (selector, text = null) => page.evaluate(([css, pattern]) => new Promise(resolve => {
      const holds = () => {
        const element = document.querySelector(css);
        if (element === null) return false;
        return pattern === null ? element.getClientRects().length > 0 : new RegExp(pattern).test(element.textContent);
      };
      if (holds()) {
        resolve();
        return;
      }
      const observer = new MutationObserver(() => {
        if (!holds()) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    }), [selector, text]);
    /** A row's Cancel button is shown, and (the walk's own look) is named as said. */
    const cancelNamed = async (row, name) => {
      await inPage(`#analysis-panel-${row} .compute-cancel`);
      await shown();
      const was = await page.evaluate(() => window.__frames.doing);
      await doing(WALK);
      await expect(region(row).locator('.compute-cancel')).toHaveAccessibleName(name);
      await doing(was);
    };
    // The same two things done before anything runs: what they cost the page on their own, at this many cells.
    await doing('coloring by a field, nothing running');
    await act(page, 'color.by', { field: { source: 'obs', key: other } });
    await shown();
    await doing('undo, nothing running');
    await act(page, 'history.undo');
    await shown();
    expect(await shownNow(page)).toEqual(before);
    await doing(ALONE);
    // The frame rule's own watch over the whole run, beside the one the run's chain keeps: what it counts of the
    // page's frames from here to the landing is all the chain's watch can have counted. It is the same code as the
    // page's, loaded beside the bundle and told of the viewer's drawing as the page tells its own (`app/main.js`).
    await page.evaluate(async () => {
      const { setPageDrawingProbe, watchFrames } = await import('/assets/js/app/worker-pool/frame-watch.js');
      const viewer = window._cellucidViewer;
      setPageDrawingProbe(() => (viewer.isDisposed() ? null : viewer.getDrawnFrameWork()));
      window.__ruleWatch = watchFrames();
      window.__ruleWatch.running(true);
    });
    // Nothing is taught yet: a computation takes every worker of the pool.
    const pool = await workersNow(page);
    const startedAt = Date.now();
    await run.click();
    const status = neighbors.locator('.compute-status');
    await cancelNamed('neighbors', 'Cancel UMAP');
    await inPage('#analysis-panel-neighbors .compute-status [aria-hidden="true"]', '\\d+\\s?%');
    await expect(status.locator('[aria-hidden="true"]')).toHaveText(/\d+\s?%/);
    await pictured('suo-running', 'neighbors');

    // Another row opens while it runs.
    await doing('opening another row');
    await header('clustering').click();
    await expect(header('clustering')).toHaveAttribute('aria-expanded', 'true');
    const clustering = region('clustering');
    await expect(clustering.locator('.compute-run')).toBeEnabled();
    await shown();
    expect((await queueNow(page))[0]).toEqual(['umap', 'running', 1]);

    // The view is colored by another field, and Undo takes that back: both answer while it runs.
    await doing('coloring by a field');
    await act(page, 'color.by', { field: { source: 'obs', key: other } });
    await shown();
    expect((await shownNow(page)).field).toBe(other);
    expect((await queueNow(page))[0]).toEqual(['umap', 'running', 1]);
    await doing('undo');
    await act(page, 'history.undo');
    await shown();
    expect((await shownNow(page)).field).toBe(before.field);
    expect((await queueNow(page))[0]).toEqual(['umap', 'running', 1]);

    // A second method waits behind the first and says its place; cancelled, it leaves the queue and the first goes on.
    await doing('queueing a second method');
    await clustering.locator('.compute-run').click();
    await cancelNamed('clustering', 'Cancel Leiden clusters');
    expect(await queueNow(page)).toEqual([['umap', 'running', 1], ['leiden', 'queued', 2]]);
    await pictured('suo-queued', 'clustering');
    await doing('cancelling the waiting one');
    await clustering.locator('.compute-cancel').click();
    await expect(clustering.locator('.compute-cancel')).toBeHidden();
    await shown();
    expect(await queueNow(page), `the layout was still under way ${Math.round((Date.now() - startedAt) / 1000)} s after it started`).toEqual([['umap', 'running', 1]]);

    // The layout lands: listed, offered by the data mapping, and the view shows what it showed.
    await doing(`${ALONE}, to its landing`);
    await header('computed').click();
    await pictured('suo-computed-while-running', 'computed');
    await inPage('#analysis-header-computed', '^\\s*Computed \\(1\\)\\s*$');
    await expect(header('computed')).toHaveText('Computed (1)');
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    const ruled = { counted: await page.evaluate(() => window.__ruleWatch.stop().during), workers: await workersNow(page) };
    const landed = await page.evaluate(() => ({
      results: window._cellucidCompute.results().map(row => [row.result, row.state, row.cells]),
      offered: window._cellucidState.getDataMapping().embeddings.enabled.map(each => each.key),
    }));
    expect(landed.results).toHaveLength(1);
    expect(landed.results[0].slice(1)).toEqual(['ready', CELLS]);
    expect(landed.offered).toContain(landed.results[0][0].replace('obsm/', ''));
    expect(await shownNow(page)).toEqual(before);
    await pictured('suo-landed-not-shown', 'computed');
    const frames = await page.evaluate(() => {
      const record = window.__frames;
      record.doing = null;
      return { longest: record.longest, lines: record.lines.size };
    });
    // The line moved while the page was used.
    expect(frames.lines).toBeGreaterThan(3);
    const pictures = frames.longest[WALK] ?? 0;
    delete frames.longest[WALK];
    console.log(`[compute-never-blocking] drawn by ${renderer}; the layout took ${Math.round((Date.now() - startedAt) / 1000)} s; load ${os.loadavg().map(load => load.toFixed(1)).join(' ')}; the line took ${frames.lines} values; longest frame, in ms, by what was done: ${JSON.stringify(Object.fromEntries(Object.entries(frames.longest).map(([what, ms]) => [what, Math.round(ms)])))}; while this walk looked for itself (its pictures: the sidebar resized, the theme changed; a button's name read by the test's script): ${Math.round(pictures)}; the frame rule's watch counted ${ruled.counted.frames} frames and a longest wait of ${Math.round(ruled.counted.longestWaitMs)} ms with the page's thread free, and a computation takes ${ruled.workers} of ${pool} workers after it`);
    // What a person did while the layout ran was answered at once, each time.
    for (const [what, ms] of Object.entries(frames.longest)) {
      if (what.startsWith(ALONE) || what.endsWith('nothing running') || what === 'before the run') continue;
      expect.soft(ms, `the longest frame while ${what}`).toBeLessThanOrEqual(ACTION_FRAME_MS);
    }
    // And taught the page nothing: where it never waited for a frame with its thread free, its computations keep every worker.
    if (ruled.counted.longestWaitMs <= FRAME_BUDGET_MS) expect.soft(ruled.workers, 'the workers a computation takes after the walk').toBe(pool);

    // Clusters with Show when done on: they color the view in focus when they land.
    await header('clustering').click();
    await expect(clustering.getByRole('switch', { name: 'Show when done' })).toHaveAttribute('aria-checked', 'true');
    await clustering.locator('.compute-run').click();
    await expect(header('computed')).toHaveText('Computed (2)', { timeout: 5 * 60_000 });
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    await whenActionsDone(page);
    const clusters = await page.evaluate(() => window._cellucidCompute.results().find(row => row.method === 'leiden').result.replace('obs/', ''));
    expect((await shownNow(page)).field).toBe(clusters);
    expect((await shownNow(page)).layout).toBe(before.layout);
    await header('computed').click();
    await look(page, testInfo, 'suo-two-results', 'computed');
  } finally {
    server.close();
  }
});

test('a QC metrics result of every Suo cell opens its diagnostics, draws each and changes its picks within a frame, and a result landing beside it draws none of it again', { tag: BROWSER_ALONE_TAG }, async ({ page, context }) => {
  test.setTimeout(10 * 60_000);
  const server = await serveDatasets();
  try {
    const renderer = await openSuo(page, context, `http://127.0.0.1:${server.address().port}/`);
    const qc = await act(page, 'compute.qc-metrics', {});
    expect(qc.refused, qc.refused).toBeUndefined();
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    await whenActionsDone(page);
    // Its name: Suo stores QC metrics of its own, so the result's keys are numbered (`obs/total_counts_2`).
    const name = await page.evaluate(() => window._cellucidCompute.results().find(each => each.method === 'qc-metrics').result);
    const panel = page.locator('#page-analysis-section');
    await panel.locator('#analysis-header-computed').click();
    const row = panel.locator(`.compute-result[data-result="${name}"]`);
    await expect(row).toBeVisible();
    const plot = row.locator('.compute-diagnostic-plot');
    /** The preview drawn: Plotly's figure committed in it, and for points their image painted. */
    const drawn = async points => {
      await expect(plot.locator('.js-plotly-plot .main-svg').first()).toBeVisible({ timeout: 120_000 });
      if (points) {
        await expect.poll(() => plot.evaluate(host => host.querySelector('image.cellucid-points')?.getAttribute('xlink:href')?.startsWith('data:image/png') ?? false), { timeout: 120_000 }).toBe(true);
      }
      await expect(row.locator('.compute-diagnostic-plot[aria-busy="true"], .analysis-preview-container[aria-busy="true"]')).toHaveCount(0);
      await waitForPageAtRest(page);
    };
    // The first plot of a page loads the plotting library and sets it up once, whatever it draws: that is the
    // library's cost, not the diagnostic's. The details are opened once for it and closed again.
    const header = row.locator('.compute-result-header');
    await header.click();
    await drawn(false);
    await header.click();
    await expect(plot).toHaveCount(0);
    await waitForPageAtRest(page);
    // Every task of the page's thread longer than a frame, from here on. The page is driven by its controls' names
    // in CSS, so the test's own look-ups (an accessible name computed over the sidebar) add no task of their own.
    await page.evaluate(() => {
      window.__longTasks = [];
      window.__longTaskObserver = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) window.__longTasks.push({ at: window.__doing, ms: Math.round(entry.duration) });
      });
      window.__longTaskObserver.observe({ type: 'longtask', buffered: false });
    });
    const doing = what => page.evaluate(now => { window.__doing = now; }, what);

    await doing('opening its details: the distributions of every cell');
    await header.click();
    await drawn(false);
    await doing('choosing another metric');
    // The second metric, its key numbered as the result's are.
    await row.locator('select[name="compute-diagnostic-metric"]').selectOption({ index: 1 });
    await drawn(false);
    await doing('choosing total counts against genes: a point a cell');
    await row.locator('select[name="compute-diagnostic-plot"]').selectOption('counts-genes-mt');
    await drawn(true);
    // The row and its plot as drawn, marked: a result landing beside them leaves both as they are.
    await page.evaluate(result => {
      const item = document.querySelector(`.compute-result[data-result="${result}"]`);
      item.__kept = true;
      item.querySelector('.compute-diagnostic-plot .js-plotly-plot').__kept = true;
    }, name);
    await doing('QC flags landing beside the open details');
    const flags = await act(page, 'compute.qc-flags', {});
    expect(flags.refused, flags.refused).toBeUndefined();
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    await whenActionsDone(page);
    await expect(panel.locator('.compute-result')).toHaveCount(2);
    await waitForPageAtRest(page);
    const kept = await page.evaluate(result => {
      const item = document.querySelector(`.compute-result[data-result="${result}"]`);
      return { row: item.__kept === true, plot: item.querySelector('.compute-diagnostic-plot .js-plotly-plot')?.__kept === true };
    }, name);
    const tasks = await page.evaluate(() => {
      window.__longTaskObserver.disconnect();
      return window.__longTasks;
    });
    console.log(`[compute-never-blocking] QC diagnostics of ${CELLS} cells drawn by ${renderer}; load ${os.loadavg().map(load => load.toFixed(1)).join(' ')}; tasks over a frame: ${JSON.stringify(tasks)}`);
    expect(kept, 'the open row and its plot are not drawn again when another result lands').toEqual({ row: true, plot: true });
    expect(tasks.filter(task => task.ms > FRAME_BUDGET_MS), 'every task of the page while its diagnostics draw').toEqual([]);
  } finally {
    server.close();
  }
});
