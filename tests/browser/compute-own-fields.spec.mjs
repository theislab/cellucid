/**
 * A field of the person's own through Compute (`app/compute/own-fields.js`,
 * `app/compute/own-groups.js`), walked on Pancreas as a person walks it:
 *
 * - three groups lassoed into three highlight pages, a field made of the
 *   pages, and PAGA by it: its Groups select lists the field under Your
 *   fields, its graph is drawn on the plot;
 * - the field and a category renamed: the result is up to date, and the
 *   graph, its table and its details take the new names;
 * - two of its categories merged: the result is out of date and says which
 *   step did it, the graph is drawn nowhere and says why; Undo draws it
 *   again; after Redo, Run again computes it by the groups there are now;
 * - the state saved and loaded in another tab: the same results, up to
 *   date, the graph drawn;
 * - two clusters of the dataset joined by a line on the plot, and a cut
 *   across a cluster of the field that makes: the refinement is of that
 *   field, the other clusters in its colors; a dendrogram by that field
 *   orders the dot plot of its groups, a category renamed since, and orders
 *   nothing once two of them are merged.
 */
import { readFile } from 'node:fs/promises';

import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { act, look } from './helpers/compute-rows.mjs';
import { idle, openRow, resultsOf } from './helpers/compute-workflow.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { coloredBy, cutCluster, drawLine, headStep, heartOf, largest, openDrawing, picturePlot, placesByCategory } from './helpers/drawing-gestures.mjs';
import { openPancreas } from './helpers/pancreas-sample.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { armSelection, readyForGesture } from './helpers/selection-gesture.mjs';
import { clickLoadSession, clickSaveSession } from './helpers/session-buttons.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { lookAt } from './helpers/walk.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { JOIN_END_PX } from '../../assets/js/app/compute/ui/gestures/join.js';

const SPEC = 'compute-own-fields';
const CELLS = 3696;
const CLUSTERS = Object.freeze({ source: 'obs', key: 'clusters' });
/** The heading a select lists the person's own fields under. */
const YOURS = 'Your fields';
/** How long a computation may take on a loaded runner. */
const COMPUTED = 180_000;
/** Half the side of the square a group is lassoed in, in CSS pixels. */
const LASSO_HALF = 45;

const overlay = page => ({
  enabled: page.locator('#paga-overlay-enabled'),
  line: page.locator('#paga-overlay-info .status-line'),
  detail: page.locator('#paga-overlay-info .status-line-detail'),
});

/** How many groups the graph on the plot is of, as its line counts them; 0 where nothing is drawn. */
const nodesDrawn = async page => Number(/^(\d+) groups?/.exec(await overlay(page).line.textContent() ?? '')?.[1] ?? 0);

const overlayLook = { subject: '#paga-overlay-controls', oneLine: '#paga-overlay-info .status-line', oneRow: '#paga-overlay-controls .slider-row' };

/** A select's headings, each with the names under it. */
const headingsOf = select => select.evaluate(element => [...element.querySelectorAll('optgroup')].map(group => [group.label, [...group.children].map(option => option.textContent)]));

/** A result's row of the Computed list, its details open. */
async function resultRow(page, name) {
  const region = await openRow(page, 'computed');
  const row = region.locator(`.compute-result[data-result="${name}"]`);
  const header = row.locator('.compute-result-header');
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
  return row;
}

/** Change the page by an action, and wait until what follows of it is drawn. */
async function step(page, type, params) {
  const outcome = await act(page, type, params);
  expect(outcome.refused, `${type} ${JSON.stringify(params)}`).toBeUndefined();
  await idle(page);
  await readyForGesture(page);
  return outcome;
}

/** Lasso the cells around `at` into the page shown. */
async function lasso(page, at) {
  const [left, right, top, bottom] = [at.x - LASSO_HALF, at.x + LASSO_HALF, at.y - LASSO_HALF, at.y + LASSO_HALF];
  await armSelection(page, 'lasso', async () => {
    await page.mouse.move(left, top);
    await page.keyboard.down('Alt');
    await page.mouse.down();
    for (const [x, y] of [[right, top], [right, bottom], [left, bottom], [left, top + 2]]) await page.mouse.move(x, y, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up('Alt');
  });
  await page.locator('#lasso-confirm-btn').click();
  await whenActionsDone(page);
}

test.describe('a field of the person\'s own through Compute, on Pancreas', () => {
  skipWithoutSample(test, 'pancreas');

  test('three lassoed groups made a field, PAGA by it drawn, followed through a rename, a merge, its Undo and Run again, and loaded in another tab', async ({ page, context }, testInfo) => {
    test.setTimeout(600_000);
    const opened = await openPancreas(page, SPEC, CELLS);
    try {
      await step(page, 'color.by', { field: CLUSTERS });

      await test.step('three groups lassoed, a page each, and a field made of the pages', async () => {
        const groups = largest(await placesByCategory(page, 'live')).slice(0, 3).map(([name]) => name);
        await page.locator('.highlight-mode-btn[data-mode="lasso"]').click();
        for (const [at, name] of groups.entries()) {
          if (at > 0) await step(page, 'highlight.page.create', { name: `Page ${at + 1}` });
          await lasso(page, await heartOf(page, 'live', name, LASSO_HALF));
        }
        await page.evaluate(() => { document.getElementById('highlighted-cells-section').open = true; });
        const builder = page.locator('#cat-builder-panel');
        if (!(await builder.isVisible())) await page.locator('#cat-builder-accordion-item .disclosure-header').click();
        for (const at of [1, 2, 3]) {
          await page.locator('#cat-builder-page-select').selectOption({ label: `Page ${at}` });
          await page.locator('#cat-builder-add-page').click();
        }
        await page.locator('#cat-builder-name').fill('My groups');
        await page.locator('#cat-builder-confirm').click();
        await expect.poll(() => coloredBy(page)).toBe('My groups');
        await readyForGesture(page);
        await picturePlot(page, testInfo, SPEC, 'field-made');
      });
      const mine = { source: 'obs', key: 'My groups' };
      const categories = await page.evaluate(() => [...window._cellucidState.getActiveField().categories]);
      expect(categories.slice(0, 3)).toEqual(['Page 1', 'Page 2', 'Page 3']);

      await test.step('PAGA\'s Groups lists the field under Your fields; run by it, its graph is drawn', async () => {
        const region = await openRow(page, 'trajectory');
        await region.getByRole('combobox', { name: 'Method' }).selectOption('paga');
        const groups = region.getByRole('combobox', { name: 'Groups', exact: true });
        expect(await headingsOf(groups)).toEqual([[YOURS, ['My groups']]]);
        // So does the field of a root, and of some categories the run is of.
        const cells = region.getByRole('combobox', { name: 'Cells', exact: true });
        await cells.selectOption({ label: 'Categories of…' });
        expect(await headingsOf(region.getByRole('combobox', { name: 'Cells: field' }))).toEqual([[YOURS, ['My groups']]]);
        await cells.selectOption('all');
        await region.getByRole('combobox', { name: 'Method' }).selectOption('dpt');
        expect(await headingsOf(region.getByRole('combobox', { name: 'Root: field' }))).toEqual([[YOURS, ['My groups']]]);
        await look(page, testInfo, 'root-field', 'trajectory');
        await region.getByRole('combobox', { name: 'Method' }).selectOption('paga');
        await groups.selectOption({ label: 'My groups' });
        const run = region.locator('.compute-run');
        await expect(run).toBeEnabled();
        await look(page, testInfo, 'paga-priced', 'trajectory');
        await run.click();
        await expect.poll(async () => (await resultsOf(page))['uns/paga'], { timeout: COMPUTED }).toBe('ready');
        await idle(page);
        await readyForGesture(page);
        await expect(overlay(page).enabled, 'Show when done draws it').toBeChecked();
        await expect.poll(() => nodesDrawn(page)).toBe(categories.length);
        await picturePlot(page, testInfo, SPEC, 'paga-drawn');
        await lookAt(page, testInfo, 'overlay-drawn', overlayLook);
      });

      await test.step('the field and a category renamed: nothing out of date, the new names everywhere', async () => {
        await step(page, 'field.rename', { field: mine, name: 'Lineage' });
        mine.key = 'Lineage';
        await step(page, 'category.rename', { field: mine, category: 'Page 1', name: 'Ductal side' });
        expect((await resultsOf(page))['uns/paga']).toBe('ready');
        await expect.poll(() => nodesDrawn(page)).toBe(categories.length);
        const read = await act(page, 'compute.result', { result: 'uns/paga' });
        expect(JSON.stringify(read.tables)).toContain('Ductal side');
        const row = await resultRow(page, 'uns/paga');
        await expect(row.locator('.compute-result-details')).toContainText('Lineage (your field)');
        await look(page, testInfo, 'renamed', 'computed', { at: '.compute-result[data-result="uns/paga"]' });
        await picturePlot(page, testInfo, SPEC, 'renamed');
      });

      await test.step('two groups merged: out of date, by which step, and drawn nowhere with why; Undo draws it again', async () => {
        await step(page, 'category.merge', { field: mine, category: 'Page 2', into: 'Page 3' });
        expect((await resultsOf(page))['uns/paga']).toBe('out-of-date');
        await expect.poll(() => nodesDrawn(page)).toBe(0);
        await expect(overlay(page).line).toContainText('Lineage');
        await expect(overlay(page).enabled, 'the switch is left as it is set').toBeChecked();
        await page.locator('#paga-overlay-info .info-btn').click();
        await lookAt(page, testInfo, 'overlay-changed', { ...overlayLook, beside: '#paga-overlay-info .info-tooltip' });
        await page.keyboard.press('Escape');
        await resultRow(page, 'uns/paga');
        await look(page, testInfo, 'out-of-date', 'computed', { at: '.compute-result[data-result="uns/paga"]' });
        await step(page, 'history.undo', {});
        expect((await resultsOf(page))['uns/paga']).toBe('ready');
        await expect.poll(() => nodesDrawn(page)).toBe(categories.length);
      });

      await test.step('merged again, Run again computes it by the groups there are now', async () => {
        await step(page, 'history.redo', {});
        expect((await resultsOf(page))['uns/paga']).toBe('out-of-date');
        const row = await resultRow(page, 'uns/paga');
        await row.getByRole('button', { name: 'Run uns/paga again' }).click();
        await expect.poll(async () => (await resultsOf(page))['uns/paga'], { timeout: COMPUTED }).toBe('ready');
        await idle(page);
        await readyForGesture(page);
        await expect.poll(() => nodesDrawn(page)).toBe(categories.length - 1);
        await picturePlot(page, testInfo, SPEC, 'run-again');
      });

      await test.step('saved, and loaded in another tab: up to date there, and drawn', async () => {
        const results = await resultsOf(page);
        await page.locator('#state-section').evaluate(section => { section.open = true; });
        const download = page.waitForEvent('download');
        await clickSaveSession(page);
        const bytes = await readFile(await (await download).path());
        const other = await context.newPage();
        await other.goto(page.url(), { waitUntil: 'domcontentloaded' });
        await dismissWelcome(other);
        await expect.poll(() => other.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 120_000 }).toBe(CELLS);
        await waitForHistory(other);
        await whenActionsDone(other);
        await waitForPageAtRest(other);
        await openCollapsedPanels(other);
        const chooser = other.waitForEvent('filechooser');
        await clickLoadSession(other);
        await (await chooser).setFiles({ name: 'own-field.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
        await expect.poll(() => resultsOf(other), { timeout: 60_000 }).toEqual(results);
        await expect.poll(() => nodesDrawn(other), { timeout: 60_000 }).toBe(categories.length - 1);
        await picturePlot(other, testInfo, SPEC, 'loaded');
        await closePageWithApplicationRetirement(other);
      });
    } finally {
      await opened.close();
    }
  });

  test('two clusters joined by a line, then a cut across a cluster of the field that makes: the refinement is of that field, in its colors; a dendrogram by it orders its dot plot while its cells keep their groups', async ({ page }, testInfo) => {
    test.setTimeout(900_000);
    const opened = await openPancreas(page, `${SPEC}-gestures`, CELLS);
    try {
      await step(page, 'color.by', { field: CLUSTERS });
      const { toggle, status, tool } = await openDrawing(page);
      await toggle.click();
      await tool('Join').click();
      await readyForGesture(page);
      const [[first], [second]] = largest(await placesByCategory(page, 'live'));
      await drawLine(page, { from: await heartOf(page, 'live', first, JOIN_END_PX), to: await heartOf(page, 'live', second, JOIN_END_PX) });
      await expect(status).toHaveAttribute('data-reason', 'joined', { timeout: 60_000 });
      await idle(page);
      const joined = await coloredBy(page);
      expect(joined).not.toBe(CLUSTERS.key);
      expect(await page.evaluate(() => window._cellucidState.getActiveField()._isUserDefined)).toBe(true);
      const colorsOf = () => page.evaluate(async () => {
        const field = window._cellucidState.getActiveField();
        const { getActions } = await import('/assets/js/app/actions/index.js');
        await getActions().whenPrepared();
        return Object.fromEntries(field.categories.map((name, code) => [name, window._cellucidState.getColorForCategory(field, code).map(part => Math.round(part * 255))]));
      });
      const shown = await colorsOf();
      await picturePlot(page, testInfo, SPEC, 'joined');

      await tool('Cut').click();
      const { cut } = await cutCluster(page, status, { timeout: COMPUTED });
      await idle(page);
      const { type, params } = await headStep(page);
      expect([type, params.restrict_to]).toEqual(['compute.leiden', { field: joined, categories: [cut] }]);
      expect(await coloredBy(page)).toBe('leiden_R');
      const refined = await colorsOf();
      for (const [name, color] of Object.entries(shown)) if (name !== cut) expect(refined[name], `${name} keeps its color`).toEqual(color);
      await look(page, testInfo, 'cut-own', 'clustering');
      await picturePlot(page, testInfo, SPEC, 'cut-own');

      const field = { source: 'obs', key: joined };
      await step(page, 'compute.dendrogram', { groupby: joined });
      const leaves = await page.evaluate(async key => (await window._comparisonModule.computedResults().readUns([key])).categories_ordered, `dendrogram_${joined}`);
      const [other] = leaves.filter(name => name !== cut);
      await step(page, 'category.rename', { field, category: other, name: 'Named since' });
      await step(page, 'analysis.dotplot.set', { options: { groupBy: joined, groupOrder: 'dendrogram', geneSets: [{ name: 'Genes', genes: ['Ins1', 'Gcg', 'Sox9', 'Top2a'] }] } });
      const panel = await openRow(page, 'dotplot');
      const line = panel.locator('.analysis-result-line');
      const groupsDrawn = async () => {
        await step(page, 'analysis.run', { analysis: 'dotplot' });
        return page.evaluate(() => window._comparisonModule.getUI('dotplot')._lastResult.data.groups);
      };
      expect(await groupsDrawn()).toEqual(leaves.map(name => (name === other ? 'Named since' : name)));
      await expect(line).toHaveAttribute('data-tone', 'muted');
      await look(page, testInfo, 'dotplot-ordered', 'dotplot');
      await step(page, 'category.merge', { field, category: 'Named since', into: cut });
      await groupsDrawn();
      await expect(line, 'the order asked for is not there: the line says so').not.toHaveAttribute('data-tone', 'muted');
      await look(page, testInfo, 'dotplot-changed', 'dotplot');
    } finally {
      await opened.close();
    }
  });
});
