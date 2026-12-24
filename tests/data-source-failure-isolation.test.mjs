// One unreachable catalog must never disable the whole dataset selector.
//
// `getAllDatasets()` probes every registered source. A probe failure belongs to
// the source that produced it: the remaining sources — including purely local
// ones that need no network at all — must still publish their datasets.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DataSourceManager,
} from '../assets/js/data/data-source-manager.js';

function createStubSource(type, behaviour) {
  return {
    type,
    getType() {
      return type;
    },
    isAvailable: behaviour.isAvailable,
    listDatasets: behaviour.listDatasets,
    refresh: behaviour.refresh ?? (() => {}),
  };
}

function datasetRecord(id) {
  return {
    id,
    name: id,
    description: '',
    sourceType: 'stub',
  };
}

test('one failing source never fails the sibling sources', async () => {
  const manager = new DataSourceManager();
  const catalogFailure = new Error('catalog host is unreachable');

  manager.registerSource(
    'unreachable-catalog',
    createStubSource('unreachable-catalog', {
      isAvailable: async () => {
        throw catalogFailure;
      },
      listDatasets: async () => {
        throw catalogFailure;
      },
    })
  );
  manager.registerSource(
    'local-user',
    createStubSource('local-user', {
      isAvailable: async () => true,
      listDatasets: async () => [datasetRecord('local-file')],
    })
  );

  const results = await manager.getAllDatasets();

  const local = results.find(
    entry => entry.sourceType === 'local-user'
  );
  assert.ok(
    local,
    'the local source must still publish its datasets when a remote catalog fails'
  );
  assert.deepEqual(
    local.datasets.map(dataset => dataset.id),
    ['local-file']
  );
  assert.equal(local.error, null);

  const failed = results.find(
    entry => entry.sourceType === 'unreachable-catalog'
  );
  assert.ok(
    failed,
    'the failing source must be reported instead of silently disappearing'
  );
  assert.equal(failed.error, catalogFailure);
  assert.deepEqual(failed.datasets, []);
});

test('a source that rejects listDatasets is isolated exactly like a failing probe', async () => {
  const manager = new DataSourceManager();
  const listFailure = new Error('dataset catalog is malformed');

  manager.registerSource(
    'broken-list',
    createStubSource('broken-list', {
      isAvailable: async () => true,
      listDatasets: async () => {
        throw listFailure;
      },
    })
  );
  manager.registerSource(
    'healthy',
    createStubSource('healthy', {
      isAvailable: async () => true,
      listDatasets: async () => [datasetRecord('healthy-dataset')],
    })
  );

  const results = await manager.getAllDatasets();

  assert.deepEqual(
    results
      .filter(entry => entry.error === null)
      .map(entry => entry.sourceType),
    ['healthy']
  );
  assert.equal(
    results.find(entry => entry.sourceType === 'broken-list').error,
    listFailure
  );
});

test('a source violating the probe contract is isolated, not propagated', async () => {
  const manager = new DataSourceManager();

  manager.registerSource(
    'contract-violation',
    createStubSource('contract-violation', {
      isAvailable: async () => 'yes',
      listDatasets: async () => [],
    })
  );
  manager.registerSource(
    'healthy',
    createStubSource('healthy', {
      isAvailable: async () => true,
      listDatasets: async () => [datasetRecord('healthy-dataset')],
    })
  );

  const results = await manager.getAllDatasets();

  const violation = results.find(
    entry => entry.sourceType === 'contract-violation'
  );
  assert.equal(violation.error.code, 'source-is-available-boolean');
  assert.deepEqual(
    results
      .filter(entry => entry.error === null)
      .map(entry => entry.sourceType),
    ['healthy']
  );
});

test('unavailable sources stay omitted and carry no failure', async () => {
  const manager = new DataSourceManager();

  manager.registerSource(
    'absent',
    createStubSource('absent', {
      isAvailable: async () => false,
      listDatasets: async () => {
        throw new Error('listDatasets must not run for an absent source');
      },
    })
  );

  assert.deepEqual(await manager.getAllDatasets(), []);
});

test('an explicit refresh clears a cached source failure and never rejects', async () => {
  const manager = new DataSourceManager();
  let failNext = true;
  let refreshCalls = 0;

  manager.registerSource(
    'recoverable',
    createStubSource('recoverable', {
      isAvailable: async () => {
        if (failNext) throw new Error('transient outage');
        return true;
      },
      listDatasets: async () => [datasetRecord('recovered')],
      refresh() {
        refreshCalls++;
        failNext = false;
      },
    })
  );
  manager.registerSource(
    'always-throws-on-refresh',
    createStubSource('always-throws-on-refresh', {
      isAvailable: async () => false,
      listDatasets: async () => [],
      async refresh() {
        throw new Error('this source cannot be refreshed');
      },
    })
  );

  const before = await manager.getAllDatasets();
  assert.match(
    before.find(entry => entry.sourceType === 'recoverable').error.message,
    /transient outage/
  );

  const outcomes = await manager.refreshAll();
  assert.equal(refreshCalls, 1);
  assert.equal(
    outcomes.find(entry => entry.sourceType === 'recoverable').error,
    null
  );
  assert.match(
    outcomes.find(
      entry => entry.sourceType === 'always-throws-on-refresh'
    ).error.message,
    /cannot be refreshed/
  );

  const after = await manager.getAllDatasets();
  const recovered = after.find(
    entry => entry.sourceType === 'recoverable'
  );
  assert.equal(recovered.error, null);
  assert.deepEqual(
    recovered.datasets.map(dataset => dataset.id),
    ['recovered']
  );
});

test('getAllDatasets can clear cached failures in one pass', async () => {
  const manager = new DataSourceManager();
  let failNext = true;

  manager.registerSource(
    'recoverable',
    createStubSource('recoverable', {
      isAvailable: async () => {
        if (failNext) throw new Error('transient outage');
        return true;
      },
      listDatasets: async () => [datasetRecord('recovered')],
      refresh() {
        failNext = false;
      },
    })
  );

  assert.match(
    (await manager.getAllDatasets())[0].error.message,
    /transient outage/
  );

  const refreshed = await manager.getAllDatasets({ refresh: true });
  assert.equal(refreshed[0].error, null);
  assert.deepEqual(
    refreshed[0].datasets.map(dataset => dataset.id),
    ['recovered']
  );
});

test('a failed refresh is reported on its source, never as a reloaded list', async () => {
  const manager = new DataSourceManager();
  const refreshFailure = new Error('directory handles went stale');

  manager.registerSource(
    'local-user',
    createStubSource('local-user', {
      isAvailable: async () => true,
      listDatasets: async () => [datasetRecord('kept-local')],
      async refresh() {
        throw refreshFailure;
      },
    })
  );
  manager.registerSource(
    'gone',
    createStubSource('gone', {
      isAvailable: async () => false,
      listDatasets: async () => [],
      async refresh() {
        throw new Error('connection lost');
      },
    })
  );
  manager.registerSource(
    'healthy',
    createStubSource('healthy', {
      isAvailable: async () => true,
      listDatasets: async () => [datasetRecord('remote')],
    })
  );

  const results = await manager.getAllDatasets({ refresh: true });
  const bySource = new Map(results.map(result => [result.sourceType, result]));

  const local = bySource.get('local-user');
  assert.strictEqual(local.error, refreshFailure);
  assert.deepEqual(local.datasets.map(dataset => dataset.id), ['kept-local']);

  // An unavailable source with a failed refresh still surfaces the failure.
  assert.match(bySource.get('gone').error.message, /connection lost/);
  assert.deepEqual(bySource.get('gone').datasets, []);

  assert.equal(bySource.get('healthy').error, null);

  // Without a refresh nothing is re-run, so no refresh failure is reported.
  const listed = await manager.getAllDatasets();
  assert.equal(listed.find(result => result.sourceType === 'local-user').error, null);
  assert.equal(listed.some(result => result.sourceType === 'gone'), false);
});

test('a retry asks again the sources that could not read everything, and no other', async () => {
  const manager = new DataSourceManager();
  const refreshed = [];
  const unreadable = { id: 'b', name: 'B', error: new Error('no such file') };
  let healed = false;
  const partial = {
    ...createStubSource('partial', {
      isAvailable: async () => true,
      listDatasets: async () => [datasetRecord('a')],
      refresh() { refreshed.push('partial'); healed = true; },
    }),
    unlistedDatasets: () => (healed ? [] : [unreadable]),
  };
  manager.registerSource('partial', partial);
  manager.registerSource('whole', createStubSource('whole', {
    isAvailable: async () => true,
    listDatasets: async () => [datasetRecord('c')],
    refresh() { refreshed.push('whole'); },
  }));
  const first = await manager.getAllDatasets();
  assert.deepEqual(first.map(({ sourceType, unlisted, error }) => [sourceType, unlisted, error]), [
    ['partial', [unreadable], null], ['whole', [], null],
  ]);
  const second = await manager.getAllDatasets({ refresh: true });
  assert.deepEqual(refreshed, ['partial']);
  assert.deepEqual(second.map(each => each.unlisted), [[], []]);
  // Everything is listed now: another retry asks nobody.
  await manager.getAllDatasets({ refresh: true });
  assert.deepEqual(refreshed, ['partial']);
});

test('getAllDatasets rejects unsupported option records', async () => {
  const manager = new DataSourceManager();
  await assert.rejects(
    manager.getAllDatasets({ refreshEverything: true }),
    { code: 'source-manager-keys' }
  );
  await assert.rejects(
    manager.getAllDatasets({ refresh: 'yes' }),
    { code: 'source-manager-refresh-boolean' }
  );
});
