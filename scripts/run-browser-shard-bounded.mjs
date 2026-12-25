#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BROWSER_TEST_PORT_VARIABLE,
  BROWSER_TEST_SAMPLE_PORT_VARIABLE,
  OTHER_WAY,
  isBrowserBlockedPort,
  resolveBrowserTestPorts,
  servedTheOtherWay,
} from './browser-test-ports.mjs';
import { ContractError } from '../assets/js/utils/errors.js';
import { dealFiles, secondsOn } from './lib/browser-parts.mjs';
import { openBrowserRuns } from './lib/browser-runs.mjs';
import { relativePath } from './lib/relative-path.mjs';
import { systemOf } from './lib/second-tries.mjs';
import { wasStarted } from './lib/started.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
export const PLAYWRIGHT_CLI = fileURLToPath(
  import.meta.resolve('@playwright/test/cli')
);
const SHARD_PATTERN = /^(?<current>[1-9][0-9]*)\/(?<total>[1-9][0-9]*)$/;
const PROJECT_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;

// A process per whole shard retains native GPU state long enough to degrade
// hosted macOS Firefox. A process per file exhausts WinSock
// resources late in Windows shards. Those are opposing host-level limits, not
// one universal batch size. On ordinary and native-GPU-vulnerable hosts, bound
// every browser lifetime to six files and forty tests. Windows instead keeps a
// shard to two longer-lived browser generations, each capped at twenty-four
// files and ninety tests, so connections are reused inside the browser rather
// than retiring enough network processes to exhaust the host socket pool.
//
// A small number of tests deliberately exercise repeated native GPU
// allocation/rollback generations or instrument and drive measured frame
// windows; vulnerable hosted native GPU processes must run each containing file
// in its own process because they retain enough state to degrade or crash the
// next unrelated page. A browser-process boundary alone is not a host-GPU
// boundary: hosted macOS Firefox can retain degraded GPU-service state after
// the stressing Firefox process exits. Vulnerable runtimes therefore run all
// ordinary conformance batches first, then process-isolated stress files, and
// finally at most one declared host-terminal stress file. That last class is
// allowed to degrade the shared native service only after every other contract
// has completed. Multiple host-terminal files in one shard are rejected because
// no ordering on one host can isolate the second from the first. Even with those
// declared isolation boundaries, no shard may launch more than nine browsers.
// A growing inventory must add another CI shard (or split an oversized spec)
// instead of silently weakening either host resource fence.
export const MAX_FILES_PER_BROWSER_PROCESS = 6;
export const MAX_TESTS_PER_BROWSER_PROCESS = 40;
export const MAX_ORDINARY_BROWSER_PROCESSES_PER_SHARD = 8;
export const MAX_BROWSER_PROCESSES_PER_SHARD = 9;
export const WINDOWS_MAX_FILES_PER_BROWSER_PROCESS = 24;
export const WINDOWS_MAX_TESTS_PER_BROWSER_PROCESS = 90;
export const WINDOWS_MAX_BROWSER_PROCESSES_PER_SHARD = 2;
// Playwright requires `@browser-process-intensive` at declaration time and its
// JSON reporter publishes the normalized tag without the leading `@`.
export const PROCESS_INTENSIVE_REPORT_TAG = 'browser-process-intensive';
// A host-terminal file is also process-intensive, but it has a stronger
// ordering contract: no browser test may run after it on a vulnerable host.
export const HOST_GPU_TERMINAL_REPORT_TAG = 'browser-host-gpu-terminal';
// How many rungs beyond the requested batch count the ladder may search
// before giving up, so a host occupying a few of them still yields a plan.
const PORT_CANDIDATE_OVERSUBSCRIPTION = 6;

const DEFAULT_BROWSER_SHARD_LIMITS = Object.freeze({
  maxFilesPerProcess: MAX_FILES_PER_BROWSER_PROCESS,
  maxOrdinaryProcessesPerShard: MAX_ORDINARY_BROWSER_PROCESSES_PER_SHARD,
  maxProcessesPerShard: MAX_BROWSER_PROCESSES_PER_SHARD,
  maxTestsPerProcess: MAX_TESTS_PER_BROWSER_PROCESS,
});
const WINDOWS_BROWSER_SHARD_LIMITS = Object.freeze({
  maxFilesPerProcess: WINDOWS_MAX_FILES_PER_BROWSER_PROCESS,
  maxOrdinaryProcessesPerShard: WINDOWS_MAX_BROWSER_PROCESSES_PER_SHARD,
  maxProcessesPerShard: WINDOWS_MAX_BROWSER_PROCESSES_PER_SHARD,
  maxTestsPerProcess: WINDOWS_MAX_TESTS_PER_BROWSER_PROCESS,
});

function readOption(argument, name) {
  const prefix = `--${name}=`;
  return argument.startsWith(prefix) ? argument.slice(prefix.length) : null;
}

/**
 * Parse the deliberately small public surface used by CI.
 *
 * `--shard=k/n` is the k-th of n parts of about the same time
 * (`planBrowserParts`). `--plan` prints all n and runs none; `RUNNER_OS=macOS`
 * in the environment plans for that system.
 *
 * `--global-timeout=<ms>`, Playwright's own option, bounds the whole shard: each
 * browser process is given what is left of it (`openBrowserRuns`), so a test
 * that hangs is failed and named by Playwright, its trace and page kept, before
 * CI's step is killed with neither.
 *
 * `--served-the-other-way` serves the application the way a run that says
 * nothing is not (`servedTheOtherWay`, `browser-test-ports.mjs`).
 *
 * @param {string[]} arguments_
 * @returns {Readonly<{project: string, shard: string, headed: boolean, plan: boolean, otherWay: boolean, globalTimeoutMs: number|null}>}
 */
export function parseBoundedShardArguments(arguments_) {
  let project = null;
  let shard = null;
  let headed = false;
  let plan = false;
  let otherWay = false;
  let globalTimeoutMs = null;

  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    const projectValue = readOption(argument, 'project');
    const shardValue = readOption(argument, 'shard');

    if (projectValue !== null) {
      if (project !== null) throw new ContractError('script-option-twice', '--project may be supplied once.');
      project = projectValue;
      continue;
    }
    if (shardValue !== null) {
      if (shard !== null) throw new ContractError('script-option-twice', '--shard may be supplied once.');
      shard = shardValue;
      continue;
    }
    const timeoutValue = readOption(argument, 'global-timeout');
    if (timeoutValue !== null) {
      if (globalTimeoutMs !== null) throw new ContractError('script-option-twice', '--global-timeout may be supplied once.');
      if (!/^[1-9][0-9]*$/.test(timeoutValue)) throw new ContractError('shard-time-form', '--global-timeout must be a whole number of milliseconds above 0.');
      globalTimeoutMs = Number(timeoutValue);
      continue;
    }
    if (argument === '--plan') {
      if (plan) throw new ContractError('script-option-twice', '--plan may be supplied once.');
      plan = true;
      continue;
    }
    if (argument === OTHER_WAY) {
      if (otherWay) throw new ContractError('script-option-twice', `${OTHER_WAY} may be supplied once.`);
      otherWay = true;
      continue;
    }
    if (argument === '--headed') {
      if (headed) throw new ContractError('script-option-twice', '--headed may be supplied once.');
      headed = true;
      continue;
    }
    if (argument === '--project' || argument === '--shard') {
      const value = arguments_[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new ContractError('shard-option-value', `${argument} requires a value.`);
      }
      if (argument === '--project') {
        if (project !== null) throw new ContractError('script-option-twice', '--project may be supplied once.');
        project = value;
      } else {
        if (shard !== null) throw new ContractError('script-option-twice', '--shard may be supplied once.');
        shard = value;
      }
      index += 1;
      continue;
    }
    throw new ContractError('shard-option-unknown', `Unknown bounded browser-shard option: ${argument}`);
  }

  if (!project || !PROJECT_PATTERN.test(project)) {
    throw new ContractError('shard-project-name',
      '--project must name one Playwright project using letters, digits, _ or -.'
    );
  }
  const shardMatch = shard?.match(SHARD_PATTERN);
  if (!shardMatch) {
    throw new ContractError('shard-form', '--shard must use the positive-integer form N/M.');
  }
  const current = Number(shardMatch.groups.current);
  const total = Number(shardMatch.groups.total);
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(total)) {
    throw Object.assign(new RangeError('--shard values must be safe positive integers.'), { code: 'shard-values' });
  }
  if (current > total) {
    throw Object.assign(new RangeError(
      `--shard numerator ${current} cannot exceed denominator ${total}.`
    ), { code: 'shard-numerator' });
  }

  return Object.freeze({ project, shard: `${current}/${total}`, headed, plan, otherWay, globalTimeoutMs });
}

/**
 * Playwright's arguments for one batch of a shard, after `test`.
 *
 * @param {{ project: string, headed: boolean, files: ReadonlyArray<string> }} batch
 * @returns {string[]}
 */
export function playwrightBatchArguments({ project, headed, files }) {
  return [`--project=${project}`, ...(headed ? ['--headed'] : []), ...files];
}

/** A child's environment with color off, so its output reads as plain text. */
export function environmentWithoutForcedColor(environment) {
  const childEnvironment = { ...environment, NO_COLOR: '1' };
  delete childEnvironment.FORCE_COLOR;
  return childEnvironment;
}

function describeFailedProcess(result, operation) {
  if (result.error) {
    return `${operation} could not start: ${result.error.message}`;
  }
  const termination = result.signal
    ? `signal ${result.signal}`
    : `exit code ${result.status}`;
  const output = [result.stdout, result.stderr]
    .filter(value => typeof value === 'string' && value.trim() !== '')
    .join('\n');
  return output === ''
    ? `${operation} failed with ${termination}.`
    : `${operation} failed with ${termination}:\n${output}`;
}

/**
 * Playwright's JSON listing of what `selection` (the files of one batch, or
 * nothing: the whole set) selects in `project`.
 */
function listTests(project, selection, headed, environment) {
  const result = spawnSync(
    process.execPath,
    [
      PLAYWRIGHT_CLI,
      'test',
      '--list',
      '--reporter=json',
      `--project=${project}`,
      ...(headed ? ['--headed'] : []),
      ...selection,
    ],
    {
      cwd: REPOSITORY_ROOT,
      encoding: 'utf8',
      env: environmentWithoutForcedColor(environment),
      maxBuffer: MAX_CAPTURE_BYTES,
    }
  );
  if (result.error || result.status !== 0) {
    throw Object.assign(new Error(describeFailedProcess(result, 'Playwright shard discovery')), { code: 'shard-discovery-failed' });
  }

  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new SyntaxError(
      `Playwright shard discovery did not return JSON: ${error.message}`
    );
  }
}

function collectSuiteSpecs(suites, owner, specs) {
  for (const suite of suites ?? []) {
    for (const spec of suite.specs ?? []) {
      specs.push({ owner, spec });
    }
    collectSuiteSpecs(suite.suites, owner, specs);
  }
}

function repositoryRelativeTestFile(testDirectory, file) {
  const absoluteFile = isAbsolute(file) ? resolve(file) : resolve(testDirectory, file);
  const relativeFile = relativePath(REPOSITORY_ROOT, absoluteFile);
  if (
    relativeFile === '..' ||
    relativeFile.startsWith('../') ||
    isAbsolute(relativeFile)
  ) {
    throw Object.assign(new RangeError(
      `Playwright shard file is outside the repository: ${absoluteFile}`
    ), { code: 'shard-file-outside' });
  }
  return relativeFile;
}

/**
 * The files of one Playwright listing, each with its count of tests.
 * `fullyParallel` is false, so a file is never divided: it can be dealt to any
 * part and run there without dropping or duplicating a test. Its test count is
 * kept because file count alone does not bound browser-process lifetime.
 *
 * A test's file is the top-level suite of Playwright's JSON report, never the
 * `file` of its spec: that is the source location of the `test()` call, which
 * is a helper module when a spec file declares its tests through one
 * (`control-walk-<k>-of-<n>.spec.mjs` through `helpers/control-walk.mjs`).
 * Replaying that location as a file filter matches no test file, so Playwright
 * runs the batch's other files and drops those tests without a failure.
 *
 * @param {object} report
 * @param {string} project
 * @returns {ReadonlyArray<Readonly<{
 *   file: string,
 *   hostTerminal: boolean,
 *   intensive: boolean,
 *   tests: number,
 * }>>}
 */
export function extractBoundedShardInventory(report, project) {
  if (!report || typeof report !== 'object') {
    throw new ContractError('shard-report-object', 'Playwright shard report must be an object.');
  }
  if (Array.isArray(report.errors) && report.errors.length > 0) {
    throw Object.assign(new Error(
      `Playwright shard discovery reported ${report.errors.length} error(s).`
    ), { code: 'shard-discovery-errors' });
  }
  const projectConfig = report.config?.projects?.find(
    candidate => candidate?.name === project
  );
  if (!projectConfig || typeof projectConfig.testDir !== 'string') {
    throw Object.assign(new Error(`Playwright project ${project} has no resolved testDir.`), { code: 'shard-project-test-dir' });
  }

  const listedSpecs = [];
  for (const fileSuite of report.suites ?? []) {
    if (
      fileSuite === null ||
      typeof fileSuite !== 'object' ||
      typeof fileSuite.file !== 'string' ||
      fileSuite.file === ''
    ) {
      throw new ContractError('shard-suite-file',
        'Every top-level Playwright shard suite must name its test file.'
      );
    }
    collectSuiteSpecs([fileSuite], fileSuite.file, listedSpecs);
  }
  if (listedSpecs.length === 0) {
    throw Object.assign(new Error(`Playwright assigned no files to ${project} shard.`), { code: 'shard-no-files' });
  }

  const inventoryByFile = new Map();
  for (const { owner, spec } of listedSpecs) {
    if (
      spec === null ||
      typeof spec !== 'object' ||
      !Array.isArray(spec.tags) ||
      spec.tags.some(tag => typeof tag !== 'string') ||
      !Array.isArray(spec.tests) ||
      spec.tests.length === 0
    ) {
      throw new ContractError('shard-spec-tags',
        'Every Playwright shard spec must publish string tags and at least one test.'
      );
    }
    if (
      spec.tests.some(
        test => test === null ||
          typeof test !== 'object' ||
          test.projectName !== project
      )
    ) {
      throw Object.assign(new Error(
        `Playwright shard discovery mixed projects inside ${project}.`
      ), { code: 'shard-projects-mixed' });
    }
    const file = repositoryRelativeTestFile(projectConfig.testDir, owner);
    const previous = inventoryByFile.get(file) ?? {
      hostTerminal: false,
      intensive: false,
      tests: 0,
    };
    const nextCount = previous.tests + spec.tests.length;
    if (!Number.isSafeInteger(nextCount)) {
      throw Object.assign(new RangeError(`Playwright test count overflowed for ${file}.`), { code: 'shard-test-count-overflow' });
    }
    const specIsHostTerminal = spec.tags.includes(
      HOST_GPU_TERMINAL_REPORT_TAG
    );
    inventoryByFile.set(file, {
      hostTerminal: previous.hostTerminal || specIsHostTerminal,
      intensive:
        previous.intensive ||
        specIsHostTerminal ||
        spec.tags.includes(PROCESS_INTENSIVE_REPORT_TAG),
      tests: nextCount,
    });
  }
  return Object.freeze(
    Array.from(
      inventoryByFile,
      ([file, { hostTerminal, intensive, tests }]) =>
        Object.freeze({ file, hostTerminal, intensive, tests })
    )
  );
}

/**
 * Linux WebKit and macOS Firefox are the hosted implementations observed
 * retaining native GPU state across otherwise fully retired pages. Keep the
 * workload declaration in the specs engine-neutral, then apply its extra
 * process boundary only to those exact implementations; other cells retain
 * their proven process plan.
 *
 * @param {string} project
 * @param {Record<string, string | undefined>} environment
 * @param {NodeJS.Platform} [platform]
 * @returns {boolean}
 */
export function shouldIsolateProcessIntensiveFiles(
  project,
  environment,
  platform = process.platform
) {
  if (typeof project !== 'string' || !PROJECT_PATTERN.test(project)) {
    throw new ContractError('shard-isolation-project', 'Browser isolation project name is invalid.');
  }
  if (environment === null || typeof environment !== 'object') {
    throw new ContractError('shard-environment-object', 'Browser isolation environment must be an object.');
  }
  const runnerOs = environment.RUNNER_OS;
  if (runnerOs !== undefined && typeof runnerOs !== 'string') {
    throw new ContractError('shard-runner-os', 'RUNNER_OS must be a string when supplied.');
  }
  const linux = runnerOs === undefined
    ? platform === 'linux'
    : runnerOs === 'Linux';
  const macos = runnerOs === undefined
    ? platform === 'darwin'
    : runnerOs === 'macOS';
  return (
    (project === 'webkit' && linux) ||
    (project === 'firefox' && macos)
  );
}

/**
 * Select the resource fence owned by the host, independently of the browser
 * engine. GitHub publishes RUNNER_OS; process.platform is the exact local
 * fallback used by contributors and self-hosted runs.
 *
 * @param {Record<string, string | undefined>} environment
 * @param {NodeJS.Platform} [platform]
 * @returns {Readonly<{
 *   maxFilesPerProcess: number,
 *   maxOrdinaryProcessesPerShard: number,
 *   maxProcessesPerShard: number,
 *   maxTestsPerProcess: number,
 * }>}
 */
export function resolveBrowserShardLimits(
  environment,
  platform = process.platform,
) {
  if (environment === null || typeof environment !== 'object') {
    throw new ContractError('shard-environment-object', 'Browser shard environment must be an object.');
  }
  if (typeof platform !== 'string' || platform === '') {
    throw new ContractError('shard-platform', 'Browser shard platform must be a non-empty string.');
  }
  const runnerOs = environment.RUNNER_OS;
  if (runnerOs !== undefined && typeof runnerOs !== 'string') {
    throw new ContractError('shard-runner-os', 'RUNNER_OS must be a string when supplied.');
  }
  const windows = runnerOs === undefined
    ? platform === 'win32'
    : runnerOs === 'Windows';
  return windows
    ? WINDOWS_BROWSER_SHARD_LIMITS
    : DEFAULT_BROWSER_SHARD_LIMITS;
}

function assertBrowserShardLimits(limits) {
  const keys = limits !== null && typeof limits === 'object'
    ? Reflect.ownKeys(limits)
    : [];
  const expectedKeys = [
    'maxFilesPerProcess',
    'maxOrdinaryProcessesPerShard',
    'maxProcessesPerShard',
    'maxTestsPerProcess',
  ];
  if (
    limits === null ||
    typeof limits !== 'object' ||
    Array.isArray(limits) ||
    keys.length !== expectedKeys.length ||
    expectedKeys.some(key => !keys.includes(key)) ||
    keys.some(key => {
      const descriptor = Object.getOwnPropertyDescriptor(limits, key);
      return descriptor === undefined ||
        descriptor.enumerable !== true ||
        !Object.hasOwn(descriptor, 'value') ||
        !Number.isSafeInteger(descriptor.value) ||
        descriptor.value < 1;
    }) ||
    limits.maxOrdinaryProcessesPerShard > limits.maxProcessesPerShard ||
    limits.maxProcessesPerShard > MAX_BROWSER_PROCESSES_PER_SHARD ||
    !Number.isSafeInteger(
      limits.maxFilesPerProcess * limits.maxProcessesPerShard,
    )
  ) {
    throw new ContractError('shard-limits',
      'Browser shard limits must contain positive safe file, test, ordinary-process, and absolute-process bounds.',
    );
  }
}

/**
 * Why the files a batch hands Playwright do not select exactly that batch's
 * share of the shard inventory, or `null` when they do.
 *
 * A file argument is a filter, not a name: one that matches no test file
 * selects nothing without an error while the batch's other files still run,
 * and one that matches more files than its own runs tests twice. Either way the
 * shard would report tests it never ran, or ran twice, as completed, so each
 * batch's selection is listed and compared before the batch runs.
 *
 * @param {ReadonlyArray<Readonly<{ file: string, tests: number }>>} planned
 * @param {ReadonlyArray<Readonly<{ file: string, tests: number }>>} listed
 * @returns {string | null}
 */
export function describeBatchSelectionMismatch(planned, listed) {
  const count = items => new Map(items.map(item => [item.file, item.tests]));
  const plannedCounts = count(planned);
  const listedCounts = count(listed);
  const differences = [];
  for (const [file, tests] of plannedCounts) {
    const selected = listedCounts.get(file) ?? 0;
    if (selected !== tests) {
      differences.push(`${file}: planned ${tests} tests, selected ${selected}`);
    }
  }
  for (const [file, tests] of listedCounts) {
    if (!plannedCounts.has(file)) {
      differences.push(`${file}: planned 0 tests, selected ${tests}`);
    }
  }
  return differences.length === 0
    ? null
    : `The batch's file arguments do not select its planned tests:\n${
      differences.map(line => `  - ${line}`).join('\n')
    }`;
}

/**
 * Partition one exact Playwright shard without allowing file count, test
 * weight, or process churn to become unbounded. Vulnerable native-GPU runs
 * preserve relative order inside the ordinary and intensive inventories but
 * quarantine every intensive singleton after all ordinary batches. A declared
 * host-terminal singleton runs after those process-isolated files. A stress
 * process may outlive Firefox in a shared host GPU service, so process isolation
 * without explicit ordering is not an isolation boundary for later tests.
 *
 * @param {Array<{
 *   file: string,
 *   hostTerminal: boolean,
 *   intensive: boolean,
 *   tests: number,
 * }>} inventory
 * @param {boolean} [isolateProcessIntensiveFiles]
 * @param {Readonly<{
 *   maxFilesPerProcess: number,
 *   maxOrdinaryProcessesPerShard: number,
 *   maxProcessesPerShard: number,
 *   maxTestsPerProcess: number,
 * }>} [limits]
 * @returns {ReadonlyArray<Readonly<{
 *   files: ReadonlyArray<string>,
 *   hostTerminal: boolean,
 *   testCount: number,
 * }>>} `hostTerminal`: nothing may run on this host after the batch
 */
export function partitionBrowserShardInventory(
  inventory,
  isolateProcessIntensiveFiles = false,
  limits = DEFAULT_BROWSER_SHARD_LIMITS,
) {
  if (!Array.isArray(inventory) || inventory.length === 0) {
    throw new ContractError('shard-inventory-list',
      'Bounded browser shard inventory must be a non-empty array.'
    );
  }
  if (typeof isolateProcessIntensiveFiles !== 'boolean') {
    throw new ContractError('shard-intensive-flag',
      'Process-intensive browser isolation must be a boolean.'
    );
  }
  assertBrowserShardLimits(limits);
  for (const item of inventory) {
    const itemKeys = item !== null && typeof item === 'object'
      ? Reflect.ownKeys(item)
      : [];
    if (
      item === null ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.getPrototypeOf(item) !== Object.prototype ||
      itemKeys.length !== 4 ||
      !itemKeys.includes('file') ||
      !itemKeys.includes('hostTerminal') ||
      !itemKeys.includes('intensive') ||
      !itemKeys.includes('tests') ||
      itemKeys.some(key => {
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        return descriptor === undefined ||
          descriptor.enumerable !== true ||
          !Object.hasOwn(descriptor, 'value');
      }) ||
      typeof item.file !== 'string' ||
      item.file === '' ||
      typeof item.hostTerminal !== 'boolean' ||
      typeof item.intensive !== 'boolean' ||
      (item.hostTerminal && !item.intensive) ||
      !Number.isSafeInteger(item.tests) ||
      item.tests < 1
    ) {
      throw new ContractError('shard-inventory-item',
        'Every bounded browser shard item must contain one file, host-terminal and intensive flags, and a positive safe test count.'
      );
    }
    if (item.tests > limits.maxTestsPerProcess) {
      throw Object.assign(new RangeError(
        `${item.file} owns ${item.tests} tests, exceeding the per-process ` +
          `maximum of ${limits.maxTestsPerProcess}; split the spec file.`,
      ), { code: 'shard-file-too-many-tests' });
    }
  }
  const files = inventory.map(item => item.file);
  if (new Set(files).size !== inventory.length) {
    throw new ContractError('shard-files-unique', 'Bounded browser shard files must be unique.');
  }

  const hasIntensiveIsolation =
    isolateProcessIntensiveFiles &&
    inventory.some(item => item.intensive);
  const processCapacity = hasIntensiveIsolation
    ? limits.maxProcessesPerShard
    : limits.maxOrdinaryProcessesPerShard;
  const fileCapacity = limits.maxFilesPerProcess * processCapacity;
  if (inventory.length > fileCapacity) {
    throw Object.assign(new RangeError(
      `Browser shard assigns ${inventory.length} files, exceeding the bounded ` +
        `capacity of ${fileCapacity}; increase the CI shard count.`,
    ), { code: 'shard-file-capacity' });
  }

  const batches = [];
  let batchFiles = [];
  let batchTestCount = 0;
  const publishBatch = (hostTerminal = false) => {
    if (batchFiles.length === 0) return;
    batches.push(Object.freeze({
      files: Object.freeze(batchFiles),
      hostTerminal,
      testCount: batchTestCount,
    }));
    batchFiles = [];
    batchTestCount = 0;
  };
  const ordinaryInventory = isolateProcessIntensiveFiles
    ? inventory.filter(item => !item.intensive)
    : inventory;
  const intensiveInventory = isolateProcessIntensiveFiles
    ? inventory.filter(item => item.intensive && !item.hostTerminal)
    : [];
  const hostTerminalInventory = isolateProcessIntensiveFiles
    ? inventory.filter(item => item.hostTerminal)
    : [];
  if (hostTerminalInventory.length > 1) {
    throw Object.assign(new RangeError(
      `Browser shard contains ${hostTerminalInventory.length} host-terminal ` +
        'GPU files; place each in a separate CI shard.',
    ), { code: 'shard-host-terminal-files' });
  }
  for (const item of ordinaryInventory) {
    if (
      batchFiles.length === limits.maxFilesPerProcess ||
      (
        batchFiles.length > 0 &&
        batchTestCount + item.tests > limits.maxTestsPerProcess
      )
    ) {
      publishBatch();
    }
    batchFiles.push(item.file);
    batchTestCount += item.tests;
  }
  publishBatch();
  for (const item of intensiveInventory) {
    batchFiles.push(item.file);
    batchTestCount = item.tests;
    publishBatch();
  }
  for (const item of hostTerminalInventory) {
    batchFiles.push(item.file);
    batchTestCount = item.tests;
    publishBatch(true);
  }
  if (batches.length > processCapacity) {
    throw Object.assign(new RangeError(
      `Browser shard requires ${batches.length} bounded processes, exceeding ` +
        `the maximum of ${processCapacity}; increase the CI ` +
        `shard count.`,
    ), { code: 'shard-process-capacity' });
  }
  return Object.freeze(batches);
}

const BROWSER_TEST_PROBE_HOST = '127.0.0.1';
const PROBE_TIMEOUT_MS = 10_000;

/**
 * Which of these loopback ports can be bound right now.
 *
 * A listen probe is the only honest test — a port can look free and still
 * refuse a bind — and `net.Server#listen` is asynchronous, so the answer cannot
 * be read back in the synchronous runner that needs it. One short-lived child
 * probes the whole candidate list at once and prints the free ones, which costs
 * a single process start rather than one per port.
 *
 * A probe is not a reservation: something else may take a port between the
 * probe and the batch. That is why `reuseExistingServer: false` and the
 * server's `EADDRINUSE` exit both stay. This removes the
 * *predictable* collision — a fixed ladder meeting a host that already uses one
 * of its rungs — and does not pretend to remove the racy one.
 *
 * @param {ReadonlyArray<number>} ports
 * @returns {Set<number>}
 */
function probeFreeLoopbackPorts(ports) {
  if (ports.length === 0) return new Set();
  const script = `
    import { createServer } from 'node:net';
    const ports = JSON.parse(process.argv[1]);
    const free = [];
    for (const port of ports) {
      const bound = await new Promise(resolve => {
        const probe = createServer();
        probe.once('error', () => resolve(false));
        probe.listen(port, ${JSON.stringify(BROWSER_TEST_PROBE_HOST)}, () => {
          probe.close(() => resolve(true));
        });
      });
      if (bound) free.push(port);
    }
    process.stdout.write(JSON.stringify(free));
  `;
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', script, JSON.stringify([...ports])],
    { encoding: 'utf8', timeout: PROBE_TIMEOUT_MS },
  );
  if (result.status !== 0 || typeof result.stdout !== 'string') {
    // A probe that cannot run must not stop a run that would otherwise work.
    // Falling through to the unprobed ladder keeps the run going, and the
    // server still refuses a taken port loudly.
    return new Set(ports);
  }
  try {
    const free = JSON.parse(result.stdout);
    return Array.isArray(free) ? new Set(free) : new Set(ports);
  } catch {
    return new Set(ports);
  }
}

/**
 * Give every bounded child process its own server pair and therefore its own
 * Playwright output directory. A failed batch's evidence cannot be overwritten
 * by a later batch, and a failed server teardown cannot strand the next one.
 *
 * The ladder is discovered, not assumed: a fixed ladder (4173-4189) with
 * `reuseExistingServer: false` would turn any occupied rung into a hard stop
 * for all nine batches. On a container, a self-hosted runner, or a developer
 * machine with a leftover server from an interrupted run, every batch would
 * fail identically until a human set an environment variable. Each pair is
 * probed before it is planned, and an occupied pair is stepped over exactly
 * like a Fetch-blocked one.
 *
 * An explicitly configured start port is still honored as a start: a caller
 * who names a port is choosing where to look, not asserting what is free.
 *
 * @param {Record<string, string | undefined>} environment
 * @param {number} batchCount
 * @param {(port: number) => boolean} [isPortAvailable]
 * @returns {ReadonlyArray<Readonly<{port: number, samplePort: number}>>}
 */
export function planBrowserBatchPorts(
  environment,
  batchCount,
  probePorts = probeFreeLoopbackPorts,
) {
  if (!Number.isInteger(batchCount) || batchCount < 1) {
    throw Object.assign(new RangeError('Bounded browser shard batchCount must be positive.'), { code: 'shard-batch-count' });
  }
  if (batchCount > MAX_BROWSER_PROCESSES_PER_SHARD) {
    throw Object.assign(new RangeError(
      `Bounded browser shard cannot launch ${batchCount} processes; maximum ` +
        `is ${MAX_BROWSER_PROCESSES_PER_SHARD}.`,
    ), { code: 'shard-batch-count-maximum' });
  }
  const { port, samplePort } = resolveBrowserTestPorts(environment);
  const stride = Math.abs(samplePort - port) + 1;

  // Enough rungs that a host using some of them still leaves a full plan, and
  // few enough that the probe stays one quick pass. Fetch-blocked pairs are
  // dropped first so the probe never spends a bind on a port no browser can
  // navigate to anyway.
  const candidates = [];
  for (
    let candidateIndex = 0;
    candidates.length < batchCount * PORT_CANDIDATE_OVERSUBSCRIPTION;
    candidateIndex += 1
  ) {
    const candidate = Object.freeze({
      port: port + stride * candidateIndex,
      samplePort: samplePort + stride * candidateIndex,
    });
    if (candidate.port > 65535 || candidate.samplePort > 65535) break;
    // Binding a Fetch-blocked port succeeds, but every browser navigation to
    // it fails. Skip the whole pair so neither the application nor CORS sample
    // origin can silently become unreachable as a shard grows.
    if (
      isBrowserBlockedPort(candidate.port) ||
      isBrowserBlockedPort(candidate.samplePort)
    ) {
      continue;
    }
    candidates.push(candidate);
  }

  const free = probePorts(
    candidates.flatMap(candidate => [candidate.port, candidate.samplePort]),
  );
  // Both halves or neither: a batch needs an application origin and a CORS
  // sample origin, and half a pair is not usable by anything.
  const plan = candidates
    .filter(candidate => free.has(candidate.port) && free.has(candidate.samplePort))
    .slice(0, batchCount);
  if (plan.length < batchCount) {
    throw Object.assign(new RangeError(
      `Bounded browser shard cannot allocate one free port pair per batch: ` +
        `wanted ${batchCount}, found ${plan.length} between ${port} and ` +
        `${candidates.at(-1)?.samplePort ?? port}. Set ` +
        `${BROWSER_TEST_PORT_VARIABLE} to a free range.`
    ), { code: 'shard-ports' });
  }
  return Object.freeze(plan);
}

/**
 * A Windows batch that fails on a loopback network error
 * (`ERR_NO_BUFFER_SPACE` loading a module) has run out of a host resource,
 * and the job-level evidence step runs only minutes later, after every
 * batch, when the sockets of the failing one have drained. Print the picture
 * now: sockets per TCP state, the dynamic port range and free memory. On
 * other hosts the job-level step is enough.
 */
function recordHostStateAfterFailure(environment) {
  const windows = environment.RUNNER_OS === undefined
    ? process.platform === 'win32'
    : environment.RUNNER_OS === 'Windows';
  if (!windows) return;
  const snapshot = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      "netstat -ano -p tcp | Select-Object -Skip 4 | ForEach-Object { ($_ -split '\\s+')[4] } | Group-Object | Sort-Object Count -Descending | ForEach-Object { \"$($_.Name) $($_.Count)\" }; netsh int ipv4 show dynamicport tcp; Get-CimInstance Win32_OperatingSystem | ForEach-Object { \"FreePhysicalMemoryKB $($_.FreePhysicalMemory) FreeVirtualMemoryKB $($_.FreeVirtualMemory)\" }",
    ],
    { encoding: 'utf8', timeout: 30_000 },
  );
  const text = [snapshot.stdout, snapshot.stderr]
    .filter(value => typeof value === 'string' && value.trim() !== '')
    .join('\n');
  console.log(
    `[bounded] host state right after the failed batch:\n${text || '(unavailable)'}`,
  );
}

/** `environment` with the ports of one pair of the plan. */
function onPorts(environment, ports) {
  return {
    ...environment,
    [BROWSER_TEST_PORT_VARIABLE]: String(ports.port),
    [BROWSER_TEST_SAMPLE_PORT_VARIABLE]: String(ports.samplePort),
  };
}

/** `environment` with a pair of ports that nothing holds now, for one more run. */
export function onFreeBrowserPorts(environment) {
  return onPorts(environment, planBrowserBatchPorts(environment, 1)[0]);
}

/** What `partitionBrowserShardInventory` refuses of a part that holds too much for one host. */
const TOO_MUCH_FOR_ONE_PART = new Set(['shard-file-capacity', 'shard-process-capacity', 'shard-host-terminal-files']);

/**
 * Every part of a run in `count` parts, each with its files, its bounded
 * browser processes and the seconds its files are measured to take. The parts
 * are even in time (`scripts/lib/browser-parts.mjs`), and none holds more than
 * one host can (`partitionBrowserShardInventory`).
 *
 * @param {ReturnType<typeof extractBoundedShardInventory>} inventory - The whole set
 * @param {{ project: string, count: number, environment: Record<string, string | undefined>, secondsOf?: (file: string) => number }} run
 */
export function planBrowserParts(inventory, { project, count, environment, secondsOf = secondsOn(systemOf(environment), project, environment.CELLUCID_BROWSER_SET) }) {
  const isolate = shouldIsolateProcessIntensiveFiles(project, environment);
  const batchesOf = items => partitionBrowserShardInventory(items, isolate, resolveBrowserShardLimits(environment));
  const fits = items => {
    try {
      batchesOf(items);
      return true;
    } catch (error) {
      if (TOO_MUCH_FOR_ONE_PART.has(error?.code)) return false;
      throw error;
    }
  };
  return dealFiles(inventory, count, secondsOf, fits)
    .map(({ files, seconds }) => ({ inventory: files, seconds, batches: files.length === 0 ? [] : batchesOf(files) }));
}

/** The parts as a person chooses their count by: each one's minutes, and how even they are. */
export function describeBrowserParts(parts) {
  const minutes = seconds => (seconds / 60).toFixed(1);
  const all = parts.map(part => part.seconds);
  const mean = all.reduce((sum, seconds) => sum + seconds, 0) / all.length;
  return [
    ...parts.map((part, index) => `${index + 1}/${parts.length}: ${minutes(part.seconds)} minutes, ${part.inventory.length} files in ${part.batches.length} browser processes`),
    `The longest ${minutes(Math.max(...all))} minutes, the mean ${minutes(mean)}: ${(Math.max(...all) / mean).toFixed(2)} times.`,
  ].join('\n');
}

export async function runBoundedBrowserShard(
  { project, shard, headed, plan, otherWay, globalTimeoutMs },
  asked
) {
  const environment = otherWay ? servedTheOtherWay(asked) : asked;
  const [current, count] = shard.split('/').map(Number);
  if (plan) {
    const whole = extractBoundedShardInventory(listTests(project, [], headed, environment), project);
    console.log(describeBrowserParts(planBrowserParts(whole, { project, count, environment })));
    return;
  }
  const runs = openBrowserRuns({
    root: REPOSITORY_ROOT,
    playwright: PLAYWRIGHT_CLI,
    environment,
    timeLimitMs: globalTimeoutMs,
    onFreePorts: onFreeBrowserPorts,
  });
  const whole = extractBoundedShardInventory(listTests(project, [], headed, environment), project);
  const { inventory, batches, seconds } = planBrowserParts(whole, { project, count, environment })[current - 1];
  if (batches.length === 0) {
    throw Object.assign(new RangeError(`${count} parts are more than the ${whole.length} spec files of ${project}: part ${current} has none.`), { code: 'shard-no-files' });
  }
  const portPlan = planBrowserBatchPorts(environment, batches.length);
  const fileCount = inventory.length;
  const testCount = inventory.reduce((total, item) => total + item.tests, 0);
  console.log(
    `Running ${project} shard ${shard}: ${fileCount} files and ` +
      `${testCount} tests in ` +
      `${batches.length} bounded browser processes, ` +
      `about ${Math.ceil(seconds / 60)} minutes on GitHub's machines.`,
  );
  for (const [index, batch] of batches.entries()) {
    // Nothing may run after the batch that wears the host's GPU service out,
    // the other batches' second tries included.
    if (batch.hostTerminal) await runs.tryAgain();
    console.log(
      `\n[bounded ${index + 1}/${batches.length}: ` +
        `${batch.testCount} tests]\n` +
        batch.files.map(file => `  ${file}`).join('\n'),
    );
    const mismatch = runs.timeIsOver() ? null : describeBatchSelectionMismatch(
      inventory.filter(item => batch.files.includes(item.file)),
      extractBoundedShardInventory(
        listTests(project, batch.files, headed, environment),
        project,
      ),
    );
    if (mismatch !== null) throw Object.assign(new Error(mismatch), { code: 'shard-mismatch' });
    const passed = await runs.run({
      name: batch.files.join(', '),
      arguments: playwrightBatchArguments({ project, headed, files: batch.files }),
      environment: onPorts(environmentWithoutForcedColor(environment), portPlan[index]),
    });
    if (!passed) recordHostStateAfterFailure(environment);
  }
  await runs.tryAgain();

  const failures = runs.failures();
  if (failures.length > 0) {
    throw Object.assign(new Error(
      `${failures.length} failure(s) in ${project} shard ${shard}:\n${
        failures.map(failure => `  - ${failure}`).join('\n')
      }`
    ), { code: 'shard-batches-failed' });
  }
  console.log(
    `Completed all ${fileCount} files and ${testCount} tests in ${project} ` +
      `shard ${shard} ` +
      `across ${batches.length} bounded browser processes.`,
  );
}

async function main() {
  const options = parseBoundedShardArguments(process.argv.slice(2));
  await runBoundedBrowserShard(options, process.env);
}

if (wasStarted(import.meta)) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
