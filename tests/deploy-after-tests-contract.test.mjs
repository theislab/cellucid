/**
 * app.cellucid.com goes live after its tests, never with a push:
 * `scripts/deploy-decision.mjs` says which commit goes live, and
 * `.github/workflows/deploy.yml` puts exactly that one there. The decision runs
 * here on a repository of its own, against stand-ins of the three hosts it reads
 * (the site, GitHub's list of test runs, PyPI with the released package's
 * viewer protocol).
 */
// It makes a repository, and lists this one's files, with git: child processes.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DEPLOYED_RECORD, PYPI, SITE, TEST_RUNS, nextDeployment, releasedProtocol } from '../scripts/deploy-decision.mjs';
import { runChild } from './helpers/sync-child.mjs';
import { evaluate, expand, readWorkflow, runsIn } from './helpers/workflow.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FOLDER = mkdtempSync(path.join(tmpdir(), 'cellucid-deploy-'));
after(() => rmSync(FOLDER, { recursive: true, force: true }));

function git(...args) {
  const run = runChild('git', ['-C', FOLDER, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout;
}

/** A commit whose page speaks `protocol`: its hash. */
function commit(name, protocol) {
  mkdirSync(path.join(FOLDER, 'tests', 'fixtures'), { recursive: true });
  writeFileSync(path.join(FOLDER, 'tests', 'fixtures', 'viewer-protocol.json'), JSON.stringify({ schema: protocol, name }));
  git('add', '.');
  git('commit', '-q', '-m', name);
  return git('rev-parse', 'HEAD').trim();
}

// main: old, live and fix speak protocol 5, raised and last speak 6. `hotfix` is beside main, made from `live`;
// `side` was made from `old`, and main took it in at its end (`joined`). `amended` was main in place of `fix`
// until it was made again, and no branch holds it now.
git('init', '-q', '-b', 'main');
const old = commit('old', 5);
const live = commit('live', 5);
git('checkout', '-q', '-b', 'hotfix');
const hotfix = commit('hotfix', 5);
git('checkout', '-q', 'main');
const fix = commit('fix', 5);
const raised = commit('raised', 6);
const last = commit('last', 6);
git('checkout', '-q', '-b', 'side', old);
const side = commit('side', 5);
git('checkout', '-q', 'main');
git('merge', '-q', '-s', 'ours', '--no-edit', 'side');
const joined = git('rev-parse', 'HEAD').trim();
git('checkout', '-q', '--detach', live);
const amended = commit('amended', 5);
git('checkout', '-q', 'main');

/** What GitHub lists of a test run somebody started, who asked for `ask`. */
const byHand = ask => ({ event: 'workflow_dispatch', display_title: expand(readWorkflow('test.yml')['run-name'], { github: { event_name: 'workflow_dispatch', event: {} }, inputs: { ask } }) });
const passedRun = (sha, more = {}) => ({ head_sha: sha, conclusion: 'success', event: 'push', head_branch: 'main', ...more });
/** What the site says of itself: `commit`, and how far along main it has gone. */
const serves = (sha, protocol, newest = sha) => ({ commit: sha, newest, viewer_protocol: protocol });

/** The decision where the site holds `record`, those test runs are listed, and PyPI gives a package of that protocol. */
async function decide({ record = serves(live, 5), runs = [], released = 5, answers = {}, ...options } = {}) {
  const asked = [];
  const hosts = {
    [`${SITE}${DEPLOYED_RECORD}`]: () => (record === null ? new Response('no such page', { status: 404 }) : Response.json(record)),
    [TEST_RUNS]: () => Response.json({ workflow_runs: runs }),
    [PYPI]: () => Response.json({ info: { version: '1.2.3' } }),
    [releasedProtocol('1.2.3')]: () => Response.json({ schema: released }),
    ...answers,
  };
  const fetch = async url => {
    asked.push(url);
    assert.ok(Object.hasOwn(hosts, url), `a request nobody answers: ${url}`);
    return hosts[url]();
  };
  return { ...await nextDeployment({ git, fetch, ...options }), asked };
}

test('the newest commit of main whose tests passed goes live, and the site then says which it is', async () => {
  const { commit: next, record } = await decide({ runs: [passedRun(fix), passedRun(live), passedRun(old)] });
  assert.equal(next, fix);
  assert.deepEqual(record, serves(fix, 5));
  // Listed late: the run whose end started this one counts.
  assert.equal((await decide({ testRun: passedRun(fix) })).commit, fix);
  // Asked everything by hand, main is tested too.
  assert.equal((await decide({ runs: [passedRun(fix, byHand('everything'))] })).commit, fix);
});

test('only main\'s own passed tests count, and the site never goes back by itself', async () => {
  for (const [why, options] of Object.entries({
    'no run passed': {},
    'the run failed': { testRun: passedRun(fix, { conclusion: 'failure' }) },
    'a night, which does not ask again what turned the push red': { runs: [passedRun(fix, { event: 'schedule' }), passedRun(fix, { conclusion: 'failure' })] },
    'a run by hand in a night\'s shape': { runs: [passedRun(fix, byHand('night')), passedRun(fix, { conclusion: 'failure' })] },
    'a pull request of a fork\'s main': { runs: [passedRun(fix, { event: 'pull_request' })] },
    'a commit of another branch': { runs: [passedRun(hotfix)] },
    'only older commits passed': { runs: [passedRun(live), passedRun(old)] },
    'a newer commit was put live by hand before its tests ended': { record: serves(fix, 5), runs: [passedRun(live)] },
    'an older commit was put back by hand, and nothing newer than what it replaced passed': { record: serves(old, 5, fix), runs: [passedRun(fix), passedRun(live)] },
  })) {
    const { commit: next, record } = await decide(options);
    assert.equal(next, null, why);
    assert.equal(record, null, why);
  }
});

test('a page that raised the viewer protocol waits for the package that speaks it, without failing', async () => {
  const runs = [passedRun(last), passedRun(raised)];
  const waiting = await decide({ runs });
  assert.equal(waiting.commit, null);
  // One line, with both numbers and the package PyPI gives.
  assert.match(waiting.said, /^[^\n]*\b6\b[^\n]*1\.2\.3[^\n]*\b5\b[^\n]*$/);
  assert.equal((await decide({ runs, released: 6 })).commit, last, 'the release is out');
  // What fits meanwhile does not wait behind it.
  assert.equal((await decide({ runs: [...runs, passedRun(fix)] })).commit, fix);
  // Once the page of that protocol is live, no release is asked about.
  const next = await decide({ record: serves(raised, 6), runs });
  assert.equal(next.commit, last);
  assert.deepEqual(next.asked.filter(url => url === PYPI), []);
});

test('a site that names no commit gets its first one by hand', async () => {
  // What it serves may be newer than every commit whose tests passed.
  assert.equal((await decide({ record: null, runs: [passedRun(fix)] })).commit, null);
  const first = await decide({ record: null, released: 6, named: last });
  assert.deepEqual(first.record, serves(last, 6));
  await assert.rejects(decide({ record: null, named: last }), { code: 'deploy-protocol-unreleased' });
});

test('a commit named by hand goes live whether or not its tests passed', async () => {
  const urgent = await decide({ named: fix.slice(0, 9) });
  assert.deepEqual(urgent.record, serves(fix, 5));
  // An older one: the site remembers how far it had gone, and goes on only past that.
  const back = await decide({ record: serves(fix, 5), named: live });
  assert.deepEqual(back.record, serves(live, 5, fix));
  assert.equal((await decide({ record: back.record, runs: [passedRun(fix)] })).commit, null);
  assert.equal((await decide({ record: back.record, runs: [passedRun(last), passedRun(fix)], released: 6 })).commit, last);
  // One beside main, first or not: main goes on from where that branch left it.
  const beside = await decide({ named: hotfix });
  assert.deepEqual(beside.record, serves(hotfix, 5, live));
  assert.equal((await decide({ record: beside.record, runs: [passedRun(fix)] })).commit, fix);
  assert.deepEqual((await decide({ record: null, named: hotfix })).record, serves(hotfix, 5, live));
});

test('newer is what was made from the live commit, not what main took in beside it', async () => {
  // `fix` lacks what `side`, which is live, brought: only the commit that joined them goes on from it.
  assert.equal((await decide({ record: serves(side, 5), runs: [passedRun(fix)] })).commit, null);
  assert.equal((await decide({ record: serves(side, 5), runs: [passedRun(joined), passedRun(fix)], released: 6 })).commit, joined);
});

test('a named commit that is none, or that no released package fits, is refused; the person may still say so', async () => {
  for (const named of ['main', 'abc123', `${fix}0`]) await assert.rejects(decide({ named }), { code: 'deploy-commit-form' }, named);
  await assert.rejects(decide({ named: '0'.repeat(40) }), { code: 'deploy-commit-unknown' });
  const alike = [passedRun(`abcdef0${'1'.repeat(33)}`), passedRun(`abcdef0${'2'.repeat(33)}`)];
  await assert.rejects(decide({ named: 'abcdef0', runs: alike }), { code: 'deploy-commit-ambiguous' });
  await assert.rejects(decide({ named: last }), { code: 'deploy-protocol-unreleased' });
  assert.deepEqual((await decide({ named: last, anyProtocol: true })).record, serves(last, 6));
});

test('a commit main was amended away from: what took its place is newer, and a person may go back to it', async () => {
  const record = serves(amended, 5);
  assert.equal((await decide({ record, runs: [passedRun(amended), passedRun(live)] })).commit, null);
  const next = await decide({ record, runs: [passedRun(fix), passedRun(amended), passedRun(live)] });
  assert.deepEqual(next.record, serves(fix, 5));
  // Going back to it is not undone: `fix`, which took its place, is not newer than itself.
  const back = await decide({ record: next.record, named: amended.slice(0, 9), runs: [passedRun(fix), passedRun(amended)] });
  assert.deepEqual(back.record, serves(amended, 5, fix));
  assert.equal((await decide({ record: back.record, runs: [passedRun(fix), passedRun(amended)] })).commit, null);
  // Never tested as main and on no branch, it could be anyone's.
  await assert.rejects(decide({ named: amended }), { code: 'deploy-commit-unknown' });
});

test('a host that fails for a moment is asked again, and one that stays down fails the run', async () => {
  let refusals = 2;
  const flaky = () => (refusals-- > 0 ? new Response('', { status: 503 }) : Response.json({ workflow_runs: [passedRun(fix)] }));
  assert.equal((await decide({ answers: { [TEST_RUNS]: flaky } })).commit, fix);
  const down = new TypeError('no route');
  await assert.rejects(decide({ answers: { [`${SITE}${DEPLOYED_RECORD}`]: () => { throw down; } } }), { code: 'deploy-host-unread', cause: down });
  // PyPI without the package, or a release without its protocol, is no "nothing to wait for".
  const gone = { [PYPI]: () => new Response('', { status: 404 }) };
  await assert.rejects(decide({ runs: [passedRun(last)], answers: gone }), error => error.code === 'deploy-host-unread' && error.cause.code === 'deploy-host-status');
});

const DEPLOY = readWorkflow('deploy.yml');
const { pack, deploy } = DEPLOY.jobs;
/** The step of `job` that runs `action`. */
const uses = (job, action) => job.steps.find(step => String(step.uses ?? '').startsWith(`${action}@`));

test('the workflow follows the test workflow of main, and does nothing after a failed run', () => {
  assert.deepEqual(DEPLOY.on.workflow_run, { workflows: [readWorkflow('test.yml').name], types: ['completed'], branches: ['main'] });
  const decides = github => evaluate(pack.if, { github: { repository: 'theislab/cellucid', ...github } });
  const ended = conclusion => ({ event_name: 'workflow_run', event: { workflow_run: { conclusion } } });
  assert.equal(decides(ended('success')), true);
  assert.equal(decides(ended('failure')), false);
  assert.equal(decides(ended('cancelled')), false);
  assert.equal(decides({ event_name: 'workflow_run', event: { workflow_run: { conclusion: 'success', event: 'pull_request' } } }), false);
  assert.equal(decides({ event_name: 'schedule' }), true);
  assert.equal(decides({ event_name: 'workflow_dispatch' }), true);
  assert.equal(decides({ repository: 'someone/cellucid', event_name: 'schedule' }), false, 'a fork has no site of this name');
});

test('a run says in its title when a commit was named by hand and its tests were not waited for', () => {
  const title = (event_name, inputs = {}, event = {}) => expand(DEPLOY['run-name'], { github: { event_name, event }, inputs });
  const byHand = { commit: 'abc1234', any_protocol: false };
  assert.match(title('workflow_dispatch', byHand), /By hand: abc1234, whether or not its tests passed$/);
  assert.match(title('workflow_dispatch', { ...byHand, any_protocol: true }), /abc1234.*tests.*protocol/);
  assert.doesNotMatch(title('workflow_dispatch', { commit: '', any_protocol: false }), /whether or not/);
  assert.match(title('workflow_run', {}, { workflow_run: { display_title: 'Push: a fix' } }), /Push: a fix/);
});

test('what is deployed is the decided commit, packed and named by the same attempt', () => {
  const context = { github: { run_attempt: 2 }, status: 'success', steps: { decision: { outputs: { commit: last, record: '{}' } } } };
  const checkouts = pack.steps.filter(step => String(step.uses ?? '').startsWith('actions/checkout@'));
  const site = checkouts.find(step => step.with.path !== undefined);
  assert.equal(expand(site.with.ref, context), last);
  const packed = uses(pack, 'actions/upload-pages-artifact');
  assert.equal(packed.with.path, site.with.path);
  const artifact = expand(pack.outputs.artifact, context);
  assert.equal(expand(packed.with.name, context), artifact);
  assert.equal(expand(uses(deploy, 'actions/deploy-pages').with.artifact_name, { needs: { pack: { outputs: { artifact } } } }), artifact);
  // Nothing decided: nothing is packed, and the second job does not run.
  const undecided = { ...context, steps: { decision: { outputs: { commit: '', record: '' } } } };
  for (const step of [site, packed]) assert.equal(runsIn(step, undecided), false, step.name);
  assert.equal(evaluate(deploy.if, { needs: { pack: { outputs: { commit: '' } } } }), false);
});

test('every file of the repository is served but GitHub\'s own folder, so no address is lost', () => {
  // A file not committed yet counts: the commit that adds it is the one deployed.
  const listed = runChild('git', ['-C', ROOT, 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  const tracked = listed.stdout.split('\0').filter(Boolean);
  // What `actions/upload-pages-artifact` leaves out of the folder it is given.
  const { 'include-hidden-files': hidden } = uses(pack, 'actions/upload-pages-artifact').with;
  const served = new Set(tracked.filter(file => !file.startsWith('.github/') && (hidden === true || !file.split('/').some(part => part.startsWith('.')))));
  const inventory = JSON.parse(readFileSync(path.join(ROOT, 'cellucid-web-assets.json'), 'utf8')).assets.map(asset => asset.path);
  const offline = JSON.parse(readFileSync(path.join(ROOT, 'assets', 'offline-files.json'), 'utf8')).map(file => file.split('?')[0]);
  const named = ['cellucid-web-assets.json', '404.html', '.well-known/security.txt', 'llms.txt', 'robots.txt', 'sitemap.xml',
    // The badge the packages' documentation and the example repositories show.
    'assets/img/open-in-cellucid.svg', ...inventory, ...offline];
  assert.deepEqual(named.filter(file => !served.has(file)), []);
  assert.deepEqual(tracked.filter(file => !served.has(file) && !file.startsWith('.github/')), [], 'tracked files the site would lose');
  assert.ok(!tracked.includes(DEPLOYED_RECORD), 'the deployment writes this file; the repository holds none');
});
