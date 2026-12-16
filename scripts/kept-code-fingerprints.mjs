// The code fingerprints of what the browser keeps between visits.
//
// The app keeps these kinds of data in the origin-private file system:
// converted stores, gene indexes, files downloaded whole and the downloaded
// parts of files (`assets/js/data/anndata/transcode/space.js`), and
// computed results (`assets/js/data/kept/computed-store.js`). Each kept
// thing is stamped with the code fingerprint of its kind: a digest of the
// code that decides what a thing of that kind holds. One stamped by other
// code is removed by the browser, never read, and what it held is made
// again when it is next needed. Nothing is raised by hand and no digest is
// written in a test: change that code and the fingerprint changes with it.
//
// - **A computed result has two stamps.** `computed` covers how a result is
//   laid out and named (`computed-format.js`, the store writer); and the
//   kind `compute:<method>` covers the code that decided its values: the
//   method's kernel module and everything it imports, with the WebAssembly
//   binaries when one of its programs calls them (a kind's `assets`, by
//   their bytes). There is one such kind for every method that has a kernel
//   (`computeMethods`, from the methods the app registers), so a method
//   added there has its fingerprint with no edit here.
// - **Which modules** (`KEPT_KINDS`): a kind's closure is every module
//   reached from its entries through relative imports (static, re-export,
//   side-effect and dynamic `import('…')`), so a module newly imported by a
//   covered one is covered; a module left out is not, nor what only it
//   imports. A class composed from the methods of several modules
//   (`utils/apply-mixin.js`) calls across them through `this`, not through
//   an import: a covered module of one also reaches every module of it that
//   defines a method it calls (`compositionEdges`). A left-out module is one
//   that never decides what is kept (`LEFT_OUT`, each with why; and every
//   module of a folder of `LEFT_OUT_FOLDERS`: the engine that runs programs
//   and the pool that schedules them).
// - **What of them** (`codeOf`): each module as esbuild prints it with
//   comments and layout removed and nothing else changed (no renaming, no
//   folding: a semantics-preserving print). A comment, a blank line or a
//   re-wrapped statement changes no fingerprint; any change to what runs
//   changes it. esbuild is pinned in `package.json`; a new version that
//   prints differently changes the fingerprints once.
// - **How narrow**: a converted store or a gene index made again costs
//   minutes, a file downloaded again may be gigabytes. So a download's
//   fingerprint covers only the modules that say what a kept directory is
//   and how its bytes are checked (`kept-format.js`, the page checksums,
//   and the two identity rules they import), and the parts' those and the
//   journal's records; nothing of the reader, the transport or the code
//   that keeps the directories (`space.js`: locks, room, listing, removal)
//   is in them. Those modules hold nothing else on purpose: a helper or a
//   message added to one is code whose every later change empties what
//   browsers keep.
//
// `generate-web-asset-inventory.mjs` writes the fingerprints to
// `KEPT_CODE_FINGERPRINTS_PATH` with every run, before the bundles (which
// hold that module), and `--check` refuses a tree where it is not what the
// code gives; `tests/kept-code-fingerprints-contract.test.mjs` holds the
// same, and what each closure covers.

//
// Run it to see what a change would touch: `node scripts/kept-code-fingerprints.mjs`
// prints every kind's fingerprint and the modules it covers and leaves out
// (`node scripts/kept-code-fingerprints.mjs download` one kind's).

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';

/** The generated module the fingerprints are written to; `space.js` stamps and checks manifests with it. */
export const KEPT_CODE_FINGERPRINTS_PATH = 'assets/js/data/anndata/transcode/kept-code-fingerprints.js';

/** Hex digits of a fingerprint: it tells one code from another, it is not a secret. */
const FINGERPRINT_DIGITS = 16;

const FORMAT = 'assets/js/data/anndata/transcode/kept-format.js';
const JOURNAL = 'assets/js/data/anndata/transcode/kept-journal.js';
const PAGE_CHECKS = 'assets/js/formats/io/page-checks.js';

/** The module that registers the methods the app computes with (`METHODS`). */
export const METHODS_MODULE = 'assets/js/app/compute/methods/index.js';
/** The module that holds a method's kernel: the entry of its fingerprint. */
export const kernelModule = id => `assets/js/app/compute/kernels/${id}.js`;
/** The WebAssembly binaries a program that calls them runs (one a memory width). */
export const KERNEL_BINARIES = Object.freeze(['assets/wasm/numerics.wasm', 'assets/wasm/numerics64.wasm']);
/** The kind of what one method computes. */
export const computeKind = id => `compute:${id}`;

/**
 * Modules a closure reaches that never decide what a kept directory holds,
 * each with why; what only they import is left out with them. A module
 * newly imported by a covered one is covered until it is listed here, and
 * an entry no closure reaches any more is removed (the contract test names
 * it).
 */
const LEFT_OUT = new Map([
  // Keeps the directories: when one is written, found, held, listed and removed. What it holds is
  // `kept-format.js`, an entry of every kind. It imports the fingerprints, which are no code of theirs.
  ['assets/js/data/anndata/transcode/space.js', 'keeps the directories (locks, room, listing, removal) and stamps them'],
  // Makes room among what is kept and settles what closed tabs left: which directories are there, held and
  // removed, never what one holds. With it goes what only it imports (the catalog of kept data, its locks,
  // the database it records in).
  ['assets/js/data/kept/room.js', 'makes room among kept directories and settles what closed tabs left'],
  ['assets/workers/scripts.js', 'generated names of the worker bundles'],
  // Move bytes: what arrives is the same bytes. With them goes what only they import (the hosts,
  // their fetches and mirrors, the page's memory of bytes fetched).
  ['assets/js/formats/io/byte-source.js', 'transport'],
  ['assets/js/formats/io/link.js', 'link measurement'],
  // Tells a read the browser refused (a kept file removed or written under it) from others: what is read is the same bytes.
  ['assets/js/formats/io/refused-reads.js', 'tells a read the browser refused, which a checked read takes as damage'],
  ['assets/js/formats/zarr/stores/http.js', 'transport: the objects of a store folder on a web host'],
  // Say when work runs, on which thread, and whether it goes on: never what it makes.
  ['assets/js/utils/abort.js', 'cancellation'],
  ['assets/js/utils/machine.js', 'the rates a plan weighs'],
  ['assets/js/formats/io/activity.js', 'progress reporting'],
  ['assets/js/formats/io/decode-pool.js', 'runs decoders and scans on worker threads; what runs there is an entry, or imported by one'],
  ['assets/js/workers/worker-script.js', 'starts a worker from its source or its bundle'],
  ['assets/js/data/memory-budget.js', 'residency policy'],
  ['assets/js/utils/format-units.js', 'messages'],
  // A standard's algorithm, held to the standard's own vectors: its answers cannot change without being wrong.
  ['assets/js/utils/sha256.js', 'SHA-256, held to its vectors (tests/sha256-secure-context-contract.test.mjs)'],
  ['assets/js/formats/zip/crc32.js', 'CRC-32, held to its vectors (tests/zip-format-contract.test.mjs)'],
  // A file recognized otherwise is another reader's, transcoder's or identity's: never other bytes under the same one.
  ['assets/js/data/input-formats.js', 'recognizes formats and words their refusals'],
  // What a program is to the engine that runs it (its phases, buffers and element types): how work is cut
  // and handed over, never a value it computes. A program's own module is its kernel's code and is covered.
  ['assets/js/numerics/program.js', 'describes programs to the engine and names the element types of handed arrays'],
]);

/**
 * Folders whose every module is left out of every closure, each with why:
 * code that decides when and where work runs, never what it makes. What
 * only they import is left out with them.
 */
export const LEFT_OUT_FOLDERS = new Map([
  ['assets/js/numerics/engine/', 'runs programs on worker threads and hands their arrays over'],
  ['assets/js/app/worker-pool/', 'schedules runs on the pool of workers'],
]);

/**
 * Each kind of kept data (by the name its fingerprint has in the generated
 * module): what it is, the entries its closure is followed from, and what
 * is left out of it besides `LEFT_OUT`.
 */
export const KEPT_KINDS = Object.freeze({
  /**
   * A converted store (an R object, a MatrixMarket folder): every module
   * the transcoders load and the worker script they start, so anything that
   * can change what a pass writes; with what a kept directory is and how
   * its files are checked.
   */
  store: Object.freeze({
    what: 'converted stores',
    entries: Object.freeze([
      'assets/js/data/anndata/transcode/index.js',
      'assets/js/formats/rds/gunzip-worker.js',
      FORMAT,
      PAGE_CHECKS,
    ]),
    leftOut: new Map(),
  }),
  /**
   * A gene index: the index and its kept form (the column stores, the
   * build, the runs of rows, the kept arrays), the values and entries it is
   * built from (the matrix's reads and their conversion, the subsample's
   * view of the file's rows, the layouts a file is presented through) and
   * the readers that decode the file's chunks (Zarr, HDF5, ZIP, and the
   * decode worker that runs their codecs); with what a kept directory is.
   */
  index: Object.freeze({
    what: 'gene indexes',
    entries: Object.freeze([
      'assets/js/data/anndata/kept-column-index.js',
      'assets/js/data/sparse-column-index.js',
      'assets/js/data/anndata/prefix-column-index.js',
      'assets/js/data/anndata/matrix-access.js',
      'assets/js/data/anndata/values.js',
      'assets/js/data/anndata/views/cell-subset.js',
      'assets/js/data/anndata/views/index.js',
      'assets/js/data/anndata/older-layouts.js',
      'assets/js/data/anndata/reader/kept-indexes.js',
      'assets/js/data/anndata/reader/gene-segments.js',
      'assets/js/formats/zarr/index.js',
      'assets/js/formats/hdf5/index.js',
      'assets/js/formats/zip/index.js',
      'assets/js/formats/io/decode-worker.js',
      FORMAT,
    ]),
    leftOut: new Map([
      ['assets/js/data/data-mapping.js', 'names the default modality; the matrix a run indexes is named in its group'],
      // The opening's plan: its order's specification names the key a run is filed under (`orderKey`), so
      // another order is another key and never other bytes under one; the rest is what the opening reads and says.
      ['assets/js/data/anndata/subsample-plan.js', 'plans the opening: names the order a run is filed under'],
      // Opens a matrix, shares its reads and releases its indexes.
      ['assets/js/data/anndata/reader/matrices.js', 'opens matrices and shares their reads'],
      // The reader's own methods the covered ones call plan how a matrix is read (read ahead, yield to the
      // foreground, merge gaps, keep reads inside a chunk): a run another plan makes is filed under its own
      // rows and order, never as other bytes under one.
      ['assets/js/data/anndata/reader.js', 'plans how a matrix is read'],
    ]),
  }),
  /**
   * A file downloaded whole: its own bytes, so only what a kept directory
   * is (its files' names, what it is filed under, its manifest) and the
   * page checksums its bytes are checked against.
   */
  download: Object.freeze({
    what: 'files downloaded whole',
    entries: Object.freeze([FORMAT, PAGE_CHECKS]),
    leftOut: new Map(),
  }),
  /**
   * The downloaded parts of a file: the file's own bytes, in a journal.
   * What a download's covers, and the journal's records.
   */
  parts: Object.freeze({
    what: 'the downloaded parts of files',
    entries: Object.freeze([FORMAT, JOURNAL, PAGE_CHECKS]),
    leftOut: new Map([
      ['assets/js/utils/large-arrays.js', 'allocates a record\'s array, at any size the engine grants, heard by the memory model'],
    ]),
  }),
  /**
   * A computed result, as it is kept: what it is filed under, what an
   * element of it may be, how its arrays are laid out and named by their
   * digests (`computed-format.js`), and the writer of its store; with what
   * a kept thing is and the page checksums its bytes are checked against.
   * What decided its values is its method's own kind (`keptKinds`).
   */
  computed: Object.freeze({
    what: 'computed results, as they are laid out',
    entries: Object.freeze([
      'assets/js/data/kept/computed-format.js',
      'assets/js/data/anndata/transcode/zarr-writer.js',
      FORMAT,
      PAGE_CHECKS,
    ]),
    leftOut: new Map(),
  }),
});

/**
 * The methods that have a kernel, from the module that registers them
 * (`METHODS_MODULE`: `METHODS`, each `{id, kernel}`, a kernel `{programs}`
 * and a program `{wasm}`); none in a tree without that module.
 *
 * @param {string} rootDir
 * @returns {Promise<Array<{id: string, wasm: boolean}>>} Each with whether a program of its kernel calls the binaries
 */
export async function computeMethods(rootDir) {
  const file = path.join(path.resolve(rootDir), ...METHODS_MODULE.split('/'));
  if (!existsSync(file)) return [];
  const { METHODS } = await import(pathToFileURL(file).href);
  const methods = Array.isArray(METHODS) ? METHODS : Object.values(METHODS ?? {});
  return methods
    .filter(method => method.kernel !== null && method.kernel !== undefined)
    .map(method => ({ id: String(method.id), wasm: (method.kernel.programs ?? []).some(program => program?.wasm === true) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Every kind of kept data: `KEPT_KINDS`, and one for each method with a
 * kernel (`computeKind`), whose closure is followed from its kernel module
 * and whose fingerprint takes the binaries' bytes when it calls them.
 *
 * @param {Array<{id: string, wasm: boolean}>} [methods] - `computeMethods`'s
 * @returns {Record<string, {what: string, entries: readonly string[], leftOut: Map<string, string>, assets?: readonly string[]}>}
 */
export function keptKinds(methods = []) {
  const kinds = { ...KEPT_KINDS };
  for (const { id, wasm } of methods) {
    kinds[computeKind(id)] = Object.freeze({
      what: `what the method ${id} computes`,
      entries: Object.freeze([kernelModule(id)]),
      assets: wasm ? KERNEL_BINARIES : Object.freeze([]),
      leftOut: new Map(),
    });
  }
  return Object.freeze(kinds);
}

/** A module's code: comments and layout removed, everything that runs kept. */
export function codeOf(source, file = 'module.js') {
  return transformSync(source, { loader: 'js', format: 'esm', minifyWhitespace: true, legalComments: 'none', sourcefile: file }).code;
}

/**
 * Every module reached from `entries` through relative imports, and those
 * covered (reached, not left out), repository-relative and sorted.
 *
 * @param {string} root - The repository's folder
 * @param {Iterable<string>} entries
 * @param {Set<string>|Map<string, string>} leftOut
 * @param {Iterable<string>} [leftOutFolders] - Folders (each ending in `/`) whose every module is left out
 * @returns {{covered: string[], reached: Set<string>}}
 */
export function sourceClosure(root, entries, leftOut, leftOutFolders = []) {
  const folders = [...leftOutFolders];
  const out = file => leftOut.has(file) || folders.some(folder => file.startsWith(folder));
  const seen = new Set();
  const stack = [...entries];
  while (stack.length > 0) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    // What a left-out module imports is left out with it.
    if (out(file)) continue;
    // Its code as printed without comments (`codeOf`), so an import named in
    // a comment is not followed: esbuild prints every specifier in double quotes.
    const code = codeOf(readFileSync(path.join(root, file), 'utf8'), file);
    for (const match of code.matchAll(/(?:^|[;}\n])\s*(?:import|export)\b[^;"'`]*?\bfrom\s*"([^"]+)"|(?:^|[;}\n])\s*import\s*"([^"]+)"|\bimport\(\s*"([^"]+)"\s*\)/g)) {
      const target = match[1] ?? match[2] ?? match[3];
      if (target.startsWith('.')) stack.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), target)));
    }
    stack.push(...compositionEdges(root, file, code));
  }
  return { covered: [...seen].filter(file => !out(file)).sort(), reached: seen };
}

/** Per repository folder: each composed module's methods, by name (`compositionsOf`). */
const compositionCache = new Map();

/**
 * The classes composed from several modules under `root`: every module
 * that calls `applyMixin(Target.prototype, Mixin.prototype)` (or a mixin
 * object, `applyMixin(Target.prototype, methods)`), with the modules its
 * mixins are imported from. For each module of a composition,
 * the methods it defines, by name (a member written at the class body's
 * indent, `  name(` with its modifiers).
 *
 * @param {string} root
 * @returns {Map<string, Map<string, Set<string>>>} module → (method → the composition's modules defining it)
 */
function compositionsOf(root) {
  const cached = compositionCache.get(root);
  if (cached) return cached;
  const byModule = new Map();
  const sources = path.join(root, 'assets/js');
  for (const entry of existsSync(sources) ? readdirSync(sources, { recursive: true }) : []) {
    const composer = path.posix.join('assets/js', String(entry).split(path.sep).join('/'));
    if (!composer.endsWith('.js')) continue;
    const text = readFileSync(path.join(root, composer), 'utf8');
    const mixins = [...text.matchAll(/\bapplyMixin\(\s*\w+\.prototype\s*,\s*(\w+)(?:\.prototype)?\s*\)/g)].map(([, name]) => name);
    if (mixins.length === 0) continue;
    const modules = [composer];
    for (const name of mixins) {
      const from = text.match(new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'(\\.[^']+)'`));
      if (from) modules.push(path.posix.normalize(path.posix.join(path.posix.dirname(composer), from[1])));
    }
    const definers = new Map();
    for (const module of modules) {
      const source = readFileSync(path.join(root, module), 'utf8');
      for (const [, name] of source.matchAll(/^ {2}(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?\*?\s*([A-Za-z_$][\w$]*)\s*\(/gm)) {
        if (['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'constructor'].includes(name)) continue;
        if (!definers.has(name)) definers.set(name, new Set());
        definers.get(name).add(module);
      }
    }
    // A module in two compositions calls through `this` into either: its
    // methods' modules are the union of both.
    for (const module of modules) {
      const known = byModule.get(module);
      if (!known) { byModule.set(module, definers); continue; }
      const merged = new Map([...known].map(([name, set]) => [name, new Set(set)]));
      for (const [name, set] of definers) for (const definer of set) (merged.get(name) ?? merged.set(name, new Set()).get(name)).add(definer);
      byModule.set(module, merged);
    }
  }
  compositionCache.set(root, byModule);
  return byModule;
}

/**
 * The modules of `file`'s composition (`compositionsOf`) that define a
 * method `file` calls through `this`; none when it is part of no composition.
 *
 * @param {string} root
 * @param {string} file
 * @param {string} code - `file`'s code (`codeOf`)
 * @returns {string[]}
 */
export function compositionEdges(root, file, code) {
  const definers = compositionsOf(root).get(file);
  if (!definers) return [];
  const reached = new Set();
  for (const [, name] of code.matchAll(/\bthis\.([A-Za-z_$][\w$]*)/g)) {
    for (const module of definers.get(name) ?? []) if (module !== file) reached.add(module);
  }
  return [...reached].sort();
}

/**
 * The digest of `files`' code (`codeOf`), each named by its path, and of
 * `assets`' bytes (files that are not modules: a binary).
 *
 * @param {string} root
 * @param {string[]} files
 * @param {readonly string[]} [assets]
 * @returns {string}
 */
export function codeDigest(root, files, assets = []) {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(`${file}\n`);
    hash.update(codeOf(readFileSync(path.join(root, file), 'utf8'), file));
    hash.update('\n');
  }
  for (const asset of assets) {
    hash.update(`${asset}\n`);
    hash.update(readFileSync(path.join(root, asset)));
    hash.update('\n');
  }
  return hash.digest('hex');
}

/**
 * One kind's closure: the modules its fingerprint covers, every module
 * reached, and what was left out of it (`LEFT_OUT` and the kind's own; the
 * modules of `LEFT_OUT_FOLDERS` are left out of every kind's).
 *
 * @param {string} rootDir
 * @param {string} kind
 * @param {ReturnType<typeof keptKinds>} [kinds] - Every kind (`keptKinds`)
 * @returns {{covered: string[], reached: Set<string>, leftOut: Map<string, string>}}
 */
export function keptCodeClosure(rootDir, kind, kinds = KEPT_KINDS) {
  const leftOut = new Map([...LEFT_OUT, ...kinds[kind].leftOut]);
  return { ...sourceClosure(rootDir, kinds[kind].entries, leftOut, LEFT_OUT_FOLDERS.keys()), leftOut };
}

/**
 * The code fingerprint of one kind, for the tree at `rootDir`: the start
 * of the digest of the code of every module its closure covers, and of its
 * assets' bytes.
 *
 * @param {string} rootDir
 * @param {string} kind
 * @param {ReturnType<typeof keptKinds>} [kinds]
 * @returns {string}
 */
export function keptCodeFingerprint(rootDir, kind, kinds = KEPT_KINDS) {
  return codeDigest(rootDir, keptCodeClosure(rootDir, kind, kinds).covered, kinds[kind].assets ?? []).slice(0, FINGERPRINT_DIGITS);
}

/**
 * The code fingerprint of every kind, for the tree at `rootDir`.
 *
 * @param {string} rootDir
 * @param {ReturnType<typeof keptKinds>} [kinds]
 * @returns {Record<string, string>}
 */
export function keptCodeFingerprints(rootDir, kinds = KEPT_KINDS) {
  return Object.fromEntries(Object.keys(kinds).map(kind => [kind, keptCodeFingerprint(rootDir, kind, kinds)]));
}

/** The generated module for the given fingerprints. */
export function renderKeptCodeFingerprints(fingerprints, kinds = KEPT_KINDS) {
  const lines = [
    '/**',
    ' * Generated by scripts/generate-web-asset-inventory.mjs (the closures are in',
    ' * scripts/kept-code-fingerprints.mjs); do not edit. The code fingerprint of',
    ' * each kind of data kept in this browser between visits: a digest of the code',
    ' * that decides what a kept thing of that kind holds, comments and layout',
    ' * aside. Whoever keeps a kind (`space.js`, `data/kept/computed-store.js`)',
    ' * stamps what it writes with its kind\'s and removes, never reads, what is',
    ' * stamped with anything else.',
    ' *',
    ' * @module data/anndata/transcode/kept-code-fingerprints',
    ' */',
    'export const KEPT_CODE_FINGERPRINTS = Object.freeze({',
  ];
  for (const [kind, { what }] of Object.entries(kinds)) {
    const name = /^[A-Za-z_$][\w$]*$/.test(kind) ? kind : `'${kind}'`;
    lines.push(`  /** ${what[0].toUpperCase()}${what.slice(1)}. */`, `  ${name}: '${fingerprints[kind]}',`);
  }
  lines.push('});');
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

/**
 * The generated module as the tree's code gives it, and whether the one on
 * disk is not that (`stale`: missing or other bytes).
 *
 * @param {{ rootDir: string, methods?: Array<{id: string, wasm: boolean}>|null }} options - `methods`: the
 *   methods with a kernel (`computeMethods(rootDir)` when not given)
 * @returns {Promise<{ path: string, absolutePath: string, bytes: Buffer, stale: boolean, kinds: ReturnType<typeof keptKinds> }>}
 */
export async function builtKeptCodeFingerprints({ rootDir, methods = null }) {
  const exactRoot = path.resolve(rootDir);
  const kinds = keptKinds(methods ?? await computeMethods(exactRoot));
  const bytes = renderKeptCodeFingerprints(keptCodeFingerprints(exactRoot, kinds), kinds);
  const absolutePath = path.join(exactRoot, ...KEPT_CODE_FINGERPRINTS_PATH.split('/'));
  let current = null;
  try {
    current = await readFile(absolutePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return { path: KEPT_CODE_FINGERPRINTS_PATH, absolutePath, bytes, stale: current === null || !current.equals(bytes), kinds };
}

// Run directly: what each kind's fingerprint is and covers, for the tree this script is in.
if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const rootDir = fileURLToPath(new URL('..', import.meta.url));
  const asked = process.argv.slice(2);
  const kinds = keptKinds(await computeMethods(rootDir));
  const unknown = asked.filter(kind => !Object.hasOwn(kinds, kind));
  if (unknown.length > 0) throw new TypeError(`Usage: node scripts/kept-code-fingerprints.mjs [${Object.keys(kinds).join('|')}]…`);
  for (const kind of asked.length > 0 ? asked : Object.keys(kinds)) {
    const { covered, reached, leftOut } = keptCodeClosure(rootDir, kind, kinds);
    console.log(`${kind} (${kinds[kind].what}): ${keptCodeFingerprint(rootDir, kind, kinds)}, ${covered.length} modules`);
    for (const file of covered) console.log(`  ${file}`);
    for (const asset of kinds[kind].assets ?? []) console.log(`  ${asset} (its bytes)`);
    for (const [file, why] of leftOut) if (reached.has(file)) console.log(`  left out: ${file} (${why})`);
    for (const [folder, why] of LEFT_OUT_FOLDERS) for (const file of reached) if (file.startsWith(folder)) console.log(`  left out: ${file} (${why})`);
  }
}
