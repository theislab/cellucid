#!/usr/bin/env node
/**
 * Which commit app.cellucid.com serves next: the first job of
 * `.github/workflows/deploy.yml` asks this, and its second job puts the answer
 * live. A push puts nothing live.
 *
 * **What the site says of itself.** Each deployment adds one file to the
 * commit's own, `deployed.json`: `commit`, the commit served; `newest`, the
 * newest commit of `main` the site has gone up to, which is another one while
 * a person has put an older commit or a branch's live; `viewer_protocol`, the
 * number the served page speaks. GitHub's own record of a deployment names the head of
 * `main` when the run began, which is not always the commit deployed.
 *
 * **By itself** the site only goes forward: to the newest commit of `main`
 * that is newer than `newest`, whose tests (`test.yml`: a push's run, or one
 * by hand) passed, and whose viewer protocol fits. A run that a newer push ended did not
 * pass: the newer commit's own run answers. Newer is what `main` made since it
 * and `newest` parted: what was made from `newest` while `main` holds it, and
 * what took its place once `main` was amended and pushed again. Every run asks the whole question
 * again, whatever started it, so a run that is late, lost or made again
 * changes nothing. Where the site names no commit (GitHub Pages serving the
 * branch itself), what is newer cannot be told, and a person names the first.
 *
 * **By hand** a person names the commit (`--commit`): a fix that cannot wait
 * for its tests, or an older commit to go back to. It may be on another
 * branch, for a fix of the live site while `main` waits for a release, or one
 * `main` no longer holds.
 *
 * **The viewer protocol fits** when the live page speaks the same number
 * already, or when the `cellucid` that PyPI gives does. A page of another
 * number opens no viewer of an installed package
 * (`assets/js/data/viewer-protocol.js`, `VIEWER_PROTOCOL_SCHEMA`), so a
 * page that raised it waits for the package that did too. The number is read
 * at the release's own tag, not taken from its version: `main` may raise it
 * again under a version PyPI already has. `--any-protocol` leaves this to the
 * person.
 *
 * Usage, in a checkout of `main` with its whole history, made with
 * `--filter=tree:0` so that git fetches what is not in it (a commit `main` no
 * longer holds, a commit's one document) as it is asked for: `node scripts/deploy-decision.mjs [--commit <hash>] [--any-protocol]`.
 * It reads the site, GitHub's list of test runs and PyPI, prints one line, and
 * in a workflow writes the outputs `commit` (empty: nothing to deploy) and
 * `record` (the text of `deployed.json`). It fails when a named commit may not go
 * live or one of the three does not answer.
 *
 * The contract test is `tests/deploy-after-tests-contract.test.mjs`.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { sharedFile } from './shared-files.mjs';
import { wasStarted } from './lib/started.mjs';

export const SITE = 'https://app.cellucid.com/';
/** The file a deployment adds to the commit's own. */
export const DEPLOYED_RECORD = 'deployed.json';
const REPOSITORY = 'theislab/cellucid';
export const TEST_RUNS = `https://api.github.com/repos/${REPOSITORY}/actions/workflows/test.yml/runs?branch=main&status=success&per_page=100`;
export const PYPI = 'https://pypi.org/pypi/cellucid/json';
/** The viewer protocol as a document: a commit's own, and the Python package's copy of it at a release's tag. */
const PROTOCOL = sharedFile('tests/fixtures/viewer-protocol.json');
const PACKAGE_COPY = PROTOCOL.copies.find(copy => copy.repository === 'cellucid-python').file;
export const releasedProtocol = version => `https://raw.githubusercontent.com/theislab/cellucid-python/v${version}/${PACKAGE_COPY}`;
/** The title of a test run by hand that asks everything (`run-name` of `test.yml`). */
const EVERYTHING_BY_HAND = 'By hand: every engine on Linux, macOS and Windows';
/**
 * Whether a test run is of `main` itself and asks all a push asks. A pull request's run may name a `main` of a fork, and
 * a night, by the clock or by hand, leaves out what the push was asked: green, it says nothing of a commit whose push was red.
 */
const asksAsAPush = run => run.event === 'push' || (run.event === 'workflow_dispatch' && run.display_title === EVERYTHING_BY_HAND);
const ATTEMPTS = 3;

const short = commit => commit.slice(0, 9);
/** An answer the person who started the run has to act on: `code` names the rule. */
const refusal = (code, message, options) => Object.assign(new Error(message, options), { code });

/** The JSON at `url`; null where there is none (404) and `mayBeAbsent`. A host that fails for a moment is asked again. */
export async function readJson(url, { fetch, pause, headers = {}, mayBeAbsent = false }) {
  for (let attempt = 1; ; attempt += 1) {
    let cause;
    try {
      const answer = await fetch(url, { headers });
      if (answer.ok) return await answer.json();
      if (answer.status === 404 && mayBeAbsent) return null;
      cause = refusal('deploy-host-status', `it answers ${answer.status}`);
    } catch (error) {
      cause = error;
    }
    if (attempt === ATTEMPTS) throw refusal('deploy-host-unread', `${url} cannot be read: ${cause.message}.`, { cause });
    await pause(attempt);
  }
}

/**
 * The commit to put live, or none, and why in one line.
 *
 * @param {{
 *   git: (...args: string[]) => string,
 *   fetch: typeof fetch,
 *   pause?: (attempt: number) => Promise<void>,
 *   token?: string,
 *   named?: string,
 *   anyProtocol?: boolean,
 *   testRun?: Object|null,
 * }} options - `named`: the commit a person named, as a hash or its first seven digits or more; `testRun`: the
 *   test run whose end started this one, which GitHub's list of runs may not show yet.
 * @returns {Promise<{commit: string|null, record: Object|null, said: string}>}
 */
export async function nextDeployment({ git, fetch, pause = async () => {}, token = '', named = '', anyProtocol = false, testRun = null }) {
  const hosts = { fetch, pause };
  const commits = (...args) => git('rev-list', '--topo-order', ...args).split('\n').filter(Boolean);
  /** Where `main` and a commit part: the commit itself while `main` holds it. */
  const parting = commit => git('merge-base', commit, 'HEAD').trim();
  /** The commits of `main` newer than one, newest first. What a branch brought in when it was merged is not among them. */
  const since = commit => commits('--ancestry-path', `${parting(commit)}..HEAD`);
  const live = await readJson(`${SITE}${DEPLOYED_RECORD}`, { ...hosts, mayBeAbsent: true });
  /** The commits whose tests passed as `main`'s own, by hash. */
  const tested = async () => {
    const listed = await readJson(TEST_RUNS, { ...hosts, headers: token === '' ? {} : { Authorization: `Bearer ${token}` } });
    return new Set([...listed.workflow_runs, ...(testRun === null ? [] : [testRun])]
      .filter(run => run.conclusion === 'success' && asksAsAPush(run) && run.head_branch === 'main')
      .map(run => run.head_sha));
  };

  let released = null;
  /** Whether a page that speaks `protocol` opens the viewers of the packages people have. */
  const fits = async protocol => {
    if (live?.viewer_protocol === protocol) return true;
    if (released === null) {
      const { version } = (await readJson(PYPI, hosts)).info;
      released = { version, protocol: (await readJson(releasedProtocol(version), hosts)).schema };
    }
    return released.protocol === protocol;
  };
  const protocolOf = commit => JSON.parse(git('show', `${commit}:${PROTOCOL.home}`)).schema;
  const mismatch = (commit, protocol) => `${short(commit)} speaks viewer protocol ${protocol}, and Cellucid ${released.version}, the one PyPI gives, speaks ${released.protocol}`;
  const deployment = (commit, protocol, newest) => ({
    commit,
    record: { commit, newest, viewer_protocol: protocol },
    said: `${short(commit)} goes live${live === null ? '' : ` in place of ${short(live.commit)}`}.`,
  });
  const nothing = said => ({ commit: null, record: null, said });

  if (named !== '') {
    if (!/^[0-9a-f]{7,40}$/.test(named)) throw refusal('deploy-commit-form', `"${named}" is no commit: give its hash, or the first seven digits or more.`);
    // Only this repository's: what a branch or a tag holds, or what `main` was when its tests passed. Asked for
    // a hash, GitHub answers with a fork's commit too.
    const found = [...new Set([...commits('--all'), ...await tested()])].filter(commit => commit.startsWith(named));
    if (found.length === 0) throw refusal('deploy-commit-unknown', `No branch of ${REPOSITORY} holds a commit ${named}, and none passed its tests as main. A branch made at it can be named.`);
    if (found.length > 1) throw refusal('deploy-commit-ambiguous', `More than one commit begins with ${named}: give more of its hash.`);
    const [commit] = found;
    const protocol = protocolOf(commit);
    if (!anyProtocol && !await fits(protocol)) {
      throw refusal('deploy-protocol-unreleased', `${mismatch(commit, protocol)}: the page would open no viewer of an installed package. Release the package first, or tick any_protocol.`);
    }
    // How far along `main` this commit is. An older one leaves the site as far as it had gone.
    const reached = parting(commit);
    return deployment(commit, protocol, live === null || since(live.newest).includes(reached) ? reached : live.newest);
  }

  if (live === null) return nothing(`Nothing goes live by itself yet: ${SITE} does not say which commit it serves. Name the first one by hand.`);
  const passed = await tested();
  let waits = null;
  for (const commit of since(live.newest).filter(each => passed.has(each))) {
    const protocol = protocolOf(commit);
    if (await fits(protocol)) return deployment(commit, protocol, commit);
    waits ??= `${mismatch(commit, protocol)}. It goes live once PyPI has the release that speaks ${protocol}: within about an hour, or at once with Run workflow.`;
  }
  if (waits !== null) return nothing(`Waiting for a release: ${waits}`);
  return nothing(live.commit === live.newest
    ? `Nothing to deploy: no commit of main newer than ${short(live.commit)}, which is live, has passed its tests.`
    : `Nothing to deploy: ${short(live.commit)} was put live by hand, and no commit of main newer than ${short(live.newest)} has passed its tests.`);
}

if (wasStarted(import.meta)) {
  const { values } = parseArgs({ options: { commit: { type: 'string', default: '' }, 'any-protocol': { type: 'boolean', default: false } } });
  const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
  const inWorkflow = Boolean(process.env.GITHUB_OUTPUT);
  try {
    const { commit, record, said } = await nextDeployment({
      git: (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: Infinity }),
      fetch,
      pause: attempt => new Promise(resolve => { setTimeout(resolve, attempt * 10_000); }),
      token: process.env.GITHUB_TOKEN ?? '',
      named: values.commit.trim().toLowerCase(),
      anyProtocol: values['any-protocol'],
      testRun: event.workflow_run ?? null,
    });
    console.log(`${inWorkflow ? '::notice title=app.cellucid.com::' : ''}${said}`);
    if (inWorkflow) appendFileSync(process.env.GITHUB_OUTPUT, `commit=${commit ?? ''}\nrecord=${record === null ? '' : JSON.stringify(record)}\n`);
  } catch (error) {
    console.error(`${inWorkflow ? '::error title=app.cellucid.com::' : ''}${error.message}`);
    process.exitCode = 1;
  }
}
