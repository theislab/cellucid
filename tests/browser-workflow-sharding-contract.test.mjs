// It imports the Playwright config, which names the run in the environment (CELLUCID_BROWSER_TEST_RUN).
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

import { expand, matrixCells, readWorkflow, runsIn } from './helpers/workflow.mjs';

/** The words of a step's command in `cell` (`matrixCells`), its expressions given their values. */
const wordsOf = (step, cell) => expand(step.run ?? '', cell).split(/\s+/).filter(Boolean);
/** The script `npm run` runs in `words`, or null. */
const npmScript = words => {
  const at = words.findIndex((word, index) => word === 'npm' && words[index + 1] === 'run');
  return at === -1 ? null : words[at + 2];
};
/** Whether `words` run the browser suite, whole or in shards (`npm run test:browser…`). */
const runsBrowsers = words => String(npmScript(words)).startsWith('test:browser');
/** The steps of `job` that run in `cell` while the job's status is `status`. */
const stepsIn = (job, cell, status = 'success') => job.steps.filter(step => runsIn(step, { ...cell, status }));
/** Every cell of `job` on every event the workflow runs on: a push, a pull request, the schedule and a dispatch. */
const everyCell = (workflow, id) => Object.keys(workflow.on).flatMap(event => matrixCells(id, workflow.jobs[id], event));

test('browser CI shards every engine with bounded process generations', async () => {
  const workflow = readWorkflow('test.yml');
  const [{ default: playwrightConfig }, packageJson] = await Promise.all([
    import('../playwright.config.mjs'),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ]);
  const browsers = workflow.jobs.browsers;
  const { matrix } = browsers.strategy;

  // Pushes and pull requests shard every engine on Linux plus WebKit on
  // macOS; the nightly schedule and manual dispatch shard every engine on
  // every operating system (WebKit on Linux and macOS, its two ports).
  assert.ok(workflow.on.schedule.every(({ cron }) => typeof cron === 'string' && cron.length > 0), 'the workflow runs on a schedule');
  assert.ok(Object.hasOwn(workflow.on, 'workflow_dispatch'), 'the workflow runs on a dispatch');
  const pairs = cells => [...new Set(cells.map(({ matrix: cell }) => `${cell.os} ${cell.browser}`))].sort();
  const onPush = ['ubuntu-latest chromium', 'ubuntu-latest firefox', 'ubuntu-latest webkit', 'macos-latest webkit'].sort();
  const everywhere = ['ubuntu-latest', 'macos-latest', 'windows-latest'].flatMap(os => ['chromium', 'firefox', 'webkit'].map(browser => `${os} ${browser}`))
    .filter(pair => pair !== 'windows-latest webkit').sort();
  assert.deepEqual(pairs(matrixCells('browsers', browsers, 'push')), onPush);
  assert.deepEqual(pairs(matrixCells('browsers', browsers, 'pull_request')), onPush);
  assert.deepEqual(pairs(matrixCells('browsers', browsers, 'schedule')), everywhere);
  assert.deepEqual(pairs(matrixCells('browsers', browsers, 'workflow_dispatch')), everywhere);
  // The shards are the matrix's own list, every share of one count: how many is the shard-capacity contract's
  // to hold (`browser-shard-capacity-contract`), and everything else here follows the list. Each engine on each
  // system runs every shard once.
  const shards = matrix.shard;
  assert.deepEqual(shards, Array.from({ length: shards.length }, (_, at) => `${at + 1}/${shards.length}`), 'the shards are every share of one count');
  const [firstShard] = shards;
  for (const event of Object.keys(workflow.on)) {
    const cells = matrixCells('browsers', browsers, event);
    for (const pair of pairs(cells)) {
      assert.deepEqual(cells.filter(({ matrix: cell }) => `${cell.os} ${cell.browser}` === pair).map(({ matrix: cell }) => cell.shard), shards, `${event}: ${pair} runs every shard once`);
    }
  }
  const cells = everyCell(workflow, 'browsers');
  for (const event of Object.keys(workflow.on)) {
    const names = matrixCells('browsers', browsers, event).map(cell => expand(browsers.name, cell));
    assert.equal(new Set(names).size, names.length, `${event}: each job is named by its cell`);
  }
  assert.equal(browsers.strategy['fail-fast'], false, 'a red shard stops no other');

  // One test at a time in one worker; the workflow sets no worker count of its own.
  assert.equal(playwrightConfig.fullyParallel, false);
  assert.equal(playwrightConfig.workers, 1);
  for (const [id, job] of Object.entries(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      const words = String(step.run ?? '').split(/\s+/);
      assert.ok(!words.some(word => word.startsWith('--workers')), `${id}: "${step.name}" sets no worker count`);
      assert.ok(!words.includes('test:browser:isolated'), `${id}: "${step.name}" runs no shard as one browser and server process per file`);
    }
  }
  assert.equal(JSON.parse(packageJson).scripts['test:browser:bounded'], 'node scripts/run-browser-shard-bounded.mjs');

  // In each cell one step runs the cell's shard of the cell's engine in bounded process generations: headed under
  // Xvfb for Firefox on Linux, headless everywhere else. Any other browser run names its spec files: the WebGL2
  // runtime, recorded once an engine and system (its log line names the GL implementation the cell ran on) in
  // the first shard, headed as the shard is.
  for (const cell of cells) {
    const { browser, shard } = cell.matrix;
    const what = `${cell.github.event_name}, ${cell.matrix.os} ${browser} ${shard}`;
    const headed = browser === 'firefox' && cell.runner.os === 'Linux';
    const runs = stepsIn(browsers, cell).map(step => wordsOf(step, cell)).filter(runsBrowsers);
    const sharded = runs.filter(words => npmScript(words) === 'test:browser:bounded');
    assert.equal(sharded.length, 1, `${what}: one step runs the shard`);
    assert.ok(sharded[0].includes(`--shard=${shard}`) && sharded[0].includes(`--project=${browser}`), `${what}: the shard is the cell's`);
    const others = runs.filter(words => npmScript(words) !== 'test:browser:bounded');
    for (const words of others) {
      assert.ok(!words.some(word => word.startsWith('--shard')), `${what}: a run of named spec files is not sharded`);
    }
    assert.deepEqual(others.map(words => words.filter(word => word.startsWith('tests/'))), shard === firstShard ? [['tests/browser/webgl2-runtime.spec.mjs']] : [], `${what}: the WebGL2 runtime is recorded in the first shard`);
    for (const words of [...sharded, ...others]) {
      assert.ok(words.includes(`--project=${browser}`), `${what}: every browser run is of the cell's engine`);
      assert.equal(words[0] === 'xvfb-run' && words.includes('--headed'), headed, `${what}: headed under Xvfb only for Firefox on Linux`);
    }
  }

  // A red job keeps the host's picture beside Playwright's (the kernel log on Linux, sockets and memory on
  // Windows, memory and graphics on macOS), and uploads both.
  for (const cell of cells) {
    const onFailure = stepsIn(browsers, cell, 'failure').filter(step => !runsIn(step, { ...cell, status: 'success' }));
    assert.ok(onFailure.some(step => step.run && /test-results\//.test(step.run)), `a failed ${cell.runner.os} job records its host state`);
    assert.ok(onFailure.some(step => String(step.uses).startsWith('actions/upload-artifact@') && step.with.path === 'test-results/'), `a failed ${cell.runner.os} job uploads its evidence`);
  }
});

test('the control walk runs in a job of its own, a share a job, and not in the browser shards', async () => {
  const workflow = readWorkflow('test.yml');
  const walkFiles = await readdir(new URL('./browser/', import.meta.url));
  const { jobs } = workflow;
  const shares = walkFiles.filter(file => /^control-walk-\d+-of-\d+\.spec\.mjs$/.test(file)).length;
  assert.ok(shares > 0, 'the walk has spec files');

  // The browser shards leave the walk out; the walk job runs it alone
  // (`playwright.config.mjs`), one shard a spec file, on Chromium.
  const walk = jobs['control-walk'];
  assert.equal(jobs.browsers.env.CELLUCID_CONTROL_WALK, 'apart');
  assert.equal(walk.env.CELLUCID_CONTROL_WALK, 'only');
  assert.deepEqual(walk.strategy.matrix.browser, ['chromium']);
  assert.deepEqual(
    walk.strategy.matrix.shard,
    Array.from({ length: shares }, (_, index) => `${index + 1}/${shares}`),
    'the walk job runs a shard for each of the walk\'s spec files',
  );
  // The same operating systems as the browser job's, for every event.
  for (const event of Object.keys(workflow.on)) {
    const systems = id => [...new Set(matrixCells(id, jobs[id], event).map(cell => cell.matrix.os))].sort();
    assert.deepEqual(systems('control-walk'), systems('browsers').filter(os => matrixCells('browsers', jobs.browsers, event).some(cell => cell.matrix.os === os && cell.matrix.browser === 'chromium')), `${event}: the walk runs on the browser job's systems`);
    const names = matrixCells('control-walk', walk, event).map(cell => expand(walk.name, cell));
    assert.equal(new Set(names).size, names.length, `${event}: each walk job is named by its cell`);
  }
  assert.equal(walk.strategy['fail-fast'], false);
  for (const cell of everyCell(workflow, 'control-walk')) {
    const runs = stepsIn(walk, cell).map(step => wordsOf(step, cell)).filter(runsBrowsers);
    assert.deepEqual(runs.map(npmScript), ['test:browser:bounded'], 'the walk runs in bounded process generations');
    assert.ok(runs[0].includes(`--project=${cell.matrix.browser}`) && runs[0].includes(`--shard=${cell.matrix.shard}`), 'the walk job runs its cell\'s share');
  }

  // Its setup and evidence steps are the browser job's own, in the browser job's order.
  const setUp = job => job.steps.filter(step => !runsBrowsers(String(step.run ?? '').split(/\s+/)));
  assert.deepEqual(setUp(walk), setUp(jobs.browsers));
  // An artifact name is unique in a run: no two cells of either job upload under one name.
  const uploaded = ['browsers', 'control-walk'].flatMap(id => everyCell(workflow, id)
    .filter(cell => cell.github.event_name === 'schedule')
    .flatMap(cell => jobs[id].steps.filter(step => String(step.uses).startsWith('actions/upload-artifact@')).map(step => expand(step.with.name, cell))));
  assert.equal(new Set(uploaded).size, uploaded.length, 'every failed cell uploads under a name of its own');
});

test('the walk\'s shares hold every part exactly once, and are filled by weight', async () => {
  const { LEFT_OUT, PARTS, PART_TESTS, PIECES, WALK_TESTS, readWalkWeights, walkShares } = await import('./browser/helpers/control-walk-parts.mjs');
  const { parsePage } = await import('./helpers/parsed-page.mjs');
  const [page, walkFiles] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8').then(parsePage),
    readdir(new URL('./browser/', import.meta.url)),
  ]);
  const shares = walkFiles.filter(file => /^control-walk-\d+-of-\d+\.spec\.mjs$/.test(file)).length;

  // Every section of the page is a part, or is left out whole with a reason.
  const sections = page.querySelectorAll('details.accordion-section[id]').map(section => section.id);
  assert.ok(sections.length > 0, 'the page has sidebar sections');
  for (const section of sections) {
    const leftOut = LEFT_OUT.some(item => item.place === section && item.namePrefix === undefined && item.why);
    assert.ok(PARTS.includes(section) !== leftOut, `${section} is a part of the walk, or is left out whole with a reason`);
  }
  // Every part is a test, or is walked in pieces, a test each: each piece
  // but the last walks the part's controls inside the elements it names,
  // and the last every control of the part those leave, so each control of
  // the part is in exactly one piece.
  for (const part of Object.keys(PIECES)) assert.ok(PARTS.includes(part), `${part}, walked in pieces, is a part of the walk`);
  for (const part of PARTS) {
    const tests = PART_TESTS.filter(item => item.part === part);
    for (const item of tests) assert.ok(WALK_TESTS.includes(item.name), `${item.name} is a test of the walk`);
    if (PIECES[part] === undefined) {
      assert.deepEqual(tests.map(item => [item.name, item.within, item.without]), [[part, null, null]], `${part} is one test`);
      continue;
    }
    assert.ok(tests.length > 1, `${part} is walked in more than one piece`);
    const named = tests.slice(0, -1);
    const rest = tests.at(-1);
    for (const item of named) {
      assert.ok(item.within.length > 0 && item.without === null, `${item.name} walks the controls inside the elements it names`);
    }
    const selectors = named.flatMap(item => item.within);
    assert.equal(new Set(selectors).size, selectors.length, `no element is named by two pieces of ${part}`);
    assert.equal(rest.within, null, `the last piece of ${part} names no element`);
    assert.deepEqual(rest.without, selectors, `the last piece of ${part} walks every control of it the other pieces leave`);
  }
  assert.equal(new Set(WALK_TESTS).size, WALK_TESTS.length, 'every test of the walk has a name of its own');

  /**
   * Each name is in exactly one share, and the shares hold as many tests as
   * each other (the first ones one more): the numbers in which Playwright's
   * `--shard`, which splits by test count, gives each file a shard of its own.
   */
  const assertPartition = (split, names, what) => {
    assert.deepEqual(split.flat().sort(), [...names].sort(), `${what}: every test is in exactly one share`);
    assert.deepEqual(
      split.map(share => share.length),
      Array.from({ length: shares }, (_, share) => Math.floor(names.length / shares) + (share < names.length % shares ? 1 : 0)),
      `${what}: a share for each spec file, as many tests in each`,
    );
  };
  const weights = readWalkWeights();
  const split = walkShares(WALK_TESTS, weights, shares);
  assertPartition(split, WALK_TESTS, 'the walk as recorded');

  // By weight: the heaviest tests, one for each share, are each in another.
  const recorded = WALK_TESTS.filter(name => Number.isInteger(weights[name]));
  assert.ok(recorded.length >= shares, 'the record (control-walk-weights.json) holds the walk\'s tests');
  const heaviest = [...recorded].sort((a, b) => weights[b] - weights[a]).slice(0, shares);
  assert.equal(
    new Set(heaviest.map(name => split.findIndex(share => share.includes(name)))).size,
    shares,
    `${heaviest.join(', ')} are each in a share of their own`,
  );

  // A record behind the page costs balance only: a new part, a part gone
  // and no record at all each leave every test in exactly one share.
  const grown = [...WALK_TESTS, 'a-new-section'];
  assertPartition(walkShares(grown, weights, shares), grown, 'a part the record does not name');
  assertPartition(walkShares(WALK_TESTS, { ...weights, 'a-section-gone': 900 }, shares), WALK_TESTS, 'a record naming a part that is gone');
  assertPartition(walkShares(WALK_TESTS, {}, shares), WALK_TESTS, 'no record');
});

test('the determinism specs split each list into as many parts as a file\'s bound requires, every id in one part', async () => {
  const { CONFIGURATIONS, PART_CAPACITY, SECTIONS, declaredParts } = await import('./browser/helpers/compute-determinism-parts.mjs');
  const { partitionBrowserShardInventory, resolveBrowserShardLimits } = await import('../scripts/run-browser-shard-bounded.mjs');
  const files = await readdir(new URL('./browser/', import.meta.url));
  // The spec files on disk are the parts the lists make; when a list outgrows them this throws, naming the files.
  const declared = [...declaredParts(files).entries()].map(([file, part]) => ({ file, ...part }));
  for (const [word, { ids }] of Object.entries(SECTIONS)) {
    assert.ok(ids.length > 0, `the ${word} have ids`);
    for (const configuration of CONFIGURATIONS) {
      const parts = declared.filter(part => part.word === word && part.configuration === configuration).sort((a, b) => a.part - b.part);
      assert.equal(parts.length, Math.ceil(ids.length / PART_CAPACITY), `the ${word} in ${configuration.name}: as many parts as the bound requires`);
      assert.deepEqual(parts.flatMap(part => part.ids), [...ids], `the ${word} in ${configuration.name}: every id in one part, in the list's order`);
      const lengths = parts.map(part => part.ids.length);
      assert.ok(Math.max(...lengths) - Math.min(...lengths) <= 1, `the ${word} in ${configuration.name}: parts as long as each other`);
    }
  }
  // Every runner CI uses takes each file, a part, in one browser process.
  for (const runner of ['Linux', 'macOS', 'Windows']) {
    const limits = resolveBrowserShardLimits({ RUNNER_OS: runner });
    for (const { file, ids } of declared) {
      assert.doesNotThrow(
        () => partitionBrowserShardInventory([{ file, hostTerminal: false, intensive: false, tests: ids.length }], false, limits),
        `${runner} holds ${file} in one browser process`,
      );
    }
  }

  // A list one id past its parts' bound asks for one more part, naming every file of it; so does a file of another
  // name, and a part of no configuration.
  const programs = SECTIONS.programs.ids;
  const parts = Math.ceil(programs.length / PART_CAPACITY);
  const grown = { ...SECTIONS, programs: { ...SECTIONS.programs, ids: [...programs, ...Array.from({ length: parts * PART_CAPACITY - programs.length + 1 }, (_, at) => `grown-${at}`)] } };
  const more = parts + 1;
  for (const configuration of CONFIGURATIONS) {
    const named = Array.from({ length: more }, (_, at) => `compute-determinism-programs-${configuration.name}-${at + 1}-of-${more}.spec.mjs`);
    assert.throws(() => declaredParts(files, grown), error => error.code === 'determinism-parts' && named.every(file => error.message.includes(file)), `${configuration.name}'s ${more} files are named`);
  }
  for (const [extra, named] of [
    ['compute-determinism-methods-shared-sources.spec.mjs', declared.find(part => part.word === 'methods' && part.configuration.name === 'shared-sources').file],
    ['compute-determinism-methods-elsewhere-1-of-1.spec.mjs', 'compute-determinism-methods-elsewhere-1-of-1.spec.mjs'],
  ]) {
    assert.throws(() => declaredParts([...files, extra]), error => error.code === 'determinism-parts' && error.message.includes(named), extra);
  }
});

/**
 * The browser specs that open a sample of the datasets' catalog, and whether each says so through the one helper
 * (`helpers/datasets-host.mjs` `skipWithoutSample`, a failure where siblings are required): a spec reads the catalog
 * through `datasets-host.mjs`, `pancreas-sample.mjs` or `suo-sample.mjs`.
 */
async function sampleSpecs() {
  const files = (await readdir(new URL('./browser/', import.meta.url))).filter(file => file.endsWith('.spec.mjs')).sort();
  const sources = await Promise.all(files.map(file => readFile(new URL(`./browser/${file}`, import.meta.url), 'utf8')));
  const opening = files.map((file, index) => ({
    file: `tests/browser/${file}`,
    opens: /from '\.\/helpers\/(?:datasets-host|pancreas-sample|suo-sample)\.mjs'/.test(sources[index]),
    skips: /\bskipWithoutSample\(test, /.test(sources[index]),
  })).filter(spec => spec.opens);
  return {
    specs: opening.map(spec => spec.file),
    unsaid: opening.filter(spec => !spec.skips).map(spec => spec.file),
  };
}

const TESTS = new URL('./', import.meta.url);

/**
 * The variables of the interpreters `entry` asks for (`helpers/viewer-interpreters.mjs` `viewerInterpreter`): in its
 * own text or in any module of `tests/` it imports, followed import by import, since a spec reaches the packages
 * through a helper as often as by itself.
 */
function interpretersAskedBy(entry, sourceOf) {
  const variables = new Set();
  const seen = new Set();
  const waiting = [entry];
  while (waiting.length > 0) {
    const module = waiting.pop();
    if (seen.has(module.href)) continue;
    seen.add(module.href);
    const source = sourceOf(module);
    for (const [, variable] of source.matchAll(/\bviewerInterpreter\('([A-Z_]+)'/g)) variables.add(variable);
    // `from './x.mjs'`, `import './x.mjs'` and `import('./x.mjs')`. The app's modules lie outside `tests/` and ask for
    // none; a relative import the page runs (inside `page.evaluate`) names no file here.
    for (const [, , specifier] of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.\.?\/[^'"]+)\1/g)) {
      const imported = new URL(specifier, module);
      if (imported.href.startsWith(TESTS.href) && existsSync(imported)) waiting.push(imported);
    }
  }
  return [...variables].sort();
}

const sources = new Map();
/** A module's text, read once. */
function sourceOf(module) {
  if (!sources.has(module.href)) sources.set(module.href, readFileSync(module, 'utf8'));
  return sources.get(module.href);
}

/**
 * The files of `folder` (under `tests/`) ending in `ending` that ask for an interpreter of the real Python or R
 * package, as `tests/…` paths, and the variables they name.
 */
async function askingFiles(folder, ending) {
  // This file names the interpreters to test the helper that asks for them, and asks for none.
  const files = (await readdir(new URL(folder, TESTS))).filter(file => file.endsWith(ending) && file !== 'browser-workflow-sharding-contract.test.mjs').sort();
  const named = files.map(file => ({ file: `tests/${folder}${file}`, variables: interpretersAskedBy(new URL(`${folder}${file}`, TESTS), sourceOf) }))
    .filter(spec => spec.variables.length > 0);
  return { specs: named.map(spec => spec.file), variables: [...new Set(named.flatMap(spec => spec.variables))].sort() };
}

/** The browser specs that ask for an interpreter of the real Python or R package, and the variables they name. */
const viewerSpecs = () => askingFiles('browser/', '.spec.mjs');

test('the viewer specs run in CI against the real packages, with every interpreter they ask for named and required', async () => {
  const { SUO_TAG } = await import('../scripts/test-suites.mjs');
  const workflow = readWorkflow('test.yml');
  const [{ specs, variables }, samples] = await Promise.all([viewerSpecs(), sampleSpecs()]);
  // A spec that opens a sample skips only through the helper that fails where siblings are required.
  assert.deepEqual(samples.unsaid, [], 'specs that open a sample of the datasets\' catalog without skipWithoutSample');
  assert.ok(specs.length > 0, 'some specs run the viewer against the real packages');

  // Every test file a step of the workflow names exists.
  const steps = Object.values(workflow.jobs).flatMap(job => job.steps ?? []);
  const named = [...new Set(steps.flatMap(step => String(step.run ?? '').split(/\s+/)).filter(word => /^tests\/[\w./-]+\.(?:mjs|js)$/.test(word)))];
  const missing = named.filter(file => !existsSync(new URL(`../${file}`, import.meta.url)));
  assert.deepEqual(missing, [], 'test files the workflow runs that are not in the repository');

  // A spec that skips where it is the gate checks nothing: the job that has the packages (the sharded jobs run every
  // spec, and skip these) runs each, with every interpreter variable any of them reads set and the viewers required.
  const jobs = Object.entries(workflow.jobs).filter(([, job]) => job.env?.CELLUCID_REQUIRE_VIEWERS === '1');
  assert.equal(jobs.length, 1, 'one job runs the specs against the packages, a missing interpreter a failure');
  const [[id, job]] = jobs;
  const setIn = variable => Object.hasOwn(job.env, variable)
    || job.steps.some(step => new RegExp(`(?<![A-Z_])${variable}=`).test(String(step.run ?? '')));
  for (const variable of variables) assert.ok(setIn(variable), `${variable} is set for the specs`);

  // It runs exactly those specs, every test of them in one part and never again (a retried viewer spec would hide an
  // intermittent defect), and every contract that asks for the viewers. The browser parts run the same files: the
  // tests that open Suo at full size (each computes for minutes at 560,646 cells, and carries `SUO_TAG`, which Suo's
  // opener requires) in `suo`, every other in the shares of one count. The part `files` runs the contracts, and no
  // browser.
  const cells = matrixCells(id, job, 'push');
  const parts = cells.map(cell => cell.matrix.part);
  const shares = parts.filter(part => /^\d+\/\d+$/.test(part));
  assert.deepEqual(parts, [...Array.from({ length: shares.length }, (_, at) => `${at + 1}/${shares.length}`), 'files', 'suo'], 'the viewer job\'s parts');
  const asked = [...new Set([...specs, ...samples.specs])].sort();
  const contracts = await askingFiles('', '.test.mjs');
  for (const variable of contracts.variables) assert.ok(setIn(variable), `${variable} is set for the contracts`);
  for (const cell of cells) {
    const { part } = cell.matrix;
    const runs = stepsIn(job, cell).map(step => wordsOf(step, cell));
    const browserRuns = runs.filter(runsBrowsers);
    if (part === 'files') {
      assert.equal(browserRuns.length, 0, 'the part files makes no browser run');
      // Every contract that asks for an interpreter, itself or through what it imports.
      const contractRuns = runs.filter(run => run[0] === 'node' && run[1] === '--test');
      for (const file of contracts.specs) assert.ok(contractRuns.some(run => run.includes(file)), `the viewer job's part files runs ${file}`);
      continue;
    }
    assert.equal(browserRuns.length, 1, `the part ${part} makes one browser run`);
    const [words] = browserRuns;
    assert.deepEqual(words.filter(word => word.startsWith('tests/browser/')).sort(), asked, `the part ${part} runs every spec that asks for an interpreter or opens a sample`);
    const filter = words.indexOf(SUO_TAG) - 1;
    assert.equal(words[filter], part === 'suo' ? '--grep' : '--grep-invert', `the part ${part} runs ${part === 'suo' ? 'only' : 'none of'} the tests tagged ${SUO_TAG}`);
    assert.deepEqual(words.filter(word => word.startsWith('--shard')), part === 'suo' ? [] : [`--shard=${part}`], `the part ${part} runs ${part === 'suo' ? 'every test of Suo' : 'its own share'}`);
    assert.ok(!words.some(word => word.startsWith('--retries')), 'the viewer specs are never retried');
  }
});

test('a browser run ends by its own limit before its step\'s, and a job leaves room for all its steps\' limits', () => {
  // CI kills a step at its `timeout-minutes` and keeps nothing of the test that held it; Playwright stopped by its
  // `--global-timeout` fails that test by name and keeps its trace and error context for the failure upload. A job
  // stopped at its own bound is cancelled, which runs no failure upload: a step's limit has to come first.
  const workflow = readWorkflow('test.yml');
  const MARGIN_MINUTES = 5;
  const running = new Set();
  for (const [id, job] of Object.entries(workflow.jobs)) {
    for (const cell of everyCell(workflow, id)) {
      const steps = stepsIn(job, cell);
      const runs = steps.filter(step => runsBrowsers(wordsOf(step, cell)));
      if (runs.length === 0) continue;
      running.add(id);
      const where = `${id} (${JSON.stringify(cell.matrix)})`;
      for (const step of runs) {
        const what = `${where}: "${step.name}"`;
        assert.ok(step['timeout-minutes'] > 0, `${what} has a time limit`);
        const flags = wordsOf(step, cell).filter(word => word.startsWith('--global-timeout='));
        assert.equal(flags.length, 1, `${what} passes one --global-timeout`);
        const ms = Number(flags[0].slice('--global-timeout='.length));
        assert.ok(Number.isInteger(ms) && ms > 0, `${what}: --global-timeout is a whole number of ms`);
        assert.ok(ms <= (step['timeout-minutes'] - MARGIN_MINUTES) * 60_000, `${what}: the run stops ${MARGIN_MINUTES} min before its step is killed`);
      }
      // The steps without a limit (settings of the runner, the evidence) share the margin.
      const limits = steps.reduce((sum, step) => sum + (step['timeout-minutes'] ?? 0), 0);
      assert.ok(limits + MARGIN_MINUTES <= job['timeout-minutes'], `${where}: its steps may take ${limits} min, and the job is stopped at ${job['timeout-minutes']}`);
    }
  }
  assert.deepEqual([...running].sort(), ['browsers', 'control-walk', 'smoke-served-the-other-way', 'viewers'], 'the jobs that run browsers');
});

test('an interpreter that is not named is a skip, and a failure where the viewers are required', async () => {
  const { viewerInterpreter } = await import('./browser/helpers/viewer-interpreters.mjs');
  assert.equal(viewerInterpreter('CELLUCID_PYTHON', {}), null);
  assert.equal(viewerInterpreter('CELLUCID_PYTHON', { CELLUCID_PYTHON: '/usr/bin/python3' }), '/usr/bin/python3');
  assert.equal(viewerInterpreter('CELLUCID_RSCRIPT', { CELLUCID_REQUIRE_VIEWERS: '1', CELLUCID_RSCRIPT: '/usr/bin/Rscript' }), '/usr/bin/Rscript');
  assert.throws(
    () => viewerInterpreter('CELLUCID_RSCRIPT', { CELLUCID_REQUIRE_VIEWERS: '1', CELLUCID_PYTHON: '/usr/bin/python3' }),
    /CELLUCID_RSCRIPT names no interpreter, and CELLUCID_REQUIRE_VIEWERS=1 asks for one/,
  );
});
