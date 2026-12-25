/**
 * Every method Compute offers (`assets/js/app/compute/methods/index.js`
 * `METHODS`) reaches everything a method must reach: its programs and its
 * kept kind, its form and its tips, its action with its versions, the
 * structures it writes in a saved history (every output any of its recipes
 * writes), what it stands for and the lines that ask for the same, its
 * plots, its validation test, its price, the docs, the data guard, the
 * walk that holds a computed element to a stored one, and a round-trip case
 * (`tests/fixtures/anndata-round-trip.json`) for each writer and reader of
 * what it writes, whose structures name their homes in R objects and the
 * scanpy and Seurat calls that read them. A check that holds
 * over every recipe walks the method's parameter grid (`parameterGrid`),
 * each point resolved as a run resolves it, and is held also of two methods
 * that use, between them, every part of the vocabulary (`helpers/compute-example-method.mjs`). A method added later that lacks one of
 * them fails here with one sentence, which names the method and what to do.
 *
 * Each test is one of those; a gap is one line of its message.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { catalogDocument, createActionCatalog, toolNameOf } from '../assets/js/app/actions/catalog.js';
import { optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { computeActions } from '../assets/js/app/actions/definitions/compute.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';
import { SHAPED_INPUTS, SINGLE_CELL_COLUMN, SINGLE_CELL_STATISTICS, resultDataOf } from '../assets/js/app/agent/bridge/data-guard.js';
import { INSTRUCTION_SURFACES, instructionsFor } from '../assets/js/app/agent/instructions.js';
import * as geneSets from '../assets/js/app/analysis/shared/gene-sets.js';
import { PlotRegistry } from '../assets/js/app/analysis/shared/plot-registry-utils.js';
import { categoriesOfValue, isSentenceCase } from '../assets/js/app/analysis/options/option-schema.js';
import { runChain } from '../assets/js/app/compute/chain.js';
import { recipeRows } from '../assets/js/app/compute/describe.js';
import { memoryAllowanceBytes, setWorkingSet } from '../assets/js/data/memory-budget.js';
import {
  GESTURE_NEEDS, INPUT_KINDS, INPUT_PARTS, KERNEL_PARTS, MAKES_PARTS, METHOD_GESTURES, METHOD_PARTS, NAME_FORMS, SHARED_OPTIONS, SWEEP_PARTS, citesOf, gestureOptions, giveKernel, inputOfRole, inputsAt, isSharedOption, keysAt, makerParams,
  outputsOf, parameterGrid, referenceCall, referenceLanguage, referenceName, referenceOf, requireEveryInputKind, resolvedParams, rungParams, shownRung,
  stepTitle, supersetOf, sweepValues,
} from '../assets/js/app/compute/methods/define-method.js';
import {
  METHODS, METHOD_FAMILIES, SHARED_OPTIONS_HEADING, familiesWithMethods, guideHeading, headingAnchor, methodOf, methodTips, optionAnswers, recipeOutcome,
} from '../assets/js/app/compute/methods/index.js';
import { flavorWords } from '../assets/js/app/compute/methods/highly-variable-genes.js';
import { passesOf } from '../assets/js/app/compute/price.js';
import { cutStep } from '../assets/js/app/compute/ui/gestures/cut.js';
import { joinStep } from '../assets/js/app/compute/ui/gestures/join.js';
import { separateStep } from '../assets/js/app/compute/ui/gestures/separate.js';
import { recipeOf } from '../assets/js/app/compute/recipe.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { INPUT_FORMATS } from '../assets/js/data/input-formats.js';
import { openHistoryFile } from '../assets/js/app/session/history-file.js';
import { forgetKernelRuns } from '../assets/js/app/worker-pool/kernel-run.js';
import { STREAM_SLOTS } from '../assets/js/numerics/engine/inline.js';
import { callsKernels } from '../assets/js/numerics/program.js';
import { AUTOMATIC_FLAVOR, CUTOFF_OPTIONS, HVG_FLAVORS, HVG_FLAVOR_IDS, flavorRow, orderOf, statisticsWritten } from '../assets/js/numerics/programs/hvg-flavors.js';
import { KEPT_CODE_FINGERPRINTS } from '../assets/js/data/anndata/transcode/kept-code-fingerprints.js';
import { loadPrograms } from '../assets/js/numerics/programs/index.js';
import { exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { formatBytes } from '../assets/js/utils/format-units.js';
import { holdMachine } from '../assets/js/utils/machine.js';
import { categoriesRead, computeReferencePath, embeddingsRead, latentsRead, namesRead, recipeAt, referenceRead, referenceTarget, renderComputeReference, valuesRead } from '../scripts/generate-compute-reference.mjs';
import { sortedKeys } from '../scripts/generate-action-catalog.mjs';
import { ROUND_TRIP_CASES_PATH, roundTripCasesJson } from '../scripts/generate-round-trip-cases.mjs';
import { codeDigest, computeKind, kernelModule, keptCodeClosure, keptKindsOf, sourceClosure } from '../scripts/kept-code-fingerprints.mjs';
import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { defineExample } from './helpers/define-example.mjs';
import { priceChain } from './helpers/chain-price.mjs';
import { withEvenMajors } from './helpers/matrix-pass.mjs';
import { EXAMPLE_BATCH_GRAPH_SPEC, EXAMPLE_CORRECTION_SPEC, EXAMPLE_LAYOUT_SPEC, EXAMPLE_NETWORK_SPEC, EXAMPLE_PAIR_SPEC, EXAMPLE_REFERENCE_SPEC, EXAMPLE_SPEC, EXAMPLE_TISSUE_SPEC, EXAMPLE_VALUES_SPEC } from './helpers/compute-example-method.mjs';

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
      // One that may be nothing: its least, or more where its least is fewer cells or genes than any run takes.
      if (entry.default === null) return Math.min(entry.max ?? Infinity, Math.max(entry.min ?? 1, entry.integer === true ? 15 : 1));
      // A value its bounds and its own check take: one more or one less, else halfway to a bound or to 0.
      const within = value => (entry.min === undefined || value >= entry.min) && (entry.max === undefined || value <= entry.max)
        && (entry.above === undefined || value > entry.above) && (entry.integer !== true || Number.isSafeInteger(value))
        && (entry.check === undefined || entry.check(value, {}) === null);
      const candidates = [entry.default + 1, entry.default - 1, (entry.default + (entry.max ?? entry.default)) / 2, entry.default / 2];
      return candidates.find(value => value !== entry.default && within(value)) ?? entry.default + 1;
    }
    case 'boolean': return !entry.default;
    // Two features of the stated shape's matrix: what a method that reads names finds there.
    case 'text': return 'GENE1, GENE2';
    case 'select':
    case 'segmented': return entry.choices.find(choice => choice.value !== entry.default).value;
    case 'flags': return entry.default.length === entry.choices.length ? [] : entry.choices.map(choice => choice.value);
    case 'cells': return 'visible';
    case 'dataset': return 'another dataset';
    case 'latent': return 'X_other';
    case 'embedding': return 'X_tsne';
    case 'graph': return 'other_graph';
    case 'expression': return 'layer:counts';
    case 'labeling': return 'sample';
    case 'labelings': return ['clusters', 'sample'];
    case 'genes': return 'other_genes';
    case 'result': return 'obs/other_result';
    case 'cell': return { field: 'clusters', category: 'Ductal', cell: null };
    case 'categories': return { field: 'clusters', categories: ['Alpha', 'Beta'] };
    case 'order': return { field: 'sample', categories: ['s2'] };
    case 'variable': return { type: 'gene_expression', key: 'GENE3' };
    case 'comparison': return { field: 'clusters', reference: 'Alpha', test: 'Beta' };
    case 'pseudotime': return 'dpt_pseudotime';
    case 'gene-sets': return entry.single === true ? { name: 'other', genes: ['OTHER1', 'OTHER2'] } : [{ name: 'other', genes: ['OTHER1'] }];
    case 'numbers': return entry.preset?.value ?? [entry.min ?? (entry.above ?? 0) + 1];
    default: throw new Error(`No other value is known for an option of kind ${entry.kind}: say one here.`);
  }
}

/** The option kinds whose value a person types: a number, a list of numbers, a switch, a name. */
const TYPED_KINDS = Object.freeze(['number', 'numbers', 'boolean', 'text']);

/**
 * Whether an option's value is chosen from the data, so an agent is told what it names (`means`): every option kind
 * of `OPTION_KINDS` but those a person types, unless its declaration lists its values (`choices`). The options every
 * method has are said once, in the agents' instructions. A kind added to `OPTION_KINDS` is one whose values come from
 * the data until it is listed with the typed kinds.
 */
const namesData = entry => !isSharedOption(entry) && !TYPED_KINDS.includes(entry.kind) && !Array.isArray(entry.choices);

/** The genes of the expression matrix a method is resolved for here, and the entries a cell holds. */
const GENES = 2_000;
const CELL_ENTRIES = 200;

/**
 * What a plan hands a kernel of the data (`resolve.js`), at `cells` cells:
 * a latent space of `width` columns, a layout of `dims` dimensions (each
 * method is handed it by its embedding inputs' roles, `shapeFor`; its rows
 * not read: no sizes) and a graph of 40 entries a cell, with its distances beside it; a matrix of `GENES` genes stored by genes, every
 * one selected, normalised to 10,000 by totals summed from it, of counts
 * unless `holdsCounts` is false, on the genes of X (`varAxis` 'raw': of
 * raw's).
 */
const shapeAt = (cells, width, holdsCounts = true, dims = 2, varAxis = 'var') => ({
  cells, width, embedding: { key: dims === 2 ? 'X_umap' : 'X_umap_3d', dims }, entriesMost: cells * 40, distances: true,
  expression: { genes: GENES, selected: GENES, entries: cells * CELL_ENTRIES, orientation: 'genes', holdsCounts, varAxis },
  genesSelected: GENES, target_sum: 10_000, totals: { source: 'summed' },
});

/**
 * The data a method is resolved for here: latent spaces under the size the exact search runs at and over it, each
 * with a matrix of counts and one of values that are not counts (what an Automatic choice resolves by), and an
 * embedding of 2 dimensions and one of 3 (what a recipe of a method that reads one resolves by); counts of proteins,
 * normalized as their centered log ratio; and counts that are raw's (what an element on the genes of X alone is
 * written by).
 */
const SHAPES = [
  ...[800, 40_000].flatMap(cells => [true, false].flatMap(holdsCounts => [2, 3].map(dims => shapeAt(cells, 20, holdsCounts, dims)))),
  { ...shapeAt(800, 20), totals: { source: 'clr' } },
  shapeAt(800, 20, true, 2, 'raw'),
];

/**
 * Whether a labeling input of a method always reads a field: one that makes
 * clusters when the dataset has none (PAGA's groups), one a person must name
 * (`required`), and one whose Automatic falls back to the first categorical
 * field (`automatic: 'cluster'`, `'identity'`).
 */
const readsLabeling = (method, input) => input.kind === 'labeling'
  && (input.makes !== null || method.options.entry(input.option).required === true || ['cluster', 'identity'].includes(method.options.entry(input.option).automatic));

/** What the library's list counts of a file of each kind a method reads. */
const LIBRARY_COUNTS = Object.freeze({
  network: Object.freeze({ sources: 1_185, edges: 42_990, genes: 6_675 }),
  'ligand-receptor': Object.freeze({ pairs: 4_620, genes: 1_876, members: 10_379 }),
  'celltypist-model': Object.freeze({ types: 98, genes: 6_639, cells: 675_608 }),
  droplets: Object.freeze({ captures: 1, droplets: 1_088_029, genes: 20_293 }),
  'gene-positions': Object.freeze({ genes: 62_619, chromosomes: 24, arms: 46 }),
});

/** `shape` with each labeling `method` reads told by its input's role (`shape.labelings`, as the plan tells it): `labeling(input)`. */
const withLabelings = (method, shape, labeling) => ({
  ...shape,
  labelings: Object.fromEntries(method.inputs.filter(input => input.kind === 'labeling').map(input => [input.role, labeling(input)])),
});

/** A panel's centered log ratio, as a run names the values it was handed (`ValuesRecord`). */
const CLR_RECORD = Object.freeze({ normalize: true, log1p: true, totals: 'summed over 25 genes', field: null, target: { rule: 'clr', sum: 1, cells: null } });

/** What each value a cell that `method` reads was handed in (`shape.values`), where it reads one. */
function valuesFor(method, stated, asked) {
  const values = Object.entries(valuesRead(method, asked));
  if (values.length === 0) return {};
  return { values: Object.fromEntries(values.map(([role, { record }]) => [role, record === undefined ? {} : { record: stated.totals.source === 'clr' ? CLR_RECORD : null }])) };
}

/**
 * What the plan of `method` hands its kernel at a shape and the options
 * `asked` (its defaults where none are given): the shape, the matrices it
 * reads beside its own (as many entries), the embeddings it reads
 * (`embeddingsRead`), each labeling by its role: of 4 categories
 * where it always reads one (`readsLabeling`), else none, each value a
 * cell: a gene's as stored, a protein's as its centered log ratio; the
 * categories it reads, those a person must name placed before one is named;
 * and the names of the features to one that reads them (`namesRead`).
 */
const shapeFor = (method, stated, asked = method.options.defaults()) => {
  const { embedding: layout, ...rest } = stated;
  const required = method.inputs.find(input => input.kind === 'categories' && method.options.entry(input.option).required === true)?.option;
  const naming = required === undefined ? asked : { ...asked, [required]: asked[required] ?? otherValue(method.options.entry(required)) };
  const beside = method.inputs.filter(input => input.beside !== null);
  const matrices = beside.length === 0 ? rest : { ...rest, beside: Object.fromEntries(beside.map(input => [input.role, rest.expression])) };
  const read = method.inputs.some(input => input.kind === 'embedding') ? { ...matrices, embeddings: embeddingsRead(method, asked, layout) } : matrices;
  // A method that reads another dataset is told of it too.
  const shape = {
    ...read, ...latentsRead(method, asked, stated.width), ...valuesFor(method, stated, asked), ...categoriesRead(method, naming, stated.cells), ...namesRead(method, stated.expression.genes),
    ...referenceRead(method, asked, read, { labeling: { key: 'clusters', categories: 4 } }),
  };
  // A latent space compared with another, as the plan tells it where Automatic finds one or one is named.
  const second = method.inputs.find(input => input.against !== null);
  const compared = second === undefined ? shape : { ...shape, compared: asked[second.option] === false ? null : { key: asked[second.option] ?? 'X_before', against: 'X_latent' } };
  const grouped = method.inputs.some(input => input.kind === 'labeling')
    ? withLabelings(method, compared, input => (readsLabeling(method, input) ? { key: 'clusters', categories: 4 } : null))
    : compared;
  // A library file as the library's list counts it: CollecTRI's factors, edges and genes; LIANA consensus's pairs, their genes and their members; the types and genes of Immune_All_Low; the genes of Ensembl's human annotation.
  // One an option may name or none is read where it is named: no file lies beside this dataset.
  const files = method.inputs.filter(input => input.kind === 'library' && (method.options.entry(input.option).explicitNone === undefined || (asked[input.option] ?? false) !== false));
  if (files.length > 0) {
    const most = input => ({ counts: LIBRARY_COUNTS[method.options.entry(input.option).accepts], genes: shape.expression.genes });
    return { ...grouped, libraries: Object.fromEntries(files.map(input => [input.role, method.kernel.libraries[input.role].most(most(input), asked)])), room: 2 ** 32 };
  }
  const lists = method.inputs.filter(input => input.kind === 'geneList');
  if (lists.length === 0) return grouped;
  // Each gene list placed as the plan places one of 50 genes it found, its entries the cells' share of them.
  const genes = Array.from({ length: LISTED_GENES }, (_, gene) => `GENE${gene}`);
  const entries = Math.round(shape.expression.entries * (LISTED_GENES / shape.expression.genes));
  return { ...grouped, geneLists: Object.fromEntries(lists.map(input => [input.role, { genes, missing: [], entries }])) };
};

/** The genes of a gene list a shape places (`shapeFor`). */
const LISTED_GENES = 50;

/**
 * A method's recipe at `asked` on `shape` (`kernel.resolve`), or null where
 * the method cannot read the shape's matrix: it computes from counts and
 * that holds none ('needs-counts'), or writes a matrix beside it and `raw`
 * has no layers ('counts-in-raw'). Its kernel refuses the matrix, and the
 * plan says so. Any other refusal is the test's to see.
 */
function resolvedOn(method, asked, shape) {
  try {
    return method.kernel.resolve(asked, shape);
  } catch (error) {
    if (error instanceof KernelRefusal && error.code === 'needs-counts' && shape.expression?.holdsCounts === false) return null;
    if (error instanceof KernelRefusal && error.code === 'counts-in-raw' && shape.expression?.varAxis === 'raw') return null;
    throw error;
  }
}

/**
 * What a run of a method is asked with where nothing is chosen for it: its
 * defaults, with each option a person must name (a gene list to score, a
 * sample field) named as its parameter grid names it (`parameterGrid`):
 * by a value, not by a labeling's explicit none, so what it names is read.
 */
function usualAsked(method) {
  const defaults = method.options.defaults();
  const unnamed = method.options.entries.filter(entry => entry.required === true);
  if (unnamed.length === 0) return defaults;
  return parameterGrid(method).find(point => unnamed.every(entry => point[entry.key] !== null && point[entry.key] !== false)) ?? defaults;
}

/** Options that change no number: the result's name and what becomes of an earlier one of it, whether it is shown, and where a reference's name is looked up. */
const SAID_ELSEWHERE = new Set(['key_added', 'if_exists', 'show', 'reference_kind']);

/**
 * The passes of a method that reads the matrix, at a shape (`price.js`
 * `passesOf`), from the reader's facts of a matrix of that shape read from
 * this machine's disk, or, `fetched`, from a source that fetches it again on
 * each traversal (what the matrix's stored bytes cost a traversal to download);
 * none for a method that reads no matrix.
 */
function passesAt(method, resolved, shape, { fetched = false } = {}) {
  if (!method.inputs.some(input => input.kind === 'expression')) return {};
  const { genes, entries } = shape.expression;
  const bytes = entries * 8;
  const fetch = fetched ? bytes : 0;
  const cost = { storedBytes: bytes, fetchBytes: fetch, requests: 0, decodedBytes: bytes, keptBytes: 0, keepsBytes: 0, repeats: fetched ? 'fetch' : 'local', keepsBytesPerMs: null };
  const factsOf = selected => withEvenMajors({
    orientation: shape.expression.orientation, rows: shape.cells, varAxis: 'var', geneCount: genes, selected, storedEntries: entries, storedRows: shape.cells,
    entries: Math.ceil((entries * selected) / genes), entriesExact: true, permuted: false, prefix: null, holdsCounts: true, cost,
    costAt: [0.1, 0.25, 0.5, 1].map(share => ({ cells: Math.ceil(shape.cells * share), storedBytes: bytes * share, fetchBytes: fetch * share, decodedBytes: bytes * share })), held: null, storeKey: 'stored',
  });
  const facts = factsOf(genes);
  // The genes of a library file are as many as its shape says (`shape.libraries`), of a gene list and a selection every one.
  const selection = method.inputs.find(input => input.kind === 'genes' || input.kind === 'geneList' || method.kernel.libraries?.[input.role]?.selects === true);
  const selected = selection?.kind === 'library' ? factsOf(shape.libraries[selection.role].genes) : facts;
  const inputs = Object.fromEntries(method.inputs.map(input => [input.role, { key: input.kind === 'genes' ? 'highly_variable' : null }]));
  // A matrix of the reference is of the reference's facts: a stated reference is of the shape's size.
  const sources = method.inputs.some(input => input.source === 'reference') ? { reference: { facts, selection: null } } : undefined;
  const read = { facts, selection: selection === undefined ? null : { role: selection.role, facts: selected, fed: false } };
  // One read beside the matrix is of a matrix as large.
  const beside = Object.fromEntries(method.inputs.filter(input => input.beside !== null).map(input => [input.role, read]));
  return passesOf({ method, resolved, shape, inputs, sources, ...read, beside });
}

/**
 * Each point of a method's grid as asked and as its recipe resolves it at each shape (the recipe's params over the
 * asked), where a run is not refused (a choice that models counts, on a matrix of none).
 */
function recipesOf(method) {
  return parameterGrid(method).flatMap(asked => SHAPES.map(stated => shapeFor(method, stated, asked)).flatMap(shape => {
    const params = recipeAt(method, asked, shape);
    return params === null ? [] : [{ asked, shape, params }];
  }));
}

/** `shape` with the categories each order `asked` names first, as a plan places them (`first` of the labeling it orders, read where `asked` names its field). */
function orderedShape(method, asked, shape) {
  const labelings = { ...shape.labelings };
  for (const input of method.inputs.filter(each => each.order !== null)) {
    const read = labelings[input.role] ?? (asked[input.option] === null ? null : { key: asked[input.option], categories: 4 });
    const categories = asked[input.order]?.categories ?? [];
    labelings[input.role] = read === null ? null : { ...read, first: { categories, codes: categories.map((_, code) => code) } };
  }
  return method.inputs.some(input => input.order !== null) ? { ...shape, labelings } : shape;
}

/** What a kernel resolves of `asked` at `shape` (its params and its seed), or null where a run is refused. */
function resolvedAt(method, asked, shape) {
  try {
    const { params, seed } = method.kernel.resolve(asked, orderedShape(method, asked, shape));
    return JSON.stringify([params, seed]);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

/**
 * The options of a method that reach no recipe, so that two results that differ by one would share a recipe id. An
 * option of its own reaches the recipe when it names an input the plan reads, when it is handed on to the method that
 * makes an input (whose own option of that name is held here in turn), or when, at every point of the grid that shows it
 * and is not refused, a value other than the one asked changes what the kernel resolves (its params or its seed) at
 * some shape, or shows or hides an input's option: a kernel can drop it with one flavour alone. The options methods share reach it by the run's own rules: the cells are its scope, the name and what
 * happens when the key exists are its keys; Show when done is what the page does once the result is made, and is no
 * part of it.
 */
function unrecordedOptions(method) {
  const gaps = [];
  const grid = parameterGrid(method);
  // Each shape as it is, and where every labeling a run may do without is one the data holds.
  const shapes = SHAPES.map(stated => shapeFor(method, stated)).flatMap(shape => (shape.labelings === undefined ? [shape]
    : [shape, withLabelings(method, shape, input => shape.labelings[input.role] ?? { key: 'sample', categories: 4 })]));
  for (const entry of method.options.entries.filter(each => !isSharedOption(each))) {
    if (method.inputs.some(input => input.option === entry.key)) continue;
    // A sweep's list is in no recipe: each of its values is a run of its own, whose recipe records the option it sets.
    if (entry.key === method.sweep?.list) continue;
    const handed = method.inputs.filter(input => input.makes?.pass.includes(entry.key));
    for (const input of handed) {
      if (!methodOf(input.makes.method).options.keys.includes(entry.key)) gaps.push(`${method.id}: it hands its option ${entry.key} on to ${input.makes.method}, which has no option of that name`);
    }
    if (handed.length > 0) continue;
    const values = [...new Map([...grid.map(point => point[entry.key]), otherValue(entry)].map(value => [JSON.stringify(value), value])).values()];
    const dropped = grid.find(base => method.options.isVisible(entry.key, base) && shapes.some(shape => resolvedAt(method, base, shape) !== null) && !values.some(value => {
      if (JSON.stringify(value) === JSON.stringify(base[entry.key])) return false;
      const other = { ...base, [entry.key]: value };
      if (method.inputs.some(input => input.option !== null && method.options.isVisible(input.option, base) !== method.options.isVisible(input.option, other))) return true;
      return shapes.some(shape => {
        const [before, after] = [resolvedAt(method, base, shape), resolvedAt(method, other, shape)];
        return before !== null && after !== null && before !== after;
      });
    }));
    if (dropped !== undefined) {
      gaps.push(`${method.id}: its option ${entry.key} changes nothing its kernel resolves at ${JSON.stringify(dropped)}, names no input and is handed to no method that makes one, so two results that differ by it would share one recipe id; record it in its kernel's resolve`);
    }
  }
  return gaps;
}

/** The plot types the analyses and Compute draw: every module of `plots/types`, registered as it loads. */
async function plotTypes() {
  const dir = path.join(ROOT, 'assets/js/app/analysis/plots/types');
  for (const file of readdirSync(dir).filter(name => name.endsWith('.js')).sort()) await import(pathToFileURL(path.join(dir, file)).href);
  return new Set(PlotRegistry.getAll().map(plot => plot.id));
}

/**
 * The gaps of a method over every recipe: every option of it reaching the
 * recipe (`unrecordedOptions`), the outputs a recipe writes
 * (each in the recipe's superset, each of the superset and each family over
 * a list written by some recipe, an output written only sometimes written
 * and not), a select's Automatic
 * resolved, a summary list's length, the genes it ranks, its plots and
 * what they read, what it stands for and the lines that ask for the same.
 * `families`: the table of gene families an input of them names by key.
 */
function recipeGaps(method, plots, families = geneSets.QC_FAMILY_KEYS) {
  const gaps = unrecordedOptions(method);
  const defaults = method.options.defaults();
  const recipes = recipesOf(method);
  // The roles a declaration fixes, and the families over a list, whose instances only a recipe names.
  const roles = new Set([...method.superset.map(output => output.role), ...method.outputs.filter(output => output.each?.list !== undefined).map(output => output.role)]);
  const written = new Set();
  for (const { asked, params } of recipes) {
    const outputs = outputsOf(method, params);
    const writes = outputs.map(output => output.role);
    const superset = new Set(supersetOf(method, params).map(output => output.role));
    for (const output of outputs) {
      written.add(output.role);
      written.add(output.family);
      if (!superset.has(output.role)) gaps.push(`${method.id}: a recipe writes '${output.role}', which is no output of its superset`);
    }
    for (const entry of method.options.entries) {
      if (Array.isArray(entry.choices) && entry.choices.some(choice => choice.value === 'auto') && params[entry.key] === 'auto') {
        gaps.push(`${method.id}: its recipe keeps ${entry.key} 'auto'; its kernel's resolve writes the choice it takes`);
      }
    }
    // A list's length is of the recipe, and of the numbers listed before it: one of each here.
    const numbers = Object.fromEntries(method.summary.filter(each => each.length === null).map(({ key }) => [key, 1]));
    for (const entry of method.summary.filter(each => each.length !== null)) {
      const length = entry.length(params, numbers);
      if (!Number.isSafeInteger(length) || length < 0) gaps.push(`${method.id}: the summary list '${entry.key}' is ${String(length)} long at ${JSON.stringify(asked)}`);
    }
    if (method.ranked !== null) {
      const ranked = method.ranked(params);
      const flag = method.superset.find(output => output.role === ranked?.flag);
      // A ranking of every gene (flag null) marks none.
      if (ranked?.flag !== null && (flag === undefined || !writes.includes(flag.role))) gaps.push(`${method.id}: it ranks by the flag '${ranked?.flag}', which ${JSON.stringify(asked)} does not write`);
      if (!Array.isArray(ranked?.by) || !Array.isArray(ranked?.order) || ranked.by.length === 0 || ranked.by.length !== ranked.order.length
        || ranked.by.some(role => !writes.includes(role)) || ranked.order.some(order => !RANK_ORDERS.includes(order))) {
        gaps.push(`${method.id}: at ${JSON.stringify(asked)} it ranks by ${JSON.stringify(ranked?.by)} ${JSON.stringify(ranked?.order)}, not statistics it writes each with an order (${RANK_ORDERS.join(', ')})`);
      }
    }
    for (const diagnostic of method.diagnostics) {
      if (diagnostic.when !== null && diagnostic.when(params) !== true) continue;
      // A family over a list is read whole, by its role: written when the recipe writes an instance of it.
      const unwritten = diagnostic.reads.elements.filter(role => !writes.includes(role) && !outputs.some(output => output.family === role && output.role !== role));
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
    const call = `${referenceCall(reference)}(`;
    if (!method.code(params).includes(call)) gaps.push(`${method.id}: at ${JSON.stringify(asked)} its lines do not call ${call.slice(0, -1)}`);
    // Its details and compute.result title those lines by its name.
    const name = referenceName(reference);
    if (typeof name !== 'string' || name === '' || name.trim() !== name) gaps.push(`${method.id}: at ${JSON.stringify(asked)} what it stands for has no name in words (a package's row of REFERENCE_PACKAGES gives its name)`);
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
    for (const shape of SHAPES.filter(each => each.cells === SHAPES[0].cells).map(stated => shapeFor(method, stated))) {
      const params = recipeAt(method, asked, shape);
      if (params === null || referenceOf(method, params)?.package !== 'scanpy' || !method.options.isVisible(entry.key, asked)) continue;
      if (!method.code(params).includes(`${entry.scanpy}=`)) gaps.push(`${method.id}: the scanpy line leaves out ${entry.key}`);
    }
  }
  // An option the package has not is said too, by a line of its own or in a comment: the lines never pass for a recipe they leave part of out.
  for (const entry of method.options.entries) {
    if (entry.scanpy !== null || !['number', 'boolean', 'select', 'segmented', 'text'].includes(entry.kind) || SAID_ELSEWHERE.has(entry.key)) continue;
    const usual = usualAsked(method);
    const asked = { ...usual, [entry.key]: otherValue(entry) };
    if (!method.options.isVisible(entry.key, asked)) continue;
    const [before, after] = [usual, asked].map(each => recipeAt(method, each, shapeFor(method, SHAPES[0])));
    if (before === null || after === null || JSON.stringify(before) === JSON.stringify(after)) continue;
    if (method.code(before) === method.code(after)) gaps.push(`${method.id}: its lines say nothing of ${entry.key} at ${JSON.stringify(after[entry.key])}`);
  }
  for (const diagnostic of method.diagnostics) {
    if (!plots.has(diagnostic.plot)) gaps.push(`${method.id}: its diagnostic '${diagnostic.id}' is drawn as '${diagnostic.plot}', which no plot type of app/analysis/plots/types registers`);
  }
  for (const entry of method.options.entries) {
    if (namesData(entry) && entry.means === undefined) gaps.push(`${method.id}: option ${entry.key} names what the data has and does not tell an agent what (means)`);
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
  assert.throws(() => methodOf('no-such-method'), RangeError);
  const families = familiesWithMethods();
  assert.deepEqual(families.flatMap(family => family.methods), [...METHODS].sort((a, b) => METHOD_FAMILIES.findIndex(family => family.id === a.family) - METHOD_FAMILIES.findIndex(family => family.id === b.family)));
  assert.ok(families.every(family => family.methods.length > 0));
});

test('every program a method\'s kernel names is a program of the app; where it sums the cells\' totals, the method words their refusal of a missing value', () => {
  const gaps = [];
  for (const method of METHODS) {
    for (const program of method.kernel.programs) {
      if (!PROGRAMS.includes(program)) gaps.push(`${method.id}: its kernel names the program '${program?.id}', which numerics/programs/index.js does not list`);
    }
    if (method.kernel.programs.some(program => program.id === 'matrix-totals')) {
      const words = method.refusals['matrix-not-finite']?.({ count: 2 }) ?? '';
      if (!/^2 values of the matrix are .*choose another matrix/.test(words)) gaps.push(`${method.id}: its refusals do not word 'matrix-not-finite', which matrix-totals refuses a missing value with`);
    }
  }
  noGaps(gaps);
});

/** Whether one of the program modules of `covered` (paths under the web root) exports `program`. */
async function definedIn(covered, program) {
  for (const file of covered.filter(each => each.startsWith('assets/js/numerics/programs/'))) {
    if (Object.values(await import(pathToFileURL(path.join(ROOT, file)).href)).includes(program)) return true;
  }
  return false;
}

test('every method has a kept kind whose code is its kernel with every program it runs, and no words', async () => {
  const gaps = [];
  const kinds = await keptKindsOf(ROOT);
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
    // A program is reached where the module that defines it is (a module may define two: `neighbor-weights.js`).
    for (const program of method.kernel.programs) {
      if (!(await definedIn(covered, program))) gaps.push(`${method.id}: the code of ${kind} does not reach its program '${program.id}'`);
    }
    const words = covered.filter(file => file.startsWith('assets/js/app/compute/methods/'));
    if (words.length > 0) gaps.push(`${method.id}: its kernel imports ${words.join(', ')}; a reworded label would make every kept result again`);
    if (kinds[kind].assets.length > 0 !== method.kernel.programs.some(callsKernels)) gaps.push(`${method.id}: the kept kind ${kind} takes the kernels' binaries exactly when one of its programs calls them`);
  }
  noGaps(gaps);
});

test('every option has a sentence-case label, a default, its help, and what an agent needs to know of it', () => {
  const gaps = [];
  const tips = methodTips();
  for (const method of METHODS) {
    const defaults = method.options.defaults();
    // A root is chosen before a run: the defaults are a draft, whose required options may still be nothing.
    const draft = method.options.validate(defaults, undefined, null, { draft: true });
    if (!draft.valid) gaps.push(`${method.id}: its defaults are not values its options take (${draft.errors.join('; ')})`);
    // A method whose outputs no view shows and the data mapping takes no differently when asked has nothing to show.
    const shows = method.outputs.some(({ structure, mapped }) => ['color', 'embedding', 'components', 'overlay', 'graph', 'genes', 'gene'].includes(STRUCTURES[structure].lands) && mapped === null);
    for (const { key } of SHARED_OPTIONS) if (method.options.keys.includes(key) !== (key !== 'show' || shows)) gaps.push(`${method.id}: it ${shows || key !== 'show' ? 'lacks' : 'has'} the option '${key}'`);
    for (const entry of method.options.entries) {
      if (!isSentenceCase(entry.label)) gaps.push(`${method.id}: option ${entry.key} has the label '${entry.label}', which is not sentence case`);
      if (entry.default === undefined) gaps.push(`${method.id}: option ${entry.key} has no default`);
      if (tips[entry.tip]?.body?.[0] !== entry.help) gaps.push(`${method.id}: option ${entry.key} has no (i) tip '${entry.tip}'`);
      // What the tip registry asks of every tip (`tests/info-tips-contract.test.mjs`).
      else if (entry.help.length < 80) gaps.push(`${method.id}: the help of option ${entry.key} says too little to be useful (${entry.help.length} characters)`);
      if (entry.default === null && entry.defaultText === undefined) gaps.push(`${method.id}: option ${entry.key} is nothing by default and does not say what that means (defaultText)`);
      if (namesData(entry) && entry.means === undefined) gaps.push(`${method.id}: option ${entry.key} names what the data has and does not tell an agent what (means)`);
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

test('compute.options answers every option of every method as the registry holds it, and which of them its tool lists', () => {
  const definition = getActionCatalog().get('compute.options');
  assert.equal(definition.effect, 'read');
  assert.deepEqual(definition.params.properties.method.enum, METHODS.map(method => method.id));
  const tools = JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/mcp-tools.json'), 'utf8')).tools;
  for (const method of METHODS) {
    const options = optionAnswers(method);
    const problem = schemaProblem(definition.result, { method: method.id, options });
    assert.equal(problem, null, `${method.id}: what compute.options answers of it is not its result's schema: ${problem?.message}`);
    assert.deepEqual(options.map(option => option.key), method.options.keys, `${method.id}: every option, in the form's order`);
    const tool = tools.find(each => each.name === toolNameOf(method.action));
    assert.ok(tool !== undefined, `${method.id}: tests/fixtures/mcp-tools.json has no tool ${toolNameOf(method.action)}; run node scripts/generate-action-catalog.mjs`);
    const listed = tool.inputSchema.properties;
    const { properties } = getActionCatalog().get(method.action).params;
    for (const option of options) {
      const what = `${method.id}: ${option.key}`;
      const entry = method.options.entry(option.key);
      for (const said of ['label', 'kind', 'help', 'min', 'above', 'max', 'default']) assert.deepEqual(option[said], entry[said], `${what}: ${said}`);
      assert.equal(option.default_text, entry.defaultText, `${what}: what its default stands for`);
      assert.equal(option.in_tool, Object.hasOwn(listed, option.key), `${what}: whether its tool lists it; run node scripts/generate-action-catalog.mjs`);
      assert.equal(option.shared, SHARED_OPTIONS.some(shared => shared.key === option.key), `${what}: whether it is one methods share`);
      assert.ok(option.takes.length > 0, `${what}: the values it takes`);
      // The values and bounds it says are those its call is checked against (of each item of a list).
      const schema = properties[option.key];
      const allowed = (schema.items ?? schema).enum?.filter(value => value !== null);
      assert.deepEqual(option.values, allowed, `${what}: the only values it takes`);
      for (const [bound, word] of [['min', 'minimum'], ['above', 'exclusiveMinimum'], ['max', 'maximum']]) assert.equal(option[bound], (schema.items ?? schema)[word], `${what}: ${bound}`);
      for (const value of option.values ?? []) assert.ok(option.takes.includes(String(value)), `${what}: its words say ${value}`);
    }
  }
});

/** Whether `text` names `name` as a name of its own, not as the start of a longer one ("Palantir" in "Palantir map"). */
function namesAlone(text, name) {
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1] ?? '';
    const after = text.slice(at + name.length, at + name.length + 2);
    if (!/[\w-]/.test(before) && !/^[\w-]/.test(after) && !/^ \w/.test(after)) return true;
  }
  return false;
}

test('the agents\' instructions name every method', () => {
  const gaps = [];
  for (const surface of INSTRUCTION_SURFACES) {
    const text = instructionsFor(surface);
    for (const method of METHODS) if (!namesAlone(text, method.title)) gaps.push(`${method.id}: the ${surface} instructions do not name ${method.title} (app/agent/instructions.js)`);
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
    // An option that says nothing to an agent beyond its name carries its tip's words for people (`x-doc`), and none for a tool;
    // one of More options that says nothing to an agent, and is not one methods share, is left out of the tool (`x-tool`).
    const derived = Object.fromEntries(method.options.entries.map(entry => {
      const schema = optionParamSchema(entry, { labelled: false });
      const tuning = entry.group !== 'essentials' && entry.means === undefined && !SHARED_OPTIONS.some(option => option.key === entry.key);
      return [entry.key, { ...schema, default: entry.default, ...(schema.description === undefined ? { 'x-doc': entry.help } : {}), ...(tuning ? { 'x-tool': false } : {}) }];
    }));
    if (JSON.stringify(definition.params.properties) !== JSON.stringify(derived) || (definition.params.required ?? []).length > 0) gaps.push(regenerate);
    if (!definition.prepares || !definition.rerun || definition.effect !== 'state' || !definition.touches.includes('computed') || !definition.reads.includes('computed')) {
      gaps.push(`${method.id}: ${method.action} is a step that prepares its result, can be run again, and reads and changes the computed results`);
    }
    if (JSON.stringify(kept.find(action => action.type === method.action)) !== JSON.stringify(sortedKeys(JSON.parse(JSON.stringify(document.find(action => action.type === method.action)))))) gaps.push(regenerate);
    // A method with a sweep answers a run of one value or a ladder (`oneOf`): a run's numbers, and each rung's, are the same.
    const forms = method.sweep === null ? [definition.result] : [definition.result.oneOf[0], definition.result.oneOf[1]?.properties.rungs.items];
    if (method.sweep !== null && (definition.result.oneOf?.length !== 2 || forms[1] === undefined)) gaps.push(`${method.id}: it declares a sweep, and its step does not answer a run of one value or a ladder of rungs`);
    for (const form of forms.filter(each => each !== undefined)) {
      for (const entry of method.summary) {
        const type = { numbers: 'array', names: 'array', share: 'number' }[entry.type] ?? entry.type;
        if (form.properties[entry.key]?.type !== type) gaps.push(`${method.id}: its step does not answer the number '${entry.key}' its summary lists`);
        if (form.required.includes(entry.key) !== (entry.when === null)) gaps.push(`${method.id}: its step requires the number '${entry.key}' ${entry.when === null ? 'not, though every recipe answers it' : 'though only some recipes answer it'}`);
      }
    }
    if (!existsSync(path.join(ROOT, 'tests/fixtures/action-versions', `${method.action}@${definition.version}.json`))) {
      gaps.push(`${method.id}: no kept shape of version ${definition.version} of ${method.action}; run node scripts/generate-action-versions.mjs`);
    }
  }
  noGaps(gaps);
});

test('every method resolves to a recipe it can say in words, a chain the engine prices, and a key for each output', () => {
  const gaps = [];
  for (const method of METHODS) {
    const defaults = usualAsked(method);
    for (const shape of SHAPES.map(stated => shapeFor(method, stated, defaults))) {
      const resolved = resolvedOn(method, defaults, shape);
      if (resolved === null) continue;
      // A Seurat object keeps a table of the genes where it keeps a record (`misc`): under one key the second would be written over the first.
      const { written } = keysAt(method, { params: { ...defaults, ...resolved.params } });
      const slotted = slot => outputsOf(method, resolved.params).filter(output => STRUCTURES[output.structure].slot === slot).map(output => written[output.role]).filter(key => key !== undefined);
      const shared = slotted('varm').filter(key => slotted('uns').includes(key));
      if (shared.length > 0) gaps.push(`${method.id}: it writes ${shared.map(key => `varm['${key}'] and uns['${key}']`).join(', ')} under one key`);
      // Of a matrix of estimated counts, and a reference of one, a recipe says so.
      const estimated = of => (of?.expression == null ? of : { ...of, expression: { ...of.expression, estimated: true } });
      const onEstimated = resolvedOn(method, defaults, { ...estimated(shape), ...(shape.reference == null ? {} : { reference: estimated(shape.reference) }) });
      const unlabelled = Object.keys({ ...resolved.params, ...onEstimated?.params }).filter(key => !method.options.keys.includes(key) && !Object.hasOwn(method.recorded, key));
      if (unlabelled.length > 0) gaps.push(`${method.id}: its recipe records ${unlabelled.join(', ')} with no label (recorded)`);
      const recipe = recipeOf({
        method, resolved, keys: keysAt(method, { params: { ...defaults, ...resolved.params } }).written, scope: { cells: null, n: shape.cells },
        // The matrix a method reads is in no one slot: its recipe names the one read (`X`).
        // Gene families are read by the patterns the recipe holds, a result by the element that names it and its keys.
        // A list of labelings is read as each labeling the shape holds, by its instance's role (`labels.0`).
        inputs: Object.fromEntries(inputsAt(method, Object.keys(shape.reference?.labelings ?? {})).map(input => [input.role, {
          ...(input.slot === null && input.kind === 'expression' ? { slot: 'X', key: null } : { key: 'key' }), from: { file: 'file' },
          ...(input.kind === 'families' ? { patterns: [] } : {}),
          ...(input.kind === 'result' ? { slot: 'obs', keys: {} } : {}),
          // A library file is no element of the dataset: named by its digest, in no slot.
          ...(input.kind === 'library' ? { slot: undefined, key: null, from: { library: 'f'.repeat(64) } } : {}),
        }])),
      });
      const rows = recipeRows(recipe);
      assert.ok(rows.every(row => typeof row.name === 'string' && row.name !== '' && typeof row.value === 'string' && row.value !== 'null'), `${method.id}: each row says its value in words`);
      // Each row is a thing of its own: an input named by an option is said in that option's row.
      const twice = rows.map(row => row.name).filter((name, at, names) => names.indexOf(name) !== at);
      const named = `${method.id}: its recipe's rows name ${[...new Set(twice)].join(', ')} more than once (app/compute/describe.js recipeRows)`;
      if (twice.length > 0 && !gaps.includes(named)) gaps.push(named);
      const { steps, methods: [own] } = runChain([{ method, resolved, shape, passes: passesAt(method, resolved, shape) }]);
      if (steps.length === 0 || steps.some(step => !method.kernel.programs.includes(step.program))) gaps.push(`${method.id}: its chain runs a program its kernel does not list`);
      const unknown = own.fills.filter(fill => inputOfRole(method, fill.role) === undefined);
      if (unknown.length > 0) gaps.push(`${method.id}: its chain fills ${unknown.map(fill => fill.role).join(', ')}, which is no input of it`);
      // An input whose option the defaults hide, or set to its explicit none, is read by no recipe of them; one its
      // kernel is sized by is read on the page before the chain (`kernel.sizedBy`), where its chain may read it again or
      // need nothing more of it.
      const read = method.inputs.filter(input => input.option === null || (method.options.isVisible(input.option, defaults) && defaults[input.option] !== false));
      const sizedRoles = method.kernel.sizedBy?.roles ?? [];
      for (const input of read) {
        const filled = own.fills.some(fill => fill.role === input.role || inputOfRole(method, fill.role)?.family === input.role);
        if (!filled && !sizedRoles.includes(input.role)) gaps.push(`${method.id}: its chain reads nothing of its input '${input.role}'`);
      }
      const superset = supersetOf(method, { ...defaults, ...resolved.params });
      for (const role of Object.keys(own.gives)) if (!superset.some(output => output.role === role)) gaps.push(`${method.id}: its chain gives '${role}', which is no output of it`);
      if (method.kernel.sizedBy !== undefined) {
        const ungrouped = withLabelings(method, shape, input => (input.none === null ? shape.labelings[input.role] : null));
        gaps.push(...sizedGaps(method, defaults, ungrouped));
        // Grouped by a labeling it is sized by, where one is named.
        for (const input of method.inputs.filter(each => each.kind === 'labeling' && method.kernel.sizedBy.roles.includes(each.role))) {
          gaps.push(...sizedGaps(method, { ...defaults, [input.option]: 'sample' }, { ...ungrouped, labelings: { ...ungrouped.labelings, [input.role]: { key: 'sample', categories: 4 } } }));
        }
      }
    }
    gaps.push(...madeFirstGaps(method));
  }
  noGaps(gaps);
});

/**
 * The gaps of a kernel sized by what it reads (`kernel.sizedBy`) at the
 * options asked and a shape: the series its sizing's time is measured in and its time a cell,
 * and its chain laid out at the sizes made of the values a plan reads of
 * its inputs (`shape.sized`; planted rows, and each cell's group where a
 * labeling is read), as the run lays it out, priced.
 */
function sizedGaps(method, asked, shape) {
  const gaps = [];
  const { series, cellNs } = method.kernel.sizedBy.measured(shape);
  if (typeof series !== 'string' || series === '' || !(cellNs > 0 && Number.isFinite(cellNs))) {
    gaps.push(`${method.id}: its kernel's sizedBy.measured gives ${JSON.stringify({ series, cellNs })} at ${JSON.stringify(shape.embeddings)}, not the series its sizing is measured in and a time a cell over 0`);
  }
  const rng = makeStream(5);
  // A field is read where its option names one: a labeling that must be named always, any other where the shape groups
  // the cells; the field of the categories read where the shape places them (`categoriesRead`).
  const fieldRead = input => {
    const value = asked[input.option];
    const entry = method.options.entry(input.option);
    // The field of the categories read, those beside them too.
    if (input.kind === 'categories') return shape.categories === undefined ? null : Int32Array.from({ length: shape.cells }, (_, cell) => cell % shape.categories.all.length);
    // Several fields are read as a list, one a field named; none named, none.
    if (input.kind === 'labelings') return (value || []).map((_, at) => Int32Array.from({ length: shape.cells }, (__, cell) => Math.floor(cell / 4 ** (at + 1)) % 4));
    // Nothing named that reads nothing (None, one that must be named, an explicit none), or a field left to Automatic
    // where the shape groups no cells.
    const labeling = shape.labelings?.[input.role] ?? null;
    const none = value === false || (value === null && (input.kind !== 'labeling' || entry.automatic === 'none' || entry.required === true || labeling === null));
    return none ? null : Int32Array.from({ length: shape.cells }, (_, cell) => cell % (labeling?.categories ?? 4));
  };
  const read = Object.fromEntries(method.kernel.sizedBy.roles.map(role => {
    const input = method.inputs.find(each => each.role === role);
    if (input.kind === 'embedding') return [role, exampleLatent(rng, shape.cells, shape.embeddings[role].dims)];
    return [role, fieldRead(input)];
  }));
  const namesOf = codes => Array.from({ length: Math.max(...codes) + 1 }, (_, code) => `v${code}`);
  const names = Object.fromEntries(Object.entries(read).map(([role, codes]) => [role, Array.isArray(codes) ? codes.map(namesOf) : codes instanceof Int32Array ? namesOf(codes) : null]));
  const steps = method.kernel.sizedBy.sizes(shape, read, names);
  let step;
  do step = steps.next(); while (step.done !== true);
  const sized = { ...shape, sized: step.value };
  let resolved;
  let chain;
  try {
    resolved = method.kernel.resolve(asked, sized);
    ({ steps: chain } = runChain([{ method, resolved, shape: sized, passes: passesAt(method, resolved, sized) }]));
  } catch (error) {
    // Planted codes alike in every field can be data the kernel refuses in its own words (a covariate of the samples
    // that decides their condition): no chain to price, and no gap.
    if (error instanceof KernelRefusal && Object.hasOwn(method.refusals, error.code)) return gaps;
    throw error;
  }
  if (priceChain(chain).ms === null) gaps.push(`${method.id}: its chain laid out at the sizes its kernel made has no price`);
  return gaps;
}

/**
 * The gaps of a method read after what makes its inputs, in one run: each
 * maker at the options the run gives it (`makerParams`: its defaults, the
 * options handed on, and those the method sets, `makes.sets`), and the
 * method reading what that run made where it lies.
 */
function madeFirstGaps(method) {
  const gaps = [];
  // Its defaults, with each option a person must name named: a run asks no other.
  const defaults = usualAsked(method);
  for (const input of method.inputs.filter(entry => entry.makes !== null)) {
    const maker = methodOf(input.makes.method);
    const shape = shapeFor(method, SHAPES[0]);
    const asked = makerParams(maker, input, defaults, shape.cells);
    const { errors } = maker.options.validate(asked);
    if (errors.length > 0) {
      gaps.push(`${method.id}: the options it runs ${maker.id} with for its input '${input.role}' are not ones ${maker.id} takes: ${errors.join(' ')}`);
      continue;
    }
    let made;
    try {
      made = maker.kernel.resolve(asked, shapeFor(maker, shape));
    } catch (error) {
      gaps.push(`${method.id}: ${maker.id} at the options it runs it with for its input '${input.role}' (${JSON.stringify(asked)}) is refused: ${error.message}`);
      continue;
    }
    // What the run makes is linked: a graph so made has no size handed over, a labeling no categories known yet.
    const fed = input.kind === 'graph' ? { ...shape, entriesMost: null } : input.kind === 'labeling' ? { ...shape, labelings: { ...shape.labelings, [input.role]: { ...shape.labelings[input.role], categories: null } } } : shape;
    const resolved = method.kernel.resolve(defaults, fed);
    // Every input the same maker makes at the same options is read of that one run (`resolve.js` plans a maker once),
    // a graph read for its distances the distances it made.
    const together = method.inputs.filter(other => other.makes?.method === input.makes.method && JSON.stringify(makerParams(maker, other, defaults, shape.cells)) === JSON.stringify(asked));
    const outputOf = other => (other.distances && maker.outputs.some(output => output.role === 'distances') ? 'distances' : other.makes.output);
    const run = [
      { method: maker, resolved: made, shape: shapeFor(maker, shape), passes: passesAt(maker, made, shape) },
      { method, resolved, shape: fed, feeds: Object.fromEntries(together.map(other => [other.role, { method: 0, output: outputOf(other) }])), passes: passesAt(method, resolved, shape) },
    ];
    const { steps, methods: [, own] } = runChain(run);
    if (!own.steps.some(step => Object.values(steps[step].links).some(link => link.step < own.steps[0]))) gaps.push(`${method.id}: after ${maker.id} in one run it does not read the ${input.kind} that run made where it lies`);
  }
  return gaps;
}

test('a kernel sized by what it reads is sized and priced over the grid, a maker a method sets runs at what it sets, and a broken one is named', () => {
  const density = methodOf('embedding-density');
  const shape = shapeFor(density, SHAPES[0]);
  assert.deepEqual(shape.labelings, { groups: null });
  assert.deepEqual(sizedGaps(density, density.options.defaults(), shape), []);
  const unmeasured = { ...density, kernel: { ...density.kernel, sizedBy: { ...density.kernel.sizedBy, measured: () => ({ series: '', cellNs: 0 }) } } };
  assert.match(sizedGaps(unmeasured, density.options.defaults(), shape).join('\n'), /embedding-density: its kernel's sizedBy.measured gives .* not the series its sizing is measured in and a time a cell over 0/);
  // t-SNE's own neighbors are made at the options it sets; neighbors of one cell are none a run takes.
  const tsne = methodOf('tsne');
  assert.deepEqual(madeFirstGaps(tsne), []);
  const planted = {
    ...tsne,
    inputs: tsne.inputs.map(input => (input.makes?.sets === undefined ? input : { ...input, makes: { ...input.makes, sets: () => ({ n_neighbors: 1, key_added: 'tsne_neighbors' }) } })),
  };
  assert.match(madeFirstGaps(planted).join('\n'), /tsne: the options it runs neighbors with for its input 'graph' are not ones neighbors takes: .*/);
});

test('every structure a method writes is a structure, and a saved history holds a result of it and of the method', async () => {
  const gaps = [];
  // Each output a method declares, a family over a list too (its instances are a recipe's, its structure the declaration's).
  for (const method of METHODS) {
    for (const output of method.outputs) {
      if (!Object.hasOwn(STRUCTURES, output.structure)) gaps.push(`${method.id}: structure '${output.structure}' is not in app/compute/structures.js`);
    }
  }
  // The golden histories are what Python and R are held to, of one modality and of two: each structure is written by them once it is in one.
  // Each method has a result of its own there too: its keys, records and words (the methods paragraph, the pseudocode)
  // are what the packages write and say of it.
  const held = new Set();
  const methods = new Set();
  for (const name of ['history-golden', 'history-golden-mudata']) {
    const file = await openHistoryFile(new Blob([readFileSync(path.join(ROOT, `tests/fixtures/${name}.cellucid-session`))]), { signal: null, onProgress: null });
    const eager = await file.readEager();
    const rest = await file.readRest();
    const pool = new Map([...eager.values, ...(rest.values ?? new Map())]);
    for (const history of eager.history.histories) {
      for (const step of history.steps) {
        const value = pool.get(step.after?.computed);
        for (const result of value?.results ?? []) {
          methods.add(result.method);
          for (const element of result.elements) held.add(element.structure);
        }
      }
    }
  }
  for (const method of METHODS) {
    if (!methods.has(method.id)) gaps.push(`${method.id}: no result of it in a golden history (scripts/generate-history-golden.mjs)`);
    for (const output of method.outputs) {
      if (!held.has(output.structure)) gaps.push(`${method.id}: structure '${output.structure}' is in no result of a golden history (scripts/generate-history-golden.mjs)`);
    }
  }
  noGaps([...new Set(gaps)]);
});

/**
 * Each writer › reader reading a round-trip case makes: the last writer read by the case's readers, against the case's
 * expectation, and a writer whose output the next step reads (`reads`), against that step's.
 */
function roundTripReadings(entry) {
  const readings = [];
  entry.steps.forEach((step, at) => {
    const next = entry.steps[at + 1];
    if (next?.reads !== undefined) readings.push({ writer: step.writer, reader: next.reads, expect: step.expect });
  });
  for (const reader of entry.readers) readings.push({ writer: entry.steps.at(-1).writer, reader, expect: entry.expect });
  return readings;
}

/**
 * What each golden of the round-trip table runs, from its expected file: the methods of its results and the
 * structures of every element they write (those an apply later replaces or takes off too).
 */
function goldenRuns(table) {
  const runs = new Map();
  for (const [id, { expected }] of Object.entries(table.sessions)) {
    const { computed } = JSON.parse(readFileSync(path.join(ROOT, 'tests', 'fixtures', expected), 'utf8'));
    const written = [computed?.elements ?? {}, ...Object.values(computed?.replaced ?? {}), ...Object.values(computed?.removed ?? {})];
    runs.set(id, {
      methods: new Set((computed?.results ?? []).map(result => result.method)),
      structures: new Set(written.flatMap(elements => Object.values(elements).map(element => element.structure))),
    });
  }
  return runs;
}

/**
 * Every input format a reader opens, method and structure with no round-trip case for a writer › reader pair that
 * applies to it, one line each. A pair applies to an input it takes (`pairs`), and, when its writer applies a
 * golden, to each method and structure a golden of its inputs runs; a case covers a method or structure when the
 * expectation its reader holds has an element of it (one an apply took off included).
 */
function roundTripGaps(table, runs) {
  const gaps = [];
  const formats = new Set(Object.values(table.inputs).map(input => input.format));
  for (const format of INPUT_FORMATS) {
    if (format.refusal === undefined && !formats.has(format.id)) gaps.push(`input format '${format.id}': no input of the round-trip table (scripts/generate-round-trip-cases.mjs INPUTS)`);
  }
  const readings = table.cases.flatMap(entry => roundTripReadings(entry).map(reading => ({ ...reading, input: entry.input })));
  for (const { writer, reader, inputs } of table.pairs) {
    const read = readings.filter(reading => reading.writer === writer && reading.reader === reader);
    for (const input of inputs) {
      if (!read.some(reading => reading.input === input)) gaps.push(`input '${input}': no case where ${writer} writes it and ${reader} reads it`);
    }
    if (!table.writers[writer].applies) continue;
    const sessions = [...new Set(inputs.map(input => table.inputs[input].session).filter(session => session !== null))];
    const held = read.map(reading => table.expectations[reading.expect]).filter(expectation => expectation !== undefined)
      .flatMap(expectation => [...Object.values(expectation.elements), ...Object.values(expectation.absent)]);
    for (const method of METHODS) {
      if (sessions.some(session => runs.get(session).methods.has(method.id)) && !held.some(element => element.method === method.id)) {
        gaps.push(`method ${method.id}: no case where ${writer} writes its elements and ${reader} reads them (${sessions.join(', ')})`);
      }
    }
    for (const structure of Object.keys(STRUCTURES)) {
      if (sessions.some(session => runs.get(session).structures.has(structure)) && !held.some(element => element.structure === structure)) {
        gaps.push(`structure ${structure}: no case where ${writer} writes an element of it and ${reader} reads it (${sessions.join(', ')})`);
      }
    }
  }
  return gaps;
}

test('every input format, method and structure has a round-trip case for each writer › reader pair that applies to it, and a gap names what is missing', async () => {
  const text = readFileSync(ROUND_TRIP_CASES_PATH, 'utf8');
  const table = JSON.parse(text);
  const runs = goldenRuns(table);
  // Every structure a method writes is written by a golden the table runs, so each meets its pairs.
  const ran = new Set([...runs.values()].flatMap(run => [...run.structures]));
  noGaps([...new Set(METHODS.flatMap(method => method.outputs.map(output => output.structure)))].filter(structure => !ran.has(structure))
    .map(structure => `structure ${structure}: written by no golden of the round-trip table`));
  noGaps(roundTripGaps(table, runs));
  // A method whose elements no case reads is named for each pair it lacks.
  const [method] = METHODS.filter(each => runs.get('golden').methods.has(each.id));
  const without = JSON.parse(text);
  for (const expectation of Object.values(without.expectations)) {
    for (const held of [expectation.elements, expectation.absent]) {
      for (const [name, element] of Object.entries(held)) if (element.method === method.id) delete held[name];
    }
  }
  assert.ok(roundTripGaps(without, runs).some(gap => gap.startsWith(`method ${method.id}: no case where copy writes its elements and web reads them`)), method.id);
  // The table is the one its generator makes from the registries and the goldens as they are now.
  assert.equal(text, await roundTripCasesJson(), 'tests/fixtures/anndata-round-trip.json is not what node scripts/generate-round-trip-cases.mjs makes');
});

test('every structure names its home in each R object and the scanpy and Seurat calls that read it, or none with the reason', () => {
  const document = JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/computed-structures.json'), 'utf8'));
  const gaps = [];
  for (const id of Object.keys(STRUCTURES)) {
    const entry = document.structures[id];
    if (entry === undefined) {
      gaps.push(`${id}: not in computed-structures.json (node scripts/generate-protocol-documents.mjs)`);
      continue;
    }
    for (const kind of ['seurat', 'sce', 'se']) {
      const home = entry.r?.[kind];
      if (home === undefined) gaps.push(`${id}: no R home for ${kind} (data/anndata/structure-homes.js; null when the object holds none)`);
      else if (home !== null) {
        for (const name of [home.home, home.also].filter(each => each !== null)) {
          if (!Object.hasOwn(document.rHomes[kind === 'se' ? 'sce' : kind], name)) gaps.push(`${id}: ${kind} home '${name}' is not in rHomes`);
        }
      }
    }
    for (const consumer of ['scanpy', 'seurat']) {
      const read = entry.consumers?.[consumer];
      const named = Array.isArray(read) && read.length > 0 && read.every(each => Object.hasOwn(document.consumers[consumer], each.call));
      const none = read !== undefined && !Array.isArray(read) && typeof read.none === 'string' && read.none.length > 0;
      if (!named && !none) gaps.push(`${id}: names no ${consumer} call that reads it, nor none with the reason (data/anndata/structure-homes.js)`);
    }
  }
  noGaps(gaps);
});

test('every recipe of every method writes outputs it declares, ranks and plots what it writes, and its lines call what it stands for', async () => {
  const plots = await plotTypes();
  const gaps = [];
  for (const method of METHODS) {
    gaps.push(...recipeGaps(method, plots));
    const usual = recipeAt(method, usualAsked(method), shapeFor(method, SHAPES[0]));
    if (method.code({ ...usual, cells: 'visible' }) === method.code(usual)) gaps.push(`${method.id}: its lines do not say the cells it is computed on`);
  }
  noGaps(gaps);
});

/** A summary a method's step could answer at a recipe: everything it lists, a small value of its type. */
function plantedSummary(method, params) {
  const out = {};
  for (const entry of method.summary) {
    if (entry.when !== null && entry.when(params) !== true) continue;
    out[entry.key] = entry.type === 'boolean' ? true : entry.type === 'names' ? ['batch'] : entry.type === 'numbers' ? Array.from({ length: entry.length(params, out) }, () => 0.25) : entry.type === 'integer' ? 3 : 0.5;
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
      // What the outcome leaves out of the recipe (a record) is nothing the words are said by.
      for (const say of ['describe', 'sentence']) {
        const [held, whole] = [said.resolved, recipe].map(of => method[say](resolvedParams(method, asked, of), outcome));
        if (held !== whole) gaps.push(`${method.id}: at ${JSON.stringify(asked)} its ${say} is “${held}” of its outcome and “${whole}” of its recipe`);
      }
      // A choice left to Automatic is said as the choice the run took, never as Automatic.
      for (const entry of method.options.entries) {
        const automatic = entry.choices?.find(choice => choice.value === 'auto');
        if (automatic !== undefined && asked[entry.key] === 'auto' && params[entry.key] !== 'auto' && label.includes(automatic.label)) {
          gaps.push(`${method.id}: at ${JSON.stringify(asked)} its label says ${entry.key} is ${automatic.label} after its run took ${params[entry.key]}`);
        }
      }
      const chosen = citesOf(method, resolvedParams(method, asked, recipe));
      if (chosen.length === 0 && method.cite.length > 0) gaps.push(`${method.id}: at ${JSON.stringify(asked)} its recipe cites nothing`);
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

/** The kinds of input a sentence names by the key of what was read. */
const NAMED_INPUTS = new Set(['latent', 'graph', 'embedding', 'labeling', 'labelings', 'genes', 'expression', 'pseudotime', 'result']);

/** The params a kernel resolves of `asked` on `shape`, or null where it refuses them. */
function resolvedParts(method, asked, shape) {
  try {
    return method.kernel.resolve(asked, shape).params;
  } catch (error) {
    if (error instanceof KernelRefusal) return null;
    throw error;
  }
}

/**
 * What a run of `asked` that resolved to `recipe` answers of the inputs it
 * read (`describe.js` `recipeReads`): each by the key its recipe holds or
 * was asked, or one of its own where Automatic found it; a graph and a
 * result as one computed of the space 'X_found'.
 */
function plantedReads(method, asked, recipe) {
  return Object.fromEntries(method.inputs.filter(input => NAMED_INPUTS.has(input.kind)).flatMap(input => {
    const entry = input.option === null ? null : method.options.entry(input.option);
    const value = entry === null ? null : recipe[input.option] ?? asked[input.option] ?? null;
    if (value === false || (entry?.when !== undefined && !entry.when({ ...asked, ...recipe })) || (value === null && ['none', undefined].includes(entry?.automatic) && ['labeling', 'labelings'].includes(input.kind))) return [];
    const found = `found_${input.role}`;
    if (input.kind === 'labelings') return [[input.role, { words: found, slot: 'obs', keys: value ?? [found] }]];
    if (input.kind === 'expression') return [[input.role, { words: found, slot: 'layers', key: value === null ? found : value.replace(/^layer:/, '') }]];
    if (input.kind === 'graph' && value === null) return [[input.role, { words: found, slot: 'obsp', key: found, by: 'neighbors', of: [asked.use_rep ?? 'X_found'] }]];
    if (input.kind === 'result') return [[input.role, { words: found, slot: 'uns', key: value?.replace(/^[a-z]+\//, '') ?? found, by: methodOf(input.of).title, of: [asked.pca_key ?? 'X_found'] }]];
    return [[input.role, { words: found, slot: 'obsm', key: value ?? found }]];
  }));
}

/** The layouts a stated shape tells of, each by the name asked for it. */
const namedLayouts = (method, asked, embeddings) => Object.fromEntries(Object.entries(embeddings ?? {}).map(([role, layout]) => {
  const key = asked[method.inputs.find(input => input.role === role).option];
  return [role, layout !== null && typeof key === 'string' ? { ...layout, key } : layout];
}));

/** What a person names for an option that has no value of its own to plant. */
const PLANTED_NAMES = Object.freeze({ cell: { field: 'cells_of', category: 'first' }, dataset: 'reference', library: { file: 'usual.txt', sha256: '0'.repeat(64) } });

/** The methods whose result is a map of a space: a step that reads one names the space. */
const SPACED_RESULTS = new Set(['palantir-diffmap']);

/** The values of an option away from its default, at the params `asked`, that its declaration takes. */
function awayValues(method, entry, asked) {
  const { default: usual, min, max } = entry;
  const near = typeof usual === 'number' ? [usual + 1, usual / 2, usual * 1.5] : [2, 0.5, 500];
  const candidates = entry.kind === 'number' ? [...(entry.values ?? []), ...near, min, max]
    : entry.kind === 'boolean' ? [!usual]
      : ['select', 'segmented'].includes(entry.kind) ? entry.choices.map(choice => choice.value)
        : entry.kind === 'flags' ? [[], ...entry.choices.map(choice => [choice.value])]
          : entry.kind === 'expression' ? ['layer:chosen']
            : ['labeling', 'graph', 'latent', 'embedding', 'genes', 'pseudotime', 'dataset'].includes(entry.kind) ? ['chosen']
              // A word of the person's own, or features the matrix has, to a method that finds them there.
              : entry.kind === 'text' ? ['chosen', otherValue(entry)]
              : entry.kind === 'library' ? [{ file: 'chosen', sha256: '1'.repeat(64) }]
              : entry.kind === 'result' ? ['uns/chosen', 'obsm/chosen', 'obs/chosen']
                : entry.kind === 'labelings' ? [['chosen']]
                  : entry.kind === 'numbers' ? [[0.25, 0.75], [5, 7]]
                    : entry.kind === 'gene-sets' ? [{ name: 'chosen', genes: ['GENE1', 'GENE2'] }]
                      : entry.kind === 'cell' ? [{ field: 'chosen', category: 'c1' }]
                        : entry.kind === 'variable' ? [{ type: 'gene_expression', key: 'chosen' }]
                          : entry.kind === 'order' ? ['chosen', asked.section_key, asked.within_key].filter(field => typeof field === 'string').map(field => ({ field, categories: ['c1', 'c2'] }))
                        : entry.kind === 'comparison' ? [{ field: 'chosen', reference: 'c1', test: 'c2' }]
                        : ['categories', 'cells'].includes(entry.kind) ? ['chosen', asked.labels].flatMap(field => [{ field, categories: ['c1', 'c2', 'c3', 'c4', 'c5'] }, { field, categories: ['c1', 'c2'] }]) : [];
  return candidates.filter(value => value !== undefined && JSON.stringify(value) !== JSON.stringify(usual) && value !== asked[entry.key]
    && method.options.validate({ ...asked, [entry.key]: value }).errors.length === 0);
}

test('a step in full names every input its run found and every choice that changes its result', () => {
  const gaps = [];
  for (const method of METHODS) {
    const definition = getActionCatalog().get(method.action);
    const say = asked => {
      for (const stated of SHAPES) {
        const told = shapeFor(method, stated, asked);
        // Each labeling and each embedding the run reads is told of by the name asked.
        const labeled = told.labelings === undefined ? told : withLabelings(method, told, input => (typeof asked[input.option] === 'string'
          ? { key: asked[input.option], categories: 4 } : told.labelings[input.role]));
        const shape = { ...labeled, categories: labeled.categories ?? null, embeddings: namedLayouts(method, asked, labeled.embeddings),
          ...(labeled.reference === undefined ? {} : { reference: { ...labeled.reference, embeddings: namedLayouts(method, asked, labeled.reference.embeddings) } }) };
        const recipe = resolvedParts(method, asked, shape);
        if (recipe === null) continue;
        const outcome = { ...plantedSummary(method, { ...asked, ...recipe }), ...recipeOutcome(method, asked, recipe), reads: plantedReads(method, asked, recipe) };
        return { sentence: definition.sentence(asked, outcome), outcome, params: { ...asked, ...recipe } };
      }
      return null;
    };
    // What a person must name and the grid has no value for (a cell, a reference, a model) is named.
    const needed = method.options.entries.filter(entry => entry.required === true && Object.hasOwn(PLANTED_NAMES, entry.kind));
    const named = Object.fromEntries(needed.map(entry => [entry.key, PLANTED_NAMES[entry.kind]]));
    const points = [usualAsked(method), ...parameterGrid(method)];
    // Last, each field it may read named: an option of one field read beside another (`within_key`) is asked with both.
    const fields = Object.fromEntries(method.options.entries.filter(entry => entry.kind === 'labeling' && entry.required !== true).map(entry => [entry.key, `labeling_${entry.key}`]));
    const bases = [...points, { ...points[0], ...fields }].map(point => ({ ...point, ...named }));
    const usual = bases.find(base => say(base) !== null);
    if (usual === undefined) { gaps.push(`${method.id}: no stated shape lets it run (SHAPES)`); continue; }
    const { sentence, outcome } = say(usual);
    for (const input of method.inputs) {
      const read = outcome.reads[input.role];
      if (read === undefined || input.option === null || usual[input.option] !== null) continue;
      // A result with no space of its own (a table of QC metrics, PAGA's groups) is named only when it is chosen.
      if (read.by !== undefined && input.kind === 'result' && !SPACED_RESULTS.has(input.of)) continue;
      const names = read.of ?? read.keys ?? [read.key];
      if (!names.every(name => sentence.includes(name))) gaps.push(`${method.id}: its step does not name the ${input.role} its run found (${names.join(', ')}): ${sentence}`);
    }
    for (const entry of method.options.entries.filter(each => !SAID_ELSEWHERE.has(each.key))) {
      // At the first base whose recipe reads it: an option of one flavor is asked with that flavor.
      const asks = bases.flatMap(base => awayValues(method, entry, base).map(value => ({ base, value })))
        .find(({ base, value }) => { const ran = say({ ...base, [entry.key]: value }); return ran !== null && (entry.when === undefined || entry.when(ran.params)); });
      if (asks === undefined) { gaps.push(`${method.id}: no recipe of its options reads ${entry.key} (${entry.kind})`); continue; }
      const { base, value } = asks;
      const chosen = say({ ...base, [entry.key]: value });
      const before = say(base);
      if (before === null) continue;
      // A choice named that Automatic takes too is the same run, said the same.
      const { [entry.key]: _asked, ...elsewhere } = base;
      if (JSON.stringify({ ...elsewhere, ...chosen.params }) !== JSON.stringify({ ...elsewhere, ...before.params }) && chosen.sentence === before.sentence) gaps.push(`${method.id}: its step does not say ${entry.key} (${JSON.stringify(value)}): ${chosen.sentence}`);
      if ((typeof value === 'string' || value?.file === 'chosen') && !['select', 'segmented'].includes(entry.kind) && !chosen.sentence.includes(entry.kind === 'text' ? value : 'chosen')) gaps.push(`${method.id}: its step does not name the ${entry.key} chosen: ${chosen.sentence}`);
      if (['categories', 'comparison'].includes(entry.kind) && !categoriesOfValue(value).every(name => chosen.sentence.includes(name))) gaps.push(`${method.id}: its step does not name each category of ${entry.key}: ${chosen.sentence}`);
    }
  }
  noGaps(gaps);
});

test('a step\'s sentence states the settings a methods section needs, a default as much as a choice', () => {
  const said = (id, given = {}, outcome = null) => {
    const method = methodOf(id);
    return method.sentence(resolvedParams(method, given, null), outcome);
  };
  // The mitochondrial flag needs both its deviations and its share.
  const flags = 'Flagged QC outliers (beyond 5 median absolute deviations; mitochondrial where both above 3 deviations and above 8%';
  assert.equal(said('qc-flags'), `${flags})`);
  assert.equal(said('qc-flags', { cells: 'visible' }, { outliers: 915, cells: 11769, mt_outliers: 997, groups: 1 }), `${flags}) on the visible cells: 915 outliers of 11,769 cells, 997 mitochondrial`);
  assert.ok(said('qc-flags', {}, { outliers: 9, cells: 90, mt_outliers: 1, groups: 12 }).startsWith(`${flags}, each of 12 samples on its own)`));
  assert.equal(said('qc-flags', { nmads: 4.5, mt_nmads: null }), 'Flagged QC outliers (beyond 4.5 median absolute deviations)');
  assert.equal(said('qc-metrics', {}, { cells: 11769, median_total: 6521 }), 'Computed QC metrics: 11,769 cells, median 6,521 counts');
  assert.equal(said('scrublet', { batch_key: false }), 'Scored doublets as one sample (expected rate 5%)');
  assert.equal(said('scrublet', { batch_key: false, expected_doublet_rate: 0.075, threshold: 0.25 }), 'Scored doublets as one sample (expected rate 7.5%, threshold 0.25)');
  assert.equal(said('neighbors', { n_pcs: 20 }), 'Computed neighbors (15 neighbors, first 20 components)');
  assert.equal(said('umap'), 'Computed UMAP in 2D (minimum distance 0.5)');
  assert.equal(said('umap', { min_dist: 0.1, spread: 2 }), 'Computed UMAP in 2D (minimum distance 0.1, spread 2)');
  assert.equal(said('leiden'), 'Computed Leiden clusters at resolution 1');
  assert.equal(said('harmony'), 'Corrected the batches with Harmony (theta 2)');
  assert.equal(said('dpt'), 'Computed DPT over 10 diffusion components');
  assert.equal(said('label-propagation'), 'Propagated a labeling (alpha 0.2)');
  assert.ok(said('condition-enrichment', {}, { nhoods: 400, nhoods_up: 20, nhoods_down: 5 }).endsWith('400 neighborhoods, 25 significant at a spatial FDR of 0.1'));
  assert.equal(said('liana', { n_perms: null }), 'Ranked the ligand-receptor pairs between cell types (in at least 5% of a type\'s cells)');
  assert.ok(said('liana').includes('(in at least 5% of a type\'s cells, 1,000 shuffles)'));
});

test('the checks over every recipe hold of the two methods that use every part of the vocabulary, and name what a broken one lacks', async () => {
  const plots = await plotTypes();
  const example = defineExample(EXAMPLE_SPEC);
  // The example names gene families of a table of its own; the app's methods name the app's.
  const families = { mt: 'mito', ribo: 'ribo' };
  noGaps(recipeGaps(example, plots, families));
  const layout = defineExample(EXAMPLE_LAYOUT_SPEC);
  noGaps(recipeGaps(layout, plots));
  noGaps(madeFirstGaps(layout));
  // The two corrections, whose batches a person must name: held at recipes that name them.
  for (const spec of [EXAMPLE_CORRECTION_SPEC, EXAMPLE_BATCH_GRAPH_SPEC]) {
    const correction = defineExample(spec);
    noGaps(recipeGaps(correction, plots));
    noGaps(madeFirstGaps(correction));
    assert.match(correction.options.validate(correction.options.defaults()).errors.join(), /^Batch fields? (is|are) needed/);
  }
  // Two latent spaces, each told the kernel by its role.
  noGaps(recipeGaps(defineExample(EXAMPLE_PAIR_SPEC), plots));
  // A value a cell its person must name, which the map's columns are called by.
  const values = defineExample(EXAMPLE_VALUES_SPEC);
  noGaps(recipeGaps(values, plots));
  assert.match(values.options.validate(values.options.defaults()).errors.join(), /^Value is needed/);
  assert.deepEqual(values.axes({ value: { type: 'gene_expression', key: 'CD4' }, twice: true }), ['CD4', 'CD4']);
  // A root's null is no default a run takes: the defaults are a draft until one is chosen.
  assert.match(example.options.validate(example.options.defaults()).errors.join(), /Root is needed/);
  assert.deepEqual(example.options.validate(example.options.defaults(), undefined, null, { draft: true }).errors, []);
  const unsaid = recipeGaps(defineExample({ ...EXAMPLE_SPEC, options: EXAMPLE_SPEC.options.map(option => ({ ...option, means: ['root', 'terminal_states', 'pseudotime'].includes(option.key) ? undefined : option.means })) }), plots, families);
  for (const key of ['root', 'terminal_states', 'pseudotime']) assert.ok(unsaid.some(gap => gap.includes(`option ${key} names what the data has and does not tell an agent what`)), key);
  // The reference says a key derived from an option, and a family over a list, as what they are made of.
  const page = renderComputeReference([example]);
  assert.match(page, /\| `sizes` \| `uns\['<groupby>_sizes'\]` \|/);
  assert.match(page, /\| `trend\.<i>` \| `varm\['trend_<lineages>'\]` \| `varm\.table` \| Yes \| For each value of `lineages` its recipe resolves, with the extra record \|/);
  const broken = defineExample({
    ...EXAMPLE_SPEC,
    code: () => 'sc.pp.example(adata)',
    diagnostics: [
      { id: 'spread', title: 'Shares by group', plot: 'no-such-plot', reads: { elements: ['pct.50'] } },
      { id: 'trends', title: 'Trends by lineage', plot: 'histogram', reads: { elements: ['trend'] } },
    ],
    outputs: EXAMPLE_SPEC.outputs.map(output => (output.role === 'extra' ? { ...output, when: () => true } : output)),
    // Its recipe keeps the flavour as asked, and leaves out whether it writes the extra record.
    kernel: {
      ...EXAMPLE_SPEC.kernel,
      resolve: params => {
        const resolved = EXAMPLE_SPEC.kernel.resolve(params);
        const kept = { ...resolved.params, flavor: params.flavor };
        delete kept.with_extra;
        return { ...resolved, params: kept };
      },
    },
    options: EXAMPLE_SPEC.options.map(option => (option.key === 'groupby' ? { ...option, means: undefined } : option)),
  });
  const said = recipeGaps(broken, plots, {}).join('\n');
  for (const words of [
    /its recipe keeps flavor 'auto'/, /its lines do not call scry::exampleSelection/, /its lines do not call is_example/, /'no-such-plot', which no plot type/,
    /its diagnostic 'spread' reads pct.50, which .* does not write/, /its diagnostic 'trends' reads trend, which .*"with_extra":false.* does not write/,
    /its output 'extra' is written by every recipe of its options, so it needs no when/,
    /option groupby names what the data has and does not tell an agent what/, /its gene families mt, ribo are no keys of QC_FAMILY_KEYS/,
    /its option with_extra changes nothing its kernel resolves at .*, names no input and is handed to no method that makes one/,
  ]) assert.match(said, words);
  assert.doesNotMatch(said, /its option flavor changes nothing/, 'a flavour kept as asked is in the recipe');
  // Dropped with one flavour only, where the form still shows it.
  const resolve = params => {
    const resolved = EXAMPLE_SPEC.kernel.resolve(params);
    return params.flavor === 'paper' ? { ...resolved, params: { ...resolved.params, with_extra: false } } : resolved;
  };
  assert.match(recipeGaps(defineExample({ ...EXAMPLE_SPEC, kernel: { ...EXAMPLE_SPEC.kernel, resolve } }), plots, families).join('\n'), /its option with_extra changes nothing its kernel resolves at .*"flavor":"paper"/);
});

test('the examples use, between them, every input kind, every part of a method, an input, what makes one and a kernel, and both forms of a name', () => {
  const specs = [EXAMPLE_SPEC, EXAMPLE_LAYOUT_SPEC, EXAMPLE_REFERENCE_SPEC, EXAMPLE_NETWORK_SPEC, EXAMPLE_CORRECTION_SPEC, EXAMPLE_BATCH_GRAPH_SPEC, EXAMPLE_TISSUE_SPEC, EXAMPLE_VALUES_SPEC, EXAMPLE_PAIR_SPEC];
  const inputs = specs.flatMap(spec => spec.inputs);
  const used = {
    'input kind (INPUT_KINDS)': [Object.keys(INPUT_KINDS), inputs.map(input => input.kind)],
    'part of a method (METHOD_PARTS)': [METHOD_PARTS, specs.flatMap(spec => Object.keys(spec))],
    'part of an input (INPUT_PARTS)': [INPUT_PARTS, inputs.flatMap(input => Object.keys(input))],
    'part of makes (MAKES_PARTS)': [MAKES_PARTS, inputs.flatMap(input => Object.keys(input.makes ?? {}))],
    'part of a kernel (KERNEL_PARTS)': [KERNEL_PARTS, specs.flatMap(spec => Object.keys(spec.kernel))],
    'form of a name (NAME_FORMS)': [NAME_FORMS, specs.map(spec => spec.name.form)],
    'part of a sweep (SWEEP_PARTS)': [SWEEP_PARTS, specs.flatMap(spec => Object.keys(spec.sweep ?? {}))],
  };
  const gaps = Object.entries(used).flatMap(([what, [vocabulary, parts]]) => vocabulary.filter(part => !parts.includes(part))
    .map(part => `no example uses the ${what} '${part}': give one of tests/helpers/compute-example-method.mjs a use of it`));
  // The named form's argument, which only that form takes.
  if (!specs.some(spec => spec.name.form === 'named' && spec.name.argument !== undefined)) gaps.push('no example of the named form names the argument its scanpy function takes the name by');
  noGaps(gaps);
});

test('a method\'s sweep lands each value as the run of that value alone: the list in no recipe, the ladder\'s chain its rung\'s at every value, each rung named apart; a sweep declared wrong is refused by name', () => {
  const gaps = [];
  const shape = shapeAt(800, 20);
  for (const method of [...METHODS, defineExample(EXAMPLE_LAYOUT_SPEC)].filter(each => each.sweep !== null)) {
    const { list, each } = method.sweep;
    const defaults = method.options.defaults();
    const preset = method.options.entry(list).preset?.value;
    if (preset === undefined) {
      gaps.push(`${method.id}: its sweep's list offers no ladder to fill in (preset)`);
      continue;
    }
    const values = sweepValues(method, { ...defaults, [list]: [...preset].reverse() });
    if (JSON.stringify(values) !== JSON.stringify([...preset].sort((a, b) => a - b))) gaps.push(`${method.id}: its ladder's values are not its rungs ascending`);
    if (sweepValues(method, defaults) !== null) gaps.push(`${method.id}: a run with no list is no ladder`);
    // A rung's recipe is the recipe of a run of its value alone: the list is in none.
    for (const value of values) {
      const alone = method.kernel.resolve({ ...defaults, [each]: value }, shapeFor(method, shape));
      const rung = method.kernel.resolve(rungParams(method, { ...defaults, [list]: values }, value), shapeFor(method, shape));
      const listed = method.kernel.resolve({ ...defaults, [each]: value, [list]: values }, shapeFor(method, shape));
      if (JSON.stringify(rung) !== JSON.stringify(alone) || JSON.stringify(listed) !== JSON.stringify(alone)) gaps.push(`${method.id}: its rung at ${value} is not the recipe of a run at ${value} alone`);
    }
    // The ladder's chain is a rung's chain at every value, its steps the same programs.
    const resolved = method.kernel.resolve({ ...defaults, [each]: values[0] }, shapeFor(method, shape));
    const one = method.kernel.chain(resolved, shapeFor(method, shape), {});
    const ladder = method.kernel.sweepChain(resolved, shapeFor(method, shape), values, {});
    if (JSON.stringify(ladder.steps.map(step => step.program.id)) !== JSON.stringify(one.steps.map(step => step.program.id))) gaps.push(`${method.id}: its ladder's chain runs other programs than a rung's`);
    // Each rung named apart, at every value of the ladder.
    const named = values.map(value => keysAt(method, { params: rungParams(method, defaults, value) }).written);
    for (const role of Object.keys(named[0])) {
      const keys = named.map(written => written[role]);
      if (new Set(keys).size !== keys.length) gaps.push(`${method.id}: its rungs write '${role}' under one key twice (${keys.join(', ')})`);
    }
    // The form shows the one value only while no list is given, and a name given is refused with a list.
    if (method.options.isVisible(each, { ...defaults, [list]: values }) || !method.options.isVisible(each, defaults)) gaps.push(`${method.id}: its form does not hide '${each}' while a list is given`);
    if (method.options.validate({ ...defaults, [list]: values, key_added: 'mine' }).valid) gaps.push(`${method.id}: a name given is taken with a list`);
    if (!method.options.validate({ ...defaults, [list]: values }).valid) gaps.push(`${method.id}: its ladder is refused`);
  }
  noGaps(gaps);

  // The rung shown is the one at the value a run takes by default, else the nearest, the lower of two as near.
  const leiden = methodOf('leiden');
  assert.deepEqual([[0.1, 0.5, 1, 2], [0.1, 0.4, 1.5, 2], [0.5, 1.5], [3, 5]].map(values => shownRung(leiden, values)), [2, 2, 0, 0]);
  assert.equal(stepTitle(leiden, { list: 'resolutions', each: 'resolution', values: [0.5, 1, 2] }), 'Leiden · 3 resolutions');
  assert.equal(stepTitle(leiden, { list: 'resolutions', each: 'resolution', values: [2] }), 'Leiden · 1 resolution');
  assert.equal(stepTitle(leiden, undefined), 'Leiden');

  // A sweep declared wrong is refused by name.
  const layout = spec => () => defineExample({ ...EXAMPLE_LAYOUT_SPEC, ...spec });
  const options = EXAMPLE_LAYOUT_SPEC.options;
  assert.throws(layout({ sweep: { list: 'spreads' } }), { code: 'sweep-shape' });
  assert.throws(layout({ sweep: { list: 'spread', each: 'spread' } }), { code: 'sweep-list' });
  assert.throws(layout({ sweep: { list: 'spreads', each: 'random_state', extra: 1 } }), { code: 'sweep-shape' });
  assert.throws(layout({ options: options.map(option => (option.key === 'spreads' ? { ...option, default: [1] } : option)) }), { code: 'sweep-list' });
  assert.throws(layout({ kernel: { ...EXAMPLE_LAYOUT_SPEC.kernel, sweepChain: undefined } }), { code: 'kernel-sweep' });
  assert.throws(layout({ name: { ...EXAMPLE_LAYOUT_SPEC.name, base: () => 'X_example' } }), { code: 'sweep-rung-keys' });
  assert.throws(() => defineExample({ ...EXAMPLE_SPEC, kernel: { ...EXAMPLE_SPEC.kernel, sweepChain: 1 } }), { code: 'kernel-sweep' });
  assert.throws(() => defineExample({ ...EXAMPLE_LAYOUT_SPEC, diagnostics: [{ id: 'ladder', title: 'By spread', plot: 'barplot', reads: { summary: ['cells'], siblings: 'random_state' } }] }), { code: 'diagnostic-reads-siblings' });
});

test('every gesture a method offers fills in a step its action takes as it stands, so the step replays with no gesture; a gesture declared without what it fills is refused by name', () => {
  const gaps = [];
  const catalog = getActionCatalog();
  /** A step a gesture records, checked as its action and the method's form take it. */
  const held = (method, gesture, { type, params }) => {
    const problem = (() => {
      try {
        catalog.check(type, params);
        return null;
      } catch (error) {
        return error.message;
      }
    })();
    if (problem !== null) gaps.push(`${method.id}: its ${gesture} records a step ${type} refuses: ${problem}`);
    else if (type === method.action && !method.options.validate(params).valid) gaps.push(`${method.id}: its ${gesture} records options its form refuses`);
  };
  for (const method of [...METHODS, defineExample(EXAMPLE_SPEC)].filter(each => each.gestures.length > 0)) {
    const options = gestureOptions(method);
    const draft = { ...method.options.defaults(), show: true };
    for (const gesture of method.gestures) {
      if (gesture === 'cut') held(method, gesture, cutStep(method, options, draft, { field: 'cell_type', category: 'Ductal', value: 0.75 }));
      if (gesture === 'separate') held(method, gesture, separateStep(method, options, draft, 0.4));
      if (gesture === 'join') held(method, gesture, joinStep('cell_type', 'Ductal', 'Alpha'));
      if (gesture === 'scrub') {
        if (options.ladder.length < 2) gaps.push(`${method.id}: its scrub's ladder holds fewer than two values`);
        held(method, gesture, { type: method.action, params: { ...draft, [options.list]: [...options.ladder], key_added: null } });
      }
    }
    // A cut and a separation take the value found under the usual name and replace it: a cut refines its own column again.
    if (method.gestures.includes('cut')) {
      const { params } = cutStep(method, options, draft, { field: 'leiden_R', category: '0,1', value: 2 });
      if (params.key_added !== null || params.if_exists !== 'replace' || params[options.each] !== 2 || params[options.list] !== null) gaps.push(`${method.id}: its cut does not take the value found under the usual name, replacing it`);
    }
  }
  noGaps(gaps);
  assert.deepEqual(methodOf('leiden').gestures, METHOD_GESTURES, 'Leiden offers every gesture');
  assert.deepEqual(gestureOptions(methodOf('leiden')), { each: 'resolution', list: 'resolutions', ladder: [0.1, 0.2, 0.4, 0.6, 0.8, 1, 1.5, 2], restrict: 'restrict_to' });

  // Declared wrong, a gesture is refused with what it needs.
  const example = gestures => () => defineExample({ ...EXAMPLE_SPEC, gestures });
  assert.throws(example(['draw']), { code: 'gestures-list' });
  assert.throws(example(['join', 'join']), { code: 'gestures-list' });
  assert.throws(example([]), { code: 'gestures-list' });
  assert.throws(example('join'), { code: 'gestures-list' });
  assert.throws(() => defineExample({ ...EXAMPLE_LAYOUT_SPEC, gestures: ['scrub', 'join'] }), { code: 'gestures-list' });
  assert.throws(example(['scrub']), { code: 'gesture-needs' });
  assert.throws(example(['cut']), { code: 'gesture-needs' });
  assert.throws(() => defineExample({ ...EXAMPLE_LAYOUT_SPEC, gestures: ['separate'] }), { code: 'gesture-needs' });
  const { searchChain: _chain, searched: _searched, ...unsearching } = methodOf('leiden').kernel;
  assert.throws(() => giveKernel(methodOf('leiden'), unsearching), { code: 'gesture-needs' });
  for (const [gesture, needs] of Object.entries(GESTURE_NEEDS)) assert.ok(METHOD_GESTURES.includes(gesture) && Array.isArray(needs), gesture);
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
      const recipe = method.kernel.resolve({ ...asked, batch_key }, { ...shape(true), labelings: { batches: batch_key === null ? null : { categories: 3 } } }).params;
      for (const key of flavorOptions) assert.equal(Object.hasOwn(recipe, key), row.options.includes(key), `${id}: its recipe holds ${key} exactly when it reads it`);
      const params = { ...asked, batch_key, ...recipe };
      const written = outputsOf(method, params).map(output => output.role).filter(role => statistics.includes(role));
      assert.deepEqual(written, statistics.filter(role => statisticsWritten(id, batch_key !== null).includes(role)), `${id}${batch_key === null ? '' : ' in batches'}: writes its row's statistics`);
      const order = orderOf(id, batch_key !== null);
      assert.deepEqual(method.ranked(params), { flag: 'highly_variable', by: order.map(key => key.by), order: order.map(key => (key.descending ? 'descending' : 'ascending')) }, `${id}: ranks as its row orders`);
    }
  }
  // A step says the flavour its recipe took (Automatic as the run resolved it), in its short name; the total the values
  // were normalized to is its recipe's (its outcome), which its details show.
  const definition = getActionCatalog().get(method.action);
  for (const { asked, shape, params } of recipesOf(method)) {
    const label = definition.describe(asked, { selected: 3, ...recipeOutcome(method, asked, method.kernel.resolve(asked, shape).params) });
    assert.ok(label.includes(flavorWords(params.flavor)), `${JSON.stringify(asked)}: "${label}" says the flavour its recipe took (${params.flavor}) in its row's words`);
  }
  // Automatic shows the options of the flavour it resolves to on the matrix the form says it reads.
  assert.equal(method.options.isVisible('n_bins', defaults, said(true)), false, 'Automatic on counts is the deviance, which reads no bins');
  assert.equal(method.options.isVisible('n_bins', defaults, said(false)), true, 'Automatic on values that are not counts is seurat');
  assert.equal(method.options.isVisible('min_mean', { ...defaults, n_top_genes: null }, said(true)), true, 'Automatic by cut-offs is seurat, on any matrix');
});

test('a gene selection\'s lines ask for the genes its run selects: Least cells of a gene leaves genes out before the call, for every flavour', () => {
  const method = methodOf('highly-variable-genes');
  const defaults = method.options.defaults();
  // The lines a person copies, run in scanpy on the cells it ran on, select its genes and write its columns: scanpy's
  // filter_genes, its call on a copy of the genes kept, and the copy's columns back at every gene's place.
  assert.equal(method.code({ ...defaults, flavor: 'seurat', n_top_genes: 2000, n_bins: 20, target_sum: 1e4 }), [
    'sc.pp.normalize_total(adata, target_sum=10000)',
    'sc.pp.log1p(adata)',
    '# Least cells of a gene (20): scanpy\'s filter_genes before the selection, on a copy; a gene left out has no statistics',
    'kept = sc.pp.filter_genes(adata.X, min_cells=20)[0]',
    'filtered = adata[:, kept].copy()',
    'sc.pp.highly_variable_genes(filtered, flavor="seurat", n_top_genes=2000, n_bins=20)',
    'adata.uns["hvg"] = filtered.uns["hvg"]',
    'for key in ["highly_variable", "means", "dispersions", "dispersions_norm"]:',
    '    column = np.full(adata.n_vars, np.nan) if filtered.var[key].dtype.kind == "f" else np.zeros(adata.n_vars, filtered.var[key].dtype)',
    '    column[kept] = filtered.var[key].to_numpy()',
    '    adata.var[key] = column',
  ].join('\n'));
  // Values that are not counts are read back by the base scanpy finds in the object: said where it is not e.
  const readBack = log_base => method.code({ ...defaults, flavor: 'seurat', n_top_genes: 100, n_bins: 20, min_cells: 0, log_base }).split('\n');
  const call = 'sc.pp.highly_variable_genes(adata, flavor="seurat", n_top_genes=100, n_bins=20)';
  assert.deepEqual(readBack(null), [call]);
  assert.deepEqual(readBack(2), ['adata.uns["log1p"] = {"base": 2}', call]);
  // scry's call answers the genes selected of the genes it is given.
  const deviance = { ...defaults, flavor: 'deviance', n_top_genes: 4000 };
  assert.equal(method.code(deviance).split('\n').slice(1).join('\n'), [
    '# Least cells of a gene (20): the genes in fewer cells are left out before the selection',
    'selected <- scry::devianceFeatureSelection(sce[Matrix::rowSums(counts(sce) > 0) >= 20, ], assay = "counts", fam = "binomial", nkeep = 4000)',
  ].join('\n'));
  assert.equal(method.code({ ...deviance, min_cells: 0, batch_key: 'sample' }).split('\n').slice(1).join('\n'),
    'selected <- scry::devianceFeatureSelection(sce, assay = "counts", fam = "binomial", nkeep = 4000, batch = sce[["sample"]])', 'with every gene in, the call alone');
  for (const id of HVG_FLAVOR_IDS.filter(flavor => flavor !== 'deviance')) {
    const called = `${id === 'pearson_residuals' ? 'sc.experimental.pp' : 'sc.pp'}.highly_variable_genes(`;
    for (const batch_key of [null, 'sample']) {
      for (const n_top_genes of flavorRow(id).cutoffs ? [500, null] : [500]) {
        const params = { ...defaults, flavor: id, n_top_genes, batch_key, matrix: 'layer:counts' };
        const said = `${id}${batch_key === null ? '' : ' in batches'}${n_top_genes === null ? ' by cut-offs' : ''}`;
        const lines = method.code(params).split('\n');
        const call = lines.find(line => line.startsWith(called));
        // The genes kept by the matrix read, the call on them alone, and every column it writes put back.
        assert.ok(lines.includes('kept = sc.pp.filter_genes(adata.layers["counts"], min_cells=20)[0]'), `${said}: filter_genes on the matrix read`);
        assert.ok(call.startsWith(`${called}filtered, `) && call.includes(`flavor="${id}"`) && call.includes('layer="counts"') && call.includes(batch_key === null ? '' : 'batch_key="sample"'), `${said}: the call on the genes kept: ${call}`);
        const written = keysAt(method, { params }).written;
        const putBack = lines.find(line => line.startsWith('for key in '));
        assert.equal(putBack, `for key in [${Object.entries(written).filter(([role]) => role !== 'record').map(([, key]) => `"${key}"`).join(', ')}]:`, `${said}: every column the run writes`);
        assert.equal(method.code({ ...params, min_cells: 0 }).split('\n').at(-1), call.replace('(filtered, ', '(adata, '), `${said}: with every gene in, scanpy's call alone`);
      }
    }
  }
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
    if (language !== referenceLanguage(reference)) gaps.push(`${call.method.id}: a ${language} fence holds the lines of ${referenceCall(reference)}`);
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

/**
 * The engine's chain of `method` at `shape`, with each method it makes first at the options a run gives it
 * (`makerParams`), as `resolve.js` plans them, every pass read from a source that fetches it on each traversal; and
 * the bytes each pass fetches, by the step that reads it (`fetches`), and what a price of it is made of, as text
 * (`madeOf`): its steps, each by its program's id, and the facts of its passes, which say how long a traversal takes to
 * read. Null where the method computes from counts and the shape holds none (`resolvedOn`).
 */
function fetchedChainAt(method, shape) {
  const run = [];
  // What a run makes first is in its chain; what it makes on a reference is made there first, never linked.
  const madeHere = method.inputs.filter(entry => entry.makes !== null && entry.source === 'open');
  for (const input of madeHere) {
    const maker = methodOf(input.makes.method);
    const resolved = maker.kernel.resolve(makerParams(maker, input, method.options.defaults(), shape.cells), shapeFor(maker, shape));
    run.push({ method: maker, resolved, shape: shapeFor(maker, shape), passes: passesAt(maker, resolved, shape, { fetched: true }) });
  }
  const feeds = Object.fromEntries(madeHere.map((input, at) => [input.role, { method: at, output: input.makes.output }]));
  const resolved = resolvedOn(method, usualAsked(method), shape);
  if (resolved === null) return null;
  run.push({ method, resolved, shape, feeds, passes: passesAt(method, resolved, shape, { fetched: true }) });
  const { steps, methods } = runChain(run);
  const fetches = methods.flatMap(own => own.fills.filter(fill => fill.pass !== undefined && fill.part !== 'order').map(fill => ({ step: fill.step, bytes: own.passes[fill.pass].facts.cost.fetchBytes })));
  // A second part laid out at the most before the first made its lengths is priced at the most too.
  const secondAtMost = methods.some(own => (own.second ?? null) !== null && own.second.least !== true);
  const facts = methods.map(own => Object.values(own.passes).map(pass => pass.facts));
  const madeOf = JSON.stringify({ steps, secondAtMost, fetches, facts }, (key, value) => (key === 'program' ? value.id : value));
  return { steps, secondAtMost, fetches, madeOf };
}

/** What a chain downloads at `price`: each traversal a step reads from the source, the bytes its pass fetches, as `price.js` sums them for such a source. */
const downloadOf = (price, fetches) => fetches.reduce((sum, { step, bytes }) => sum + price.steps[step].reads * bytes, 0);

test('every method\'s chain is priced, one priced at the most it can take says why only a run tells, and a share of the cells never costs more time, download or memory than a larger share, on either transport and in any room; memory only where every cell fits the room on some number of workers', t => {
  holdMachine({ cores: 8, gangWorkers: null, kernelRuns: null });
  forgetKernelRuns();
  const isolated = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
  t.after(() => {
    holdMachine(null);
    setWorkingSet('elsewhere', 0);
    if (isolated === undefined) delete globalThis.crossOriginIsolated;
    else Object.defineProperty(globalThis, 'crossOriginIsolated', isolated);
  });
  // The chains of the shares of each method, on sizes on both sides of where the exact search gives way, and a latent of
  // many columns; on a matrix of counts and one of other values, with an embedding of 2 dimensions and one of 3 (the
  // drift grid's shapes). Shapes a method's chains are the same on (most ask nothing of counts or of an embedding) are
  // one entry: a price is of the chain, the transport and the room alone.
  const entries = [];
  for (const [cells, width] of [[7_000, 24], [60_000, 24], [400_000, 50]]) {
    for (const method of METHODS) {
      const distinct = [];
      for (const [holdsCounts, dims] of [true, false].flatMap(counts => [2, 3].map(dims => [counts, dims]))) {
        const shares = [10, 25, 50, 100].map(percent => ({ percent, chain: fetchedChainAt(method, shapeFor(method, shapeAt(Math.round((cells * percent) / 100), width, holdsCounts, dims), usualAsked(method))) }));
        // A method that computes from counts has no chain on a matrix of none.
        if (shares.some(({ chain }) => chain === null)) continue;
        const shape = `${holdsCounts ? 'counts' : 'no counts'}, ${dims} dimensions`;
        const same = distinct.find(entry => entry.shares.every(({ chain }, at) => chain.madeOf === shares[at].chain.madeOf));
        if (same === undefined) distinct.push({ method, size: `${cells} cells of ${width} columns`, shapes: [shape], shares });
        else same.shapes.push(shape);
      }
      entries.push(...distinct);
    }
  }
  const gaps = [];
  const ceilings = new Set();
  const allowance = memoryAllowanceBytes();
  for (const transport of ['shared', 'handed']) {
    Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: transport === 'shared' });
    // The whole allowance, and rooms where the larger chains fit on fewer workers, or on none.
    for (const room of [allowance, 2 * 2 ** 30, 2 ** 29]) {
      setWorkingSet('elsewhere', allowance - room);
      for (const { method, size, shapes, shares } of entries) {
        // A share's plan is bounded by the plan of every cell (`kernel-run.js` `planFor`), as `price.js` asks it.
        const whole = shares[shares.length - 1].chain.steps;
        const wholePrice = priceChain(whole);
        // The one exception: where every cell fits the room on no number of workers, a share is planned on the most
        // workers its own memory allows, as it is alone, and a smaller share may hold more than a larger one.
        const unbound = wholePrice.peakBytes > wholePrice.roomBytes;
        const where = `${method.id} (${transport}, a room of ${formatBytes(room)}, ${size}, ${shapes.join(' or ')})`;
        let before = null;
        for (const { percent, chain: { steps, secondAtMost, fetches } } of shares) {
          const price = steps === whole ? wholePrice : priceChain(steps, { whole });
          if (price.upTo || secondAtMost) ceilings.add(method.id);
          if (unbound && steps !== whole) {
            const alone = priceChain(steps);
            if (price.workers !== alone.workers || price.peakBytes !== alone.peakBytes || price.ms !== alone.ms) gaps.push(`${where}: every cell fits on no number of workers, and a ${percent}% share is not planned as it is alone (${price.workers} workers, ${formatBytes(price.peakBytes)} against ${alone.workers}, ${formatBytes(alone.peakBytes)})`);
          }
          const said = { percent, ms: price.ms, bytes: price.peakBytes, download: downloadOf(price, fetches), workers: price.workers };
          if (price.ms === null) gaps.push(`${where}: a program of it states no rate, so it has no price before its first run`);
          else if (before !== null && (said.ms < before.ms || (!unbound && said.bytes < before.bytes) || said.download < before.download)) {
            const of = ({ ms, bytes, download, workers }) => `${(ms / 1000).toFixed(1)} s, ${formatBytes(bytes)} held, ${formatBytes(download)} downloaded on ${workers} workers`;
            gaps.push(`${where}: a ${before.percent}% share costs more than a ${percent}% one (${of(before)} against ${of(said)})`);
          }
          before = said;
        }
      }
    }
  }
  noGaps(gaps);
  // The words the (i) says beside the most: of every method priced so, and of no other.
  assert.deepEqual(METHODS.filter(method => method.mostWhy !== null).map(method => method.id).sort(), [...ceilings].sort());
});

test('a traversal a run makes only where an earlier one found it needed is priced, and counted apart from those it always makes', t => {
  holdMachine({ cores: 8, gangWorkers: null, kernelRuns: null });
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
  // seurat_v3 reads the values again only where a pair passed its clip; a model of the cells' totals always reads the
  // genes' cells, the totals over the genes kept, then its sums.
  assert.deepEqual(reads('seurat_v3'), [2, 1]);
  for (const flavor of ['deviance', 'pearson_residuals']) assert.deepEqual(reads(flavor), [3, 3], flavor);
});

test('every method has its section of the generated reference and of the guide', t => {
  if (skipAbsentSibling(t, existsSync(GUIDE), `documentation tree not present at ${pythonDocsRoot()}`)) return;
  const gaps = [];
  const page = existsSync(computeReferencePath()) ? readFileSync(computeReferencePath(), 'utf8') : null;
  const rendered = renderComputeReference();
  if (page !== rendered) gaps.push(`${METHODS.map(method => method.id).join(', ')}: the method reference is ${page === null ? 'missing' : 'stale'}; run node scripts/generate-compute-reference.mjs`);
  const guide = readFileSync(GUIDE, 'utf8').split('\n');
  const headingUnder = target => {
    const at = guide.indexOf(`(${target})=`);
    return at === -1 ? null : guide[at + 1];
  };
  for (const method of METHODS) {
    if (!rendered.includes(`(${referenceTarget(method.id)})=`)) gaps.push(`${method.id}: the method reference has no section labelled ${referenceTarget(method.id)}`);
    const heading = headingUnder(`compute-${method.id}`);
    if (heading === null) gaps.push(`${method.id}: the user guide has no section labelled compute-${method.id} (h_analysis/14_compute_methods.md)`);
    else if (!guide.some(line => line.startsWith('| ') && line.includes(`<compute-${method.id}>\``))) gaps.push(`${method.id}: the user guide's table of methods has no row that links its section (h_analysis/14_compute_methods.md)`);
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
      continue;
    }
    // A field an input groups the cells by (INPUT_KINDS groups), named as its option names one.
    for (const input of method.inputs.filter(each => each.option !== null && INPUT_KINDS[each.kind].groups)) {
      const { key } = INPUT_KINDS[input.kind];
      // A list of labelings names its fields as a list.
      const named = input.kind === 'labelings' ? ['made'] : key === undefined ? 'made' : { [key]: 'made' };
      if (!rule.fields({ [input.option]: named }).includes('made')) {
        gaps.push(`${method.id}: the data guard does not check the field its ${input.kind} '${input.option}' groups the cells by against the groups an agent shaped`);
      }
    }
    // A number named as one cell's own value (a median, a quantile) says so, and the guard withholds what says so.
    for (const entry of method.summary) {
      if (SINGLE_CELL_COLUMN.test(entry.key) && !entry.cellValue) gaps.push(`${method.id}: its summary number '${entry.key}' is named as one cell's own value and does not say so (cellValue: true)`);
      if (entry.cellValue && !SINGLE_CELL_STATISTICS[method.action]?.keys?.includes(entry.key)) gaps.push(`${method.id}: the data guard does not withhold '${entry.key}', one cell's own value`);
    }
  }
  noGaps(gaps);
});

test('a list a module keeps of every input kind is held to INPUT_KINDS where it is made: one lacking a kind, naming one it does not know or one twice is refused', async () => {
  // What a recipe's file input must find in the file, and the order a plan resolves its inputs in: an input kind
  // added to INPUT_KINDS that either leaves out fails every import of the resolver.
  await import('../assets/js/app/compute/resolve.js');
  const every = Object.keys(INPUT_KINDS);
  assert.doesNotThrow(() => requireEveryInputKind('a list', every));
  assert.throws(() => requireEveryInputKind('a list', every.filter(kind => kind !== 'pseudotime')), { code: 'input-kinds-missing' });
  assert.throws(() => requireEveryInputKind('a list', [...every, 'trajectory']), { code: 'input-kinds-unknown' });
  assert.throws(() => requireEveryInputKind('a list', [...every, 'cell']), { code: 'input-kinds-unknown' });
  // Each kind says whether the field it names groups the cells, which the data guard reads.
  for (const [id, kind] of Object.entries(INPUT_KINDS)) assert.equal(typeof kind.groups, 'boolean', id);
});

test('every structure a method writes has a row of the first-class matrix, and every method makes the computed twin of one', async () => {
  // The matrix (`tests/browser/compute-first-class*.spec.mjs`) walks each row on a stored and on a computed
  // element; its rows are said once, where the spec and this test read them.
  const matrix = await import('./browser/helpers/compute-first-class.mjs').catch(() => null);
  assert.ok(Array.isArray(matrix?.FIRST_CLASS_MATRIX), `${METHODS.map(method => method.id).join(', ')}: no first-class matrix (tests/browser/helpers/compute-first-class.mjs FIRST_CLASS_MATRIX, a row a structure)`);
  const gaps = [];
  for (const method of METHODS) {
    for (const output of method.outputs) {
      if (!matrix.FIRST_CLASS_MATRIX.some(row => row.structure === output.structure)) gaps.push(`${method.id}: no first-class matrix row writes '${output.structure}'`);
    }
    // What a method writes is walked as the file's own twin is, made by the method itself.
    if (!matrix.FIRST_CLASS_MATRIX.some(row => row.run === method.action)) gaps.push(`${method.id}: no first-class matrix row is made by ${method.action}`);
  }
  noGaps([...new Set(gaps)]);
});

test('every fixture of the first-class matrix is walked by one spec, and every row is made by a run of its fixture', async () => {
  const { FIRST_CLASS_FIXTURES, FIRST_CLASS_MATRIX, FIRST_CLASS_SPECS } = await import('./browser/helpers/compute-first-class.mjs');
  const gaps = [];
  // Each spec listed is a file of the browser suite, and the fixtures they walk are the matrix's, each once.
  const specsFolder = new URL('./browser/', import.meta.url);
  for (const spec of Object.keys(FIRST_CLASS_SPECS)) {
    if (!existsSync(new URL(spec, specsFolder))) gaps.push(`${spec}: listed in FIRST_CLASS_SPECS, and no such spec`);
  }
  const walked = Object.values(FIRST_CLASS_SPECS).flat();
  for (const fixture of Object.keys(FIRST_CLASS_FIXTURES)) {
    const walkers = Object.keys(FIRST_CLASS_SPECS).filter(spec => FIRST_CLASS_SPECS[spec].includes(fixture));
    if (walkers.length !== 1) gaps.push(`${fixture}: walked by ${walkers.length === 0 ? 'no spec' : walkers.join(' and ')} (FIRST_CLASS_SPECS)`);
  }
  for (const fixture of new Set(walked)) {
    if (!Object.hasOwn(FIRST_CLASS_FIXTURES, fixture)) gaps.push(`${fixture}: walked by a spec, and no fixture of FIRST_CLASS_FIXTURES`);
  }
  // A row is walked by the test of the run that makes its twin, so that run is one of its fixture's.
  for (const row of FIRST_CLASS_MATRIX) {
    const named = `${row.structure} ${row.computed.slot}/${row.computed.key} on ${row.fixture}`;
    if (!Object.hasOwn(FIRST_CLASS_FIXTURES, row.fixture)) gaps.push(`${named}: no fixture of FIRST_CLASS_FIXTURES`);
    else if (!FIRST_CLASS_FIXTURES[row.fixture].runs.some(run => run.type === row.run)) gaps.push(`${named}: ${row.run} is no run of its fixture`);
  }
  noGaps(gaps);
});
