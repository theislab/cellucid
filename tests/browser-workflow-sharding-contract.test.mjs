import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

test('browser CI shards every engine with bounded process generations', async () => {
  const [workflow, playwrightConfig, packageJson] = await Promise.all([
    readFile(
      new URL('../.github/workflows/test.yml', import.meta.url),
      'utf8',
    ),
    readFile(
      new URL('../playwright.config.mjs', import.meta.url),
      'utf8',
    ),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ]);

  assert.match(
    workflow,
    /name: \$\{\{ matrix\.os \}\} \/ \$\{\{ matrix\.browser \}\} \/ shard \$\{\{ matrix\.shard \}\}/,
  );
  // Pushes and pull requests shard every engine on Linux plus WebKit on
  // macOS; the nightly schedule and manual dispatch shard every engine on
  // every operating system.
  assert.match(workflow, /schedule:\n\s+- cron: "[^"]+"\n\s+workflow_dispatch:/);
  // The shards are the matrix's own list, every share of one count: how many is the shard-capacity contract's
  // to hold (`browser-shard-capacity-contract`), and everything else here follows the list.
  const { readWorkflow } = await import('./helpers/workflow.mjs');
  const { matrix } = readWorkflow('test.yml').jobs.browsers.strategy;
  assert.equal(
    matrix.os,
    '${{ fromJSON((github.event_name == \'schedule\' || github.event_name == \'workflow_dispatch\') && \'["ubuntu-latest", "macos-latest", "windows-latest"]\' || \'["ubuntu-latest"]\') }}',
    'every operating system on the schedule and on dispatch, Linux on a push',
  );
  assert.deepEqual(matrix.browser, ['chromium', 'firefox', 'webkit']);
  const shards = matrix.shard;
  assert.deepEqual(shards, Array.from({ length: shards.length }, (_, at) => `${at + 1}/${shards.length}`), 'the shards are every share of one count');
  const [firstShard] = shards;
  // Every push runs macOS WebKit in every shard, and nothing else is added.
  assert.deepEqual(matrix.include, shards.map(shard => ({ os: 'macos-latest', browser: 'webkit', shard })), 'every push runs macOS WebKit in every shard');
  assert.match(
    workflow,
    /browsers:[\s\S]*?timeout-minutes: 75[\s\S]*?strategy:\n\s+fail-fast: false/,
  );
  assert.match(playwrightConfig, /fullyParallel: false,/);
  assert.match(playwrightConfig, /workers: 1,/);
  assert.doesNotMatch(workflow, /--workers(?:=|\s)/);

  const shardArguments = workflow.match(
    /--shard=\$\{\{ matrix\.shard \}\}/g,
  ) ?? [];
  assert.equal(
    shardArguments.length,
    3,
    'the headed Linux-Firefox and headless browser partitions and the control walk must all shard',
  );
  assert.match(
    workflow,
    /if: matrix\.browser == 'firefox' && runner\.os == 'Linux'\n\s+run: >-\n\s+xvfb-run --auto-servernum --\n\s+npm run test:browser:bounded --\n\s+--project=firefox\n\s+--headed\n\s+--shard=\$\{\{ matrix\.shard \}\}/,
  );
  assert.match(
    workflow,
    /if: matrix\.browser != 'firefox' \|\| runner\.os != 'Linux'\n\s+run: >-\n\s+npm run test:browser:bounded --\n\s+--project=\$\{\{ matrix\.browser \}\}\n\s+--shard=\$\{\{ matrix\.shard \}\}/,
  );
  assert.doesNotMatch(
    workflow,
    /npm run test:browser --[\s\S]{0,160}?--shard=/,
    'no full shard may retain one accumulating browser process',
  );
  assert.doesNotMatch(
    workflow,
    /test:browser:isolated/,
    'no shard may return to one browser and server process per file',
  );
  assert.equal(
    JSON.parse(packageJson).scripts['test:browser:bounded'],
    'node scripts/run-browser-shard-bounded.mjs',
  );

  // The two full-suite conditions are a complete, disjoint partition: Linux
  // Firefox remains headed under Xvfb; every other cell is headless. Both
  // use the same bounded process runner. The WebGL2 runtime is recorded
  // once per engine and operating system (its log line names the GL
  // implementation the cell ran on), not once per shard.
  assert.match(
    workflow,
    new RegExp(`if: matrix\\.browser == 'firefox' && runner\\.os == 'Linux' && matrix\\.shard == '${firstShard}'\\n\\s+run: >-\\n\\s+xvfb-run --auto-servernum --\\n\\s+npm run test:browser --\\n\\s+--project=firefox\\n\\s+--headed\\n\\s+tests/browser/webgl2-runtime\\.spec\\.mjs`),
  );
  assert.match(
    workflow,
    new RegExp(`if: \\(matrix\\.browser != 'firefox' \\|\\| runner\\.os != 'Linux'\\) && matrix\\.shard == '${firstShard}'\\n\\s+run: >-\\n\\s+npm run test:browser --\\n\\s+--project=\\$\\{\\{ matrix\\.browser \\}\\}\\n\\s+tests/browser/webgl2-runtime\\.spec\\.mjs`),
  );
  // A red job keeps the host's picture beside Playwright's: the kernel log
  // on Linux, sockets and memory on Windows, memory and graphics on macOS.
  for (const os of ['Linux', 'Windows', 'macOS']) {
    assert.match(
      workflow,
      new RegExp(`if: failure\\(\\) && runner\\.os == '${os}'`),
      `a failed ${os} job records its host state`,
    );
  }
  assert.doesNotMatch(
    workflow,
    /run: npm run test:browser -- --project=/,
    'no unsharded full browser suite may remain',
  );
});

/** The text of the job `id` of the workflow: from its key to the next job's. */
function jobOf(workflow, id) {
  const job = new RegExp(`\\n  ${id}:\\n([\\s\\S]*?)(?=\\n  [a-z][a-z-]*:\\n|$)`).exec(workflow)?.[1];
  assert.ok(job, `the workflow has the job ${id}`);
  return job;
}

test('the control walk runs in a job of its own, a share a job, and not in the browser shards', async () => {
  const [workflow, walkFiles] = await Promise.all([
    readFile(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'),
    readdir(new URL('./browser/', import.meta.url)),
  ]);
  const browsers = jobOf(workflow, 'browsers');
  const walk = jobOf(workflow, 'control-walk');
  const shares = walkFiles.filter(file => /^control-walk-\d+-of-\d+\.spec\.mjs$/.test(file)).length;
  assert.ok(shares > 0, 'the walk has spec files');

  // The browser shards leave the walk out; the walk job runs it alone
  // (`playwright.config.mjs`), one shard a spec file, on Chromium.
  const { readWorkflow } = await import('./helpers/workflow.mjs');
  const { jobs } = readWorkflow('test.yml');
  assert.equal(jobs.browsers.env.CELLUCID_CONTROL_WALK, 'apart');
  assert.equal(jobs['control-walk'].env.CELLUCID_CONTROL_WALK, 'only');
  assert.match(walk, /name: \$\{\{ matrix\.os \}\} \/ \$\{\{ matrix\.browser \}\} \/ control walk \$\{\{ matrix\.shard \}\}/);
  assert.deepEqual(jobs['control-walk'].strategy.matrix.browser, ['chromium']);
  const walkShards = jobs['control-walk'].strategy.matrix.shard;
  assert.deepEqual(
    walkShards,
    Array.from({ length: shares }, (_, index) => `${index + 1}/${shares}`),
    'the walk job runs a shard for each of the walk\'s spec files',
  );
  // The same operating systems as the browser job's, for every event.
  assert.equal(jobs['control-walk'].strategy.matrix.os, jobs.browsers.strategy.matrix.os);
  assert.match(walk, /timeout-minutes: 75\n\s+strategy:\n\s+fail-fast: false/);
  assert.match(
    walk,
    /\n\s+run: >-\n\s+npm run test:browser:bounded --\n\s+--project=\$\{\{ matrix\.browser \}\}\n\s+--shard=\$\{\{ matrix\.shard \}\}\n/,
  );

  // Its setup and evidence steps are the browser job's own, by alias, in
  // the browser job's order.
  const anchors = [...browsers.matchAll(/^ {6}- &([a-z-]+)$/gm)].map(match => match[1]);
  assert.deepEqual(anchors, [
    'check-out',
    'install-node',
    'install-dependencies',
    'widen-windows-ports',
    'install-linux-libraries',
    'install-engine',
    'record-linux-host',
    'record-windows-host',
    'record-macos-host',
    'upload-failure-evidence',
  ]);
  const aliases = [...walk.matchAll(/^ {6}- \*([a-z-]+)$/gm)].map(match => match[1]);
  assert.deepEqual(aliases, anchors);
  // An artifact name is unique in a run: both jobs' evidence names its job.
  assert.match(browsers, /name: playwright-failure-\$\{\{ github\.job \}\}-\$\{\{ strategy\.job-index \}\}-/);
});

test('the walk\'s shares hold every part exactly once, and are filled by weight', async () => {
  const { LEFT_OUT, PARTS, PART_TESTS, PIECES, WALK_TESTS, readWalkWeights, walkShares } = await import('./browser/helpers/control-walk-parts.mjs');
  const [page, walkFiles] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readdir(new URL('./browser/', import.meta.url)),
  ]);
  const shares = walkFiles.filter(file => /^control-walk-\d+-of-\d+\.spec\.mjs$/.test(file)).length;

  // Every section of the page is a part, or is left out whole with a reason.
  const sections = [...page.matchAll(/<details class="accordion-section"[^>]*\bid="([^"]+)"/g)].map(match => match[1]);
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
    assert.throws(() => declaredParts(files, grown), error => named.every(file => error.message.includes(file)), `${configuration.name}'s ${more} files are named`);
  }
  assert.throws(() => declaredParts([...files, 'compute-determinism-methods-shared-sources.spec.mjs']), /compute-determinism-methods-shared-sources-1-of-1\.spec\.mjs/);
  assert.throws(() => declaredParts([...files, 'compute-determinism-methods-elsewhere-1-of-1.spec.mjs']), /compute-determinism-methods-elsewhere-1-of-1\.spec\.mjs/);
});

/**
 * The browser specs that open a sample of the datasets' catalog, and whether each says so through the one helper
 * (`helpers/datasets-host.mjs` `skipWithoutSample`, a failure where siblings are required): a spec reads the catalog
 * through `datasets-host.mjs`, `pancreas-sample.mjs` or `suo-sample.mjs`. Those that open Suo at full size
 * (`suo-sample.mjs`) are `suo`.
 */
async function sampleSpecs() {
  const files = (await readdir(new URL('./browser/', import.meta.url))).filter(file => file.endsWith('.spec.mjs')).sort();
  const sources = await Promise.all(files.map(file => readFile(new URL(`./browser/${file}`, import.meta.url), 'utf8')));
  const opening = files.map((file, index) => ({
    file: `tests/browser/${file}`,
    opens: /from '\.\/helpers\/(?:datasets-host|pancreas-sample|suo-sample)\.mjs'/.test(sources[index]),
    suo: /from '\.\/helpers\/suo-sample\.mjs'/.test(sources[index]),
    skips: /\bskipWithoutSample\(test, /.test(sources[index]),
  })).filter(spec => spec.opens);
  return {
    specs: opening.map(spec => spec.file),
    suo: opening.filter(spec => spec.suo).map(spec => spec.file),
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
  const [workflow, { specs, variables }, samples] = await Promise.all([
    readFile(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8'),
    viewerSpecs(),
    sampleSpecs(),
  ]);
  // A spec that opens a sample skips only through the helper that fails where siblings are required.
  assert.deepEqual(samples.unsaid, [], 'specs that open a sample of the datasets\' catalog without skipWithoutSample');
  assert.ok(specs.length > 0, 'some specs run the viewer against the real packages');

  // A spec that skips where it is the gate checks nothing: each is named in the
  // workflow (the sharded jobs run every spec, and skip these), and every
  // interpreter variable any of them reads is set there, with the viewers required.
  for (const spec of specs) assert.ok(workflow.includes(spec), `${spec} runs in CI`);
  for (const variable of variables) assert.match(workflow, new RegExp(`(?<![A-Z_])${variable}=`), `${variable} is set for the specs`);
  assert.ok(workflow.includes('CELLUCID_REQUIRE_VIEWERS: "1"'), 'a missing interpreter is a failure in CI');

  // Every test file the workflow names exists.
  const named = [...new Set(workflow.match(/\btests\/[\w./-]+\.(?:mjs|js)\b/g))];
  const missing = named.filter(file => !existsSync(new URL(`../${file}`, import.meta.url)));
  assert.deepEqual(missing, [], 'test files the workflow runs that are not in the repository');

  // The job that has the packages runs exactly those specs, whole (no shard, no retry: a retried
  // viewer spec would hide an intermittent defect), and every contract that asks for the viewers. It runs
  // in two parts, one browser run each: the specs that open Suo at full size in `suo` (each computes for
  // minutes at 561,947 cells), every other in `packages`.
  const { readWorkflow } = await import('./helpers/workflow.mjs');
  const jobs = Object.values(readWorkflow('test.yml').jobs).filter(job => Object.hasOwn(job.env ?? {}, 'CELLUCID_REQUIRE_VIEWERS'));
  assert.deepEqual(jobs.map(job => job.strategy.matrix.part), [['packages', 'suo']], 'the viewer job\'s parts');
  const browserSteps = jobs.flatMap(job => job.steps).filter(step => /\bnpm run test:browser\b/.test(String(step.run ?? '')));
  const partOf = step => /^matrix\.part == '(\w+)'$/.exec(step.if ?? '')?.[1] ?? null;
  assert.deepEqual(browserSteps.map(partOf).sort(), ['packages', 'suo'], 'the viewer job makes one browser run a part');
  const ranIn = Object.fromEntries(browserSteps.map(step => [partOf(step), (step.run.match(/\btests\/browser\/[\w.-]+\.spec\.mjs\b/g) ?? []).sort()]));
  const asked = [...new Set([...specs, ...samples.specs])].sort();
  assert.deepEqual(ranIn.suo, asked.filter(file => samples.suo.includes(file)), 'the part suo runs exactly the specs that open Suo at full size');
  assert.deepEqual(ranIn.packages, asked.filter(file => !samples.suo.includes(file)), 'the part packages runs every other spec that asks for an interpreter or opens a sample');
  for (const step of browserSteps) assert.doesNotMatch(step.run, /--shard|--retries/, 'the viewer specs run whole, never retried');
  // Every contract that asks for an interpreter, itself or through what it imports, runs in the part `packages`.
  const contracts = await askingFiles('', '.test.mjs');
  const packagesRuns = jobs.flatMap(job => job.steps).filter(step => partOf(step) === 'packages').map(step => String(step.run ?? ''));
  for (const variable of contracts.variables) assert.match(workflow, new RegExp(`(?<![A-Z_])${variable}=`), `${variable} is set for the contracts`);
  for (const file of contracts.specs) {
    assert.ok(packagesRuns.some(run => new RegExp(`node --test\\b[^\\n]*\\b${file.replace(/\./g, '\\.')}\\b`).test(run)), `the viewer job's part packages runs ${file}`);
  }
});

test('an interpreter that is not named is a skip, and a failure where the viewers are required', async () => {
  const { viewerInterpreter } = await import('./browser/helpers/viewer-interpreters.mjs');
  assert.equal(viewerInterpreter('CELLUCID_PYTHON', {}), null);
  assert.equal(viewerInterpreter('CELLUCID_PYTHON', { CELLUCID_PYTHON: '/usr/bin/python3' }), '/usr/bin/python3');
  assert.equal(viewerInterpreter('CELLUCID_RSCRIPT', { CELLUCID_REQUIRE_VIEWERS: '1', CELLUCID_RSCRIPT: '/usr/bin/Rscript' }), '/usr/bin/Rscript');
  assert.throws(
    () => viewerInterpreter('CELLUCID_RSCRIPT', { CELLUCID_REQUIRE_VIEWERS: '1', CELLUCID_PYTHON: '/usr/bin/python3' }),
    /CELLUCID_RSCRIPT names no interpreter/,
  );
});
