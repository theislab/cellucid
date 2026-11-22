/**
 * The pure parts every computation goes through before a number is
 * computed, each held to what it promises:
 *
 * - the option kinds a method's parameters are declared with (`cells`,
 *   `latent`, `graph`, `expression`, `labeling`, `genes`, `result`, a
 *   number or a text that may be nothing, a choice the data rules out): the
 *   values they take, how they read, and the action parameter each derives;
 * - a method's vocabulary (`defineMethod`): inputs of every kind, outputs
 *   written for some options or for each value of one, the two forms of a
 *   name, summary lists, diagnostics, references, each refused by name when
 *   it is not one;
 * - the name and keys of a result (`app/compute/keys.js`): scanpy's keys,
 *   a file's key never replaced, an earlier computed result replaced or kept;
 * - a result's recipe and id (`app/compute/recipe.js`): one id for one set of
 *   values the numbers depend on, finite JSON only;
 * - a run's chain (`app/compute/chain.js`): what is linked, filled, empty and
 *   reused;
 * - `x-array`, which says a string parameter names an array, so a replay on
 *   another dataset names the array made there.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { actionParamsShape, defineAction } from '../assets/js/app/actions/catalog.js';
import { optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { OBS_FIELD_KEY } from '../assets/js/app/actions/definitions/params.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { anySummarySchema } from '../assets/js/app/actions/definitions/compute.js';
import { arraysNamed, geneAxisSlot } from '../assets/js/app/actions/param-names.js';
import { ARRAY_BY_SLOT, ARRAY_SLOTS, RESULT_NAME_PATTERN, assertActionSchema, schemaProblem, withDefaults } from '../assets/js/app/actions/schema.js';
import { mcpToolOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { CELL_SCOPE_PATTERN, MATRIX_PATTERN, defineOptions, describeValue } from '../assets/js/app/analysis/options/option-schema.js';
import { matrixRead } from '../assets/js/app/compute/candidates.js';
import { emptyFill, runChain } from '../assets/js/app/compute/chain.js';
import { recipeRows } from '../assets/js/app/compute/describe.js';
import { decideKeys, takenKeys } from '../assets/js/app/compute/keys.js';
import {
  INPUT_KINDS, defineMethod, elementsOf, keysAt, outputsOf, parameterGrid, referenceOf, summaryOf,
} from '../assets/js/app/compute/methods/define-method.js';
import { METHODS, methodOf, methodSentence, referenceWords } from '../assets/js/app/compute/methods/index.js';
import { recipeId, recipeOf } from '../assets/js/app/compute/recipe.js';
import { STRUCTURES, structuresJson } from '../assets/js/app/compute/structures.js';
import { mapParams, mappingWithArrays } from '../assets/js/app/history/replay.js';
import { readHandoff } from '../assets/js/numerics/engine/handoff.js';
import { FUZZY_GRAPH } from '../assets/js/numerics/programs/fuzzy-graph.js';
import { LEIDEN as LEIDEN_PROGRAM } from '../assets/js/numerics/programs/leiden.js';
import { ELEMENT_SLOT_NAMES } from '../assets/js/data/anndata/element-slots.js';
import { RESERVED_ELEMENT_NAMES } from '../assets/js/data/anndata/reserved-names.js';
import { computedKeyRefusal, folderKey } from '../assets/js/data/anndata/write/names.js';
import { EXAMPLE_SPEC } from './helpers/compute-example-method.mjs';
import { computedTotalsOf } from '../assets/js/app/compute/computed-data.js';
import { layoutOfferOf } from '../assets/js/app/compute/no-embedding.js';

const NEIGHBORS = methodOf('neighbors');
const UMAP = methodOf('umap');
const LEIDEN = methodOf('leiden');

test('the option kinds of a computation: the values each takes, how each reads, and the parameter each derives', () => {
  const options = defineOptions({
    id: 'kinds',
    groups: [],
    options: [
      { key: 'cells', kind: 'cells', label: 'Cells', tip: 't', group: 'essentials', default: 'all' },
      { key: 'rep', kind: 'latent', label: 'Latent space', tip: 't', group: 'essentials', default: null, defaultText: 'The mapped one', means: 'An obsm key.' },
      { key: 'graph', kind: 'graph', label: 'Graph', tip: 't', group: 'essentials', default: null },
      { key: 'columns', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns', tip: 't', group: 'essentials', default: null },
      { key: 'scale', kind: 'number', above: 0, label: 'Scale', tip: 't', group: 'essentials', default: 1 },
      { key: 'dimensions', kind: 'number', integer: true, values: [2, 3], label: 'Dimensions', tip: 't', group: 'essentials', default: 2 },
      { key: 'name', kind: 'text', nullable: true, label: 'Name', tip: 't', group: 'essentials', default: null },
      { key: 'matrix', kind: 'expression', label: 'Matrix', tip: 't', group: 'essentials', default: null },
      { key: 'groupby', kind: 'labeling', automatic: 'sample', label: 'Per sample', tip: 't', group: 'essentials', default: null },
      { key: 'batch', kind: 'labeling', automatic: 'none', label: 'Batch', tip: 't', group: 'essentials', default: null },
      { key: 'mask', kind: 'genes', label: 'Genes', tip: 't', group: 'essentials', default: null },
      { key: 'metrics', kind: 'result', label: 'Metrics', tip: 't', group: 'essentials', default: null },
      {
        key: 'flavor', kind: 'select', label: 'Flavor', tip: 't', group: 'essentials', default: 'auto',
        choices: [{ value: 'auto', label: 'Automatic' }, { value: 'counted', label: 'Counted', unusable: context => (context.holdsCounts ? null : 'needs counts') }],
      },
      {
        key: 'families', kind: 'flags', label: 'Families', tip: 't', group: 'essentials', default: [],
        choices: [{ value: 'mt', label: 'Mitochondrial' }, { value: 'odd', label: 'Odd', unusable: () => 'this dataset names no gene so' }],
      },
    ],
  });
  const refuse = (key, value, context) => options.refuse(key, value, options.defaults(), context);
  // Cells: a word, a page, or the categories of a field.
  for (const value of ['all', 'visible', 'page:Page 1', { field: 'cell_type', categories: ['T cells', 'B cells'] }]) assert.equal(refuse('cells', value), null, JSON.stringify(value));
  for (const value of ['some', 'page:', null, { field: 'cell_type' }, { field: '', categories: ['a'] }, { field: 'f', categories: [] }, { field: 'f', categories: ['a', 'a'] }, { field: 'f', categories: ['a'], more: 1 }]) {
    assert.match(refuse('cells', value), /^Cells must be all, visible/, JSON.stringify(value));
  }
  assert.equal(refuse('cells', 'page:Gone', { cellsRefusal: value => (value === 'page:Gone' ? 'there is no page "Gone"' : null) }), 'Cells: there is no page "Gone"');
  // A latent space and a graph: a key, or nothing for the one the data offers; the open dataset says which keys it has.
  assert.equal(refuse('rep', null), null);
  assert.equal(refuse('rep', 'X_pca'), null);
  assert.match(refuse('rep', ''), /Latent space must be a latent space \(an obsm key\)/);
  assert.match(refuse('graph', 7), /Graph must be a neighbor graph \(an obsp key\)/);
  assert.equal(refuse('rep', 'X_none', { latentRefusal: key => `obsm has no "${key}"` }), 'Latent space: obsm has no "X_none"');
  assert.equal(refuse('graph', 'g', { graphRefusal: () => null }), null);
  // A number that may be nothing, one over a bound it may not reach, one of a few values; a text that may be nothing.
  assert.equal(refuse('columns', null), null);
  assert.match(refuse('columns', 0), /at least 1/);
  assert.match(refuse('scale', 0), /Scale must be more than 0/);
  assert.equal(refuse('scale', 1e-9), null);
  assert.match(refuse('scale', null), /must be a number/);
  assert.match(refuse('dimensions', 4), /Dimensions must be 2 or 3/);
  assert.equal(refuse('name', null), null);
  assert.match(refuse('name', 5), /Name must be text/);
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'boolean', nullable: true, label: 'A', tip: 't', group: 'essentials', default: false }] }), /nullable is true on a number or a text/);
  // A matrix as Data mapping names it; a labeling, a gene column and a result by their keys; the data says which it has.
  for (const value of [null, 'X', 'raw', 'layer:counts']) assert.equal(refuse('matrix', value), null, String(value));
  for (const value of ['', 'layer:', 'layers/counts', 7]) assert.match(refuse('matrix', value), /Matrix must be X, raw or layer:<layer name>/, String(value));
  assert.equal(refuse('matrix', 'layer:gone', { matrixRefusal: value => `there is no ${value}` }), 'Matrix: there is no layer:gone');
  assert.equal(refuse('groupby', 'sample'), null);
  assert.match(refuse('groupby', ''), /Per sample must be a categorical field \(an obs key\)/);
  assert.equal(refuse('groupby', 'n_counts', { labelingRefusal: () => 'n_counts is not categorical' }), 'Per sample: n_counts is not categorical');
  assert.match(refuse('mask', 3), /Genes must be a boolean column of the genes \(a var key\)/);
  assert.equal(refuse('mask', 'highly_variable', { genesRefusal: () => null }), null);
  for (const value of ['obs/total_counts', 'obs/rna:total_counts', 'rna:var/highly_variable', 'raw.var/highly_variable']) assert.equal(refuse('metrics', value), null, value);
  for (const value of ['total_counts', 'cells/x', 'var/']) assert.match(refuse('metrics', value), /Metrics must be a computed result as slot\/key/, value);
  assert.equal(refuse('metrics', 'obs/x', { resultRefusal: name => `no result ${name}` }), 'Metrics: no result obs/x');
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'labeling', label: 'A', tip: 't', group: 'essentials', default: null }] }), /automatic says what a labeling left to Automatic is/);
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'genes', automatic: 'sample', label: 'A', tip: 't', group: 'essentials', default: null }] }), /on a labeling only/);
  // A choice the data rules out stays a choice, refused with its reason; with no data nothing rules it out.
  assert.equal(refuse('flavor', 'counted'), null);
  assert.equal(refuse('flavor', 'counted', { holdsCounts: true }), null);
  assert.equal(refuse('flavor', 'counted', { holdsCounts: false }), 'Flavor: needs counts');
  assert.equal(refuse('flavor', 'auto', { holdsCounts: false }), null);
  // A choice that needs counts, against the matrix the form's context says a record reads (`candidates.js`
  // `matrixRead`, what the run's plan reads): ruled out exactly where the run's resolve refuses it. Automatic reads a
  // layer by a counts name, then raw, then X, when it holds whole numbers, else the mapped matrix as stored: a layer of
  // whole numbers under another name (scVelo's `spliced`) is no counts Automatic reads.
  const datasetOf = matrices => ({
    getMappingGroupChoices: () => [{ value: null }, ...matrices.map(([value, counts]) => ({ value, counts, usable: true }))],
    getDataMapping: () => ({ expression: 'X' }),
  });
  const datasets = [
    ['no matrix holds counts', datasetOf([['X', false], ['layer:m1', false]])],
    ['a layer named counts holds them', datasetOf([['X', false], ['layer:counts', true]])],
    ['only a layer of another name holds whole numbers', datasetOf([['X', false], ['layer:spliced', true], ['layer:unspliced', true]])],
    ['X holds counts', datasetOf([['X', true]])],
  ];
  const shapeOf = holdsCounts => ({
    cells: 50, width: 20, entriesMost: 2000, target_sum: 1e4, totals: { source: 'summed' }, log1p: null, labeling: null, genesSelected: 30,
    expression: { genes: 30, selected: 30, entries: 500, orientation: 'cells', holdsCounts, varAxis: 'var' },
  });
  let ruledOut = 0;
  for (const method of METHODS) {
    const defaults = method.options.defaults();
    for (const entry of method.options.entries.filter(each => each.choices?.some(choice => choice.unusable !== undefined))) {
      for (const [what, dataset] of datasets) {
        for (const matrix of [null, 'X', 'layer:spliced']) {
          for (const { value } of entry.choices) {
            const record = { ...defaults, [entry.key]: value, matrix };
            const read = matrixRead(dataset, matrix);
            const form = method.options.refuse(entry.key, value, record, { matrixRead: named => matrixRead(dataset, named) });
            let run = null;
            try {
              method.kernel.resolve(record, shapeOf(read.counts));
            } catch (error) {
              if (!(error instanceof RangeError)) throw error;
              run = error.message;
            }
            assert.equal(form !== null, run !== null, `${method.id}, ${entry.key} ${value}, matrix ${matrix ?? 'Automatic'}, ${what}: the form ${form === null ? 'offers' : 'rules out'} what a run ${run === null ? 'takes' : 'refuses'}`);
            if (form !== null) ruledOut++;
          }
        }
      }
      // Where the form does not know what the record reads, it rules nothing out: the run's plan decides.
      for (const { value } of entry.choices) assert.equal(method.options.refuse(entry.key, value, defaults, {}), null, `${method.id}: ${value} with the matrices not known yet`);
    }
  }
  assert.ok(ruledOut > 0, 'some choice is ruled out somewhere');
  assert.deepEqual(matrixRead(datasets[2][1], null), { key: 'X', counts: false }, 'Automatic reads X as stored beside a layer of whole numbers of another name');
  assert.deepEqual(matrixRead(datasets[1][1], null), { key: 'layer:counts', counts: true });
  assert.deepEqual(matrixRead({ getMappingGroupChoices: () => null, getDataMapping: () => ({ expression: 'X' }) }, null), { key: 'X', counts: null }, 'a dataset that lists no matrices says nothing of their counts');
  assert.equal(refuse('families', ['mt', 'odd'], {}), 'Families: this dataset names no gene so');
  assert.equal(refuse('families', ['mt'], {}), null);
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'select', label: 'A', tip: 't', group: 'essentials', default: 'b', choices: [{ value: 'b', label: 'B', unusable: 'no' }] }] }), /unusable is a function of the context/);

  const said = key => describeValue(options.entry(key), options.defaults()[key]);
  assert.deepEqual(['cells', 'rep', 'graph', 'columns', 'name', 'matrix', 'groupby', 'batch', 'mask', 'metrics'].map(said), ['All open cells', 'Automatic', 'Automatic', 'None', 'None', 'Automatic', 'Automatic', 'None', 'Automatic', 'Automatic']);
  assert.deepEqual(['X', 'raw', 'layer:counts'].map(value => describeValue(options.entry('matrix'), value)), ['X', 'raw.X', 'layers[\'counts\']']);
  assert.equal(describeValue(options.entry('cells'), 'page:Page 1'), 'Page Page 1');
  assert.equal(describeValue(options.entry('cells'), { field: 'cell_type', categories: ['T cells', 'B cells'] }), 'cell_type: T cells, B cells');
  assert.equal(options.describeDefault('rep'), 'The mapped one');

  // The parameter each derives accepts what the option accepts, and says which array a key names.
  const param = (key, words) => optionParamSchema(options.entry(key), words);
  for (const key of options.keys) assertActionSchema({ ...param(key), default: options.defaults()[key] }, key);
  const cells = param('cells', { labelled: false });
  assert.deepEqual(cells.oneOf[0], { type: 'string', pattern: CELL_SCOPE_PATTERN });
  assert.equal(cells.oneOf[1].properties.field, OBS_FIELD_KEY);
  assert.equal(cells.description, undefined, 'no words of its own where it is not labelled');
  for (const value of ['all', 'page:P', { field: 'f', categories: ['a'] }]) assert.equal(schemaProblem(cells, value), null);
  for (const value of ['none', { field: 'f', categories: [] }, { field: 'f' }]) assert.notEqual(schemaProblem(cells, value), null);
  assert.deepEqual(param('rep', { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'obsm', description: 'An obsm key.' });
  assert.equal(param('rep').description, 'Latent space: An obsm key.');
  assert.deepEqual(param('graph', { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'obsp' });
  assert.deepEqual(param('columns', { labelled: false }), { type: ['integer', 'null'], minimum: 1 });
  assert.deepEqual(param('scale', { labelled: false }), { type: 'number', exclusiveMinimum: 0 });
  assert.deepEqual(param('dimensions', { labelled: false }), { type: 'integer', enum: [2, 3] });
  assert.deepEqual(param('name', { labelled: false }), { type: ['string', 'null'], minLength: 1 });
  // A matrix is no array a replay remaps; a labeling, a gene column and a result name the array they read.
  assert.deepEqual(param('matrix', { labelled: false }), { type: ['string', 'null'], pattern: MATRIX_PATTERN });
  assert.deepEqual(param('groupby', { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'obs' });
  assert.deepEqual(param('mask', { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'var' });
  assert.deepEqual(param('metrics', { labelled: false }), { type: ['string', 'null'], pattern: RESULT_NAME_PATTERN, 'x-array': ARRAY_BY_SLOT });
  for (const value of ['raw', null]) assert.equal(schemaProblem(param('matrix'), value), null);
  assert.notEqual(schemaProblem(param('matrix'), 'counts'), null);
  assert.deepEqual(param('flavor', { labelled: false }).enum, ['auto', 'counted'], 'a choice the data may rule out is still one an agent can name');
});

test('a method is declared whole or refused by name, and the structures it may write are said once', () => {
  const spec = {
    id: 'example', family: 'clustering', scanpy: 'tl.example', title: 'example clusters', does: 'an example', writes: 'obs example', tip: 'An example.',
    options: [{ key: 'graph', kind: 'graph', label: 'Graph', default: null, scanpy: 'obsp', help: 'The graph.' }],
    inputs: [{ role: 'graph', kind: 'graph', option: 'graph' }],
    outputs: [{ role: 'labels', structure: 'obs.labels', final: true }],
    name: { form: 'named', base: () => 'example', keys: base => ({ labels: base }) },
    kernel: LEIDEN.kernel, recorded: {}, summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
    notes: () => [], diagnostics: [], describe: () => 'Computed', code: () => 'sc.tl.example(adata)',
    cite: [{ text: 'A paper.', doi: '10.1000/example' }], differsFromScanpy: ['It is an example.'],
  };
  const method = defineMethod(spec);
  assert.equal(method.action, 'compute.example');
  assert.deepEqual(method.options.keys, ['graph', 'cells', 'key_added', 'if_exists', 'show']);
  assert.deepEqual(method.outputs, [{ role: 'labels', slot: 'obs', structure: 'obs.labels', final: true, when: null, writtenWhen: null, each: null, cellTotals: false }]);
  assert.deepEqual(method.inputs, [{ role: 'graph', kind: 'graph', slot: 'obsp', option: 'graph', from: null, makes: null, of: null, reads: null, orAll: false }]);
  assert.equal(method.options.entry('key_added').scanpy, 'key_added', 'a name scanpy takes as key_added');
  assert.throws(() => defineMethod({ ...spec, family: 'other' }), /Method 'example': its family is one of/);
  assert.throws(() => defineMethod({ ...spec, options: [...spec.options, { key: 'cells', kind: 'cells', label: 'Cells', default: 'all', scanpy: null, help: 'x' }] }), /every method has the option 'cells'/);
  assert.throws(() => defineMethod({ ...spec, outputs: [{ role: 'labels', structure: 'obs.unknown', final: true }] }), /structure 'obs.unknown', which app\/compute\/structures.js does not list/);
  assert.throws(() => defineMethod({ ...spec, inputs: [{ role: 'graph', kind: 'graph', option: 'missing' }] }), /named by the option 'missing', which the method does not have/);
  assert.throws(() => defineMethod({ ...spec, inputs: [{ role: 'rep', kind: 'latent', option: 'graph' }] }), /is a latent, named by an option of kind latent, and its option 'graph' is a graph/);
  assert.throws(() => defineMethod({ ...spec, name: { form: 'named', base: () => 'example', keys: () => ({}) } }), /gives no key for its output 'labels'/);
  assert.throws(() => defineMethod({ ...spec, name: { base: () => 'example', keys: base => ({ labels: base }) } }), /name is of the form 'named'/);
  // A key that does not follow from the name would leave numbering no free key to find.
  assert.throws(() => defineMethod({ ...spec, name: { form: 'named', base: () => 'example', keys: () => ({ labels: 'fixed' }) } }), /name.keys gives 'fixed' to its output 'labels' for every name/);
  assert.throws(() => defineMethod({ ...spec, diagnostics: () => [] }), /diagnostics lists the plots its details draw/);
  assert.throws(() => defineMethod({ ...spec, notes: [] }), /notes is a function/);
  assert.throws(() => defineMethod({ ...spec, cite: [{ text: 'A paper.', doi: 'none' }] }), /cite lists what to cite/);
  assert.throws(() => defineMethod({ ...spec, extra: 1 }), /unknown part 'extra'/);
  // What a kernel answers is held to what the method declares.
  assert.throws(() => summaryOf(method, { resolved: {}, shape: {}, summaries: [{ vertices: 3, edgeless: 0, clusters0: 1, quality0: 0 }], about: { labels: { sizes: [3] } } }), /gives the summary number 'clusters', which its summary does not list/);
  assert.throws(() => elementsOf({ ...method, kernel: { elements: () => ({}) } }, { resolved: { params: {} }, keys: { labels: 'example' } }), /says nothing of what the output 'labels' holds/);

  for (const method of METHODS) for (const output of method.outputs) assert.equal(output.slot, STRUCTURES[output.structure].slot);
  assert.deepEqual(Object.keys(JSON.parse(structuresJson()).structures), Object.keys(STRUCTURES));
});

test('a method\'s vocabulary: inputs of every kind, outputs by its options, a set of fixed keys, lists, plots and what it stands for', () => {
  const method = defineMethod(EXAMPLE_SPEC);
  const defaults = method.options.defaults();
  const recipe = params => ({ ...params, ...method.kernel.resolve(params, {}).params });

  // Inputs: each kind with its slot and its words; what reads a result says of which method and which roles.
  assert.deepEqual(method.inputs.map(input => [input.role, input.kind, input.slot]), [['matrix', 'expression', null], ['groups', 'labeling', 'obs'], ['genes', 'genes', 'var'], ['families', 'families', 'var'], ['metrics', 'result', null]]);
  assert.deepEqual(Object.keys(INPUT_KINDS), ['latent', 'graph', 'labeling', 'genes', 'families', 'expression', 'result']);
  const metrics = method.inputs.at(-1);
  assert.deepEqual([metrics.of, metrics.reads(defaults), metrics.makes], ['leiden', { required: ['labels'], optional: [] }, { method: 'leiden', output: 'labels', pass: ['cells'] }]);
  assert.equal(method.inputs[2].orAll, true);
  const without = role => EXAMPLE_SPEC.inputs.filter(input => input.role !== role);
  const refused = (change, words) => assert.throws(() => defineMethod({ ...EXAMPLE_SPEC, ...change }), words);
  refused({ inputs: [...without('metrics'), { role: 'metrics', kind: 'result', option: 'metrics', of: 'leiden' }] }, /exactly when it is of kind result/);
  refused({ inputs: [...without('groups'), { role: 'groups', kind: 'labeling', option: 'groupby', of: 'leiden', reads: () => ({}) }] }, /exactly when it is of kind result/);
  refused({ inputs: [...without('groups'), { role: 'groups', kind: 'labeling', option: 'groupby', orAll: true }] }, /only as an input of kind genes/);
  refused({ inputs: [...without('matrix'), { role: 'matrix', kind: 'expression', option: 'matrix', makes: { method: 'pca', output: 'latent', pass: [] } }] }, /which no method makes/);
  refused({ inputs: [...without('metrics'), { ...EXAMPLE_SPEC.inputs.at(-1), makes: { method: 'neighbors', output: 'connectivities', pass: [] } }] }, /reads a result of 'leiden', so that is what makes it/);
  refused({ inputs: [...without('genes'), { role: 'genes', kind: 'genes', option: 'groupby' }] }, /is a genes, named by an option of kind genes, and its option 'groupby' is a labeling/);
  refused({ inputs: [...EXAMPLE_SPEC.inputs, { role: 'rep', kind: 'labeling', from: 'groups' }] }, /the one input that does is the latent space a graph was made from/);
  const many = Array.from({ length: 9 }, (_, at) => ({ value: `f${at}`, label: `F ${at}` }));
  refused({ options: EXAMPLE_SPEC.options.map(option => (option.key === 'qc_vars' ? { ...option, choices: many, default: [] } : option)) }, /reads at most 8 gene families/);
  // A family is found by its pattern, named by scanpy's key: a choice with no pattern is refused where the method is defined, not when it is run.
  refused({ options: EXAMPLE_SPEC.options.map(option => (option.key === 'qc_vars' ? { ...option, choices: [...option.choices, { value: 'odd', label: 'Odd' }] } : option)) }, /offers odd, which none is/);

  // Outputs: the superset is every output any recipe writes; a recipe writes the ones its options say, a family in the choices' order.
  assert.deepEqual(method.superset.map(output => output.role), ['pct.20', 'pct.50', 'embedding', 'extra']);
  assert.deepEqual(outputsOf(method, recipe(defaults)).map(output => output.role), ['pct.20', 'embedding']);
  assert.deepEqual(outputsOf(method, recipe({ ...defaults, percent_top: ['50', '20'], with_extra: true })).map(output => [output.role, output.family, output.value]),
    [['pct.20', 'pct', '20'], ['pct.50', 'pct', '50'], ['embedding', 'embedding', null], ['extra', 'extra', null]]);
  assert.deepEqual(outputsOf(method, recipe({ ...defaults, percent_top: [] })).map(output => output.role), ['embedding'], 'no value, no instance');
  assert.throws(() => outputsOf(method, { ...defaults, percent_top: null }), /written for each value of 'percent_top', and the recipe holds null/);
  refused({ outputs: [{ role: 'pct', structure: 'obs.labels', final: true, each: 'flavor' }, EXAMPLE_SPEC.outputs[1]] }, /names 'flavor', which is no flags option/);
  refused({ outputs: [EXAMPLE_SPEC.outputs[1], { role: 'extra', structure: 'uns.record', final: true, when: () => true }] }, /says when it is written in a clause \(writtenWhen\)/);
  refused({ options: EXAMPLE_SPEC.options.map(option => (option.key === 'percent_top' ? { ...option, choices: [{ value: 'Top 20', label: 'Top 20' }] } : option)) }, /whose choice 'Top 20' is no end of a role/);

  // A set of fixed keys: a number or a given name is a suffix every key takes, so the set moves as one.
  assert.deepEqual(keysAt(method, { params: recipe(defaults) }), { name: null, superset: { 'pct.20': 'pct_top_20', 'pct.50': 'pct_top_50', embedding: 'X_example', extra: 'example' }, written: { 'pct.20': 'pct_top_20', embedding: 'X_example' } });
  assert.deepEqual(keysAt(method, { params: recipe(defaults), number: 2 }).written, { 'pct.20': 'pct_top_20_2', embedding: 'X_example_2' });
  assert.deepEqual(keysAt(method, { params: { ...recipe(defaults), key_added: 'raw' }, number: 3 }).written, { 'pct.20': 'pct_top_20_raw_3', embedding: 'X_example_raw_3' });
  assert.equal(method.options.entry('key_added').scanpy, null, 'scanpy has no argument for a suffix of fixed keys');
  assert.throws(() => keysAt(method, { params: defaults, number: 0 }), /a whole number from 1/);
  refused({ name: { form: 'set', keys: { pct: 'pct', embedding: 'X_example', extra: 'example' } } }, /a function of the value it is written for/);
  refused({ name: { form: 'set', keys: { pct: value => `p${value}`, embedding: 'same', extra: 'same', more: 'x' } } }, /names 'more', which is no output of it/);
  refused({ name: { form: 'set', keys: { pct: () => 'one', embedding: 'X_example', extra: 'example' } } }, /'pct.20' and 'pct.50' are both written as obs\['one'\]/);
  refused({ name: { form: 'named', base: () => 'example', keys: base => ({ pct: base, embedding: base, extra: base }) } }, /which only a set of fixed keys can name/);

  // Summary: a list as long as the recipe says, a number answered only where its options say.
  const made = (summary, params = recipe(defaults)) => summaryOf({ ...method, kernel: { summary: () => summary } }, { resolved: { params }, shape: {}, summaries: [], about: {} });
  assert.deepEqual(made({ cells: 4, shares: [0.5] }), { cells: 4, shares: [0.5] });
  assert.deepEqual(made({ cells: 4, shares: [0.5, 0.25], extra_cells: 2 }, recipe({ ...defaults, percent_top: ['20', '50'], with_extra: true })), { cells: 4, shares: [0.5, 0.25], extra_cells: 2 });
  assert.throws(() => made({ cells: 4, shares: [0.5, 0.25] }), /gives \[0.5,0.25\] for the summary number 'shares', which is a list of 1 finite numbers/);
  assert.throws(() => made({ cells: 4, shares: [Number.NaN] }), /which is a list of 1 finite numbers/);
  assert.throws(() => made({ cells: 4, shares: [0.5], extra_cells: 1 }), /'extra_cells', which this recipe does not answer/);
  assert.throws(() => made({ cells: 4, shares: [0.5] }, recipe({ ...defaults, with_extra: true })), /gives undefined for the summary number 'extra_cells'/);
  refused({ summary: [{ key: 'shares', label: 'Shares', type: 'numbers' }] }, /gives length\(params\) exactly when it is a list of numbers/);
  refused({ summary: [{ key: 'cells', label: 'Cells', type: 'integer', length: () => 1 }] }, /gives length\(params\) exactly when it is a list of numbers/);
  const schema = anySummarySchema([method, LEIDEN]);
  assert.deepEqual(schema.properties.shares, { type: 'array', items: { type: 'number' } });
  assert.throws(() => anySummarySchema([method, { id: 'other', summary: [{ key: 'shares', type: 'number' }] }]), /'shares' is a numbers of 'example-set' and a number of 'other'/);
  const step = getActionCatalog();
  assert.equal(step.get('compute.leiden').result.required.includes('clusters'), true);

  // Diagnostics read the result alone: its summary, its elements, the inputs its recipe names.
  assert.deepEqual(method.diagnostics.map(diagnostic => [diagnostic.id, diagnostic.plot, diagnostic.reads, diagnostic.axes]), [['spread', 'histogram', { summary: ['shares'], elements: ['pct.20'], inputs: ['groups'], ranked: false, dependants: false }, null]]);
  const plot = (reads, more = {}) => ({ diagnostics: [{ id: 'spread', title: 'Shares by group', plot: 'histogram', reads, ...more }] });
  refused(plot({ summary: ['gone'] }), /reads summary 'gone', which it does not have/);
  refused(plot({ elements: ['pct.100'], inputs: ['nothing'] }), /reads output 'pct.100', input 'nothing'/);
  refused(plot({ elsewhere: ['x'] }), /reads \{ summary, elements, inputs, ranked, dependants \}/);
  refused(plot({ elements: ['pct.20'], dependants: 'yes' }), /dependants: true for the results computed from it/);
  // The genes a method ranks are read only of a method that ranks them; points say which elements their axes are.
  refused(plot({ elements: ['pct.20'], ranked: true }), /reads the genes it ranks \(ranked\), and it ranks none/);
  refused(plot({ elements: ['pct.20'] }, { plot: 'scatterplot' }), /draws points, so it says which elements its axes are/);
  refused(plot({ elements: ['pct.20'] }, { plot: 'scatterplot', axes: { x: null, y: 'pct.50' } }), /draws its y axis from 'pct.50', which is none of the elements it reads/);
  refused(plot({ elements: ['pct.20'] }, { plot: 'scatterplot', axes: { x: null, y: 'pct.20', log: ['z'] } }), /names the axes on a log scale/);
  refused({ diagnostics: [{ id: 'Spread', title: 'Spread', plot: 'histogram', reads: { summary: ['cells'] } }] }, /an id of its own, lowercase words/);

  // What it stands for, by flavour; scanpy having none is said by a reference, and a reference is one of three forms.
  assert.deepEqual(referenceOf(method, recipe(defaults)), { package: 'scry', function: 'exampleSelection' });
  assert.equal(referenceWords(method, recipe({ ...defaults, flavor: 'paper' })), 'An example paper');
  assert.equal(referenceWords(method, defaults), 'scry::exampleSelection');
  assert.equal(referenceWords(NEIGHBORS, NEIGHBORS.options.defaults()), 'sc.pp.neighbors');
  assert.match(methodSentence(method), /^An example of every part \(scry::exampleSelection\): obs pct_top/);
  assert.throws(() => referenceOf({ ...method, reference: () => ({ package: 'scanpy', function: 'nowhere' }) }, defaults), /'nowhere' is no function name of scanpy/);
  assert.throws(() => referenceOf({ ...method, reference: () => ({ paper: 'no doi', words: 'w', call: 'c' }) }, defaults), /a paper is \{ paper: doi, words, call \}/);
  refused({ reference: undefined }, /scanpy has no function for it, so its reference says what it stands for/);
  assert.doesNotThrow(() => defineMethod({ ...EXAMPLE_SPEC, scanpy: 'experimental.pp.highly_variable_genes' }));
  refused({ scanpy: 'experimental.highly_variable_genes' }, /scanpy names the scanpy function it stands for/);

  // A row a later step reads is said before it is made: its width, of an array of rows.
  refused({ kernel: { ...EXAMPLE_SPEC.kernel, widths: undefined } }, /its kernel gives widths\(resolved, shape\)/);
  refused({ kernel: { ...EXAMPLE_SPEC.kernel, marked: () => ({}) } }, /marked\(resolved, shape\).*exactly when it writes a gene selection/);
  refused({ ranked: () => ({ flag: 'pct', by: [], order: [] }) }, /it ranks genes \(ranked\), and writes no gene selection to rank/);
  refused({ options: EXAMPLE_SPEC.options.map(option => (option.key === 'flavor' ? { ...option, choices: () => [] } : option)) }, /has choices fixed in its declaration/);

  // The grid every recipe check walks: each own option moved alone to each value its declaration names.
  const grid = parameterGrid(method);
  assert.deepEqual(grid[0], defaults);
  for (const flavor of ['auto', 'plain', 'paper', 'stored']) assert.ok(grid.some(params => params.flavor === flavor), flavor);
  for (const values of [[], ['20'], ['50'], ['20', '50']]) assert.ok(grid.some(params => JSON.stringify(params.percent_top) === JSON.stringify(values)), JSON.stringify(values));
  assert.ok(grid.some(params => params.with_extra === true) && grid.every(params => params.cells === 'all'), 'the options every method has stay at their defaults');
  assert.equal(new Set(grid.map(params => JSON.stringify(params))).size, grid.length);

  // The recipe in words: a matrix as Data mapping names it, the genes read, the families, a result read.
  const recipeOfInputs = {
    method: 'neighbors', params: {}, scope: { cells: null, n: 3 }, seed: null, keys: { distances: 'distances', connectivities: 'connectivities', neighbors: 'neighbors' },
  };
  const words = inputs => recipeRows({ ...recipeOfInputs, inputs }).filter(row => row.name !== 'Method' && row.name !== 'Cells' && row.name !== 'Written as').map(row => row.value);
  assert.deepEqual(words([
    { role: 'rep', slot: 'layers', key: 'counts', modality: null, from: { file: 'f' }, columns: null },
    { role: 'rep', slot: 'raw', key: null, modality: null, from: { file: 'f' }, columns: null },
    { role: 'rep', slot: 'var', key: 'highly_variable', modality: null, from: { result: 'r' }, columns: null },
    { role: 'rep', slot: 'var', key: null, modality: null, from: { file: 'f' }, columns: null, patterns: [{ family: 'mt' }, { family: 'ribo' }] },
    { role: 'rep', slot: 'obs', key: 'total_counts_2', modality: null, from: { result: 'r' }, columns: null, keys: { total_counts: 'total_counts_2' } },
  ]), [
    'layers[\'counts\'] (stored in the file)', 'raw.X (stored in the file)', 'var[\'highly_variable\'] (computed)',
    'gene families mt, ribo by var_names', 'obs/total_counts_2 (computed)',
  ]);
  // An input that read nothing says what the run took instead, in the words of its kind: a gene selection of no
  // column every gene, a labeling of no field every cell together (QC flags with no sample field, its Per sample
  // on); a kind that always reads something has no such words, and a recipe that says otherwise is refused.
  const nothingRead = (method, role, slot) => recipeRows({
    method, params: {}, scope: { cells: null, n: 3 }, seed: null, keys: {},
    inputs: [{ role, slot, key: null, modality: null, from: { file: 'f' }, columns: null }],
  }).find(row => row.name === methodOf(method).options.entry(methodOf(method).inputs.find(input => input.role === role).option).label).value;
  assert.equal(nothingRead('pca', 'mask', 'var'), 'every gene');
  assert.equal(nothingRead('qc-flags', 'groups', 'obs'), 'every cell together');
  assert.throws(() => nothingRead('neighbors', 'rep', 'obsm'), /latent input reads something/);
});

/**
 * An element named `[<modality>:]<slot>/<key>` (`rna:obs/total_counts` is the modality's own;
 * `obs/rna:total_counts` the global column a MuData may store for it).
 */
const elementNamed = name => {
  const at = name.indexOf('/');
  const [modality, slot] = name.slice(0, at).includes(':') ? name.slice(0, at).split(':') : [null, name.slice(0, at)];
  return { slot, modality, key: name.slice(at + 1) };
};
/** The keys in use, by `takenKeys` from lists of named elements: the file's, and the computed ones each with its result. */
const taken = (file = [], computed = {}) => takenKeys({
  stored: (slot, modality) => file.map(elementNamed).filter(element => element.slot === slot && element.modality === modality).map(element => element.key),
  computed: (slot, modality) => Object.entries(computed).map(([name, result]) => ({ ...elementNamed(name), result }))
    .filter(element => element.slot === slot && element.modality === modality),
});
const keysFor = (method, options, inUse, run = {}) => decideKeys({ method, params: { ...method.options.defaults(), ...options }, taken: inUse, ...run });

test('the name and keys of a result: scanpy\'s keys, a file\'s key never replaced, a computed one replaced or kept', () => {
  // The usual names, as scanpy writes them.
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken()), { refusal: null, name: 'neighbors', keys: { distances: 'distances', connectivities: 'connectivities', neighbors: 'neighbors' }, replaces: [] });
  assert.deepEqual(keysFor(NEIGHBORS, { key_added: 'near' }, taken()).keys, { distances: 'near_distances', connectivities: 'near_connectivities', neighbors: 'near' });
  assert.deepEqual(keysFor(NEIGHBORS, { key_added: 'neighbors' }, taken()).keys, { distances: 'neighbors_distances', connectivities: 'neighbors_connectivities', neighbors: 'neighbors' }, 'a name given is a prefix, whatever it is: scanpy\'s key_added');
  assert.deepEqual(keysFor(UMAP, {}, taken()).keys, { embedding: 'X_umap', umap: 'umap' });
  assert.deepEqual(keysFor(UMAP, { n_components: 3 }, taken()).keys, { embedding: 'X_umap_3d', umap: 'umap_3d' });
  assert.deepEqual(keysFor(UMAP, { key_added: 'X_mine' }, taken()).keys, { embedding: 'X_mine', umap: 'X_mine' }, 'a given name is the key of both, as scanpy\'s key_added');
  assert.deepEqual(keysFor(LEIDEN, {}, taken()).keys, { labels: 'leiden', leiden: 'leiden' });
  assert.deepEqual(keysFor(LEIDEN, { resolution: 0.5 }, taken()).keys, { labels: 'leiden_r0.5', leiden: 'leiden_r0.5' });
  assert.deepEqual(keysAt(LEIDEN, { params: { ...LEIDEN.options.defaults(), resolution: 2 } }).written, { labels: 'leiden_r2', leiden: 'leiden_r2' });

  // A key the file stores is never replaced: the usual name takes the first number no key of the file has, in every slot it writes.
  assert.equal(keysFor(LEIDEN, {}, taken(['obs/leiden'])).name, 'leiden_2');
  assert.equal(keysFor(LEIDEN, {}, taken(['uns/leiden', 'obs/leiden_2'])).name, 'leiden_3', 'a key of any slot it writes moves the name');
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken(['obsp/connectivities'])).keys, { distances: 'neighbors_2_distances', connectivities: 'neighbors_2_connectivities', neighbors: 'neighbors_2' });
  assert.deepEqual(keysFor(UMAP, {}, taken(['obsm/X_umap'])).keys, { embedding: 'X_umap_2', umap: 'umap_2' });
  // A name the person gave that the file stores is refused, with the one that is free.
  const refusedGiven = keysFor(LEIDEN, { key_added: 'cell_type' }, taken(['obs/cell_type', 'obs/cell_type_2']));
  assert.deepEqual(Object.keys(refusedGiven), ['refusal']);
  assert.ok(refusedGiven.refusal.includes('obs[\'cell_type\']') && refusedGiven.refusal.includes('cell_type_3 is free'), refusedGiven.refusal);
  assert.match(keysFor(LEIDEN, { key_added: 'a/b' }, taken()).refusal, /The obs key 'a\/b' contains a character/);

  // Among computed keys the person says: replace (each mounted element under a key it writes), or keep both.
  const computed = { 'obs/leiden': 'result-a', 'uns/leiden': 'result-a', 'obs/leiden_2': 'result-b' };
  assert.deepEqual(keysFor(LEIDEN, {}, taken([], computed)), {
    refusal: null, name: 'leiden', keys: { labels: 'leiden', leiden: 'leiden' },
    replaces: [{ slot: 'obs', key: 'leiden', modality: null, result: 'result-a' }, { slot: 'uns', key: 'leiden', modality: null, result: 'result-a' }],
  });
  assert.deepEqual(keysFor(LEIDEN, { if_exists: 'keep' }, taken([], computed)), { refusal: null, name: 'leiden_3', keys: { labels: 'leiden_3', leiden: 'leiden_3' }, replaces: [] });
  assert.equal(keysFor(LEIDEN, { key_added: 'leiden', if_exists: 'keep' }, taken([], computed)).name, 'leiden_3');
  // A step run again on a file that stores the usual key replaces what it made there, and does not add another.
  const onFile = taken(['obs/leiden'], { 'obs/leiden_2': 'result-b', 'uns/leiden_2': 'result-b' });
  assert.deepEqual(keysFor(LEIDEN, {}, onFile).replaces, [{ slot: 'obs', key: 'leiden_2', modality: null, result: 'result-b' }, { slot: 'uns', key: 'leiden_2', modality: null, result: 'result-b' }]);
  assert.equal(keysFor(LEIDEN, { if_exists: 'keep' }, onFile).name, 'leiden_3');
  // One key of several taken: only that element is replaced.
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken([], { 'obsp/distances': 'result-c' })).replaces, [{ slot: 'obsp', key: 'distances', modality: null, result: 'result-c' }]);
});

test('a set of fixed keys is numbered as one over every key the method can write, a modality\'s keys are its own, and names are compared as folders', () => {
  const example = defineMethod(EXAMPLE_SPEC);
  // One number for the whole set: a key of any output the method can write moves every key, whichever options run.
  assert.deepEqual(keysFor(example, {}, taken()), { refusal: null, name: null, keys: { 'pct.20': 'pct_top_20', embedding: 'X_example' }, replaces: [] });
  for (const percentTop of [['20'], ['20', '50'], ['50']]) {
    const decided = keysFor(example, { percent_top: percentTop }, taken(['obs/pct_top_50']));
    assert.deepEqual(decided.keys, Object.fromEntries([...percentTop.map(value => [`pct.${value}`, `pct_top_${value}_2`]), ['embedding', 'X_example_2']]), `percent_top ${percentTop}: a key it does not write this time still moves the set`);
  }
  assert.deepEqual(keysFor(example, {}, taken(['uns/example'])).keys, { 'pct.20': 'pct_top_20_2', embedding: 'X_example_2' }, 'an output written only for some options moves the set too');
  // A given name is a suffix every key takes; refused when the file stores any key of the suffixed set, with the one that is free.
  assert.deepEqual(keysFor(example, { key_added: 'raw' }, taken()).keys, { 'pct.20': 'pct_top_20_raw', embedding: 'X_example_raw' });
  assert.match(keysFor(example, { key_added: 'raw' }, taken(['obsm/X_example_raw'])).refusal, /obsm\['X_example_raw'\].*raw_2 is free/);

  // A modality's element is that modality's: another modality's key and the global one's do not hold it, and
  // the global column a MuData stores for it (`obs['rna:pct_top_20']`) does, as the page shows both under one name.
  const rna = { modality: 'rna' };
  assert.equal(keysFor(example, {}, taken(['obs/pct_top_20']), rna).keys['pct.20'], 'pct_top_20');
  assert.equal(keysFor(example, {}, taken(['adt:obs/pct_top_20']), rna).keys['pct.20'], 'pct_top_20');
  assert.equal(keysFor(example, {}, taken(['rna:obs/pct_top_20']), rna).keys['pct.20'], 'pct_top_20_2');
  assert.equal(keysFor(example, {}, taken(['obs/rna:pct_top_20']), rna).keys['pct.20'], 'pct_top_20_2');
  assert.equal(keysFor(example, {}, taken(['obs/rna:pct_top_20'])).keys['pct.20'], 'pct_top_20', 'a dataset of one modality has no global column of a modality');
  assert.deepEqual(keysFor(example, {}, taken([], { 'rna:obsm/X_example': 'result-r' }), rna).replaces, [{ slot: 'obsm', key: 'X_example', modality: 'rna', result: 'result-r' }]);
  assert.deepEqual(keysFor(example, {}, taken([], { 'rna:obsm/X_example': 'result-r' })).replaces, [], 'the global result is not the modality\'s');
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken([], { 'obsp/distances': 'result-c' }), rna).replaces, [{ slot: 'obsp', key: 'distances', modality: null, result: 'result-c' }], 'no modality has a graph of its own');

  // A gene selection of a run on raw.X is raw's: its key moves past raw.var's stored column, not past var's.
  const selecting = defineMethod({
    ...EXAMPLE_SPEC, id: 'example-selection',
    outputs: [...EXAMPLE_SPEC.outputs, { role: 'hv', structure: 'var.selection', final: true }],
    name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, hv: 'highly_variable' } },
    kernel: { ...EXAMPLE_SPEC.kernel, marked: () => ({ hv: 2 }) },
  });
  const raw = { varAxis: 'raw' };
  assert.equal(keysFor(selecting, {}, taken(['raw.var/highly_variable']), raw).keys.hv, 'highly_variable_2');
  assert.equal(keysFor(selecting, {}, taken(['var/highly_variable']), raw).keys.hv, 'highly_variable');
  assert.equal(keysFor(selecting, {}, taken(['raw.var/highly_variable'])).keys.hv, 'highly_variable', 'a run on X writes var, which raw.var does not hold');
  assert.deepEqual(keysFor(selecting, {}, taken([], { 'raw.var/highly_variable': 'result-raw' }), raw).replaces.map(element => [element.slot, element.result]), [['raw.var', 'result-raw']]);

  // Names are compared as a file system compares them: letter case and Unicode form are one folder.
  assert.equal(keysFor(LEIDEN, {}, taken(['obs/Leiden'])).name, 'leiden_2');
  assert.match(keysFor(LEIDEN, { key_added: 'Cell_Type' }, taken(['obs/cell_type'])).refusal, /obs\['Cell_Type'\].*Cell_Type_2 is free/);
  assert.match(keysFor(LEIDEN, { key_added: 'café' }, taken(['uns/café'])).refusal, /is free/, 'one name in two Unicode forms');
  // Two computed keys of one slot that fold to one are kept apart: the usual name moves past a computed
  // element spelled otherwise, and replaces only one under its own key.
  const mine = taken([], { 'obs/Leiden': 'result-given', 'uns/Leiden': 'result-given' });
  assert.deepEqual(keysFor(LEIDEN, {}, mine), { refusal: null, name: 'leiden_2', keys: { labels: 'leiden_2', leiden: 'leiden_2' }, replaces: [] });
  assert.deepEqual(keysFor(LEIDEN, { key_added: 'Leiden' }, mine).replaces.map(element => element.result), ['result-given', 'result-given']);
});

test('a computed result never takes a name Cellucid or anndata writes for itself, and a name that cannot move refuses its method', () => {
  // Refused when given, each with its reason; compared as folders too.
  for (const [given, words] of [
    ['cellucid', /uns\['cellucid'\] is reserved/],
    ['Cellucid', /uns\['Cellucid'\] is reserved/],
    ['cellucid_highlight__mine', /obs\['cellucid_highlight__mine'\] starts with cellucid_highlight__/],
    ['cellucid_original_position', /obs\['cellucid_original_position'\] is reserved/],
    ['_index', /obs\['_index'\] is the name of the obs frame's index/],
  ]) assert.match(keysFor(LEIDEN, { key_added: given }, taken()).refusal, words, given);
  // A usual name skips a number whose keys hit one.
  const reservedRecord = defineMethod({ ...EXAMPLE_SPEC, name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, extra: 'cellucid' } } });
  assert.deepEqual(keysFor(reservedRecord, { with_extra: true }, taken()).keys, { 'pct.20': 'pct_top_20_2', embedding: 'X_example_2', extra: 'cellucid_2' });
  // A key that does not move with the number, or a reserved start every number keeps, would never free:
  // the method is refused by name instead of numbering for ever.
  const fixed = { ...LEIDEN, name: { form: 'named', base: () => 'leiden', keys: () => ({ labels: 'fixed', leiden: 'fixed_record' }) } };
  assert.throws(() => keysFor(fixed, {}, taken(['obs/fixed'])), /Method 'leiden': name.keys gives 'fixed' to its output 'labels' at every number/);
  assert.deepEqual(keysFor(fixed, {}, taken()).keys, { labels: 'fixed', leiden: 'fixed_record' }, 'nothing blocks it: nothing to number');
  const highlighted = defineMethod({ ...EXAMPLE_SPEC, name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, pct: value => `cellucid_highlight__${value}` } } });
  assert.throws(() => keysFor(highlighted, {}, taken()), /Method 'example-set': name.keys gives 'cellucid_highlight__20_2' to its output 'pct.20' at every number/);

  // The rule itself: every slot has its reserved names; the frame's own index is one in a frame's slot only.
  assert.deepEqual(Object.keys(RESERVED_ELEMENT_NAMES), [...ELEMENT_SLOT_NAMES]);
  assert.equal(computedKeyRefusal('var', 'gene_ids', { frameIndex: 'gene_ids' }), 'var[\'gene_ids\'] is the name of the var frame\'s index: give another name.');
  assert.equal(computedKeyRefusal('obsm', 'gene_ids', { frameIndex: 'gene_ids' }), null);
  assert.match(computedKeyRefusal('raw.var', 'CELLUCID_GENE_SET__T'), /starts with cellucid_gene_set__/);
  assert.match(computedKeyRefusal('varm', 'cellucid_prefix_counts'), /is reserved/);
  assert.equal(computedKeyRefusal('raw.varm', 'cellucid_prefix_counts'), null, 'raw has no prefix counts');
  assert.throws(() => computedKeyRefusal('layers', 'counts'), /A computed element is in one of/);
  assert.equal(folderKey('café'), folderKey('CAFÉ'));
  assert.notEqual(folderKey('leiden'), folderKey('leiden_2'));
});

test('a recipe is what the numbers depend on, in one form, and its id is one for one recipe', async () => {
  const shape = { cells: 50_000, width: 30 };
  const recipe = options => {
    const params = { ...NEIGHBORS.options.defaults(), ...options };
    return recipeOf({
      method: NEIGHBORS, resolved: NEIGHBORS.kernel.resolve(params, shape), scope: { cells: null, n: shape.cells },
      inputs: { rep: { key: 'X_pca', from: { file: 'file-key' } } }, keys: decideKeys({ method: NEIGHBORS, params, taken: taken() }).keys,
    });
  };
  /** The same value with every record's keys in the opposite order. */
  const reversed = value => (Array.isArray(value) ? value.map(reversed)
    : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) : value);
  const usual = recipe({});
  assert.deepEqual(Object.keys(usual), ['method', 'params', 'inputs', 'scope', 'seed', 'keys']);
  assert.deepEqual(usual.inputs, [{ role: 'rep', slot: 'obsm', key: 'X_pca', modality: null, from: { file: 'file-key' }, columns: null }]);
  assert.deepEqual(recipe({ n_pcs: 10 }).inputs[0].columns, [0, 10]);
  assert.deepEqual(usual.scope, { cells: null, n: 50_000 });
  const id = await recipeId(usual);
  assert.match(id, /^[0-9a-f]{64}$/);
  // How the options were given, shown or named leaves the recipe as it is: the same result, made once.
  assert.equal(await recipeId(recipe({ show: true, if_exists: 'keep', cells: 'visible' })), id, 'what is not a value the numbers depend on is not in it');
  assert.deepEqual(Object.keys(reversed(usual)), Object.keys(usual).reverse());
  assert.equal(await recipeId(reversed(usual)), id, 'the order of its keys is not part of it');
  for (const other of [recipe({ n_neighbors: 16 }), recipe({ random_state: 1 }), recipe({ key_added: 'near' }), { ...usual, scope: { cells: 'digest', n: 50_000 } }, { ...usual, inputs: [{ ...usual.inputs[0], from: { result: 'a'.repeat(64) } }] }]) {
    assert.notEqual(await recipeId(other), id);
  }
  // An input a later method follows takes the columns it is told; a recipe is finite JSON.
  const umap = recipeOf({
    method: UMAP, resolved: UMAP.kernel.resolve(UMAP.options.defaults(), { cells: 100, width: 10 }), scope: { cells: null, n: 100 }, keys: keysAt(UMAP, { params: UMAP.options.defaults() }).written,
    inputs: { graph: { key: 'connectivities', from: { result: id } }, rep: { key: 'X_pca', from: { file: 'file-key' }, columns: [0, 10] } },
  });
  assert.deepEqual(umap.inputs.map(input => [input.role, input.slot, input.from, input.columns]), [['graph', 'obsp', { result: id }, null], ['rep', 'obsm', { file: 'file-key' }, [0, 10]]]);
  // Every option the numbers depend on is in the recipe: a layout from another learning rate is another result.
  const slower = { ...umap, params: UMAP.kernel.resolve({ ...UMAP.options.defaults(), alpha: 0.5 }, { cells: 100, width: 10 }).params };
  assert.deepEqual([umap.params.alpha, slower.params.alpha], [1, 0.5]);
  assert.notEqual(await recipeId(slower), await recipeId(umap));
  assert.throws(() => recipeOf({ method: UMAP, resolved: UMAP.kernel.resolve(UMAP.options.defaults(), { cells: 100, width: 10 }), scope: { cells: null, n: 100 }, keys: {}, inputs: { graph: { key: 'g', from: { file: 'f' } } } }), /needs its input 'rep'/);
  await assert.rejects(async () => recipeId({ ...usual, params: { ...usual.params, delta: Infinity } }), /finite numbers: recipe.params.delta is Infinity/);
  await assert.rejects(async () => recipeId({ ...usual, seed: undefined }), /recipe.seed is undefined/);
  await assert.rejects(async () => recipeId({ ...usual, scope: { cells: new Uint32Array(2), n: 2 } }), /recipe.scope.cells is a typed array/);
});

test('a run\'s chain: a method that needs another reads its arrays where they lie, a stored graph is handed over, a kept result computes nothing', async () => {
  const shape = { cells: 900, width: 12 };
  const entry = (method, more = {}) => ({ method, resolved: method.kernel.resolve(method.options.defaults(), shape), shape, ...more });
  const feeds = { graph: { method: 0, output: 'connectivities' } };

  // Neighbors, then the clusters and the layout of its graph: three history steps, one chain.
  const { steps, methods: [neighbors, leiden, umap] } = runChain([entry(NEIGHBORS), entry(LEIDEN, { feeds }), entry(UMAP, { feeds })]);
  assert.deepEqual([neighbors.steps, leiden.steps, umap.steps], [[0, 1], [2], [3]]);
  assert.equal(steps[1].program, FUZZY_GRAPH);
  assert.deepEqual(neighbors.fills, [{ role: 'rep', part: 'values', step: 0, input: 'latent' }]);
  assert.deepEqual(steps[2].links, { indptr: { step: 1, output: 'indptr' }, indices: { step: 1, output: 'indices' }, data: { step: 1, output: 'data' } });
  assert.deepEqual(leiden.fills, [], 'nothing of a graph the run made is read from storage');
  // A made graph has no weights of cells to themselves: that part, and the subset no one names, are handed over empty.
  assert.deepEqual(leiden.empties, [{ step: 2, input: 'selfWeight' }, { step: 2, input: 'subset' }]);
  assert.deepEqual(steps[2].inputLengths, { selfWeight: 0, subset: 0 });
  // The layout reads the graph in place and the latent from whoever opened the chain.
  assert.deepEqual(Object.keys(steps[3].links).sort(), ['data', 'indices', 'indptr']);
  assert.deepEqual(umap.fills, [{ role: 'rep', part: 'values', step: 3, input: 'latent' }]);
  assert.deepEqual(umap.gives, { embedding: { step: 3, parts: { values: 'positions' } } });

  // A graph the file stores, or a result already kept: every part is handed over, the diagonal apart.
  const stored = { ...shape, entriesMost: 20_000 };
  const { steps: [alone], methods: [own] } = runChain([{ ...entry(LEIDEN), shape: stored }]);
  assert.equal(alone.program, LEIDEN_PROGRAM);
  assert.deepEqual(own.fills.map(fill => [fill.part, fill.input]), [['indptr', 'indptr'], ['indices', 'indices'], ['data', 'data'], ['diagonal', 'selfWeight']]);
  assert.deepEqual(alone.inputLengths, { indptr: 901, indices: 20_000, data: 20_000, selfWeight: 900, subset: 0 });
  assert.deepEqual(own.empties, [{ step: 0, input: 'subset' }]);
  const { steps: afterKept, methods: [kept, later] } = runChain([entry(NEIGHBORS, { reuse: true }), { ...entry(LEIDEN, { feeds }), shape: stored }]);
  assert.deepEqual(kept, { method: 'neighbors', reuse: true, steps: [], fills: [], empties: [], gives: {}, passes: {}, reads: {}, widths: {} });
  assert.equal(afterKept.length, 1);
  assert.equal(later.fills.length, 4, 'a kept result is read like any stored array');

  // What the run cannot be is said: a graph handed over with no size, a method read before it is made.
  assert.throws(() => runChain([entry(LEIDEN)]), /its engine input 'indices' is handed over, so the run says how many elements it holds at most/);
  assert.throws(() => runChain([entry(LEIDEN, { feeds }), entry(NEIGHBORS)]), /reads its input 'graph' from a method that is not before it in the run/);
  assert.throws(() => runChain([entry(NEIGHBORS), entry(LEIDEN, { feeds: { graph: { method: 0, output: 'neighbors' } } })]), /which that method's kernel does not give/);

  // An empty input is filled with no element of its type.
  const { port1, port2 } = new MessageChannel();
  const [, empty] = await Promise.all([emptyFill({ type: 'f32', length: 0, row: 1, port: port1 }, null), readHandoff({ type: 'f32', length: 0, row: 1, port: port2 })]);
  assert.ok(empty instanceof Float32Array && empty.length === 0);
});

test('x-array: a string that names an array says its slot, changes no value, and follows the keys a replay made', () => {
  for (const slot of ARRAY_SLOTS) assertActionSchema({ type: ['string', 'null'], 'x-array': slot }, slot);
  assert.throws(() => assertActionSchema({ type: 'integer', 'x-array': 'obs' }, 'p'), /x-array annotates a string with the slot/);
  assert.throws(() => assertActionSchema({ type: 'string', 'x-array': 'cells' }, 'p'), /one of obs, var, obsm/);
  assert.deepEqual(actionParamsShape({ type: 'string', minLength: 1, 'x-array': 'obs' }), { type: 'string', minLength: 1 }, 'saying which array a string names is no new version of a parameter');

  const catalog = getActionCatalog();
  // No tool carries the annotation: an agent reads the parameter's own words.
  const leiden = catalog.get('compute.leiden');
  assert.equal(JSON.stringify(mcpToolOf({ ...leiden, tool: 'compute_leiden' })).includes('x-array'), false);
  assert.equal(leiden.params.properties.graph['x-array'], 'obsp');
  assert.equal(catalog.get('compute.neighbors').params.properties.use_rep['x-array'], 'obsm');
  assert.equal(catalog.get('mapping.set').params.properties.knn['x-array'], 'obsp');
  assert.equal(catalog.get('mapping.set').params.properties.latent['x-array'], 'obsm');

  // On another dataset a replay's neighbors wrote neighbors_2 (the file stores connectivities) and its clusters leiden_2:
  // the later steps of that replay name what it made, each in its own slot.
  let mapping = mappingWithArrays(null,
    { arrays: [{ slot: 'obsp', key: 'distances' }, { slot: 'obsp', key: 'connectivities' }, { slot: 'uns', key: 'neighbors' }] },
    { arrays: [{ slot: 'obsp', key: 'neighbors_2_distances' }, { slot: 'obsp', key: 'neighbors_2_connectivities' }, { slot: 'uns', key: 'neighbors_2' }] });
  mapping = mappingWithArrays(mapping, { arrays: [{ slot: 'obs', key: 'leiden' }, { slot: 'uns', key: 'leiden' }] }, { arrays: [{ slot: 'obs', key: 'leiden_2' }, { slot: 'uns', key: 'leiden_2' }] });
  const recorded = withDefaults(leiden.params, { graph: 'connectivities', resolution: 2, cells: { field: 'leiden', categories: ['3'] } });
  const here = mapParams(leiden, recorded, mapping);
  assert.equal(here.graph, 'neighbors_2_connectivities');
  assert.deepEqual(here.cells, { field: 'leiden_2', categories: ['3'] });
  assert.deepEqual({ ...here, graph: null, cells: null }, { ...recorded, graph: null, cells: null }, 'nothing else of the step changes');
  assert.equal(mapParams(catalog.get('mapping.set'), { knn: 'connectivities', latent: 'connectivities' }, mapping).knn, 'neighbors_2_connectivities');
  assert.equal(mapParams(catalog.get('mapping.set'), { knn: 'connectivities', latent: 'connectivities' }, mapping).latent, 'connectivities', 'a pair holds for its slot alone');
  // A result is named by its slot and key together: removing or reading "obsp/connectivities" there names what the replay made here.
  const remove = catalog.get('compute.remove');
  assert.equal(remove.params.properties.result['x-array'], ARRAY_BY_SLOT);
  assert.equal(catalog.get('compute.result').params.properties.result['x-array'], ARRAY_BY_SLOT);
  assert.deepEqual(mapParams(remove, { result: 'obsp/connectivities', with_dependents: true }, mapping), { result: 'obsp/neighbors_2_connectivities', with_dependents: true });
  assert.deepEqual(mapParams(remove, { result: 'obs/leiden', with_dependents: false }, mapping), { result: 'obs/leiden_2', with_dependents: false });
  assert.deepEqual(mapParams(remove, { result: 'obsm/connectivities', with_dependents: false }, mapping), { result: 'obsm/connectivities', with_dependents: false }, 'a key of another slot is another array');
  // A result of a modality's own element is named with its modality first, and mapped in its slot of that modality.
  const named = mapParams(remove, { result: 'rna:var/highly_variable', with_dependents: false }, null);
  assert.equal(named.result, 'rna:var/highly_variable');
  assert.deepEqual(arraysNamed(remove, { result: 'rna:var/highly_variable' }), [{ slot: 'var', key: 'highly_variable', modality: 'rna' }]);
  assert.deepEqual(arraysNamed(remove, { result: 'obs/rna:total_counts' }), [{ slot: 'obs', key: 'rna:total_counts' }], 'a modality\'s column of the cells as the page presents it');
  assert.equal(schemaProblem(remove.params, { result: 'raw.var/highly_variable' }), null);
  // A column of the genes is on the gene axis the step reads: its own matrix, else the mapped one.
  const reads = defineAction({
    type: 'example.genes', title: 'An example', summary: 'x', group: 'Example', reads: [], effect: 'view', touches: ['settings'], describe: () => 'x', code: () => 'x',
    params: {
      type: 'object', additionalProperties: false,
      properties: { matrix: { type: ['string', 'null'], pattern: MATRIX_PATTERN }, mask: { type: ['string', 'null'], 'x-array': 'var' } },
    },
  });
  const mapped = expression => domain => (domain === 'mapping' ? { expression } : undefined);
  assert.equal(geneAxisSlot(reads, { matrix: 'raw', mask: 'hv' }), 'raw.var');
  assert.equal(geneAxisSlot(reads, { matrix: 'layer:counts', mask: 'hv' }, mapped('raw')), 'var');
  assert.equal(geneAxisSlot(reads, { matrix: null, mask: 'hv' }, mapped('raw')), 'raw.var', 'Automatic reads the mapped matrix');
  assert.equal(geneAxisSlot(reads, { matrix: null, mask: 'hv' }), 'var');
  assert.equal(geneAxisSlot(catalog.get('mapping.set'), {}, mapped('raw')), 'raw.var', 'a step with no matrix of its own reads the mapped one');
  assert.deepEqual(arraysNamed(reads, { matrix: 'raw', mask: 'hv' }), [{ slot: 'raw.var', key: 'hv' }]);
  assert.deepEqual(arraysNamed(reads, { matrix: null, mask: 'hv' }, mapped('X')), [{ slot: 'var', key: 'hv' }]);
  const onRaw = mapParams(reads, { matrix: 'raw', mask: 'hv' }, mappingWithArrays(null, { arrays: [{ slot: 'raw.var', key: 'hv' }] }, { arrays: [{ slot: 'raw.var', key: 'hv_2' }] }));
  assert.equal(onRaw.mask, 'hv_2', 'a replay maps it by the pair of that axis');
  // In a dataset of several modalities, of the modality the step names, else the mapped one: the data mapping's
  // highly variable genes are such a column.
  const ofModality = (expression, modality) => domain => (domain === 'mapping' ? { expression, modality } : undefined);
  assert.deepEqual(arraysNamed(catalog.get('mapping.set'), { highly_variable: 'hv' }, ofModality('X', 'rna')), [{ slot: 'var', key: 'hv', modality: 'rna' }]);
  assert.deepEqual(arraysNamed(catalog.get('mapping.set'), { highly_variable: 'hv', modality: 'adt' }, ofModality('X', 'rna')), [{ slot: 'var', key: 'hv', modality: 'adt' }]);
  assert.deepEqual(arraysNamed(catalog.get('mapping.set'), { highly_variable: 'hv' }, ofModality('raw', null)), [{ slot: 'raw.var', key: 'hv' }]);
  // What an action names through the state it runs on keeps its modality.
  const throughState = { params: { type: 'object', properties: {} }, names: () => [{ slot: 'var', key: 'hv', modality: 'rna' }] };
  assert.deepEqual(arraysNamed(throughState, {}), [{ slot: 'var', key: 'hv', modality: 'rna' }]);

  // The options every method has carry their words for people (`x-doc`), and no tool carries them.
  for (const key of ['cells', 'key_added', 'if_exists', 'show']) {
    const param = leiden.params.properties[key];
    assert.ok(typeof param['x-doc'] === 'string' && param['x-doc'].length > 40 && param.description === undefined, key);
  }
  // A method's own option that says nothing more to an agent than its name does the same; one that does keeps those words.
  assert.equal(leiden.params.properties.n_iterations['x-doc'], LEIDEN.options.entry('n_iterations').help);
  assert.equal(leiden.params.properties.n_iterations.description, undefined);
  assert.deepEqual([leiden.params.properties.graph.description, leiden.params.properties.graph['x-doc']], [LEIDEN.options.entry('graph').means, undefined]);
  assert.equal(JSON.stringify(mcpToolOf({ ...leiden, tool: 'compute_leiden' })).includes('x-doc'), false);
  assert.deepEqual(actionParamsShape({ type: 'boolean', 'x-doc': 'Words.' }), { type: 'boolean' });
  assert.throws(() => assertActionSchema({ type: 'boolean', description: 'a', 'x-doc': 'b' }, 'p'), /x-doc is the words of a parameter that has no description/);
  // A definition whose schema the catalog checks may carry it (a string alone).
  assert.doesNotThrow(() => defineAction({
    type: 'example.named', title: 'An example', summary: 'x', group: 'Example', reads: [], effect: 'view', touches: ['settings'],
    params: { type: 'object', additionalProperties: false, properties: { column: OBS_FIELD_KEY } }, describe: () => 'x', code: () => 'x',
  }));
});

test('generic code reads a method\'s declaration, never its name: the cells\' totals a median is taken over, and the layout Compute one offers', () => {
  // A method of its own that sums each cell's counts and writes a layout, in another family than QC metrics' and UMAP's.
  const totals = defineMethod({
    ...EXAMPLE_SPEC, id: 'example-totals',
    outputs: [...EXAMPLE_SPEC.outputs, { role: 'sums', structure: 'obs.numbers', final: true, cellTotals: true }],
    name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, sums: 'example_sums' } },
  });
  const result = {
    id: 'r-1', method: totals.id, asked: null, summary: null, elements: [{ slot: 'obs', key: 'example_sums', modality: null, role: 'final', structure: 'obs.numbers', digest: 'd', about: null }],
    recipe: { method: totals.id, keys: { sums: 'example_sums' }, scope: { cells: null, n: 12 }, inputs: [{ role: 'matrix', slot: 'layers', key: 'counts', modality: null, from: { file: 'f' }, columns: null }] },
  };
  const methodsOf = id => (id === totals.id ? totals : methodOf(id));
  assert.deepEqual(computedTotalsOf({ inputs: {}, results: [result] }, methodsOf), [{ key: 'example_sums', expression: 'layer:counts', modality: null, cells: 12 }]);
  // Without the declaration the same column is no total.
  assert.deepEqual(computedTotalsOf({ inputs: {}, results: [{ ...result, method: 'example-set' }] }, id => (id === 'example-set' ? defineMethod(EXAMPLE_SPEC) : methodOf(id))), []);
  // The first method that writes a layout is what Compute one offers, in its family's row.
  assert.deepEqual(layoutOfferOf([methodOf('leiden'), totals, ...METHODS]), { row: 'prepare', method: 'example-totals' });
  assert.deepEqual(layoutOfferOf(METHODS), { row: 'neighbors', method: 'umap' });
  // A total is one obs column, at most one of a method.
  const refused = (outputs, words) => assert.throws(() => defineMethod({ ...EXAMPLE_SPEC, outputs, name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, sums: 's', more: 'm' } } }), words);
  refused([...EXAMPLE_SPEC.outputs, { role: 'sums', structure: 'var.numbers', final: true, cellTotals: true }], /says it is each cell's total of the matrix read as cellTotals: true, on one obs column/);
  refused([...EXAMPLE_SPEC.outputs, { role: 'sums', structure: 'obs.numbers', final: true, cellTotals: true }, { role: 'more', structure: 'obs.numbers', final: true, cellTotals: true }], /one output at most is each cell's total/);
});
