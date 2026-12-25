// A case plans ports with the real probe, which asks a child process which ports are free.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  HOST_GPU_TERMINAL_REPORT_TAG,
  MAX_BROWSER_PROCESSES_PER_SHARD,
  MAX_FILES_PER_BROWSER_PROCESS,
  MAX_ORDINARY_BROWSER_PROCESSES_PER_SHARD,
  MAX_TESTS_PER_BROWSER_PROCESS,
  PROCESS_INTENSIVE_REPORT_TAG,
  WINDOWS_MAX_BROWSER_PROCESSES_PER_SHARD,
  WINDOWS_MAX_FILES_PER_BROWSER_PROCESS,
  WINDOWS_MAX_TESTS_PER_BROWSER_PROCESS,
  describeBatchSelectionMismatch,
  extractBoundedShardInventory,
  parseBoundedShardArguments,
  partitionBrowserShardInventory,
  planBrowserBatchPorts,
  playwrightBatchArguments,
  resolveBrowserShardLimits,
  shouldIsolateProcessIntensiveFiles,
} from '../scripts/run-browser-shard-bounded.mjs';

const inventoryItem = (
  file,
  tests,
  intensive = false,
  hostTerminal = false,
) => ({
  file,
  hostTerminal,
  intensive,
  tests,
});

test('bounded browser shard arguments accept both CLI forms exactly once', () => {
  assert.deepEqual(
    parseBoundedShardArguments(['--project=firefox', '--shard', '2/3']),
    { project: 'firefox', shard: '2/3', headed: false, plan: false, otherWay: false, globalTimeoutMs: null },
  );
  assert.deepEqual(
    parseBoundedShardArguments([
      '--headed',
      '--plan',
      '--served-the-other-way',
      '--project',
      'firefox',
      '--shard=1/2',
    ]),
    { project: 'firefox', shard: '1/2', headed: true, plan: true, otherWay: true, globalTimeoutMs: null },
  );
  assert.throws(
    () => parseBoundedShardArguments([
      '--project=firefox',
      '--project',
      'webkit',
      '--shard=1/2',
    ]),
    { code: 'script-option-twice' },
  );
  assert.throws(
    () => parseBoundedShardArguments(['--project=firefox', '--shard=3/2']),
    { code: 'shard-numerator' },
  );
  assert.throws(
    () => parseBoundedShardArguments([
      '--project=firefox',
      '--shard=999999999999999999999/999999999999999999999',
    ]),
    { code: 'shard-values' },
  );
  assert.throws(
    () => parseBoundedShardArguments(['--project=firefox', '--retry=1']),
    { code: 'shard-option-unknown' },
  );
  assert.throws(
    () => parseBoundedShardArguments([
      '--project=firefox',
      '--shard=1/2',
      '--headed',
      '--headed',
    ]),
    { code: 'script-option-twice' },
  );
});

test('a shard\'s time limit is a whole number of milliseconds, said once', () => {
  const selected = ['--project=firefox', '--shard=1/2'];
  assert.equal(parseBoundedShardArguments([...selected, '--global-timeout=3900000']).globalTimeoutMs, 3_900_000);
  // Playwright reads 0 as no limit, so neither it nor anything that is no whole number passes.
  for (const value of ['0', '', '65m', '-1', '1.5']) {
    assert.throws(() => parseBoundedShardArguments([...selected, `--global-timeout=${value}`]), { code: 'shard-time-form' }, value);
  }
  assert.throws(() => parseBoundedShardArguments([...selected, '--global-timeout=1', '--global-timeout=2']), { code: 'script-option-twice' });
  const files = ['tests/browser/a.spec.mjs', 'tests/browser/b.spec.mjs'];
  assert.deepEqual(playwrightBatchArguments({ project: 'firefox', headed: true, files }), ['--project=firefox', '--headed', ...files]);
  assert.deepEqual(playwrightBatchArguments({ project: 'webkit', headed: false, files }), ['--project=webkit', ...files]);
});

test('bounded shard discovery preserves a unique repository-local file inventory', () => {
  const testDirectory = fileURLToPath(new URL('./browser/', import.meta.url));
  const absoluteGamma = fileURLToPath(
    new URL('./browser/gamma.spec.mjs', import.meta.url),
  );
  const spec = (file, projectName = 'firefox', tags = []) => ({
    file,
    tags,
    tests: [{ projectName }],
  });
  const report = {
    config: {
      projects: [{ name: 'firefox', testDir: testDirectory }],
    },
    errors: [],
    // A file's suite names the file; a spec's own `file` is where its
    // `test()` call stands, a helper module when the file declares its tests
    // through one. Each test belongs to the file whose suite holds it.
    suites: [
      {
        file: 'alpha.spec.mjs',
        specs: [spec(
          'alpha.spec.mjs',
          'firefox',
          [HOST_GPU_TERMINAL_REPORT_TAG],
        )],
        suites: [{ specs: [spec('helpers/declared.mjs')], suites: [] }],
      },
      {
        file: 'nested/beta.spec.mjs',
        specs: [spec('helpers/declared.mjs')],
        suites: [],
      },
      { file: absoluteGamma, specs: [spec(absoluteGamma)], suites: [] },
    ],
  };

  const inventory = extractBoundedShardInventory(report, 'firefox');
  assert.deepEqual(inventory, [
    {
      file: 'tests/browser/alpha.spec.mjs',
      hostTerminal: true,
      intensive: true,
      tests: 2,
    },
    {
      file: 'tests/browser/nested/beta.spec.mjs',
      hostTerminal: false,
      intensive: false,
      tests: 1,
    },
    {
      file: 'tests/browser/gamma.spec.mjs',
      hostTerminal: false,
      intensive: false,
      tests: 1,
    },
  ]);
  assert.ok(Object.isFrozen(inventory));
  assert.ok(inventory.every(item => Object.isFrozen(item)));
  assert.throws(
    () => extractBoundedShardInventory({ ...report, errors: [{}] }, 'firefox'),
    { code: 'shard-discovery-errors' },
  );
  assert.throws(
    () => extractBoundedShardInventory({ ...report, suites: [] }, 'firefox'),
    { code: 'shard-no-files' },
  );
  assert.throws(
    () => extractBoundedShardInventory({
      ...report,
      suites: [{
        file: 'alpha.spec.mjs',
        specs: [spec('alpha.spec.mjs', 'chromium')],
        suites: [],
      }],
    }, 'firefox'),
    { code: 'shard-projects-mixed' },
  );
  assert.throws(
    () => extractBoundedShardInventory({
      ...report,
      suites: [{ specs: [spec('alpha.spec.mjs')], suites: [] }],
    }, 'firefox'),
    { code: 'shard-suite-file' },
  );
  assert.throws(
    () => extractBoundedShardInventory({
      ...report,
      suites: [{
        file: 'alpha.spec.mjs',
        specs: [{ ...spec('alpha.spec.mjs'), tags: [42] }],
        suites: [],
      }],
    }, 'firefox'),
    { code: 'shard-spec-tags' },
  );
});

test('a batch runs only when its file arguments select exactly its planned tests', () => {
  const planned = [
    inventoryItem('tests/browser/alpha.spec.mjs', 3),
    inventoryItem('tests/browser/beta.spec.mjs', 2),
  ];
  assert.equal(describeBatchSelectionMismatch(planned, [...planned].reverse()), null);
  // A file argument that matches no test file selects nothing, silently.
  assert.equal(
    describeBatchSelectionMismatch(planned, [planned[0]]),
    "The batch's file arguments do not select its planned tests:\n" +
      '  - tests/browser/beta.spec.mjs: planned 2 tests, selected 0',
  );
  // One that matches another file as well runs that file's tests too.
  assert.equal(
    describeBatchSelectionMismatch(planned, [
      ...planned,
      inventoryItem('tests/browser/alpha.spec.mjs.extra.spec.mjs', 1),
    ]),
    "The batch's file arguments do not select its planned tests:\n" +
      '  - tests/browser/alpha.spec.mjs.extra.spec.mjs: planned 0 tests, selected 1',
  );
  assert.match(
    describeBatchSelectionMismatch(planned, [
      inventoryItem('tests/browser/alpha.spec.mjs', 4),
      planned[1],
    ]),
    /alpha\.spec\.mjs: planned 3 tests, selected 4/,
  );
});

test('process-intensive isolation is limited to vulnerable native runtimes', () => {
  assert.equal(
    shouldIsolateProcessIntensiveFiles(
      'firefox',
      { RUNNER_OS: 'macOS' },
      'linux',
    ),
    true,
  );
  assert.equal(
    shouldIsolateProcessIntensiveFiles('firefox', {}, 'darwin'),
    true,
  );
  assert.equal(
    shouldIsolateProcessIntensiveFiles(
      'webkit',
      { RUNNER_OS: 'Linux' },
      'darwin',
    ),
    true,
  );
  assert.equal(
    shouldIsolateProcessIntensiveFiles('webkit', {}, 'linux'),
    true,
  );
  assert.equal(
    shouldIsolateProcessIntensiveFiles(
      'webkit',
      { RUNNER_OS: 'macOS' },
      'linux',
    ),
    false,
  );
  assert.equal(
    shouldIsolateProcessIntensiveFiles(
      'firefox',
      { RUNNER_OS: 'Linux' },
      'linux',
    ),
    false,
  );
  assert.throws(
    () => shouldIsolateProcessIntensiveFiles(
      'webkit',
      { RUNNER_OS: 42 },
      'linux',
    ),
    { code: 'shard-runner-os' },
  );
});

test('Windows receives a two-generation host-network budget', () => {
  const windowsLimits = resolveBrowserShardLimits(
    { RUNNER_OS: 'Windows' },
    'darwin',
  );
  assert.deepEqual(windowsLimits, {
    maxFilesPerProcess: 24,
    maxOrdinaryProcessesPerShard: 2,
    maxProcessesPerShard: 2,
    maxTestsPerProcess: 90,
  });
  assert.ok(Object.isFrozen(windowsLimits));
  assert.strictEqual(
    resolveBrowserShardLimits({}, 'win32'),
    windowsLimits,
  );

  const ordinaryLimits = resolveBrowserShardLimits(
    { RUNNER_OS: 'Linux' },
    'win32',
  );
  assert.deepEqual(ordinaryLimits, {
    maxFilesPerProcess: 6,
    maxOrdinaryProcessesPerShard: 8,
    maxProcessesPerShard: 9,
    maxTestsPerProcess: 40,
  });
  assert.notStrictEqual(ordinaryLimits, windowsLimits);
  assert.throws(
    () => resolveBrowserShardLimits({ RUNNER_OS: 42 }, 'linux'),
    { code: 'shard-runner-os' },
  );
  assert.throws(
    () => resolveBrowserShardLimits({}, ''),
    { code: 'shard-platform' },
  );
});

test('native-GPU stress files declare every test process-intensive', async () => {
  for (const filename of [
    'benchmark-harness.spec.mjs',
    'benchmark-runtime.spec.mjs',
    'velocity-multiview-lifecycle.spec.mjs',
  ]) {
    const source = await readFile(
      new URL(`./browser/${filename}`, import.meta.url),
      'utf8',
    );
    const declarations = source.match(/^\s*test\(/gm) ?? [];
    const intensiveDeclarations = source.match(
      /,\s*PROCESS_INTENSIVE,\s*async\s*\(/g,
    ) ?? [];

    assert.ok(declarations.length > 0, filename);
    assert.equal(intensiveDeclarations.length, declarations.length, filename);
    assert.match(
      source,
      new RegExp(`tag:\\s*['"]@${PROCESS_INTENSIVE_REPORT_TAG}['"]`),
      filename,
    );
  }
});

test('host-GPU terminal stress is process-intensive and declared on every test', async () => {
  const filename = 'analysis-plot-surface-parity.spec.mjs';
  const source = await readFile(
    new URL(`./browser/${filename}`, import.meta.url),
    'utf8',
  );
  const declarations = source.match(/^\s*test\(/gm) ?? [];
  const terminalDeclarations = source.match(
    /,\s*HOST_GPU_TERMINAL,\s*async\s*\(/g,
  ) ?? [];

  assert.ok(declarations.length > 0, filename);
  assert.equal(terminalDeclarations.length, declarations.length, filename);
  assert.match(
    source,
    new RegExp(`['"]@${PROCESS_INTENSIVE_REPORT_TAG}['"]`),
    filename,
  );
  assert.match(
    source,
    new RegExp(`['"]@${HOST_GPU_TERMINAL_REPORT_TAG}['"]`),
    filename,
  );
});

test('browser batches bound file count, test weight, and process churn', () => {
  assert.equal(MAX_FILES_PER_BROWSER_PROCESS, 6);
  assert.equal(MAX_TESTS_PER_BROWSER_PROCESS, 40);
  assert.equal(MAX_ORDINARY_BROWSER_PROCESSES_PER_SHARD, 8);
  assert.equal(MAX_BROWSER_PROCESSES_PER_SHARD, 9);
  assert.equal(WINDOWS_MAX_FILES_PER_BROWSER_PROCESS, 24);
  assert.equal(WINDOWS_MAX_TESTS_PER_BROWSER_PROCESS, 90);
  assert.equal(WINDOWS_MAX_BROWSER_PROCESSES_PER_SHARD, 2);

  // A deliberately near-capacity 45-file regression inventory proves eight
  // ordinary process generations remain fenced by both file and test count.
  const testCounts = [
    4, 2, 1, 8, 5, 11,
    5, 2, 10, 2, 1, 2,
    4, 3, 4, 1, 2, 2,
    1, 2, 6, 1, 19, 2,
    1, 1, 6, 4, 1, 3,
    1, 3, 1, 1, 6, 3,
    2, 1, 1, 14, 3, 4,
    1, 1, 6,
  ];
  const inventory = testCounts.map((tests, index) => inventoryItem(
    `tests/browser/file-${index}.spec.mjs`,
    tests,
  ));
  const batches = partitionBrowserShardInventory(inventory);
  assert.deepEqual(
    batches.map(batch => batch.files.length),
    [6, 6, 6, 6, 6, 6, 6, 3],
  );
  assert.deepEqual(
    batches.map(batch => batch.testCount),
    [31, 22, 16, 31, 16, 15, 25, 8],
  );
  assert.deepEqual(
    batches.flatMap(batch => batch.files),
    inventory.map(item => item.file),
  );
  assert.ok(Object.isFrozen(batches));
  assert.ok(batches.every(batch => Object.isFrozen(batch)));
  assert.ok(batches.every(batch => Object.isFrozen(batch.files)));

  // A browser/server generation per file reaches net::ERR_NO_BUFFER_SPACE on
  // Windows, and eight bounded generations miss the module bootstrap after the
  // third. The same exact 45-file, 164-test inventory reuses connections in
  // two balanced lifetimes. Both
  // file and test growth remain hard-fenced; exceeding either requires another
  // CI shard instead of another Windows process on the same host.
  const windowsLimits = resolveBrowserShardLimits({ RUNNER_OS: 'Windows' });
  const windowsBatches = partitionBrowserShardInventory(
    inventory,
    false,
    windowsLimits,
  );
  assert.deepEqual(
    windowsBatches.map(batch => batch.files.length),
    [22, 23],
  );
  assert.deepEqual(
    windowsBatches.map(batch => batch.testCount),
    [79, 85],
  );
  assert.deepEqual(
    windowsBatches.flatMap(batch => batch.files),
    inventory.map(item => item.file),
  );

  // Linux WebKit's native GPU process crashed on the first ordinary test after
  // the four intensive edge-publication tests. A separate browser lifetime was
  // necessary but is not sufficient when the host GPU service outlives that
  // process, so the exact stress file is quarantined after every ordinary file.
  // This near-capacity inventory remains capped at nine processes and every
  // non-vulnerable runtime retains the eight-process plan above.
  const isolatedInventory = inventory.map((item, index) => ({
    ...item,
    intensive: index === 0,
  }));
  const isolatedBatches = partitionBrowserShardInventory(
    isolatedInventory,
    true,
  );
  assert.deepEqual(
    isolatedBatches.map(batch => batch.files.length),
    [6, 6, 6, 6, 6, 6, 6, 2, 1],
  );
  assert.deepEqual(
    isolatedBatches.map(batch => batch.testCount),
    [32, 21, 13, 31, 16, 16, 24, 7, 4],
  );
  assert.deepEqual(isolatedBatches.at(-1).files, [inventory[0].file]);
  assert.deepEqual(
    isolatedBatches.flatMap(batch => batch.files),
    [...inventory.slice(1), inventory[0]].map(item => item.file),
  );

  // Process-intensive owners run after ordinary conformance, each in a batch
  // of its own, and the host-terminal one runs last. The inventory is
  // synthetic (a generated mix of file sizes, with three intensive owners
  // among the ordinary files and one host-terminal owner), so the checks
  // are the partition's rules, never a copy of the real suite's counts.
  const mixed = Array.from({ length: 20 }, (_unused, index) => inventoryItem(
    `tests/browser/mixed-${index}.spec.mjs`,
    index === 19 ? MAX_TESTS_PER_BROWSER_PROCESS - 5 : 1 + ((index * 7) % 11),
    index === 3 || index === 8 || index === 9 || index === 10,
    index === 3,
  ));
  const ordinary = mixed.filter(item => !item.intensive);
  const intensive = mixed.filter(item => item.intensive && !item.hostTerminal);
  const hostTerminal = mixed.filter(item => item.hostTerminal);
  const isolatedMixed = partitionBrowserShardInventory(mixed, true);
  const ordinaryBatchCount = isolatedMixed.length - intensive.length - hostTerminal.length;
  assert.deepEqual(
    isolatedMixed.flatMap(batch => batch.files),
    [...ordinary, ...intensive, ...hostTerminal].map(item => item.file),
    'ordinary files keep their order, then each intensive owner, then the host-terminal owner',
  );
  assert.deepEqual(
    isolatedMixed.slice(ordinaryBatchCount).map(batch => batch.files),
    [...intensive, ...hostTerminal].map(item => [item.file]),
    'every intensive owner is a batch of its own',
  );
  assert.deepEqual(
    isolatedMixed.slice(ordinaryBatchCount).map(batch => batch.testCount),
    [...intensive, ...hostTerminal].map(item => item.tests),
  );
  for (const batch of isolatedMixed.slice(0, ordinaryBatchCount)) {
    assert.ok(batch.files.length <= MAX_FILES_PER_BROWSER_PROCESS);
    assert.ok(batch.testCount <= MAX_TESTS_PER_BROWSER_PROCESS);
  }
  assert.ok(isolatedMixed.length <= MAX_BROWSER_PROCESSES_PER_SHARD);

  const windowsMixed = partitionBrowserShardInventory(mixed, false, windowsLimits);
  assert.deepEqual(
    windowsMixed.flatMap(batch => batch.files),
    mixed.map(item => item.file),
  );
  assert.ok(windowsMixed.length <= WINDOWS_MAX_BROWSER_PROCESSES_PER_SHARD);
  for (const batch of windowsMixed) {
    assert.ok(batch.files.length <= WINDOWS_MAX_FILES_PER_BROWSER_PROCESS);
    assert.ok(batch.testCount <= WINDOWS_MAX_TESTS_PER_BROWSER_PROCESS);
  }

  // More than one stress owner keeps its own relative order, and no ordinary
  // test can ever be scheduled behind either retained host-GPU generation.
  const multipleStressBatches = partitionBrowserShardInventory([
    inventoryItem('ordinary-a', 2),
    inventoryItem('stress-a', 3, true),
    inventoryItem('ordinary-b', 4),
    inventoryItem('stress-b', 5, true),
    inventoryItem('ordinary-c', 6),
    inventoryItem('host-terminal', 7, true, true),
  ], true);
  assert.deepEqual(
    multipleStressBatches.map(batch => ({
      files: batch.files,
      tests: batch.testCount,
    })),
    [
      {
        files: ['ordinary-a', 'ordinary-b', 'ordinary-c'],
        tests: 12,
      },
      { files: ['stress-a'], tests: 3 },
      { files: ['stress-b'], tests: 5 },
      { files: ['host-terminal'], tests: 7 },
    ],
  );

  assert.throws(
    () => partitionBrowserShardInventory([
      inventoryItem('terminal-a', 1, true, true),
      inventoryItem('terminal-b', 1, true, true),
    ], true),
    { code: 'shard-host-terminal-files' },
  );

  // Six legal files that together own 74 tests overrun a hosted Firefox
  // process. Test weight divides that exact shape without adding a ninth
  // process or weakening the six-file fence.
  const formerlyOversized = [2, 35, 4, 7, 8, 18].map(
    (tests, index) => inventoryItem(
      `tests/browser/weighted-${index}.spec.mjs`,
      tests,
    ),
  );
  assert.deepEqual(
    partitionBrowserShardInventory(formerlyOversized).map(batch => ({
      files: batch.files.length,
      tests: batch.testCount,
    })),
    [
      { files: 2, tests: 37 },
      { files: 4, tests: 37 },
    ],
  );

  const fileCapacity =
    MAX_FILES_PER_BROWSER_PROCESS *
    MAX_ORDINARY_BROWSER_PROCESSES_PER_SHARD;
  assert.equal(partitionBrowserShardInventory(
    Array.from({ length: fileCapacity }, (_unused, index) => ({
      file: String(index),
      hostTerminal: false,
      intensive: false,
      tests: 1,
    })),
  ).length, MAX_ORDINARY_BROWSER_PROCESSES_PER_SHARD);
  assert.throws(
    () => partitionBrowserShardInventory(
      Array.from({ length: fileCapacity + 1 }, (_unused, index) => ({
        file: String(index),
        hostTerminal: false,
        intensive: false,
        tests: 1,
      })),
    ),
    { code: 'shard-file-capacity' },
  );
  assert.throws(
    () => partitionBrowserShardInventory([
      inventoryItem(
        'too-large.spec.mjs',
        MAX_TESTS_PER_BROWSER_PROCESS + 1,
      ),
    ]),
    { code: 'shard-file-too-many-tests' },
  );
  assert.throws(
    () => partitionBrowserShardInventory(
      Array.from({
        length: MAX_ORDINARY_BROWSER_PROCESSES_PER_SHARD + 1,
      }, (_unused, index) => ({
        file: `weighted-${index}.spec.mjs`,
        hostTerminal: false,
        intensive: false,
        tests: MAX_TESTS_PER_BROWSER_PROCESS,
      })),
    ),
    { code: 'shard-process-capacity' },
  );
  assert.throws(
    () => partitionBrowserShardInventory([]),
    { code: 'shard-inventory-list' },
  );
  assert.throws(
    () => partitionBrowserShardInventory([
      inventoryItem('duplicate', 1),
      inventoryItem('duplicate', 1),
    ]),
    { code: 'shard-files-unique' },
  );
  assert.throws(
    () => partitionBrowserShardInventory([
      inventoryItem('valid.spec.mjs', 1),
    ], 'yes'),
    { code: 'shard-intensive-flag' },
  );
  assert.throws(
    () => partitionBrowserShardInventory([{
      file: 'invalid-terminal.spec.mjs',
      hostTerminal: true,
      intensive: false,
      tests: 1,
    }], true),
    { code: 'shard-inventory-item' },
  );
  assert.throws(
    () => partitionBrowserShardInventory(
      [inventoryItem('valid.spec.mjs', 1)],
      false,
      {
        maxFilesPerProcess: 6,
        maxOrdinaryProcessesPerShard: 10,
        maxProcessesPerShard: 10,
        maxTestsPerProcess: 40,
      },
    ),
    { code: 'shard-limits' },
  );
});

// The ladder arithmetic is a property of the planner; which ports a machine
// happens to have free is not. Every assertion about the arithmetic injects a
// probe, so this test says the same thing on a CI runner, a developer laptop
// with a leftover server, and a container with something on 4173.
const allPortsFree = ports => new Set(ports);
const portsFreeExcept = busy => ports =>
  new Set(ports.filter(port => !busy.has(port)));

test('bounded processes receive non-overlapping server and evidence ports', () => {
  assert.deepEqual(
    planBrowserBatchPorts({
      CELLUCID_BROWSER_TEST_PORT: '5000',
      CELLUCID_BROWSER_TEST_SAMPLE_PORT: '5001',
    }, 3, allPortsFree),
    [
      { port: 5000, samplePort: 5001 },
      { port: 5002, samplePort: 5003 },
      { port: 5004, samplePort: 5005 },
    ],
  );
  assert.deepEqual(
    planBrowserBatchPorts({
      CELLUCID_BROWSER_TEST_PORT: '5057',
      CELLUCID_BROWSER_TEST_SAMPLE_PORT: '5058',
    }, 3, allPortsFree),
    [
      { port: 5057, samplePort: 5058 },
      { port: 5063, samplePort: 5064 },
      { port: 5065, samplePort: 5066 },
    ],
    'allocation must cross the Fetch-blocked SIP ports without assigning them',
  );
  assert.deepEqual(
    planBrowserBatchPorts(
      {},
      MAX_BROWSER_PROCESSES_PER_SHARD,
      allPortsFree,
    ).slice(-2),
    [
      { port: 4187, samplePort: 4188 },
      { port: 4191, samplePort: 4192 },
    ],
    'the default CI range must remain bounded through the ninth process pair',
  );
  assert.throws(
    () => planBrowserBatchPorts({}, MAX_BROWSER_PROCESSES_PER_SHARD + 1),
    { code: 'shard-batch-count-maximum' },
  );
  assert.throws(
    () => planBrowserBatchPorts({
      CELLUCID_BROWSER_TEST_PORT: '65534',
      CELLUCID_BROWSER_TEST_SAMPLE_PORT: '65535',
    }, 2, allPortsFree),
    { code: 'shard-ports' },
  );
});

test('an occupied rung is stepped over rather than failing every batch', () => {
  // The ladder is discovered, not assumed. With `reuseExistingServer: false`,
  // one service on 4173 (a container, a self-hosted runner, a leftover
  // server from an interrupted run) would fail all nine batches identically,
  // and the only recovery would be a human setting an environment variable.
  assert.deepEqual(
    planBrowserBatchPorts({}, 2, portsFreeExcept(new Set([4173]))),
    [
      { port: 4175, samplePort: 4176 },
      { port: 4177, samplePort: 4178 },
    ],
    'an occupied application port must skip the whole pair',
  );
  assert.deepEqual(
    planBrowserBatchPorts({}, 2, portsFreeExcept(new Set([4176]))),
    [
      { port: 4173, samplePort: 4174 },
      { port: 4177, samplePort: 4178 },
    ],
    'an occupied CORS sample port must skip the whole pair too',
  );
  assert.throws(
    () => planBrowserBatchPorts({}, 2, () => new Set()),
    { code: 'shard-ports', message: /CELLUCID_BROWSER_TEST_PORT/ },
    'exhaustion must name what it wanted, what it found, and the way out',
  );
});

test('the real probe calls a held port taken, and free ones free', async () => {
  const hold = port => new Promise(resolve => {
    const holder = createServer();
    holder.once('error', () => resolve(null));
    holder.listen(port, '127.0.0.1', () => resolve(holder));
  });
  const release = holder => new Promise(resolve => holder.close(resolve));
  // Four ports in a row that this test could bind, so it knows which are free. They lie below the range a system gives
  // out by itself (from 32768 on Linux, 49152 on macOS and on a Windows left as it is): there every connection of a
  // busy machine may take the next one. Another run of this test finds the first of the four held, and goes on to the
  // next four.
  let held = [];
  for (let first = 7400; held.length < 4; first += 4) {
    assert.ok(first < 10_000, 'four free ports in a row');
    for (let port = first; port < first + 4; port += 1) {
      const holder = await hold(port);
      if (holder === null) break;
      held.push(holder);
    }
    if (held.length < 4) {
      await Promise.all(held.map(release));
      held = [];
    }
  }
  const [taken, ...others] = held;
  try {
    await Promise.all(others.map(release));
    const { port } = taken.address();
    assert.deepEqual(
      planBrowserBatchPorts({
        CELLUCID_BROWSER_TEST_PORT: String(port),
        CELLUCID_BROWSER_TEST_SAMPLE_PORT: String(port + 1),
      }, 1),
      [{ port: port + 2, samplePort: port + 3 }],
    );
  } finally {
    await release(taken);
  }
});
