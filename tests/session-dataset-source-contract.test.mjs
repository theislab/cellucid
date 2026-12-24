import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertDatasetSourceRecord,
  captureDatasetSourceRecord,
  describeDatasetSourceRecord,
} from '../assets/js/app/session/dataset-source-record.js';
import { getOpeningProgress } from '../assets/js/data/opening-progress.js';
import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { initSessionControls } from '../assets/js/app/ui/modules/session-controls.js';
import { cancellationKind } from '../assets/js/utils/abort.js';

function manager(sourceType, datasetId, info = null) {
  return {
    getCurrentSourceType: () => sourceType,
    getCurrentDatasetId: () => datasetId,
    activeSource: info === null ? null : { getConnectionInfo: () => info },
  };
}

test('the open dataset is recorded where another person could open it again', () => {
  assert.deepEqual(
    captureDatasetSourceRecord(manager('local-demo', 'suo')),
    { kind: 'sample', dataset: 'suo' },
  );
  assert.deepEqual(
    captureDatasetSourceRecord(manager('link', 'pbmc', {
      connected: true,
      locator: 'zenodo:123:pbmc.h5ad',
    })),
    { kind: 'link', locator: 'zenodo:123:pbmc.h5ad', dataset: 'pbmc' },
  );
  assert.deepEqual(
    captureDatasetSourceRecord(manager('remote', 'a', {
      status: 'connected',
      url: 'http://localhost:8765',
    })),
    { kind: 'remote', url: 'http://localhost:8765', dataset: 'a' },
  );
  // A local file or a notebook cannot be reopened from the session alone.
  assert.equal(captureDatasetSourceRecord(manager('local-user', 'mine')), null);
  assert.equal(captureDatasetSourceRecord(manager('jupyter', 'nb')), null);
  assert.equal(captureDatasetSourceRecord(manager(null, null)), null);
  assert.equal(captureDatasetSourceRecord(null), null);
});

test('a recorded source is validated as untrusted input', () => {
  assert.equal(assertDatasetSourceRecord(null, 'source'), null);
  for (const valid of [
    { kind: 'sample', dataset: 'suo' },
    { kind: 'link', locator: 'gh:owner/repo/exports', dataset: 'x' },
    { kind: 'remote', url: 'https://cells.example.org/', dataset: 'x' },
  ]) {
    assert.equal(assertDatasetSourceRecord(valid, 'source'), valid);
  }
  for (const invalid of [
    {},
    { kind: 'file', dataset: 'x' },
    { kind: 'sample', dataset: '' },
    { kind: 'sample', dataset: ' x' },
    { kind: 'sample', dataset: 'x', locator: 'y' },
    { kind: 'link', dataset: 'x' },
    { kind: 'remote', url: 'javascript:alert(1)', dataset: 'x' },
    { kind: 'remote', url: 'not a url', dataset: 'x' },
  ]) {
    assert.throws(() => assertDatasetSourceRecord(invalid, 'source'), TypeError);
  }
});

test('a recorded source is named the way the person loading the session knows it', () => {
  assert.equal(
    describeDatasetSourceRecord({ kind: 'sample', dataset: 'suo' }),
    'the samples',
  );
  assert.equal(
    describeDatasetSourceRecord({ kind: 'link', locator: 'hf:a/b', dataset: 'x' }),
    'hf:a/b',
  );
  assert.equal(
    describeDatasetSourceRecord({ kind: 'remote', url: 'http://h:1', dataset: 'x' }),
    'the Cellucid server at http://h:1',
  );
});

function loadButton() {
  let listener = null;
  return {
    addEventListener(_type, fn) {
      listener = fn;
    },
    click: () => listener(),
  };
}

/** What a session's head says of its dataset: 4 cells, under the id it had where the session was saved. */
const SESSION_HEADER = { datasetFingerprint: { datasetId: 'h5ad_cells_1a2b3c4d', name: 'cells.h5ad', cellCount: 4 } };

async function loadSession({ recorded, shown = false, opens = true }) {
  const button = loadButton();
  const calls = [];
  const file = new Blob(['session']);
  // Opening the session's dataset is shown by the opening progress.
  const openings = new Set();
  const stopOpenings = getOpeningProgress().subscribe(snapshot => {
    if (snapshot === null || openings.has(snapshot.id)) return;
    openings.add(snapshot.id);
    calls.push(['notice', snapshot.title]);
  });
  try {
    const controls = initSessionControls({
      dom: { loadBtn: button },
      datasetChanges: {
        recordAction: () => 1,
        settled: true,
        whenSettled: async () => {},
      },
      isDatasetShown: async header => {
        assert.equal(header, SESSION_HEADER);
        if (shown instanceof Error) throw shown;
        return shown;
      },
      localFiles: { kept: async () => null, reopen: async () => false },
      currentCellIdentity: () => null,
      reopenDataset: async () => ({ shown: false, inPlace: false }),
      openDatasetSource: async record => {
        calls.push(['open', record]);
        return opens;
      },
      sessionSerializer: {
        async readSessionDataset(blob) {
          assert.equal(blob, file);
          return { header: SESSION_HEADER, name: 'Developing human immune system (Suo)', source: recorded, cells: null };
        },
        async loadSessionFromFile({ beforeRestore }) {
          const proceed = await beforeRestore(file);
          calls.push(['restore', proceed]);
          return proceed;
        },
      },
    });
    await button.click();
    await controls.destroy();
  } finally {
    stopOpenings();
  }
  return calls;
}

test('loading a session opens the dataset it records before applying it', async () => {
  const recorded = { kind: 'sample', dataset: 'suo' };
  assert.deepEqual(
    await loadSession({ recorded }),
    [
      // Named as the Dataset box names it, never by its id (not "from the sample dataset "suo"").
      ['notice', 'the session\'s dataset "Developing human immune system (Suo)" from the samples'],
      ['open', recorded],
      ['restore', true],
    ],
  );
  // What is open cannot be read: it is not known to be the session's, whose own one is opened.
  assert.deepEqual(
    (await loadSession({ recorded, shown: new Error('The map could not be read.') })).map(([kind]) => kind),
    ['notice', 'open', 'restore'],
  );
});

test('the session dataset already open, however it was opened, or none recorded, is applied as is', async () => {
  assert.deepEqual(
    await loadSession({
      recorded: { kind: 'sample', dataset: 'suo' },
      shown: true,
    }),
    [['restore', true]],
  );
  assert.deepEqual(
    await loadSession({ recorded: null }),
    [['restore', true]],
  );
});

test('a recorded dataset that could not be opened abandons the restore', async () => {
  assert.deepEqual(
    (await loadSession({
      recorded: { kind: 'link', locator: 'hf:a/b', dataset: 'x' },
      opens: false,
    })).at(-1),
    ['restore', false],
  );
});

/**
 * Load a session saved on a file of this computer (`{kind: 'file'}`) with
 * `kept` (the handle kept of it, `app/library/local-file-handles.js`), recording
 * what the controls ask and offer.
 */
async function loadLocalSession({ kept, opens = true }) {
  const button = loadButton();
  const calls = [];
  const file = new Blob(['session']);
  const recorded = { kind: 'file', name: 'cells.h5ad', dataset: 'h5ad_cells_1a2b3c4d' };
  let shown = false;
  const notifications = getNotificationCenter();
  const show = notifications.show;
  const offers = [];
  notifications.show = options => {
    offers.push(options);
    return 'offer';
  };
  try {
    const controls = initSessionControls({
      dom: { loadBtn: button },
      datasetChanges: { recordAction: () => 1, settled: true, whenSettled: async () => {} },
      isDatasetShown: async () => shown,
      localFiles: {
        kept: async datasetId => {
          calls.push(['kept', datasetId]);
          return kept;
        },
        reopen: async datasetId => {
          calls.push(['reopen', datasetId]);
          if (opens) shown = true;
          return opens;
        },
      },
      currentCellIdentity: () => null,
      reopenDataset: async () => ({ shown: false, inPlace: false }),
      openDatasetSource: async record => {
        calls.push(['open', record]);
        return false;
      },
      sessionSerializer: {
        async readSessionDataset() {
          return { header: SESSION_HEADER, source: recorded, cells: null };
        },
        async loadSessionFromFile({ beforeRestore }) {
          const proceed = await beforeRestore(file);
          calls.push(['restore', proceed]);
          return proceed;
        },
        async restoreFromBlob(blob) {
          assert.equal(blob, file);
          calls.push(['restore', 'offered']);
        },
      },
    });
    await button.click();
    if (offers.length > 0) {
      calls.push(['offer', offers[0].message, offers[0].action.label]);
      offers[0].action.run();
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    await controls.destroy();
  } finally {
    notifications.show = show;
  }
  return calls;
}

test('a session saved on a file of this computer opens it from its kept handle', async () => {
  // Leave to read it is given: it opens at once, then the session applies.
  assert.deepEqual(
    await loadLocalSession({ kept: { name: 'cells.h5ad', kind: 'file', granted: true } }),
    [['kept', 'h5ad_cells_1a2b3c4d'], ['reopen', 'h5ad_cells_1a2b3c4d'], ['restore', true]],
  );
  // Leave must be asked in a click: the session offers Reopen, and its click
  // reopens the file, then applies the same session file.
  assert.deepEqual(
    await loadLocalSession({ kept: { name: 'cells.h5ad', kind: 'file', granted: false } }),
    [
      ['kept', 'h5ad_cells_1a2b3c4d'],
      ['restore', false],
      ['offer', 'This session was saved on "cells.h5ad", opened from this computer.', 'Reopen cells.h5ad'],
      ['reopen', 'h5ad_cells_1a2b3c4d'],
      ['restore', 'offered'],
    ],
  );
  // A reopen that failed (refused, gone, changed: said by its opening)
  // applies nothing.
  assert.deepEqual(
    (await loadLocalSession({ kept: { name: 'cells.h5ad', kind: 'file', granted: false }, opens: false })).at(-1),
    ['reopen', 'h5ad_cells_1a2b3c4d'],
  );
  // Nothing kept (another browser, or Firefox and Safari): applied to what is
  // open, as before, and the restore names the file it needs.
  assert.deepEqual(
    await loadLocalSession({ kept: null }),
    [['kept', 'h5ad_cells_1a2b3c4d'], ['restore', true]],
  );
});

test('a newer session file retires the Reopen offer of the last one, and that offer then applies nothing', async () => {
  const button = loadButton();
  const file = new Blob(['session']);
  const recorded = { kind: 'file', name: 'cells.h5ad', dataset: 'h5ad_cells_1a2b3c4d' };
  const notifications = getNotificationCenter();
  const { show, dismiss } = notifications;
  const offers = [];
  const dismissed = [];
  const reopened = [];
  notifications.show = options => {
    offers.push(options);
    return `offer-${offers.length}`;
  };
  notifications.dismiss = id => {
    dismissed.push(id);
    return true;
  };
  try {
    const controls = initSessionControls({
      dom: { loadBtn: button },
      datasetChanges: { recordAction: () => 1, settled: true, whenSettled: async () => {} },
      isDatasetShown: async () => false,
      localFiles: {
        kept: async () => ({ name: 'cells.h5ad', kind: 'file', granted: false }),
        reopen: async datasetId => {
          reopened.push(datasetId);
          return false;
        },
      },
      currentCellIdentity: () => null,
      reopenDataset: async () => ({ shown: false, inPlace: false }),
      openDatasetSource: async () => false,
      sessionSerializer: {
        async readSessionDataset() {
          return { header: SESSION_HEADER, source: recorded, cells: null };
        },
        async loadSessionFromFile({ beforeRestore }) {
          return beforeRestore(file);
        },
        async restoreFromBlob() {},
      },
    });
    await button.click();
    await button.click();
    assert.equal(offers.length, 2);
    assert.deepEqual(dismissed, ['offer-1']);
    // The first offer, clicked anyway, is no longer this tab's restore.
    offers[0].action.run();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(reopened, []);
    offers[1].action.run();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(reopened, ['h5ad_cells_1a2b3c4d']);
    await controls.destroy();
  } finally {
    notifications.show = show;
    notifications.dismiss = dismiss;
  }
});

test('opening a saved state says whether it opened and, when not, why, to whoever asked', async () => {
  const notifications = getNotificationCenter();
  const { show, error } = notifications;
  const offers = [];
  const errors = [];
  notifications.show = options => { offers.push(options); return 'offer'; };
  notifications.error = message => { errors.push(message); return 'error'; };
  const header = source => ({ ...SESSION_HEADER, source });
  const controlsWith = ({ source, shown, kept = null, load = async () => {} }) => initSessionControls({
    dom: {},
    datasetChanges: { recordAction: () => 1, settled: true, whenSettled: async () => {} },
    isDatasetShown: async () => shown,
    localFiles: { kept: async () => kept, reopen: async () => false },
    currentCellIdentity: () => null,
    reopenDataset: async () => ({ shown: true, inPlace: true }),
    openDatasetSource: async () => true,
    sessionSerializer: null,
    savedStates: { read: async () => ({ header: header(source) }), load },
  });
  try {
    // Its dataset shown: its history loads, given the asker's heavy ask and signal (an agent's `history.saved.open`).
    const loaded = [];
    let controls = controlsWith({ source: null, shown: true, load: async (_source, options) => { loaded.push(options); } });
    const { signal } = new AbortController();
    const heavy = async () => {};
    assert.deepEqual(await controls.openSavedState('state-1', { heavy, signal, saysRestored: false }), { opened: true, problem: null, code: null, notRestored: null });
    assert.deepEqual(loaded, [{ heavy, signal, saysRestored: false }]);
    await controls.destroy();
    // A file of this computer the browser lets only the person read again:
    // the page offers Reopen, and the asker is told so.
    controls = controlsWith({
      source: { kind: 'file', name: 'cells.h5ad', dataset: 'h5ad_cells_1a2b3c4d' }, shown: false,
      kept: { name: 'cells.h5ad', kind: 'file', granted: false },
    });
    assert.deepEqual(await controls.openSavedState('state-1'), {
      opened: false, code: 'needs-person',
      problem: 'It was saved on "cells.h5ad", opened from this computer, which the browser lets only the person read again: the page now offers them "Reopen cells.h5ad", after which it opens.',
    });
    assert.equal(offers.at(-1).action.label, 'Reopen cells.h5ad');
    await controls.destroy();
    // A load that fails is said on the page and to the asker, in the same words.
    controls = controlsWith({ source: null, shown: true, load: async () => { throw new Error('The saved state names a field this dataset lacks: "leiden".'); } });
    const outcome = await controls.openSavedState('state-1');
    assert.equal(outcome.opened, false);
    assert.equal(outcome.code, 'failed');
    assert.match(outcome.problem, /names a field this dataset lacks: "leiden"/);
    assert.match(errors.at(-1), /names a field this dataset lacks: "leiden"/);
    await controls.destroy();
  } finally {
    notifications.show = show;
    notifications.error = error;
  }
});

test('a session the host gives is loaded on the cells it was saved on, and opens no other dataset', async () => {
  const cells = { digest: 'twelve', spec: { count: 12 }, kept: Uint32Array.of(1, 2, 3) };
  const source = { kind: 'sample', dataset: 'suo' };
  const controlsWith = ({ open, shown = true, reopened = { shown: true, inPlace: false }, during = () => {} }) => {
    const events = [];
    const controls = initSessionControls({
      dom: {},
      datasetChanges: { recordAction: () => 1, settled: true, whenSettled: async () => {} },
      isDatasetShown: async () => shown,
      localFiles: { kept: async () => null, reopen: async () => false },
      currentCellIdentity: () => open,
      reopenDataset: async request => { events.push(['cells', request.mode]); during(controls); return reopened; },
      openDatasetSource: async () => { events.push(['dataset']); return true; },
      sessionSerializer: {
        readSessionDataset: async file => ({ header: SESSION_HEADER, name: 'Cells', source, cells, genes: null, file }),
        restoreFromBlob: async file => { events.push(['load', file.name]); },
      },
      onAfterLoad: () => { events.push(['shown']); },
    });
    return { controls, events };
  };
  const file = new File(['bytes'], 'work.cellucid-session');
  const every = { digest: 'every', nOriginal: 4, isSubset: false };
  const loaded = [['load', 'work.cellucid-session'], ['shown']];

  let { controls, events } = controlsWith({ open: every });
  await controls.loadHostSession(file);
  assert.deepEqual(events, [['cells', 'kept'], ...loaded]);

  // Its cells are open, or it is of another dataset, which its load refuses: nothing is opened for it.
  ({ controls, events } = controlsWith({ open: { digest: 'twelve', nOriginal: 4, isSubset: true } }));
  await controls.loadHostSession(file);
  assert.deepEqual(events, loaded);
  ({ controls, events } = controlsWith({ open: every, shown: false }));
  await controls.loadHostSession(file);
  assert.deepEqual(events, loaded);

  // Its cells cannot be read, or another session took its place meanwhile: whoever gave it is told, and nothing is loaded.
  const failure = '"Cells" could not be read again with these cells: the server stopped.';
  ({ controls, events } = controlsWith({ open: every, reopened: { shown: false, inPlace: false, failure } }));
  await assert.rejects(controls.loadHostSession(file), { code: 'session-cells-unread', message: failure });
  assert.deepEqual(events, [['cells', 'kept']]);
  let next = null;
  ({ controls, events } = controlsWith({ open: every, during: own => { next ??= own.loadHostSession(new File(['b'], 'next.cellucid-session')); } }));
  await assert.rejects(controls.loadHostSession(file), error => cancellationKind(error) === 'superseded');
  await next;
  assert.deepEqual(events.filter(([kind]) => kind === 'load'), [['load', 'next.cellucid-session']]);
});
