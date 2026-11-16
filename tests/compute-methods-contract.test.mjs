/**
 * Every method Compute offers (`assets/js/app/compute/methods/index.js`
 * `METHODS`) reaches everything a method must reach: its programs and its
 * kept kind, its form and its tips, its action with its versions, the
 * structures it writes in a saved history, the scanpy line, its validation
 * test, its price, the docs, the data guard, and the walk that holds a
 * computed element to a stored one. A method added later that lacks one of
 * them fails here with one sentence, which names the method and what to do.
 *
 * Each test is one of those; a gap is one line of its message.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { catalogDocument, createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { computeActions } from '../assets/js/app/actions/definitions/compute.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { SHAPED_INPUTS, resultDataOf } from '../assets/js/app/agent/bridge/data-guard.js';
import { isSentenceCase } from '../assets/js/app/analysis/options/option-schema.js';
import { runChain } from '../assets/js/app/compute/chain.js';
import { recipeRows } from '../assets/js/app/compute/describe.js';
import { SHARED_OPTIONS, keysOf } from '../assets/js/app/compute/methods/define-method.js';
import {
  METHODS, METHOD_FAMILIES, SHARED_OPTIONS_HEADING, familiesWithMethods, guideHeading, headingAnchor, methodOf, methodTips,
} from '../assets/js/app/compute/methods/index.js';
import { recipeOf } from '../assets/js/app/compute/recipe.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { openHistoryFile } from '../assets/js/app/session/history-file.js';
import { forgetKernelNs, priceChain } from '../assets/js/app/worker-pool/kernel-run.js';
import { KEPT_CODE_FINGERPRINTS } from '../assets/js/data/anndata/transcode/kept-code-fingerprints.js';
import { PROGRAMS } from '../assets/js/numerics/programs/index.js';
import { holdMachine } from '../assets/js/utils/machine.js';
import { computeReferencePath, referenceTarget, renderComputeReference } from '../scripts/generate-compute-reference.mjs';
import { sortedKeys } from '../scripts/generate-action-catalog.mjs';
import { codeDigest, computeKind, computeMethods, kernelModule, keptCodeClosure, keptKinds, sourceClosure } from '../scripts/kept-code-fingerprints.mjs';
import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GUIDE = path.join(pythonDocsRoot(), 'user_guide', 'web_app', 'h_analysis', '14_compute_methods.md');

/** Fails with every gap found, one line each. */
function noGaps(gaps) {
  assert.deepEqual(gaps, [], `\n${gaps.join('\n')}`);
}

/** A value of an option other than its default, as a person could set it. */
function otherValue(entry) {
  switch (entry.kind) {
    case 'number': {
      if (entry.values !== undefined) return entry.values.find(value => value !== entry.default);
      if (entry.default === null) return entry.min ?? 1;
      return entry.max !== undefined && entry.default + 1 > entry.max ? entry.default - 1 : entry.default + 1;
    }
    case 'boolean': return !entry.default;
    case 'text': return 'mine';
    case 'select': return entry.choices.find(choice => choice.value !== entry.default).value;
    case 'cells': return 'visible';
    case 'latent': return 'X_other';
    case 'graph': return 'other_graph';
    default: throw new Error(`No other value is known for an option of kind ${entry.kind}: say one here.`);
  }
}

/** The latent spaces a method is resolved for here: one under the size the exact search runs at, one over it. */
const SHAPES = [{ cells: 800, width: 20, entriesMost: 800 * 40 }, { cells: 40_000, width: 20, entriesMost: 40_000 * 40 }];

test('the registry is its methods, each of a family, and a family with a method has a row', () => {
  assert.ok(METHODS.length >= 3);
  assert.equal(new Set(METHODS.map(method => method.id)).size, METHODS.length);
  for (const method of METHODS) assert.equal(methodOf(method.id), method);
  assert.throws(() => methodOf('no-such-method'), /There is no method 'no-such-method'/);
  const families = familiesWithMethods();
  assert.deepEqual(families.flatMap(family => family.methods), [...METHODS].sort((a, b) => METHOD_FAMILIES.findIndex(family => family.id === a.family) - METHOD_FAMILIES.findIndex(family => family.id === b.family)));
  assert.ok(families.every(family => family.methods.length > 0));
});

test('every program a method\'s kernel names is a program of the app', () => {
  const gaps = [];
  for (const method of METHODS) {
    for (const program of method.kernel.programs) {
      if (!PROGRAMS.includes(program)) gaps.push(`${method.id}: its kernel names the program '${program?.id}', which numerics/programs/index.js does not list`);
    }
  }
  noGaps(gaps);
});

test('every method has a kept kind whose code is its kernel with every program it runs, and no words', async () => {
  const gaps = [];
  const kinds = keptKinds(await computeMethods(ROOT));
  for (const method of METHODS) {
    const kind = computeKind(method.id);
    if (!Object.hasOwn(kinds, kind) || !existsSync(path.join(ROOT, kernelModule(method.id)))) {
      gaps.push(`${method.id}: no kept kind ${kind} (its kernel is assets/js/app/compute/kernels/${method.id}.js)`);
      continue;
    }
    const { covered } = keptCodeClosure(ROOT, kind, kinds);
    const stamp = KEPT_CODE_FINGERPRINTS[kind];
    if (typeof stamp !== 'string' || stamp === '' || !codeDigest(ROOT, covered, kinds[kind].assets).startsWith(stamp)) {
      gaps.push(`${method.id}: the kept kind ${kind} is not stamped with its code; run node scripts/generate-web-asset-inventory.mjs`);
    }
    for (const program of method.kernel.programs) {
      if (!covered.includes(`assets/js/numerics/programs/${program.id}.js`)) gaps.push(`${method.id}: the code of ${kind} does not reach its program '${program.id}'`);
    }
    const words = covered.filter(file => file.startsWith('assets/js/app/compute/methods/'));
    if (words.length > 0) gaps.push(`${method.id}: its kernel imports ${words.join(', ')}; a reworded label would make every kept result again`);
    if (kinds[kind].assets.length > 0 !== method.kernel.programs.some(program => program.wasm)) gaps.push(`${method.id}: the kept kind ${kind} takes the kernels' binaries exactly when one of its programs calls them`);
  }
  noGaps(gaps);
});

test('every option has a sentence-case label, a default, its help, and what an agent needs to know of it', () => {
  const gaps = [];
  const tips = methodTips();
  for (const method of METHODS) {
    const defaults = method.options.defaults();
    if (!method.options.validate(defaults).valid) gaps.push(`${method.id}: its defaults are not values its options take (${method.options.validate(defaults).errors.join('; ')})`);
    for (const shared of SHARED_OPTIONS) if (!method.options.keys.includes(shared.key)) gaps.push(`${method.id}: it lacks the option '${shared.key}' every method has`);
    for (const entry of method.options.entries) {
      if (!isSentenceCase(entry.label)) gaps.push(`${method.id}: option ${entry.key} has the label '${entry.label}', which is not sentence case`);
      if (entry.default === undefined) gaps.push(`${method.id}: option ${entry.key} has no default`);
      if (tips[entry.tip]?.body?.[0] !== entry.help) gaps.push(`${method.id}: option ${entry.key} has no (i) tip '${entry.tip}'`);
      // What the tip registry asks of every tip (`tests/info-tips-contract.test.mjs`).
      else if (entry.help.length < 80) gaps.push(`${method.id}: the help of option ${entry.key} says too little to be useful (${entry.help.length} characters)`);
      if (entry.default === null && entry.defaultText === undefined) gaps.push(`${method.id}: option ${entry.key} is nothing by default and does not say what that means (defaultText)`);
      if ((entry.kind === 'latent' || entry.kind === 'graph') && entry.means === undefined) gaps.push(`${method.id}: option ${entry.key} names an array and does not tell an agent which (means)`);
    }
    if (tips[`compute-${method.id}`]?.body?.[0] !== method.tip) gaps.push(`${method.id}: no (i) tip 'compute-${method.id}'`);
  }
  noGaps(gaps);
});

test('every tip of a method is in the tip registry the interface draws from', async () => {
  // The registry is the interface's (`ui/components/info-tips.js` `INFO_TIPS`), which takes `methodTips()`.
  const { INFO_TIPS } = await import('../assets/js/app/ui/components/info-tips.js');
  const gaps = [];
  const tips = methodTips();
  const missing = key => INFO_TIPS[key]?.title !== tips[key].title;
  for (const method of METHODS) {
    const keys = [`compute-${method.id}`, ...method.options.entries.map(entry => entry.tip)].filter(missing);
    if (keys.length > 0) gaps.push(`${method.id}: its (i) tips ${keys.join(', ')} are not in INFO_TIPS (app/ui/components/info-tips.js takes methodTips())`);
  }
  noGaps(gaps);
});

test('every option of every method has words in the catalog the Python and R help are written from', () => {
  const gaps = [];
  const kept = JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/action-catalog.json'), 'utf8')).actions;
  for (const method of METHODS) {
    const params = kept.find(action => action.type === method.action)?.params.properties ?? {};
    for (const { key } of method.options.entries) {
      // What a package's generator reads as a parameter's description: its own words, else its tip's (`x-doc`).
      const words = params[key]?.description ?? params[key]?.['x-doc'];
      if (typeof words !== 'string' || words.trim() === '') {
        gaps.push(`${method.id}: its option '${key}' has no words in the catalog (help(viewer.compute_${method.id.replaceAll('-', '_')}) would say only its default); give the option a help in app/compute/methods/${method.id}.js and run node scripts/generate-action-catalog.mjs`);
      }
    }
  }
  noGaps(gaps);
});

test('every method\'s action is what its options derive, as the catalog and its version files hold it', () => {
  const gaps = [];
  const kept = JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/action-catalog.json'), 'utf8')).actions;
  const document = catalogDocument(createActionCatalog(computeActions)).actions;
  for (const method of METHODS) {
    const regenerate = `${method.id}: ${method.action} is not what its options derive; run node scripts/generate-action-catalog.mjs`;
    if (!getActionCatalog().has(method.action)) {
      gaps.push(`${method.id}: the catalog has no action ${method.action} (app/actions/definitions/compute.js, one line in definitions/index.js)`);
      continue;
    }
    const definition = getActionCatalog().get(method.action);
    // An option that says nothing to an agent beyond its name carries its tip's words for people (`x-doc`), and none for a tool.
    const derived = Object.fromEntries(method.options.entries.map(entry => {
      const schema = optionParamSchema(entry, { labelled: false });
      return [entry.key, { ...schema, default: entry.default, ...(schema.description === undefined ? { 'x-doc': entry.help } : {}) }];
    }));
    if (JSON.stringify(definition.params.properties) !== JSON.stringify(derived) || (definition.params.required ?? []).length > 0) gaps.push(regenerate);
    if (!definition.prepares || !definition.rerun || definition.effect !== 'state' || !definition.touches.includes('computed') || !definition.reads.includes('computed')) {
      gaps.push(`${method.id}: ${method.action} is a step that prepares its result, can be run again, and reads and changes the computed results`);
    }
    if (JSON.stringify(kept.find(action => action.type === method.action)) !== JSON.stringify(sortedKeys(JSON.parse(JSON.stringify(document.find(action => action.type === method.action)))))) gaps.push(regenerate);
    for (const entry of method.summary) {
      if (definition.result.properties[entry.key]?.type !== entry.type) gaps.push(`${method.id}: its step does not answer the number '${entry.key}' its summary lists`);
    }
    if (!existsSync(path.join(ROOT, 'tests/fixtures/action-versions', `${method.action}@${definition.version}.json`))) {
      gaps.push(`${method.id}: no kept examples of version ${definition.version} of ${method.action}; run node scripts/generate-action-versions.mjs`);
    }
  }
  noGaps(gaps);
});

test('every method resolves to a recipe it can say in words, a chain the engine prices, and a key for each output', () => {
  const gaps = [];
  for (const method of METHODS) {
    const defaults = method.options.defaults();
    for (const shape of SHAPES) {
      const resolved = method.kernel.resolve(defaults, shape);
      const unlabelled = Object.keys(resolved.params).filter(key => !method.options.keys.includes(key) && !Object.hasOwn(method.recorded, key));
      if (unlabelled.length > 0) gaps.push(`${method.id}: its recipe records ${unlabelled.join(', ')} with no label (recorded)`);
      const recipe = recipeOf({
        method, resolved, keys: keysOf(method, defaults), scope: { cells: null, n: shape.cells },
        inputs: Object.fromEntries(method.inputs.map(input => [input.role, { key: 'key', from: { file: 'file' } }])),
      });
      assert.ok(recipeRows(recipe).every(row => typeof row.name === 'string' && row.name !== '' && typeof row.value === 'string'), method.id);
      const { steps, methods: [own] } = runChain([{ method, resolved, shape }]);
      if (steps.length === 0 || steps.some(step => !method.kernel.programs.includes(step.program))) gaps.push(`${method.id}: its chain runs a program its kernel does not list`);
      const unknown = own.fills.filter(fill => !method.inputs.some(input => input.role === fill.role));
      if (unknown.length > 0) gaps.push(`${method.id}: its chain fills ${unknown.map(fill => fill.role).join(', ')}, which is no input of it`);
      for (const input of method.inputs) if (!own.fills.some(fill => fill.role === input.role)) gaps.push(`${method.id}: its chain reads nothing of its input '${input.role}'`);
      for (const role of Object.keys(own.gives)) if (!method.outputs.some(output => output.role === role)) gaps.push(`${method.id}: its chain gives '${role}', which is no output of it`);
    }
    for (const input of method.inputs.filter(entry => entry.makes !== null)) {
      const maker = methodOf(input.makes.method);
      const shape = SHAPES[0];
      const run = [
        { method: maker, resolved: maker.kernel.resolve(maker.options.defaults(), shape), shape },
        { method, resolved: method.kernel.resolve(defaults, shape), shape: { ...shape, entriesMost: null }, feeds: { [input.role]: { method: 0, output: input.makes.output } } },
      ];
      const { steps, methods: [, own] } = runChain(run);
      if (!own.steps.some(step => Object.values(steps[step].links).some(link => link.step < own.steps[0]))) gaps.push(`${method.id}: after ${maker.id} in one run it does not read the ${input.kind} that run made where it lies`);
    }
  }
  noGaps(gaps);
});

test('every structure a method writes is a structure, and a saved history holds a result of it', async () => {
  const gaps = [];
  for (const method of METHODS) {
    for (const output of method.outputs) {
      if (!Object.hasOwn(STRUCTURES, output.structure)) gaps.push(`${method.id}: structure '${output.structure}' is not in app/compute/structures.js`);
    }
  }
  // The golden history is what Python and R are held to: each structure is written by them once it is in it.
  const held = new Set();
  const file = await openHistoryFile(new Blob([readFileSync(path.join(ROOT, 'tests/fixtures/history-golden.cellucid-session'))]), { signal: null, onProgress: null });
  const eager = await file.readEager();
  const rest = await file.readRest();
  const pool = new Map([...eager.values, ...(rest.values ?? new Map())]);
  for (const tracker of eager.history.trackers) {
    for (const step of tracker.steps) {
      const value = pool.get(step.after?.computed);
      for (const result of value?.results ?? []) for (const element of result.elements) held.add(element.structure);
    }
  }
  for (const method of METHODS) {
    for (const output of method.outputs) {
      if (!held.has(output.structure)) gaps.push(`${method.id}: structure '${output.structure}' is in no result of history-golden (scripts/generate-history-golden.mjs)`);
    }
  }
  noGaps([...new Set(gaps)]);
});

test('every method\'s scanpy line names its scanpy function and every option scanpy has that is not at its default', () => {
  const gaps = [];
  for (const method of METHODS) {
    const defaults = method.options.defaults();
    if (!method.code(defaults).includes(`sc.${method.scanpy}(`)) gaps.push(`${method.id}: the scanpy line does not call sc.${method.scanpy}`);
    for (const entry of method.options.entries) {
      const line = method.code({ ...defaults, [entry.key]: otherValue(entry) });
      if (entry.scanpy !== null && !line.includes(`${entry.scanpy}=`)) gaps.push(`${method.id}: the scanpy line leaves out ${entry.key}`);
      if (entry.key === 'cells' && line === method.code(defaults)) gaps.push(`${method.id}: the scanpy line does not say the cells it is computed on`);
    }
  }
  noGaps(gaps);
});

test('every method has a validation test that runs its kernel', () => {
  const gaps = [];
  for (const method of METHODS) {
    const file = `tests/compute-validation-${method.id}.test.mjs`;
    if (!existsSync(path.join(ROOT, file))) {
      gaps.push(`${method.id}: no validation test (${file})`);
      continue;
    }
    if (!sourceClosure(ROOT, [file], new Map()).reached.has(kernelModule(method.id))) gaps.push(`${method.id}: its validation test does not import its kernel`);
  }
  noGaps(gaps);
});

test('every method\'s chain is priced, and a share of the cells never above a larger share', t => {
  holdMachine({ cores: 8, gangWorkers: null, kernelNs: null });
  forgetKernelNs();
  t.after(() => holdMachine(null));
  const gaps = [];
  // Sizes on both sides of where the exact search gives way, and a latent of many columns.
  for (const [cells, width] of [[7_000, 24], [60_000, 24], [400_000, 50]]) {
    for (const method of METHODS) {
      let before = null;
      for (const percent of [10, 25, 50, 100]) {
        const part = Math.round((cells * percent) / 100);
        const run = [];
        for (const input of method.inputs.filter(entry => entry.makes !== null)) {
          const maker = methodOf(input.makes.method);
          run.push({ method: maker, resolved: maker.kernel.resolve(maker.options.defaults(), { cells: part, width }), shape: { cells: part, width } });
        }
        const feeds = Object.fromEntries(method.inputs.filter(entry => entry.makes !== null).map((input, at) => [input.role, { method: at, output: input.makes.output }]));
        run.push({ method, resolved: method.kernel.resolve(method.options.defaults(), { cells: part, width }), shape: { cells: part, width }, feeds });
        const price = priceChain(runChain(run).steps);
        if (price.ms === null) gaps.push(`${method.id}: a program of it states no rate, so it has no price before its first run`);
        else if (before !== null && (price.ms < before.ms || price.peakBytes < before.peakBytes)) {
          gaps.push(`${method.id}: a ${before.percent}% share of ${cells} cells is priced above a ${percent}% one (${before.ms} ms, ${before.peakBytes} bytes against ${price.ms} ms, ${price.peakBytes} bytes)`);
        }
        before = { percent, ms: price.ms, peakBytes: price.peakBytes };
      }
    }
  }
  noGaps(gaps);
});

test('every method has the price a person and an agent read before it runs', async () => {
  // The run's price (what it needs first, what it reuses, the reads): `app/compute/price.js` `priceRun`.
  const price = await import('../assets/js/app/compute/price.js').catch(() => null);
  assert.equal(typeof price?.priceRun, 'function', `${METHODS.map(method => method.id).join(', ')}: no price of a run (app/compute/price.js priceRun)`);
});

test('every method has its section of the generated reference and of the guide', t => {
  if (skipAbsentSibling(t, existsSync(GUIDE), `documentation tree not present at ${pythonDocsRoot()}`)) return;
  const gaps = [];
  const page = existsSync(computeReferencePath()) ? readFileSync(computeReferencePath(), 'utf8') : null;
  if (page !== renderComputeReference()) gaps.push(`${METHODS.map(method => method.id).join(', ')}: the method reference is ${page === null ? 'missing' : 'stale'}; run node scripts/generate-compute-reference.mjs`);
  const guide = readFileSync(GUIDE, 'utf8').split('\n');
  const headingUnder = target => {
    const at = guide.indexOf(`(${target})=`);
    return at === -1 ? null : guide[at + 1];
  };
  for (const method of METHODS) {
    if (!renderComputeReference().includes(`(${referenceTarget(method.id)})=`)) gaps.push(`${method.id}: the method reference has no section labelled ${referenceTarget(method.id)}`);
    const heading = headingUnder(`compute-${method.id}`);
    if (heading === null) gaps.push(`${method.id}: the user guide has no section labelled compute-${method.id} (h_analysis/14_compute_methods.md)`);
    else if (heading !== `## ${guideHeading(method)}`) gaps.push(`${method.id}: its section of the user guide is headed '${heading}', and its (i) tips link to the heading '${guideHeading(method)}'`);
  }
  if (headingUnder('compute-shared-options') !== `## ${SHARED_OPTIONS_HEADING}`) gaps.push(`the user guide has no section '${SHARED_OPTIONS_HEADING}' labelled compute-shared-options`);
  for (const tip of Object.values(methodTips())) {
    for (const link of tip.links) assert.equal(link.anchor, headingAnchor(link.label));
  }
  noGaps(gaps);
});

test('every method is classified by the data guard: its numbers are summaries, and its cells may be groups an agent shaped', () => {
  const gaps = [];
  for (const method of METHODS) {
    const definition = getActionCatalog().get(method.action);
    if (resultDataOf(definition) !== 'summaries') gaps.push(`${method.id}: the data guard does not know what ${method.action} answers (app/agent/bridge/data-guard.js)`);
    const rule = SHAPED_INPUTS[method.action];
    if (rule === undefined
      || JSON.stringify(rule.fields({ cells: { field: 'made', categories: ['a'] } })) !== JSON.stringify(['made'])
      || JSON.stringify(rule.pages({ cells: 'page:Mine' })) !== JSON.stringify(['Mine'])) {
      gaps.push(`${method.id}: the data guard does not check the cells of ${method.action} against the groups an agent shaped`);
    }
  }
  noGaps(gaps);
});

test('every structure a method writes has a row of the first-class matrix', async () => {
  // The matrix (`tests/browser/compute-first-class.spec.mjs`) walks each row on a stored and on a computed
  // element; its rows are said once, where the spec and this test read them.
  const matrix = await import('./browser/helpers/compute-first-class.mjs').catch(() => null);
  assert.ok(Array.isArray(matrix?.FIRST_CLASS_MATRIX), `${METHODS.map(method => method.id).join(', ')}: no first-class matrix (tests/browser/helpers/compute-first-class.mjs FIRST_CLASS_MATRIX, a row a structure)`);
  const gaps = [];
  for (const method of METHODS) {
    for (const output of method.outputs) {
      if (!matrix.FIRST_CLASS_MATRIX.some(row => row.structure === output.structure)) gaps.push(`${method.id}: no first-class matrix row writes '${output.structure}'`);
    }
  }
  noGaps([...new Set(gaps)]);
});
