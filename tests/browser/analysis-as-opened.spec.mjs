/**
 * What an analysis opened with is what its first step says.
 *
 * An analysis nobody chose anything in is no part of the recorded state, and
 * it keeps what it took from the page as it opened (the field the cells were
 * colored by) when the page moves on. So the first step that acts on it says
 * it (`opened`, `app/actions/definitions/analysis.js`), and a replay sets it
 * before it applies the step.
 *
 * Each analysis that opens from outside itself is opened while the cells are
 * colored by one field and acted on while they are colored by another: by
 * the person's own Run, by an agent's, or by an option chosen first. One Undo
 * takes the step back and leaves the form as it was; the history checked
 * again gives the same results on the same dataset, in the page that made
 * them and in one that opens its session file; on another dataset the field
 * is missed by its name, and another is used where one is named for it.
 *
 * Opening a row is looking at it: it changes nothing of an analysis whose
 * options were set before its row was ever opened, or that was open while the
 * first cells were highlighted, and makes no step.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ANALYSIS_MODES } from '../../assets/js/app/analysis/options/analysis-modes.js';
import { optionsFromOutside } from '../../assets/js/app/analysis/options/opened-settings.js';
import { runForItsResult } from './helpers/analysis-run.mjs';
import { waitForDatasetReady, waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { clickLoadSession, clickSaveSession } from './helpers/session-buttons.mjs';
import { waitForHistory, whenHistoryKept } from './helpers/state-history.mjs';
import { expect, test } from './helpers/test.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

const CELLS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compute-clustering-first-class.h5ad');
const NAME = 'compute-clustering-first-class';
const OPENED_BY = 'leiden_R';
const COLORED_AFTER = 'phase';

/** The option that holds the field each analysis opened with, and the options its first step sets: none, and its Run is the first. */
const FIRST = Object.freeze({
  markers: { option: 'groupBy' },
  differential: { set: { categoriesA: { mode: 'subset', ids: ['B'] }, categoriesB: { mode: 'subset', ids: ['Mono'] } }, option: 'field' },
  dotplot: { set: { geneSets: [{ name: 'B', genes: ['MS4A1', 'CD79A'] }] }, option: 'groupBy' },
  samples: { set: { samples: 'majority_voting', minCellsPerSample: 1 }, option: 'cellTypes' },
  composition: { set: { values: 'count' }, option: 'cellTypes' },
  clones: { set: { clones: 'majority_voting', samples: '', minCells: 2 }, option: 'groups' },
});

const dispatch = (page, type, params = {}, meta = undefined) => page.evaluate(async ([actionType, actionParams, by]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  return (await getActions().dispatch(actionType, actionParams, by)).outcome ?? {};
}, [type, params, meta]);
const colorBy = (page, key) => dispatch(page, 'color.by', { field: { source: 'obs', key } });

/** The form of an analysis, and whether nothing was chosen in it. */
const formOf = (page, analysis) => page.evaluate(id => {
  const panel = window._comparisonModule;
  return { options: panel.getPanelUI(id).getOptions(), untouched: panel.isUntouched(id) };
}, ANALYSIS_MODES.find(mode => mode.name === analysis).id);

/** The steps of the branch shown, oldest first, without the opening: a step taken after an undo starts another branch. */
const stepsOf = page => page.evaluate(() => {
  const { active } = window._cellucidHistories.current();
  const path = [];
  for (let step = active.steps.get(active.headId); step.parent !== null; step = active.steps.get(step.parent)) path.unshift(step);
  return path.map(({ id, type, params, status, label }) => ({ id, type, params, status, label }));
});
const branchShown = page => page.evaluate(() => window._cellucidHistories.current().active.activeBranch);

const openPage = async page => {
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=analysis-as-opened`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await waitForDatasetReady(page, 120);
  await waitForHistory(page, { dataset: 'Current UI fixture' });
};
const openCells = async page => {
  await chooseFiles(page.locator('#user-data-file-input'), CELLS);
  await expect(page.locator('#dataset-name')).toHaveText(NAME);
  await waitForDatasetReady(page, 400);
  await waitForHistory(page, { dataset: NAME });
};

test('the first step on an analysis says what it had opened with: undone, checked again, from a session file and on another dataset', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  // Every analysis that takes a field from outside is walked; Enrichment takes the other analyses' results.
  expect(Object.keys(FIRST).sort()).toEqual(ANALYSIS_MODES.filter(mode => mode.name !== 'enrichment' && optionsFromOutside(mode).length > 0).map(mode => mode.name).sort());

  await openPage(page);
  await openCells(page);

  const byAgent = { origin: 'agent', agent: 'Claude' };
  for (const [analysis, { set, option }] of Object.entries(FIRST)) {
    const mode = ANALYSIS_MODES.find(each => each.name === analysis);
    await colorBy(page, OPENED_BY);
    await dispatch(page, 'analysis.open', { analysis });
    await colorBy(page, COLORED_AFTER);
    const opened = await formOf(page, analysis);
    expect(opened.untouched, analysis).toBe(true);
    expect(opened.options[option], analysis).toBe(OPENED_BY);

    const setting = `analysis.${analysis}.set`;
    const first = set === undefined
      ? [
        ['its Run, pressed', 'analysis.run', () => runForItsResult(page.locator(`#analysis-panel-${mode.id}`), `Run ${mode.title.toLowerCase()}`)],
        ['its Run, by an agent', 'analysis.run', () => dispatch(page, 'analysis.run', { analysis }, byAgent)],
        ['a window of it', 'analysis.open', () => dispatch(page, 'analysis.open', { analysis, window: true })],
      ]
      : [
        ['an option chosen', setting, () => dispatch(page, setting, { options: set })],
        ['an option chosen by an agent', setting, () => dispatch(page, setting, { options: set }, byAgent)],
      ];
    for (const [how, type, act] of first) {
      await test.step(`${analysis}: ${how}`, async () => {
        const before = (await stepsOf(page)).length;
        await act();
        // A result is shown before its step is recorded.
        await expect.poll(async () => (await stepsOf(page)).length).toBeGreaterThan(before);
        const taken = (await stepsOf(page)).slice(before);
        expect(taken.map(step => step.type)).toEqual([type]);
        expect(taken[0].params.opened[analysis][option]).toBe(OPENED_BY);
        expect(taken[0].label).not.toContain(OPENED_BY);
        // One Undo, and the form is as it was: nothing chosen in it, and what it had opened with.
        await dispatch(page, 'history.undo');
        expect(await formOf(page, analysis)).toEqual(opened);
      });
    }
    await dispatch(page, 'history.redo');
    await dispatch(page, 'analysis.run', { analysis });
    expect((await formOf(page, analysis)).options[option], analysis).toBe(OPENED_BY);
  }

  // Applied again from the opening, every step gives what it gave.
  const verified = async () => {
    const { reproduced, steps, domains } = await dispatch(page, 'history.verify', { branch: await branchShown(page) });
    return { reproduced, steps, domains };
  };
  const recorded = await stepsOf(page);
  const reproduced = { reproduced: true, steps: recorded.length, domains: [] };
  // A window of an analysis leaves the panel's as it had opened, so the Run after it says it too.
  const says = recorded.filter(step => step.params.opened !== undefined);
  expect(says.map(step => [step.type, ...Object.keys(step.params.opened)])).toEqual([
    ['analysis.open', 'markers'], ['analysis.run', 'markers'],
    ...['differential', 'dotplot', 'samples', 'composition', 'clones'].map(analysis => [`analysis.${analysis}.set`, analysis]),
  ]);
  expect(await verified()).toEqual(reproduced);
  const branch = await branchShown(page);

  const download = page.waitForEvent('download');
  await clickSaveSession(page);
  const session = testInfo.outputPath('as-opened.cellucid-session');
  await (await download).saveAs(session);
  await whenHistoryKept(page);
  const { saved } = await dispatch(page, 'history.saved.list');
  const source = saved.find(state => state.dataset.name === NAME);

  // Another dataset, which has cell_type and no leiden_R: the first step on each analysis misses it by its name.
  await openPage(page);
  const replayed = async mapping => {
    const { report } = await dispatch(page, 'history.replay', { saved: source.id, branch, ...(mapping === undefined ? {} : { mapping }) });
    await waitForPageAtRest(page);
    return report.filter(entry => says.some(step => step.id === entry.source));
  };
  const missed = await replayed();
  expect(missed).toHaveLength(says.length);
  expect(missed.map(({ outcome, missing }) => [outcome, missing])).toEqual(missed.map(() => ['unmatched', { kind: 'field', name: OPENED_BY, field: null }]));
  // Another field named for it is the one each opens with here, whatever the page is colored by.
  const named = await replayed({ fields: [{ from: OPENED_BY, to: 'cell_type' }] });
  for (const { outcome, step } of named.slice(0, 2)) {
    expect(outcome).toBe('applied');
    expect((await stepsOf(page)).find(each => each.id === step).params.opened.markers).toEqual({ groupBy: 'cell_type' });
  }
  expect((await formOf(page, 'markers')).options.groupBy).toBe('cell_type');

  // The session file, opened in a page that computed none of it.
  await openPage(page);
  await openCells(page);
  const load = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await load).setFiles(session);
  await expect.poll(async () => (await stepsOf(page)).map(step => step.label), { timeout: 60_000 }).toEqual(recorded.map(step => step.label));
  await waitForPageAtRest(page);
  expect((await stepsOf(page)).map(step => step.params)).toEqual(recorded.map(step => step.params));
  expect(await verified()).toEqual(reproduced);
});

test('a row opened to look at an analysis changes nothing of it and makes no step: set before it was ever drawn, or open while cells were highlighted', async ({ page }) => {
  test.setTimeout(180_000);
  await openPage(page);
  await openCells(page);
  // No page of the highlights holds a cell: a form that offers pages compares the rest of the first.
  const variable = { type: 'gene_expression', key: 'MS4A1' };
  const set = {
    ...Object.fromEntries(Object.entries(FIRST).map(([analysis, first]) => [analysis, { options: first.set ?? { minCells: 5 } }])),
    enrichment: { options: { minSize: 6 } },
    signature: { options: { geneSets: [{ name: 'B', genes: ['MS4A1', 'CD79A'] }] } },
    correlation: { options: { variableX: variable } },
    detailed: { variable },
    quick: { categorical: [OPENED_BY] },
  };
  for (const [analysis, params] of Object.entries(set)) await dispatch(page, `analysis.${analysis}.set`, params);
  await waitForPageAtRest(page);
  const analyses = () => page.evaluate(() => window._comparisonModule.exportSessionState());
  const steps = await stepsOf(page);
  const held = await analyses();
  expect(Object.keys(held.modes).sort()).toEqual(ANALYSIS_MODES.filter(mode => Object.hasOwn(set, mode.name)).map(mode => mode.id).sort());
  const press = async (mode, expanded) => {
    const row = page.locator(`#sidebar .analysis-mode[data-mode="${mode.id}"]`).getByRole('button', { name: mode.title, exact: true });
    await row.click();
    await expect(row).toHaveAttribute('aria-expanded', String(expanded));
    await waitForPageAtRest(page);
  };
  for (const mode of ANALYSIS_MODES) {
    await press(mode, true);
    expect(await analyses(), mode.name).toEqual(held);
    expect(await stepsOf(page), mode.name).toEqual(steps);
  }

  // The first cells highlighted are what a form nobody gave pages compares from then on, the open one and the others:
  // the highlight's own step, which writes nothing in any analysis.
  const compared = async () => {
    const { analyses: rows } = await dispatch(page, 'analysis.list');
    return Object.fromEntries(rows.filter(row => ['signature', 'correlation', 'detailed'].includes(row.analysis)).map(row => [row.analysis, row.pages]));
  };
  const all = pages => ({ signature: pages, correlation: pages, detailed: pages });
  expect(await compared()).toEqual(all(['Rest of Page 1']));
  let open = ANALYSIS_MODES.at(-1);
  for (const mode of ANALYSIS_MODES.filter(({ name }) => Object.hasOwn(all([]), name))) {
    if (open !== mode) await press(mode, true);
    open = mode;
    await dispatch(page, 'highlight.cells', { cells: [1, 2, 3] });
    await waitForPageAtRest(page);
    expect([await compared(), await analyses()], mode.name).toEqual([all(['Page 1']), held]);
    await expect(page.locator(`#analysis-panel-${mode.id}`).getByRole('button', { name: /^Page 1,/ }), mode.name).toHaveAttribute('aria-pressed', 'true');
    await press(mode, false);
    await press(mode, true);
    expect(await analyses(), mode.name).toEqual(held);
    expect((await stepsOf(page)).map(step => step.type), mode.name).toEqual([...steps.map(step => step.type), 'highlight.cells']);
    await dispatch(page, 'history.undo');
    await waitForPageAtRest(page);
    expect([await compared(), await analyses()], mode.name).toEqual([all(['Rest of Page 1']), held]);
  }
});
