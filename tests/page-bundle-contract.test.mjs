// The page bundle (scripts/build-page-bundle.mjs): the app's module graph,
// built into a few files named by their content, which a deployed page runs
// (index.html, CELLUCID_PAGE_BOOT). These contracts keep the committed bundle
// exactly what the sources build, keep the boot script naming its entry and
// every file it imports at startup, keep every module that reads its own
// address out of the bundle, and keep the bundle apart from the sources.

// esbuild builds the bundle in a child process of its own.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  PAGE_BUNDLE_FILE,
  PAGE_DIR,
  PAGE_ENTRY,
  PAGE_EXTERNALS,
  buildPageBundle,
  externalImports,
  stalePageFiles,
  startCuts,
} from '../scripts/build-page-bundle.mjs';
import { contentTypeForAssetPath, renderPageBoot } from '../scripts/generate-web-asset-inventory.mjs';
import { createHash } from 'node:crypto';
import { parsePage } from './helpers/parsed-page.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const built = await buildPageBundle({ rootDir: ROOT });
const INDEX = parsePage(await readFile(join(ROOT, 'index.html'), 'utf8'));
const version = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 12);

test('the committed page bundle is exactly what the page sources build', async () => {
  assert.deepEqual(
    await stalePageFiles({ rootDir: ROOT, built }),
    [],
    'regenerate with `node scripts/generate-web-asset-inventory.mjs`.'
  );
});

test('the boot script names the bundle entry and every file it imports at startup', async () => {
  const boot = INDEX.querySelector('script#cellucid-page-boot')?.textContent;
  const codeCache = version(await readFile(join(ROOT, 'service-worker.js')));
  assert.equal(boot, renderPageBoot({ ...built, codeCache }), 'regenerate with `node scripts/generate-web-asset-inventory.mjs`.');
  assert.ok(built.entry.startsWith(`${PAGE_DIR}/main.`));
  // Every file the entry imports statically, through any other, is preloaded;
  // none it imports on demand is.
  const code = path => built.files.get(path).toString('utf8');
  const staticImports = path => [...code(path).matchAll(/(?:^|[;}])import\s*(?:[\w$*{][^"']*?from\s*)?"\.\/([^"]+)"/g)]
    .map(match => `${PAGE_DIR}/${match[1]}`);
  const reached = new Set();
  const pending = [built.entry];
  while (pending.length > 0) {
    for (const imported of staticImports(pending.pop())) {
      if (!reached.has(imported)) {
        reached.add(imported);
        pending.push(imported);
      }
    }
  }
  assert.deepEqual([...reached].sort(), built.preload);
  const start = [built.entry, ...built.preload];
  const onDemand = start.flatMap(path => [...code(path).matchAll(/import\("\.\/([^"]+)"\)/g)].map(match => `${PAGE_DIR}/${match[1]}`));
  assert.ok(onDemand.length > 0, 'the start imports parts on demand');
  for (const path of onDemand) assert.ok(built.files.has(path) && !start.includes(path), path);
});

test('the start is a few files, none of which holds a large part of it', () => {
  // Every file is one more answer, compile and link before the first view, and a file is compiled by one thread: the
  // build divides the start (`startCuts`) however many parts share its modules.
  const sizes = [built.entry, ...built.preload].map(path => built.files.get(path).length);
  const whole = sizes.reduce((sum, size) => sum + size, 0);
  assert.ok(sizes.length <= 24, `the start is ${sizes.length} files`);
  assert.ok(Math.max(...sizes) <= whole / 3, `the largest file of the start holds ${Math.max(...sizes)} of its ${whole} bytes`);
  // Nothing is written that no page asks for: every file is the start's or reached from it on demand.
  const code = path => built.files.get(path).toString('utf8');
  const asked = new Set([built.entry]);
  for (const path of asked) for (const [, name] of code(path).matchAll(/"\.\/([\w.-]+\.js)"/g)) if (built.files.has(`${PAGE_DIR}/${name}`)) asked.add(`${PAGE_DIR}/${name}`);
  assert.deepEqual([...built.files.keys()].filter(path => path.endsWith('.js') && !asked.has(path)), []);
});

test('a start is divided where that leaves it cheapest, and alike whatever order its modules are given in', () => {
  // An entry over two modules of one size and one they share. Cut at one of the two and at the shared one, each stands in
  // a file of its own and the entry goes with the other; cut at both, the entry's few bytes would be a fourth file.
  const graph = names => ({
    inputs: Object.fromEntries(names.map(name => [name, {
      imports: ({ [PAGE_ENTRY]: ['a.js', 'b.js'], 'a.js': ['shared.js'], 'b.js': ['shared.js', 'small.js'] }[name] ?? [])
        .map(path => ({ path, kind: 'import-statement' })),
    }])),
    outputs: { 'page.js': { inputs: { [PAGE_ENTRY]: { bytesInOutput: 10 }, 'a.js': { bytesInOutput: 1_000_000 }, 'b.js': { bytesInOutput: 1_000_000 }, 'shared.js': { bytesInOutput: 900_000 }, 'small.js': { bytesInOutput: 100 } } } },
  });
  const names = [PAGE_ENTRY, 'a.js', 'b.js', 'shared.js', 'small.js'];
  const cuts = startCuts(/** @type {any} */ (graph(names)));
  assert.deepEqual(cuts, ['a.js', 'shared.js']);
  assert.deepEqual(startCuts(/** @type {any} */ (graph([...names].reverse()))), cuts);
  // One module alone cannot be divided.
  assert.deepEqual(startCuts(/** @type {any} */ ({ inputs: { [PAGE_ENTRY]: { imports: [] } }, outputs: {} })), []);
});

test('a bundle file is named by its content and maps back to the shipped sources', async () => {
  for (const [path, bytes] of built.files) {
    assert.equal(posix.dirname(path), PAGE_DIR);
    assert.match(posix.basename(path), PAGE_BUNDLE_FILE, path);
    if (path.endsWith('.map')) {
      const map = JSON.parse(bytes.toString('utf8'));
      assert.equal(map.version, 3);
      assert.equal(map.sourcesContent, undefined, 'the sources are served beside it');
      for (const source of map.sources) {
        const shipped = posix.normalize(posix.join(PAGE_DIR, source));
        assert.ok(built.inputs.includes(shipped), `${path} maps to ${shipped}`);
      }
    } else {
      // A file of nothing but re-exports maps nothing, and names no map.
      const named = /\/\/# sourceMappingURL=(\S+)\n$/.exec(bytes.toString('utf8'))?.[1];
      if (named !== undefined) assert.equal(named, `${posix.basename(path)}.map`, path);
      assert.ok(built.files.has(`${path}.map`), `${path} has its source map`);
    }
  }
  assert.ok(built.inputs.includes(PAGE_ENTRY));
});

test('modules that read their own address are imported at their version, never bundled', async () => {
  const code = [...built.files].filter(([path]) => path.endsWith('.js')).map(([, bytes]) => bytes.toString('utf8')).join('\n');
  assert.doesNotMatch(code, /\bimport\.meta\b/, 'no bundled module reads import.meta');
  for (const path of PAGE_EXTERNALS) {
    assert.ok(!built.inputs.includes(path), `${path} is not bundled`);
    const bytes = await readFile(join(ROOT, ...path.split('/')));
    const specifier = `${posix.relative(PAGE_DIR, path)}?v=${version(bytes)}`;
    // Each is imported at the URL naming its bytes; the one module instance
    // the page and the worker scripts share.
    for (const [, imported] of code.matchAll(/from"(\.\.\/[^"]+)"/g)) {
      if (imported.split('?')[0] === specifier.split('?')[0]) assert.equal(imported, specifier);
    }
  }
  assert.ok(code.includes(`"${posix.relative(PAGE_DIR, 'assets/js/workers/worker-script.js')}?v=`));
});

test('a module imported at its own address imports nothing but other such modules (no source on a deployed page)', async () => {
  for (const path of PAGE_EXTERNALS) {
    const text = await readFile(join(ROOT, ...path.split('/')), 'utf8');
    for (const imported of externalImports(path, text)) {
      assert.ok(PAGE_EXTERNALS.includes(imported), `${path} imports ${imported}, which is not in PAGE_EXTERNALS`);
    }
  }
  // The builder refuses one: a module a worker script imports that is not an
  // external would make a deployed page ask for it from the sources beside its
  // copy in the bundle.
  const workerScript = 'assets/js/workers/worker-script.js';
  const own = await readFile(join(ROOT, ...workerScript.split('/')), 'utf8');
  const text = `import { cancel } from '../utils/abort.js';\n${own}`;
  assert.deepEqual(externalImports(workerScript, text), ['assets/js/utils/abort.js', ...externalImports(workerScript, own)]);
  await assert.rejects(
    buildPageBundle({ rootDir: ROOT, externalBytes: new Map([[workerScript, Buffer.from(text)]]) }),
    { code: 'page-external-imports' }
  );
});

test('the bundle lives apart from the sources, in a folder of nothing but what the generator writes', async () => {
  assert.ok(!PAGE_DIR.startsWith('assets/js/') && !PAGE_DIR.startsWith('assets/css/'));
  assert.deepEqual(
    (await readdir(join(ROOT, ...PAGE_DIR.split('/')))).map(name => `${PAGE_DIR}/${name}`).sort(),
    [...built.files.keys()].sort()
  );
});

test('the inventory ships every bundle file with its content type', async () => {
  const inventory = JSON.parse(await readFile(join(ROOT, 'cellucid-web-assets.json'), 'utf8'));
  const listed = new Map(inventory.assets.map(asset => [asset.path, asset.content_type]));
  for (const path of built.files.keys()) {
    assert.equal(listed.get(path), contentTypeForAssetPath(path), path);
  }
  for (const path of listed.keys()) {
    if (path.startsWith(`${PAGE_DIR}/`)) assert.ok(built.files.has(path), `${path} is listed but the build does not write it`);
  }
});
