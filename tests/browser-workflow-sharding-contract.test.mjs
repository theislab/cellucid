// It imports the Playwright config, which names the run in the environment (CELLUCID_BROWSER_TEST_RUN).
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

import { OTHER_WAY } from '../scripts/browser-test-ports.mjs';
import { askingForPackages, openingASample, packageSpecs } from '../scripts/lib/package-specs.mjs';
import { NIGHTS } from '../scripts/lib/night.mjs';
import { NOTHING, atOnce, evaluate, expand, matrixCells, readWorkflow, runsIn, runsOf } from './helpers/workflow.mjs';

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
/** Every cell of `job` in every run of the workflow (`runsOf`): a push, a pull request, a night, one that asks the push's too, and the whole matrix. */
const everyCell = (workflow, id) => runsOf(workflow).flatMap(run => matrixCells(id, workflow.jobs[id], run));

/** The jobs that run the browser specs in parts, each part in bounded process generations. */
const IN_PARTS = ['browsers', 'browsers-macos', 'chosen-browsers', 'night-macos', 'night-windows', 'control-walk', 'smoke'];
const SYSTEMS = ['ubuntu-latest', 'macos-latest', 'windows-latest'];
/** The shares `1/n` to `n/n`. */
const sharesOf = total => Array.from({ length: total }, (_, at) => `${at + 1}/${total}`);
/** What `job` sets `variable` to in `cell`: '' when it sets none. */
const setTo = (job, variable, cell) => expand(job.env?.[variable] ?? '', cell);
/**
 * What the jobs in parts run in `run`: `{'<os> <engine>': {'<what>': [its shares, …]}}`, where what is the set of
 * specs (`CELLUCID_BROWSER_SET`), the control walk (`CELLUCID_CONTROL_WALK=only`) or every spec, and whether the
 * application is served the way a run that says nothing is not.
 */
function runInParts(workflow, run) {
  const parts = {};
  for (const id of IN_PARTS) {
    const job = workflow.jobs[id];
    for (const cell of matrixCells(id, job, run)) {
      const { os, browser, shard } = cell.matrix;
      const specs = setTo(job, 'CELLUCID_BROWSER_SET', cell) || (setTo(job, 'CELLUCID_CONTROL_WALK', cell) === 'only' ? 'control walk' : 'every spec');
      const what = stepsIn(job, cell).some(step => wordsOf(step, cell).includes(OTHER_WAY)) ? `${specs}, served the other way` : specs;
      ((parts[`${os} ${browser}`] ??= {})[what] ??= []).push(shard);
    }
  }
  return parts;
}
/** `runInParts` without the shares: `['<os> <engine>: <what>', …]`. */
const whatRuns = (workflow, run) => Object.entries(runInParts(workflow, run)).flatMap(([on, sets]) => Object.keys(sets).map(what => `${on}: ${what}`)).sort();

/** The commands of the contracts each system runs in `run`: `{'<os>': ['npm test -- …', …]}`. */
function contractsOf(workflow, run) {
  const ran = Object.fromEntries(SYSTEMS.map(os => [os, []]));
  for (const [id, job] of Object.entries(workflow.jobs)) {
    for (const cell of matrixCells(id, job, run)) {
      const contractsAt = status => stepsIn(job, cell, status).map(step => wordsOf(step, cell).join(' ')).filter(command => /^npm test -- (?:--of-the-machine )?--part=/.test(command));
      const asked = contractsAt('success');
      if (asked.length === 0) continue;
      ran[cell.matrix.os].push(...asked);
      if (IN_PARTS.includes(id)) assert.deepEqual(contractsAt('failure'), asked, `${run}: a red spec keeps no contract from running`);
    }
  }
  return ran;
}

test('a push runs what only GitHub\'s machines show, a pull request every engine on Linux beside it, a night what the push was not asked, and Sunday the whole matrix', () => {
  const workflow = readWorkflow('test.yml');
  assert.deepEqual(Object.keys(workflow.on).sort(), ['pull_request', 'push', 'schedule', 'workflow_dispatch']);

  // Macs and Windows machines run there what those systems do their own way (`scripts/lib/system-specs.mjs`).
  const chosen = ['macos-latest webkit: mac', 'windows-latest chromium: windows', 'windows-latest firefox: windows'];
  // Every engine makes the smoke walk served the other way; on a push, the engines whose every spec it leaves out make
  // it served as usual too.
  const linux = (engines, what) => engines.map(engine => `ubuntu-latest ${engine}: ${what}`);
  const otherWay = linux(['chromium', 'firefox', 'webkit'], 'smoke, served the other way');
  const always = [...chosen, ...otherWay, 'ubuntu-latest chromium: control walk'];
  assert.deepEqual(whatRuns(workflow, 'push'), [...always, ...linux(['chromium'], 'every spec'), ...linux(['firefox', 'webkit'], 'smoke')].sort());
  assert.deepEqual(whatRuns(workflow, 'pull_request'), [...always, ...linux(['chromium', 'firefox', 'webkit'], 'every spec')].sort());

  // A night: the engines a push leaves out on Linux, and what macOS and Windows alone decide beside the push's sets.
  const atNight = [
    ...linux(['firefox', 'webkit'], 'every spec'),
    ...['chromium', 'firefox', 'webkit'].map(engine => `macos-latest ${engine}: mac-night`),
    ...['chromium', 'firefox'].map(engine => `windows-latest ${engine}: windows-night`),
  ];
  assert.deepEqual(whatRuns(workflow, 'night'), atNight.sort());
  // Where no push was answered, a night asks all a push asks beside its own, each spec once.
  const asks = run => new Set(whatRuns(workflow, run).flatMap(row => {
    const [on, what] = row.split(': ');
    return what.split('+').map(one => `${on}: ${one}`);
  }));
  const everySpecOf = new Set(['firefox', 'webkit'].map(engine => `ubuntu-latest ${engine}: smoke`));
  assert.deepEqual([...asks('night-and-push')].sort(), [...asks('push').difference(everySpecOf).union(asks('night'))].sort());
  assert.deepEqual(contractsOf(workflow, 'night-and-push')['macos-latest'].map(command => command.replace(/--part=.*/, '')),
    Array(runInParts(workflow, 'night-and-push')['macos-latest webkit']['mac+mac-night'].length).fill('npm test -- --of-the-machine '), 'the contracts of the machine among it');

  // Every engine on every system. WebKit on Windows is no browser of anybody's; Firefox on a hosted Mac has no GPU
  // and runs the sets made for it. Chromium makes the control walk on each system.
  const everywhere = SYSTEMS.flatMap(os => ['chromium', 'firefox', 'webkit'].map(engine => `${os} ${engine}`))
    .filter(on => on !== 'windows-latest webkit')
    .map(on => `${on}: ${on === 'macos-latest firefox' ? 'smoke+mac-night' : 'every spec'}`);
  assert.deepEqual(whatRuns(workflow, 'whole'), [...everywhere, ...otherWay, ...SYSTEMS.map(os => `${os} chromium: control walk`)].sort());

  // Each set is run whole: every share of one count, once.
  for (const run of runsOf(workflow)) {
    for (const [on, sets] of Object.entries(runInParts(workflow, run))) {
      for (const [what, shares] of Object.entries(sets)) assert.deepEqual(shares, sharesOf(shares.length), `${run}: ${on} runs every share of ${what} once`);
    }
  }

  // The contracts, a machine a part, every part once: all of them on Linux and Windows in every run; on macOS those
  // that ask something of the machine where the push is asked, all for a pull request and in the whole matrix.
  for (const run of runsOf(workflow)) {
    const ran = contractsOf(workflow, run);
    for (const os of SYSTEMS) {
      const onAMac = os === 'macos-latest';
      const chosenBy = onAMac && ['push', 'night-and-push'].includes(run) ? '--of-the-machine ' : '';
      assert.equal(ran[os].length === 0, onAMac && run === 'night', `${run}: ${os} runs contracts`);
      assert.deepEqual(ran[os], sharesOf(ran[os].length).map(share => `npm test -- ${chosenBy}--part=${share}`), `${run}: ${os} runs its contracts once`);
    }
  }
});

test('the first job tells a push, a pull request, a night, one with nothing to ask and the whole matrix apart, and every other job goes by it', () => {
  const workflow = readWorkflow('test.yml');
  const { kind } = workflow.jobs;
  const [, given] = /^\$\{\{\s*([\s\S]*?)\s*\}\}$/.exec(kind.outputs.run);
  /** What the job gives when the event is `github`, and its last step gives `said`. */
  const kindOf = (github, said = '', inputs = {}) => {
    const asked = kind.steps.filter(step => runsIn(step, { github, inputs, status: 'success' }));
    return { run: evaluate(given, { github, steps: asked.length === 0 ? {} : { [kind.steps.at(-1).id]: { outputs: { run: said } } } }), steps: asked.length };
  };
  // Every step but the checkout's second try, which only a first one that failed asks for.
  const asking = kind.steps.filter(step => !/^steps\.\S+\.outcome == 'failure'$/.test(step.if ?? '')).length;
  assert.deepEqual(kindOf({ event_name: 'push' }), { run: 'push', steps: 0 }, 'a push waits for no checkout');
  assert.deepEqual(kindOf({ event_name: 'pull_request' }), { run: 'pull_request', steps: 0 });
  // By hand a person asks for one or the other, and for a night's shape by default.
  const { ask } = workflow.on.workflow_dispatch.inputs;
  assert.deepEqual([ask.options, ask.default], [['night', 'everything'], 'night']);
  const byHand = { event_name: 'workflow_dispatch' };
  assert.deepEqual(kindOf(byHand, '', { ask: 'everything' }), { run: 'whole', steps: 0 });
  for (const said of ['night', 'night-and-push']) assert.deepEqual(kindOf(byHand, said, { ask: 'night' }), { run: said, steps: asking });
  // Each night of the week is one of the two: Sunday's is the whole matrix, the others ask GitHub.
  const nights = Object.fromEntries(workflow.on.schedule.map(({ cron }) => [cron.split(' ').at(-1), { event_name: 'schedule', event: { schedule: cron } }]));
  assert.deepEqual(Object.keys(nights).sort(), ['0', '1-6']);
  assert.deepEqual(kindOf(nights['0']), { run: 'whole', steps: 0 });
  for (const said of ['night', 'night-and-push', NOTHING]) assert.deepEqual(kindOf(nights['1-6'], said), { run: said, steps: asking });
  assert.deepEqual(['0', '1-6'].map(days => expand(workflow['run-name'], { github: nights[days] }).split(':')[0]), ['Weekly', 'Nightly']);
  assert.equal(new Set(ask.options.map(one => expand(workflow['run-name'], { github: byHand, inputs: { ask: one } }))).size, 2, 'the title says which');

  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (!JSON.stringify(job).includes('needs.kind.')) continue;
    assert.ok([job.needs].flat().includes('kind'), `${id} waits for what it reads`);
  }
  assert.deepEqual(Object.entries(workflow.jobs).filter(([id, job]) => matrixCells(id, job, NOTHING).length > 0).map(([id]) => id), ['kind'], 'a commit whose night has ended is asked nothing');
});

test('a newer push or commit ends the older one\'s run, and a night leaves machines for a push', () => {
  const workflow = readWorkflow('test.yml');
  const { group, 'cancel-in-progress': ends } = workflow.concurrency;
  const run = (event_name, run_id, ref = 'refs/heads/main', run_attempt = '1') => ({ github: { event_name, run_id, ref, run_attempt } });
  assert.equal(expand(group, run('push', 1)), expand(group, run('push', 2)), 'two pushes of a branch are one group');
  assert.notEqual(expand(group, run('push', 1)), expand(group, run('push', 2, 'refs/heads/other')), 'another branch is another');
  assert.notEqual(expand(group, run('push', 1)), expand(group, run('pull_request', 2, 'refs/pull/7/merge')), 'and so is a pull request');
  assert.notEqual(expand(group, run('push', 1, 'refs/heads/main', '2')), expand(group, run('push', 2)), 'an older run made again ends no newer one');
  for (const event of ['schedule', 'workflow_dispatch']) {
    assert.equal(new Set([expand(group, run(event, 1)), expand(group, run(event, 2)), expand(group, run('push', 3))]).size, 3, `${event}: every run is a group of its own`);
  }
  assert.deepEqual(Object.keys(workflow.on).filter(event => expand(ends, run(event, 1)) === 'true').sort(), ['pull_request', 'push']);

  // GitHub runs five Macs at once for the organization. A push of everything takes one for each package, so what this
  // one asks for has to start at once on the other three.
  assert.ok(Object.entries(workflow.jobs).flatMap(([id, job]) => matrixCells(id, job, 'push')).filter(cell => cell.runner.os === 'macOS').length <= 3, 'no Mac part of a push waits for another');
  for (const [run, most] of Object.entries(NIGHTS)) {
    /** The most machines `ids` hold at once, of those the systems `counted` name: each job by its own bound, and one that waits for another not beside it. */
    const held = counted => {
      const each = new Map(Object.entries(workflow.jobs).map(([id, job]) => [id, Math.min(atOnce(job, run), matrixCells(id, job, run).filter(cell => counted(cell.runner.os)).length)]));
      const before = id => [workflow.jobs[id].needs ?? []].flat().flatMap(one => [one, ...before(one)]);
      const beside = (chosen, rest) => (rest.length === 0 ? chosen.reduce((sum, id) => sum + each.get(id), 0)
        : Math.max(beside(chosen, rest.slice(1)), chosen.some(id => before(id).includes(rest[0]) || before(rest[0]).includes(id)) ? 0 : beside([...chosen, rest[0]], rest.slice(1))));
      return beside([], [...each.keys()].filter(id => each.get(id) > 0));
    };
    for (const [what, bound, counted] of [['Macs', most.macs, os => os === 'macOS'], ['machines', most.machines, () => true]]) {
      assert.ok(held(counted) <= bound, `${run}: it holds ${held(counted)} ${what} at once, and scripts/lib/night.mjs leaves it ${bound}, for a push made meanwhile`);
    }
  }
});

test('a last job reads the run whatever became of its parts, and makes no run red', () => {
  const { jobs } = readWorkflow('test.yml');
  const last = jobs['unstable-tests'];
  assert.deepEqual([...last.needs].sort(), Object.keys(jobs).filter(id => id !== 'unstable-tests').sort(), 'it waits for every other job');
  const needs = { kind: { outputs: { run: 'night' } } };
  for (const [status, runs] of [['success', true], ['failure', true], ['cancelled', false]]) assert.equal(runsIn(last, { status, needs }), runs, status);
  assert.equal(last['continue-on-error'], true);
  assert.equal(last.permissions.actions, 'read', 'it reads the parts and the night before');
});

test('every part tries a failed test again alone, reports what was unstable, and hands its record to the last job', () => {
  const workflow = readWorkflow('test.yml');
  const { 'unstable-tests': last, siblings: _reads, kind: _kind, ...tested } = workflow.jobs;
  assert.equal(workflow.env.CELLUCID_SECOND_TRIES, '1');
  const uploads = Object.fromEntries(runsOf(workflow).map(run => [run, []]));
  for (const [id, job] of Object.entries(tested)) {
    assert.equal(job.env.CELLUCID_CI_PART, job.name, `${id}: the report calls a part what GitHub calls it`);
    for (const cell of everyCell(workflow, id)) {
      // After every test, whatever became of it, and before the evidence, which asks the report.
      const steps = stepsIn(job, cell, 'failure').concat(stepsIn(job, cell));
      const at = job.steps.findIndex(step => step.run === 'node scripts/report-second-tries.mjs');
      assert.ok(at !== -1 && steps.includes(job.steps[at]), `${id} reports its unstable tests`);
      const lastTest = job.steps.findLastIndex(step => /\bnpm (?:test|run test:)/.test(step.run ?? ''));
      assert.ok(at > lastTest, `${id} reports after its last test`);
      const found = outputs => job.steps.slice(at + 1).filter(step => String(step.uses).startsWith('actions/upload-artifact@')
        && runsIn(step, { ...cell, status: 'success', steps: { [job.steps[at].id]: { outputs } } }));
      const records = found({ unstable: '0', records: '2' });
      assert.equal(records.length, 1, `${id} uploads its record though nothing was unstable, and no evidence`);
      assert.match(records[0].with.path, /(?:^|\/)test-results\/second-tries\/$/);
      uploads[cell.run].push(expand(records[0].with.name, cell));
      assert.equal(found({ unstable: '0', records: '0' }).length, 0, `${id} uploads nothing where nothing ran`);
      if (!id.startsWith('node')) assert.ok(found({ unstable: '1', records: '2' }).some(step => step.with.path === 'test-results/'), `${id} keeps the evidence of an unstable test`);
    }
  }
  const fetched = last.steps.find(step => String(step.uses).startsWith('actions/download-artifact@')).with;
  const named = new RegExp(`^${fetched.pattern.replace('*', '.+')}$`);
  for (const [run, names] of Object.entries(uploads)) {
    assert.equal(new Set(names).size, names.length, `${run}: every part's record has a name of its own`);
    assert.ok(names.every(name => named.test(name)), `${run}: the last job fetches every record`);
  }
  const joined = last.steps.findIndex(step => step.run === 'node scripts/report-second-tries.mjs --whole-run');
  assert.ok(joined > last.steps.findIndex(step => step.with === fetched), 'it joins what it fetched');
  assert.ok(last.steps.slice(joined).some(step => step.with?.name === 'whole-run-tests' && step.with.path === 'test-results/whole-run-tests.json'), 'and keeps it for the list and the next night');
});

test('the browser parts run in bounded process generations, one browser run a part, and nothing is tried again but by the switch', async () => {
  const workflow = readWorkflow('test.yml');
  const [{ default: playwrightConfig }, packageJson] = await Promise.all([
    import('../playwright.config.mjs'),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ]);

  // One test at a time in one worker; the workflow sets no worker count of its own, and no retry.
  assert.equal(playwrightConfig.fullyParallel, false);
  assert.equal(playwrightConfig.workers, 1);
  for (const [id, job] of Object.entries(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      const words = String(step.run ?? '').split(/\s+/);
      assert.ok(!words.some(word => word.startsWith('--workers')), `${id}: "${step.name}" sets no worker count`);
      assert.ok(!words.some(word => word.startsWith('--retries')), `${id}: "${step.name}" tries nothing again`);
      assert.ok(!words.includes('test:browser:isolated'), `${id}: "${step.name}" runs no shard as one browser and server process per file`);
    }
  }
  assert.equal(JSON.parse(packageJson).scripts['test:browser:bounded'], 'node scripts/run-browser-shard-bounded.mjs');

  // Every part is a job of its own name, and a red one stops no other.
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (job.strategy !== undefined) assert.equal(job.strategy['fail-fast'], false, `${id}: a red part stops no other`);
  }
  for (const run of runsOf(workflow)) {
    const names = Object.entries(workflow.jobs).flatMap(([id, job]) => matrixCells(id, job, run).map(cell => expand(job.name, cell)));
    assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), [], `${run}: each part is named by its cell`);
  }

  // In each cell one step runs the cell's share of the cell's engine in bounded process generations: headed under
  // Xvfb for Firefox on Linux, headless everywhere else. Any other browser run names its spec files: the WebGL2
  // runtime, recorded once an engine and system (its log line names the GL implementation the cell ran on) in
  // the first share of its specs, headed as the share is.
  const recorded = new Map();
  for (const id of IN_PARTS) {
    const job = workflow.jobs[id];
    for (const cell of everyCell(workflow, id)) {
      const { os, browser, shard } = cell.matrix;
      const what = `${cell.run}, ${expand(job.name, cell)}`;
      const headed = browser === 'firefox' && cell.runner.os === 'Linux';
      const runs = stepsIn(job, cell).map(step => wordsOf(step, cell)).filter(runsBrowsers);
      const bounded = runs.filter(words => npmScript(words) === 'test:browser:bounded');
      assert.equal(bounded.length, 1, `${what}: one step runs the share`);
      assert.ok(bounded[0].includes(`--shard=${shard}`), `${what}: the share is the cell's`);
      const others = runs.filter(words => npmScript(words) !== 'test:browser:bounded');
      for (const words of others) {
        assert.ok(!words.some(word => word.startsWith('--shard')), `${what}: a run of named spec files is not sharded`);
        assert.deepEqual(words.filter(word => word.startsWith('tests/')), ['tests/browser/webgl2-runtime.spec.mjs'], `${what}: only the WebGL2 runtime runs beside the share`);
        const on = `${cell.run} ${os} ${browser}`;
        recorded.set(on, (recorded.get(on) ?? 0) + 1);
      }
      for (const words of runs) {
        assert.ok(words.includes(`--project=${browser}`), `${what}: every browser run is of the cell's engine`);
        assert.equal(words[0] === 'xvfb-run' && words.includes('--headed'), headed, `${what}: headed under Xvfb only for Firefox on Linux`);
        // A hosted Windows or macOS machine's screen is as low, and a window of the browser's own then lies elsewhere.
        if (headed) assert.match(words.join(' '), /-screen 0 1024x768x24\b/, `${what}: on the low screen of the other systems' machines`);
      }
    }
  }
  const expected = runsOf(workflow).flatMap(run => ['browsers', 'browsers-macos'].flatMap(id => matrixCells(id, workflow.jobs[id], run)).map(({ matrix }) => `${run} ${matrix.os} ${matrix.browser}`));
  assert.deepEqual([...recorded.keys()].sort(), [...new Set(expected)].sort(), 'each engine on each system records its WebGL2 runtime');
  assert.ok([...recorded.values()].every(times => times === 1), 'once');

  // A red part keeps the host's picture beside Playwright's (the kernel log on Linux, sockets and memory on
  // Windows, memory and graphics on macOS), and uploads both, under a name no other part of the run takes.
  const uploads = Object.fromEntries(runsOf(workflow).map(run => [run, []]));
  for (const id of [...IN_PARTS, 'viewers']) {
    const job = workflow.jobs[id];
    for (const cell of everyCell(workflow, id)) {
      const onFailure = stepsIn(job, cell, 'failure').filter(step => !runsIn(step, { ...cell, status: 'success' }));
      assert.ok(onFailure.some(step => step.run && /test-results\//.test(step.run)), `a failed ${cell.runner.os} part of ${id} records its host state`);
      const evidence = onFailure.filter(step => String(step.uses).startsWith('actions/upload-artifact@') && step.with.path === 'test-results/');
      assert.equal(evidence.length, 1, `a failed ${cell.runner.os} part of ${id} uploads its evidence`);
      uploads[cell.run].push(expand(evidence[0].with.name, cell));
    }
  }
  for (const [run, names] of Object.entries(uploads)) assert.equal(new Set(names).size, names.length, `${run}: every failed part uploads under a name of its own`);
});

test('the control walk runs in parts of its own, a share a part, and not in the browser shards', async () => {
  const workflow = readWorkflow('test.yml');
  const walkFiles = await readdir(new URL('./browser/', import.meta.url));
  const { jobs } = workflow;
  const shares = walkFiles.filter(file => /^control-walk-\d+-of-\d+\.spec\.mjs$/.test(file)).length;
  assert.ok(shares > 0, 'the walk has spec files');
  // The parts of every spec leave the walk out; the walk's own run it alone (`playwright.config.mjs`), a spec file each,
  // on Chromium.
  for (const run of runsOf(workflow)) {
    for (const [on, sets] of Object.entries(runInParts(workflow, run))) {
      if (sets['control walk'] === undefined) continue;
      assert.match(on, / chromium$/);
      assert.deepEqual(sets['control walk'], sharesOf(shares), `${run}: ${on} runs a part for each of the walk's spec files`);
    }
    for (const id of ['browsers', 'browsers-macos']) {
      for (const cell of matrixCells(id, jobs[id], run)) {
        if (setTo(jobs[id], 'CELLUCID_BROWSER_SET', cell) === '') assert.match(setTo(jobs[id], 'CELLUCID_CONTROL_WALK', cell), /^(?:apart|only)$/, `${run}: ${id} says where the walk runs`);
      }
    }
  }
  // Its setup and evidence steps are the browser job's own, in the browser job's order.
  const setUp = job => job.steps.filter(step => !runsBrowsers(String(step.run ?? '').split(/\s+/)));
  assert.deepEqual(setUp(jobs['control-walk']), setUp(jobs.browsers));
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

  const assertPartition = (split, names, what) => {
    assert.deepEqual(split.flat().sort(), [...names].sort(), `${what}: every test is in exactly one share`);
    assert.equal(split.length, shares, `${what}: a share for each spec file`);
    assert.ok(split.every(share => share.length > 0), `${what}: no spec file without a test`);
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

test('the viewer specs run in CI against the real packages, with every interpreter they ask for named and required', async () => {
  const { PACKAGES_SET, SUO_TAG } = await import('../scripts/test-suites.mjs');
  const workflow = readWorkflow('test.yml');
  const specs = askingForPackages('browser/', '.spec.mjs');
  // This file names the interpreters to test the helper that asks for them, and asks for none.
  const contracts = askingForPackages('', '.test.mjs').filter(({ file }) => file !== 'tests/browser-workflow-sharding-contract.test.mjs');
  const variablesOf = asking => [...new Set(asking.flatMap(({ variables }) => variables))].sort();
  // A spec that opens a sample skips only through the helper that fails where siblings are required.
  assert.deepEqual(openingASample().filter(({ says }) => !says).map(({ file }) => file), [], 'specs that open a sample of the datasets\' catalog without skipWithoutSample');
  // The rule finds what asks by itself, through a helper, and for a sample alone; and a spec that asks for nothing is not in the set.
  const inTheSet = packageSpecs();
  for (const name of ['viewer-channel', 'r-viewer-channel', 'compute-first-class', 'compute-rows', 'obsm-column-fields']) assert.ok(inTheSet.includes(`tests/browser/${name}.spec.mjs`), name);
  assert.ok(!inTheSet.includes('tests/browser/slider-focus-and-target.spec.mjs'));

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
  for (const variable of variablesOf(specs)) assert.ok(setIn(variable), `${variable} is set for the specs`);

  // It runs every test of the set of those specs (`PACKAGES_SET`) in one of the shares `specs`, dealt out by time; the
  // tests that open Suo at full size (each computes for minutes at 560,646 cells, and carries `SUO_TAG`, which Suo's
  // opener requires) in the shares `suo`; and every contract that asks for the viewers in the shares `files`, which run
  // no browser. A push leaves `suo` out.
  for (const variable of variablesOf(contracts)) assert.ok(setIn(variable), `${variable} is set for the contracts`);
  for (const run of runsOf(workflow)) {
    const cells = matrixCells(id, job, run);
    const kinds = [...new Set(cells.map(cell => cell.matrix.tests))];
    assert.deepEqual(kinds, run === 'push' ? ['specs', 'files'] : ['specs', 'files', 'suo'], `${run}: what the viewer job runs`);
    for (const kind of kinds) {
      const shares = cells.filter(cell => cell.matrix.tests === kind).map(cell => cell.matrix.share);
      assert.deepEqual(shares, sharesOf(shares.length), `${run}: every share of ${kind}, once`);
    }
    // The contracts the parts run, and of the round-trip matrix the case tier and the share of its cases.
    const contractRuns = cells.flatMap(cell => stepsIn(job, cell).map(step => ({ cell, step, words: wordsOf(step, cell) }))
      .filter(({ words }) => words[0] === 'npm' && words[1] === 'test'));
    const ranBy = file => contractRuns.filter(({ words }) => words.includes(file));
    for (const { file } of contracts) {
      const runs = ranBy(file);
      const shares = runs.map(({ cell, step }) => expand(step.env?.CELLUCID_ROUND_TRIP_PART ?? '1/1', cell));
      if (run === 'push' && runs.length === 0) {
        assert.equal(file, 'tests/anndata-round-trip-heavy.test.mjs', 'a push leaves out only the cases on Suo');
        continue;
      }
      if (file === 'tests/anndata-round-trip-cross-language.test.mjs') assert.deepEqual(shares, sharesOf(runs.length), `${run}: ${file} runs every share of its cases once`);
      else assert.equal(runs.length, 1, `${run}: ${file} runs in one part`);
    }
    for (const cell of cells) {
      const { tests, share } = cell.matrix;
      const part = `${run}: ${tests} ${share}`;
      const browserRuns = stepsIn(job, cell).map(step => ({ words: wordsOf(step, cell), set: expand(step.env?.CELLUCID_BROWSER_SET ?? '', cell) })).filter(({ words }) => runsBrowsers(words));
      assert.equal(browserRuns.length, tests === 'files' ? 0 : 1, `${part} makes ${tests === 'files' ? 'no' : 'one'} browser run`);
      if (tests === 'files') continue;
      const [{ words, set }] = browserRuns;
      assert.deepEqual(words.filter(word => word.startsWith('--shard')), [`--shard=${share}`], `${part} runs its own share`);
      assert.deepEqual(words.filter(word => word.startsWith('tests/')), [], `${part} names no spec: which it runs is a rule`);
      if (tests === 'specs') assert.deepEqual([npmScript(words), set], ['test:browser:bounded', PACKAGES_SET], part);
      else assert.deepEqual([npmScript(words), set, words[words.indexOf('--grep') + 1]], ['test:browser', '', SUO_TAG], part);
    }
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
  assert.deepEqual([...running].sort(), [...IN_PARTS, 'viewers'].sort(), 'the jobs that run browsers');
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

test('what a spec started with an interpreter is gone when it ends: one that does not end when asked is stopped, and one a signal ended is not waited for', async t => {
  const { endInterpreter } = await import('./browser/helpers/viewer-interpreters.mjs');
  const warned = t.mock.method(console, 'warn', () => {});
  const started = async source => {
    const child = spawn(process.execPath, ['-e', `${source}; console.log('up'); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => child.kill('SIGKILL'));
    await once(child.stdout, 'data');
    return child;
  };
  const willing = await started('');
  assert.equal(await endInterpreter(willing, { said: () => 'nothing' }), true);
  assert.notEqual(willing.exitCode ?? willing.signalCode, null);
  assert.equal(warned.mock.callCount(), 0);
  // Asked in a way it does not hear, on every system.
  const deaf = await started('');
  assert.equal(await endInterpreter(deaf, { said: () => 'its last words', ask: () => {}, withinMs: 50 }), false);
  assert.notEqual(deaf.exitCode ?? deaf.signalCode, null);
  assert.match(warned.mock.calls[0].arguments[0], /did not end within 50 ms.*its last words/s);
  const killed = await started('');
  const gone = once(killed, 'exit');
  killed.kill('SIGKILL');
  await gone;
  assert.equal(await endInterpreter(killed, { said: () => 'nothing', ask: () => assert.fail('it is gone already') }), true);
});
