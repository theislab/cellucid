/**
 * Startup never stops silently before the application runs, and holds no
 * code the first view does not need.
 *
 * Every startup failure surface lives inside the module graph rooted at
 * `main.js`; before it runs, only the code-load watch
 * (`assets/js/app/ui/core/code-load-watch.js`) can say anything. The page's
 * boot script (index.html, CELLUCID_PAGE_BOOT) imports the graph's entry once
 * the document is parsed and hands the watch a failure to download, parse,
 * link or run it (`cellucid-code-load-failed`). That rests on what this file
 * pins:
 *
 * - No module of the application awaits at its top level. A top-level
 *   `await` that never settles (a storage, lock or file-system promise a
 *   browser leaves pending) holds every module that imports it, `main.js`
 *   included, and the import of the entry never settles either: no error for
 *   the watch to see, and the page says "Starting Cellucid" forever. A lazily
 *   imported module would hang its feature the same way. Asynchronous starts
 *   belong in functions whose caller owns their failure and deadline
 *   (`app/startup-phase.js`).
 * - The watch is a classic script in the head, which runs before the boot
 *   script imports anything; the boot script reports every failure of the
 *   import to it.
 * - `main.js` marks `data-code-started` in the task its graph ran in: the
 *   page shows it in tests/browser/page-bundle.spec.mjs and
 *   tests/browser/style-gate.spec.mjs.
 * - What computes, and what draws a computed result, is loaded once the first
 *   view stands (`main.js` `loadAnalysis`, `loadComputeEngine`) or once it is
 *   asked for: one static import of it from a module of the start would put all
 *   of it back before every first view. So nothing the app asks for on demand
 *   is in the start, and the start is at most a share of the app's code.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { build, transformSync } from 'esbuild';

import './helpers/process-of-its-own.mjs';

import { relativePath } from '../scripts/lib/relative-path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function scripts(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const location = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...scripts(location));
    else if (/\.m?js$/.test(entry.name)) found.push(location);
  }
  return found;
}

/** The top-level await esbuild finds in `source` (it cannot write one as CommonJS), or null. */
function topLevelAwait(source, file) {
  try {
    transformSync(source, { format: 'cjs', loader: 'js', logLevel: 'silent', sourcefile: file });
    return null;
  } catch (error) {
    const found = (error.errors ?? []).find(item => /top-level await/i.test(item.text));
    if (found === undefined) throw error;
    return `${relativePath(ROOT, file)}:${found.location?.line ?? '?'}`;
  }
}

test('the detector finds every form of top-level await and nothing else', () => {
  for (const source of [
    'await 1;',
    'for await (const item of items) {}',
    'if (ready) { await settle(); }',
    'export const root = await navigator.storage.getDirectory();',
  ]) {
    assert.notEqual(topLevelAwait(source, 'probe.js'), null, source);
  }
  for (const source of [
    'async function open() { await 1; }',
    'export const start = async () => { for await (const item of items) {} };',
    'export const url = import.meta.url;',
  ]) {
    assert.equal(topLevelAwait(source, 'probe.js'), null, source);
  }
});

test('no module of the application awaits at its top level', () => {
  const files = scripts(path.join(ROOT, 'assets', 'js'));
  assert.ok(files.length > 100, 'the application sources are found');
  const found = files
    .map(file => topLevelAwait(readFileSync(file, 'utf8'), file))
    .filter(location => location !== null);
  assert.deepEqual(found, [], 'a top-level await can hold the module graph without an error');
});

/**
 * What is loaded beside the start: the analyses with their actions and operations, Compute's forms, what draws its
 * diagnostics, and its engine with every kernel and program (`hvg-flavors.js` is a table the forms read, no program).
 */
const BESIDE_THE_START = [
  /app\/analysis\/(comparison-module|actions)\.js$/, /app\/analysis\/operations\/(compute-manager|operation-handlers)\.js$/,
  /app\/compute\/ui\/(family-row|install|carry-over)\.js$/, /app\/compute\/(diagnostics|order-statistics)\.js$/,
  /app\/compute\/(engine|resolve|price|run|chain|search)\.js$/, /app\/compute\/kernels\/(?!facts\/)/, /numerics\/programs\/(?!hvg-flavors\.js$)/, /app\/worker-pool\/kernel-run\.js$/,
];

/**
 * The most of the app's code the start may hold, by the bytes of its sources. What a first view does not show comes
 * after it; a start over this share holds something that does not belong to it.
 */
const START_SHARE = 0.71;

/** The page's module graph, and the start: each module the entry imports before it runs, with the module that brought it. */
async function pageGraph() {
  const entry = 'assets/js/app/main.js';
  const { metafile: { inputs } } = await build({ absWorkingDir: ROOT, entryPoints: [entry], bundle: true, splitting: true, format: 'esm', outdir: 'start', write: false, metafile: true, logLevel: 'silent' });
  const start = new Map([[entry, null]]);
  for (const [file] of start) {
    for (const { path: to, kind } of inputs[file].imports) if (kind === 'import-statement' && to in inputs && !start.has(to)) start.set(to, file);
  }
  return { inputs, start };
}

test('the page starts without the code of the analyses and of what computes, or any part it asks for later', async () => {
  const { inputs, start } = await pageGraph();
  for (const later of BESIDE_THE_START) assert.ok(Object.keys(inputs).some(file => later.test(file)), `${later} names a module of the app`);
  const early = [...start].filter(([file]) => BESIDE_THE_START.some(later => later.test(file))).map(([file, by]) => `${file} (imported by ${by})`);
  assert.deepEqual(early, [], 'each of these is loaded beside the start; what the start needs of it stands in a module of its own');
  const askedFor = Object.entries(inputs).flatMap(([by, { imports }]) => imports
    .filter(({ kind, path: part }) => kind === 'dynamic-import' && start.has(part))
    .map(({ path: part }) => `${part} (asked for by ${by}, imported by ${start.get(part)})`));
  assert.deepEqual(askedFor, [], 'each of these is asked for on demand and held by the start: the start loads it for every page');
  const bytesOf = files => files.reduce((sum, file) => sum + inputs[file].bytes, 0);
  const share = bytesOf([...start.keys()]) / bytesOf(Object.keys(inputs));
  assert.ok(share <= START_SHARE, `the start holds ${start.size} modules, ${(100 * share).toFixed(1)} % of the app's code, over ${100 * START_SHARE} %`);
});
