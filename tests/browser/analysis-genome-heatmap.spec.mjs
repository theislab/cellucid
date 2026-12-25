/**
 * Genome heatmap (`app/analysis/ui/analysis-types/genome-heatmap-ui.js`),
 * walked from "nothing yet" to "these cells carry it": the page names the
 * row to run, the run's notification brings a person back to its result
 * with the map colored by the score, a square colors the cells by its
 * chromosome arm, the expanded view holds and saves the table, the cells are
 * clustered by their copy number and shown by those clusters, and the groups
 * and chromosomes drawn are chosen.
 *
 * 400 cells of four types and the suite's own library
 * (`tests/fixtures/library/`), whose positions the data's genes have. What
 * is drawn is held to the table in `analysis-genome-heatmap.test.mjs`; the
 * method's numbers in `compute-validation-copy-number.test.mjs`. Each state
 * is held to the interface's rule at the sidebar's narrowest and widest
 * widths (`helpers/walk.mjs`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLUSTERING_CELLS } from './helpers/compute-first-class.mjs';
import { act, look, openRows } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { emptyAreas } from './helpers/expanded-view.mjs';
import { linesUnderRun, resultFacts, resultLine } from './helpers/result-line.mjs';
import { shownPlot } from './helpers/shown-plot.mjs';
import { expect, test } from './helpers/test.mjs';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compute-clustering-first-class.h5ad');

/** Where the first square of a row stands on the page, and what the page draws. */
const drawn = (page, row = 0) => page.evaluate(async at => {
  const { data } = window._comparisonModule.getUI('genomeHeatmap').getLastResult();
  const plot = [...document.querySelectorAll('#analysis-panel-genomeHeatmap .js-plotly-plot')].at(-1);
  const { xaxis, yaxis } = plot._fullLayout;
  const box = plot.getBoundingClientRect();
  // The bands of the plot, from the top: the rows of the trace that hold a number.
  const { z, y } = plot._fullData[0];
  const bands = z.flatMap((values, place) => (values.some(value => value !== null) ? [(y[place] + y[place + 1]) / 2] : []));
  return {
    rows: data.rows.map(({ name }) => name), chromosomes: data.chromosomes.map(({ name }) => name), arms: data.arms.map(({ name }) => name),
    at: { x: box.left + xaxis._offset + xaxis.d2p(0.5), y: box.top + yaxis._offset + yaxis.d2p(bands[at]) },
  };
}, row);

test('from no result to the cells that carry a change: the way to the run and back, a square, the table, and what is drawn', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openRows(page, 'analysis-genome-heatmap', { file: FILE, cells: CLUSTERING_CELLS });
  const panel = page.locator('#analysis-panel-genomeHeatmap');
  const plot = shownPlot(panel);
  const modal = page.locator('.analysis-modal.open');
  const colored = () => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null);

  await test.step('with nothing computed the page says what to run and opens it; the finished run\'s notification comes back to its result', async () => {
    await page.locator('#analysis-header-genomeHeatmap').click();
    await expect(panel.locator('.analysis-run-row')).toContainText('Run Copy number first');
    await look(page, testInfo, 'genome-heatmap-empty', 'genomeHeatmap');
    await panel.getByRole('button', { name: 'Open Copy number' }).click();
    await expect(page.locator('#analysis-panel-scores')).toContainText('Copy number');
    await act(page, 'compute.copy-number', { reference: { field: 'cell_type', categories: ['B', 'NK'] }, groupby: 'cell_type', positions: 'gene-positions-human', window_size: 2, step: 1, n_comps: 4 });
    await idle(page);
    await page.locator('.notification').getByRole('button', { name: 'Show', exact: true }).click();
    await expect(resultLine(panel)).toHaveText(/^4 groups · \d+ windows$/);
    await expect.poll(colored, 'and the map shows the score').toMatch(/^cnv.*_score$/);
    expect(await linesUnderRun(panel)).toHaveLength(1);
    await expect(plot).toBeVisible();
    expect((await drawn(page)).rows).toEqual(['T', 'Mono', 'B', 'NK']);
    await look(page, testInfo, 'genome-heatmap', 'genomeHeatmap');
    const { facts, close } = await resultFacts(page, panel);
    expect(facts['Normal cells']).toBe('"B" and "NK" of cell_type, below the line.');
    expect(facts['It says']).toContain('not a measurement of DNA');
    await close();
  });

  await test.step('a square pressed colors the cells by its chromosome arm, a normal type\'s too', async () => {
    for (const row of [0, 3]) {
      await plot.evaluate(graph => graph.scrollIntoView({ block: 'center' }));
      const { at, arms } = await drawn(page, row);
      await act(page, 'color.by', { field: null });
      await page.mouse.click(at.x, at.y);
      await expect.poll(colored).toMatch(new RegExp(`_arms\\[${arms[0]}\\]$`));
    }
  });

  await test.step('the expanded view holds every arm of every group, and saves every window under whose positions they are', async () => {
    await panel.getByRole('button', { name: /^Expand/ }).click();
    await expect(shownPlot(modal)).toBeVisible();
    await expect.poll(() => emptyAreas(modal)).toEqual([]);
    const { rows, arms } = await drawn(page);
    await expect(modal.locator('.data-table tbody tr')).toHaveCount(rows.length * arms.length);
    // An arm of the table colors the cells the view hides, and the line at its files says so.
    const arm = modal.locator('.data-table tbody .analysis-gene-link').first();
    await arm.click();
    await expect(modal.locator('.press-answer .status-line')).toHaveText(`Map colored by ${await arm.textContent()}`);
    await look(page, testInfo, 'genome-heatmap-table', 'genomeHeatmap', { with: '.analysis-modal' });
    const download = page.waitForEvent('download');
    await modal.getByRole('button', { name: 'CSV' }).click();
    const file = await download;
    await expectDownloadNamed(file, /^Genome heatmap, .*\.csv$/);
    const lines = (await (await file.createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString('utf8'))).trim().split('\n');
    expect(lines.filter(line => line.startsWith('#')).join('\n')).toContain('CC-BY-4.0');
    expect(lines.find(line => !line.startsWith('#'))).toBe('group,chromosome,arm,start,end,genes,mean');
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  });

  await test.step('the cells are clustered by their copy number after a word on what will be computed, and the clusters shown on the map and as the rows', async () => {
    const button = panel.getByRole('button', { name: 'Cluster by copy number' });
    await button.click();
    const dialog = page.locator('dialog.confirm-dialog');
    await expect(dialog).toContainText('leiden_cnv');
    await look(page, testInfo, 'genome-heatmap-cluster', 'genomeHeatmap', { with: 'dialog.confirm-dialog' });
    await dialog.getByRole('button', { name: 'Compute', exact: true }).click();
    await page.locator('.notification').filter({ hasText: 'Cluster by copy number' }).getByRole('button', { name: 'Show', exact: true }).click();
    await expect(resultLine(panel)).toHaveText(/^\d+ groups? · \d+ arms?$/);
    await expect.poll(colored).toMatch(/^leiden_cnv/);
    const { rows } = await drawn(page);
    expect(rows).toEqual(await page.evaluate(() => window._cellucidState.getActiveField().categories));
    await expect(button, 'nothing is left to compute').toHaveCount(0);
    await look(page, testInfo, 'genome-heatmap-clusters', 'genomeHeatmap');
    await act(page, 'analysis.genome-heatmap.set', { options: { by: '' } });
  });

  await test.step('the groups and the chromosomes drawn are chosen, by a person as by an agent', async () => {
    await act(page, 'analysis.genome-heatmap.set', { options: { rows: { mode: 'subset', ids: ['T', 'B'] }, chromosomes: { mode: 'subset', ids: ['12'] } } });
    await expect(resultLine(panel)).toHaveText(/^2 groups · \d+ windows?$/);
    const { rows, chromosomes } = await drawn(page);
    expect([rows, chromosomes]).toEqual([['T', 'B'], ['12']]);
    await look(page, testInfo, 'genome-heatmap-chosen', 'genomeHeatmap');
  });
});
