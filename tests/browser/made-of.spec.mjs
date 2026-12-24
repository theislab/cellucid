/**
 * Two groups merged under results made of them, as a person meets it: the
 * marker genes, a comparison and an enrichment by a field of their own on
 * the page, a figure of them beside it.
 *
 * - Each of them says it is out of date, in its panel, in a window, in its
 *   expanded view and on the figure page, and the marker genes' (i) says what
 *   changed. Undo makes each what it was, with nothing run again.
 * - Another color or name of a group is no such change: the results have it at
 *   once, and only the pictures of the figure page, which draw the group, say
 *   they show the one before.
 * - Two groups the comparison did not read made one: it alone stays up to
 *   date, on its line, on the figure page and in the History.
 * - Another matrix closes the results and says how many; Undo brings them back.
 *
 * Every change against every result is `tests/made-of-contract.test.mjs`'s;
 * what only a page shows is that everything open follows one change.
 */
import { act, headStep, look, openRows, SAMPLES_CELLS, SAMPLES_FIXTURE } from './helpers/compute-rows.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { resultFacts, resultLine } from './helpers/result-line.mjs';
import { expect, test } from './helpers/test.mjs';
import { lookAt } from './helpers/walk.mjs';

const TYPES = { source: 'obs', key: 'types' };
const only = (...ids) => ({ mode: 'subset', ids });
/** Each result, as it is made: the analysis, its row, its settings. */
const RESULTS = [
  ['markers', 'genesPanel', { groupBy: 'types' }],
  ['differential', 'differential', { compare: 'categories', field: 'types', categoriesA: only('T'), categoriesB: only('B') }],
  ['enrichment', 'enrichment', { source: 'markers', method: 'ora', minSize: 1, minCells: 0, geneSets: { name: 'Own', sets: [{ name: 'B cells', genes: ['MS4A1', 'CD79A', 'CD79B'] }, { name: 'T cells', genes: ['CD3E', 'CD3D', 'IL7R'] }] } }],
];

test('two groups merged put every result made of them out of date wherever it stands, undo gives them back, and a new color or name is taken as it is', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const done = async (type, params) => {
    const outcome = await act(page, type, params);
    expect(outcome.refused, type).toBeUndefined();
    await whenActionsDone(page);
    return outcome;
  };
  const { region } = await openRows(page, 'made-of', { file: SAMPLES_FIXTURE, cells: SAMPLES_CELLS });
  await done('field.duplicate', { field: { source: 'obs', key: 'cell_type' }, name: 'types' });
  await done('color.by', { field: TYPES });
  const runs = {};
  for (const [analysis, , options] of RESULTS) {
    await done(`analysis.${analysis}.set`, { options });
    await done('analysis.run', { analysis });
    runs[analysis] = await headStep(page);
    await done('figure.panel.add', { analysis });
  }
  await done('figure.panel.add', { view: 'View 1' });
  await page.locator('#figure-export-section > summary').click();
  await page.locator('#figure-page-open').click();
  const status = page.locator('.figure-page-window .status-line');
  await expect(status).toHaveText(/^4 panels/);

  const markers = region('genesPanel');
  /** Whether each result says it is out of date, on its line, and its run in the History; `but`: the ones that say the other. */
  const each = async (stale, but = []) => {
    for (const [analysis, row] of RESULTS) {
      await done('analysis.open', { analysis });
      await expect(resultLine(region(row)), analysis).toHaveAttribute('data-stale', String(but.includes(analysis) ? !stale : stale));
    }
    const said = (await act(page, 'history.stale')).stale.map(({ step }) => step);
    expect(Object.keys(runs).filter(analysis => said.includes(runs[analysis]))).toEqual(Object.keys(runs).filter(analysis => but.includes(analysis) !== stale));
  };
  await each(false);

  // Merged while the marker genes are looked at large: that view says it, and all the others.
  await done('analysis.open', { analysis: 'markers' });
  await markers.getByRole('button', { name: /Expand/ }).click();
  const expanded = page.locator('.analysis-modal.open');
  await expect(expanded.locator('.analysis-result-line')).toHaveAttribute('data-stale', 'false');
  await done('category.merge', { field: TYPES, category: 'NK', into: 'T' });
  await expect(expanded.locator('.analysis-result-line')).toHaveAttribute('data-stale', 'true');
  await expect(expanded.locator('.analysis-result-line')).toContainText('Out of date');
  // The line takes nothing from the plot: all of it still stands in the view.
  expect(await expanded.locator('.analysis-modal-plot-section').evaluate(plot => plot.scrollHeight - plot.clientHeight)).toBe(0);
  await lookAt(page, testInfo, 'expanded-out-of-date', { subject: '.analysis-modal.open', box: '.analysis-modal.open', oneLine: '.analysis-result-line', widths: 'as-is' });
  await page.keyboard.press('Escape');
  await expect(expanded).toHaveCount(0);
  await each(true);
  await done('analysis.open', { analysis: 'markers' });
  const about = await resultFacts(page, markers);
  expect(about.facts['Out of date']).toContain('types');
  await look(page, testInfo, 'markers-out-of-date', 'genesPanel', { with: '[role="dialog"][aria-label="About the result shown"]' });
  await about.close();
  await expect(status).toHaveText(/ · all out of date( · |$)/);
  await lookAt(page, testInfo, 'figure-out-of-date', { subject: '.figure-page-window', box: '.figure-page-frame', oneLine: '.status-line', widths: 'as-is' });

  await done('history.undo');
  await each(false);
  await expect(status).not.toHaveText(/out of date/);

  // Another color and another name: the results are what they were, under them; the pictures were drawn with the ones before.
  await done('color.category', { field: TYPES, category: 'T', color: '#123456' });
  await done('category.rename', { field: TYPES, category: 'NK', name: 'Killer' });
  await each(false);
  await done('analysis.open', { analysis: 'markers' });
  await expect(markers.locator('.js-plotly-plot').first()).toContainText('Killer');
  await expect(status).toHaveText(/ out of date( · |$)/);
  await page.locator('.figure-page-window').getByRole('button', { name: 'Update', exact: true }).click();
  await expect(status).not.toHaveText(/out of date/);

  // Two groups the comparison of T with B did not read: every other result and the view show them.
  await done('category.merge', { field: TYPES, category: 'Mono', into: 'Killer' });
  await each(true, ['differential']);
  await expect(status).toHaveText(/ · a, c, d out of date( · |$)/);
  await done('history.undo');
  await each(false);

  // Another matrix: the results close, which is said, and Undo has them again.
  const closed = await done('mapping.set', { expression: 'layer:decontXcounts' });
  expect(closed.closed_results).toBe(3);
  await expect(page.locator('.notification', { hasText: '3 analysis results closed; Undo brings them back.' })).toBeVisible();
  await done('history.undo');
  await each(false);
});
