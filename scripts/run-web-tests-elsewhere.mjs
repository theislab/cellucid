#!/usr/bin/env node
/**
 * `npm run test:elsewhere -- <windows|macos> [test files]`: the contract
 * suite, on this machine, as Windows or macOS would run it
 * (`other-system-preload.cjs` says what stands in for what). Every kind of
 * mistake that passes here and fails on their runners, and can be told
 * without them, fails here.
 *
 * What it gives the run besides the preload:
 *
 * - on `macos`, a temporary folder reached through a link, as it is there, with
 *   a space and a letter beyond ASCII in its name;
 * - none of the interpreters a session names (`CELLUCID_PYTHON`,
 *   `CELLUCID_RSCRIPT`, `CELLUCID_R`): the jobs that run the contracts have
 *   no environment of ours;
 * - on `macos`, a clock and a language of another place, so no test holds
 *   this machine's: Czech, which writes 1,5 for 1.5 and has "ch" after "h";
 * - on `macos`, no sibling repository beside the checkout, as on the Macs of a
 *   push (`.github/workflows/test.yml`, `chosen-browsers`): a contract that
 *   reads one has to skip there (`absentSibling`, `shared-files.mjs`).
 *
 * The runner itself (`run-web-tests.mjs`) stays on this system and starts as
 * many files at once as ever.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ROOT, SIBLING_REPOSITORIES } from './shared-files.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [system, ...files] = process.argv.slice(2);
if (system !== 'windows' && system !== 'macos') {
  process.stderr.write('usage: npm run test:elsewhere -- <windows|macos> [test files]\n');
  process.exit(2);
}

const own = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'cellucid-elsewhere-')));
let TMPDIR = own;
if (system === 'macos') {
  mkdirSync(path.join(own, 'private'));
  symlinkSync(path.join(own, 'private'), path.join(own, 'var'), 'dir');
  TMPDIR = path.join(own, 'var', 'Ærø data');
  mkdirSync(TMPDIR);
}
process.on('exit', () => rmSync(own, { recursive: true, force: true }));

const env = { ...process.env };
for (const name of ['CELLUCID_PYTHON', 'CELLUCID_RSCRIPT', 'CELLUCID_R', 'CELLUCID_REQUIRE_VIEWERS']) delete env[name];
if (system === 'macos') {
  for (const name of ['CELLUCID_REQUIRE_SIBLINGS', 'CELLUCID_PYTHON_DOCS', ...Object.values(SIBLING_REPOSITORIES)]) delete env[name];
  env.CELLUCID_STAND_IN_ABSENT = JSON.stringify(Object.keys(SIBLING_REPOSITORIES).map(repository => path.join(ROOT, '..', repository)));
}
Object.assign(env, {
  CELLUCID_STAND_IN: system,
  CELLUCID_STAND_IN_RUNNER: '1',
  CELLUCID_STAND_IN_TEMP: TMPDIR,
  NODE_OPTIONS: `--require ${JSON.stringify(path.join(HERE, 'other-system-preload.cjs'))} ${env.NODE_OPTIONS ?? ''}`.trim(),
  TMPDIR,
  ...(system === 'macos' ? { TZ: 'Pacific/Chatham', LC_ALL: 'cs_CZ.UTF-8' } : {}),
});
const child = spawn(process.execPath, [path.join(HERE, 'run-web-tests.mjs'), ...files], { stdio: 'inherit', env });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => child.kill(signal));
child.on('close', (code, signal) => { process.exitCode = signal === null ? code : 1; });
