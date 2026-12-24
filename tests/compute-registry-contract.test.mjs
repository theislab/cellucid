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

import { actionParamsShape, createActionCatalog, defineAction, stepOfAnotherVersion } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { OBS_FIELD_KEY } from '../assets/js/app/actions/definitions/params.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { anySummarySchema, methodAction } from '../assets/js/app/actions/definitions/compute.js';
import { arraysNamed, geneAxisSlot } from '../assets/js/app/actions/param-names.js';
import { ARRAY_BY_SLOT, ARRAY_SLOTS, RESULT_NAME_PATTERN, assertActionSchema, schemaProblem, withDefaults } from '../assets/js/app/actions/schema.js';
import { mcpToolOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { MATRIX_PATTERN, defineOptions, describeValue } from '../assets/js/app/analysis/options/option-schema.js';
import { CELL_SCOPE_PATTERN } from '../assets/js/app/analysis/shared/cell-scope.js';
import { automaticLabelingKey, matrixRead } from '../assets/js/app/compute/candidates.js';
import { emptyFill, partSteps, runChain, secondPartMade } from '../assets/js/app/compute/chain.js';
import { recipeRows } from '../assets/js/app/compute/describe.js';
import { decideKeys, takenKeys } from '../assets/js/app/compute/keys.js';
import {
  INPUT_KINDS, SHARED_OPTIONS_VERSION, elementsOf, groupingInputOf, inputOfRole, inputsAt, keysAt, outputsOf, parameterGrid, referenceCall, referenceLanguage, referenceName, referenceOf, summaryOf, supersetOf,
} from '../assets/js/app/compute/methods/define-method.js';
import { METHODS, methodOf, methodSentence, referenceWords, requiresSentence } from '../assets/js/app/compute/methods/index.js';
import { recipeId, recipeOf } from '../assets/js/app/compute/recipe.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { STRUCTURES, structuresDocument } from '../assets/js/app/compute/structures.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { mapParams, mappingWithArrays, replayPlanOf } from '../assets/js/app/history/replay.js';
import { readHandoff } from '../assets/js/numerics/engine/handoff.js';
import { NEIGHBOR_WEIGHTS } from '../assets/js/numerics/programs/neighbor-weights.js';
import { categoriesRead, labelingsRead } from '../scripts/generate-compute-reference.mjs';
import { LEIDEN as LEIDEN_PROGRAM } from '../assets/js/numerics/programs/leiden.js';
import { LEIDEN_SEARCH } from '../assets/js/numerics/programs/leiden-search.js';
import { ELEMENT_SLOT_NAMES } from '../assets/js/data/anndata/element-slots.js';
import { RESERVED_ELEMENT_NAMES } from '../assets/js/data/anndata/reserved-names.js';
import { computedKeyRefusal, folderKey } from '../assets/js/data/anndata/write/names.js';
import { EXAMPLE_BATCH_GRAPH_SPEC, EXAMPLE_CORRECTION_SPEC, EXAMPLE_LAYOUT_SPEC, EXAMPLE_NETWORK_SPEC, EXAMPLE_REFERENCE_SPEC, EXAMPLE_SPEC, EXAMPLE_TISSUE_SPEC } from './helpers/compute-example-method.mjs';
import { defineExample } from './helpers/define-example.mjs';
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
      { key: 'columns', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns', tip: 't', group: 'essentials', default: null, defaultText: 'All columns' },
      { key: 'clip', kind: 'number', nullable: true, label: 'Clip', tip: 't', group: 'essentials', default: 3, defaultText: 'Three' },
      { key: 'scale', kind: 'number', above: 0, label: 'Scale', tip: 't', group: 'essentials', default: 1 },
      { key: 'dimensions', kind: 'number', integer: true, values: [2, 3], label: 'Dimensions', tip: 't', group: 'essentials', default: 2 },
      {
        key: 'ladder', kind: 'numbers', above: 0, max: 5, nullable: true, label: 'Resolutions', tip: 't', group: 'essentials', default: null,
        defaultText: 'One resolution', preset: { label: 'Ladder', value: [0.5, 1, 2] },
      },
      { key: 'name', kind: 'text', nullable: true, label: 'Name', tip: 't', group: 'essentials', default: null },
      { key: 'matrix', kind: 'expression', label: 'Matrix', tip: 't', group: 'essentials', default: null },
      { key: 'groupby', kind: 'labeling', automatic: 'sample', label: 'Per sample', tip: 't', group: 'essentials', default: null },
      { key: 'batch', kind: 'labeling', automatic: 'none', label: 'Batch', tip: 't', group: 'essentials', default: null },
      { key: 'carried', kind: 'labelings', automatic: 'cluster', explicitNone: { label: 'None', means: 'none carried' }, label: 'Carried', tip: 't', group: 'essentials', default: null },
      { key: 'mask', kind: 'genes', label: 'Genes', tip: 't', group: 'essentials', default: null },
      { key: 'metrics', kind: 'result', label: 'Metrics', tip: 't', group: 'essentials', default: null },
      { key: 'time', kind: 'pseudotime', label: 'Pseudotime', tip: 't', group: 'essentials', default: null },
      { key: 'basis', kind: 'embedding', label: 'Embedding', tip: 't', group: 'essentials', default: null },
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
  /** `value` refused by option `key`, its reason naming the option as a person reads it (its label). */
  const refusedBy = (key, value, context) => {
    const reason = refuse(key, value, context);
    assert.equal(typeof reason, 'string', `${key} refuses ${JSON.stringify(value)}`);
    assert.ok(reason.toLowerCase().includes(options.entry(key).label.toLowerCase()), `${reason}: names ${options.entry(key).label}`);
    return reason;
  };
  /** `value` refused by option `key` for the data's own reason (`said`, from the context), whole. */
  const refusedForData = (key, value, context, said) => {
    const reason = refusedBy(key, value, context);
    assert.ok(reason.endsWith(said), `${reason}: carries the data's reason "${said}"`);
  };
  // Cells: a word, a page, or the categories of a field.
  for (const value of ['all', 'visible', 'page:Page 1', { field: 'cell_type', categories: ['T cells', 'B cells'] }]) assert.equal(refuse('cells', value), null, JSON.stringify(value));
  for (const value of ['some', 'page:', null, { field: 'cell_type' }, { field: '', categories: ['a'] }, { field: 'f', categories: [] }, { field: 'f', categories: ['a', 'a'] }, { field: 'f', categories: ['a'], more: 1 }]) {
    refusedBy('cells', value);
  }
  refusedForData('cells', 'page:Gone', { cellsRefusal: value => (value === 'page:Gone' ? 'there is no page "Gone"' : null) }, 'there is no page "Gone"');
  // A latent space and a graph: a key, or nothing for the one the data offers; the open dataset says which keys it has.
  assert.equal(refuse('rep', null), null);
  assert.equal(refuse('rep', 'X_pca'), null);
  refusedBy('rep', '');
  refusedBy('graph', 7);
  refusedForData('rep', 'X_none', { latentRefusal: key => `obsm has no "${key}"` }, 'obsm has no "X_none"');
  assert.equal(refuse('graph', 'g', { graphRefusal: () => null }), null);
  // A number that may be nothing, one over a bound it may not reach, one of a few values; a text that may be nothing.
  assert.equal(refuse('columns', null), null);
  assert.equal(refuse('columns', 1), null);
  refusedBy('columns', 0);
  refusedBy('columns', 1.5);
  refusedBy('scale', 0);
  assert.equal(refuse('scale', 1e-9), null);
  refusedBy('scale', null);
  for (const value of [2, 3]) assert.equal(refuse('dimensions', value), null);
  refusedBy('dimensions', 4);
  assert.equal(refuse('name', null), null);
  refusedBy('name', 5);
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'boolean', nullable: true, label: 'A', tip: 't', group: 'essentials', default: false }] }), { code: 'option-nullable' });
  // A list of numbers that may be nothing: distinct, at least one, each within the bounds a number takes, in the order
  // given; its preset is one it takes.
  for (const value of [null, [1], [2, 0.5, 5]]) assert.equal(refuse('ladder', value), null, JSON.stringify(value));
  for (const value of [[], 0.5, [1, Number.NaN], ['1'], [1, 0], [1, 5.01], [1, 2, 1]]) refusedBy('ladder', value);
  assert.equal(refuse('ladder', [5, 1e-9]), null, 'each bound is where it is');
  for (const preset of [{ label: 'Ladder', value: [1, 1] }, { label: 'ladder', value: [1] }, { label: 'Ladder', value: [9] }]) {
    assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'numbers', max: 5, label: 'A', tip: 't', group: 'essentials', default: [1], preset }] }), { code: 'option-preset' }, JSON.stringify(preset));
  }
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'number', label: 'A', tip: 't', group: 'essentials', default: 1, preset: { label: 'One', value: [1] } }] }), { code: 'option-preset' });
  assert.equal(describeValue(options.entry('ladder'), null), 'One resolution');
  assert.equal(describeValue(options.entry('ladder'), [0.5, 1, 2]), '0.5, 1, 2');
  // A matrix as Data mapping names it; a labeling, a gene column and a result by their keys; the data says which it has.
  for (const value of [null, 'X', 'raw', 'layer:counts']) assert.equal(refuse('matrix', value), null, String(value));
  for (const value of ['', 'layer:', 'layers/counts', 7]) refusedBy('matrix', value);
  refusedForData('matrix', 'layer:gone', { matrixRefusal: value => `there is no ${value}` }, 'there is no layer:gone');
  assert.equal(refuse('groupby', 'sample'), null);
  refusedBy('groupby', '');
  refusedForData('groupby', 'n_counts', { labelingRefusal: () => 'n_counts is not categorical' }, 'n_counts is not categorical');
  refusedBy('mask', 3);
  // Several labelings: distinct keys, at least one, each a labeling the data has; or Automatic's one, or none in so many
  // words. The parameter is a list of obs keys a replay follows, each as a labeling's.
  for (const value of [null, false, ['cell_type'], ['cell_type', 'coarse']]) assert.equal(refuse('carried', value), null, JSON.stringify(value));
  for (const value of [[], ['a', 'a'], ['a', ''], 'cell_type', [7], true]) refusedBy('carried', value);
  refusedForData('carried', ['cell_type', 'n_counts'], { labelingRefusal: key => (key === 'n_counts' ? 'n_counts is not categorical' : null) }, 'n_counts is not categorical');
  assert.deepEqual([null, false, ['cell_type', 'coarse']].map(value => describeValue(options.entry('carried'), value)), ['Automatic', 'None', 'cell_type, coarse']);
  assert.deepEqual(optionParamSchema(options.entry('carried')).oneOf[1], { type: ['array', 'null'], minItems: 1, uniqueItems: true, items: { type: 'string', minLength: 1, 'x-array': 'obs' } });
  assert.deepEqual(optionParamSchema({ ...options.entry('carried'), source: 'reference' }).oneOf[1].items, { type: 'string', minLength: 1 }, 'another dataset\'s keys follow no replay');
  // Left to none, null is none read, said as none.
  const kept = defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'labelings', automatic: 'none', label: 'A', tip: 't', group: 'essentials', default: null }] });
  assert.equal(describeValue(kept.entry('a'), null), 'None');
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'labelings', label: 'A', tip: 't', group: 'essentials', default: null }] }), { code: 'option-automatic-labeling' });
  // A pseudotime: any numeric field by its key, stored or computed, or Automatic.
  for (const value of [null, 'dpt_pseudotime', 'latent_time']) assert.equal(refuse('time', value), null, String(value));
  refusedBy('time', '');
  refusedForData('time', 'leiden', { pseudotimeRefusal: key => `${key} is not numeric` }, 'leiden is not numeric');
  // An embedding: an obsm key of 2 or 3 columns, stored or computed, or Automatic (the one the view in focus shows).
  for (const value of [null, 'X_umap', 'X_umap_3d']) assert.equal(refuse('basis', value), null, String(value));
  refusedBy('basis', '');
  refusedForData('basis', 'X_pca', { embeddingRefusal: key => `${key} has 50 columns` }, 'X_pca has 50 columns');
  assert.equal(refuse('mask', 'highly_variable', { genesRefusal: () => null }), null);
  for (const value of ['obs/total_counts', 'obs/rna:total_counts', 'rna:var/highly_variable', 'raw.var/highly_variable']) assert.equal(refuse('metrics', value), null, value);
  for (const value of ['total_counts', 'cells/x', 'var/']) refusedBy('metrics', value);
  refusedForData('metrics', 'obs/x', { resultRefusal: name => `no result ${name}` }, 'no result obs/x');
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'labeling', label: 'A', tip: 't', group: 'essentials', default: null }] }), { code: 'option-automatic-labeling' });
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'genes', automatic: 'sample', label: 'A', tip: 't', group: 'essentials', default: null }] }), { code: 'option-automatic-kind' });
  // A choice the data rules out stays a choice, refused with its reason; with no data nothing rules it out.
  assert.equal(refuse('flavor', 'counted'), null);
  assert.equal(refuse('flavor', 'counted', { holdsCounts: true }), null);
  refusedForData('flavor', 'counted', { holdsCounts: false }, 'needs counts');
  assert.equal(refuse('flavor', 'auto', { holdsCounts: false }), null);
  // A choice that needs counts, against the matrix the form's context says a record reads (`candidates.js`
  // `matrixRead`, what the run's plan reads): ruled out exactly where the run's resolve refuses it. Automatic reads a
  // layer by a counts name, then raw, then X, when it holds whole numbers, else the mapped matrix as stored: a layer of
  // whole numbers under another name (scVelo's `spliced`) is no counts Automatic reads.
  const datasetOf = matrices => ({
    getMappingGroupChoices: () => [{ value: null }, ...matrices.map(([value, counts]) => ({ value, counts, usable: true }))],
    getDataMapping: () => ({ expression: 'X' }),
    getMappingCandidates: () => ({}),
  });
  const datasets = [
    ['no matrix holds counts', datasetOf([['X', false], ['layer:m1', false]])],
    ['a layer named counts holds them', datasetOf([['X', false], ['layer:counts', true]])],
    ['only a layer of another name holds whole numbers', datasetOf([['X', false], ['layer:spliced', true], ['layer:unspliced', true]])],
    ['X holds counts', datasetOf([['X', true]])],
  ];
  const shapeOf = holdsCounts => ({
    cells: 50, width: 20, entriesMost: 2000, target_sum: 1e4, totals: { source: 'summed' }, log1p: null, genesSelected: 30,
    expression: { genes: 30, selected: 30, entries: 500, orientation: 'cells', holdsCounts, varAxis: 'var' },
  });
  let ruledOut = 0;
  for (const method of METHODS) {
    // A gene list a person must name is named: a run of none is refused whatever the matrix.
    const listed = method.options.entries.filter(entry => entry.kind === 'gene-sets' && entry.required === true).map(entry => [entry.key, { name: 'genes', genes: ['GENE1'] }]);
    const defaults = { ...method.options.defaults(), ...Object.fromEntries(listed) };
    // What the method's matrix left to Automatic reads: the counts first, or the mapped matrix.
    const automatic = method.options.keys.includes('matrix') ? method.options.entry('matrix').automatic ?? 'counts' : 'counts';
    for (const entry of method.options.entries.filter(each => each.choices?.some(choice => choice.unusable !== undefined))) {
      for (const [what, dataset] of datasets) {
        for (const matrix of [null, 'X', 'layer:spliced']) {
          for (const { value } of entry.choices) {
            const record = { ...defaults, [entry.key]: value, matrix };
            const read = matrixRead(dataset, matrix, automatic);
            const form = method.options.refuse(entry.key, value, record, { matrixRead: (named, said) => matrixRead(dataset, named, said) });
            let run = null;
            try {
              method.kernel.resolve(record, { ...shapeOf(read.counts), labelings: labelingsRead(method, record, null), ...categoriesRead(method, record) });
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
  assert.deepEqual(matrixRead(datasets[2][1], null), { key: 'X', counts: false, corrected: false, estimated: false }, 'Automatic reads X as stored beside a layer of whole numbers of another name');
  assert.deepEqual(matrixRead(datasets[1][1], null), { key: 'layer:counts', counts: true, corrected: false, estimated: false });
  assert.deepEqual(matrixRead({ getMappingGroupChoices: () => null, getDataMapping: () => ({ expression: 'X' }), getMappingCandidates: () => ({}) }, null), { key: 'X', counts: null, corrected: false, estimated: false }, 'a dataset that lists no matrices says nothing of their counts');
  assert.deepEqual(matrixRead(datasets[1][1], null, 'mapped'), { key: 'X', counts: false, corrected: false, estimated: false }, 'a matrix whose Automatic is the mapped one reads it beside a layer of counts');
  refusedForData('families', ['mt', 'odd'], {}, 'this dataset names no gene so');
  assert.equal(refuse('families', ['mt'], {}), null);
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'select', label: 'A', tip: 't', group: 'essentials', default: 'b', choices: [{ value: 'b', label: 'B', unusable: 'no' }] }] }), { code: 'option-choice-unusable' });
  // A switch the data turns off says why with a function of the context, and only a switch.
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'boolean', label: 'A', tip: 't', group: 'essentials', default: true, off: 'no' }] }), { code: 'option-off' });
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ key: 'a', kind: 'number', label: 'A', tip: 't', group: 'essentials', default: 1, off: () => null }] }), { code: 'option-off' });

  const said = key => describeValue(options.entry(key), options.defaults()[key]);
  assert.deepEqual(['cells', 'rep', 'graph', 'columns', 'name', 'matrix', 'groupby', 'batch', 'mask', 'metrics', 'time'].map(said), ['All open cells', 'Automatic', 'Automatic', 'All columns', 'None', 'Automatic', 'Automatic', 'None', 'Automatic', 'Automatic', 'Automatic']);
  assert.equal(describeValue(options.entry('clip'), null), 'None', 'a number left blank that has a number as its default says none was given');
  assert.equal(describeValue(options.entry('time'), 'dpt_pseudotime'), 'dpt_pseudotime');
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
  assert.deepEqual(param('ladder', { labelled: false }), { type: ['array', 'null'], minItems: 1, uniqueItems: true, items: { type: 'number', exclusiveMinimum: 0, maximum: 5 } });
  for (const value of [null, [1], [0.5, 2]]) assert.equal(schemaProblem(param('ladder'), value), null, JSON.stringify(value));
  for (const value of [[], [0], [1, 1], [6], 1]) assert.notEqual(schemaProblem(param('ladder'), value), null, JSON.stringify(value));
  assert.deepEqual(param('dimensions', { labelled: false }), { type: 'integer', enum: [2, 3] });
  assert.deepEqual(param('name', { labelled: false }), { type: ['string', 'null'], minLength: 1 });
  // A matrix is no array a replay remaps; a labeling, a gene column and a result name the array they read.
  assert.deepEqual(param('matrix', { labelled: false }), { type: ['string', 'null'], pattern: MATRIX_PATTERN });
  assert.deepEqual(param('groupby', { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'obs' });
  assert.deepEqual(param('mask', { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'var' });
  assert.deepEqual(param('time', { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'obs' }, 'a replay elsewhere follows a computed pseudotime\'s key');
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
    outputs: [{ role: 'labels', structure: 'obs.labels', final: true, groups: 'numbers' }],
    name: { form: 'named', base: () => 'example', keys: base => ({ labels: base }) },
    kernel: LEIDEN.kernel, recorded: {}, summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
    notes: () => [], diagnostics: [], describe: () => 'Computed', sentence: () => 'Computed an example', code: () => 'sc.tl.example(adata)',
    cite: [{ text: 'A paper.', doi: '10.1000/example' }], differsFromReference: ['It is an example.'],
  };
  const method = defineExample(spec);
  assert.equal(method.action, 'compute.example');
  assert.deepEqual(method.options.keys, ['graph', 'cells', 'key_added', 'if_exists', 'show']);
  // It is asked to show its result only where one of its outputs has something to show: a record has nothing, nor has a
  // latent space, which the data mapping takes when it names none, asked or not.
  const showing = structures => defineExample({
    ...spec, kernel: { ...spec.kernel, widths: () => ({}) }, outputs: structures.map((structure, at) => ({ role: `r${at}`, structure, final: true })), name: { ...spec.name, keys: base => Object.fromEntries(structures.map((_, at) => [`r${at}`, `${base}${at}`])) },
  }).options.keys.includes('show');
  assert.deepEqual([['uns.record'], ['obsm.latent', 'uns.record'], ['var.numbers'], ['uns.record', 'obsm.embedding'], ['obsp.connectivities']].map(showing), [false, false, false, true, true]);
  assert.throws(() => defineExample({ ...spec, options: [...spec.options, { key: 'show', kind: 'boolean', label: 'Show', default: false, scanpy: null, help: 'Shows it.' }] }), { code: 'option-shared-declared' });
  assert.deepEqual(method.outputs, [{ role: 'labels', slot: 'obs', structure: 'obs.labels', final: true, when: null, writtenWhen: null, each: null, cellTotals: false, lineages: null, carries: null, signed: null, ends: null, mapped: null, sureFrom: null, marksOut: null, predicts: null, groups: 'numbers', by: null, drawnOn: null }]);
  assert.deepEqual(method.inputs, [{ role: 'graph', kind: 'graph', slot: 'obsp', option: 'graph', from: null, makes: null, of: null, reads: null, measures: null, orAll: false, distances: false, tissue: false, beside: null, uncorrected: false, batches: false, testedBetween: null, order: null, against: null, none: null, source: 'open' }]);
  // An input that may read nothing says so in its own words, or its kind's; one of a kind that always reads something cannot.
  const refine = { key: 'restrict_to', kind: 'categories', label: 'Restrict to', default: null, scanpy: 'restrict_to', defaultText: 'Every cell', means: 'Some categories.', help: 'The categories refined.' };
  const refining = { ...spec, options: [...spec.options, refine], inputs: [...spec.inputs, { role: 'restrict', kind: 'categories', option: 'restrict_to', none: 'every cell' }] };
  assert.equal(defineExample(refining).inputs[1].none, 'every cell');
  assert.equal(defineExample({ ...refining, inputs: [...spec.inputs, { role: 'restrict', kind: 'categories', option: 'restrict_to' }] }).inputs[1].none, 'found by the method');
  assert.throws(() => defineExample({ ...spec, inputs: [{ ...spec.inputs[0], none: 'no graph' }] }), { code: 'input-none-always-reads' });
  assert.throws(() => defineExample({ ...refining, inputs: [...spec.inputs, { role: 'restrict', kind: 'categories', option: 'restrict_to', none: 'Every cell' }] }), { code: 'input-none-lower-case' });
  // One that cannot read nothing says so (none: null) where it is found or named, never where something makes it.
  assert.equal(defineExample({ ...refining, inputs: [...spec.inputs, { role: 'restrict', kind: 'categories', option: 'restrict_to', none: null }] }).inputs[1].none, null);
  assert.throws(() => defineExample({ ...spec, inputs: [{ ...spec.inputs[0], none: null }] }), { code: 'input-none-always-reads' });
  const made = { role: 'groups', kind: 'labeling', option: 'groupby', makes: { method: 'leiden', output: 'labels', pass: [] } };
  const grouped = { ...spec, options: [...spec.options, { key: 'groupby', kind: 'labeling', automatic: 'cluster', label: 'Groups', default: null, scanpy: 'groupby', help: 'The groups.' }] };
  assert.equal(defineExample({ ...grouped, inputs: [...spec.inputs, made] }).inputs[1].none, 'every cell together');
  assert.throws(() => defineExample({ ...grouped, inputs: [...spec.inputs, { ...made, none: null }] }), { code: 'input-none-null' });
  // A labeling that carries the categories of a field it read names an input of a field; nothing else carries them.
  assert.equal(defineExample({ ...refining, outputs: [{ ...spec.outputs[0], carries: 'restrict' }] }).outputs[0].carries, 'restrict');
  assert.throws(() => defineExample({ ...refining, outputs: [{ ...spec.outputs[0], carries: 'graph' }] }), { code: 'output-carries-input' });
  assert.throws(() => defineExample({ ...refining, outputs: [{ ...spec.outputs[0], groups: undefined, structure: 'obs.numbers', carries: 'restrict' }] }), { code: 'output-carries-labeling' });
  // The sign of numbers of the cells may say something, for some choices only (they open in a diverging color map); nothing else's does.
  assert.equal(defineExample({ ...spec, outputs: [{ ...spec.outputs[0], groups: undefined, structure: 'obs.numbers', signed: true }] }).outputs[0].signed({}), true);
  assert.throws(() => defineExample({ ...spec, outputs: [{ ...spec.outputs[0], signed: true }] }), { code: 'output-signed' });
  // What is above 0 and below it is said of such numbers, and of nothing else.
  const ends = () => ({ above: 'more b', below: 'more a' });
  const signedNumbers = { ...spec.outputs[0], groups: undefined, structure: 'obs.numbers', signed: true, ends };
  assert.equal(defineExample({ ...spec, outputs: [signedNumbers] }).outputs[0].ends, ends);
  for (const wrong of [{ ...signedNumbers, signed: undefined }, { ...signedNumbers, ends: { above: 'more b', below: 'more a' } }]) {
    assert.throws(() => defineExample({ ...spec, outputs: [wrong] }), { code: 'output-ends' });
  }
  assert.deepEqual(['score', 'record'].map(role => methodOf('score-genes').outputs.find(each => each.role === role)).map(output => ['module', 'mean_z', 'mean', 'median', 'ucell'].filter(flavor => output.signed?.({ flavor }) === true)), [['module', 'mean_z'], []]);
  // A graph input may read the graph's distances where it has them; no other kind has distances.
  assert.equal(defineExample({ ...spec, inputs: [{ ...spec.inputs[0], distances: true }] }).inputs[0].distances, true);
  assert.throws(() => defineExample({ ...spec, inputs: [{ ...spec.inputs[0], distances: 'yes' }] }), { code: 'input-distances' });
  // Or which cells of a tissue lie together, which has no distances to read beside it.
  assert.equal(defineExample({ ...spec, inputs: [{ ...spec.inputs[0], tissue: true }] }).inputs[0].tissue, true);
  for (const odd of [{ tissue: 'yes' }, { tissue: true, distances: true }]) assert.throws(() => defineExample({ ...spec, inputs: [{ ...spec.inputs[0], ...odd }] }), { code: 'input-tissue-graph' });
  // What is by the categories of a labeling, where the method reads several, says which: one of those, the same for every output.
  const { outputs: [paired] } = EXAMPLE_TISSUE_SPEC;
  const pairs = outputs => () => defineExample({ ...EXAMPLE_TISSUE_SPEC, outputs, name: { form: 'set', keys: Object.fromEntries(outputs.map(({ role }) => [role, { from: params => `${params.groupby}_${role}` }])) } });
  assert.equal(groupingInputOf(pairs([paired])()).role, 'groupby');
  assert.throws(pairs([{ ...paired, by: undefined }]), { code: 'output-by-labeling-one' });
  assert.throws(pairs([{ ...paired, by: 'graph' }]), { code: 'output-by-labeling' });
  assert.throws(pairs([paired, { ...paired, role: 'other', by: 'sections' }]), { code: 'outputs-by-one-labeling' });
  assert.throws(() => defineExample({ ...spec, outputs: [{ ...spec.outputs[0], by: 'graph' }] }), { code: 'output-by-labeling' });
  // A second embedding that may be none, left to the other dimension of the first: read after the first, which always
  // reads one; its none is the kind's words.
  const layout = { key: 'basis', kind: 'embedding', label: 'Layout', default: null, scanpy: null, help: 'The layout.' };
  const second = { key: 'basis2', kind: 'embedding', label: 'Second layout', default: false, scanpy: null, help: 'A second.', explicitNone: { label: 'None', means: 'one layout' }, automatic: { otherDimensionOf: 'basis' } };
  const layouts = { ...spec, options: [...spec.options, layout, second], inputs: [...spec.inputs, { role: 'embedding', kind: 'embedding', option: 'basis' }, { role: 'compared', kind: 'embedding', option: 'basis2' }] };
  assert.equal(defineExample(layouts).inputs[2].none, 'none');
  assert.throws(() => defineExample({ ...layouts, inputs: [...spec.inputs, layouts.inputs[2]] }), { code: 'input-other-dimension' });
  assert.throws(() => defineExample({ ...layouts, inputs: [...spec.inputs, layouts.inputs[2], layouts.inputs[1]] }), { code: 'input-other-dimension' });
  assert.throws(() => defineExample({ ...layouts, options: [...spec.options, { ...layout, explicitNone: second.explicitNone }, second] }), { code: 'input-other-dimension' });
  // A latent space compared with another: of the kind that always reads something, it may read nothing, in its words.
  const rep = { key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, scanpy: null, help: 'The space.' };
  const other = { key: 'compare_to', kind: 'latent', label: 'Compare with', default: null, scanpy: null, help: 'Another.', explicitNone: { label: 'None', means: 'one space' } };
  const against = { role: 'compared', kind: 'latent', option: 'compare_to', against: 'use_rep', none: 'no other space' };
  const comparing = { ...spec, options: [...spec.options, rep, other], inputs: [...spec.inputs, against] };
  assert.deepEqual([defineExample(comparing).inputs[1].against, defineExample(comparing).inputs[1].none], ['use_rep', 'no other space']);
  for (const odd of [{ against: 'graph' }, { against: 'compare_to' }, { none: undefined }, { uncorrected: true }, { makes: { method: 'pca', output: 'latent', pass: [] } }]) {
    assert.throws(() => defineExample({ ...comparing, inputs: [...spec.inputs, { ...against, ...odd }] }), { code: 'input-against' }, JSON.stringify(odd));
  }
  assert.throws(() => defineExample({ ...comparing, options: [...spec.options, rep, { ...other, explicitNone: undefined }] }), { code: 'input-against' });
  // A latent space of what one modality measured, of the two there are, and never one of a correction's or a comparison's.
  const measured = { ...spec, options: [...spec.options, rep], inputs: [...spec.inputs, { role: 'rep', kind: 'latent', option: 'use_rep', measures: 'proteins' }] };
  assert.equal(defineExample(measured).inputs[1].measures, 'proteins');
  for (const odd of [{ measures: 'peaks' }, { uncorrected: true }, { kind: 'embedding' }]) {
    assert.throws(() => defineExample({ ...measured, inputs: [...spec.inputs, { ...measured.inputs[1], ...odd }] }), { code: odd.kind === undefined ? 'input-measures' : 'input-option-kind' }, JSON.stringify(odd));
  }
  // What always reads a latent space cannot be told none.
  assert.throws(() => defineExample({ ...comparing, inputs: [...spec.inputs, { role: 'rep', kind: 'latent', option: 'compare_to' }] }), { code: 'input-explicit-none' });
  assert.equal(method.answer, null);
  assert.throws(() => defineExample({ ...spec, answer: 'text' }), { code: 'method-functions' });
  assert.equal(method.options.entry('key_added').scanpy, 'key_added', 'a name scanpy takes as key_added');
  assert.throws(() => defineExample({ ...spec, family: 'other' }), { code: 'method-family' });
  assert.throws(() => defineExample({ ...spec, options: [...spec.options, { key: 'cells', kind: 'cells', label: 'Cells', default: 'all', scanpy: null, help: 'x' }] }), { code: 'option-shared-declared' });
  assert.throws(() => defineExample({ ...spec, outputs: [{ role: 'labels', structure: 'obs.unknown', final: true }] }), { code: 'output-structure' });
  // A pseudotime's lineages are the columns of a data frame of the cells the method writes once.
  assert.throws(() => defineExample({ ...spec, outputs: [{ role: 'labels', structure: 'obs.labels', final: true, groups: 'numbers', lineages: 'labels' }] }), { code: 'output-lineages-frame' });
  assert.throws(() => defineExample({ ...spec, inputs: [{ role: 'graph', kind: 'graph', option: 'missing' }] }), { code: 'input-option-missing' });
  assert.throws(() => defineExample({ ...spec, inputs: [{ role: 'rep', kind: 'latent', option: 'graph' }] }), { code: 'input-option-kind' });
  assert.throws(() => defineExample({ ...spec, name: { form: 'named', base: () => 'example', keys: () => ({}) } }), { code: 'name-keys-output-key' });
  assert.throws(() => defineExample({ ...spec, name: { base: () => 'example', keys: base => ({ labels: base }) } }), { code: 'name-form' });
  // A key that does not follow from the name would leave numbering no free key to find.
  assert.throws(() => defineExample({ ...spec, name: { form: 'named', base: () => 'example', keys: () => ({ labels: 'fixed' }) } }), { code: 'name-keys-follow-name' });
  assert.throws(() => defineExample({ ...spec, diagnostics: () => [] }), { code: 'diagnostics-list' });
  assert.throws(() => defineExample({ ...spec, notes: [] }), { code: 'method-functions' });
  assert.throws(() => defineExample({ ...spec, cite: [{ text: 'A paper.', doi: 'none' }] }), { code: 'cite-list' });
  assert.throws(() => defineExample({ ...spec, extra: 1 }), { code: 'method-unknown-part' });
  // What a kernel answers is held to what the method declares.
  assert.throws(() => summaryOf(method, { resolved: { params: {} }, shape: {}, summaries: [{ cells: 0 }, { vertices: 3, edgeless: 0, clusters0: 1, quality0: 0 }], about: { labels: { sizes: [3] } } }), { code: 'summary-number-unlisted' });
  assert.throws(() => elementsOf({ ...method, kernel: { elements: () => ({}) } }, { resolved: { params: {} }, keys: { labels: 'example' } }), { code: 'kernel-output-held' });

  for (const method of METHODS) for (const output of method.outputs) assert.equal(output.slot, STRUCTURES[output.structure].slot);
  assert.deepEqual(Object.keys(structuresDocument().structures), Object.keys(STRUCTURES));
});

/** A planted method of one option, `scale`, whose step a test records and replays: `version` as given. */
function plantedScale(more = {}) {
  return defineExample({
    id: 'example-scale', family: 'clustering', scanpy: 'tl.example', title: 'example clusters', does: 'an example', writes: 'obs example', tip: 'An example.',
    options: [{ key: 'scale', kind: 'number', min: 0, label: 'Scale', default: 1, scanpy: 'scale', help: 'The scale.' }],
    inputs: [], outputs: [{ role: 'labels', structure: 'obs.labels', final: true, groups: 'numbers' }],
    name: { form: 'named', base: () => 'example', keys: base => ({ labels: base }) },
    kernel: LEIDEN.kernel, recorded: {}, summary: [{ key: 'cells', label: 'Cells', type: 'integer' }],
    notes: () => [], diagnostics: [], describe: params => `Computed at ${params.scale ?? params.factor}`, sentence: params => `Computed an example at ${params.scale ?? params.factor}`, code: () => 'sc.tl.example(adata)',
    cite: [{ text: 'A paper.', doi: '10.1000/example' }], differsFromReference: ['It is an example.'], ...more,
  });
}

/** A page of one dataset whose catalog holds `actions`, each step's work recorded in `ran` and its results in the computed domain. */
function versionsPage(actions, ran) {
  const domains = createDomainRegistry();
  let results = [];
  domains.provide('computed', { capture: () => ({ results: [...results] }), restore: value => { results = [...(value?.results ?? [])]; } });
  for (const missing of domains.missing()) domains.provide(missing, { capture: () => null, restore: () => {} });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog(actions) });
  for (const action of actions) {
    dispatcher.provide(action.type, (params, { prepared }) => {
      ran.push(prepared);
      results = [...results, `result-${ran.length}`];
      return { result: 'r', name: 'example', arrays: [], cells: 3, notes: [], resolved: {}, cite: '' };
    }, { plan: params => params, prepare: params => ({ ...params }) });
  }
  let at = 1000;
  let histories = 0;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'dataset-a', name: 'Dataset A', cellOrder: null },
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++histories).padStart(12, '0')}`, now: () => ++at,
  });
  return { dispatcher, history };
}

test('a method\'s action carries its version, so a step of another version is shown and not run; its landings say the domains it changes', async () => {
  const first = methodAction(plantedScale());
  assert.equal(first.version, SHARED_OPTIONS_VERSION, 'a method that says no version is at that of the options methods share');
  // Its next version renames scale to factor: a step recorded at the version before is not run by it.
  const second = methodAction(plantedScale({
    options: [{ key: 'factor', kind: 'number', min: 0, label: 'Factor', default: 1, scanpy: 'scale', help: 'The factor.' }],
    version: 2,
  }));
  assert.equal(second.version, first.version + 1);

  const ranFirst = [];
  const a = versionsPage([first], ranFirst);
  await a.history.startHistory({ name: 'Scaled' });
  await a.dispatcher.dispatch(first.type, { scale: 4 });
  const plan = replayPlanOf(a.history.snapshot());
  assert.deepEqual(plan.steps.map(step => [step.type, step.v]), [[first.type, first.version]], 'the step records the version it ran at');
  const ranSecond = [];
  const b = versionsPage([second], ranSecond);
  await b.history.startHistory({ name: 'Again' });
  const replayed = await b.history.replay(plan);
  assert.deepEqual(replayed.report.map(entry => [entry.outcome, entry.reason]), [['unmatched', stepOfAnotherVersion(second, first.version)]]);
  assert.deepEqual(ranSecond, [], 'never run');
  assert.throws(() => plantedScale({ version: 0 }), { code: 'version' });
  assert.throws(() => plantedScale({ upgrade: { 1: params => params } }), { code: 'method-unknown-part' });

  // Every method's step changes what every computation changes; a result drawn by an overlay (a PAGA, arrows) changes that
  // overlay's settings too, and normalized proteins, which another result of theirs replaces, the values the proteins are
  // shown in.
  const touches = getActionCatalog().get('compute.leiden').touches;
  const landsAs = (method, ...lands) => method.superset.some(output => lands.includes(STRUCTURES[output.structure].lands));
  for (const method of METHODS) {
    assert.deepEqual(getActionCatalog().get(method.action).touches, [...touches, ...(landsAs(method, 'overlay', 'vectors') ? ['settings'] : []), ...(landsAs(method, 'proteins') ? ['expression'] : [])], method.id);
  }
  for (const lands of ['overlay', 'vectors', 'proteins']) assert.ok(METHODS.some(method => landsAs(method, lands)), `a method of the registry lands as ${lands}`);
  assert.ok(!touches.includes('settings'));
  const abstraction = {
    outputs: [{ role: 'labels', structure: 'obs.labels', final: true, groups: 'numbers' }, { role: 'paga', structure: 'uns.abstraction', final: true }],
    name: { form: 'named', base: () => 'example', keys: base => ({ labels: base, paga: `${base}_paga` }) },
  };
  // A graph of groups is by the categories of the labeling its result read: its method reads exactly one.
  assert.throws(() => plantedScale(abstraction), { code: 'output-by-labeling-one' });
  const grouped = plantedScale({
    ...abstraction,
    options: [
      { key: 'scale', kind: 'number', min: 0, label: 'Scale', default: 1, scanpy: 'scale', help: 'The scale.' },
      { key: 'groups', kind: 'labeling', automatic: 'none', label: 'Groups', default: null, scanpy: 'groups', help: 'The groups.' },
    ],
    inputs: [{ role: 'groups', kind: 'labeling', option: 'groups' }],
  });
  assert.deepEqual(methodAction(grouped).touches, [...touches, 'settings']);
  // Its element carries that labeling as the run read it (its key, the categories its fill answered); the others carry none.
  const holds = { ...grouped, kernel: { ...grouped.kernel, elements: () => ({ labels: { column: {} }, paga: { value: { groups: 'leiden' } } }) } };
  const ran = { resolved: { params: {} }, keys: { labels: 'example', paga: 'example_paga' }, inputs: { groups: { key: 'leiden' } }, filled: { groups: { codes: { categories: ['0', '1', '2'] } } } };
  assert.deepEqual(elementsOf(holds, ran).map(element => element.labeling ?? null), [null, { key: 'leiden', categories: ['0', '1', '2'] }]);
  assert.throws(() => elementsOf(holds, { ...ran, filled: {} }), { code: 'result-labeling-read' });
});

test('a method that reads a reference names it by the reference options and its inputs of it by source; its action asks before an unseen link and a download; one declared otherwise is refused by name', () => {
  const spec = EXAMPLE_REFERENCE_SPEC;
  const method = defineExample(spec);
  assert.deepEqual(method.inputs.map(input => [input.role, input.source]), [['matrix', 'open'], ['reference_matrix', 'reference'], ['labels', 'reference']]);
  const action = methodAction(method);
  assert.equal(action.opensLinks, true);
  assert.equal(action.confirm, 'large-download');
  assert.equal(action.confirmAt, 'handler');
  // A method of the dataset open alone fetches nothing its parameters name.
  for (const each of METHODS) assert.equal(getActionCatalog().get(each.action).opensLinks === true, each.options.entries.some(entry => entry.kind === 'dataset'), each.id);
  // The reference by its name; its kind is looked up where dataset.open looks one up.
  const params = action.params.properties;
  assert.deepEqual(params.reference.type, ['string', 'null']);
  assert.deepEqual(params.reference_kind.enum, getActionCatalog().get('dataset.open').params.properties.kind.enum);
  for (const schema of [params.reference_labels, params.reference_labels.items]) {
    assert.equal(schema['x-array'], undefined, 'an array of the reference is no array of the dataset a replay maps');
  }
  const refused = (change, words) => assert.throws(() => defineExample({ ...spec, ...change }), words);
  const input = (role, part) => ({ inputs: spec.inputs.map(each => (each.role === role ? { ...each, ...part } : each)) });
  refused(input('matrix', { source: 'open' }), { code: 'input-source' });
  refused({ inputs: [...spec.inputs, { role: 'cells_of', kind: 'categories', option: 'cells_of', source: 'reference' }] }, { code: 'input-reference-kind' });
  refused(input('labels', { source: undefined }), { code: 'input-source-arrays' });
  refused({ options: spec.options.filter(option => option.key !== 'reference_cells') }, { code: 'reference-options' });
  refused({ options: spec.options.filter(option => option.kind !== 'dataset'), inputs: spec.inputs.filter(each => each.source === undefined) }, { code: 'reference-option-arrays' });
  refused(input('reference_matrix', { source: undefined }), { code: 'input-option-or-from' });
});

test('a method\'s vocabulary: inputs of every kind, outputs by its options, a set of fixed keys, lists, plots and what it stands for', () => {
  const method = defineExample(EXAMPLE_SPEC);
  const defaults = method.options.defaults();
  const recipe = params => ({ ...params, ...method.kernel.resolve(params, {}).params });

  // Inputs: each kind with its slot and its words; what reads a result says of which method and which roles.
  assert.deepEqual(method.inputs.map(input => [input.role, input.kind, input.slot]), [
    ['matrix', 'expression', null], ['groups', 'labeling', 'obs'], ['genes', 'genes', 'var'], ['families', 'families', 'var'], ['metrics', 'result', null],
    ['root', 'cell', 'obs'], ['states', 'categories', 'obs'], ['time', 'pseudotime', 'obs'], ['signature', 'geneList', 'var'],
  ]);
  assert.deepEqual(Object.keys(INPUT_KINDS), ['latent', 'embedding', 'graph', 'labeling', 'labelings', 'cell', 'categories', 'pseudotime', 'value', 'genes', 'families', 'geneList', 'library', 'expression', 'result']);
  // A list of labelings is read as its labelings: each instance role a labeling of its own, named by the list's option
  // and of its dataset, in the list's order; a role of no list, or past no place, is no input.
  const ingest = methodOf('ingest');
  const second = inputOfRole(ingest, 'labels.1');
  assert.deepEqual([second.role, second.kind, second.option, second.source, second.family, second.at, second.slot], ['labels.1', 'labeling', 'labels', 'reference', 'labels', 1, 'obs']);
  assert.equal(inputOfRole(ingest, 'labels.1'), second, 'one input an instance, made once');
  for (const role of ['labels.x', 'labels.01', 'embedding.0', 'nowhere']) assert.equal(inputOfRole(ingest, role), undefined, role);
  assert.deepEqual(inputsAt(ingest, ['embedding', 'labels.1', 'matrix', 'labels.0']).map(input => input.role), ['matrix', 'reference_matrix', 'basis', 'labels.0', 'labels.1', 'embedding']);
  assert.deepEqual(inputsAt(ingest, ['matrix']).map(input => input.role), ['matrix', 'reference_matrix', 'basis', 'embedding'], 'no labeling carried, none read');
  // A root and terminal states name their field inside the option's value; each is read as that field's codes.
  assert.deepEqual(Object.entries(INPUT_KINDS).filter(([, kind]) => kind.key !== undefined).map(([id, kind]) => [id, kind.slot, kind.key]), [['cell', 'obs', 'field'], ['categories', 'obs', 'field'], ['value', 'obs', 'key']]);
  const metrics = method.inputs.find(input => input.role === 'metrics');
  assert.deepEqual([metrics.of, metrics.reads(defaults), metrics.makes], ['leiden', { required: ['labels'], optional: [] }, { method: 'leiden', output: 'labels', pass: ['cells'] }]);
  assert.equal(method.inputs[2].orAll, true);
  const without = role => EXAMPLE_SPEC.inputs.filter(input => input.role !== role);
  const refused = (change, words) => assert.throws(() => defineExample({ ...EXAMPLE_SPEC, ...change }), words);
  refused({ inputs: [...without('metrics'), { role: 'metrics', kind: 'result', option: 'metrics', of: 'leiden' }] }, { code: 'input-result-of' });
  refused({ inputs: [...without('groups'), { role: 'groups', kind: 'labeling', option: 'groupby', of: 'leiden', reads: () => ({}) }] }, { code: 'input-result-of' });
  refused({ inputs: [...without('groups'), { role: 'groups', kind: 'labeling', option: 'groupby', orAll: true }] }, { code: 'input-or-all' });
  refused({ inputs: [...without('groups'), { role: 'groups', kind: 'labeling', option: 'groupby', distances: true }] }, { code: 'input-distances' });
  refused({ inputs: [...without('matrix'), { role: 'matrix', kind: 'expression', option: 'matrix', makes: { method: 'pca', output: 'latent', pass: [] } }] }, { code: 'input-makes-kind' });
  // A maker's options set from the method's (a t-SNE's own neighbors, a vote's own clusters) are a function, of a graph
  // or a labeling, whose option says that Automatic is the method's own.
  const setting = sets => ({ inputs: [...without('groups'), { role: 'groups', kind: 'labeling', option: 'groupby', makes: { method: 'leiden', output: 'labels', pass: ['cells'], sets } }] });
  refused(setting(() => ({ resolution: 2 })), { code: 'input-own-labeling' });
  refused(setting({ resolution: 2 }), { code: 'input-makes-sets' });
  refused({ inputs: [...without('metrics'), { ...EXAMPLE_SPEC.inputs.find(input => input.role === 'metrics'), makes: { method: 'leiden', output: 'labels', pass: ['cells'], sets: () => ({ resolution: 2 }) } }] }, { code: 'input-makes-sets' });
  const ofItsOwn = { options: EXAMPLE_SPEC.options.map(option => (option.key === 'groupby' ? { ...option, automatic: 'own' } : option)) };
  refused(ofItsOwn, { code: 'input-own-labeling' });
  const fine = defineExample({ ...EXAMPLE_SPEC, ...ofItsOwn, ...setting((params, cells) => ({ resolution: cells < 5_000 ? 5 : 10, key_added: 'fine' })) });
  assert.deepEqual(fine.inputs.find(input => input.role === 'groups').makes.sets({}, 6_000), { resolution: 10, key_added: 'fine' });
  refused({ inputs: [...without('groups'), { role: 'groups', kind: 'labeling', option: 'groupby', makes: { method: 'leiden', output: 'labels', pass: ['cells'], given: 1 } }] }, { code: 'input-makes-shape' });
  const own = methodOf('tsne').inputs.find(input => input.kind === 'graph').makes;
  assert.deepEqual(own.sets({ perplexity: 30 }, 10_000), { n_neighbors: 91, key_added: 'tsne_neighbors' });
  // A root, terminal states and a pseudotime are fields of the cells, each named by an option of its own kind; clusters
  // are made for a method that groups the cells when the dataset has no categorical field. A root, terminal states and
  // a pseudotime are the person's or the data's: nothing makes one with its defaults; nor a gene list.
  assert.deepEqual(method.inputs.slice(-4).map(input => [input.role, input.option, input.makes]), [
    ['root', 'root', null], ['states', 'terminal_states', null], ['time', 'pseudotime', null], ['signature', 'signature', null],
  ]);
  // A gene list is one gene set an option holds, read with the matrix whose gene names it is matched to.
  refused({ inputs: [...without('signature'), { role: 'signature', kind: 'geneList', option: 'signature', makes: { method: 'leiden', output: 'labels', pass: [] } }] }, { code: 'input-makes-kind' });
  refused({ options: EXAMPLE_SPEC.options.map(option => (option.key === 'signature' ? { ...option, single: undefined, automatic: undefined, default: [] } : option)) }, { code: 'input-gene-list-single' });
  refused({ inputs: without('matrix'), options: EXAMPLE_SPEC.options.filter(option => option.key !== 'matrix') }, { code: 'gene-list-matrix' });
  const grouped = { role: 'groups', kind: 'labeling', option: 'groupby', makes: { method: 'leiden', output: 'labels', pass: ['cells'] } };
  assert.deepEqual(defineExample({ ...EXAMPLE_SPEC, inputs: [...without('groups'), grouped] }).inputs.at(-1).makes, grouped.makes);
  const replaced = (inputs, words) => refused({ inputs: [...EXAMPLE_SPEC.inputs.filter(input => !inputs.some(other => other.role === input.role)), ...inputs] }, words);
  for (const [role, kind, option] of [['root', 'cell', 'root'], ['states', 'categories', 'terminal_states'], ['time', 'pseudotime', 'pseudotime']]) {
    replaced([{ role, kind, option, makes: { method: 'leiden', output: 'labels', pass: [] } }], { code: 'input-makes-kind' });
  }
  replaced([{ role: 'root', kind: 'cell', option: 'terminal_states' }], { code: 'input-option-kind' });
  replaced([{ role: 'time', kind: 'pseudotime', option: 'groupby' }], { code: 'input-option-kind' });
  refused({ inputs: [...without('metrics'), { ...EXAMPLE_SPEC.inputs.find(input => input.role === 'metrics'), makes: { method: 'neighbors', output: 'connectivities', pass: [] } }] }, { code: 'input-makes-result-of' });
  refused({ inputs: [...without('genes'), { role: 'genes', kind: 'genes', option: 'groupby' }] }, { code: 'input-option-kind' });
  refused({ inputs: [...EXAMPLE_SPEC.inputs, { role: 'rep', kind: 'labeling', from: 'groups' }] }, { code: 'input-follows-latent' });
  const many = Array.from({ length: 9 }, (_, at) => ({ value: `f${at}`, label: `F ${at}` }));
  refused({ options: EXAMPLE_SPEC.options.map(option => (option.key === 'qc_vars' ? { ...option, choices: many, default: [] } : option)) }, { code: 'input-families-most' });
  // A family is found by its pattern, named by scanpy's key: a choice with no pattern is refused where the method is defined, not when it is run.
  refused({ options: EXAMPLE_SPEC.options.map(option => (option.key === 'qc_vars' ? { ...option, choices: [...option.choices, { value: 'odd', label: 'Odd' }] } : option)) }, { code: 'input-families-offered' });

  // Outputs: the superset is every output any recipe writes whose role the declaration fixes; a recipe writes the ones its
  // options say, a family of a flags option in the choices' order, a family over a list its recipe resolves in the list's
  // order, each instance named by its index (a value of the data is no role).
  assert.deepEqual(method.superset.map(output => output.role), ['pct.20', 'pct.50', 'embedding', 'extra', 'sizes']);
  assert.deepEqual(outputsOf(method, recipe(defaults)).map(output => output.role), ['pct.20', 'embedding']);
  assert.deepEqual(outputsOf(method, recipe({ ...defaults, percent_top: ['50', '20'], with_extra: true })).map(output => [output.role, output.family, output.value]),
    [['pct.20', 'pct', '20'], ['pct.50', 'pct', '50'], ['embedding', 'embedding', null], ['extra', 'extra', null], ['sizes', 'sizes', null], ['trend.0', 'trend', 'all']]);
  const paper = recipe({ ...defaults, flavor: 'paper', with_extra: true });
  assert.deepEqual(outputsOf(method, paper).filter(output => output.family === 'trend').map(output => [output.role, output.slot, output.structure, output.value]),
    [['trend.0', 'varm', 'varm.table', 'Alpha'], ['trend.1', 'varm', 'varm.table', 'Beta']]);
  assert.deepEqual(outputsOf(method, paper, { varAxis: 'raw' }).find(output => output.role === 'trend.1').slot, 'raw.varm', 'a family over a list is on the gene axis read');
  assert.deepEqual(supersetOf(method, paper).map(output => output.role), ['pct.20', 'pct.50', 'embedding', 'extra', 'sizes', 'trend.0', 'trend.1'], 'the recipe\'s superset holds its list\'s instances');
  assert.deepEqual(outputsOf(method, { ...paper, lineages: [] }).filter(output => output.family === 'trend'), [], 'an empty list, no instance');
  for (const lineages of [null, ['Alpha', 'Alpha'], ['Alpha', ''], [1]]) {
    assert.throws(() => outputsOf(method, { ...paper, lineages }), { code: 'output-each-values-distinct' }, JSON.stringify(lineages));
  }
  assert.deepEqual(outputsOf(method, recipe({ ...defaults, percent_top: [] })).map(output => output.role), ['embedding'], 'no value, no instance');
  assert.throws(() => outputsOf(method, { ...defaults, percent_top: null }), { code: 'output-each-values' });
  refused({ outputs: [{ role: 'pct', structure: 'obs.labels', final: true, groups: 'names', each: 'flavor' }, EXAMPLE_SPEC.outputs[1]] }, { code: 'flags-option-named' });
  refused({ outputs: [EXAMPLE_SPEC.outputs[1], { role: 'extra', structure: 'uns.record', final: true, when: () => true }] }, { code: 'output-written-when' });
  refused({ options: EXAMPLE_SPEC.options.map(option => (option.key === 'percent_top' ? { ...option, choices: [{ value: 'Top 20', label: 'Top 20' }] } : option)) }, { code: 'output-each-choice' });
  const withTrend = trend => ({ outputs: EXAMPLE_SPEC.outputs.map(output => (output.role === 'trend' ? { ...output, ...trend } : output)) });
  refused(withTrend({ each: { list: 'nowhere' } }), { code: 'output-each-shape' });
  refused(withTrend({ each: { list: 'lineages', more: 1 } }), { code: 'output-each-shape' });
  refused(withTrend({ each: { list: 'percent_top' } }), { code: 'output-each-flags' });
  assert.doesNotThrow(() => defineExample({ ...EXAMPLE_SPEC, ...withTrend({ each: { list: 'groupby' } }) }), 'a list may be an option its kernel resolves');

  // A set of fixed keys: a number or a given name is a suffix every key takes, so the set moves as one.
  assert.deepEqual(keysAt(method, { params: recipe(defaults) }), {
    name: null, superset: { 'pct.20': 'pct_top_20', 'pct.50': 'pct_top_50', embedding: 'X_example', extra: 'example', sizes: 'sample_sizes', 'trend.0': 'trend_all' },
    written: { 'pct.20': 'pct_top_20', embedding: 'X_example' }, renamed: {},
  });
  // A key derived from an option, and one of each value of a list, are the recipe's and take the set's suffixes.
  assert.deepEqual(keysAt(method, { params: { ...recipe({ ...defaults, groupby: 'batch', flavor: 'paper', with_extra: true }), key_added: 'raw' }, number: 2 }).written, {
    'pct.20': 'pct_top_20_raw_2', embedding: 'X_example_raw_2', extra: 'example_raw_2', sizes: 'batch_sizes_raw_2', 'trend.0': 'trend_Alpha_raw_2', 'trend.1': 'trend_Beta_raw_2',
  });
  assert.deepEqual(keysAt(method, { params: recipe(defaults), number: 2 }).written, { 'pct.20': 'pct_top_20_2', embedding: 'X_example_2' });
  assert.deepEqual(keysAt(method, { params: { ...recipe(defaults), key_added: 'raw' }, number: 3 }).written, { 'pct.20': 'pct_top_20_raw_3', embedding: 'X_example_raw_3' });
  assert.equal(method.options.entry('key_added').scanpy, null, 'scanpy has no argument for a suffix of fixed keys');
  assert.throws(() => keysAt(method, { params: defaults, number: 0 }), { code: 'result-number' });
  const setKeys = keys => ({ name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, ...keys } } });
  refused(setKeys({ pct: 'pct' }), { code: 'name-keys-output' });
  refused(setKeys({ trend: 'trend' }), { code: 'name-keys-output' });
  refused(setKeys({ sizes: { from: 'sizes' } }), { code: 'name-keys-output' });
  // A key that follows another's follows an output written with it, which follows none; a family follows the family
  // written for the same values, instance by instance (each labeling carried, its confidence beside it).
  refused(setKeys({ sizes: { follows: 'absent', ending: '_x' } }), { code: 'name-keys-output' });
  refused(setKeys({ trend: { follows: 'pct', ending: '_x' } }), { code: 'name-keys-output' });
  const carried = { ...methodOf('ingest').options.defaults(), labels: ['cell_type', 'cell_type_coarse'], embedding: false };
  assert.deepEqual(keysAt(methodOf('ingest'), { params: carried, number: 2 }).written, {
    'labels.0': 'cell_type_2', 'labels.1': 'cell_type_coarse_2', 'confidence.0': 'cell_type_2_confidence', 'confidence.1': 'cell_type_coarse_2_confidence',
    projection: 'X_pca_2', record: 'ingest_2',
  });
  assert.deepEqual(keysAt(methodOf('ingest'), { params: { ...carried, labels: [] } }).written, { projection: 'X_pca', record: 'ingest' }, 'no labeling carried, none written');
  refused(setKeys({ sizes: { from: () => 'x', more: 1 } }), { code: 'name-keys-output' });
  refused(setKeys({ embedding: 'same', extra: 'same', more: 'x' }), { code: 'name-keys-unknown-output' });
  refused(setKeys({ pct: () => 'one' }), { code: 'output-keys-distinct' });
  // Each value of a list gets a key of its own: two planted values must give two keys.
  refused(setKeys({ trend: () => 'trend' }), { code: 'output-keys-distinct' });
  // A key from the options is probed over the parameter grid: one that lands on another output's key at some point is refused there.
  refused(setKeys({ sizes: { from: params => (params.flavor === 'stored' ? 'example' : 'sizes') } }), { code: 'output-keys-distinct' });
  refused({ name: { form: 'named', base: () => 'example', keys: base => ({ pct: base, embedding: base, extra: base, sizes: base, trend: base }) } }, { code: 'name-named-each' });

  // Summary: a list as long as the recipe says, a number answered only where its options say.
  const made = (summary, params = recipe(defaults)) => summaryOf({ ...method, kernel: { summary: () => summary } }, { resolved: { params }, shape: {}, summaries: [], about: {} });
  assert.deepEqual(made({ cells: 4, shares: [0.5] }), { cells: 4, shares: [0.5] });
  assert.deepEqual(made({ cells: 4, shares: [0.5, 0.25], extra_cells: 2 }, recipe({ ...defaults, percent_top: ['20', '50'], with_extra: true })), { cells: 4, shares: [0.5, 0.25], extra_cells: 2 });
  assert.throws(() => made({ cells: 4, shares: [0.5, 0.25] }), { code: 'summary-number-value' });
  assert.throws(() => made({ cells: 4, shares: [Number.NaN] }), { code: 'summary-number-value' });
  assert.throws(() => made({ cells: 4, shares: [0.5], extra_cells: 1 }), { code: 'summary-number-unanswered' });
  assert.throws(() => made({ cells: 4, shares: [0.5] }, recipe({ ...defaults, with_extra: true })), { code: 'summary-number-value' });
  refused({ summary: [{ key: 'shares', label: 'Shares', type: 'numbers' }] }, { code: 'summary-length' });
  refused({ summary: [{ key: 'cells', label: 'Cells', type: 'integer', length: () => 1 }] }, { code: 'summary-length' });
  // Names, any count of them, of fields the recipe names.
  const left = { ...method, summary: [{ key: 'left_out', label: 'Left out', type: 'names', when: null }] };
  const leaves = summary => summaryOf({ ...left, kernel: { summary: () => summary } }, { resolved: { params: recipe(defaults) }, shape: {}, summaries: [], about: {} });
  assert.deepEqual([leaves({ left_out: [] }), leaves({ left_out: ['age', 'sex'] })], [{ left_out: [] }, { left_out: ['age', 'sex'] }]);
  for (const wrong of ['age', [1], ['']]) assert.throws(() => leaves({ left_out: wrong }), { code: 'summary-number-value' });
  assert.deepEqual(anySummarySchema([left]).properties.left_out, { type: 'array', items: { type: 'string' } });
  const schema = anySummarySchema([method, LEIDEN]);
  assert.deepEqual(schema.properties.shares, { type: 'array', items: { type: 'number', 'x-rounded': true } });
  assert.throws(() => anySummarySchema([method, { id: 'other', summary: [{ key: 'shares', type: 'number' }] }]), { code: 'summary-number-type' });
  const step = getActionCatalog();
  // Leiden answers a run of one resolution or a ladder: each of its rungs answers its numbers.
  assert.equal(step.get('compute.leiden').result.oneOf[0].required.includes('clusters'), true);
  assert.equal(step.get('compute.leiden').result.oneOf[1].properties.rungs.items.required.includes('clusters'), true);

  // Diagnostics read the result alone: its summary, its elements, the inputs its recipe names.
  // A family over a list is read whole, by its role: no declaration names its instances one by one.
  assert.deepEqual(method.diagnostics.map(diagnostic => [diagnostic.id, diagnostic.plot, diagnostic.reads, diagnostic.axes]), [
    ['spread', 'histogram', { summary: ['shares'], elements: ['pct.20'], inputs: ['groups'], ranked: false, dependants: false, colors: false, grouping: false, siblings: null }, null],
    ['trends', 'histogram', { summary: [], elements: ['trend'], inputs: [], ranked: false, dependants: false, colors: false, grouping: false, siblings: null }, null],
  ]);
  const plot = (reads, more = {}) => ({ diagnostics: [{ id: 'spread', title: 'Shares by group', plot: 'histogram', reads, ...more }] });
  refused(plot({ summary: ['gone'] }), { code: 'diagnostic-reads-missing' });
  refused(plot({ elements: ['pct.100'], inputs: ['nothing'] }), { code: 'diagnostic-reads-missing' });
  refused(plot({ elements: ['pct', 'trend.0'] }), { code: 'diagnostic-reads-missing' });
  refused(plot({ elsewhere: ['x'] }), { code: 'diagnostic-reads-shape' });
  refused(plot({ elements: ['pct.20'], dependants: 'yes' }), { code: 'diagnostic-reads-shape' });
  refused(plot({ elements: ['pct.20'], grouping: 'cell_type' }), { code: 'diagnostic-reads-shape' });
  // A sentence on a ladder's rungs is of a diagnostic that reads them.
  refused(plot({ elements: ['pct.20'] }, { says: () => 'Falls.' }), { code: 'diagnostic-says' });
  // The genes a method ranks are read only of a method that ranks them; points say which elements their axes are.
  refused(plot({ elements: ['pct.20'], ranked: true }), { code: 'diagnostic-reads-ranked' });
  refused(plot({ elements: ['pct.20'] }, { plot: 'scatterplot' }), { code: 'diagnostic-axes-scatter' });
  refused(plot({ elements: ['pct.20'] }, { plot: 'scatterplot', axes: { x: null, y: 'pct.50' } }), { code: 'diagnostic-axis-element' });
  refused(plot({ elements: ['pct.20'] }, { plot: 'scatterplot', axes: { x: null, y: 'pct.20', log: ['z'] } }), { code: 'diagnostic-axes-log' });
  refused({ diagnostics: [{ id: 'Spread', title: 'Spread', plot: 'histogram', reads: { summary: ['cells'] } }] }, { code: 'diagnostic-id' });

  // What it stands for, by flavour; scanpy having none is said by a reference, and a reference is one of three forms.
  assert.deepEqual(referenceOf(method, recipe(defaults)), { package: 'scry', function: 'exampleSelection' });
  assert.equal(referenceWords(method, recipe({ ...defaults, flavor: 'paper' })), 'An example paper');
  assert.equal(referenceWords(method, defaults), 'scry::exampleSelection');
  assert.equal(referenceWords(NEIGHBORS, NEIGHBORS.options.defaults()), 'sc.pp.neighbors');
  assert.match(methodSentence(method), /^An example of every part \(scry::exampleSelection\): obs pct_top/);
  assert.throws(() => referenceOf({ ...method, reference: () => ({ package: 'scanpy', function: 'nowhere' }) }, defaults), { code: 'reference-function-name' });
  // Each package is called in its own language: Python's dotted module path, R's `::`; one no row lists is refused.
  const ofPackage = name => ({ ...method, reference: () => ({ package: name, function: 'utils.run_diffusion_maps' }) });
  assert.equal(referenceWords(ofPackage('palantir'), defaults), 'palantir.utils.run_diffusion_maps');
  assert.equal(referenceLanguage(referenceOf(ofPackage('palantir'), defaults)), 'python');
  assert.equal(referenceLanguage(referenceOf(method, defaults)), 'r');
  // Each is called by its name in words: a package as its authors write it, not as it is imported; a paper by its name.
  assert.equal(referenceName(referenceOf(ofPackage('palantir'), defaults)), 'Palantir');
  assert.equal(referenceName(referenceOf(ofPackage('scipy'), defaults)), 'SciPy');
  assert.equal(referenceName(referenceOf(method, defaults)), 'scry');
  assert.equal(referenceName(referenceOf(method, recipe({ ...defaults, flavor: 'paper' }))), 'An example paper');
  assert.throws(() => referenceOf(ofPackage('nowhere'), defaults), { code: 'reference-package' });
  assert.throws(() => referenceOf({ ...method, reference: () => ({ paper: 'no doi', words: 'w', call: 'c' }) }, defaults), { code: 'reference-paper' });
  refused({ reference: undefined }, { code: 'method-reference-needed' });
  assert.doesNotThrow(() => defineExample({ ...EXAMPLE_SPEC, scanpy: 'experimental.pp.highly_variable_genes' }));
  refused({ scanpy: 'experimental.highly_variable_genes' }, { code: 'method-scanpy' });

  // A row a later step reads is said before it is made: its width, of an array of rows.
  refused({ kernel: { ...EXAMPLE_SPEC.kernel, widths: undefined } }, { code: 'kernel-widths' });
  refused({ kernel: { ...EXAMPLE_SPEC.kernel, marked: () => ({}) } }, { code: 'kernel-marked' });
  refused({ ranked: () => ({ flag: 'pct', by: [], order: [] }) }, { code: 'method-ranked-selection' });
  // A kernel's every part is of its vocabulary, and one sized by what it reads, or laid out again with more room, says
  // so as a run reads it: what is wrong fails where the method is defined, not when a run sizes or is refused.
  refused({ kernel: { ...EXAMPLE_SPEC.kernel, sizeBy: {} } }, { code: 'kernel-unknown-part' });
  refused({ kernel: { ...EXAMPLE_SPEC.kernel, roomFor: 42 } }, { code: 'kernel-room-for' });
  // The genes shared with a reference's components are said by a method that reads a reference alone.
  refused({ kernel: { ...EXAMPLE_SPEC.kernel, geneOverlap: () => null } }, { code: 'kernel-gene-overlap' });
  // A library file is read by what its kernel lays of it over the matrix's genes, and always one: a person's, or the entry its option's null is.
  const network = (change, code) => assert.throws(() => defineExample({ ...EXAMPLE_NETWORK_SPEC, ...change }), { code });
  const { kernel } = EXAMPLE_NETWORK_SPEC;
  assert.doesNotThrow(() => defineExample(EXAMPLE_NETWORK_SPEC));
  network({ kernel: { ...kernel, libraries: undefined } }, 'kernel-libraries');
  network({ kernel: { ...kernel, libraries: { network: { ...kernel.libraries.network, most: undefined } } } }, 'kernel-libraries');
  network({ kernel: { ...kernel, libraries: { ...kernel.libraries, sets: kernel.libraries.network } } }, 'kernel-libraries');
  // Its genes are looked for among the matrix's, or the matrix's among them: one of the two.
  const { genes, ...laid } = kernel.libraries.network;
  assert.doesNotThrow(() => defineExample({ ...EXAMPLE_NETWORK_SPEC, kernel: { ...kernel, libraries: { network: { ...laid, listed: () => ({ names: [] }) } } } }));
  network({ kernel: { ...kernel, libraries: { network: laid } } }, 'kernel-libraries');
  network({ kernel: { ...kernel, libraries: { network: { ...laid, genes, listed: () => ({ names: [] }) } } } }, 'kernel-libraries');
  // It may ask for the orthologs of the file's genes, and for a pass over those genes alone: by true, and for nothing else.
  const asking = asks => ({ kernel: { ...kernel, libraries: { network: { ...kernel.libraries.network, ...asks } } } });
  assert.doesNotThrow(() => defineExample({ ...EXAMPLE_NETWORK_SPEC, ...asking({ orthologs: true, selects: true }) }));
  for (const asks of [{ orthologs: false }, { selects: 'genes' }, { homologs: true }]) network(asking(asks), 'kernel-libraries');
  network({ options: EXAMPLE_NETWORK_SPEC.options.map(option => (option.key === 'network' ? { ...option, required: undefined } : option)) }, 'input-library-none');
  network({ inputs: EXAMPLE_NETWORK_SPEC.inputs.filter(input => input.kind !== 'expression'), options: EXAMPLE_NETWORK_SPEC.options.filter(option => option.kind !== 'expression') }, 'library-matrix');
  // A second matrix of the open dataset is read beside the first, which comes before it: two that name no order are refused.
  const matrices = beside => ({ inputs: EXAMPLE_NETWORK_SPEC.inputs.map(input => (input.role === 'second' ? { ...input, beside } : input)) });
  assert.deepEqual(defineExample(EXAMPLE_NETWORK_SPEC).inputs.map(input => input.beside), [null, 'matrix', null]);
  for (const beside of [undefined, 'network', 'second', 'missing', true]) network(matrices(beside), 'input-matrices');
  network({ inputs: EXAMPLE_NETWORK_SPEC.inputs.map(input => (input.role === 'network' ? { ...input, beside: 'matrix' } : input)) }, 'input-beside');
  // Memory left to a chain that takes the cells in parts is that of a pass over the matrix.
  network({ kernel: { ...kernel, takesRoom: 2 ** 30 } }, 'kernel-takes-room');
  network({ kernel: { ...kernel, readsNames: 'hashtags' } }, 'kernel-reads-names');
  network({ kernel: { ...kernel, ownTarget: 10_000 } }, 'kernel-own-target');
  assert.throws(() => defineExample({ ...EXAMPLE_LAYOUT_SPEC, kernel: { ...EXAMPLE_LAYOUT_SPEC.kernel, takesRoom: true } }), { code: 'kernel-takes-room' });
  // The medians its summary takes are named once each, as reads: the run selects them before the summary.
  assert.doesNotThrow(() => defineExample({ ...EXAMPLE_SPEC, kernel: { ...EXAMPLE_SPEC.kernel, medians: Object.freeze(['scores']) } }));
  for (const medians of [['scores'], Object.freeze([]), Object.freeze(['scores', 'scores']), Object.freeze(['Scores']), 'scores']) {
    refused({ kernel: { ...EXAMPLE_SPEC.kernel, medians } }, { code: 'kernel-medians' });
  }
  const layout = EXAMPLE_LAYOUT_SPEC;
  const sizedBy = sized => assert.throws(() => defineExample({ ...layout, kernel: { ...layout.kernel, sizedBy: { ...layout.kernel.sizedBy, ...sized } } }), { code: 'sized-by' });
  assert.doesNotThrow(() => defineExample(layout));
  assert.throws(() => defineExample({ ...layout, kernel: { ...layout.kernel, sizedBy: { ...layout.kernel.sizedBy, roles: ['no-such-input'] } } }), { code: 'sized-by-input' });
  sizedBy({ roles: [] });
  sizedBy({ sizes: () => ({}) });
  sizedBy({ sizes: undefined });
  sizedBy({ measured: 42 });
  sizedBy({ more: true });
  assert.throws(() => defineExample({ ...layout, kernel: { ...layout.kernel, sizedBy: { ...layout.kernel.sizedBy, roles: ['graph'] } } }), { code: 'sized-by-kind' });
  // A labeling made first when missing is made by a step of the run, whose values no plan holds.
  const madeGroups = { role: 'groups', kind: 'labeling', option: 'groupby', makes: { method: 'leiden', output: 'labels', pass: ['cells'] } };
  const groupby = EXAMPLE_SPEC.options.find(option => option.key === 'groupby');
  assert.throws(() => defineExample({
    ...layout, options: [...layout.options, groupby], inputs: [...layout.inputs, madeGroups],
    kernel: { ...layout.kernel, sizedBy: { ...layout.kernel.sizedBy, roles: ['embedding', 'groups'] } },
  }), { code: 'sized-by-made' });
  refused({ options: EXAMPLE_SPEC.options.map(option => (option.key === 'flavor' ? { ...option, choices: () => [] } : option)) }, { code: 'option-choices-fixed' });

  // The grid every recipe check walks: each own option moved alone to each value its declaration names.
  const grid = parameterGrid(method);
  assert.deepEqual(grid[0], defaults);
  for (const flavor of ['auto', 'plain', 'paper', 'stored']) assert.ok(grid.some(params => params.flavor === flavor), flavor);
  for (const values of [[], ['20'], ['50'], ['20', '50']]) assert.ok(grid.some(params => JSON.stringify(params.percent_top) === JSON.stringify(values)), JSON.stringify(values));
  assert.ok(grid.some(params => params.with_extra === true) && grid.every(params => params.cells === defaults.cells), 'the options methods share stay at their defaults');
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
    { role: 'rep', slot: 'obsm', key: 'X_pca', modality: null, from: { file: 'f' }, columns: [0, 50] },
    { role: 'rep', slot: 'obsm', key: 'spatial', modality: null, from: { file: 'f' }, columns: [1, 2] },
    // A field of the person's own is no column of the file: its name.
    { role: 'rep', slot: 'obs', key: 'My types', modality: null, from: { own: 'd' }, columns: null },
  ]), [
    'layers[\'counts\'] (stored in the file)', 'raw.X (stored in the file)', 'var[\'highly_variable\'] (computed)',
    'gene families mt, ribo by var_names', 'obs/total_counts_2 (computed)',
    'obsm[\'X_pca\'], columns 0 to 49 (stored in the file)', 'obsm[\'spatial\'], column 1 (stored in the file)', 'My types (your field)',
  ]);
  // An input named by an option the recipe records is said in that option's row, after the option's value: one row
  // for the groups, and the graph, whose option the recipe does not record, a row of its own.
  const groups = recipeRows({
    method: 'paga', params: { groups: 'clusters' }, scope: { cells: null, n: 3 }, seed: null, keys: {},
    inputs: [
      { role: 'groups', slot: 'obs', key: 'clusters', modality: null, from: { file: 'f' }, columns: null },
      { role: 'graph', slot: 'obsp', key: 'connectivities', modality: null, from: { result: 'r' }, columns: null },
    ],
  });
  assert.deepEqual(groups.slice(1, 3), [
    { name: 'Groups', value: 'clusters; obs[\'clusters\'] (stored in the file)' }, { name: 'Neighbor graph', value: 'obsp[\'connectivities\'] (computed)' },
  ]);
  const byOwn = recipeRows({
    method: 'paga', params: { groups: 'My types' }, scope: { cells: null, n: 3 }, seed: null, keys: {},
    inputs: [{ role: 'groups', slot: 'obs', key: 'My types', modality: null, from: { own: 'd' }, columns: null }],
  });
  assert.deepEqual(byOwn[1], { name: 'Groups', value: 'My types (your field)' }, 'said once');
  // An input that read nothing says what the run took instead, in the words of its kind: a gene selection of no
  // column every gene, a labeling of no field every cell together (QC flags with no sample field, its Per sample
  // on); a kind that always reads something has no such words, and a recipe that says otherwise is refused. An input
  // whose nothing is no grouping of the cells says what it is in its own words (`none`), which the form's Automatic
  // says too: batch mixing's cell types left to none compute no cLISI, and enrichment's covariate left to none is no
  // term of the test.
  const nothingRead = (method, role, slot) => recipeRows({
    method, params: {}, scope: { cells: null, n: 3 }, seed: null, keys: {},
    inputs: [{ role, slot, key: null, modality: null, from: { file: 'f' }, columns: null }],
  }).find(row => row.name === methodOf(method).options.entry(methodOf(method).inputs.find(input => input.role === role).option).label).value;
  assert.equal(nothingRead('pca', 'mask', 'var'), 'every gene');
  assert.equal(nothingRead('qc-flags', 'groups', 'obs'), 'every cell together');
  assert.equal(nothingRead('batch-mixing', 'labels', 'obs'), 'no cell types');
  assert.equal(nothingRead('condition-enrichment', 'covariates', 'obs'), 'no field');
  assert.throws(() => nothingRead('neighbors', 'rep', 'obsm'), { code: 'recipe-input-reads' });
  // A gene list is its option's value: its input, in that option's row, says what its genes were found by, the axis's
  // index (no column of names named, the usual) or a column.
  const listed = (key, slot = 'var') => recipeRows({
    method: 'score-genes', params: { gene_list: { name: 'set', genes: ['A', 'B'] } }, scope: { cells: null, n: 3 }, seed: null, keys: {},
    inputs: [{ role: 'genes', slot, key, modality: null, from: { file: 'f' }, columns: null }],
  }).find(row => row.name === 'Gene list').value;
  assert.ok(listed(null).endsWith('; its genes found by var_names'), listed(null));
  assert.ok(listed('symbol').endsWith('; its genes found by var[\'symbol\']'), listed('symbol'));
  assert.ok(listed(null, 'raw.var').endsWith('; its genes found by raw.var_names'), listed(null, 'raw.var'));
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
/**
 * The keys in use, by `takenKeys` from lists of named elements: the file's, and the computed ones each with its method
 * and its result (`leiden/result-a`; `same-run/leiden/result-a`, one an earlier step of the run that asks makes).
 */
const taken = (file = [], computed = {}) => takenKeys({
  stored: (slot, modality) => file.map(elementNamed).filter(element => element.slot === slot && element.modality === modality).map(element => element.key),
  holders: Object.entries(computed).map(([name, holder]) => {
    const [id, method, run] = holder.split('/').reverse();
    return { id, method, elements: [elementNamed(name)], sameRun: run === 'same-run' };
  }),
});
/**
 * The keys of a run of `options`: decided at the step's params, with the recipe's over them where the method writes a
 * family over a list (the list is the recipe's; the example's kernel resolves it from its options alone).
 */
const keysFor = (method, options, inUse, run = {}) => {
  const params = { ...method.options.defaults(), ...options };
  const recipe = method.outputs.some(output => output.each?.list !== undefined) ? method.kernel.resolve(params, {}).params : {};
  return decideKeys({ method, params: { ...params, ...recipe, key_added: params.key_added }, taken: inUse, ...run });
};

test('what a method\'s recipe stands for is named as its authors name it: scanpy, Palantir, scry, SciPy, or the paper', () => {
  // Methods that stand for scanpy, for another package, for one by an option (a gene selection's flavor, a density's
  // dimensions), and for a paper.
  const nameOf = (id, asked = {}) => {
    const method = methodOf(id);
    return referenceName(referenceOf(method, { ...method.options.defaults(), ...asked }));
  };
  assert.deepEqual([
    nameOf('leiden'), nameOf('palantir'), nameOf('gene-trends'), nameOf('highly-variable-genes', { flavor: 'deviance' }),
    nameOf('highly-variable-genes', { flavor: 'seurat_v3' }), nameOf('embedding-density', { dimensions: 3 }), nameOf('embedding-density', { dimensions: 2 }),
  ], ['scanpy', 'Palantir', 'Palantir', 'scry', 'scanpy', 'SciPy', 'scanpy']);
  const qcFlags = methodOf('qc-flags');
  const paper = referenceOf(qcFlags, qcFlags.options.defaults());
  assert.equal(nameOf('qc-flags'), paper.words, 'a paper is named by its name');
});

test('a method that writes a table by the labeling it read: its kernel gives the columns, and the element the store keeps names the categories as the run read them', async () => {
  const columns = [
    { name: 'source', kind: 'labels', codes: Int32Array.of(1, 0) },
    { name: 'target', kind: 'labels', codes: Int32Array.of(0, 0) },
    { name: 'ligand_complex', kind: 'text', codes: Int32Array.of(0, 1), texts: ['CCL5', 'MIF'] },
    { name: 'magnitude_rank', kind: 'numbers', values: Float64Array.of(0.01, 1) },
  ];
  const method = plantedScale({
    id: 'example-pairs', family: 'ligand-receptor', scanpy: null, reference: () => ({ package: 'liana', function: 'mt.rank_aggregate' }), writes: 'uns example_res',
    options: [{ key: 'groups', kind: 'labeling', automatic: 'identity', label: 'Cell types', default: null, scanpy: null, defaultText: 'A cell type field', help: 'The cell types.' }],
    inputs: [{ role: 'groups', kind: 'labeling', option: 'groups', none: null }],
    outputs: [{ role: 'pairs', structure: 'uns.table', final: true }],
    name: { form: 'named', base: () => 'example_res', keys: base => ({ pairs: base }) },
    kernel: { ...LEIDEN.kernel, elements: () => ({ pairs: { table: { columns } } }) },
    describe: () => 'Computed pairs', sentence: () => 'Computed pairs',
  });
  assert.deepEqual([referenceName(referenceOf(method, method.options.defaults())), referenceCall(referenceOf(method, method.options.defaults()))], ['LIANA', 'li.mt.rank_aggregate']);
  // Left to Automatic, it is by the cell types: before a clustering, whatever the file's order, and never by a sample.
  const field = key => ({ key, kind: 'category', categories: ['a', 'b'] });
  const automatic = method.options.entry('groups').automatic;
  assert.equal(automaticLabelingKey({ obsData: { fields: ['sample', 'leiden', 'majority_voting', 'cell_type'].map(field) } }, automatic), 'cell_type');
  assert.equal(automaticLabelingKey({ obsData: { fields: ['sample', 'leiden', 'majority_voting'].map(field) } }, automatic), 'majority_voting');
  assert.equal(automaticLabelingKey({ obsData: { fields: [] } }, automatic), null);
  const made = { resolved: { params: method.options.defaults() }, keys: { pairs: 'liana_res' }, inputs: { groups: { key: 'cell_type' } }, filled: { groups: { codes: { categories: ['B', 'T'] } } }, modality: null };
  const [element] = elementsOf(method, made);
  assert.deepEqual(element, { slot: 'uns', key: 'liana_res', modality: null, role: 'final', table: { columns }, labeling: { key: 'cell_type', categories: ['B', 'T'] } });
  const store = createComputedStore({ identity: null, opening: 'planted-table' });
  const { write } = await store.claim('0'.repeat(64), '');
  const { form, about } = await store.put(write, element);
  assert.deepEqual([form, about.labels, about.groups, about.categories], ['table', ['source', 'target'], 'cell_type', ['B', 'T']]);
  await store.close();
});

test('the name and keys of a result: scanpy\'s keys, a file\'s key never replaced, a computed one replaced or kept', () => {
  // The usual names, as scanpy writes them.
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken()), { refusal: null, name: 'neighbors', keys: { distances: 'distances', connectivities: 'connectivities', neighbors: 'neighbors' }, replaces: [], renamed: [], beside: null });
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
  assert.deepEqual({ ...refusedGiven, refusal: typeof refusedGiven.refusal }, { refusal: 'string', reason: 'held', free: 'cell_type_3' });
  assert.equal(keysFor(LEIDEN, { key_added: 'a/b' }, taken()).reason, 'not-portable');

  // Among computed keys the person says: replace (each mounted element under a key it writes), or keep both.
  const computed = { 'obs/leiden': 'leiden/result-a', 'uns/leiden': 'leiden/result-a', 'obs/leiden_2': 'leiden/result-b' };
  assert.deepEqual(keysFor(LEIDEN, {}, taken([], computed)), {
    refusal: null, name: 'leiden', keys: { labels: 'leiden', leiden: 'leiden' },
    replaces: [{ slot: 'obs', key: 'leiden', modality: null, result: 'result-a' }, { slot: 'uns', key: 'leiden', modality: null, result: 'result-a' }], renamed: [], beside: null,
  });
  assert.deepEqual(keysFor(LEIDEN, { if_exists: 'keep' }, taken([], computed)), { refusal: null, name: 'leiden_3', keys: { labels: 'leiden_3', leiden: 'leiden_3' }, replaces: [], renamed: [], beside: null });
  assert.equal(keysFor(LEIDEN, { key_added: 'leiden', if_exists: 'keep' }, taken([], computed)).name, 'leiden_3');
  // A step run again on a file that stores the usual key replaces what it made there, and does not add another.
  const onFile = taken(['obs/leiden'], { 'obs/leiden_2': 'leiden/result-b', 'uns/leiden_2': 'leiden/result-b' });
  assert.deepEqual(keysFor(LEIDEN, {}, onFile).replaces, [{ slot: 'obs', key: 'leiden_2', modality: null, result: 'result-b' }, { slot: 'uns', key: 'leiden_2', modality: null, result: 'result-b' }]);
  assert.equal(keysFor(LEIDEN, { if_exists: 'keep' }, onFile).name, 'leiden_3');
  // One key of several taken: only that element is replaced.
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken([], { 'obsp/distances': 'neighbors/result-c' })).replaces, [{ slot: 'obsp', key: 'distances', modality: null, result: 'result-c' }]);
});

test('a computed result gives its keys to its own method alone: another method under its name is numbered, usual or given, and says whose the name is', () => {
  // Neighbors and Leiden given one name both write uns[<name>]: the graph stays, whole, and the clusters take the next number.
  const near = { 'obsp/x_distances': 'neighbors/result-n', 'obsp/x_connectivities': 'neighbors/result-n', 'uns/x': 'neighbors/result-n' };
  const clusters = { 'obs/x_2': 'leiden/result-l', 'uns/x_2': 'leiden/result-l' };
  assert.deepEqual(keysFor(LEIDEN, { key_added: 'x' }, taken([], near)), {
    refusal: null, name: 'x_2', keys: { labels: 'x_2', leiden: 'x_2' }, replaces: [], renamed: [], beside: { slot: 'uns', key: 'x', modality: null, method: 'neighbors', number: 2 },
  });
  // Each run again finds its own result and takes its place, whatever stands under the other's number.
  const both = taken([], { ...near, ...clusters });
  const leidenAgain = keysFor(LEIDEN, { key_added: 'x' }, both);
  assert.deepEqual([leidenAgain.name, leidenAgain.replaces.map(each => each.result)], ['x_2', ['result-l', 'result-l']]);
  const neighborsAgain = keysFor(NEIGHBORS, { key_added: 'x' }, both);
  assert.deepEqual([neighborsAgain.name, neighborsAgain.beside, new Set(neighborsAgain.replaces.map(each => each.result))], ['x', null, new Set(['result-n'])]);
  assert.equal(keysFor(LEIDEN, { key_added: 'x', if_exists: 'keep' }, both).name, 'x_3', 'kept, both of them stay');
  // The usual name too, past the file's keys as well, and a set of fixed keys whole.
  const usual = keysFor(LEIDEN, {}, taken(['obs/leiden'], { 'uns/leiden_2': 'neighbors/result-n' }));
  assert.deepEqual([usual.name, usual.beside], ['leiden_3', { slot: 'uns', key: 'leiden_2', modality: null, method: 'neighbors', number: 3 }]);
  const example = defineExample(EXAMPLE_SPEC);
  const set = keysFor(example, {}, taken([], { 'obsm/X_example': 'pushed/result-p' }));
  assert.deepEqual([set.name, set.keys, set.replaces, set.beside.method], [null, { 'pct.20': 'pct_top_20_2', embedding: 'X_example_2' }, [], 'pushed']);
  // What an earlier step of the same run makes is what the run reads: never replaced by a later one, of its own method either.
  assert.equal(keysFor(LEIDEN, {}, taken([], { 'obs/leiden': 'same-run/leiden/result-o', 'uns/leiden': 'same-run/leiden/result-o' })).name, 'leiden_2');
  // A given name the file stores is refused with one that nothing holds, computed or stored.
  assert.equal(keysFor(LEIDEN, { key_added: 'cell_type' }, taken(['obs/cell_type'], { 'obs/cell_type_2': 'leiden/result-l', 'uns/cell_type_3': 'neighbors/result-n' })).free, 'cell_type_4');
});

test('a set of fixed keys is numbered as one over every key the method can write, a modality\'s keys are its own, and names are compared as folders', () => {
  const example = defineExample(EXAMPLE_SPEC);
  // One number for the whole set: a key of any output the method can write moves every key, whichever options run.
  assert.deepEqual(keysFor(example, {}, taken()), { refusal: null, name: null, keys: { 'pct.20': 'pct_top_20', embedding: 'X_example' }, replaces: [], renamed: [], beside: null });
  for (const percentTop of [['20'], ['20', '50'], ['50']]) {
    const decided = keysFor(example, { percent_top: percentTop }, taken(['obs/pct_top_50']));
    assert.deepEqual(decided.keys, Object.fromEntries([...percentTop.map(value => [`pct.${value}`, `pct_top_${value}_2`]), ['embedding', 'X_example_2']]), `percent_top ${percentTop}: a key it does not write this time still moves the set`);
  }
  assert.deepEqual(keysFor(example, {}, taken(['uns/example'])).keys, { 'pct.20': 'pct_top_20_2', embedding: 'X_example_2' }, 'an output written only for some options moves the set too');
  // A key derived from an option and a key of each value of a list are of the set: one the file stores moves every key.
  assert.deepEqual(keysFor(example, { with_extra: true }, taken(['varm/trend_all'])).keys, { 'pct.20': 'pct_top_20_2', embedding: 'X_example_2', extra: 'example_2', sizes: 'sample_sizes_2', 'trend.0': 'trend_all_2' });
  assert.equal(keysFor(example, { groupby: 'batch' }, taken(['uns/batch_sizes'])).keys.embedding, 'X_example_2', 'the key the options derive is the one held');
  assert.equal(keysFor(example, {}, taken(['uns/batch_sizes'])).keys.embedding, 'X_example', 'another grouping\'s key is no key of this run');
  // A key made of the data is written as a store can hold it, never refused for its name: a modality's field, a lineage
  // with "/" or ":", one too long, or two that are one folder each take a portable key of their own, the set's
  // suffixes after it, and the run says which it renamed.
  const sized = keysFor(example, { groupby: 'rna:cell_type', with_extra: true }, taken());
  assert.equal(sized.refusal, null);
  assert.equal(sized.keys.sizes, 'rna_cell_type_sizes');
  assert.deepEqual(sized.renamed, [{ slot: 'uns', key: 'rna_cell_type_sizes', modality: null, from: 'rna:cell_type_sizes' }]);
  const again = keysFor(example, { groupby: 'rna:cell_type', with_extra: true }, taken(['uns/rna_cell_type_sizes']));
  assert.deepEqual([again.keys.sizes, again.keys.embedding, again.renamed[0].from], ['rna_cell_type_sizes_2', 'X_example_2', 'rna:cell_type_sizes_2'], 'the portable key is the one the file holds, and moves the set');
  const lineagesOf = lineages => defineExample({ ...EXAMPLE_SPEC, kernel: { ...EXAMPLE_SPEC.kernel, resolve: params => {
    const resolved = EXAMPLE_SPEC.kernel.resolve(params);
    return { ...resolved, params: { ...resolved.params, lineages } };
  } } });
  const lineages = keysFor(lineagesOf(['Alpha', 'Beta/Gamma', 'Beta_Gamma', 'beta:gamma', 'x'.repeat(260)]), { with_extra: true }, taken());
  assert.equal(lineages.refusal, null);
  assert.deepEqual(Object.entries(lineages.keys).filter(([role]) => role.startsWith('trend.')).map(([, key]) => key),
    ['trend_Alpha', 'trend_Beta_Gamma_2', 'trend_Beta_Gamma', 'trend_beta_gamma_3', `trend_${'x'.repeat(249)}`], 'a name a store holds keeps it');
  assert.deepEqual(lineages.renamed.map(each => [each.key, each.from]), [
    ['trend_Beta_Gamma_2', 'trend_Beta/Gamma'], ['trend_beta_gamma_3', 'trend_beta:gamma'], [`trend_${'x'.repeat(249)}`, `trend_${'x'.repeat(260)}`],
  ]);
  assert.deepEqual(keysFor(lineagesOf(['Alpha', 'Beta Gamma']), { with_extra: true }, taken()).renamed, [], 'a space inside a name is portable');
  // A given name is the person's: one no store can hold is refused, saying why.
  assert.equal(keysFor(example, { key_added: 'a/b' }, taken()).reason, 'not-portable');
  // A given name is a suffix every key takes; refused when the file stores any key of the suffixed set, with the one that is free.
  assert.deepEqual(keysFor(example, { key_added: 'raw' }, taken()).keys, { 'pct.20': 'pct_top_20_raw', embedding: 'X_example_raw' });
  const heldRaw = keysFor(example, { key_added: 'raw' }, taken(['obsm/X_example_raw']));
  assert.deepEqual([heldRaw.reason, heldRaw.free], ['held', 'raw_2']);

  // A modality's element is that modality's: another modality's key and the global one's do not hold it, and
  // the global column a MuData stores for it (`obs['rna:pct_top_20']`) does, as the page shows both under one name.
  const rna = { modality: 'rna' };
  assert.equal(keysFor(example, {}, taken(['obs/pct_top_20']), rna).keys['pct.20'], 'pct_top_20');
  assert.equal(keysFor(example, {}, taken(['adt:obs/pct_top_20']), rna).keys['pct.20'], 'pct_top_20');
  assert.equal(keysFor(example, {}, taken(['rna:obs/pct_top_20']), rna).keys['pct.20'], 'pct_top_20_2');
  assert.equal(keysFor(example, {}, taken(['obs/rna:pct_top_20']), rna).keys['pct.20'], 'pct_top_20_2');
  assert.equal(keysFor(example, {}, taken(['obs/rna:pct_top_20'])).keys['pct.20'], 'pct_top_20', 'a dataset of one modality has no global column of a modality');
  assert.deepEqual(keysFor(example, {}, taken([], { 'rna:obsm/X_example': 'example-set/result-r' }), rna).replaces, [{ slot: 'obsm', key: 'X_example', modality: 'rna', result: 'result-r' }]);
  assert.deepEqual(keysFor(example, {}, taken([], { 'rna:obsm/X_example': 'example-set/result-r' })).replaces, [], 'the global result is not the modality\'s');
  assert.deepEqual(keysFor(NEIGHBORS, {}, taken([], { 'obsp/distances': 'neighbors/result-c' }), rna).replaces, [{ slot: 'obsp', key: 'distances', modality: null, result: 'result-c' }], 'no modality has a graph of its own');

  // A gene selection of a run on raw.X is raw's: its key moves past raw.var's stored column, not past var's.
  const selecting = defineExample({
    ...EXAMPLE_SPEC, id: 'example-selection',
    outputs: [...EXAMPLE_SPEC.outputs, { role: 'hv', structure: 'var.selection', final: true }],
    name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, hv: 'highly_variable' } },
    kernel: { ...EXAMPLE_SPEC.kernel, marked: () => ({ hv: 2 }) },
  });
  const raw = { varAxis: 'raw' };
  assert.equal(keysFor(selecting, {}, taken(['raw.var/highly_variable']), raw).keys.hv, 'highly_variable_2');
  assert.equal(keysFor(selecting, {}, taken(['var/highly_variable']), raw).keys.hv, 'highly_variable');
  assert.equal(keysFor(selecting, {}, taken(['raw.var/highly_variable'])).keys.hv, 'highly_variable', 'a run on X writes var, which raw.var does not hold');
  assert.deepEqual(keysFor(selecting, {}, taken([], { 'raw.var/highly_variable': 'example-selection/result-raw' }), raw).replaces.map(element => [element.slot, element.result]), [['raw.var', 'result-raw']]);

  // Names are compared as a file system compares them: letter case and Unicode form are one folder.
  assert.equal(keysFor(LEIDEN, {}, taken(['obs/Leiden'])).name, 'leiden_2');
  const heldCased = keysFor(LEIDEN, { key_added: 'Cell_Type' }, taken(['obs/cell_type']));
  assert.deepEqual([heldCased.reason, heldCased.free], ['held', 'Cell_Type_2']);
  assert.equal(keysFor(LEIDEN, { key_added: 'café' }, taken(['uns/café'])).reason, 'held', 'one name in two Unicode forms');
  // Two computed keys of one slot that fold to one are kept apart: a name, usual or given, moves past a computed
  // element spelled otherwise, and replaces only one under its own key.
  const mine = taken([], { 'obs/Leiden': 'leiden/result-given', 'uns/Leiden': 'leiden/result-given' });
  for (const asked of [{}, { key_added: 'leiden' }]) {
    const moved = keysFor(LEIDEN, asked, mine);
    assert.deepEqual([moved.name, moved.replaces, moved.beside.key], ['leiden_2', [], 'Leiden']);
  }
  assert.deepEqual(keysFor(LEIDEN, { key_added: 'Leiden' }, mine).replaces.map(element => element.result), ['result-given', 'result-given']);
});

test('a computed result never takes a name Cellucid or anndata writes for itself, and a name that cannot move refuses its method', () => {
  // Refused when given, each with its reason; compared as folders too.
  for (const [given, reason] of [
    ['cellucid', 'reserved'],
    ['Cellucid', 'reserved'],
    ['cellucid_highlight__mine', 'reserved-prefix'],
    ['cellucid_original_position', 'reserved'],
    ['_index', 'frame-index'],
  ]) assert.equal(keysFor(LEIDEN, { key_added: given }, taken()).reason, reason, given);
  // A usual name skips a number whose keys hit one.
  const reservedRecord = defineExample({ ...EXAMPLE_SPEC, name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, extra: 'cellucid' } } });
  assert.deepEqual(keysFor(reservedRecord, { with_extra: true }, taken()).keys, { 'pct.20': 'pct_top_20_2', embedding: 'X_example_2', extra: 'cellucid_2', sizes: 'sample_sizes_2', 'trend.0': 'trend_all_2' });
  // A key that does not move with the number, or a reserved start every number keeps, would never free:
  // the method is refused by name instead of numbering for ever.
  const fixed = { ...LEIDEN, name: { form: 'named', base: () => 'leiden', keys: () => ({ labels: 'fixed', leiden: 'fixed_record' }) } };
  assert.throws(() => keysFor(fixed, {}, taken(['obs/fixed'])), { code: 'name-keys-every-number' });
  assert.deepEqual(keysFor(fixed, {}, taken()).keys, { labels: 'fixed', leiden: 'fixed_record' }, 'nothing blocks it: nothing to number');
  const highlighted = defineExample({ ...EXAMPLE_SPEC, name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, pct: value => `cellucid_highlight__${value}` } } });
  assert.throws(() => keysFor(highlighted, {}, taken()), { code: 'name-keys-every-number' });

  // The rule itself: every slot has its reserved names; the frame's own index is one in a frame's slot only.
  assert.deepEqual(Object.keys(RESERVED_ELEMENT_NAMES), [...ELEMENT_SLOT_NAMES]);
  assert.equal(computedKeyRefusal('var', 'gene_ids', { frameIndex: 'gene_ids' }).code, 'frame-index');
  assert.equal(computedKeyRefusal('obsm', 'gene_ids', { frameIndex: 'gene_ids' }), null);
  assert.equal(computedKeyRefusal('raw.var', 'CELLUCID_GENE_SET__T').code, 'reserved-prefix');
  assert.equal(computedKeyRefusal('varm', 'cellucid_prefix_counts').code, 'reserved');
  assert.equal(computedKeyRefusal('raw.varm', 'cellucid_prefix_counts'), null, 'raw has no prefix counts');
  assert.equal(computedKeyRefusal('layers', 'decontXcounts'), null);
  assert.throws(() => computedKeyRefusal('varp', 'corr'), TypeError);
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
    inputs: {
      graph: { key: 'connectivities', from: { result: id } }, rep: { key: 'X_pca', from: { file: 'file-key' }, columns: [0, 10] },
      // The PAGA a principal-component start does not read: none, as a plan records it.
      paga: { slot: 'uns', key: null, from: { file: 'file-key' }, keys: {} },
    },
  });
  assert.deepEqual(umap.inputs.map(input => [input.role, input.slot, input.from, input.columns]), [
    ['graph', 'obsp', { result: id }, null], ['rep', 'obsm', { file: 'file-key' }, [0, 10]], ['paga', 'uns', { file: 'file-key' }, null],
  ]);
  // Every option the numbers depend on is in the recipe: a layout from another learning rate is another result.
  const slower = { ...umap, params: UMAP.kernel.resolve({ ...UMAP.options.defaults(), alpha: 0.5 }, { cells: 100, width: 10 }).params };
  assert.deepEqual([umap.params.alpha, slower.params.alpha], [1, 0.5]);
  assert.notEqual(await recipeId(slower), await recipeId(umap));
  assert.throws(() => recipeOf({ method: UMAP, resolved: UMAP.kernel.resolve(UMAP.options.defaults(), { cells: 100, width: 10 }), scope: { cells: null, n: 100 }, keys: {}, inputs: { graph: { key: 'g', from: { file: 'f' } } } }), { code: 'recipe-input-needed' });
  await assert.rejects(async () => recipeId({ ...usual, params: { ...usual.params, delta: Infinity } }), { code: 'recipe-finite' });
  await assert.rejects(async () => recipeId({ ...usual, seed: undefined }), { code: 'recipe-plain' });
  await assert.rejects(async () => recipeId({ ...usual, scope: { cells: new Uint32Array(2), n: 2 } }), { code: 'recipe-plain' });
});

test('a run\'s chain: a method that needs another reads its arrays where they lie, a stored graph is handed over, a kept result computes nothing', async () => {
  const shape = { cells: 900, width: 12 };
  const entry = (method, more = {}) => ({ method, resolved: method.kernel.resolve(method.options.defaults(), shape), shape, ...more });
  const feeds = { graph: { method: 0, output: 'connectivities' } };

  // Neighbors, then the clusters and the layout of its graph: three history steps, one chain.
  const { steps, methods: [neighbors, leiden, umap] } = runChain([entry(NEIGHBORS), entry(LEIDEN, { feeds }), entry(UMAP, { feeds })]);
  assert.deepEqual([neighbors.steps, leiden.steps], [[0, 1], [2, 3]]);
  assert.equal(steps[1].program, NEIGHBOR_WEIGHTS);
  assert.deepEqual(neighbors.fills, [{ role: 'rep', part: 'values', step: 0, input: 'latent' }]);
  assert.deepEqual(steps[3].links, { subset: { step: 2, output: 'subset' }, indptr: { step: 1, output: 'indptr' }, indices: { step: 1, output: 'indices' }, data: { step: 1, output: 'data' } });
  // Nothing of a graph the run made is read from storage; the categories it refines are filled, none here (of no element).
  assert.deepEqual(leiden.fills, [{ role: 'restrict', part: 'codes', step: 2, input: 'codes' }]);
  assert.deepEqual(steps[2].inputLengths, { codes: 0 });
  // A made graph has no weights of cells to themselves: that part is handed over empty.
  assert.deepEqual(leiden.empties, [{ step: 3, input: 'selfWeight' }]);
  assert.deepEqual(steps[3].inputLengths, { selfWeight: 0 });
  // The layout reads the graph in place, and its start the latent from whoever opened the chain.
  assert.deepEqual(umap.steps, [4, 5]);
  assert.deepEqual(Object.keys(steps[5].links).sort(), ['data', 'indices', 'indptr', 'start']);
  assert.deepEqual(steps[5].links.start, { step: 4, output: 'start' });
  assert.deepEqual(umap.fills, [{ role: 'rep', part: 'values', step: 4, input: 'latent' }]);
  assert.deepEqual(umap.gives, { embedding: { step: 5, parts: { values: 'positions' } } });

  // A graph the file stores, or a result already kept: every part is handed over, the diagonal apart.
  const stored = { ...shape, entriesMost: 20_000 };
  const { steps: [, alone], methods: [own] } = runChain([{ ...entry(LEIDEN), shape: stored }]);
  assert.equal(alone.program, LEIDEN_PROGRAM);
  assert.deepEqual(own.fills.map(fill => [fill.part, fill.input]), [['indptr', 'indptr'], ['indices', 'indices'], ['data', 'data'], ['diagonal', 'selfWeight'], ['codes', 'codes']]);
  assert.deepEqual(alone.inputLengths, { indptr: 901, indices: 20_000, data: 20_000, selfWeight: 900 });
  assert.deepEqual(own.empties, []);
  const { steps: afterKept, methods: [kept, later] } = runChain([entry(NEIGHBORS, { reuse: true }), { ...entry(LEIDEN, { feeds }), shape: stored }]);
  assert.deepEqual(kept, { method: 'neighbors', reuse: true, steps: [], fills: [], empties: [], given: [], gives: {}, passes: {}, reads: {}, widths: {}, part: null, second: null, carries: [], outputStreams: [], streamReads: [] });
  assert.equal(afterKept.length, 2);
  assert.equal(later.fills.length, 5, 'a kept result is read like any stored array');
  // A search's chain is its kernel's: the sides are handed from the page as they are, at their length, and it gives nothing.
  const search = { ladder: [0.5, 1], refine: 0, share: 0.6, left: Int32Array.of(0, 1), right: Int32Array.of(5) };
  const { steps: searching, methods: [searched] } = runChain([{ ...entry(LEIDEN), shape: stored, search }]);
  assert.equal(searching[1].program, LEIDEN_SEARCH);
  assert.deepEqual(searched.given.map(each => [each.step, each.input, [...each.values]]), [[1, 'left', [0, 1]], [1, 'right', [5]]]);
  assert.deepEqual([searching[1].inputLengths.left, searching[1].inputLengths.right], [2, 1]);
  assert.deepEqual(searched.fills.map(fill => fill.input), own.fills.map(fill => fill.input), 'the rest filled as the run\'s');
  assert.deepEqual([searched.gives, searched.empties], [{}, []]);

  // What the run cannot be is said: a graph handed over with no size, a method read before it is made.
  assert.throws(() => runChain([entry(LEIDEN)]), { code: 'run-engine-input-length' });
  assert.throws(() => runChain([entry(LEIDEN, { feeds }), entry(NEIGHBORS)]), { code: 'run-feed-before' });
  assert.throws(() => runChain([entry(NEIGHBORS), entry(LEIDEN, { feeds: { graph: { method: 0, output: 'neighbors' } } })]), { code: 'run-feed-output' });

  // An empty input is filled with no element of its type.
  const { port1, port2 } = new MessageChannel();
  const [, empty] = await Promise.all([emptyFill({ type: 'f32', length: 0, row: 1, port: port1 }, null), readHandoff({ type: 'f32', length: 0, row: 1, port: port2 })]);
  assert.ok(empty instanceof Float32Array && empty.length === 0);
});

test('a second part made from what the first made: each step at the params made of the first part\'s reads, the page\'s arrays at their length, never more than laid out', () => {
  const scrublet = methodOf('scrublet');
  const shape = { cells: 40, labelings: { samples: { key: 'sample', categories: 2 } }, expression: { genes: 30, holdsCounts: true }, sized: { cells: [25, 15] } };
  const resolved = scrublet.kernel.resolve({ ...scrublet.options.defaults(), batch_key: 'sample' }, shape);
  const { steps, methods: [own] } = runChain([{ method: scrublet, resolved, shape, passes: { matrix: { cut: { integers: {}, plan: {} }, rows: 40, permuted: false, genes: null } } }]);
  assert.equal(own.part, 4);
  assert.deepEqual(own.second.inputs.map(each => `${each.step}:${each.input}`), ['4:groupOf', '4:member', '5:groupOf', '5:member', '6:groupOf']);
  // As laid out (a price): every sample its cells in the scope, every gene.
  const laid = partSteps(steps, own, () => 0);
  assert.deepEqual(laid.steps[1].params.groups.map(group => group.genes), [30, 30]);
  assert.deepEqual(laid.given, []);
  // As the run makes it: sample 1 of one cell left out, sample 0 its 20 cells and the 4 genes it selected.
  const kept = Int32Array.from({ length: 40 }, (_, cell) => (cell < 20 ? 0 : cell === 20 ? 1 : -1));
  const outputs = {
    1: { cells: Int32Array.of(20, 1), kept }, 3: { selectedOf: Int32Array.of(4, 0), positions: Int32Array.of(2, 5, 7, 11), member: Int32Array.of(0, -1, 1, -1, 2, -1, 3, -1) },
  };
  const made = secondPartMade(own, step => outputs[step]);
  const part = partSteps(steps, own, () => 0, made);
  assert.deepEqual(part.steps.map(step => step.params.groups), [1, [{ cells: 20, genes: 4, k: 3, l: 4 }], [{ cells: 20, components: 3 }, { cells: 0, components: 1 }]]);
  assert.equal(part.steps[0].inputLengths.member, 30);
  assert.deepEqual(Array.from(part.given.find(each => each.step === 6).values.slice(18, 22)), [0, 0, -1, -1]);
  // A made part that hands an input more than it was laid out to hold, or other inputs than laid out, is refused.
  assert.throws(() => partSteps(steps, own, () => 0, { params: new Map(), given: [{ step: 4, input: 'groupOf', values: new Int32Array(41) }] }), { code: 'part-handed-length' });
  // A chain that names an input of its first part as made from it is refused where it is planned.
  const firstPartInput = { ...scrublet, kernel: { ...scrublet.kernel, chain: (...args) => ({ ...scrublet.kernel.chain(...args), second: { inputs: [{ step: 1, input: 'groupOf' }], make: () => ({}) } }) } };
  assert.throws(() => runChain([{ method: firstPartInput, resolved, shape, passes: { matrix: { cut: { integers: {}, plan: {} }, rows: 40, permuted: false, genes: null } } }]), { code: 'part-input-step' });
});

test('x-category-of: a category\'s label says which parameter names its field, changes no value, and no tool carries it', () => {
  assertActionSchema({ type: ['string', 'null'], 'x-category-of': 'groupBy' }, 'p');
  for (const wrong of [{ type: 'array', items: { type: 'string' }, 'x-category-of': 'groupBy' }, { type: 'string', 'x-category-of': '' }, { type: 'string', 'x-category-of': true }]) {
    assert.throws(() => assertActionSchema(wrong, 'p'), { code: 'schema-x-category-of' });
  }
  assert.deepEqual(actionParamsShape({ type: 'string', minLength: 1, 'x-category-of': 'groupBy' }), { type: 'string', minLength: 1 }, 'no new version of a parameter');
  const markers = getActionCatalog().get('analysis.markers.set');
  assert.equal(JSON.stringify(markers.params).includes('x-category-of'), true);
  assert.equal(JSON.stringify(mcpToolOf({ ...markers, tool: 'analysis_markers_set' })).includes('x-category-of'), false);
});

test('x-array: a string that names an array says its slot, changes no value, and follows the keys a replay made', () => {
  for (const slot of ARRAY_SLOTS) assertActionSchema({ type: ['string', 'null'], 'x-array': slot }, slot);
  assert.throws(() => assertActionSchema({ type: 'integer', 'x-array': 'obs' }, 'p'), { code: 'schema-x-array' });
  assert.throws(() => assertActionSchema({ type: 'string', 'x-array': 'cells' }, 'p'), { code: 'schema-x-array' });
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

  // The options methods share carry their words for people (`x-doc`), and no tool carries them.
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
  // A root named by its category alone (an agent's, a notebook's) is the form's value: its cell null, the earliest.
  for (const method of METHODS.filter(each => each.options.entries.some(entry => entry.kind === 'cell'))) {
    for (const entry of method.options.entries.filter(each => each.kind === 'cell')) {
      assert.deepEqual(withDefaults(catalog.get(method.action).params, { [entry.key]: { field: 'f', category: 'c' } })[entry.key], { field: 'f', category: 'c', cell: null }, `${method.id} ${entry.key}`);
    }
  }
  // A method's tuning is in its action and left out of its tool (`x-tool: false`); saying so is no new version.
  assert.equal(leiden.params.properties.n_iterations['x-tool'], false);
  assert.equal(Object.hasOwn(mcpToolOf({ ...leiden, tool: 'compute_leiden' }).inputSchema.properties, 'n_iterations'), false);
  assert.equal(Object.hasOwn(mcpToolOf({ ...leiden, tool: 'compute_leiden' }).inputSchema.properties, 'graph'), true);
  assert.deepEqual(actionParamsShape({ type: 'integer', default: 2, 'x-tool': false }), { type: 'integer', default: 2 });
  assert.throws(() => assertActionSchema({ type: 'integer', 'x-tool': false }, 'p'), { code: 'schema-x-tool' });
  assert.throws(() => assertActionSchema({ type: 'integer', default: 2, 'x-tool': true }, 'p'), { code: 'schema-x-tool' });
  // One of an option's forms may be left out of the tool alone: a file's bytes, which a package sends and an agent has no way to.
  const model = catalog.get('compute.celltypist');
  const forms = property => property.oneOf.map(form => Object.keys(form.properties ?? {}).join());
  assert.equal(forms(model.params.properties.model).includes('file,content'), true);
  assert.equal(forms(mcpToolOf({ ...model, tool: 'compute_celltypist' }).inputSchema.properties.model).includes('file,content'), false);
  assert.throws(() => assertActionSchema({ type: 'boolean', description: 'a', 'x-doc': 'b' }, 'p'), { code: 'schema-x-doc' });
  // Every parameter that names a dataset says so, for the server that asks about a path (`x-dataset`); no new version either.
  assert.deepEqual([catalog.get('compute.ingest').params.properties.reference, catalog.get('dataset.open').params.properties.name].map(each => each['x-dataset']), [true, true]);
  assert.deepEqual(actionParamsShape({ type: 'string', 'x-dataset': true }), { type: 'string' });
  for (const wrong of [{ type: 'integer', 'x-dataset': true }, { type: 'string', 'x-dataset': false }]) {
    assert.throws(() => assertActionSchema(wrong, 'p'), { code: 'schema-x-dataset' });
  }
  // A definition whose schema the catalog checks may carry it (a string alone).
  assert.doesNotThrow(() => defineAction({
    type: 'example.named', title: 'An example', summary: 'x', group: 'Example', reads: [], effect: 'view', touches: ['settings'],
    params: { type: 'object', additionalProperties: false, properties: { column: OBS_FIELD_KEY } }, describe: () => 'x', code: () => 'x',
  }));
});

test('generic code reads a method\'s declaration, never its name: the cells\' totals a median is taken over, and the layout Make a UMAP offers', () => {
  // A method of its own that sums each cell's counts and writes a layout, in another family than QC metrics' and UMAP's.
  const totals = defineExample({
    ...EXAMPLE_SPEC, id: 'example-totals',
    outputs: [...EXAMPLE_SPEC.outputs, { role: 'sums', structure: 'obs.numbers', final: true, cellTotals: true }],
    name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, sums: 'example_sums' } },
  });
  const result = {
    id: 'r-1', method: totals.id, asked: null, summary: null, elements: [{ slot: 'obs', key: 'example_sums', modality: null, role: 'final', structure: 'obs.numbers', digest: 'd', about: null }],
    recipe: { method: totals.id, keys: { sums: 'example_sums' }, scope: { cells: null, n: 12 }, inputs: [{ role: 'matrix', slot: 'layers', key: 'counts', modality: null, from: { file: 'f' }, columns: null }] },
  };
  const methodsOf = id => (id === totals.id ? totals : methodOf(id));
  assert.deepEqual(computedTotalsOf({ inputs: {}, results: [result] }, methodsOf), [{ key: 'example_sums', expression: 'layer:counts', modality: null, cells: 12, divides: false }]);
  // Without the declaration the same column is no total.
  assert.deepEqual(computedTotalsOf({ inputs: {}, results: [{ ...result, method: 'example-set' }] }, id => (id === 'example-set' ? defineExample(EXAMPLE_SPEC) : methodOf(id))), []);
  // The first method that writes a layout is what Make a UMAP offers, in its family's row.
  assert.deepEqual(layoutOfferOf([methodOf('leiden'), totals, ...METHODS]), { row: 'prepare', method: 'example-totals' });
  assert.deepEqual(layoutOfferOf(METHODS), { row: 'neighbors', method: 'umap' });
  // A total is one obs column, at most one of a method.
  const refused = (outputs, words) => assert.throws(() => defineExample({ ...EXAMPLE_SPEC, outputs, name: { form: 'set', keys: { ...EXAMPLE_SPEC.name.keys, sums: 's', more: 'm', sure: 'c' } } }), words);
  refused([...EXAMPLE_SPEC.outputs, { role: 'sums', structure: 'var.numbers', final: true, cellTotals: true }], { code: 'output-cell-totals' });
  // Or of a matrix the method makes, which is written whenever the total is.
  for (const of of ['labels', 'nothing']) refused([...EXAMPLE_SPEC.outputs, { role: 'sums', structure: 'obs.numbers', final: true, cellTotals: of }], { code: 'output-cell-totals' });
  for (const [structure, predicts] of [['obs.numbers', () => ({})], ['obs.labels', 'a model']]) refused([...EXAMPLE_SPEC.outputs, { role: 'sure', structure, final: true, predicts }], { code: 'output-predicts' });
  for (const [structure, sureFrom] of [['obs.numbers', 1], ['obs.numbers', '0.5'], ['obs.labels', 0.5]]) refused([...EXAMPLE_SPEC.outputs, { role: 'sure', structure, final: true, sureFrom }], { code: 'output-sure-from' });
  // Arrows, and nothing else, name the input whose embedding they are drawn on.
  for (const [structure, drawnOn] of [['obsm.vectors', undefined], ['obsm.space', 'graph']]) refused([...EXAMPLE_SPEC.outputs, { role: 'sure', structure, final: true, ...(drawnOn === undefined ? {} : { drawnOn }) }], { code: 'output-drawn-on' });
  refused([...EXAMPLE_SPEC.outputs, { role: 'sure', structure: 'obsm.vectors', final: true, drawnOn: 'matrix' }], { code: 'output-drawn-on-input' });
  // Flags that mark cells to leave out name the whole number of the summary that counts them.
  for (const [structure, marksOut] of [['obs.flags', 'nothing'], ['obs.labels', 'cells']]) refused([...EXAMPLE_SPEC.outputs, { role: 'sure', structure, final: true, marksOut }], { code: 'output-marks-out' });
  // A labeling says whether its categories are numbers of one run or names, and nothing else does.
  for (const [structure, groups] of [['obs.labels', undefined], ['obs.labels', 'letters'], ['obs.numbers', 'names']]) refused([...EXAMPLE_SPEC.outputs, { role: 'sure', structure, final: true, ...(groups === undefined ? {} : { groups }) }], { code: 'output-groups' });
  refused([...EXAMPLE_SPEC.outputs, { role: 'sums', structure: 'obs.numbers', final: true, cellTotals: true }, { role: 'more', structure: 'obs.numbers', final: true, cellTotals: true }], { code: 'outputs-cell-totals-one' });
});

test('a correction for batches says which one of its outputs the next steps read, and starts from no integrated latent space', () => {
  const corrected = defineExample(EXAMPLE_CORRECTION_SPEC);
  assert.deepEqual(corrected.outputs.map(output => output.mapped), ['replace']);
  assert.deepEqual(corrected.inputs.map(input => input.uncorrected), [true, false]);
  assert.deepEqual(defineExample(EXAMPLE_BATCH_GRAPH_SPEC).outputs.map(output => [output.role, output.mapped]), [['distances', null], ['connectivities', 'replace'], ['neighbors', null]]);
  const refused = (spec, change, code) => assert.throws(() => defineExample({ ...spec, ...change }), { code });
  const [latent] = EXAMPLE_CORRECTION_SPEC.outputs;
  const [rep, batch] = EXAMPLE_CORRECTION_SPEC.inputs;
  // Genes are ranked by a method that writes a selection or a ranking of them alone.
  refused(EXAMPLE_CORRECTION_SPEC, { ranked: () => ({ flag: null, by: ['latent'], order: ['descending'] }) }, 'method-ranked-selection');
  // One output every run writes, a latent space or a graph; a method of the family has it, whatever else it writes.
  refused(EXAMPLE_CORRECTION_SPEC, { outputs: [{ ...latent, mapped: true }] }, 'output-mapped');
  refused(EXAMPLE_CORRECTION_SPEC, { outputs: [{ ...latent, structure: 'obsm.embedding' }] }, 'output-mapped');
  refused(EXAMPLE_CORRECTION_SPEC, { outputs: [{ ...latent, when: params => params.strength > 1, writtenWhen: 'it mixes' }] }, 'output-mapped');
  refused(EXAMPLE_CORRECTION_SPEC, { outputs: [{ ...latent, mapped: undefined }] }, 'outputs-mapped-one');
  refused(EXAMPLE_BATCH_GRAPH_SPEC, { outputs: [...EXAMPLE_BATCH_GRAPH_SPEC.outputs, { ...latent }] }, 'outputs-mapped-one');
  // What it corrects is named by an option, and left to Automatic is no correction's result.
  refused(EXAMPLE_CORRECTION_SPEC, { inputs: [{ ...rep, uncorrected: undefined }, batch] }, 'input-corrects-itself');
  refused(EXAMPLE_CORRECTION_SPEC, { inputs: [{ ...rep, uncorrected: false }, batch] }, 'input-uncorrected');
  refused(EXAMPLE_CORRECTION_SPEC, { inputs: [rep, { ...batch, uncorrected: true }] }, 'input-uncorrected');
  // What it corrects for is one input of labels, which only a correction has.
  refused(EXAMPLE_CORRECTION_SPEC, { inputs: [rep, { ...batch, batches: undefined }] }, 'input-batches-one');
  refused(EXAMPLE_CORRECTION_SPEC, { inputs: [{ ...rep, batches: true }, batch] }, 'input-batches');
  refused(EXAMPLE_SPEC, { inputs: EXAMPLE_SPEC.inputs.map((input, at) => (at === 0 ? { ...input, batches: true } : input)) }, 'input-batches');
  refused(EXAMPLE_SPEC, { inputs: EXAMPLE_SPEC.inputs.map((input, at) => (at === 0 ? { ...input, testedBetween: 'condition' } : input)) }, 'input-tested-between');
  // A batch is a field of categories: its numbers are read by a test of samples alone, which adjusts for them.
  refused(EXAMPLE_CORRECTION_SPEC, { options: EXAMPLE_CORRECTION_SPEC.options.map(option => (option.key === 'batch_key' ? { ...option, numbers: true } : option)) }, 'input-numbers');
  // Outside the family an input may be uncorrected too (what an integration is compared with).
  assert.doesNotThrow(() => defineExample({ ...EXAMPLE_CORRECTION_SPEC, family: 'quality', inputs: [rep, { ...batch, batches: undefined }], outputs: [{ ...latent, mapped: undefined }] }));
});

test('what a method needs first is said once a maker, however many of its inputs one run of the maker fills', () => {
  for (const method of METHODS) {
    const sentences = requiresSentence(method).split(/(?<=\.) /).filter(sentence => sentence !== '');
    assert.equal(new Set(sentences).size, sentences.length, `${method.id}: ${requiresSentence(method)}`);
  }
  // Condition enrichment reads its own neighbors' graph and their distances, both under its option graph: one run, said
  // once, naming the method that makes them.
  const enrichment = methodOf('condition-enrichment');
  const makers = new Set(enrichment.inputs.filter(input => input.makes !== null).map(input => input.makes.method));
  assert.deepEqual([...makers], ['neighbors']);
  assert.ok(enrichment.inputs.filter(input => input.makes !== null).length > 1, 'more than one input is made');
  const said = requiresSentence(enrichment).split(/(?<=\.) /);
  assert.equal(said.length, 1, requiresSentence(enrichment));
  assert.ok(said[0].includes(methodOf('neighbors').title), said[0]);
});
