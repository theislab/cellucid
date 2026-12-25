#!/usr/bin/env node
/**
 * Whether this checkout's page works beside the `cellucid` people have: the
 * newest release PyPI gives. The site goes live by itself
 * (`deploy-decision.mjs`), and nobody installs a package on the same day, so
 * the page of today meets the package of the last release.
 *
 * 1. **The number.** A page of another viewer protocol than the release's
 *    (`assets/js/data/viewer-protocol.js`, `VIEWER_PROTOCOL_SCHEMA`) is not for
 *    that package: the deployment waits for the next one, and there is nothing
 *    to check. Raising the number is so the way to change on purpose what the
 *    rest of this script holds.
 * 2. **The actions.** Every action the release knows is in this page's catalog
 *    under its name, and takes every value it took: the package's own methods
 *    are made from its own catalog, and name each parameter with its default.
 *    An action may be added, and one may take more than it did.
 * 3. **The walk** (`check-released-package.py`): with the package installed in
 *    an environment of its own, a script's viewer and `cellucid mcp --headless`
 *    are used beside the page, in Chromium.
 *
 *     node scripts/check-released-package.mjs [<folder of the site>]
 *
 * The folder is this repository, unless another one is named; its built files
 * are the ones served. `CELLUCID_PYTHON` names the Python the environment is
 * made with (`python3` where it names none). Exit status: 0, the page fits, or
 * is not for this release; 1, it does not fit, and each reason is a line; 2, it
 * could not be tried: PyPI, the release's number, the installation or the
 * browser was not there. That says nothing of the page, and is no pass either.
 *
 * The contract test is `tests/released-package-contract.test.mjs`.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { schemaProblem } from '../assets/js/app/actions/schema.js';
import { PYPI, readJson, releasedProtocol } from './deploy-decision.mjs';
import { browserLaunchOptions } from './lib/browser-launch.mjs';
import { removeScratch } from './lib/run-scratch.mjs';
import { wasStarted } from './lib/started.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WALK = path.join(ROOT, 'scripts', 'check-released-package.py');

export const FITS = 0;
export const DOES_NOT_FIT = 1;
export const NOT_TRIED = 2;

/** A bound that may only move down, and one that may only move up, for every value taken to be taken still. */
const LEAST = ['minimum', 'exclusiveMinimum', 'minLength', 'minItems'];
const MOST = ['maximum', 'maxLength', 'maxItems'];
/** What lets a list or a number travel as cells or values: without it the typed array the package sends is refused. */
const SENT_AS = ['x-cells', 'x-cell', 'x-values'];

const typesOf = schema => (schema.type === undefined ? null : [schema.type].flat());
const valuesOf = schema => schema.enum ?? ('const' in schema ? [schema.const] : null);

/**
 * The first value `then` takes and `now` does not, said as what it is about;
 * null when `now` takes them all. Both are schemas of the closed subset of
 * `app/actions/schema.js`.
 *
 * @param {object} then - the released parameter
 * @param {object} now - this page's
 * @param {string} at - its name, for the sentence
 * @returns {string|null}
 */
export function noLongerTaken(then, now, at) {
  if (then.oneOf) return then.oneOf.reduce((found, form) => found ?? noLongerTaken(form, now, at), null);
  if (now.oneOf) {
    const refusals = now.oneOf.map(form => noLongerTaken(then, form, at));
    return refusals.includes(null) ? null : refusals.length === 1 ? refusals[0] : `${at} no longer takes one of its forms`;
  }
  const values = valuesOf(then);
  if (values !== null) {
    const refused = values.find(value => schemaProblem(now, value) !== null);
    return refused === undefined ? null : `${at} no longer takes ${JSON.stringify(refused)}`;
  }
  if (valuesOf(now) !== null) return `${at} takes only ${valuesOf(now).map(value => JSON.stringify(value)).join(', ')} now`;
  const types = typesOf(now);
  if (types !== null) {
    const refused = (typesOf(then) ?? ['any value']).find(type => !types.includes(type) && !(type === 'integer' && types.includes('number')));
    if (refused !== undefined) return `${at} no longer takes ${refused}`;
  }
  for (const key of LEAST) if (now[key] !== undefined && !(then[key] >= now[key])) return `${at} has a ${key} of ${now[key]} now`;
  for (const key of MOST) if (now[key] !== undefined && !(then[key] <= now[key])) return `${at} has a ${key} of ${now[key]} now`;
  if (now.pattern !== undefined && now.pattern !== then.pattern) return `${at} has the pattern ${now.pattern} now`;
  if (now.uniqueItems === true && then.uniqueItems !== true) return `${at} takes no value twice now`;
  for (const key of SENT_AS) if (then[key] === true && now[key] !== true) return `${at} is not sent as ${key} now`;
  if (now.items !== undefined) {
    const refused = noLongerTaken(then.items ?? {}, now.items, `each of ${at}`);
    if (refused !== null) return refused;
  }
  const missing = (now.required ?? []).find(name => !(then.required ?? []).includes(name));
  if (missing !== undefined) return `${at} needs ${missing} now`;
  for (const [name, schema] of Object.entries(then.properties ?? {})) {
    const own = `${name} of ${at}`;
    const kept = now.properties?.[name];
    const refused = kept === undefined ? `${at} no longer takes ${name}` : noLongerTaken(schema, kept, own);
    if (refused !== null) return refused;
  }
  return null;
}

/**
 * What a package made from the catalog `then` can ask that a page of the
 * catalog `now` refuses, a sentence for each action.
 *
 * @param {{actions: Array<{type: string, params: object}>}} then
 * @param {{actions: Array<{type: string, params: object}>}} now
 * @returns {string[]}
 */
export function actionsNoLongerTaken(then, now) {
  const here = new Map(now.actions.map(action => [action.type, action]));
  return then.actions.flatMap(({ type, params }) => {
    if (!here.has(type)) return [`the action ${type} is gone`];
    return noLongerTaken(params, here.get(type).params, type) ?? [];
  });
}

/**
 * The three steps, on what is given for the hosts, the installation and the
 * walk.
 *
 * @param {{
 *   site: string,
 *   read: (url: string) => Promise<any>,
 *   install: (version: string) => Promise<{catalog: object, walk: (site: string) => Promise<boolean>}>,
 * }} options - `read`: the JSON at an address; `install`: the release of that version, its catalog and the walk
 *   with it, which answers whether everything was done
 * @returns {Promise<{code: number, said: string[]}>}
 */
export async function checkReleasedPackage({ site, read, install }) {
  const document = name => JSON.parse(readFileSync(path.join(site, 'tests', 'fixtures', name), 'utf8'));
  let version;
  let released;
  try {
    ({ version } = (await read(PYPI)).info);
    released = (await read(releasedProtocol(version))).schema;
  } catch (error) {
    return { code: NOT_TRIED, said: [`Not tried: ${error.message}`] };
  }
  const own = document('viewer-protocol.json').schema;
  if (own !== released) {
    return { code: FITS, said: [`This page speaks viewer protocol ${own}, and Cellucid ${version}, the newest release, ${released}: the page is not for it, and waits for the next release.`] };
  }
  let installed;
  try {
    installed = await install(version);
  } catch (error) {
    return { code: NOT_TRIED, said: [`Not tried: Cellucid ${version} could not be installed: ${error.message}`] };
  }
  const refused = actionsNoLongerTaken(installed.catalog, document('action-catalog.json'));
  let walked;
  try {
    walked = await installed.walk(site);
  } catch (error) {
    // What the catalogs already say stands without the walk.
    if (refused.length === 0) return { code: NOT_TRIED, said: [`Not tried: the walk beside Cellucid ${version} did not run: ${error.message}`] };
    walked = false;
  }
  if (refused.length === 0 && walked) return { code: FITS, said: [`This page works beside Cellucid ${version}, the newest release.`] };
  return {
    code: DOES_NOT_FIT,
    said: [
      ...refused.map(reason => `Cellucid ${version} asks what this page refuses: ${reason}.`),
      ...(walked ? [] : [`Cellucid ${version} could not do beside this page what is said above.`]),
      `People have Cellucid ${version}: keep what it uses, or raise the viewer protocol's number, and the page waits for the next release.`,
    ],
  };
}

/** The environment a released package runs in: nothing of the checkouts beside it is on Python's path. */
function apart(env = process.env) {
  const { PYTHONPATH: _checkouts, PYTHONHOME: _home, ...own } = env;
  return own;
}

/** Run `command`; its stdout, line by line, to `line`. Rejects unless it ends with one of `ends`. */
function run(command, args, { line = text => console.log(text), env = apart(), ends = [0] } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
    createInterface({ input: child.stdout }).on('line', line);
    child.once('error', reject);
    child.once('close', (code, signal) => (ends.includes(code) ? resolve(code) : reject(new Error(`${path.basename(command)} ended with ${signal ?? `exit ${code}`}`))));
  });
}

/** The release `version` in an environment made in `folder`. */
async function installIn(folder, version) {
  const environment = path.join(folder, 'environment');
  const python = process.platform === 'win32' ? path.join(environment, 'Scripts', 'python.exe') : path.join(environment, 'bin', 'python');
  await run(process.env.CELLUCID_PYTHON ?? 'python3', ['-m', 'venv', environment]);
  await run(python, ['-m', 'pip', 'install', '--quiet', '--no-input', '--disable-pip-version-check', `cellucid==${version}`]);
  let catalog = '';
  await run(python, ['-c', "import importlib.util, pathlib; print(pathlib.Path(importlib.util.find_spec('cellucid').origin).with_name('action_catalog.json'))"], { line: text => { catalog = text; } });
  return {
    catalog: JSON.parse(readFileSync(catalog, 'utf8')),
    async walk(site) {
      const { chromium } = await import('playwright');
      const browser = await chromium.launch(browserLaunchOptions('chromium', { softwareGl: true }));
      const pages = [];
      try {
        const code = await run(python, [WALK, site], {
          // The browser `cellucid mcp --headless` starts by itself is the same one.
          env: { ...apart(), CELLUCID_BROWSER: chromium.executablePath() },
          ends: [0, 1],
          line(text) {
            if (!text.startsWith('{"open"')) return console.log(text);
            pages.push(browser.newPage().then(page => {
              page.on('pageerror', error => console.log(`the page: ${error.message}`));
              return page.goto(JSON.parse(text).open);
            }).catch(error => console.log(`the page did not open: ${error.message}`)));
          },
        });
        await Promise.all(pages);
        return code === 0;
      } finally {
        await browser.close();
      }
    },
  };
}

if (wasStarted(import.meta)) {
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-released-'));
  try {
    const { code, said } = await checkReleasedPackage({
      site: path.resolve(process.argv[2] ?? ROOT),
      read: url => readJson(url, { fetch, pause: attempt => new Promise(resolve => { setTimeout(resolve, attempt * 10_000); }) }),
      install: version => installIn(folder, version),
    });
    for (const line of said) console.log(line);
    process.exitCode = code;
  } finally {
    removeScratch(folder);
  }
}
