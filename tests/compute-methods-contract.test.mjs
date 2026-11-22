/**
 * Every method Compute offers (`assets/js/app/compute/methods/index.js`
 * `METHODS`) reaches everything a method must reach: its programs and its
 * kept kind, its form and its tips, its action with its versions, the
 * structures it writes in a saved history (every output any of its recipes
 * writes), what it stands for and the lines that ask for the same, its
 * plots, its validation test, its price, the docs, the data guard, and the
 * walk that holds a computed element to a stored one. A check that holds
 * over every recipe walks the method's parameter grid (`parameterGrid`),
 * each point resolved as a run resolves it, and is held also of a method
 * that uses every part of the vocabulary (`helpers/compute-example-method.mjs`). A method added later that lacks one of
 * them fails here with one sentence, which names the method and what to do.
 *
 * Each test is one of those; a gap is one line of its message.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { catalogDocument, createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { computeActions } from '../assets/js/app/actions/definitions/compute.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { SHAPED_INPUTS, SINGLE_CELL_COLUMN, SINGLE_CELL_STATISTICS, resultDataOf } from '../assets/js/app/agent/bridge/data-guard.js';
import * as geneSets from '../assets/js/app/analysis/shared/gene-sets.js';
import { PlotRegistry } from '../assets/js/app/analysis/shared/plot-registry-utils.js';
import { isSentenceCase } from '../assets/js/app/analysis/options/option-schema.js';
import { runChain } from '../assets/js/app/compute/chain.js';
import { recipeRows } from '../assets/js/app/compute/describe.js';
import {
  SHARED_OPTIONS, citesOf, defineMethod, keysAt, normalizedWords, outputsOf, parameterGrid, referenceOf, resolvedParams,
} from '../assets/js/app/compute/methods/define-method.js';
import {
  METHODS, METHOD_FAMILIES, SHARED_OPTIONS_HEADING, familiesWithMethods, guideHeading, headingAnchor, methodOf, methodTips, recipeOutcome,
} from '../assets/js/app/compute/methods/index.js';
import { flavorWords } from '../assets/js/app/compute/methods/highly-variable-genes.js';
import { passesOf } from '../assets/js/app/compute/price.js';
import { recipeOf } from '../assets/js/app/compute/recipe.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { openHistoryFile } from '../assets/js/app/session/history-file.js';
import { forgetKernelNs, priceChain } from '../assets/js/app/worker-pool/kernel-run.js';
import { STREAM_SLOTS } from '../assets/js/numerics/engine/inline.js';
import { AUTOMATIC_FLAVOR, CUTOFF_OPTIONS, HVG_FLAVORS, HVG_FLAVOR_IDS, orderOf, statisticsWritten } from '../assets/js/numerics/programs/hvg-flavors.js';
import { KEPT_CODE_FINGERPRINTS } from '../assets/js/data/anndata/transcode/kept-code-fingerprints.js';
import { loadPrograms } from '../assets/js/numerics/programs/index.js';
import { holdMachine } from '../assets/js/utils/machine.js';
import { computeReferencePath, recipeAt, referenceTarget, renderComputeReference } from '../scripts/generate-compute-reference.mjs';
import { sortedKeys } from '../scripts/generate-action-catalog.mjs';
import { codeDigest, computeKind, computeMethods, kernelModule, keptCodeClosure, keptKinds, sourceClosure } from '../scripts/kept-code-fingerprints.mjs';
import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { EXAMPLE_SPEC } from './helpers/compute-example-method.mjs';

/** The orders a ranked gene list is sorted in, by each of its statistics (`diagnostics.js` `rankedGenes`). */
const RANK_ORDERS = Object.freeze(['descending', 'ascending']);

const PROGRAMS = await loadPrograms();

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
    case 'select':
    case 'segmented': return entry.choices.find(choice => choice.value !== entry.default).value;
    case 'flags': return entry.default.length === entry.choices.length ? [] : entry.choices.map(choice => choice.value);
    case 'cells': return 'visible';
    case 'latent': return 'X_other';
    case 'graph': return 'other_graph';
    case 'expression': return 'layer:counts';
    case 'labeling': return 'sample';
    case 'genes': return 'other_genes';
    case 'result': return 'obs/other_result';
    default: throw new Error(`No other value is known for an option of kind ${entry.kind}: say one here.`);
  }
}

/** The option kinds whose value is chosen from the data: an agent is told what it names (`means`). */
const DATA_KINDS = Object.freeze(['latent', 'graph', 'expression', 'labeling', 'genes', 'result']);

/** The genes of the expression matrix a method is resolved for here, and the entries a cell holds. */
const GENES = 2_000;
const CELL_ENTRIES = 200;

/**
 * What a plan hands a kernel of the data (`resolve.js`), at `cells` cells:
 * a latent space of `width` columns and a graph of 40 entries a cell; a
 * matrix of `GENES` genes stored by genes, every one selected, normalised to
 * 10,000 by totals summed from it, of counts unless `holdsCounts` is false.
 */
const shapeAt = (cells, width, holdsCounts = true) => ({
  cells, width, entriesMost: cells * 40,
  expression: { genes: GENES, selected: GENES, entries: cells * CELL_ENTRIES, orientation: 'genes', holdsCounts, varAxis: 'var' },
  genesSelected: GENES, target_sum: 10_000, totals: { source: 'summed' },
});

/**
 * The data a method is resolved for here: latent spaces under the size the exact search runs at and over it, each
 * with a matrix of counts and one of values that are not counts (what an Automatic choice resolves by).
 */
const SHAPES = [800, 40_000].flatMap(cells => [true, false].map(holdsCounts => shapeAt(cells, 20, holdsCounts)));

/**
 * The passes of a method that reads the matrix, at a shape (`price.js`
 * `passesOf`), from the reader's facts of a matrix of that shape read from
 * this machine's disk; none for a method that reads no matrix.
 */
function passesAt(method, resolved, shape) {
  if (!method.inputs.some(input => input.kind === 'expression')) return {};
  const { genes, entries } = shape.expression;
  const bytes = entries * 8;
  const cost = { storedBytes: bytes, fetchBytes: 0, requests: 0, decodedBytes: bytes, keptBytes: 0, keepsBytes: 0, repeats: 'local', keepsBytesPerMs: null };
  const facts = {
    orientation: shape.expression.orientation, rows: shape.cells, varAxis: 'var', geneCount: genes, selected: genes, storedEntries: entries, storedRows: shape.cells,
    entries, entriesExact: true, largestMajor: Math.ceil(entries / genes), permuted: false, prefix: null, holdsCounts: true, cost,
    costAt: [0.1, 0.25, 0.5, 1].map(share => ({ cells: Math.ceil(shape.cells * share), storedBytes: bytes * share, fetchBytes: 0, decodedBytes: bytes * share })), held: null, storeKey: 'stored',
  };
  const selection = method.inputs.find(input => input.kind === 'genes');
  const inputs = Object.fromEntries(method.inputs.map(input => [input.role, { key: input.kind === 'genes' ? 'highly_variable' : null }]));
  return passesOf({ method, resolved, shape, inputs, facts, selection: selection === undefined ? null : { role: selection.role, facts, fed: false } });
}

/**
 * Each point of a method's grid as asked and as its recipe resolves it at each shape (the recipe's params over the
 * asked), where a run is not refused (a choice that models counts, on a matrix of none).
 */
function recipesOf(method) {
  return parameterGrid(method).flatMap(asked => SHAPES.flatMap(shape => {
    const params = recipeAt(method, asked, shape);
    return params === null ? [] : [{ asked, shape, params }];
  }));
}

/** The plot types the analyses and Compute draw: every module of `plots/types`, registered as it loads. */
async function plotTypes() {
  const dir = path.join(ROOT, 'assets/js/app/analysis/plots/types');
  for (const file of readdirSync(dir).filter(name => name.endsWith('.js')).sort()) await import(path.join(dir, file));
  return new Set(PlotRegistry.getAll().map(plot => plot.id));
}

/**
 * The gaps of a method over every recipe: the outputs a recipe writes
 * (each in the superset, each of the superset written by some recipe, an
 * output written only sometimes written and not), a select's Automatic
 * resolved, a summary list's length, the genes it ranks, its plots and
 * what they read, what it stands for and the lines that ask for the same.
 * `families`: the table of gene families an input of them names by key.
 */
function recipeGaps(method, plots, families = geneSets.QC_FAMILY_KEYS) {
  const gaps = [];
  const defaults = method.options.defaults();
  const recipes = recipesOf(method);
  const roles = new Set(method.superset.map(output => output.role));
  const written = new Set();
  for (const { asked, params } of recipes) {
    const writes = outputsOf(method, params).map(output => output.role);
    for (const role of writes) {
      written.add(role);
      if (!roles.has(role)) gaps.push(`${method.id}: a recipe writes '${role}', which is no output of its superset`);
    }
    for (const entry of method.options.entries) {
      if (Array.isArray(entry.choices) && entry.choices.some(choice => choice.value === 'auto') && params[entry.key] === 'auto') {
        gaps.push(`${method.id}: its recipe keeps ${entry.key} 'auto'; its kernel's resolve writes the choice it takes`);
      }
    }
    for (const entry of method.summary.filter(each => each.length !== null)) {
      const length = entry.length(params);
      if (!Number.isSafeInteger(length) || length < 0) gaps.push(`${method.id}: the summary list '${entry.key}' is ${String(length)} long at ${JSON.stringify(asked)}`);
    }
    if (method.ranked !== null) {
      const ranked = method.ranked(params);
      const flag = method.superset.find(output => output.role === ranked?.flag);
      if (flag === undefined || !writes.includes(flag.role)) gaps.push(`${method.id}: it ranks by the flag '${ranked?.flag}', which ${JSON.stringify(asked)} does not write`);
      if (!Array.isArray(ranked?.by) || !Array.isArray(ranked?.order) || ranked.by.length === 0 || ranked.by.length !== ranked.order.length
        || ranked.by.some(role => !writes.includes(role)) || ranked.order.some(order => !RANK_ORDERS.includes(order))) {
        gaps.push(`${method.id}: at ${JSON.stringify(asked)} it ranks by ${JSON.stringify(ranked?.by)} ${JSON.stringify(ranked?.order)}, not statistics it writes each with an order (${RANK_ORDERS.join(', ')})`);
      }
    }
    for (const diagnostic of method.diagnostics) {
      if (diagnostic.when !== null && diagnostic.when(params) !== true) continue;
      const unwritten = diagnostic.reads.elements.filter(role => !writes.includes(role));
      if (unwritten.length > 0) gaps.push(`${method.id}: its diagnostic '${diagnostic.id}' reads ${unwritten.join(', ')}, which ${JSON.stringify(asked)} does not write`);
    }
    // What it stands for at this recipe, called by the lines that ask for the same.
    let reference;
    try {
      reference = referenceOf(method, params);
    } catch (error) {
      gaps.push(`${method.id}: ${error.message}`);
      continue;
    }
    const call = Object.hasOwn(reference, 'paper') ? `${reference.call}(` : reference.package === 'scanpy' ? `sc.${reference.function}(` : `${reference.package}::${reference.function}(`;
    if (!method.code(params).includes(call)) gaps.push(`${method.id}: at ${JSON.stringify(asked)} its lines do not call ${call.slice(0, -1)}`);
  }
  for (const role of roles) if (!written.has(role)) gaps.push(`${method.id}: no recipe of its options writes '${role}'`);
  for (const output of method.outputs.filter(each => each.when !== null)) {
    const holds = recipes.map(({ params }) => output.when(params) === true);
    if (!holds.includes(true) || !holds.includes(false)) gaps.push(`${method.id}: its output '${output.role}' is written ${holds.includes(true) ? 'by every' : 'by no'} recipe of its options, so it needs no when`);
  }
  // An option scanpy has is said where it is not at its default, when scanpy is what the method stands for there and the option applies.
  for (const entry of method.options.entries) {
    if (entry.scanpy === null) continue;
    const asked = { ...defaults, [entry.key]: otherValue(entry) };
    // On counts and on values that are not counts: an Automatic choice can resolve to another reference on each.
    for (const shape of SHAPES.filter(each => each.cells === SHAPES[0].cells)) {
      const params = recipeAt(method, asked, shape);
      if (params === null || referenceOf(method, params)?.package !== 'scanpy' || !method.options.isVisible(entry.key, asked)) continue;
      if (!method.code(params).includes(`${entry.scanpy}=`)) gaps.push(`${method.id}: the scanpy line leaves out ${entry.key}`);
    }
  }
  for (const diagnostic of method.diagnostics) {
    if (!plots.has(diagnostic.plot)) gaps.push(`${method.id}: its diagnostic '${diagnostic.id}' is drawn as '${diagnostic.plot}', which no plot type of app/analysis/plots/types registers`);
  }
  for (const entry of method.options.entries) {
    if (DATA_KINDS.includes(entry.kind) && entry.means === undefined) gaps.push(`${method.id}: option ${entry.key} names what the data has and does not tell an agent what (means)`);
  }
  for (const input of method.inputs.filter(each => each.kind === 'families')) {
    const unknown = method.options.entry(input.option).choices.filter(choice => !Object.hasOwn(families ?? {}, choice.value));
    if (unknown.length > 0) gaps.push(`${method.id}: its gene families ${unknown.map(choice => choice.value).join(', ')} are no keys of QC_FAMILY_KEYS (app/analysis/shared/gene-sets.js)`);
  }
  return gaps;
}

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
      if (DATA_KINDS.includes(entry.kind) && entry.means === undefined) gaps.push(`${method.id}: option ${entry.key} names what the data has and does not tell an agent what (means)`);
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
      const type = entry.type === 'numbers' ? 'array' : entry.type;
      if (definition.result.properties[entry.key]?.type !== type) gaps.push(`${method.id}: its step does not answer the number '${entry.key}' its summary lists`);
      if (definition.result.required.includes(entry.key) !== (entry.when === null)) gaps.push(`${method.id}: its step requires the number '${entry.key}' ${entry.when === null ? 'not, though every recipe answers it' : 'though only some recipes answer it'}`);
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
        method, resolved, keys: keysAt(method, { params: { ...defaults, ...resolved.params } }).written, scope: { cells: null, n: shape.cells },
        // The matrix a method reads is in no one slot: its recipe names the one read (`X`).
        // Gene families are read by the patterns the recipe holds, a result by the element that names it and its keys.
        inputs: Object.fromEntries(method.inputs.map(input => [input.role, {
          ...(input.slot === null && input.kind === 'expression' ? { slot: 'X', key: null } : { key: 'key' }), from: { file: 'file' },
          ...(input.kind === 'families' ? { patterns: [] } : {}),
          ...(input.kind === 'result' ? { slot: 'obs', keys: {} } : {}),
        }])),
      });
      assert.ok(recipeRows(recipe).every(row => typeof row.name === 'string' && row.name !== '' && typeof row.value === 'string'), method.id);
      const { steps, methods: [own] } = runChain([{ method, resolved, shape, passes: passesAt(method, resolved, shape) }]);
      if (steps.length === 0 || steps.some(step => !method.kernel.programs.includes(step.program))) gaps.push(`${method.id}: its chain runs a program its kernel does not list`);
      const unknown = own.fills.filter(fill => !method.inputs.some(input => input.role === fill.role));
      if (unknown.length > 0) gaps.push(`${method.id}: its chain fills ${unknown.map(fill => fill.role).join(', ')}, which is no input of it`);
      for (const input of method.inputs) if (!own.fills.some(fill => fill.role === input.role)) gaps.push(`${method.id}: its chain reads nothing of its input '${input.role}'`);
      for (const role of Object.keys(own.gives)) if (!method.superset.some(output => output.role === role)) gaps.push(`${method.id}: its chain gives '${role}', which is no output of it`);
    }
    for (const input of method.inputs.filter(entry => entry.makes !== null)) {
      const maker = methodOf(input.makes.method);
      const shape = SHAPES[0];
      const made = maker.kernel.resolve(maker.options.defaults(), shape);
      const resolved = method.kernel.resolve(defaults, shape);
      const run = [
        { method: maker, resolved: made, shape, passes: passesAt(maker, made, shape) },
        { method, resolved, shape: { ...shape, entriesMost: null }, feeds: { [input.role]: { method: 0, output: input.makes.output } }, passes: passesAt(method, resolved, shape) },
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
    for (const output of method.superset) {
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
    for (const output of method.superset) {
      if (!held.has(output.structure)) gaps.push(`${method.id}: structure '${output.structure}' is in no result of history-golden (scripts/generate-history-golden.mjs)`);
    }
  }
  noGaps([...new Set(gaps)]);
});

test('every recipe of every method writes outputs it declares, ranks and plots what it writes, and its lines call what it stands for', async () => {
  const plots = await plotTypes();
  const gaps = [];
  for (const method of METHODS) {
    gaps.push(...recipeGaps(method, plots));
    const usual = recipeAt(method, method.options.defaults(), SHAPES[0]);
    if (method.code({ ...usual, cells: 'visible' }) === method.code(usual)) gaps.push(`${method.id}: its lines do not say the cells it is computed on`);
  }
  noGaps(gaps);
});

/** A summary a method's step could answer at a recipe: every number it lists, a small value of its type. */
function plantedSummary(method, params) {
  const out = {};
  for (const entry of method.summary) {
    if (entry.when !== null && entry.when(params) !== true) continue;
    out[entry.key] = entry.type === 'boolean' ? true : entry.type === 'numbers' ? Array.from({ length: entry.length(params) }, () => 0.25) : entry.type === 'integer' ? 3 : 0.5;
  }
  return out;
}

test('what a step says is said of the recipe that ran: its label from the recipe its outcome holds, no Automatic left in it, and the cites of that recipe apart by "; "', () => {
  const gaps = [];
  for (const method of METHODS) {
    const definition = getActionCatalog().get(method.action);
    const cites = new Map(method.cite.map(entry => [entry, []]));
    for (const { asked, shape, params } of recipesOf(method)) {
      const recipe = method.kernel.resolve(asked, shape).params;
      const said = recipeOutcome(method, asked, recipe);
      const outcome = { ...plantedSummary(method, params), ...said };
      const label = definition.describe(asked, outcome);
      // The step is said from its record alone: the outcome as the history keeps it (JSON) says the same.
      if (definition.describe(asked, JSON.parse(JSON.stringify(outcome))) !== label) gaps.push(`${method.id}: its label is not said again the same from the outcome its step keeps`);
      if (label !== method.describe(resolvedParams(method, asked, said.resolved), outcome)) gaps.push(`${method.id}: its step's label is not said from the recipe its outcome holds (resolved)`);
      // A choice left to Automatic is said as the choice the run took, never as Automatic.
      for (const entry of method.options.entries) {
        const automatic = entry.choices?.find(choice => choice.value === 'auto');
        if (automatic !== undefined && asked[entry.key] === 'auto' && params[entry.key] !== 'auto' && label.includes(automatic.label)) {
          gaps.push(`${method.id}: at ${JSON.stringify(asked)} its label says ${entry.key} is ${automatic.label} after its run took ${params[entry.key]}`);
        }
      }
      const chosen = citesOf(method, resolvedParams(method, asked, recipe));
      if (chosen.length === 0) gaps.push(`${method.id}: at ${JSON.stringify(asked)} its recipe cites nothing`);
      for (const entry of method.cite) cites.get(entry).push(chosen.includes(entry));
      if (said.cite !== chosen.map(entry => `${entry.text} doi:${entry.doi}`).join('; ')) gaps.push(`${method.id}: its step does not cite its recipe's references, each with its DOI, apart by "; "`);
    }
    // A cite of some recipes only says so (when), and is of some recipe and not of every one.
    for (const [entry, held] of cites) {
      if (entry.when !== null && (!held.includes(true) || !held.includes(false))) gaps.push(`${method.id}: its cite ${entry.doi} is ${held.includes(true) ? 'of every' : 'of no'} recipe of its options, so it needs no when`);
    }
  }
  noGaps(gaps);
});

test('the checks over every recipe hold of a method that uses every part of the vocabulary, and name what a broken one lacks', async () => {
  const plots = await plotTypes();
  const example = defineMethod(EXAMPLE_SPEC);
  // The example names gene families of a table of its own; the app's methods name the app's.
  const families = { mt: 'mito', ribo: 'ribo' };
  noGaps(recipeGaps(example, plots, families));
  const broken = defineMethod({
    ...EXAMPLE_SPEC,
    code: () => 'sc.pp.example(adata)',
    diagnostics: [{ id: 'spread', title: 'Shares by group', plot: 'no-such-plot', reads: { elements: ['pct.50'] } }],
    outputs: EXAMPLE_SPEC.outputs.map(output => (output.role === 'extra' ? { ...output, when: () => true } : output)),
    kernel: { ...EXAMPLE_SPEC.kernel, resolve: params => ({ ...EXAMPLE_SPEC.kernel.resolve(params), params: { ...EXAMPLE_SPEC.kernel.resolve(params).params, flavor: params.flavor } }) },
    options: EXAMPLE_SPEC.options.map(option => (option.key === 'groupby' ? { ...option, means: undefined } : option)),
  });
  const said = recipeGaps(broken, plots, {}).join('\n');
  for (const words of [
    /its recipe keeps flavor 'auto'/, /its lines do not call scry::exampleSelection/, /its lines do not call is_example/, /'no-such-plot', which no plot type/,
    /its diagnostic 'spread' reads pct.50, which .* does not write/, /its output 'extra' is written by every recipe of its options, so it needs no when/,
    /option groupby names what the data has and does not tell an agent what/, /its gene families mt, ribo are no keys of QC_FAMILY_KEYS/,
  ]) assert.match(said, words);
});

test('gene selection offers the flavours of its table, rules out without counts those that model them, and shows, records, writes and ranks by what each row says', () => {
  const method = methodOf('highly-variable-genes');
  const defaults = method.options.defaults();
  const said = counts => ({ matrixRead: () => ({ key: 'X', counts }) });
  const shape = holdsCounts => shapeAt(800, 20, holdsCounts);
  assert.deepEqual(method.options.entry('flavor').choices.map(choice => choice.value), [AUTOMATIC_FLAVOR, ...HVG_FLAVOR_IDS], 'Automatic, then each row');
  const flavorOptions = [...new Set(HVG_FLAVOR_IDS.flatMap(id => HVG_FLAVORS[id].options))];
  const statistics = method.superset.map(output => output.role).filter(role => !['highly_variable', 'record'].includes(role));
  for (const id of HVG_FLAVOR_IDS) {
    const row = HVG_FLAVORS[id];
    const asked = { ...defaults, flavor: id };
    assert.equal(method.options.refuse('flavor', id, asked, said(false)) !== null, row.needsCounts, `${id}: ruled out on a matrix of no counts exactly when it models counts`);
    assert.equal(method.options.refuse('flavor', id, asked, said(true)), null, `${id}: offered on counts`);
    for (const key of flavorOptions) assert.equal(method.options.isVisible(key, asked), row.options.includes(key), `${id}: shows ${key} exactly when it reads it`);
    for (const key of CUTOFF_OPTIONS) {
      assert.equal(method.options.isVisible(key, { ...asked, n_top_genes: null }), row.cutoffs, `${id}, no number of genes: shows ${key} exactly when it selects by cut-offs`);
      assert.equal(method.options.isVisible(key, asked), false, `${id}, a number of genes: no cut-off`);
    }
    for (const batch_key of [null, 'sample']) {
      const recipe = method.kernel.resolve({ ...asked, batch_key }, { ...shape(true), labeling: { categories: 3 } }).params;
      for (const key of flavorOptions) assert.equal(Object.hasOwn(recipe, key), row.options.includes(key), `${id}: its recipe holds ${key} exactly when it reads it`);
      const params = { ...asked, batch_key, ...recipe };
      const written = outputsOf(method, params).map(output => output.role).filter(role => statistics.includes(role));
      assert.deepEqual(written, statistics.filter(role => statisticsWritten(id, batch_key !== null).includes(role)), `${id}${batch_key === null ? '' : ' in batches'}: writes its row's statistics`);
      const order = orderOf(id, batch_key !== null);
      assert.deepEqual(method.ranked(params), { flag: 'highly_variable', by: order.map(key => key.by), order: order.map(key => (key.descending ? 'descending' : 'ascending')) }, `${id}: ranks as its row orders`);
    }
  }
  // A step says the flavour its recipe took, in its row's words, and the total the values were normalized to.
  const definition = getActionCatalog().get(method.action);
  for (const { asked, shape, params } of recipesOf(method)) {
    const label = definition.describe(asked, { selected: 3, ...recipeOutcome(method, asked, method.kernel.resolve(asked, shape).params) });
    assert.ok(label.includes(flavorWords(params.flavor)), `${JSON.stringify(asked)}: "${label}" says the flavour its recipe took (${params.flavor}) in its row's words`);
    if (params.target_sum !== undefined) assert.ok(label.includes(normalizedWords(params.target_sum)), `${JSON.stringify(asked)}: "${label}" says what its values were normalized to`);
  }
  // Automatic shows the options of the flavour it resolves to on the matrix the form says it reads.
  assert.equal(method.options.isVisible('n_bins', defaults, said(true)), false, 'Automatic on counts is the deviance, which reads no bins');
  assert.equal(method.options.isVisible('n_bins', defaults, said(false)), true, 'Automatic on values that are not counts is seurat');
  assert.equal(method.options.isVisible('min_mean', { ...defaults, n_top_genes: null }, said(true)), true, 'Automatic by cut-offs is seurat, on any matrix');
});

test('the method reference writes each method\'s lines from a recipe, its fence in the language of what the recipe stands for, and hands no Automatic choice to its lines or what they stand for', () => {
  const autos = [];
  const calls = [];
  const unresolved = (method, params, what) => {
    for (const entry of method.options.entries) {
      if (entry.choices?.some(choice => choice.value === 'auto') && params[entry.key] === 'auto') autos.push(`${method.id}: its ${what} got ${entry.key} 'auto'`);
    }
  };
  // Each method as the page reads it, its lines and what they stand for watched.
  const watched = METHODS.map(method => ({
    ...method,
    code: params => {
      unresolved(method, params, 'lines');
      const text = method.code(params);
      calls.push({ method, params, text });
      return text;
    },
    reference: method.reference === null ? null : params => {
      unresolved(method, params, 'reference');
      return method.reference(params);
    },
  }));
  const page = renderComputeReference(watched);
  noGaps(autos);
  const fences = [...page.matchAll(/^```(\w+)\n([\s\S]*?)\n```$/gm)].map(([, language, body]) => ({ language, body }));
  assert.ok(fences.length >= METHODS.length, 'a fence for every method at least');
  const gaps = [];
  for (const { language, body } of fences) {
    const call = calls.find(each => each.text === body);
    if (call === undefined) {
      gaps.push(`a ${language} fence holds lines no method wrote: ${body.split('\n')[0]}`);
      continue;
    }
    const reference = referenceOf(call.method, call.params);
    const expected = reference === null || Object.hasOwn(reference, 'paper') || reference.package === 'scanpy' ? 'python' : 'r';
    if (language !== expected) gaps.push(`${call.method.id}: a ${language} fence holds the lines of ${reference.package}::${reference.function}`);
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
        const shape = shapeAt(part, width);
        const run = [];
        for (const input of method.inputs.filter(entry => entry.makes !== null)) {
          const maker = methodOf(input.makes.method);
          const resolved = maker.kernel.resolve(maker.options.defaults(), shape);
          run.push({ method: maker, resolved, shape, passes: passesAt(maker, resolved, shape) });
        }
        const feeds = Object.fromEntries(method.inputs.filter(entry => entry.makes !== null).map((input, at) => [input.role, { method: at, output: input.makes.output }]));
        const resolved = method.kernel.resolve(method.options.defaults(), shape);
        run.push({ method, resolved, shape, feeds, passes: passesAt(method, resolved, shape) });
        const { steps } = runChain(run);
        const price = priceChain(steps);
        // What a run needs beside what it holds of its streams to read them once: its peak with every stream read on
        // each traversal. A smaller share may hold a stream where the room holds no traversal of a larger one, and is
        // the faster for it; in a chain of several such steps, which of them it holds can differ from share to share.
        const rereading = steps.map(step => ({
          ...step, streams: Object.fromEntries(Object.entries(step.streams ?? {}).map(([name, stream]) => [name, { ...stream, slots: Math.min(STREAM_SLOTS, stream.integers.blocks) }])),
        }));
        const needs = priceChain(rereading).peakBytes;
        if (price.ms === null) gaps.push(`${method.id}: a program of it states no rate, so it has no price before its first run`);
        else if (before !== null && (price.ms < before.ms || needs < before.needs)) {
          gaps.push(`${method.id}: a ${before.percent}% share of ${cells} cells is priced above a ${percent}% one (${before.ms} ms, ${before.needs} bytes against ${price.ms} ms, ${needs} bytes)`);
        }
        before = { percent, ms: price.ms, needs };
      }
    }
  }
  noGaps(gaps);
});

test('a traversal a run makes only where an earlier one found it needed is priced, and counted apart from those it always makes', t => {
  holdMachine({ cores: 8, gangWorkers: null, kernelNs: null });
  t.after(() => holdMachine(null));
  const method = methodOf('highly-variable-genes');
  // Cells enough for a traversal of more blocks than two slots hold.
  const shape = shapeAt(400_000, 24);
  const reads = flavor => {
    const resolved = method.kernel.resolve({ ...method.options.defaults(), flavor }, shape);
    const { steps } = runChain([{ method, resolved, shape, passes: passesAt(method, resolved, shape) }]);
    // Read on every traversal (its slots hold less than one): how many traversals read the matrix, at most and at least.
    const rereading = steps.map(step => ({
      ...step, streams: Object.fromEntries(Object.entries(step.streams ?? {}).map(([name, stream]) => {
        assert.ok(stream.integers.blocks > STREAM_SLOTS, 'more blocks than its slots hold');
        return [name, { ...stream, slots: STREAM_SLOTS }];
      })),
    }));
    const step = priceChain(rereading).steps[steps.findIndex(each => each.program.id === 'hvg-pass')];
    return [step.reads, step.fewestReads];
  };
  // seurat_v3 reads the values again only where a pair passed its clip; the deviance always reads them twice.
  assert.deepEqual(reads('seurat_v3'), [2, 1]);
  assert.deepEqual(reads('deviance'), [2, 2]);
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
    // A number named as one cell's own value (a median, a quantile) says so, and the guard withholds what says so.
    for (const entry of method.summary) {
      if (SINGLE_CELL_COLUMN.test(entry.key) && !entry.cellValue) gaps.push(`${method.id}: its summary number '${entry.key}' is named as one cell's own value and does not say so (cellValue: true)`);
      if (entry.cellValue && !SINGLE_CELL_STATISTICS[method.action]?.keys?.includes(entry.key)) gaps.push(`${method.id}: the data guard does not withhold '${entry.key}', one cell's own value`);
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
    for (const output of method.superset) {
      if (!matrix.FIRST_CLASS_MATRIX.some(row => row.structure === output.structure)) gaps.push(`${method.id}: no first-class matrix row writes '${output.structure}'`);
    }
  }
  noGaps([...new Set(gaps)]);
});
