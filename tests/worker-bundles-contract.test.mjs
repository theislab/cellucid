// Worker bundles (scripts/build-worker-bundles.mjs): every worker the app
// starts, and every module a worker imports by URL, ships as one file named by
// its bytes, and the page starts each from that file when it is a deployed
// site. These contracts keep the committed bundles exactly what the sources
// build, keep every worker start going through the generated scripts.js, keep
// a bundle one file, and keep the page out of every worker: a worker has no
// document, so its code names none of the page's globals and none of its
// modules reaches the page's notices.

// esbuild builds the bundles in a child process of its own.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { transformSync } from 'esbuild';
import ts from 'typescript';

import {
  BUNDLE_FILE,
  WORKERS_DIR,
  WORKER_ASSETS,
  WORKER_ENTRIES,
  WORKER_SCRIPTS_PATH,
  buildWorkerBundles,
  staleWorkerFiles,
} from '../scripts/build-worker-bundles.mjs';
import { contentTypeForAssetPath } from '../scripts/generate-web-asset-inventory.mjs';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import * as scripts from '../assets/workers/scripts.js';
import {
  SOURCES_MARK,
  onWorkerScriptFailure,
  startWorker,
  startsFromBundles,
} from '../assets/js/workers/worker-script.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const built = await buildWorkerBundles({ rootDir: ROOT });

async function shippedScripts(directory = join(ROOT, 'assets', 'js')) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await shippedScripts(path));
    else if (entry.name.endsWith('.js')) found.push(relativePath(ROOT, path));
  }
  return found;
}

/** The code of a module with its comments and string contents blanked. */
function codeOf(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
}

/**
 * Globals a page has and a worker does not, or that mean another place in a
 * worker (`location` is the worker script's address, never the page's). A
 * worker that reaches one throws a ReferenceError or reads the wrong
 * address; a worker module may only test for its absence (`typeof`), which
 * is how a module shared with the page knows it runs in a worker. Reaching
 * one as a member of the global object (`globalThis.document`,
 * `self['document']`) is reaching it.
 */
const PAGE_ONLY = [
  'document', 'window', 'location', 'localStorage', 'sessionStorage', 'customElements', 'matchMedia',
  'devicePixelRatio', 'getComputedStyle', 'alert', 'confirm', 'prompt', 'HTMLElement',
];

/** The names a worker's global object goes by. */
const GLOBAL_OBJECTS = ['globalThis', 'self'];

const pageMarker = name => `__cellucid_page_global_${name}__`;

/** The page-only globals `code` references other than in a `typeof`, as `name:line` strings. */
function pageGlobals(code) {
  const define = {};
  for (const name of PAGE_ONLY) {
    define[name] = pageMarker(name);
    for (const object of GLOBAL_OBJECTS) define[`${object}.${name}`] = pageMarker(name);
  }
  const { code: marked } = transformSync(code, { format: 'esm', loader: 'js', logLevel: 'silent', define });
  const found = [];
  marked.split('\n').forEach((line, index) => {
    for (const name of PAGE_ONLY) {
      // A member of the global object is printed as `(0, marker)`: the optional parenthesis keeps `typeof` in front of it.
      for (const match of line.matchAll(new RegExp(`(typeof\\s*(?:\\(0,\\s*)?)?${pageMarker(name)}`, 'g'))) {
        if (match[1] === undefined) found.push(`${name}:${index + 1}`);
      }
      // A computed member of the global object: `globalThis['document']`.
      for (const match of line.matchAll(new RegExp(`(typeof\\s+)?\\b(?:${GLOBAL_OBJECTS.join('|')})\\s*\\[\\s*["'\`]${name}["'\`]\\s*\\]`, 'g'))) {
        if (match[1] === undefined) found.push(`${name}:${index + 1}`);
      }
    }
  });
  return found;
}

/** A URL that names its own scheme, so no base is needed to resolve it. */
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

/**
 * The relative URLs `code` gives to `fetch` or to `new URL` without a base,
 * as `text:line` strings. A worker resolves a relative URL against its own
 * script, never against the page, so the file it names is not found. Only
 * a URL whose start the code states is judged (a string, or a template
 * that opens with text); one wholly computed is the caller's.
 */
function relativeUrls(code) {
  const source = ts.createSourceFile('worker.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = [];
  const named = (node, name) => (
    ts.isIdentifier(node) ? node.text === name
      : ts.isPropertyAccessExpression(node) && node.name.text === name
        && ts.isIdentifier(node.expression) && GLOBAL_OBJECTS.includes(node.expression.text)
  );
  const start = node => {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isTemplateExpression(node)) return node.head.text;
    return null;
  };
  const visit = node => {
    const call = ts.isCallExpression(node) && named(node.expression, 'fetch') && node.arguments.length >= 1;
    const make = ts.isNewExpression(node) && named(node.expression, 'URL') && node.arguments?.length === 1;
    if (call || make) {
      const text = start(node.arguments[0]);
      if (text !== null && text !== '' && !ABSOLUTE_URL.test(text)) {
        found.push(`${text}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** What a `Blob` and a `Response` read themselves whole with; the last two are also the names of other things' own. */
const OWN_READERS = ['arrayBuffer', 'text', 'json', 'formData', 'blob', 'bytes'];

/**
 * Where `code` has a `Blob` or a `Response` read itself, as `name:line`
 * strings: a call of one of `OWN_READERS` without arguments; of `blob` and
 * `bytes`, one whose answer is waited for.
 */
function ownReads(code) {
  const source = ts.createSourceFile('worker.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = [];
  const waitedFor = node => ts.isAwaitExpression(node.parent)
    || (ts.isPropertyAccessExpression(node.parent) && ['then', 'catch', 'finally'].includes(node.parent.name.text));
  const visit = node => {
    if (ts.isCallExpression(node) && node.arguments.length === 0 && ts.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text;
      if (OWN_READERS.includes(name) && ((name !== 'blob' && name !== 'bytes') || waitedFor(node))) {
        found.push(`${name}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * The page's notices and dialogs: the channel every layer publishes to
 * (`utils/notices.js`, which refuses a notice in a realm with no cards), the
 * notification center and the interface's components. The page tells the
 * person; a worker reports to the page.
 */
const PAGE_NOTICES = /^assets\/js\/(?:utils\/notices\.js$|app\/(?:notification-center(?:\.js$|\/)|ui\/components\/))/;

/**
 * Every module of the app each of `sources` reaches, as the type checker
 * resolves them: static and dynamic imports, and the JSDoc `import('…')`
 * types, so a worker's types do not hang on the page's modules either.
 */
function moduleClosures(sources) {
  const config = ts.getParsedCommandLineOfConfigFile(join(ROOT, 'tsconfig.json'), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: diagnostic => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
    },
  });
  // Resolution only: no library files, nothing checked.
  const options = { ...config.options, noLib: true, types: [] };
  const host = ts.createCompilerHost(options);
  const closures = new Map();
  let previous;
  for (const source of sources) {
    const program = ts.createProgram({ rootNames: [join(ROOT, ...source.split('/'))], options, host, oldProgram: previous });
    previous = program;
    closures.set(source, program.getSourceFiles()
      .map(file => relativePath(ROOT, file.fileName))
      .filter(path => path.startsWith('assets/js/')));
  }
  return closures;
}

test('the page-global detector finds what a worker cannot reach and nothing else', () => {
  for (const code of [
    'document.body.append(1);',
    'export const url = new URL("x", window.location.href);',
    'export function f() { return localStorage.getItem("k"); }',
    'export const ratio = typeof window !== "undefined" ? window.devicePixelRatio : 1;',
    // A member of the global object is the global.
    'export const body = globalThis.document.body;',
    'export const store = self.localStorage;',
    'export const ratio = globalThis["devicePixelRatio"];',
    'export const page = self[`window`];',
    'export const guarded = typeof document === "undefined" ? 1 : globalThis.document.title;',
    // The page's address, which a worker's `location` is not.
    'export const here = location.href;',
    'export const origin = self.location.origin;',
  ]) {
    assert.notEqual(pageGlobals(code).length, 0, code);
  }
  for (const code of [
    'export const inWorker = typeof window === "undefined" && typeof self !== "undefined";',
    'export const inWorker = typeof globalThis.document === "undefined" && typeof self.location === "undefined";',
    'export function f(document) { return document.root; }',
    'export function g(location) { return location.href; }',
    'export const parser = { document() { return 1; } }.document();',
    'export const handle = { location: 1 }.location + globalThis.setTimeout.length + self.postMessage.length;',
    '// document.body\nexport const text = "window.location and document";',
  ]) {
    assert.deepEqual(pageGlobals(code), [], code);
  }
});

test('the relative-URL detector finds a URL a worker would resolve against its own script and nothing else', () => {
  for (const code of [
    'export const reply = fetch("data/genes.json");',
    'export const reply = fetch("./genes.json", { cache: "no-store" });',
    'export const reply = globalThis.fetch(`/assets/genes.json`);',
    'export const reply = self.fetch(`genes/${name}.json`);',
    'export const url = new URL("../glb/model.glb");',
    'export const url = new URL(`/model.glb`);',
  ]) {
    assert.notEqual(relativeUrls(code).length, 0, code);
  }
  for (const code of [
    'export const reply = fetch("https://example.org/genes.json");',
    'export const reply = fetch("blob:https://example.org/1");',
    'export const reply = fetch(`https://example.org/${name}.json`);',
    'export const reply = fetch(url);',
    'export const url = new URL("../model.glb", import.meta.url);',
    'export const url = new URL("/model.glb", "https://example.org/");',
    'export const url = new URL("https://example.org/model.glb");',
    'export const url = new URL(text);',
    'export const reply = other.fetch("data/genes.json");',
    '// fetch("data/genes.json")\nexport const text = "fetch(\'data/genes.json\')";',
  ]) {
    assert.deepEqual(relativeUrls(code), [], code);
  }
});

test('the detector of a file or a body that reads itself finds those and nothing else', () => {
  for (const code of [
    'export const bytes = async blob => new Uint8Array(await blob.arrayBuffer());',
    'export const read = blob => blob.slice(0, 4).arrayBuffer();',
    'export const said = async response => response.text();',
    'export const said = async response => (await fetch(response.url)).json();',
    'export const size = async response => (await response.blob()).size;',
    'export const bytes = response => response.bytes().then(all => all.length);',
  ]) {
    assert.notEqual(ownReads(code).length, 0, code);
  }
  for (const code of [
    'export const bytes = async reader => await reader.bytes(8);',
    'export const held = entry => entry.bytes();',
    'export const file = writer => writer.blob();',
    'export const said = field => field.text;',
    '// blob.arrayBuffer()\nexport const text = "blob.arrayBuffer()";',
  ]) {
    assert.deepEqual(ownReads(code), [], code);
  }
});

// In Firefox a file or a body that reads itself in a worker waits for the page's thread; `whole-bytes.js` reads both without it.
test('a worker reads whole files and bodies only as formats/io/whole-bytes.js does, never through the page\'s thread', () => {
  const modules = new Set(built.bundles.flatMap(({ inputs }) => inputs));
  modules.delete('assets/js/formats/io/whole-bytes.js');
  const found = [...modules].flatMap(module => ownReads(readFileSync(join(ROOT, ...module.split('/')), 'utf8')).map(where => `${module} ${where}`));
  assert.deepEqual(found, []);
});

test('the code a worker runs names no global only a page has', () => {
  for (const { source, path } of built.bundles) {
    assert.deepEqual(pageGlobals(built.files.get(path).toString('utf8')), [], `${source} (${path})`);
  }
});

test('the code a worker runs gives no relative URL to fetch or to new URL without a base', () => {
  for (const { source, path } of built.bundles) {
    assert.deepEqual(relativeUrls(built.files.get(path).toString('utf8')), [], `${source} (${path})`);
  }
});

test('no worker reaches the page\'s notices or dialogs, not even for a type', () => {
  const PAGE_ENTRY = 'assets/js/app/main.js';
  const closures = moduleClosures([...WORKER_ENTRIES.map(({ source }) => source), PAGE_ENTRY]);
  // What the check rests on: the page's own entry does reach them.
  assert.ok(closures.get(PAGE_ENTRY).some(path => PAGE_NOTICES.test(path)), 'the page reaches its notices');
  closures.delete(PAGE_ENTRY);
  for (const [source, modules] of closures) {
    assert.ok(modules.includes(source), `${source} is resolved`);
    assert.deepEqual(modules.filter(path => PAGE_NOTICES.test(path)), [], `${source} reaches the page's notices`);
  }
});

test('the committed worker bundles are exactly what the worker sources build', async () => {
  assert.deepEqual(
    await staleWorkerFiles({ rootDir: ROOT, built }),
    [],
    'regenerate with `node scripts/generate-web-asset-inventory.mjs`.'
  );
});

test('a bundle is named by its bytes and holds every module of its worker', async () => {
  assert.equal(built.bundles.length, WORKER_ENTRIES.length);
  for (const { source, path, inputs } of built.bundles) {
    const file = posix.basename(path);
    const match = BUNDLE_FILE.exec(file);
    assert.ok(match, `${path} is not a bundle name`);
    assert.equal(match[1], posix.basename(source, '.js'));
    assert.ok(inputs.includes(source));
    // A worker (not a module a decode worker runs a task of) holds the lock by which its starter hears it end (`startWorker`).
    if (source.endsWith('-worker.js')) assert.ok(inputs.includes('assets/js/workers/worker-script.js'), `${source} holds its lock`);
    const code = built.files.get(path).toString('utf8');
    // One file: no import or re-export of another module is left in it.
    const { statements } = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
    assert.ok(!statements.some(ts.isImportDeclaration), `${path} imports a module`);
    assert.ok(!statements.some(statement => ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined), `${path} re-exports a module`);
    // One character wider than a byte and WebKit holds, copies and reads the whole script at two bytes a character.
    assert.doesNotMatch(code, /[^\x00-\x7f]/, `${path} is ASCII`);
    assert.ok(code.endsWith(`\n//# sourceMappingURL=${file}.map\n`), `${path} names its source map`);
  }
});

test('a class or function has in a bundle the name its source gives it, which messages print', () => {
  /** The names a message can print of `code`: its classes' and its functions'. */
  const namesIn = code => {
    const names = new Set();
    const visit = node => {
      if ((ts.isClassLike(node) || ts.isFunctionDeclaration(node)) && node.name !== undefined) names.add(node.name.text);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile('module.js', code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS));
    return names;
  };
  for (const { path, inputs } of built.bundles) {
    const given = new Set(inputs.filter(input => input !== WORKER_SCRIPTS_PATH).flatMap(input => [...namesIn(readFileSync(join(ROOT, ...input.split('/')), 'utf8'))]));
    // Bundling alone numbers the later of two modules' functions of one name (`name2`), and marks a class that names
    // itself (`_Name`).
    const named = [...namesIn(built.files.get(path).toString('utf8'))];
    assert.deepEqual(named.filter(name => ![name, name.replace(/\d+$/, ''), name.replace(/^_/, '')].some(one => given.has(one))), [], path);
  }
});

test('a bundle source map maps back to the shipped sources', async () => {
  for (const { path, inputs } of built.bundles) {
    const map = JSON.parse(built.files.get(`${path}.map`).toString('utf8'));
    assert.equal(map.version, 3);
    assert.equal(map.sourcesContent, undefined, 'the sources are served beside it');
    const sources = map.sources.map(source => posix.normalize(posix.join(WORKERS_DIR, source)));
    // Every module whose code the bundle holds (re-exporting index modules
    // and modules of which nothing is used contribute none).
    assert.ok(sources.length > 0);
    for (const source of sources) assert.ok(inputs.includes(source), `${path} maps to ${source}`);
    for (const source of sources) {
      assert.ok((await readFile(join(ROOT, ...source.split('/')))).length > 0, source);
    }
  }
});

test('every worker is started, and every worker module named, through the generated scripts.js', async () => {
  const names = new Set(WORKER_ENTRIES.map(({ name }) => `${name}Script`));
  assert.deepEqual(Object.keys(scripts).sort(), [...names, ...WORKER_ASSETS.map(({ name }) => name)].sort());
  const used = new Set();
  for (const path of await shippedScripts()) {
    // The one place a worker is constructed.
    if (path === 'assets/js/workers/worker-script.js') continue;
    const code = codeOf(await readFile(join(ROOT, ...path.split('/')), 'utf8'));
    assert.doesNotMatch(
      code,
      /\bnew\s+(?:globalThis\.|window\.|self\.)?(?:Shared)?Worker\s*\(/,
      `${path} starts a worker itself: use startWorker(<entry>Script(), …) from workers/`
    );
    assert.doesNotMatch(
      code,
      /\bimport\.meta\.url\b/,
      `${path} names a file by import.meta.url, which in a worker bundle names the bundle`
    );
    for (const [, name] of code.matchAll(/\b(\w+Script)\s*\(\s*\)/g)) {
      if (names.has(name)) used.add(name);
    }
    for (const call of code.matchAll(/\bstartWorker\s*\(/g)) {
      const argument = code.slice(call.index + call[0].length, call.index + call[0].length + 80);
      assert.match(argument, /^\s*\w+Script\(\s*\)\s*[,)]/, `${path} starts a worker from ${argument}`);
    }
  }
  assert.deepEqual([...used].sort(), [...names].sort(), 'every entry is started or imported somewhere');
});

test('workers start the way their page\'s code was loaded: from their sources on a page its working tree\'s server marked as its own, from their bundles on any other', () => {
  // The page names its workers through `assets/workers/scripts.js` at its own address, whichever way it runs.
  const scriptsAddress = origin => `${origin}/assets/workers/scripts.js?v=0123456789ab`;
  const page = (origin, mark) => ({
    location: { origin },
    document: {
      querySelector: selector => (mark !== undefined && selector === `meta[name="${SOURCES_MARK}"]`
        ? { getAttribute: name => (name === 'content' ? mark : null) }
        : null),
    },
  });
  const local = 'http://127.0.0.1:4173';
  assert.equal(startsFromBundles(scriptsAddress(local), page(local, local)), false, 'the working tree\'s page');
  for (const [origin, mark] of [
    ['https://app.cellucid.com', undefined],
    ['http://deployed.localhost:4173', undefined],
    // A package's viewer, and its copy of a working tree's page (its web cache filled from that server).
    ['http://127.0.0.1:8765', undefined],
    ['http://127.0.0.1:8765', local],
    ['http://127.0.0.1:8765', ''],
  ]) {
    assert.equal(startsFromBundles(scriptsAddress(origin), page(origin, mark)), true, `${origin}, marked ${mark}`);
  }
  // A worker starts the workers it names the way it was started: one started from its bundle names them through
  // the copy of scripts.js in that bundle, one started from its source through scripts.js itself.
  assert.equal(startsFromBundles('http://127.0.0.1:8765/assets/workers/pool-worker.0123456789ab.js', {}), true);
  assert.equal(startsFromBundles(`${local}/assets/workers/scripts.js`, {}), false);
  // Node has no page: its tests run the sources.
  for (const [name, script] of Object.entries(scripts)) {
    const entry = WORKER_ENTRIES.find(candidate => `${candidate.name}Script` === name);
    if (entry === undefined) continue;
    assert.equal(fileURLToPath(script()), join(ROOT, ...entry.source.split('/')));
  }
  const text = built.files.get(WORKER_SCRIPTS_PATH).toString('utf8');
  for (const { name, path } of built.bundles) {
    assert.match(text, new RegExp(`${name}Script = .*'\\./${posix.basename(path).replace(/\./g, '\\.')}'\\);`));
  }
});

test('a file a worker loads by URL is named at the version of its bytes, the same anywhere', async () => {
  const { createHash } = await import('node:crypto');
  for (const { name, path } of WORKER_ASSETS) {
    const version = createHash('sha256').update(await readFile(join(ROOT, ...path.split('/')))).digest('hex').slice(0, 12);
    const url = scripts[name]();
    assert.equal(fileURLToPath(url), join(ROOT, ...path.split('/')), name);
    assert.equal(url.search, `?v=${version}`, name);
    // Every worker bundle names it at that version too, so a deploy never pairs one build's code with another's file.
    const text = built.files.get(WORKER_SCRIPTS_PATH).toString('utf8');
    assert.match(text, new RegExp(`export const ${name} = \\(\\) => new URL\\('\\.\\./${path.slice('assets/'.length).replace(/\./g, '\\.')}\\?v=${version}', import\\.meta\\.url\\);`));
  }
});

test('a worker whose script fails to load is reported to whoever listens', () => {
  const previous = globalThis.Worker;
  class FailingWorker extends EventTarget {
    constructor(script, options) {
      super();
      this.script = script;
      this.options = options;
    }

    terminate() {}
  }
  globalThis.Worker = FailingWorker;
  const heard = [];
  const stop = onWorkerScriptFailure(event => heard.push(event.type));
  try {
    const worker = startWorker(scripts.decodeWorkerScript(), { type: 'module', name: 'cellucid-decode' });
    assert.deepEqual(worker.options, { type: 'module', name: 'cellucid-decode' });
    worker.dispatchEvent(new Event('error'));
    assert.deepEqual(heard, ['error']);
    stop();
    worker.dispatchEvent(new Event('error'));
    assert.deepEqual(heard, ['error']);
  } finally {
    stop();
    if (previous === undefined) delete globalThis.Worker;
    else globalThis.Worker = previous;
  }
});

test('the bundles live apart from the sources, in a folder of nothing but what the generator writes', async () => {
  // The one rule that keeps generated code out of every source contract:
  // those read assets/js/ (and assets/css/), and nothing generated is there.
  assert.ok(!WORKERS_DIR.startsWith('assets/js/') && !WORKERS_DIR.startsWith('assets/css/'));
  for (const path of await shippedScripts()) {
    assert.doesNotMatch(posix.basename(path), BUNDLE_FILE, `${path} is a generated bundle inside the sources`);
  }
  assert.ok(!(await shippedScripts()).includes('assets/js/workers/scripts.js'));
  assert.deepEqual(
    (await readdir(join(ROOT, ...WORKERS_DIR.split('/')))).map(name => `${WORKERS_DIR}/${name}`).sort(),
    [...built.files.keys()].sort()
  );
});

test('the inventory ships every bundle and source map with its content type', async () => {
  const inventory = JSON.parse(await readFile(join(ROOT, 'cellucid-web-assets.json'), 'utf8'));
  const listed = new Map(inventory.assets.map(asset => [asset.path, asset.content_type]));
  for (const path of built.files.keys()) {
    assert.equal(listed.get(path), contentTypeForAssetPath(path), path);
  }
  assert.equal(contentTypeForAssetPath('assets/workers/decode-worker.0123456789ab.js.map'), 'application/json; charset=utf-8');
  for (const path of listed.keys()) {
    if (path.startsWith(`${WORKERS_DIR}/`)) {
      assert.ok(built.files.has(path), `${path} is listed but no entry builds it`);
    }
  }
});
