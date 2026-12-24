/**
 * Communication (`app/analysis/ui/analysis-types/communication-ui.js`),
 * walked from "nothing yet" to "these genes": the page names the row to run,
 * the run's notification brings a person back to its result, a square of the
 * matrix opens the interactions of its two cell types, a dot colors the
 * cells by its genes, the expanded view holds and saves the table, and a
 * second result stands beside the first as another ranking.
 *
 * 400 cells of four types in two batches, and the suite's own library
 * (`tests/fixtures/library/`), three of whose five pairs the data hold. What
 * is drawn is held to the rows in `analysis-communication.test.mjs`; the
 * method's own row is walked in `compute-communication.spec.mjs`. Each state
 * is held to the interface's rule at the sidebar's narrowest and widest
 * widths (`helpers/walk.mjs`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLUSTERING_CELLS } from './helpers/compute-first-class.mjs';
import { act, look, lookInWindow, openRows } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { emptyAreas } from './helpers/expanded-view.mjs';
import { linesUnderRun, resultFacts, resultLine } from './helpers/result-line.mjs';
import { shownPlot } from './helpers/shown-plot.mjs';
import { expect, test } from './helpers/test.mjs';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compute-clustering-first-class.h5ad');
const TYPES = ['B', 'T', 'NK', 'Mono'];

/** Where the plot draws the place `[column, row]` of its axes, on the page. */
const placeOn = (plot, place) => plot.evaluate((graph, [column, row]) => {
  const { xaxis, yaxis } = graph._fullLayout;
  const box = graph.getBoundingClientRect();
  return { x: box.left + xaxis._offset + xaxis.d2p(column), y: box.top + yaxis._offset + yaxis.d2p(row) };
}, place);

/** The pointer on the place `from`, then on `to` and pressed there at once, all within one look of the plot. */
const pressComingFrom = (plot, from, to) => plot.evaluate((graph, places) => {
  const at = (type, { x, y }, element = graph.querySelector('.nsewdrag')) => element.dispatchEvent(new MouseEvent(type, {
    bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, buttons: type === 'mousedown' ? 1 : 0,
  }));
  at('mousemove', places[0]);
  at('mousemove', places[1]);
  at('mousedown', places[1]);
  at('mouseup', places[1], document.querySelector('.dragcover'));
}, [from, to]);

/** What the page draws: the senders and receivers it was narrowed to, and each mark of its interactions with its place. */
const drawn = page => page.evaluate(() => {
  const { shown, data } = window._comparisonModule.getUI('communication').getLastResult();
  const across = data.columns?.length ?? 0;
  return {
    from: shown.options.from, to: shown.options.to,
    interactions: data.sets?.map(({ label }) => label) ?? null, pairs: data.columns?.map(({ name }) => name) ?? null,
    marks: (data.marks ?? []).flatMap((mark, at) => (mark === null ? [] : [{ column: at % across, row: Math.floor(at / across) }])),
  };
});

test('from no result to the genes of an interaction: the way to the run and back, a pair of types, a dot, the table, a second result and a window', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openRows(page, 'analysis-communication', { file: FILE, cells: CLUSTERING_CELLS });
  const panel = page.locator('#analysis-panel-communication');
  const plot = shownPlot(panel);
  const modal = page.locator('.analysis-modal.open');

  await test.step('with nothing computed the page says what to run and opens it; the finished run\'s notification comes back to its result', async () => {
    await page.locator('#analysis-header-communication').click();
    await expect(panel.locator('.analysis-run-row')).toContainText('Run Ligand-receptor first');
    await look(page, testInfo, 'communication-empty', 'communication');
    await panel.getByRole('button', { name: 'Open Ligand-receptor' }).click();
    const row = page.locator('#analysis-panel-ligand-receptor');
    await row.locator('.library-choice').click();
    await page.locator('.popup-menu').getByText('Pairs', { exact: true }).click();
    await row.locator('.compute-run').click();
    await idle(page);
    // Its own row is closed: it has read the result, and rests until a person opens it.
    await expect.poll(() => page.evaluate(() => window._comparisonModule.getUI('communication').getLastResult() !== null)).toBe(true);
    await expect(page.locator('#analysis-panel-communication')).not.toHaveAttribute('aria-busy', 'true');
    await page.locator('.notification').getByRole('button', { name: 'Show', exact: true }).click();
    await expect(resultLine(panel)).toHaveText(/^[\d,]+ of [\d,]+ interactions$/);
    expect(await linesUnderRun(panel)).toHaveLength(1);
    await expect(plot).toBeVisible();
    await look(page, testInfo, 'communication-pairs', 'communication');
    const { facts, close } = await resultFacts(page, panel);
    // The file has a table under LIANA's own name: this result stands beside it.
    expect(facts['Read from']).toContain('uns/liana_res_2, by cell_type');
    expect(facts.List).toContain('CC-BY-4.0');
    await close();
  });

  await test.step('a square pressed, the one under the plot\'s toolbar too, shows the interactions of its two types', async () => {
    await plot.evaluate(graph => graph.scrollIntoView({ block: 'center', inline: 'end' }));
    const last = await placeOn(plot, [TYPES.length - 1, 0]);
    const pressed = async () => {
      await expect.poll(async () => (await drawn(page)).from).not.toEqual({ mode: 'all' });
      const { from, to } = await drawn(page);
      expect([from, to]).toEqual([{ mode: 'subset', ids: [TYPES[0]] }, { mode: 'subset', ids: [TYPES.at(-1)] }]);
    };
    // Pressed as the pointer comes from the square beside it, it is the square pressed that opens.
    await pressComingFrom(plot, await placeOn(plot, [TYPES.length - 2, 1]), last);
    await pressed();
    await act(page, 'analysis.communication.set', { options: { show: 'pairs', from: { mode: 'all' }, to: { mode: 'all' } } });
    await expect.poll(async () => (await drawn(page)).from).toEqual({ mode: 'all' });
    await plot.evaluate(graph => graph.scrollIntoView({ block: 'center', inline: 'end' }));
    const { x, y } = await placeOn(plot, [TYPES.length - 1, 0]);
    await page.mouse.move(x - 6, y + 3);
    await page.mouse.click(x, y);
    await pressed();
    await act(page, 'analysis.communication.set', { options: { from: { mode: 'all' }, to: { mode: 'all' }, maxSpecificity: null } });
    await expect.poll(async () => (await drawn(page)).interactions?.length).toBe(3);
    await look(page, testInfo, 'communication-interactions', 'communication');
  });

  await test.step('a dot pressed offers its genes, and a gene pressed colors the cells', async () => {
    await expect(plot).toBeVisible();
    await plot.evaluate(graph => graph.scrollIntoView({ block: 'center', inline: 'start' }));
    const { marks: [{ column, row }], interactions } = await drawn(page);
    const dot = await placeOn(plot, [column, row]);
    await page.mouse.click(dot.x, dot.y);
    const genes = panel.locator('.interaction-genes').getByRole('button');
    await expect(genes.first()).toBeVisible();
    const [gene] = interactions[row].split(' → ');
    await look(page, testInfo, 'communication-genes', 'communication');
    await genes.first().click();
    await expect.poll(() => page.evaluate(() => window._cellucidState.getActiveField()?.key ?? null)).toBe(gene);
  });

  await test.step('the expanded view holds every interaction that passes, and saves them under whose list it was', async () => {
    await panel.getByRole('button', { name: /^Expand/ }).click();
    await expect(shownPlot(modal)).toBeVisible();
    await expect.poll(() => emptyAreas(modal)).toEqual([]);
    const { interactions } = await act(page, 'compute.interactions', { max_specificity_rank: null });
    await expect(modal.locator('.data-table tbody tr')).toHaveCount(interactions);
    await look(page, testInfo, 'communication-table', 'communication', { with: '.analysis-modal' });
    const download = page.waitForEvent('download');
    await modal.getByRole('button', { name: 'CSV' }).click();
    const file = await download;
    await expectDownloadNamed(file, /^Communication, .*, interactions\.csv$/);
    const lines = (await (await file.createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString('utf8'))).trim().split('\n');
    expect(lines.filter(line => line.startsWith('#')).join('\n')).toContain('CC-BY-4.0');
    expect(lines.filter(line => !line.startsWith('#'))).toHaveLength(1 + interactions);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
  });

  await test.step('a second result stands beside the first, each named by its cells, and the line says it is no test', async () => {
    const resource = await page.evaluate(() => window._cellucidCompute.results().find(row => row.method === 'liana').asked.params.resource);
    for (const batch of ['a', 'b']) await act(page, 'compute.liana', { groupby: 'cell_type', resource, cells: { field: 'batch', categories: [batch] }, key_added: `batch_${batch}` });
    await idle(page);
    await page.locator('#analysis-header-communication').scrollIntoViewIfNeeded();
    await panel.getByRole('button', { name: 'More options' }).click();
    await panel.getByRole('combobox', { name: 'Of', exact: true }).selectOption({ label: 'a · uns/batch_a' });
    await panel.getByRole('button', { name: 'Compare', exact: true }).click();
    await panel.getByRole('combobox', { name: 'Second result', exact: true }).selectOption({ label: 'b · uns/batch_b' });
    await expect(resultLine(panel)).toHaveText('Two rankings, not a test');
    const { pairs } = await drawn(page);
    expect(pairs.every((name, at) => name.endsWith(at % 2 === 0 ? ' · a' : ' · b'))).toBe(true);
    await look(page, testInfo, 'communication-two', 'communication');
    await panel.getByRole('button', { name: 'Pairs of types' }).click();
    await expect.poll(async () => (await drawn(page)).interactions).toBeNull();
    await expect(plot).toBeVisible();
    await look(page, testInfo, 'communication-two-pairs', 'communication');
  });

  await test.step('in a window of its own it draws the same results', async () => {
    const copy = page.locator('.analysis-mode[data-mode="communication"] .analysis-mode-copy-btn');
    await copy.evaluate(button => button.scrollIntoView({ block: 'center' }));
    await copy.click();
    const window = page.locator('.analysis-window-panel[data-analysis-mode="communication"]');
    await expect(resultLine(window)).toHaveText('Two rankings, not a test');
    await expect(shownPlot(window)).toBeVisible();
    await lookInWindow(page, testInfo, 'communication-window', 'communication');
  });
});
