/**
 * Apply in Cells to open that cannot read the cells asked for
 * (`DatasetControls.reopenOpenDataset`): the cells open before stay open
 * (`app/open-cells-resize.js` reads them back) and the failure is said once,
 * naming the dataset and the reason, with the raw error under Details; the
 * reading resolves `{shown: false}`, never rejects (an Apply that rejected
 * would be an unhandled rejection the person never sees). A cancellation is said by nobody.
 * Reading the file and showing its cells are one opening, which ends once.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { cancelled } from '../assets/js/utils/abort.js';
import { beginOpening, getOpeningProgress } from '../assets/js/data/opening-progress.js';
import { makeHarness, makeIdentity } from './helpers/dataset-controls-harness.mjs';

/** How each opening ended while `run` ran, in order. */
async function endingsOf(run) {
  const ended = new Map();
  const stop = getOpeningProgress().subscribe(shown => {
    if (shown !== null && shown.state !== 'running') ended.set(shown.id, `${shown.state}: ${shown.title}`);
  });
  try {
    await run();
  } finally {
    stop();
  }
  return [...ended.values()];
}

async function openControls(t, resizeOpenCells) {
  const identity = makeIdentity('cells', 'Lung atlas', 300);
  const harness = makeHarness([{ sourceType: 'remote', datasets: [identity], error: null }]);
  t.after(harness.browser.restore);
  harness.manager.getSource = type => ({
    getType: () => type,
    getAnnDataSource: () => ({ reopenCells: async () => ({}) }),
  });
  // Imported once the harness has made the page the module reads.
  const { initDatasetControls } = await import('../assets/js/app/ui/modules/dataset-controls.js');
  const controls = initDatasetControls({
    dom: harness.dom,
    datasetCard: harness.card,
    dataSourceManager: harness.manager,
    datasetChanges: harness.datasetChanges,
    clearDataset: harness.clearDataset,
    resizeOpenCells,
    reloadDataset: harness.reloadDataset,
    callbacks: harness.callbacks,
  });
  assert.deepEqual(await controls.catalogReady, { status: 'ready' });
  assert.equal(await controls.loadStartupDataset({ datasetId: 'cells', loadMethod: 'dataset-dropdown', sourceType: 'remote' }), 'ready');
  t.after(() => controls.destroy());
  return { controls, harness };
}

test('a read again that fails is said once, and the cells open before stay', async t => {
  const failure = new Error('The browser could not read the file again.');
  const { controls, harness } = await openControls(t, async () => { throw failure; });
  const before = harness.statuses.length;
  // The answer carries the one sentence the person was told (`failure`), for the action or move that asked.
  const answer = await controls.reopenOpenDataset({ mode: 'subsample', method: 'uniform', k: 120, seed: 7, strict: true });
  const said = harness.statuses.slice(before);
  assert.deepEqual(answer, { shown: false, inPlace: false, failure: said[0]?.message });
  assert.equal(said.length, 1);
  assert.equal(said[0].isError, true);
  // It names the dataset; the raw error is under Details.
  assert.ok(said[0].message.startsWith('"Lung atlas" '), said[0].message);
  assert.equal(said[0].details, failure.message);
});

test('a read again shown as a new reading is one opening, from the file read to its cells shown', async t => {
  const { controls, harness } = await openControls(t, async () => {
    beginOpening({ title: 'atlas.zarr' }).end();
    return { inPlace: false };
  });
  const reloads = harness.reloads.length;
  assert.deepEqual(await endingsOf(async () => {
    assert.deepEqual(await controls.reopenOpenDataset({ mode: 'all' }), { shown: true, inPlace: false });
  }), ['done: Lung atlas']);
  assert.equal(harness.reloads.length, reloads + 1);
});

test('a read again whose file could not be read ends its opening with nothing more to say than the controls said', async t => {
  const { controls } = await openControls(t, async () => {
    const failure = new Error('The browser could not read the file again.');
    beginOpening({ title: 'atlas.zarr' }).fail(failure);
    throw failure;
  });
  assert.deepEqual(await endingsOf(() => controls.reopenOpenDataset({ mode: 'all' })), ['dismissed: Lung atlas']);
});

test('a read again that is cancelled says nothing', async t => {
  const { controls, harness } = await openControls(t, async () => {
    throw cancelled('user', 'Reading the cells was stopped.');
  });
  const before = harness.statuses.length;
  assert.deepEqual(await controls.reopenOpenDataset({ mode: 'all' }), { shown: false, inPlace: false });
  assert.deepEqual(harness.statuses.slice(before), []);
});

test('a read again that lands in place says nothing either', async t => {
  const { controls, harness } = await openControls(t, async () => ({ inPlace: true }));
  const before = harness.statuses.length;
  assert.deepEqual(await controls.reopenOpenDataset({ mode: 'all' }), { shown: true, inPlace: true });
  assert.deepEqual(harness.statuses.slice(before), []);
});
