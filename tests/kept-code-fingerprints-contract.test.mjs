/**
 * The code fingerprints of what the browser keeps between visits
 * (`scripts/kept-code-fingerprints.mjs`): each kind of kept data
 * (converted stores, gene indexes, files downloaded whole, the downloaded
 * parts of files, computed results) is stamped with a digest of the code
 * that decides what it holds, and what other code stamped is removed, never
 * read (that behavior: `transcode-cache-contract`,
 * `kept-column-index-contract`, `kept-parts-contract`,
 * `computed-store-contract`).
 *
 * - The generated module (`kept-code-fingerprints.js`) is exactly what the
 *   code gives: after changing covered code, the generator is run again. No
 *   fingerprint is written in a test.
 * - A fingerprint follows code, never comments or layout: the same module
 *   with other comments, blank lines and line wrapping gives the same
 *   fingerprint; a changed statement gives another; a module outside the
 *   closure changes nothing.
 * - What each closure covers: the transcoders and what they import; the
 *   index, the reads and the decoders; for the file's own bytes (a download,
 *   a file's parts) only what a kept directory is and how its bytes are
 *   checked, so that no other change downloads a file again; for a computed
 *   result its layout and its names.
 * - A method that has a kernel has a kind of its own, followed from its
 *   kernel module, with the WebAssembly binaries' bytes when a program of
 *   it calls them, and with what lays the page's values of the cells out in
 *   a run's order when it reads a field of them: registering a method is
 *   all it takes. So has an analysis that keeps a result (`ANALYSIS_RUNS`).
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  ANALYSIS_LEFT_OUT,
  ANALYSIS_RUNS,
  ABSENT_PARTS,
  GENE_LISTS,
  HANDS_NO_VALUE,
  KEPT_CODE_FINGERPRINTS_PATH,
  KEPT_KINDS,
  KERNEL_BINARIES,
  LEFT_OUT,
  LEFT_OUT_FOLDERS,
  LIBRARY_GENES,
  KERNELS_MODULE,
  METHODS_MODULE,
  RUN_INPUTS,
  RUN_ORDER,
  SUMMARY_MEDIANS,
  analysisRuns,
  builtKeptCodeFingerprints,
  codeDigest,
  codeOf,
  computeKind,
  computeMethods,
  importsOf,
  kernelModule,
  keptCodeClosure,
  keptCodeFingerprint,
  keptCodeFingerprints,
  keptKinds,
  keptKindsOf,
  libraryParser,
  renderKeptCodeFingerprints,
  sourceClosure,
} from '../scripts/kept-code-fingerprints.mjs';
import { KEPT_CODE_FINGERPRINTS } from '../assets/js/data/anndata/transcode/kept-code-fingerprints.js';
import { BLOCKER_SENTENCES } from '../assets/js/app/analysis/genes-panel/genes-panel-controller.js';
import { ANALYSIS_MODES, runsItself } from '../assets/js/app/analysis/options/analysis-modes.js';
import { UNTESTED_SENTENCES } from '../assets/js/app/analysis/stats/differential-run.js';
import '../assets/js/app/compute/kernels/index.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { factOf } from './helpers/refusal-facts.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KINDS = Object.keys(KEPT_KINDS);
const closures = Object.fromEntries(KINDS.map(kind => [kind, keptCodeClosure(ROOT, kind)]));

/** A new folder for a tree of modules, removed with the test. */
function temporaryTree(t, files = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'cellucid-code-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  for (const [file, text] of Object.entries(files)) write(file, text);
  return { root, write };
}

test('the committed code fingerprints are exactly what the code that writes kept data gives', async () => {
  const built = await builtKeptCodeFingerprints({ rootDir: ROOT });
  assert.equal(built.path, KEPT_CODE_FINGERPRINTS_PATH);
  assert.equal(built.stale, false,
    `${KEPT_CODE_FINGERPRINTS_PATH} is not what the code gives (code that decides what the browser keeps changed): ` +
    'regenerate with `node scripts/generate-web-asset-inventory.mjs`.');
  // The module the app runs says what the generator computes, one fingerprint a kind:
  // the kinds named in the script, one for each method the app registers with a kernel, and one for each analysis with a result.
  const kinds = await keptKindsOf(ROOT);
  assert.deepEqual(Object.keys(built.kinds), Object.keys(kinds));
  assert.deepEqual(Object.keys(kinds).filter(kind => !kind.startsWith('compute:')), KINDS);
  assert.deepEqual({ ...KEPT_CODE_FINGERPRINTS }, keptCodeFingerprints(ROOT, kinds));
  assert.deepEqual(Object.keys(KEPT_CODE_FINGERPRINTS), Object.keys(kinds));
  for (const kind of Object.keys(kinds)) assert.match(KEPT_CODE_FINGERPRINTS[kind], /^[0-9a-f]{16}$/, kind);
  assert.equal(renderKeptCodeFingerprints(KEPT_CODE_FINGERPRINTS, kinds).toString('utf8'), readFileSync(path.join(ROOT, KEPT_CODE_FINGERPRINTS_PATH), 'utf8'));
});

/** What hands a method that reads a graph, a field of the cells, a list of genes and a network, and gives medians, what it reads. */
const HANDED = [...RUN_ORDER, ...GENE_LISTS, libraryParser('network'), ...LIBRARY_GENES, ...ABSENT_PARTS, ...SUMMARY_MEDIANS];

test('a method with a kernel has a kind of its own: its kernel\'s code and what that imports, with the binaries when a program calls them, and with what hands it the fields, the gene lists and the library files it reads', async t => {
  const methods = methodList => `export const METHODS = ${methodList};\n`;
  const { root, write } = temporaryTree(t, {
    [METHODS_MODULE]: methods(`[
      { id: 'pca', kernel: { programs: [{ id: 'pca-power', wasm: false }] } },
      { id: 'umap', inputs: [{ slot: 'obsp', kind: 'graph' }, { slot: 'obs' }, { slot: 'var', kind: 'geneList' }, { slot: null, kind: 'library', option: 'network' }], options: { entry: () => ({ accepts: 'network' }) }, kernel: { medians: ['lisi'], programs: [{ id: 'neighbor-search', wasm: true }, { id: 'layout', wasm: false }] } },
      { id: 'pushed', kernel: null },
    ]`),
    [KERNELS_MODULE]: 'export {};\n',
    [kernelModule('pca')]: 'import { dot } from \'./shared/linear.js\';\n/** Power iteration. */\nexport const run = rows => dot(rows, rows);\n',
    [kernelModule('umap')]: [
      'import { dot } from \'./shared/linear.js\';',
      'import { say } from \'../../../utils/format-units.js\';',
      'import { search } from \'../../../numerics/programs/search.js\';',
      'import { openChain } from \'../../worker-pool/kernel-run.js\';',
      'export const run = rows => openChain(search, say(dot(rows, rows)));',
      '',
    ].join('\n'),
    'assets/js/numerics/programs/search.js': 'import { defineProgram } from \'../program.js\';\nimport { sendArray } from \'../engine/handoff.js\';\nexport const search = defineProgram({ id: \'search\', unit: rows => sendArray(rows) });\n',
    'assets/js/numerics/program.js': 'export const defineProgram = definition => definition;\n',
    'assets/js/numerics/engine/handoff.js': 'import { piece } from \'./piece.js\';\nexport const sendArray = rows => piece(rows);\n',
    'assets/js/numerics/engine/piece.js': 'export const piece = rows => rows;\n',
    'assets/js/app/worker-pool/kernel-run.js': 'export const openChain = (program, rows) => [program, rows];\n',
    'assets/js/app/compute/kernels/shared/linear.js': 'export const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);\n',
    'assets/js/utils/format-units.js': 'export const say = value => `${value}`;\n',
    ...Object.fromEntries(HANDED.map((file, i) => [file, `export const placed${i} = cells => cells;\n`])),
  });
  for (const [i, binary] of KERNEL_BINARIES.entries()) write(binary, Buffer.from([0, 97, 115, 109, i]));
  const listed = await computeMethods(root);
  assert.deepEqual(listed, [
    { id: 'pca', wasm: false, reads: [] },
    { id: 'umap', wasm: true, reads: HANDED },
  ], 'the methods with a kernel, each with whether a program of it calls the binaries, and with what hands it the fields, the gene lists and the library files it reads and takes its summary\'s medians');
  const kinds = keptKinds(listed);
  assert.deepEqual(Object.keys(kinds).filter(kind => kind.startsWith('compute:')), [computeKind('pca'), computeKind('umap')]);
  assert.deepEqual(keptCodeClosure(root, computeKind('umap'), kinds).covered, [
    'assets/js/app/compute/kernels/shared/linear.js', kernelModule('umap'), 'assets/js/numerics/programs/search.js', ...HANDED,
  ].sort(), 'the kernel, what it imports, the programs it runs, and what hands it what it reads; never the engine that runs them, the pool that schedules them, or what words messages');
  // The methods' kinds alone: the tree holds no other kind's code.
  const ofMethods = Object.fromEntries(Object.entries(kinds).filter(([kind]) => kind.startsWith('compute:')));
  const fingerprints = () => {
    const all = keptCodeFingerprints(root, ofMethods);
    return [all[computeKind('pca')], all[computeKind('umap')]];
  };
  const [pca, umap] = fingerprints();
  assert.notEqual(pca, umap);

  // A comment in a kernel changes nothing; a statement in a module both import changes both.
  write(kernelModule('pca'), 'import { dot } from \'./shared/linear.js\';\n// Power iteration, said otherwise.\nexport const run = rows => dot(rows, rows);\n');
  assert.deepEqual(fingerprints(), [pca, umap]);
  // How and where a program runs is no part of what it makes.
  write('assets/js/numerics/engine/piece.js', 'export const piece = rows => rows.slice();\n');
  write('assets/js/app/worker-pool/kernel-run.js', 'export const openChain = (program, rows) => [rows, program];\n');
  write('assets/js/numerics/program.js', 'export const defineProgram = definition => Object.freeze(definition);\n');
  assert.deepEqual(fingerprints(), [pca, umap]);
  // Which cell a value of a field is of is part of what a method that reads a field makes, and of no other's;
  // so is which gene a list's or a library file's is, how the file is read, and how a median is taken.
  for (const file of HANDED) {
    const [, before] = fingerprints();
    write(file, 'export const placed = cells => cells.slice().sort();\n');
    const [pcaAfter, umapAfter] = fingerprints();
    assert.equal(pcaAfter, pca, 'a method that reads neither keeps its results');
    assert.notEqual(umapAfter, before, `a method that reads it makes its results again (${file})`);
  }
  const [, umapInOrder] = fingerprints();
  // The binaries are a method's only when one of its programs calls them.
  write(KERNEL_BINARIES[1], Buffer.from([0, 97, 115, 109, 9]));
  const [pcaAfterBinary, umapAfterBinary] = fingerprints();
  assert.equal(pcaAfterBinary, pca, 'a method whose programs call no binary keeps its results when a binary changes');
  assert.notEqual(umapAfterBinary, umapInOrder, 'a method that calls the binaries makes its results again');
  write('assets/js/app/compute/kernels/shared/linear.js', 'export const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0.0) + 0;\n');
  const [pcaAfterCode, umapAfterCode] = fingerprints();
  assert.notEqual(pcaAfterCode, pca);
  assert.notEqual(umapAfterCode, umapAfterBinary);

  // The generated module names every kind, a method's by its quoted name.
  const given = { ...Object.fromEntries(KINDS.map((kind, i) => [kind, String(i).repeat(16)])), ...keptCodeFingerprints(root, ofMethods) };
  const module = path.join(root, 'rendered.mjs');
  writeFileSync(module, renderKeptCodeFingerprints(given, kinds));
  const { KEPT_CODE_FINGERPRINTS: read } = await import(pathToFileURL(module).href);
  assert.deepEqual({ ...read }, given, 'the generated module says each kind\'s fingerprint under its name');
  assert.deepEqual(Object.keys(read), [...KINDS, computeKind('pca'), computeKind('umap')]);
  // A tree without the methods' module has the named kinds only.
  assert.deepEqual(await computeMethods(temporaryTree(t).root), []);
});

test('a method\'s kernel refuses a recipe by a code, its words are the method\'s: no sentence of a refusal is in its kept code, so rewording one remakes nothing kept', async () => {
  const gaps = [];
  const kinds = await keptKindsOf(ROOT);
  for (const method of METHODS) {
    const code = keptCodeClosure(ROOT, computeKind(method.id), kinds).covered.map(file => [file, codeOf(readFileSync(path.join(ROOT, file), 'utf8'), file)]);
    for (const [refusal, words] of Object.entries(method.refusals)) {
      // Each fact a number of its own, so the sentence's own words lie between them; a phrase is three words or more.
      let next = 7919;
      const facts = new Proxy({}, { get: (_, key) => factOf(key, next++) });
      // What a run read of each input, as its fills answer it: a labeling's categories each a number too.
      const categories = new Proxy([], { get: () => next++ });
      const read = Object.fromEntries(method.inputs.map(input => [input.role, { codes: { categories } }]));
      const phrases = words(facts, read).split(/\d[\d,.]*/).map(part => part.trim()).filter(part => part.split(/\s+/).length >= 3);
      if (phrases.length === 0) gaps.push(`${method.id}: its refusal '${refusal}' says no words`);
      for (const phrase of phrases) {
        for (const [file, printed] of code) if (printed.includes(phrase)) gaps.push(`${method.id}: its refusal '${refusal}' is said in ${file} ("${phrase}"), which its kept results are stamped with`);
      }
    }
  }
  assert.deepEqual(gaps, [], gaps.join('\n'));
  // What a kernel throws is a code and its facts, never words; the plan says its method's.
  const pca = METHODS.find(method => method.id === 'pca');
  assert.throws(() => pca.kernel.resolve({ ...pca.options.defaults(), values: 'stored' }, { cells: 300, genesSelected: 0, expression: { genes: 10, holdsCounts: true } }),
    error => error instanceof KernelRefusal && error.code === 'no-genes' && refusalSentence(pca, error) === pca.refusals['no-genes']({}));
});

test('an analysis that keeps a result has a kind of its own: what tests, sums and corrects, and which cells, groups and values it is handed; never what it says, or when it runs', async t => {
  const kinds = await keptKindsOf(ROOT);
  const keeping = ANALYSIS_MODES.filter(runsItself).map(mode => mode.name);
  assert.deepEqual(Object.keys(ANALYSIS_RUNS).sort(), [...keeping].sort(), 'every analysis with a result of its own has its entries in ANALYSIS_RUNS');
  // One word names a method or an analysis in a code.
  assert.throws(() => keptKinds([{ id: 'markers', wasm: false }], ['markers']), TypeError);

  // What a run is, whatever it computes: the panel, the runs' order of work and the page's state are no code of a result's numbers.
  const NEVER = /\/ui\/|-ui\.js$|-controller\.js$|-engine\.js$|worker|compute-manager|data-layer|\/state\/|-words\.js$|\/options\//;
  const words = [...Object.values(BLOCKER_SENTENCES).map(say => say(7919)), ...Object.values(UNTESTED_SENTENCES).map(say => say({ nA: 7919, nB: 7919 }))];
  const reached = new Set();
  for (const name of keeping) {
    const closure = keptCodeClosure(ROOT, computeKind(name), kinds);
    for (const file of closure.reached) reached.add(file);
    for (const entry of ANALYSIS_RUNS[name]) assert.ok(closure.covered.includes(entry), `${name}: its entry ${entry} is covered`);
    assert.deepEqual(closure.covered.filter(file => NEVER.test(file)), [], `${name}: covers what is said or when it runs`);
    for (const file of closure.covered) {
      const code = codeOf(readFileSync(path.join(ROOT, file), 'utf8'), file);
      for (const phrase of words.flatMap(text => text.split(/7,?919/)).map(part => part.trim()).filter(part => part.split(/\s+/).length >= 3)) {
        assert.ok(!code.includes(phrase), `${name}: "${phrase}" is said in ${file}, which its results are stamped with`);
      }
    }
  }
  // A left-out module of theirs is one some analysis reaches (a stale entry is removed).
  for (const file of kinds[computeKind('markers')].leftOut.keys()) assert.ok(reached.has(file), `${file} is left out of the analyses but none reaches it: remove it from scripts/kept-code-fingerprints.mjs`);

  // The rest of what decides a number: which cell a value is of. Every analysis that reads the page's cells is covered with it, as every method is.
  for (const name of keeping.filter(name => name !== 'enrichment' && name !== 'compare')) assert.ok(keptCodeClosure(ROOT, computeKind(name), kinds).covered.includes('assets/js/app/analysis/shared/run-cells.js'), name);
  for (const { id, reads } of await computeMethods(ROOT)) {
    const { covered } = keptCodeClosure(ROOT, computeKind(id), kinds);
    if (reads.includes(RUN_ORDER[0])) for (const file of ['compute/obs-read', 'compute/run-order', 'utils/field-identity']) assert.ok(covered.includes(`assets/js/app/${file}.js`), `${id} reads a field of the cells: ${file}.js is its code`);
  }
  // A tree without the analyses has none of their kinds.
  assert.deepEqual(analysisRuns(temporaryTree(t).root), []);
});

/** Each analysis's form (it runs the analysis), with what it imports of another's code and not of its own, and why. */
const ANALYSIS_FORMS = Object.fromEntries(Object.entries({
  markers: ['genes-panel-ui', { 'assets/js/app/analysis/shared/number-utils.js': 'says a fold change beside its log2 to an agent' }],
  differential: ['de-analysis-ui', { 'assets/js/utils/text-case.js': 'begins a sentence with a capital' }],
  enrichment: ['enrichment-ui', {
    'assets/js/utils/text-case.js': 'says a sentence\'s first letter',
  }],
  dotplot: ['dotplot-ui', {}],
  signature: ['gene-signature-ui', {
    'assets/js/app/analysis/shared/gene-sets.js': 'the genes of a set are found for its scores, a result of Compute whose code goes with it',
    'assets/js/data/anndata/write/names.js': 'names the scores\' fields',
    'assets/js/data/expression-transform.js': 'says which values were scored',
  }],
  samples: ['samples-ui', {}],
  composition: ['composition-ui', { 'assets/js/utils/text-case.js': 'begins a sentence with a capital' }],
  clones: ['clones-ui', { 'assets/js/utils/text-case.js': 'begins a sentence with a capital' }],
  correlation: ['correlation-analysis-ui', {}],
  compare: ['compare-results-ui', {
    'assets/js/app/analysis/shared/gene-sets.js': 'finds the genes a person names among those drawn',
    'assets/js/data/gene-sets/gene-set-files.js': 'reads those names from what is typed',
  }],
}).map(([name, [form, besides]]) => [name, [`assets/js/app/analysis/ui/analysis-types/${form}.js`, besides]]));

test('nothing that decides what a run reads is in no fingerprint unseen: every module that what hands a run its input imports is covered, hands it on itself, or is listed with why it decides none', async () => {
  const kinds = await keptKindsOf(ROOT);
  const covers = new Map(Object.keys(kinds).filter(kind => kind.startsWith('compute:')).map(kind => [kind, new Set(keptCodeClosure(ROOT, kind, kinds).covered)]));
  const covered = new Set([...covers.values()].flatMap(files => [...files]));
  const listed = Object.values(HANDS_NO_VALUE).flat();
  const isOf = (file, listing) => (listing.endsWith('/') ? file.startsWith(listing) : file === listing);
  const leftOut = [...LEFT_OUT.keys(), ...LEFT_OUT_FOLDERS.keys(), ...ANALYSIS_LEFT_OUT.keys()];
  const imported = new Map(RUN_INPUTS.map(file => [file, new Set(importsOf(ROOT, file))]));
  const reached = new Set([...imported.values()].flatMap(files => [...files]));
  /** What an input module imports that nothing accounts for, were `stamped` what the fingerprints cover. */
  const unseen = stamped => [...reached].filter(file => !stamped.has(file) && !imported.has(file) && ![...leftOut, ...listed].some(listing => isOf(file, listing))).sort();
  const by = file => [...imported].filter(([, files]) => files.has(file)).map(([module]) => path.basename(module)).join(', ');
  assert.deepEqual(unseen(covered).map(file => `${file} (imported by ${by(file)})`), [],
    'scripts/kept-code-fingerprints.mjs: what decides which value a run reads is an entry of what reads it; what hands it on is of RUN_INPUTS; the rest is listed in HANDS_NO_VALUE with why');
  // It would say so: each of what hands a run its input is seen when no fingerprint covers it.
  for (const file of ['assets/js/app/compute/run-order.js', 'assets/js/app/compute/obs-read.js', 'assets/js/data/library/gene-tables.js', 'assets/js/app/analysis/shared/run-cells.js', 'assets/js/app/analysis/data/page-values.js', 'assets/js/app/analysis/data/page-groups.js', ...GENE_LISTS]) {
    assert.deepEqual(unseen(new Set([...covered].filter(other => other !== file))), [file]);
  }
  // No listing says of a module that it decides nothing while a fingerprint covers it, or outlives its last import.
  assert.deepEqual([...listed, ...ANALYSIS_LEFT_OUT.keys()].filter(listing => [...covered].some(file => isOf(file, listing)) || RUN_INPUTS.some(file => isOf(file, listing))), [], 'covered, or an input module, and listed too');
  assert.deepEqual(listed.filter(listing => ![...reached].some(file => isOf(file, listing))), [], 'listed, but no input module imports it: remove it');
  // And covered by the analysis's own code, not by another's alone.
  for (const [name, [module, besides]] of Object.entries(ANALYSIS_FORMS)) {
    const own = covers.get(computeKind(name));
    assert.deepEqual([...imported.get(module)].filter(file => covered.has(file) && !own.has(file)).sort(), Object.keys(besides).sort(), `${name}: read by its form, in another's fingerprint and not in its own`);
  }
  assert.deepEqual(Object.keys(ANALYSIS_FORMS).sort(), Object.keys(ANALYSIS_RUNS).sort());
});

test('a fingerprint follows code, never comments or layout: other comments, blank lines and line wrapping give the same one, a changed statement another', t => {
  const entry = [
    '/**',
    ' * What a kept file is.',
    ' * @module entry',
    ' */',
    'import { pageOf } from \'./checks.js\';',
    'import { say } from \'./words.js\';',
    '',
    '/** The page a byte is on. */',
    'export function describe(offset, pageBytes = 16384) {',
    '  const page = pageOf(offset, pageBytes); // which page',
    '  return say(`page ${page}`, { offset, pageBytes });',
    '}',
    '',
  ].join('\n');
  const checks = 'export const pageOf = (offset, pageBytes) => Math.floor(offset / pageBytes);\n';
  const words = 'export const say = (text, details) => `${text} (${JSON.stringify(details)})`;\n';
  const { root, write } = temporaryTree(t, { 'entry.js': entry, 'checks.js': checks, 'words.js': words });
  const leftOut = new Map([['words.js', 'messages']]);
  const fingerprint = () => {
    const { covered, reached } = sourceClosure(root, ['entry.js'], leftOut);
    assert.deepEqual(covered, ['checks.js', 'entry.js'], 'the import is followed; the left-out module is not covered');
    assert.ok(reached.has('words.js'));
    return codeDigest(root, covered);
  };
  const original = fingerprint();

  // The same code: every comment rewritten or removed, others added (line, block, JSDoc and
  // license comments), blank lines added and removed, indentation changed, statements re-wrapped.
  write('entry.js', [
    '/*! Copyright: kept as a legal comment by some tools. */',
    '// Another header, in another style.',
    'import {',
    '\tpageOf,',
    '} from "./checks.js";',
    '',
    '',
    'import { say } from \'./words.js\'; /* still left out */',
    'export function describe(',
    '    offset,',
    '    pageBytes = 16384, // the page size',
    ') {',
    '',
    '    const page = pageOf(',
    '        offset,',
    '        pageBytes',
    '    );',
    '    /**',
    '     * A rewritten comment of several lines, naming an import that is not one:',
    '     * import { other } from \'./other.js\';',
    '     */',
    '    return say(`page ${page}`, {',
    '        offset,',
    '        pageBytes,',
    '    });',
    '}',
  ].join('\n'));
  write('checks.js', '// Rewrapped.\nexport const pageOf = (\n  offset,\n  pageBytes,\n) =>\n  Math.floor(offset / pageBytes);\n');
  assert.equal(fingerprint(), original, 'comments, blank lines, indentation and line wrapping change nothing');

  // No comment of any kind is printed: an annotation, a license comment, one inside an import, a source map's.
  for (const [commented, plain] of [
    ['const a = /* @__PURE__ */ f();\nexport { a };', 'const a = f();\nexport { a };'],
    ['/*! A license. */\n// @license MIT\n/** @preserve */\nexport const b = 1;', 'export const b = 1;'],
    ['export const c = () => import(/* webpackIgnore: true */ "./x.js");', 'export const c = () => import("./x.js");'],
    ['export const d = /** @type {number} */ (1); //# sourceMappingURL=x.js.map', 'export const d = 1;'],
  ]) assert.equal(codeOf(commented), codeOf(plain), commented);

  // A module outside the closure: its code changes nothing either.
  write('words.js', 'export const say = text => text.toUpperCase();\n');
  assert.equal(fingerprint(), original, 'a left-out module\'s code changes nothing');

  // Code: each of these is another fingerprint.
  const changes = {
    'a number': source => source.replace('16384', '4096'),
    'the text of a string': source => source.replace('`page ${page}`', '`Page ${page}`'),
    'an operator': source => source.replace('offset / pageBytes', 'offset % pageBytes'),
    'a statement added': source => `${source}\nexport const added = 1;\n`,
  };
  for (const [what, change] of Object.entries(changes)) {
    for (const file of ['entry.js', 'checks.js']) {
      const before = readFileSync(path.join(root, file), 'utf8');
      const after = change(before);
      if (after === before) continue;
      write(file, after);
      assert.notEqual(fingerprint(), original, `${what} in ${file} is another fingerprint`);
      write(file, before);
    }
  }
  assert.equal(fingerprint(), original);
  // A module moved is another fingerprint: its path names it, and its importers' code names it too.
  assert.notEqual(codeDigest(root, ['checks.js']), (() => {
    write('moved/checks.js', readFileSync(path.join(root, 'checks.js'), 'utf8'));
    return codeDigest(root, ['moved/checks.js']);
  })());
});

test('a class composed from several modules is followed through `this`: a covered module reaches the module of every method it calls, and no other', t => {
  const { root } = temporaryTree(t, {
    'assets/js/entry.js': "import { Kept } from './composed/kept.js';\nexport const keep = Kept;\n",
    'assets/js/composed/core.js': [
      "import { applyMixin } from '../utils/apply-mixin.js';",
      "import { Kept } from './kept.js';",
      "import { Pointers } from './pointers.js';",
      "import { Unrelated } from './unrelated.js';",
      'export class Core {',
      '  plan() { return 1; }',
      '}',
      'applyMixin(Core.prototype, Kept.prototype);',
      'applyMixin(Core.prototype, Pointers.prototype);',
      'applyMixin(Core.prototype, Unrelated.prototype);',
      '',
    ].join('\n'),
    'assets/js/composed/kept.js': 'export class Kept {\n  keepRun() { return this.pointersOf(this.plan()); }\n}\n',
    'assets/js/composed/pointers.js': "import { width } from '../width.js';\nexport class Pointers {\n  pointersOf(n) { return new Int32Array(n * width); }\n}\n",
    'assets/js/composed/unrelated.js': 'export class Unrelated {\n  names() { return []; }\n}\n',
    'assets/js/width.js': 'export const width = 2;\n',
    'assets/js/utils/apply-mixin.js': 'export function applyMixin() {}\n',
  });
  const followed = sourceClosure(root, ['assets/js/entry.js'], new Map());
  assert.deepEqual(followed.covered, [
    'assets/js/composed/core.js', 'assets/js/composed/kept.js', 'assets/js/composed/pointers.js',
    'assets/js/composed/unrelated.js', 'assets/js/entry.js', 'assets/js/utils/apply-mixin.js', 'assets/js/width.js',
  ], 'the composing module is reached through `this.plan` and imports every mixin');
  // With the composing module left out, a method's module is reached only when a covered module calls it.
  const { covered } = sourceClosure(root, ['assets/js/entry.js'], new Map([['assets/js/composed/core.js', 'plans']]));
  assert.deepEqual(covered, ['assets/js/composed/kept.js', 'assets/js/composed/pointers.js', 'assets/js/entry.js', 'assets/js/width.js']);
});

test('every covered module of every kind prints the same without its comments and layout: rewriting comments changes no real fingerprint', t => {
  const covered = [...new Set(KINDS.flatMap(kind => closures[kind].covered))];
  for (const file of covered) {
    const source = readFileSync(path.join(ROOT, file), 'utf8');
    const printed = codeOf(source, file);
    // The print of the print is the print: code alone decides it.
    assert.equal(codeOf(printed, file), printed, `${file}: printed the same once its comments and layout are gone`);
    assert.equal(codeOf(`/** A header added. */\n\n${source}\n\n// A line added.\n`, file), printed, `${file}: added comments and blank lines change nothing`);
  }
  // The real thing, end to end: the tree of a download's fingerprint, every module replaced by
  // its comment-free one-line print, has the committed fingerprint; a statement added does not.
  const { root, write } = temporaryTree(t);
  for (const file of closures.download.covered) write(file, codeOf(readFileSync(path.join(ROOT, file), 'utf8'), file));
  assert.equal(keptCodeFingerprint(root, 'download'), KEPT_CODE_FINGERPRINTS.download, 'the same code without one comment, on one line a module: the same fingerprint');
  const format = closures.download.covered.find(file => file.endsWith('/kept-format.js'));
  write(format, `${readFileSync(path.join(root, format), 'utf8')}\nexport const added = 1;\n`);
  assert.notEqual(keptCodeFingerprint(root, 'download'), KEPT_CODE_FINGERPRINTS.download, 'a statement added: another fingerprint');
});

test('each closure covers the code that decides what its kind holds, and nothing that only keeps, moves or schedules', () => {
  const format = 'assets/js/data/anndata/transcode/kept-format.js';
  const journal = 'assets/js/data/anndata/transcode/kept-journal.js';
  const checks = 'assets/js/formats/io/page-checks.js';
  for (const kind of KINDS) {
    const { covered, reached } = closures[kind];
    for (const entry of KEPT_KINDS[kind].entries) assert.ok(covered.includes(entry), `${kind}: its entry ${entry} is covered`);
    // What a kept directory is, and the checksums its bytes are checked against, are every kind's.
    assert.ok(covered.includes(format) && covered.includes(checks), `${kind}: covers the kept format and the page checksums`);
    // Never the code that keeps the directories or says how long the storage is waited for, nor the fingerprints themselves, nor generated names.
    for (const outside of ['assets/js/data/anndata/transcode/space.js', 'assets/js/utils/storage-wait.js', KEPT_CODE_FINGERPRINTS_PATH, 'assets/workers/scripts.js']) {
      assert.ok(!covered.includes(outside), `${kind}: ${outside} is not covered`);
    }
    assert.ok(!reached.has(KEPT_CODE_FINGERPRINTS_PATH), `${kind}: no covered module imports the fingerprints`);
    assert.deepEqual(covered, [...covered].sort());
  }
  // A folder left out whole is one the tree has (a stale rule is removed).
  for (const folder of LEFT_OUT_FOLDERS.keys()) assert.ok(readdirSync(path.join(ROOT, folder)).length > 0, `${folder} is left out but holds no module`);
  // Every left-out module is one a closure that leaves it out reaches (a stale entry is removed).
  const leftOut = new Set(KINDS.flatMap(kind => [...closures[kind].leftOut.keys()]));
  for (const file of leftOut) {
    assert.ok(KINDS.some(kind => closures[kind].leftOut.has(file) && closures[kind].reached.has(file)),
      `${file} is left out but no closure reaches it any more: remove it from scripts/kept-code-fingerprints.mjs`);
  }

  // The file's own bytes: exactly what a kept directory is and how its bytes are checked.
  // A module added here is one more whose every change downloads kept files again.
  assert.deepEqual(closures.download.covered, [
    format,
    'assets/js/formats/io/identity.js',
    'assets/js/formats/io/link-credentials.js',
    checks,
  ], 'a download\'s fingerprint covers these modules and no other');
  assert.deepEqual(closures.parts.covered.filter(file => !closures.download.covered.includes(file)), [journal],
    'the parts\' fingerprint covers a download\'s modules and the journal\'s records, no other');
  assert.ok(closures.download.covered.every(file => closures.parts.covered.includes(file)));
  for (const kind of ['store', 'index', 'download']) assert.ok(!closures[kind].covered.includes(journal), `${kind}: a change to the journal's records is the parts' alone`);

  // A computed result: what it is filed under, laid out as and named by (with the names Cellucid keeps for
  // itself, and none of the reader that reads them), where an element is (the slot table), and the writer of
  // its store; nothing of the store that keeps the results, nor of any method's kernel.
  assert.deepEqual(closures.computed.covered, [
    'assets/js/data/anndata/element-slots.js',
    'assets/js/data/anndata/reserved-names.js',
    format,
    'assets/js/data/anndata/transcode/zarr-writer.js',
    'assets/js/data/anndata/write/element-writer.js',
    'assets/js/data/anndata/write/names.js',
    'assets/js/data/kept/computed-format.js',
    'assets/js/formats/io/identity.js',
    'assets/js/formats/io/link-credentials.js',
    checks,
    'assets/js/formats/zarr/format-v2.js',
  ], 'a computed result\'s layout fingerprint covers these modules and no other');

  // A converted store: the transcoders, what they import, and the writers they share.
  for (const file of [
    'assets/js/data/anndata/transcode/r-object.js', 'assets/js/data/anndata/transcode/matrix-market.js',
    'assets/js/data/anndata/transcode/session.js', 'assets/js/data/anndata/write/element-writer.js',
    'assets/js/formats/zarr/format-v2.js', 'assets/js/formats/rds/parse.js', 'assets/js/formats/text/matrix-market.js',
    'assets/js/data/subsample.js', 'assets/js/data/data-mapping.js', 'assets/js/formats/rds/gunzip-worker.js',
  ]) assert.ok(closures.store.covered.includes(file), `store: ${file} is covered`);
  // What only a copy of a dataset writes is not a converted store's.
  for (const file of ['assets/js/formats/zarr/writer.js', 'assets/js/formats/zip/writer.js', 'assets/js/data/anndata/write/copy.js']) {
    assert.ok(!closures.store.reached.has(file), `store: ${file} is not reached`);
  }

  // A gene index: the index, the reads and conversions it is built from, the layouts and the decoders.
  for (const file of [
    'assets/js/data/anndata/kept-column-index.js', 'assets/js/data/sparse-column-index.js', 'assets/js/data/anndata/values.js',
    'assets/js/formats/zarr/codecs/blosc.js', 'assets/js/formats/hdf5/filters.js', 'assets/js/formats/io/decode-worker.js',
    'assets/js/data/anndata/views/cell-subset.js',
    // What a kept run means: its file rows through the open order, its pointers from its first row,
    // and how a segment in store order maps its rows to open rows.
    'assets/js/data/anndata/reader/kept-indexes.js', 'assets/js/data/anndata/reader/gene-segments.js',
    // Reached through `this`, not an import: the pointers a kept run is written with.
    'assets/js/data/anndata/reader/row-pointers.js',
  ]) assert.ok(closures.index.covered.includes(file), `index: ${file} is covered`);
  // Every container reader the reader opens a file with is followed: the modules the opening module
  // imports, as the closure's own import parser finds them (followed no further than that module).
  const OPEN = 'assets/js/data/anndata/open.js';
  const opened = sourceClosure(ROOT, [OPEN], { has: file => file !== OPEN }).reached;
  const readers = [...opened].filter(file => /^assets\/js\/formats\/[^/]+\/index\.js$/.test(file));
  assert.deepEqual(readers.filter(file => !closures.index.reached.has(file)), [], 'index: every container reader the reader opens files with is followed');
  assert.ok(readers.length >= 3, `the container readers are found (${readers.join(', ')})`);
});

test('what a kept directory is touches no storage and holds no lock: the modules a download\'s and the parts\' fingerprints cover are pure', () => {
  // Reading, writing, locking and making room are the keeper's (`space.js`), which no fingerprint
  // covers: a change of when or under which lock a file is written downloads nothing again.
  for (const file of closures.parts.covered) {
    const code = codeOf(readFileSync(path.join(ROOT, file), 'utf8'), file);
    assert.doesNotMatch(code, /\bnavigator\b|\bgetDirectory\b|\bgetFileHandle\b|\bgetDirectoryHandle\b|\bcreateSyncAccessHandle\b|\bcreateWritable\b|\blocks\b|\bremoveEntry\b|\bfetch\(/,
      `${file} reads, writes or locks: that belongs in space.js, outside the fingerprints`);
  }
});

test('the fingerprints are stamped and checked by the modules that keep each kind, and by no other', () => {
  const importers = [];
  const walk = folder => {
    for (const entry of readdirSync(path.join(ROOT, folder), { withFileTypes: true })) {
      const file = `${folder}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.js') && /\bfrom\s+'[^']*kept-code-fingerprints\.js'/.test(readFileSync(path.join(ROOT, file), 'utf8'))) importers.push(file);
    }
  };
  walk('assets/js');
  assert.deepEqual(importers, ['assets/js/data/anndata/transcode/space.js', 'assets/js/data/kept/computed-results.js', 'assets/js/data/kept/result-code.js']);
});
