/**
 * What passes on Linux and fails on Windows or macOS is refused here, before
 * a push: `npm test` runs on all three, and a mistake only the other two show
 * costs a red run and a day.
 *
 * Two ways. A form that can be told from the source is refused with what to
 * write instead (`FORMS`); so is a tracked file no checkout there could hold.
 * What only running shows, `npm run test:elsewhere -- <windows|macos>` finds:
 * the contract suite with the other system standing before the repository's
 * modules (`scripts/other-system-preload.cjs`), which each kind of mistake is
 * planted under below. A command line too long for Windows is refused by the
 * one way a test runs a child (`helpers/sync-child.mjs`).
 */
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { FIXTURE_GENERATORS } from '../scripts/fixture-generators.mjs';
import { LONGEST_COMMAND_LINE } from '../scripts/lib/command-line.cjs';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { lineAt, withoutComments } from './helpers/refusal-phrase-checks.mjs';
import { REPOSITORY_ROOT, repositoryPath, sourceFiles } from './helpers/source-files.mjs';
import { runChild } from './helpers/sync-child.mjs';

/** The forms that work on this system and not on every other, and what to write instead. */
const FORMS = [
  {
    // `/D:/a/…` on Windows, which `path.join()` and `path.resolve()` make `D:\D:\a\…`.
    finds: /import\.meta\.url\)+\.pathname|path\.(?:join|resolve)\(\s*new URL\([^)]*\)\.pathname/g,
    instead: 'fileURLToPath(): the pathname of a file address is no path on Windows',
    like: ['path.dirname(new URL(import.meta.url).pathname)'],
  },
  {
    // `a\b` on Windows, which meets no list, pattern or key that says `a/b`.
    finds: /(?<![\w$])path\.relative\(|\bimport\b[^;'\"]*\{[^}]*\brelative\b[^}]*\}\s*from\s*'(?:node:)?path'/g,
    instead: "relativePath(folder, file) of scripts/lib/relative-path.mjs: path.relative() separates with '\\' on Windows",
    like: ['path.relative(ROOT, file)', "import { join, relative } from 'node:path';", "import path, { relative } from 'node:path';"],
    home: 'scripts/lib/relative-path.mjs',
  },
  {
    finds: /\bprocess\.gete?[ug]id\(/g,
    instead: 'process.getuid?.(): Windows has no user ids',
    like: ['process.getuid()'],
  },
  {
    // A port named here is another program's on some machine, or one the system keeps for itself.
    finds: /\.listen\(\s*[1-9]\d*\b/g,
    instead: 'listen(0, …) and ask address().port: a port named here may be taken',
    like: ['server.listen(8080)'],
    folders: ['tests'],
  },
  {
    // Windows gives any port from the first it is set to, and a browser refuses some of them whoever listens there.
    finds: /\.listen\(\s*(?:0\b|\{\s*port:\s*0\b)/g,
    instead: 'listenForBrowsers(server) of tests/browser/helpers/free-port.mjs: a browser refuses some of the ports Windows gives',
    like: ["server.listen(0, '127.0.0.1', resolve)", "server.once('error', reject).listen(0);", "server.listen({ port: 0, host })"],
    folders: ['tests/browser'],
    home: 'tests/browser/helpers/free-port.mjs',
  },
  {
    // Firefox collects a worker that nothing but its own handler refers to while it waits for storage: no answer ever comes.
    finds: /(?<!\b(?:window|self)\.\w+ = )\bnew Worker\(/g,
    instead: 'window.__name = new Worker(…): one that only its own handler refers to is collected in Firefox before it answers',
    like: ['const worker = new Worker(url);', 'workers.push(new Worker(url));'],
    folders: ['tests/browser'],
  },
  {
    // "ch" comes after "h" in Czech, and the small letter of "I" is not "i" in Turkish.
    finds: /\.localeCompare\((?:[^(),]|\((?:[^()]|\([^()]*\))*\))*\)|\bIntl\.Collator\(\s*(?:\)|undefined|\[\s*\])|\.toLocale(?:Lower|Upper)Case\(\s*\)/g,
    instead: "localeCompare(other, 'en'), Intl.Collator('en', …) or toLowerCase(): with no language named, a computer's own decides",
    like: ['a.localeCompare(b)', 'String(a[0]).localeCompare(String(b[0]))', 'new Intl.Collator()', 'new Intl.Collator(undefined, { numeric: true })', 'name.toLocaleLowerCase()'],
    folders: ['assets/js', 'tests', 'scripts', 'relay'],
  },
];

const isModule = name => /\.[cm]?js$/.test(name);

/** `<file>:<line>` of each place the modules of `folders` that `form.finds` has, comments aside. */
function placesOf(form, folders) {
  return folders.flatMap(folder => sourceFiles(folder, { keep: isModule, enter: name => name !== 'node_modules' && name !== 'fixtures' }).flatMap(file => {
    const name = `${folder}/${file.relative}`;
    const text = readFileSync(file.path, 'utf8');
    if (name === form.home || name === relativePath(REPOSITORY_ROOT, import.meta.filename) || text.search(form.finds) < 0) return [];
    const code = withoutComments(text);
    return [...code.matchAll(form.finds)].map(found => `${name}:${lineAt(code, found.index)}`);
  }));
}

test('nothing is written in a form that only some systems take, or that each language answers in its own way', () => {
  for (const form of FORMS) {
    for (const line of form.like) assert.notEqual(line.search(form.finds), -1, `${line} is found`);
    assert.deepEqual(placesOf(form, form.folders ?? ['tests', 'scripts', 'relay']), [], `write ${form.instead}`);
  }
});

/** A name a module gives a file address, or a function that answers with one: `const FILE = new URL(…, import.meta.url)`. */
const NAMES_A_FILE_ADDRESS = /(?:const|let|function)\s+(\w+)\s*(?:=\s*(?:(?:\([^)]*\)|\w+)\s*=>\s*)?|\([^)]*\)\s*\{\s*return\s+)new URL\([^;]*?\bimport\.meta\.url\)/g;

/** The names of `modules` (`{name, text}`) cut to a path, each as `<file>:<line>`: a module's own names, and those it imports by name. */
function addressesCutToPaths(modules) {
  const own = new Map(modules.map(({ name, text }) => [name, [...text.matchAll(NAMES_A_FILE_ADDRESS)].map(([, given]) => given)]));
  const everywhere = new Set([...own.values()].flat());
  return modules.flatMap(({ name, text }) => {
    if (!text.includes('.pathname')) return [];
    const imported = [...text.matchAll(/\bimport\s*\{([^}]*)\}/g)].flatMap(([, names]) => names.match(/\w+/g) ?? []).filter(given => everywhere.has(given));
    return [...new Set([...own.get(name), ...imported])].flatMap(given => {
      const cut = new RegExp(`(?<![\\w$.])${given}(?:\\([^()]*\\))?\\.pathname\\b`, 'g');
      const code = text.search(cut) < 0 ? '' : withoutComments(text);
      return [...code.matchAll(cut)].map(found => `${name}:${lineAt(code, found.index)}`);
    });
  });
}

test('no test or script takes the pathname of a file address by the name it gave it', () => {
  const helper = { name: 'fixtures.mjs', text: 'export const fixture = name => new URL(`./fixtures/${name}`, import.meta.url);' };
  const spec = { name: 'a.spec.mjs', text: "import { fixture } from './fixtures.mjs';\nconst page = new URL(address);\nread(fixture('a.zip').pathname, page.pathname);" };
  assert.deepEqual(addressesCutToPaths([helper, spec]), ['a.spec.mjs:3']);
  const modules = ['tests', 'scripts', 'relay'].flatMap(folder => sourceFiles(folder, { keep: isModule, enter: name => name !== 'node_modules' && name !== 'fixtures' })
    .map(file => ({ name: `${folder}/${file.relative}`, text: readFileSync(file.path, 'utf8') })))
    .filter(({ name, text }) => /\.pathname\b|\bimport\.meta\.url\b/.test(text) && name !== relativePath(REPOSITORY_ROOT, import.meta.filename));
  assert.deepEqual(addressesCutToPaths(modules), [], 'write fileURLToPath(address) for a path, address.href for a name: the pathname of a file address is no path on Windows');
});

/** The path typed for the script, or Node's own answer beside the one helper; `node -e` code parses its argument there. */
const ASKS_BY_ITSELF = { finds: /(?<!JSON\.parse\()\bprocess\.argv\[1\]|\bimport\.meta\.main\b/g, home: 'scripts/lib/started.mjs' };

test('a script started through a link does its work, and none asks by itself whether it was started', () => {
  assert.deepEqual(placesOf(ASKS_BY_ITSELF, ['scripts', 'relay']), [], 'use wasStarted(import.meta) of scripts/lib/started.mjs');
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-started-'));
  try {
    // A junction needs no right of its own on Windows; elsewhere the type is not read.
    symlinkSync(repositoryPath('scripts'), path.join(folder, 'linked'), 'junction');
    const run = runChild(process.execPath, [path.join(folder, 'linked', 'fixture-generators.mjs'), '--list'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout.trimEnd().split('\n').length, FIXTURE_GENERATORS.length, 'it listed every entry');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('the source files are named with \'/\' from their folder, sorted', () => {
  const files = sourceFiles('assets/js/utils');
  assert.ok(files.some(file => file.relative === 'hex-color.js'));
  assert.ok(files.every(file => !file.relative.includes('\\')));
  assert.deepEqual(files.map(file => file.relative), files.map(file => file.relative).sort());
});

/** The folder GitHub's Windows runners check the repository out in, and the longest path Windows opens unasked. */
const CHECKED_OUT_IN = 'D:\\a\\cellucid\\cellucid\\cellucid\\';
const LONGEST_PATH = 259;

/** What keeps a tracked file (`git ls-files --stage`) from being checked out as it is on every system, or null. */
function heldBack(mode, name, seen) {
  const twin = seen.get(name.toLowerCase());
  seen.set(name.toLowerCase(), name);
  if (twin !== undefined) return `is ${twin} where upper and lower case are one name`;
  if (mode === '120000') return 'is a link, which a checkout on Windows writes as a text file';
  if (/[<>:"\\|?*\u0000-\u001f]|[. ](?:\/|$)|(?:^|\/)(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|\/|$)/i.test(name)) return 'has a name Windows does not take';
  return CHECKED_OUT_IN.length + name.length > LONGEST_PATH ? `is over ${LONGEST_PATH} characters long on a Windows runner` : null;
}

test('every tracked file can be checked out on every system, its lines ended alike', () => {
  const seen = new Map();
  assert.equal(heldBack('100644', 'tests/a.mjs', seen), null);
  for (const [mode, name] of [['100644', 'tests/A.mjs'], ['120000', 'link'], ['100644', 'aux.js'], ['100644', 'a:b'], ['100644', `${'n'.repeat(240)}`]]) {
    assert.notEqual(heldBack(mode, name, seen), null, name);
  }
  const listed = runChild('git', ['-C', REPOSITORY_ROOT, 'ls-files', '--stage', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  assert.equal(listed.status, 0, listed.stderr);
  const files = listed.stdout.split('\0').filter(Boolean).map(line => /^(\d+) \S+ \d\t(.*)$/s.exec(line).slice(1));
  assert.ok(files.length > 1000, 'the tree is listed');
  const tree = new Map();
  assert.deepEqual(files.flatMap(([mode, name]) => heldBack(mode, name, tree) ?? []), []);
  assert.match(readFileSync(repositoryPath('.gitattributes'), 'utf8'), /^\* text=auto eol=lf$/m, 'a checkout on Windows ends lines with LF');
});

test('a child whose command line Windows would not start is refused on every system', () => {
  const script = length => ['-e', `//${'x'.repeat(length)}`];
  assert.throws(() => runChild(process.execPath, script(LONGEST_COMMAND_LINE)), { code: 'ENAMETOOLONG' });
  assert.equal(runChild(process.execPath, script(1000)).status, 0);
});

/** A file of a repository that may be checked out beside this one. */
const SIBLING_FILE = repositoryPath('../cellucid-python/README.md');

/**
 * One test for each kind of mistake a stand-in must find: what the test does, and the systems it fails on. It passes on
 * the others whatever machine they are stood in for on: its disk's order of names, its folders' names, its clock and its
 * language are not theirs. `ROOT` is this repository's `tests` folder, by its address, and
 * `SIBLING_FILE` the one above.
 */
const PLANTED = {
  'a name separated as this system does': ['windows', "assert.equal(path.join('js', 'app.js'), 'js/app.js');"],
  'a path given to import()': ['windows', "await import(path.join(here, 'other.mjs'));"],
  'an address cut to a path by hand': ['windows', "assert.equal(decodeURI(new URL(import.meta.url).pathname), fileURLToPath(import.meta.url));"],
  'a root taken for every folder\'s': ['windows', "assert.ok(!path.relative(os.tmpdir(), fileURLToPath(ROOT)).includes(':'));"],
  'a name Windows does not take': ['windows', "writeFileSync(path.join(here, 'a:b'), '');"],
  'a command line over what Windows takes': ['windows', "assert.equal(spawnSync(process.execPath, ['-e', '//' + 'x'.repeat(40_000)]).status, 0);"],
  'a user id': ['windows', "assert.equal(typeof process['getuid'](), 'number');"],
  'a process group': ['windows', "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' }); try { process.kill(-child.pid, 'SIGKILL'); } finally { child.kill('SIGKILL'); }"],
  'two names apart by their case': ['windows macos', "writeFileSync(path.join(here, 'Cells'), ''); writeFileSync(path.join(here, 'cells'), '');"],
  'a folder of Linux alone': ['windows macos', "assert.match(readFileSync('/proc/self/stat', 'utf8'), /^\\d+/);"],
  'more processors than there are': ['windows macos', 'assert.ok(Math.min(os.availableParallelism(), os.cpus().length, navigator.hardwareConcurrency) > 2);'],
  'the temporary folder by its first name': ['windows macos', 'assert.equal(await realpath(os.tmpdir()), os.tmpdir());'],
  'a listing taken in order': ['macos', "const names = []; for await (const entry of await opendir(listed)) names.push(entry.name); assert.deepEqual(names, ['a', 'b', 'c']);"],
  // Where no sibling is checked out beside this repository, no system has one.
  'a sibling repository taken to be there': [existsSync(SIBLING_FILE) ? 'macos' : 'windows macos', 'readFileSync(SIBLING_FILE);'],
  'this machine\'s language': ['macos', "assert.equal((1234).toLocaleString(), '1,234');"],
  'an order taken from this machine\'s language': ['macos', "assert.deepEqual(['h', 'ch', 'd'].sort((a, b) => a.localeCompare(b)), ['ch', 'd', 'h']);"],
  'this machine\'s clock': ['macos', 'assert.equal(new Date(0).getHours(), 0);'],
};

/** The names of the tests that did not pass, of a run's output. */
const failedIn = output => [...output.matchAll(/^not ok \d+ - (.*)$/gm)].map(match => match[1]).sort();

for (const system of ['windows', 'macos']) {
  test(`a run as ${system} finds each kind of mistake only it shows, and passes what holds there`, { skip: process.platform !== 'linux' && 'the other systems are stood in for on Linux' }, () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-elsewhere-planted-'));
    try {
      mkdirSync(path.join(folder, 'listed'));
      // Made out of order, as some disks list them: the stand-in gives its system's order, not this disk's.
      for (const name of ['c', 'a', 'b']) writeFileSync(path.join(folder, 'listed', name), '');
      writeFileSync(path.join(folder, 'other.mjs'), '');
      const helper = name => JSON.stringify(pathToFileURL(repositoryPath(name)).href);
      const planted = path.join(folder, 'planted.test.mjs');
      writeFileSync(planted, [
        `import ${helper('tests/helpers/process-of-its-own.mjs')};`,
        "import assert from 'node:assert/strict';",
        "import { spawn, spawnSync } from 'node:child_process';",
        "import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';",
        "import { opendir, realpath } from 'node:fs/promises';",
        "import os from 'node:os';",
        "import path from 'node:path';",
        "import test from 'node:test';",
        "import { fileURLToPath, pathToFileURL } from 'node:url';",
        `import { relativePath } from ${helper('scripts/lib/relative-path.mjs')};`,
        `import { tooLongForWindows } from ${helper('scripts/lib/command-line.cjs')};`,
        `const ROOT = ${helper('tests')};`,
        `const SIBLING_FILE = ${JSON.stringify(SIBLING_FILE)};`,
        "const listed = fileURLToPath(new URL('listed', import.meta.url));",
        ...Object.entries(PLANTED).map(([name, [, body]]) => `test(${JSON.stringify(name)}, async () => { const here = mkdtempSync(path.join(os.tmpdir(), 'planted-')); writeFileSync(path.join(here, 'other.mjs'), ''); ${body} });`),
        // The same things done as they hold everywhere.
        "test('holds everywhere', async () => {",
        "  const here = mkdtempSync(path.join(os.tmpdir(), 'planted-'));",
        "  const file = path.join(here, 'other.mjs');",
        "  writeFileSync(file, 'export const here = import.meta.url; if (process.argv[2]) console.log(process.argv[2]);');",
        "  assert.equal((await import(pathToFileURL(file).href)).here, pathToFileURL(realpathSync(file)).href);",
        "  assert.equal(relativePath(here, path.join(here, 'js', 'app.js')), 'js/app.js');",
        "  assert.equal(readFileSync(new URL('other.mjs', pathToFileURL(here + path.sep)), 'utf8'), readFileSync(file, 'utf8'));",
        "  assert.equal(import.meta.filename, fileURLToPath(import.meta.url));",
        "  assert.equal(tooLongForWindows(process.execPath, [file, here]), null);",
        "  assert.equal(spawnSync(process.execPath, [file, here], { encoding: 'utf8', cwd: here }).stdout.trimEnd(), here);",
        '});',
        '',
      ].join('\n'));
      const { NODE_TEST_CONTEXT: _part, ...own } = process.env;
      // The clock and the language of GitHub's machines, whatever this one's are: two of the mistakes are to take them for everyone's.
      const env = { ...own, TZ: 'UTC', LC_ALL: 'en_US.UTF-8', CELLUCID_TEST_DURATIONS: path.join(folder, 'durations.json') };
      const run = runChild(process.execPath, [repositoryPath('scripts/run-web-tests-elsewhere.mjs'), system, planted], { encoding: 'utf8', env });
      assert.equal(run.error, undefined);
      const expected = Object.entries(PLANTED).filter(([, [systems]]) => systems.split(' ').includes(system)).map(([name]) => name).sort();
      assert.deepEqual(failedIn(run.stdout), expected, run.stdout + run.stderr);
      assert.equal(run.status, 1);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
