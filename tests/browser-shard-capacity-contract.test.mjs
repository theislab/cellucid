/**
 * The CI browser jobs run as many shards as the real spec inventory needs,
 * and every shard fits the bounded runner.
 *
 * `scripts/run-browser-shard-bounded.mjs` refuses a shard whose files need
 * more browser processes than its runner allows ("increase the CI shard
 * count"). That refusal is decided by the spec files themselves, so a new
 * spec can push a shard over its bound without touching the workflow. So
 * the browser job's shard count follows the specs by a rule: it is the
 * fewest at which every shard of every engine fits its bounded processes on
 * every runner the matrix uses (Playwright shards by test count, and the
 * files a shard holds are what overflow). This plans every shard of every
 * count up to a few past the workflow's, with the control walk set apart
 * (`CELLUCID_CONTROL_WALK`, as the job sets it), from Playwright's own
 * sharding -- the same plan the runner makes -- and fails naming the count
 * and the lines of the workflow to change when the matrix is not that
 * count. The walk job runs a shard for each of the walk's files
 * (`browser-workflow-sharding-contract`), and each of its shards fits too.
 * The browser job's shards hold no file of the walk, and the walk job's
 * shards hold each of its files, one a shard.
 *
 * One listing a job plans every shard of every count and project
 * (`tests/helpers/shard-plan-reporter.mjs`, Playwright's `createTestGroups`
 * and `filterForShard` replicated for the pinned version), and real
 * `--shard` listings of one engine at the workflow's count (every other
 * shard and the last: every boundary between two shards) are compared with
 * their plans, test for test, so a change of Playwright's sharding is
 * caught. A listing of each shard in a process of its own is too slow under
 * load (measured: 38_decisions_testing_and_hosted_runners/measurements.md).
 *
 * Each job's specs are listed in the environment its runner has, not this
 * machine's: a test skipped where it is declared (a sample of the datasets
 * not checked out, an interpreter not named) weighs nothing in Playwright's
 * sharding, so a checkout of the datasets beside this one, or an interpreter
 * named here, would move every boundary and the count with it.
 */

// It lists the shards with Playwright, in child processes.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  extractBoundedShardInventory,
  partitionBrowserShardInventory,
  resolveBrowserShardLimits,
  shouldIsolateProcessIntensiveFiles,
} from '../scripts/run-browser-shard-bounded.mjs';
import { SIBLING_REPOSITORIES, siblingRoot } from '../scripts/shared-files.mjs';
import { PINNED_PLAYWRIGHT_VERSION } from './helpers/shard-plan-reporter.mjs';
import { readWorkflow } from './helpers/workflow.mjs';

const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const playwrightCli = createRequire(import.meta.url).resolve('@playwright/test/cli');

const shardPlanReporter = fileURLToPath(new URL('./helpers/shard-plan-reporter.mjs', import.meta.url));

/** The runners CI's matrices use, as `RUNNER_OS` names them. */
const RUNNERS = ['Linux', 'macOS', 'Windows'];

/**
 * How many counts past the workflow's are planned when its count does not
 * fit: each costs a plan of every test, in the one listing.
 */
const COUNTS_PAST = 8;

/** Run Playwright's CLI on the repository in the environment `env`, whole; resolve its stdout. */
function playwright(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [playwrightCli, 'test', ...args], {
      cwd: repositoryRoot,
      env: { ...env, FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) {
        resolve(stdout);
        return;
      }
      // The JSON reporter writes configuration and load errors to stdout.
      reject(new Error(`playwright ${args.join(' ')} exited ${code}: ${stderr}${stdout.slice(-4000)}`));
    });
  });
}

/**
 * Every spec of a JSON shard report, as the test file that holds it (its
 * top-level suite, which the bounded runner replays) and its title.
 */
function listedTests(report, testDir) {
  const tests = [];
  const walk = (suites, file) => {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) tests.push(`${resolve(testDir, file)} › ${spec.title}`);
      walk(suite.suites, file);
    }
  };
  for (const fileSuite of report.suites ?? []) walk([fileSuite], fileSuite.file);
  return tests.sort();
}

/** The shards `1/n` to `n/n`. */
const sharesOf = total => Array.from({ length: total }, (_, at) => `${at + 1}/${total}`);

/**
 * The environment `job` lists its specs in on its runner: this machine's
 * without any variable of Cellucid's but those the workflow and the job set,
 * and every sibling repository the job does not check out absent (its
 * variable naming a folder that does not exist, under `absent`).
 */
function runnerEnvironment(workflow, job, absent) {
  const machine = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('CELLUCID_')));
  const checkedOut = new Set(job.steps
    .filter(step => String(step.uses ?? '').startsWith('actions/checkout@') && typeof step.with?.repository === 'string')
    .map(step => step.with.repository.split('/').at(-1)));
  const siblings = Object.fromEntries(Object.entries(SIBLING_REPOSITORIES).map(([repository, variable]) => [
    variable,
    checkedOut.has(repository) ? siblingRoot(repository) ?? join(absent, repository) : join(absent, repository),
  ]));
  return { ...machine, ...siblings, ...workflow.env, ...job.env };
}

/**
 * A browser job of the workflow (read as YAML): its shards, its engines,
 * the `CELLUCID_CONTROL_WALK` it runs with, and the environment its runner
 * lists the specs in (given the folder siblings are absent under).
 */
function browserJob(workflow, id) {
  const job = workflow.jobs[id];
  assert.ok(job, `the workflow has the job ${id}`);
  const { shard: shards, browser: projects } = job.strategy?.matrix ?? {};
  const controlWalk = job.env?.CELLUCID_CONTROL_WALK;
  assert.ok(Array.isArray(shards) && Array.isArray(projects) && typeof controlWalk === 'string',
    `the ${id} matrix lists its shards and engines, and its job sets CELLUCID_CONTROL_WALK`);
  const total = shards.length;
  assert.deepEqual(shards, sharesOf(total), `the ${id} shards are every share of one count`);
  return { id, shards, total, projects, controlWalk, environment: absent => runnerEnvironment(workflow, job, absent) };
}

const CONTROL_WALK_FILE = /[\\/]control-walk-\d+-of-\d+\.spec\.mjs$/;

/**
 * One listing of `job`'s specs planning every shard of each count of
 * `totals`, and real `--shard` listings of `compared` at the job's own count
 * (every other shard and the last) beside their plans.
 */
async function planJob(job, totals, compared, cacheRoot) {
  const planFile = join(cacheRoot, `${job.id}.json`);
  const environment = { ...job.environment(join(cacheRoot, 'absent')), PWTEST_CACHE_DIR: join(cacheRoot, 'cache') };
  await playwright(['--list', `--reporter=${shardPlanReporter}`], {
    ...environment,
    CELLUCID_SHARD_PLAN_OUTPUT: planFile,
    CELLUCID_SHARD_PLAN_TOTALS: totals.join(','),
  });
  const plan = JSON.parse(await readFile(planFile, 'utf8'));
  assert.equal(plan.version, PINNED_PLAYWRIGHT_VERSION, 'the plan replicates the installed Playwright');
  const reports = new Map(Object.entries(plan.plans));
  // Real shards, test for test, against the plan: every other shard and
  // the last, whose first and last tests are every boundary between two
  // shards. A change of Playwright's sharding moves a boundary.
  const testDir = plan.plans[`${compared} ${job.shards[0]}`].config.projects[0].testDir;
  const comparisons = [];
  for (const [index, shard] of job.shards.entries()) {
    if (index % 2 !== 0 && index !== job.shards.length - 1) continue;
    const real = JSON.parse(await playwright(['--list', '--reporter=json', `--project=${compared}`, `--shard=${shard}`], environment));
    comparisons.push({ shard, real: listedTests(real, testDir), planned: listedTests(reports.get(`${compared} ${shard}`), testDir) });
  }
  return { reports, comparisons };
}

/**
 * Every shard of `job`'s engines at `total` shards on every runner: what
 * does not fit its bounded processes (the runner's own refusal, by shard),
 * and the files of each Linux shard (the inventories are the same on every
 * runner; only the limits differ).
 */
function shardsAt(reports, job, total) {
  const refused = [];
  const inventories = [];
  for (const runnerOs of RUNNERS) {
    const environment = { RUNNER_OS: runnerOs };
    const limits = resolveBrowserShardLimits(environment);
    for (const project of job.projects) {
      for (const shard of sharesOf(total)) {
        const inventory = extractBoundedShardInventory(reports.get(`${project} ${shard}`), project);
        if (runnerOs === 'Linux') inventories.push({ project, shard, inventory });
        const isolate = shouldIsolateProcessIntensiveFiles(project, environment) && inventory.some(item => item.intensive);
        try {
          partitionBrowserShardInventory(inventory, isolate, limits);
        } catch (error) {
          refused.push(`${runnerOs} ${project} ${shard}: ${error.message}`);
        }
      }
    }
  }
  return { refused, inventories };
}

// Playwright lists the specs nine times here, each a process of its own (four of them the walk's
// files alone): slow on hosted runners and on a machine at work, past the suite's fence for a
// hung test. Nothing here waits for anything but those processes, so this fence is only for one of
// them hanging.
test('the browser job runs the fewest shards at which every shard fits its runner\'s bounded processes, and every walk shard fits', { timeout: 600_000 }, async () => {
  const workflow = readWorkflow('test.yml');
  // The engine compared with real listings: in the browser job, the one
  // whose files carry the isolation tags.
  const browsers = browserJob(workflow, 'browsers');
  const walk = browserJob(workflow, 'control-walk');
  assert.deepEqual([browsers.controlWalk, walk.controlWalk], ['apart', 'only']);
  const jobs = [
    { job: browsers, compared: 'webkit', totals: Array.from({ length: browsers.total + COUNTS_PAST }, (_, at) => at + 1) },
    { job: walk, compared: 'chromium', totals: [walk.total] },
  ];
  for (const { job, compared } of jobs) assert.ok(job.projects.includes(compared), `${job.id} runs ${compared}`);

  const cacheRoot = await mkdtemp(join(tmpdir(), 'cellucid-shard-capacity-'));
  const planned = new Map();
  try {
    for (const { job, totals, compared } of jobs) planned.set(job.id, await planJob(job, totals, compared, cacheRoot));
  } finally {
    await rm(cacheRoot, { recursive: true, force: true });
  }

  for (const { job, compared } of jobs) {
    for (const { shard, real, planned: plan } of planned.get(job.id).comparisons) {
      assert.ok(real.length > 0, `${job.id} ${compared} ${shard} lists tests`);
      assert.deepEqual(plan, real, `the plan of ${job.id} ${compared} ${shard} is Playwright's own shard`);
    }
  }

  // The browser job: the fewest shards at which every shard fits, and none of them a file of the walk.
  const { reports } = planned.get(browsers.id);
  const atCount = shardsAt(reports, browsers, browsers.total);
  const fewest = jobs[0].totals.find(total => shardsAt(reports, browsers, total).refused.length === 0);
  const fix = fewest === undefined
    ? `no count up to ${browsers.total + COUNTS_PAST} fits; at ${browsers.total}: ${atCount.refused[0]}`
    : `in .github/workflows/test.yml, set the browsers job's matrix shard to ${JSON.stringify(sharesOf(fewest))}, `
      + `its include to a macos-latest webkit row for each, and its steps' matrix.shard == '1/${browsers.total}' to '1/${fewest}'`
      + (atCount.refused.length > 0 ? ` (at ${browsers.total}, ${atCount.refused[0]})` : ` (${browsers.total} fits, and so do fewer)`);
  assert.equal(browsers.total, fewest, `the browser job runs the fewest shards at which every shard of every engine fits its bounded processes on every runner: ${fix}`);
  for (const { project, shard, inventory } of atCount.inventories) {
    assert.deepEqual(inventory.filter(item => CONTROL_WALK_FILE.test(item.file)), [], `browsers ${project} shard ${shard} holds no control-walk file`);
  }
  assert.ok(atCount.inventories.some(({ inventory }) => inventory.length > 0), 'the browsers shards hold the spec files');

  // The walk job: each of its shards one walk file, and each of the walk's files a shard.
  const walkShards = shardsAt(planned.get(walk.id).reports, walk, walk.total);
  assert.deepEqual(walkShards.refused, [], 'every walk shard fits its bounded processes');
  for (const { project, shard, inventory } of walkShards.inventories) {
    assert.equal(inventory.length, 1, `control-walk ${project} shard ${shard} is one share of the walk`);
    assert.ok(CONTROL_WALK_FILE.test(inventory[0].file), `control-walk ${project} shard ${shard} holds the control walk alone`);
  }
  const specFiles = (await readdir(new URL('./browser/', import.meta.url)))
    .filter(file => CONTROL_WALK_FILE.test(`/${file}`))
    .map(file => `tests/browser/${file}`);
  assert.deepEqual(walkShards.inventories.map(({ inventory }) => inventory[0].file).sort(), specFiles.sort(), 'the walk job runs each of the walk\'s files once');
});
