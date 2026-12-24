/**
 * Every analysis declares its options once (`analysis/options/*`), and the
 * form, the session and the documentation all read that one declaration:
 *
 * - every option has a default, a sentence-case label and an (i) tip that
 *   exists in the tip registry; every "More options" group names a tip that
 *   exists too;
 * - a record holds exactly the schema's keys: an unknown or missing key is
 *   refused, never ignored, and the defaults are a valid record;
 * - every default can be stated in words for the docs (`describeDefault`),
 *   never as a raw internal value;
 * - the documentation's defaults table, between `<!-- options:<id> -->` and
 *   `<!-- /options:<id> -->` in the web app analysis pages, lists every
 *   option's label and default in form order, exactly as the schema states
 *   them (checked when the cellucid-python docs tree is present, as
 *   `info-tips-contract.test.mjs` checks the tip links);
 * - a labeling may declare an explicit none, `false`: no field, chosen,
 *   apart from null (Automatic, or none chosen yet on a labeling a person
 *   must name), in its words, its action parameter and its values.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { INFO_TIPS } from '../assets/js/app/ui/components/info-tips.js';
import { choicesOf, defineOptions, describeValue, isSentenceCase, optionValuesWords, sameOptionValue } from '../assets/js/app/analysis/options/option-schema.js';
import { assertActionSchema, schemaProblem } from '../assets/js/app/actions/schema.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { followedParamSchema, optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { arraysNamed, namesMapped } from '../assets/js/app/actions/param-names.js';
import { quoteName } from '../assets/js/app/actions/targets/names.js';
import { mapParams } from '../assets/js/app/history/replay.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { parameterGrid } from '../assets/js/app/compute/methods/define-method.js';
import { defineExample } from './helpers/define-example.mjs';
import { EXAMPLE_SPEC } from './helpers/compute-example-method.mjs';
import { MARKER_OPTIONS } from '../assets/js/app/analysis/options/marker-options.js';
import { DE_OPTIONS } from '../assets/js/app/analysis/options/de-options.js';
import { SIGNATURE_OPTIONS } from '../assets/js/app/analysis/options/signature-options.js';
import { CORRELATION_OPTIONS } from '../assets/js/app/analysis/options/correlation-options.js';
import { dotplotOptions } from '../assets/js/app/analysis/options/dotplot-options.js';
import { compositionOptions } from '../assets/js/app/analysis/options/composition-options.js';
import { CLONES_OPTIONS } from '../assets/js/app/analysis/options/clones-options.js';
import { ENRICHMENT_OPTIONS } from '../assets/js/app/analysis/options/enrichment-options.js';
import { COMMUNICATION_OPTIONS } from '../assets/js/app/analysis/options/communication-options.js';
import { GENOME_HEATMAP_OPTIONS } from '../assets/js/app/analysis/options/genome-heatmap-options.js';

const SCHEMAS = [
  MARKER_OPTIONS,
  DE_OPTIONS,
  ENRICHMENT_OPTIONS,
  SIGNATURE_OPTIONS,
  CORRELATION_OPTIONS,
  dotplotOptions,
  compositionOptions,
  CLONES_OPTIONS,
  COMMUNICATION_OPTIONS,
  GENOME_HEATMAP_OPTIONS,
];

/** What a dataset offers, enough for every data-dependent default. */
const CONTEXT = Object.freeze({
  categoricalFields: [{ key: 'cell_type' }, { key: 'sample' }],
  continuousFields: [{ key: 'n_counts' }],
  pages: [{ id: 'p1', name: 'Page 1' }, { id: 'p2', name: 'Page 2' }],
  geneFamilyCounts: { mito: 13, ribo: 80, hemo: 4 },
  hasHighlyVariable: false,
  groupsFor: () => [],
  minCellsFor: () => null,
  variableExists: () => true,
});

test('the schema ids are the analysis mode ids the docs tables are keyed by', () => {
  assert.deepEqual(
    SCHEMAS.map(schema => schema.id),
    ['genesPanel', 'differential', 'enrichment', 'signature', 'correlation', 'dotplot', 'composition', 'clones', 'communication', 'genomeHeatmap'],
  );
});

for (const schema of SCHEMAS) {
  test(`${schema.id}: every option has a default, a sentence-case label and a tip that exists`, () => {
    assert.ok(schema.entries.length > 0);
    for (const entry of schema.entries) {
      assert.ok(Object.hasOwn(entry, 'default'), `${schema.id}.${entry.key} has a default`);
      assert.ok(isSentenceCase(entry.label), `${schema.id}.${entry.key} label "${entry.label}" is sentence case`);
      assert.ok(Object.hasOwn(INFO_TIPS, entry.tip), `${schema.id}.${entry.key} tip "${entry.tip}" exists`);
    }
    for (const group of schema.groups) {
      assert.ok(isSentenceCase(group.title), `${schema.id} group "${group.title}" is sentence case`);
      assert.ok(group.tip === null || Object.hasOwn(INFO_TIPS, group.tip), `${schema.id} group tip "${group.tip}" exists`);
      assert.ok(schema.group(group.id).length > 0, `${schema.id} group "${group.id}" holds an option`);
    }
  });

  test(`${schema.id}: the defaults are a valid record, and an unknown or missing key is refused`, () => {
    const defaults = schema.defaults(CONTEXT);
    assert.deepEqual(Object.keys(defaults), [...schema.keys]);
    const checked = schema.validate(defaults, CONTEXT);
    assert.deepEqual(checked.errors, []);
    assert.deepEqual(schema.normalize(defaults, CONTEXT), defaults);
    assert.deepEqual(schema.validate(defaults, undefined, null, { draft: true }).errors, [], 'a record being filled is valid without a context too');

    const unknown = schema.validate({ ...defaults, notAnOption: 1 }, CONTEXT);
    assert.equal(unknown.valid, false);
    assert.ok(unknown.errors.some(error => error.includes('"notAnOption"')));

    for (const key of schema.keys) {
      const missing = { ...defaults };
      delete missing[key];
      const result = schema.validate(missing, CONTEXT);
      assert.equal(result.valid, false, `${schema.id} refuses a record without "${key}"`);
      assert.ok(result.errors.some(error => error.includes(`"${key}"`)));
    }

    assert.throws(() => schema.normalize({ ...defaults, notAnOption: 1 }, CONTEXT), TypeError);
    assert.throws(() => schema.withDefaults({ notAnOption: 1 }, CONTEXT), RangeError);
    assert.equal(schema.validate(null).valid, false);
    assert.equal(schema.validate([]).valid, false);
  });

  test(`${schema.id}: every default is stated in words for the docs`, () => {
    for (const entry of schema.entries) {
      const text = schema.describeDefault(entry.key);
      assert.equal(typeof text, 'string');
      assert.ok(text.length > 0 && text.trim() === text, `${schema.id}.${entry.key} default text`);
      // A choice whose list depends on the data cannot be looked up without
      // it: the entry states its default itself, never as the internal value.
      if (['select', 'segmented'].includes(entry.kind) && !Array.isArray(entry.choices)) {
        assert.equal(
          typeof entry.defaultText, 'string',
          `${schema.id}.${entry.key} has data-dependent choices and needs defaultText`,
        );
      }
      if (typeof entry.default === 'function') {
        assert.equal(typeof entry.defaultText, 'string', `${schema.id}.${entry.key} needs defaultText`);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// The documentation's defaults tables.
// ---------------------------------------------------------------------------

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS_ROOT = pythonDocsRoot();
const ANALYSIS_DOCS = path.join(DOCS_ROOT, 'user_guide', 'web_app', 'h_analysis');

/** Every `<!-- options:<id> -->` table in the analysis pages, by id. */
async function docsTables() {
  const tables = new Map();
  for (const name of readdirSync(ANALYSIS_DOCS).filter(file => file.endsWith('.md')).sort()) {
    const markdown = await readFile(path.join(ANALYSIS_DOCS, name), 'utf8');
    const pattern = /<!-- options:([A-Za-z]+) -->\n([\s\S]*?)<!-- \/options:\1 -->/g;
    for (const match of markdown.matchAll(pattern)) {
      assert.ok(!tables.has(match[1]), `the options:${match[1]} table appears once (again in ${name})`);
      const rows = match[2].split('\n')
        .map(line => line.trim())
        .filter(line => line.startsWith('|'))
        // A cell's own `|` is written `\|` (Markdown), so split on the others.
        .map(line => line.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|')));
      assert.deepEqual(rows[0], ['Label', 'Default'], `${name} options:${match[1]} header`);
      assert.match(rows[1].join('|'), /^-{3,}\|-{3,}$/, `${name} options:${match[1]} separator`);
      tables.set(match[1], { page: name, rows: rows.slice(2) });
    }
  }
  return tables;
}

test('every analysis page states its defaults exactly as its options schema', async t => {
  if (skipAbsentSibling(t, existsSync(ANALYSIS_DOCS), `documentation tree not present at ${DOCS_ROOT}`)) return;
  const tables = await docsTables();
  const missing = SCHEMAS.map(schema => schema.id).filter(id => !tables.has(id));
  assert.deepEqual(missing, [], 'every analysis has a defaults table');
  for (const schema of SCHEMAS) {
    const { page, rows } = tables.get(schema.id);
    assert.deepEqual(
      rows,
      schema.entries.map(entry => [entry.label, schema.describeDefault(entry.key)]),
      `${page} options:${schema.id} lists every option and default in form order`,
    );
  }
  const unknown = [...tables.keys()].filter(id => !SCHEMAS.some(schema => schema.id === id));
  assert.deepEqual(unknown, [], 'no table names an analysis without options');
});

test('a list of groups has one form, the picker\'s order: an agent\'s order is kept as the field\'s, so no refresh rewrites it', () => {
  // Kanemaru's categories as the picker lists them (largest first); the agent named ten in its own order.
  const groups = ['Myocardial fibroblast', 'Adventitial fibroblast', 'Great vessel progenitors', 'Valve interstitial cells', 'Epicardial fibroblast']
    .map((id, i) => ({ id, name: id, count: 1000 - i, color: null }));
  const context = { ...CONTEXT, groupsFor: () => groups };
  const asked = { mode: 'subset', ids: ['Epicardial fibroblast', 'Adventitial fibroblast', 'Myocardial fibroblast'] };
  for (const [schema, key, extra] of [
    [MARKER_OPTIONS, 'testGroups', { groupBy: 'cell_type' }],
    [DE_OPTIONS, 'categoriesA', { compare: 'categories', field: 'cell_type' }],
  ]) {
    const record = { ...schema.defaults(context), ...extra, [key]: asked };
    const normalized = schema.normalize(record, context);
    assert.deepEqual(normalized[key], { mode: 'subset', ids: ['Myocardial fibroblast', 'Adventitial fibroblast', 'Epicardial fibroblast'] }, `${schema.id}.${key}`);
    // The picker reads back the same value (known groups in its order): nothing changes on a refresh.
    const readBack = { mode: 'subset', ids: groups.filter(group => normalized[key].ids.includes(group.id)).map(group => group.id) };
    assert.deepEqual(readBack, normalized[key]);
    // Normalizing twice is normalizing once; "all" and an unknown order of groups not listed are kept.
    assert.deepEqual(schema.normalize(normalized, context), normalized);
    assert.deepEqual(schema.normalize({ ...record, [key]: { mode: 'all' } }, context)[key], { mode: 'all' });
    const unlisted = schema.normalize({ ...record, [key]: { mode: 'subset', ids: ['zeta', 'Epicardial fibroblast', 'alpha'] } }, context)[key];
    assert.deepEqual(unlisted.ids, ['Epicardial fibroblast', 'zeta', 'alpha']);
    // Before the groups are known (none listed), the value is kept as given.
    assert.deepEqual(schema.normalize(record, CONTEXT)[key], asked);
  }
});

test('an option that names a column of the cells, an embedding or a graph says so, and its action parameter is found by what it names', () => {
  // A dataset whose every field and array is called so that a choice made from them is told at sight.
  const probe = name => `probe_${name}`;
  const context = {
    ...CONTEXT,
    // More fields than one analysis takes: an option that offers the fields the others left still has one to offer.
    categoricalFields: ['cluster', 'sample', 'condition', 'batch'].map(name => ({ key: probe(name), name: probe(name), categoryCount: 3 })),
    continuousFields: [{ key: probe('score'), name: probe('score') }],
    numberFields: [{ key: probe('score') }],
    colorField: null,
  };
  const fromData = value => typeof value === 'string' && value.startsWith('probe_');
  const gaps = [];
  const owners = [
    ...ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => ({ of: `the ${mode.title} analysis`, options: mode.options })),
    ...METHODS.map(method => ({ of: `the ${method.title} method`, options: method.options })),
    // Every kind a method's option can be (a root, terminal states, a pseudotime too), whichever method first has it.
    { of: 'the example method', options: defineExample(EXAMPLE_SPEC).options },
  ];
  let named = 0;
  for (const { of, options } of owners) {
    const record = options.defaults(context);
    for (const entry of options.entries) {
      const where = `${of}, option "${entry.key}"`;
      const schema = optionParamSchema(entry);
      const definition = { params: { type: 'object', properties: { [entry.key]: schema } } };
      const finds = value => arraysNamed(definition, { [entry.key]: value });
      // Another dataset names the field `probe_group`, and its category `a` `A`.
      const replayed = value => mapParams(definition, { [entry.key]: value }, {
        fields: [{ from: probe('cluster'), to: probe('group') }], categories: [{ field: probe('cluster'), from: 'a', to: 'A' }], genes: [], arrays: [],
      })[entry.key];
      if (['select', 'segmented', 'flags'].includes(entry.kind)) {
        // Asked of the form itself: do its choices come from the dataset's fields?
        const lists = (choicesOf(entry, context, record) ?? []).some(choice => fromData(choice.value));
        if (lists && entry.names === undefined) gaps.push(`${where} lists the dataset's fields and does not say what its value names (names: 'obs')`);
        if (!lists && entry.names !== undefined) gaps.push(`${where} says its value names an ${entry.names} array, and its choices list none`);
        if (lists && entry.names !== undefined) {
          assert.deepEqual(finds(probe('cluster')), [{ slot: entry.names, key: probe('cluster') }], where);
          named++;
        }
      } else if (entry.kind === 'variable') {
        const type = entry.types.find(each => each.endsWith('_obs'));
        assert.deepEqual(finds({ type, key: probe('score') }), [{ slot: 'obs', key: probe('score') }], where);
        if (entry.types.includes('gene_expression')) assert.deepEqual(finds({ type: 'gene_expression', key: probe('score') }), [], `${where}: a gene is no array`);
        named++;
      } else if (entry.kind === 'fields') {
        assert.deepEqual(finds([probe('score'), probe('n')]), [{ slot: 'obs', key: probe('score') }, { slot: 'obs', key: probe('n') }], where);
        assert.deepEqual(replayed([probe('cluster'), probe('n')]), [probe('group'), probe('n')], where);
        assert.deepEqual(finds([]), [], where);
        named++;
      } else if (entry.kind === 'cells') {
        assert.deepEqual(finds({ field: probe('cluster'), categories: ['a'] }), [{ slot: 'obs', key: probe('cluster') }], where);
        assert.deepEqual(finds('visible'), [], where);
        // A replay on another dataset follows the field and each of its categories ("Use instead").
        assert.deepEqual(replayed({ field: probe('cluster'), categories: ['a', 'b'] }), { field: probe('group'), categories: ['A', 'b'] }, where);
        named++;
      } else if (entry.kind === 'cell' || entry.kind === 'categories') {
        const value = entry.kind === 'cell' ? { field: probe('cluster'), category: 'a', cell: 3 } : { field: probe('cluster'), categories: ['a'] };
        assert.deepEqual(finds(value), [{ slot: 'obs', key: probe('cluster') }], where);
        assert.deepEqual(finds(null), [], where);
        assert.deepEqual(replayed(value), entry.kind === 'cell' ? { field: probe('group'), category: 'A', cell: 3 } : { field: probe('group'), categories: ['A'] }, where);
        named++;
      } else if (entry.kind === 'comparison') {
        assert.deepEqual(finds({ field: probe('cluster'), reference: 'b', test: 'a' }), [{ slot: 'obs', key: probe('cluster') }], where);
        assert.deepEqual(finds(null), [], where);
        // Each side stays what it is, whatever its category is called there.
        assert.deepEqual(replayed({ field: probe('cluster'), reference: 'b', test: 'a' }), { field: probe('group'), reference: 'b', test: 'A' }, where);
        named++;
      } else if ((entry.kind === 'latent' || entry.kind === 'graph') && entry.source !== 'reference') {
        // An array of another dataset (a reference's) names nothing of the dataset a step replays on.
        const slot = entry.kind === 'latent' ? 'obsm' : 'obsp';
        assert.deepEqual(finds(probe('array')), [{ slot, key: probe('array') }], where);
        named++;
      } else {
        assert.deepEqual(finds(record[entry.key]), [], `${where} names no array`);
      }
    }
  }
  assert.deepEqual(gaps, []);
  assert.ok(named > 0);

  // An analysis without options follows its settings: every one says what they name (`follows`), and the
  // parameter made from each is found the same way. One that says nothing would compute on columns no step names.
  for (const mode of ANALYSIS_MODES.filter(each => each.options === null)) {
    assert.ok(Array.isArray(mode.follows) && mode.follows.length > 0, `the ${mode.title} analysis has no options and says what its settings name`);
    for (const entry of mode.follows) {
      const where = `the ${mode.title} analysis, setting "${entry.key}"`;
      const definition = { params: { type: 'object', properties: { [entry.key]: followedParamSchema(entry) } } };
      const finds = value => arraysNamed(definition, { [entry.key]: value });
      if (entry.kind === 'fields') {
        assert.deepEqual(finds([probe('cluster'), probe('batch')]), [{ slot: 'obs', key: probe('cluster') }, { slot: 'obs', key: probe('batch') }], where);
        assert.deepEqual(finds([]), [], where);
      } else if (entry.kind === 'options') {
        const names = entry.schema.entries.filter(option => option.names === 'obs').map(option => option.key);
        assert.ok(names.length > 0, where);
        for (const name of names) assert.deepEqual(finds({ [name]: probe('cluster') }), [{ slot: 'obs', key: probe('cluster') }], `${where} (${name})`);
        assert.deepEqual(finds({ [names[0]]: '' }), [], where);
      } else {
        assert.equal(entry.kind, 'variable', where);
        assert.deepEqual(finds({ type: 'categorical_obs', key: probe('cluster') }), [{ slot: 'obs', key: probe('cluster') }], where);
        assert.deepEqual(finds({ type: 'gene_expression', key: probe('score') }), [], `${where}: a gene is no array`);
        assert.deepEqual(finds(null), [], where);
      }
    }
  }
});

test('a variable the dataset has not got is refused by what it was to be: a categorical field asked for as a number is there, and is no number', () => {
  const context = { ...CONTEXT, variableExists: (type, key) => type === 'continuous_obs' && key === 'n_counts' };
  const refused = variableX => CORRELATION_OPTIONS.validate({ ...CORRELATION_OPTIONS.defaults(context), variableX }, context).errors.find(error => error.startsWith('X axis'));
  assert.equal(refused({ type: 'continuous_obs', key: 'cell_type' }), 'X axis: this dataset has no numeric field "cell_type"');
  assert.equal(refused({ type: 'gene_expression', key: 'n_counts' }), 'X axis: this dataset has no gene "n_counts"');
  assert.equal(refused({ type: 'continuous_obs', key: 'n_counts' }), undefined);
});

// ---------------------------------------------------------------------------
// One cell and some categories (a root and terminal states), and `required`.
// ---------------------------------------------------------------------------

/** A planted schema of the two kinds: a root a run needs, terminal states found by the method unless named. */
const TRAJECTORY = defineOptions({
  id: 'trajectory-kinds',
  groups: [],
  options: [
    { key: 'cells', kind: 'cells', label: 'Cells', tip: 'compute-cells', group: 'essentials', default: 'all' },
    { key: 'root', kind: 'cell', label: 'Root', tip: 'compute-cells', group: 'essentials', default: null, required: true },
    { key: 'terminal', kind: 'categories', label: 'Terminal states', tip: 'compute-cells', group: 'essentials', default: null },
  ],
});

/**
 * What the open data says of a root and of terminal states: `clusters` with
 * Ductal (cells 0 to 3) and Alpha (4, 5); cell 6 has no category; cell 7 is
 * not open; the one obs name it knows is cell 1's, `AAACCTG-1`. Each call
 * answers a reason, or null.
 */
const TRAJECTORY_CONTEXT = Object.freeze({
  cellRefusal: (value, record) => {
    if (value.field !== 'clusters') return 'no-field';
    if (!['Ductal', 'Alpha'].includes(value.category)) return 'no-category';
    if (value.cell === null) return record.cells === 'visible' && value.category === 'Alpha' ? 'category-outside-scope' : null;
    if (typeof value.cell === 'string') return value.cell === 'AAACCTG-1' ? (value.category === 'Ductal' ? null : 'other-category') : 'no-such-name';
    if (value.cell === 7) return 'not-open';
    if (value.cell === 6) return 'no-category-of-cell';
    return (value.cell <= 3 ? 'Ductal' : 'Alpha') === value.category ? null : 'other-category';
  },
  categoriesRefusal: (value, record) => (value.categories.includes(record.root?.category) ? 'holds-the-root' : null),
});

test('one cell: {field, category, cell}, cell null for the earliest; one form, kept by a replay as the context answers it', () => {
  const draft = TRAJECTORY.defaults();
  assert.deepEqual(draft, { cells: 'all', root: null, terminal: null });
  // An agent leaves cell out: the earliest cell, in the one form of three keys, equal to a record that says it.
  const earliest = TRAJECTORY.normalize({ ...draft, root: { field: 'clusters', category: 'Ductal' } }, TRAJECTORY_CONTEXT);
  assert.deepEqual(Object.keys(earliest.root), ['field', 'category', 'cell']);
  assert.deepEqual(earliest.root, { field: 'clusters', category: 'Ductal', cell: null });
  assert.deepEqual(TRAJECTORY.normalize({ ...draft, root: { category: 'Ductal', cell: null, field: 'clusters' } }), earliest);
  assert.ok(sameOptionValue(TRAJECTORY.normalize(earliest).root, earliest.root));
  const picked = TRAJECTORY.normalize({ ...draft, root: { field: 'clusters', category: 'Ductal', cell: 2 } }, TRAJECTORY_CONTEXT);
  assert.equal(picked.root.cell, 2);
  assert.equal(sameOptionValue(picked.root, earliest.root), false);

  // Its shape is held without a context; with one, each fact the data refutes is the context's to say.
  for (const shape of [
    'Ductal', [], { field: 'clusters' }, { category: 'Ductal' }, { field: '', category: 'Ductal' },
    { field: 'clusters', category: 'Ductal', cell: -1 }, { field: 'clusters', category: 'Ductal', cell: 1.5 },
    { field: 'clusters', category: 'Ductal', cell: '' }, { field: 'clusters', category: 'Ductal', cell: 2, cells: [2] },
  ]) {
    assert.notEqual(TRAJECTORY.refuse('root', shape, draft), null, JSON.stringify(shape));
  }
  const refused = (root, record = draft) => {
    const reason = TRAJECTORY.refuse('root', root, { ...record, root }, TRAJECTORY_CONTEXT);
    return reason === null ? null : reason.slice(reason.indexOf(': ') + 2);
  };
  assert.equal(refused({ field: 'clusters', category: 'Ductal', cell: 1 }), null);
  // A cell named by its obs name is a cell too: the context places the name.
  assert.equal(refused({ field: 'clusters', category: 'Ductal', cell: 'AAACCTG-1' }), null);
  assert.equal(refused({ field: 'clusters', category: 'Ductal', cell: 'AAACCTG-9' }), 'no-such-name');
  assert.equal(TRAJECTORY.normalize({ ...draft, root: { field: 'clusters', category: 'Ductal', cell: 'AAACCTG-1' } }, TRAJECTORY_CONTEXT).root.cell, 'AAACCTG-1');
  assert.equal(refused({ field: 'leiden', category: 'Ductal', cell: null }), 'no-field');
  assert.equal(refused({ field: 'clusters', category: 'Beta', cell: null }), 'no-category');
  assert.equal(refused({ field: 'clusters', category: 'Ductal', cell: 7 }), 'not-open');
  assert.equal(refused({ field: 'clusters', category: 'Ductal', cell: 4 }), 'other-category');
  assert.equal(refused({ field: 'clusters', category: 'Ductal', cell: 6 }), 'no-category-of-cell');
  // The context reads the record: the cells a run is computed on.
  assert.equal(refused({ field: 'clusters', category: 'Alpha', cell: null }), null);
  assert.equal(refused({ field: 'clusters', category: 'Alpha', cell: null }, { ...draft, cells: 'visible' }), 'category-outside-scope');
  // What the context is handed is the one form, whatever form the value came in.
  const seen = [];
  TRAJECTORY.refuse('root', { field: 'clusters', category: 'Ductal' }, draft, { cellRefusal: value => { seen.push(value); return null; } });
  assert.deepEqual(seen, [{ field: 'clusters', category: 'Ductal', cell: null }]);
});

test('some categories of one field, or null for those the method finds; refused as the context says', () => {
  const draft = TRAJECTORY.defaults();
  const named = { field: 'clusters', categories: ['Alpha', 'Beta'] };
  assert.equal(TRAJECTORY.refuse('terminal', null, draft, TRAJECTORY_CONTEXT), null);
  assert.equal(TRAJECTORY.refuse('terminal', named, draft, TRAJECTORY_CONTEXT), null);
  for (const shape of ['Alpha', ['Alpha'], { field: 'clusters', categories: [] }, { field: 'clusters', categories: ['Alpha', 'Alpha'] },
    { field: 'clusters', categories: [''] }, { field: 'clusters' }, { field: 'clusters', categories: ['Alpha'], cell: 1 }]) {
    assert.notEqual(TRAJECTORY.refuse('terminal', shape, draft), null, JSON.stringify(shape));
  }
  const root = { field: 'clusters', category: 'Alpha', cell: null };
  assert.match(TRAJECTORY.refuse('terminal', named, { ...draft, root }, TRAJECTORY_CONTEXT), /holds-the-root$/);
});

test('a required option may be null in a draft and never in a record that runs; one that does not apply needs nothing', () => {
  const draft = TRAJECTORY.defaults();
  // A draft: a form being filled, the defaults themselves.
  assert.deepEqual(TRAJECTORY.validate(draft, TRAJECTORY_CONTEXT, null, { draft: true }).errors, []);
  assert.deepEqual(TRAJECTORY.normalize(draft, undefined, null, { draft: true }), draft);
  assert.equal(TRAJECTORY.refuse('root', null, draft, TRAJECTORY_CONTEXT, { draft: true }), null);
  // A record that runs: refused, by its option alone, with or without a context.
  for (const context of [undefined, TRAJECTORY_CONTEXT]) {
    const { valid, errors } = TRAJECTORY.validate(draft, context);
    assert.equal(valid, false);
    assert.equal(errors.length, 1);
    assert.ok(errors[0].startsWith('Root '), errors[0]);
  }
  assert.throws(() => TRAJECTORY.normalize(draft), TypeError);
  assert.notEqual(TRAJECTORY.refuse('root', null, draft), null);
  // A null that is a choice is no missing value: terminal states left to the method run.
  assert.deepEqual(TRAJECTORY.validate({ ...draft, root: { field: 'clusters', category: 'Ductal', cell: null } }, TRAJECTORY_CONTEXT).errors, []);
  // An option that does not apply (its `when`) is needed by nothing.
  const conditional = defineOptions({
    id: 'conditional-root', groups: [],
    options: [
      { key: 'rooted', kind: 'boolean', label: 'Rooted', tip: 'compute-cells', group: 'essentials', default: false },
      { key: 'root', kind: 'cell', label: 'Root', tip: 'compute-cells', group: 'essentials', default: null, required: true, when: record => record.rooted },
    ],
  });
  assert.deepEqual(conditional.validate({ rooted: false, root: null }, {}).errors, []);
  assert.equal(conditional.validate({ rooted: true, root: null }, {}).valid, false);
  // Only an option whose null means nothing chosen, defaulting to it, is required.
  const declare = entry => defineOptions({ id: 'x', groups: [], options: [{ key: 'k', label: 'K', tip: 'compute-cells', group: 'essentials', ...entry }] });
  assert.doesNotThrow(() => declare({ kind: 'variable', types: ['continuous_obs'], default: null, required: true }));
  assert.throws(() => declare({ kind: 'cell', default: null, required: 'yes' }), { code: 'option-required' });
  assert.throws(() => declare({ kind: 'cell', default: { field: 'clusters', category: 'Ductal', cell: null }, required: true }), { code: 'option-required' });
  for (const kind of ['latent', 'graph', 'labeling', 'result']) {
    // A labeling's null is a choice by what its Automatic reads, which a required one does not have.
    const code = kind === 'labeling' ? 'option-automatic-labeling' : 'option-required';
    assert.throws(() => declare({ kind, default: null, required: true, ...(kind === 'labeling' ? { automatic: 'none' } : {}) }), { code }, `${kind}: its null is a choice`);
  }
  // Categories a person must name (a condition and the two compared): null is none named yet, refused in a record that
  // runs, said as not chosen; ones a method may find for itself keep their null a choice.
  const compared = declare({ kind: 'categories', default: null, required: true });
  assert.equal(compared.validate({ k: null }, undefined, null, { draft: true }).valid, true);
  assert.match(compared.validate({ k: null }).errors[0], /^K is needed: a categorical field and its categories/);
  assert.deepEqual(compared.validate({ k: { field: 'sex', categories: ['F', 'M'] } }).errors, []);
  assert.equal(describeValue(compared.entry('k'), null), 'Not chosen');
  assert.equal(describeValue(declare({ kind: 'categories', default: null, defaultText: 'Found automatically' }).entry('k'), null), 'Found automatically');
  // Categories found by their names (a screen's control): Automatic is the control's alone, and stands where null is a
  // choice.
  const control = declare({ kind: 'categories', automatic: 'control', default: null });
  assert.deepEqual(control.validate({ k: null }).errors, []);
  assert.equal(describeValue(control.entry('k'), null), 'Found automatically');
  assert.throws(() => declare({ kind: 'categories', automatic: 'sample', default: null }), { code: 'option-automatic-categories' });
  assert.throws(() => declare({ kind: 'categories', automatic: 'control', default: null, required: true }), { code: 'option-automatic-categories' });
  // Two categories compared, each under what it is: no list has an order to say it by.
  const pair = declare({ kind: 'comparison', default: null, required: true });
  assert.match(pair.validate({ k: null }).errors[0], /^K is needed: a categorical field and two of its categories, the reference and the test/);
  assert.deepEqual(pair.normalize({ k: { test: 'after', field: 'time', reference: 'before' } }), { k: { field: 'time', reference: 'before', test: 'after' } });
  for (const k of [{ field: 'time', reference: 'before', test: 'before' }, { field: 'time', reference: 'before' }, { field: 'time', categories: ['before', 'after'] }]) {
    assert.match(pair.validate({ k }).errors[0], /^K must be \{ field, reference, test \}/);
  }
  assert.equal(describeValue(pair.entry('k'), null), 'Not chosen');
  assert.equal(describeValue(pair.entry('k'), { field: 'time', reference: 'before', test: 'after' }), 'after against before (time)');
  // Fields a person must name (the batches a correction reads), one or more: as a labeling they must name, null is none
  // chosen yet, and no Automatic stands for it.
  const batches = declare({ kind: 'labelings', label: 'Batch fields', default: null, required: true });
  assert.equal(batches.validate({ k: null }, undefined, null, { draft: true }).valid, true);
  assert.deepEqual(batches.validate({ k: null }).errors, ['Batch fields are needed: one categorical field or more']);
  for (const k of [['donor'], ['donor', 'tech']]) assert.deepEqual(batches.validate({ k }).errors, []);
  assert.equal(describeValue(batches.entry('k'), null), 'Not chosen');
  assert.doesNotMatch(optionValuesWords(batches.entry('k')), /null/);
  assert.match(optionValuesWords(declare({ kind: 'labelings', automatic: 'cluster', default: null }).entry('k'), { none: 'null' }), /null/);
  assert.throws(() => declare({ kind: 'labelings', automatic: 'sample', default: null, required: true }), { code: 'option-automatic-labeling' });
});

test('a cell and categories in words: each form its own, never a raw value', () => {
  const root = TRAJECTORY.entry('root');
  const terminal = TRAJECTORY.entry('terminal');
  const words = [
    describeValue(root, null),
    describeValue(root, { field: 'clusters', category: 'Ductal', cell: null }),
    describeValue(root, { field: 'clusters', category: 'Ductal', cell: 1834 }),
    describeValue(root, { field: 'clusters', category: 'Ductal', cell: 'AAACCTG-1' }),
    describeValue(terminal, null),
    describeValue(terminal, { field: 'clusters', categories: ['Alpha', 'Beta'] }),
  ];
  assert.ok(words.every(text => typeof text === 'string' && text.length > 0 && text.trim() === text), JSON.stringify(words));
  assert.equal(new Set(words).size, words.length);
  assert.ok(!words.some(text => text.includes('[object') || text.includes('1834')), 'the position is never said as a number a person reads');
  assert.equal(TRAJECTORY.describeDefault('root'), describeValue(root, null));
  assert.equal(TRAJECTORY.describeDefault('terminal'), describeValue(terminal, null));
});

test('the action parameters of a cell and of categories: what a replay maps, and the one cell it leaves out elsewhere', () => {
  const definition = {
    params: { type: 'object', additionalProperties: false, properties: Object.fromEntries(TRAJECTORY.entries.map(entry => [entry.key, optionParamSchema(entry)])) },
  };
  assertActionSchema(definition.params);
  const params = { root: { field: 'clusters', category: 'Ductal', cell: 12 }, terminal: { field: 'cell_type', categories: ['Alpha', 'Beta'] } };
  assert.equal(schemaProblem(definition.params, params), null);
  assert.equal(schemaProblem(definition.params, { root: { field: 'clusters', category: 'Ductal' } }), null, 'cell may be left out');
  assert.equal(schemaProblem(definition.params, { root: { field: 'clusters', category: 'Ductal', cell: 'AAACCTG-1' } }), null, 'or named by its obs name');
  assert.notEqual(schemaProblem(definition.params, { root: { field: 'clusters', category: 'Ductal', cell: '' } }), null);
  assert.equal(schemaProblem(definition.params, { root: null, terminal: null }), null);
  assert.notEqual(schemaProblem(definition.params, { root: { field: 'clusters', category: 'Ductal', cell: -1 } }), null);
  assert.notEqual(schemaProblem(definition.params, { terminal: { field: 'clusters', categories: [] } }), null);
  // Each names its field (the step reads it), and a replay maps the field and each category beside it.
  assert.deepEqual(arraysNamed(definition, params), [{ slot: 'obs', key: 'clusters' }, { slot: 'obs', key: 'cell_type' }]);
  const mapped = namesMapped(definition, params, {
    mapArray: (slot, key) => ({ clusters: 'leiden', cell_type: 'annotation' })[key] ?? null,
    mapGene: () => null,
    mapCategory: (field, label) => `${field}:${label}`,
  });
  assert.deepEqual(mapped, { root: { field: 'leiden', category: 'clusters:Ductal', cell: 12 }, terminal: { field: 'annotation', categories: ['cell_type:Alpha', 'cell_type:Beta'] } });
});

test('a dataset is named as Open names one and refused as the context says; an option of the reference\'s arrays is held to the reference\'s context, not the open dataset\'s', () => {
  const schema = defineOptions({
    id: 'reference-kinds',
    groups: [],
    options: [
      { key: 'reference', kind: 'dataset', label: 'Reference', tip: 'compute-cells', group: 'essentials', default: null, required: true },
      { key: 'labels', kind: 'labeling', source: 'reference', required: true, label: 'Reference labels', tip: 'compute-cells', group: 'essentials', default: null },
      { key: 'groups', kind: 'labeling', automatic: 'none', label: 'Groups', tip: 'compute-cells', group: 'essentials', default: null },
    ],
  });
  const context = {
    datasetRefusal: name => (name === 'pancreas' ? null : 'no-such-dataset'),
    labelingRefusal: key => (key === 'leiden' ? null : 'not-of-the-open-dataset'),
    reference: { labelingRefusal: key => (key === 'cell_type' ? null : 'not-of-the-reference') },
  };
  const record = { reference: 'pancreas', labels: 'cell_type', groups: 'leiden' };
  assert.deepEqual(schema.validate(record, context).errors, []);
  assert.match(schema.validate({ ...record, reference: null }, context).errors[0], /^Reference is needed/);
  for (const name of ['', ' pancreas', 3, ['pancreas']]) assert.notEqual(schema.refuse('reference', name, record), null, JSON.stringify(name));
  assert.match(schema.refuse('reference', 'lung', record, context), /no-such-dataset$/);
  // Each option is held to its own dataset's arrays.
  assert.match(schema.refuse('labels', 'leiden', record, context), /not-of-the-reference$/);
  assert.match(schema.refuse('groups', 'cell_type', record, context), /not-of-the-open-dataset$/);
  // Before a reference is open there is nothing to hold its arrays to.
  assert.equal(schema.refuse('labels', 'anything', record, { ...context, reference: undefined }), null);
  assert.equal(describeValue(schema.entry('reference'), null), 'Not chosen');
  assert.equal(describeValue(schema.entry('reference'), 'pancreas'), 'pancreas');
  // Only the kinds of an array say whose they are; the reference's dataset is chosen by its name alone.
  const declare = entry => defineOptions({ id: 'x', groups: [], options: [{ key: 'k', label: 'K', tip: 'compute-cells', group: 'essentials', default: null, ...entry }] });
  assert.throws(() => declare({ kind: 'dataset', source: 'reference' }), { code: 'option-source' });
  assert.throws(() => declare({ kind: 'labeling', automatic: 'none', source: 'open' }), { code: 'option-source' });
});

// ---------------------------------------------------------------------------
// A labeling's explicit none, and a labeling a person must name.
// ---------------------------------------------------------------------------

/** A labeling a person must name, one sample among its values; one left to the sample field, with none of its own. */
const SAMPLES = defineOptions({
  id: 'samples-kinds',
  groups: [],
  options: [
    {
      key: 'batch_key', kind: 'labeling', required: true, label: 'Sample field', tip: 'compute-cells', group: 'essentials', default: null,
      explicitNone: { label: 'One sample', means: 'the cells are one sample' },
    },
    { key: 'groupby', kind: 'labeling', automatic: 'sample', label: 'Groups', tip: 'compute-cells', group: 'essentials', default: null },
  ],
});

test('a labeling\'s explicit none is false, a value of its own: chosen apart from null, which a required labeling refuses to run', () => {
  const draft = SAMPLES.defaults();
  assert.deepEqual(draft, { batch_key: null, groupby: null });
  const context = { labelingRefusal: key => (key === 'sample_ID' ? null : `there is no obs field "${key}"`) };
  // A draft holds null; a record that runs names a field or says one sample, never null.
  assert.deepEqual(SAMPLES.validate(draft, context, null, { draft: true }).errors, []);
  const needed = SAMPLES.validate(draft, context).errors;
  assert.equal(needed.length, 1);
  // The refusal is its option's, and says the explicit none is a choice beside a field.
  const offersNone = reason => reason.startsWith('Sample field ') && reason.includes('one sample');
  assert.ok(offersNone(needed[0]), needed[0]);
  for (const value of [false, 'sample_ID']) assert.deepEqual(SAMPLES.normalize({ ...draft, batch_key: value }, context).batch_key, value);
  // A field is held to the data as any labeling is: refused as the data refuses it, naming the option.
  const absent = SAMPLES.refuse('batch_key', 'cell_type', draft, context);
  assert.ok(absent !== null && absent.includes(context.labelingRefusal('cell_type')) && absent.includes(SAMPLES.entry('batch_key').label), absent);
  for (const value of [true, '', 0]) {
    const reason = SAMPLES.refuse('batch_key', value, draft, context);
    assert.ok(reason !== null && offersNone(reason) && !reason.includes('Automatic'), `${JSON.stringify(value)}: ${reason}`);
  }
  // A labeling with no explicit none takes no false; Automatic is its null.
  const automaticOnly = SAMPLES.refuse('groupby', false, draft, context);
  assert.ok(automaticOnly !== null && automaticOnly.includes('Automatic') && !automaticOnly.includes('false'), automaticOnly);
  assert.equal(SAMPLES.refuse('groupby', null, draft, context), null);
  assert.equal(sameOptionValue(false, null), false, 'one sample is no default a form holds');

  // Said in words: false by its own label, a required labeling's null apart from Automatic, never a raw value; and the
  // values an agent reads say false where it is one, and null only where null runs.
  const batch = SAMPLES.entry('batch_key');
  const groupby = SAMPLES.entry('groupby');
  const words = [describeValue(batch, false), describeValue(batch, null), describeValue(groupby, null)];
  assert.equal(words[0], batch.explicitNone.label);
  assert.equal(new Set(words).size, words.length, JSON.stringify(words));
  assert.ok(words.every(text => typeof text === 'string' && text !== 'false' && text !== 'null'), JSON.stringify(words));
  assert.equal(describeValue(batch, 'sample_ID'), 'sample_ID');
  assert.equal(SAMPLES.describeDefault('batch_key'), describeValue(batch, null));
  const takes = optionValuesWords(batch, { none: 'null' });
  assert.ok(takes.includes('false') && takes.includes(batch.explicitNone.label) && !takes.includes('null'), takes);
  assert.ok(optionValuesWords(groupby, { none: 'null' }).endsWith('null'));

  // Declared only where it means something: on a labeling, in words, where null does not already read none; a
  // labeling a person must name has no Automatic.
  const declare = entry => defineOptions({ id: 'x', groups: [], options: [{ key: 'k', label: 'K', tip: 'compute-cells', group: 'essentials', default: null, ...entry }] });
  const none = { label: 'One sample', means: 'the cells are one sample' };
  assert.doesNotThrow(() => declare({ kind: 'labeling', required: true }));
  assert.doesNotThrow(() => declare({ kind: 'labeling', automatic: 'cluster', explicitNone: none }));
  assert.throws(() => declare({ kind: 'labeling', required: true, automatic: 'sample' }), { code: 'option-automatic-labeling' });
  assert.throws(() => declare({ kind: 'labeling' }), { code: 'option-automatic-labeling' });
  assert.throws(() => declare({ kind: 'labeling', automatic: 'none', explicitNone: none }), { code: 'option-explicit-none-automatic' });
  // What the names of a tissue's sections are counted within is said of the option that reads the sections.
  const sections = (within, of = 'section') => defineOptions({
    id: 'x', groups: [],
    options: [['s', of], ['w', { withinSectionsOf: within }]].map(([key, automatic]) => ({ key, kind: 'labeling', label: key.toUpperCase(), tip: 'compute-cells', group: 'essentials', default: null, automatic })),
  });
  assert.doesNotThrow(() => sections('s'));
  assert.throws(() => sections('missing'), { code: 'option-within-sections-missing' });
  assert.throws(() => sections('s', 'sample'), { code: 'option-within-sections-missing' });
  assert.throws(() => sections('w'), { code: 'option-automatic-labeling' }, 'itself');
  assert.throws(() => declare({ kind: 'pseudotime', explicitNone: none }), { code: 'option-explicit-none' });
  for (const odd of [{ label: 'one sample', means: 'the cells' }, { label: 'One sample' }, { label: 'One sample', means: '' }, { ...none, value: false }, 'One sample']) {
    assert.throws(() => declare({ kind: 'labeling', required: true, explicitNone: odd }), { code: 'option-explicit-none' }, JSON.stringify(odd));
  }
  assert.throws(() => declare({ kind: 'genes', automatic: 'sample' }), { code: 'option-automatic-kind' });
  // A matrix says what its null reads: the counts (left out) or the mapped matrix.
  assert.doesNotThrow(() => declare({ kind: 'expression', automatic: 'mapped' }));
  assert.throws(() => declare({ kind: 'expression', automatic: 'sample' }), { code: 'option-automatic-matrix' });
});

test('an embedding may be none in so many words and left to the other dimension of another: false apart from null, said and taken as such', () => {
  const declare = (extra, other = {}) => defineOptions({
    id: 'x', groups: [], options: [
      { key: 'basis', kind: 'embedding', label: 'Layout', tip: 'compute-cells', group: 'essentials', default: null, ...other },
      { key: 'basis2', kind: 'embedding', label: 'Second layout', tip: 'compute-cells', group: 'essentials', default: false, ...extra },
    ],
  });
  const none = { label: 'None', means: 'the first layout alone' };
  const schema = declare({ explicitNone: none, automatic: { otherDimensionOf: 'basis' } });
  const context = { embeddingRefusal: key => (key === 'X_umap_3d' ? null : `there is no embedding "${key}"`) };
  const defaults = schema.defaults();
  assert.deepEqual(defaults, { basis: null, basis2: false });
  // None, Automatic (the other dimension) and a key are each a value a record that runs holds; any other is refused.
  for (const value of [false, null, 'X_umap_3d']) assert.equal(schema.refuse('basis2', value, defaults, context), null, JSON.stringify(value));
  const absent = schema.refuse('basis2', 'X_tsne', defaults, context);
  assert.ok(absent !== null && absent.includes(context.embeddingRefusal('X_tsne')) && absent.includes(schema.entry('basis2').label), absent);
  for (const value of [true, '', 0]) {
    const reason = schema.refuse('basis2', value, defaults, context);
    assert.ok(reason !== null && reason.includes('the first layout alone') && reason.includes('Automatic'), `${JSON.stringify(value)}: ${reason}`);
  }
  // An embedding with no explicit none takes no false.
  assert.ok(schema.refuse('basis', false, defaults, context) !== null);
  // In words: none by its label, apart from Automatic, the docs and an agent told false is a value.
  const entry = schema.entry('basis2');
  assert.deepEqual([describeValue(entry, false), describeValue(entry, null), describeValue(entry, 'X_umap_3d')], ['None', 'Automatic', 'X_umap_3d']);
  assert.equal(schema.describeDefault('basis2'), 'None');
  const takes = optionValuesWords(entry, { code: text => `\`${text}\``, none: 'null' });
  assert.ok(takes.includes('`false` (None: the first layout alone)') && takes.endsWith('null'), takes);
  // Its action parameter takes false beside a key and null, the key an obsm array a replay maps.
  const parameter = optionParamSchema(entry);
  assert.deepEqual(parameter.oneOf, [{ type: 'boolean', const: false }, { type: ['string', 'null'], minLength: 1, 'x-array': 'obsm' }]);
  assert.deepEqual(optionParamSchema(schema.entry('basis')).type, ['string', 'null']);
  const definition = { params: { type: 'object', additionalProperties: false, properties: { basis2: parameter } } };
  assertActionSchema(definition.params);
  assert.deepEqual(arraysNamed(definition, { basis2: 'X_umap_3d' }), [{ slot: 'obsm', key: 'X_umap_3d' }]);
  assert.deepEqual(arraysNamed(definition, { basis2: false }), []);
  const replayed = value => mapParams(definition, { basis2: value }, { fields: [], categories: [], genes: [], arrays: [{ slot: 'obsm', from: 'X_umap_3d', to: 'X_umap_3d_2' }] }).basis2;
  assert.deepEqual([replayed('X_umap_3d'), replayed(false), replayed(null)], ['X_umap_3d_2', false, null]);
  // A latent space to compare with may be none the same way; one that is always read, and a graph, may not.
  const latent = { kind: 'latent', key: 'compare_to', label: 'Compare with', tip: 'compute-cells', group: 'essentials', default: null };
  const spaces = defineOptions({ id: 'x', groups: [], options: [{ ...latent, explicitNone: none }, { ...latent, key: 'use_rep', label: 'Latent space' }] });
  const holds = { latentRefusal: key => (key === 'X_pca' ? null : `there is no latent space "${key}"`) };
  for (const value of [false, null, 'X_pca']) assert.equal(spaces.refuse('compare_to', value, spaces.defaults(), holds), null, JSON.stringify(value));
  assert.match(spaces.refuse('compare_to', 'X_gone', spaces.defaults(), holds), /Compare with: there is no latent space "X_gone"/);
  assert.match(spaces.refuse('compare_to', 3, spaces.defaults(), holds), /a latent space \(an obsm key\).*the first layout alone.*Automatic/);
  assert.match(spaces.refuse('use_rep', false, spaces.defaults(), holds), /a latent space \(an obsm key\)/);
  const compare = spaces.entry('compare_to');
  assert.deepEqual([describeValue(compare, false), describeValue(compare, null), describeValue(compare, 'X_pca')], ['None', 'Automatic', 'X_pca']);
  assert.deepEqual(optionParamSchema(compare).oneOf, [{ type: 'boolean', const: false }, { type: ['string', 'null'], minLength: 1, 'x-array': 'obsm' }]);
  assert.ok(optionValuesWords(compare, { none: 'null' }).includes('false (None: the first layout alone)'), optionValuesWords(compare, { none: 'null' }));
  assert.throws(() => defineOptions({ id: 'x', groups: [], options: [{ ...latent, kind: 'graph', explicitNone: none }] }), { code: 'option-explicit-none' });
  // Declared only as it means something: the other dimension of another embedding option, never of itself.
  assert.doesNotThrow(() => declare({ automatic: { otherDimensionOf: 'basis' } }, {}));
  assert.doesNotThrow(() => declare({ automatic: { beforeSections: true } }, {}));
  assert.doesNotThrow(() => declare({ automatic: { tissue: true } }, {}));
  for (const odd of [{ tissue: false }, { tissue: true, beforeSections: true }, { otherDimensionOf: 'basis2' }, { otherDimensionOf: 3 }, { otherDimensionOf: 'basis', also: 1 }, 'basis', {}, { beforeSections: false }, { beforeSections: true, otherDimensionOf: 'basis' }]) {
    assert.throws(() => declare({ automatic: odd }), { code: 'option-automatic-embedding' }, JSON.stringify(odd));
  }
  assert.throws(() => declare({ automatic: { otherDimensionOf: 'missing' } }), { code: 'option-other-dimension-missing' });
  assert.throws(() => declare({ automatic: { otherDimensionOf: 'basis' } }, { kind: 'latent' }), { code: 'option-other-dimension-missing' });
});

test('the order of a labeling\'s categories: those that come first, of that labeling\'s field; null, what its legend lists; a replay maps the names', () => {
  const labeling = { key: 'section_key', kind: 'labeling', automatic: 'none', label: 'Section', tip: 'compute-cells', group: 'essentials', default: null };
  const order = { key: 'section_order', kind: 'order', orderOf: 'section_key', label: 'Order', tip: 'compute-cells', group: 'essentials', default: null, defaultText: 'As the legend lists them' };
  const declare = (more = {}) => defineOptions({ id: 'x', groups: [], options: [labeling, { ...order, ...more }] });
  const options = declare();
  const record = { ...options.defaults(), section_key: 'slice' };
  const first = (...categories) => ({ field: 'slice', categories });
  for (const value of [null, first(), first('two'), first('two', 'one')]) assert.equal(options.refuse('section_order', value, record), null, JSON.stringify(value));
  for (const value of ['two', ['two'], first('two', 'two'), first(''), { field: 'slice' }]) assert.match(options.refuse('section_order', value, record), /^Order must be \{ field, categories \}/, JSON.stringify(value));
  assert.match(options.refuse('section_order', { field: 'donor', categories: ['a'] }, record), /"donor", which is not the field it is of$/);
  const entry = options.entry('section_order');
  assert.deepEqual([null, first(), first('two')].map(value => describeValue(entry, value)), ['As the legend lists them', 'As the dataset stores them', 'two, then the others as the dataset stores them']);
  // Of a labeling option of the same schema, with what null means said.
  for (const [more, code] of [[{ orderOf: undefined }, 'option-order-of'], [{ defaultText: undefined }, 'option-order-of'], [{ default: first() }, 'option-order-of'], [{ orderOf: 'missing' }, 'option-order-of-missing'], [{ orderOf: 'section_order' }, 'option-order-of-missing']]) {
    assert.throws(() => declare(more), { code }, JSON.stringify(more));
  }
  const definition = { params: { type: 'object', additionalProperties: false, properties: Object.fromEntries(options.entries.map(each => [each.key, optionParamSchema(each)])) } };
  assertActionSchema(definition.params);
  for (const value of [null, first(), first('two')]) assert.equal(schemaProblem(definition.params, { section_order: value }), null, JSON.stringify(value));
  assert.deepEqual(namesMapped(definition, { section_key: 'slice', section_order: first('two') }, { mapArray: () => 'section', mapGene: () => null, mapCategory: (field, label) => `${field}:${label}` }),
    { section_key: 'section', section_order: { field: 'section', categories: ['slice:two'] } });
});

test('a choice there is not is refused with the ones there are, as data for an agent and plainly for a person', () => {
  const schema = defineOptions({
    id: 'x', groups: [], options: [
      { key: 'field', kind: 'select', names: 'obs', label: 'Cell types', tip: 'compute-cells', group: 'essentials', default: '', choices: context => [{ value: '', label: 'None' }, ...(context?.fields ?? []).map(value => ({ value, label: value }))] },
    ],
  });
  const context = { fields: ['donor', 'cell_type'] };
  assert.equal(schema.refuse('field', 'cell_type', {}, context), null);
  const plain = 'Cell types has no choice "NK cell"; its choices are "donor" and "cell_type"';
  assert.equal(schema.refuse('field', 'NK cell', {}, context), plain);
  assert.deepEqual(schema.validate({ field: 'NK cell' }, context), { valid: false, errors: [plain] });
  assert.throws(() => schema.normalize({ field: 'NK cell' }, context), error => error.code === 'options-refused' && error.message === plain
    && error.marked === `Cell types has no choice ${quoteName('NK cell')}; its choices are ${quoteName('donor')} and ${quoteName('cell_type')}`);
});

test('a gene-sets option of one set holds one {name, genes}, a person names it before it runs, and says it by its name and size', () => {
  const declare = entry => defineOptions({ id: 'x', groups: [], options: [{ key: 'k', label: 'Gene list', tip: 'compute-cells', group: 'essentials', kind: 'gene-sets', ...entry }] });
  const one = declare({ single: true, required: true, default: null });
  const set = { name: 'T cells', genes: ['CD3E', 'CD8A'] };
  assert.equal(one.refuse('k', set, {}), null);
  // Nothing chosen, or a set with no gene yet: a draft holds it, a run is refused naming what it needs.
  for (const unchosen of [null, { name: 'T cells', genes: [] }]) {
    const needed = one.refuse('k', unchosen, {});
    assert.ok(needed !== null && needed.includes(one.entry('k').label), needed);
    assert.equal(one.refuse('k', unchosen, {}, undefined, { draft: true }), null);
  }
  for (const odd of [[set], { name: '', genes: ['A'] }, { name: 'A', genes: [''] }, { ...set, extra: 1 }, 'CD3E']) {
    assert.match(one.refuse('k', odd, {}), /must be one gene set \{ name, genes \}/, JSON.stringify(odd));
  }
  assert.equal(describeValue(one.entry('k'), set), 'T cells (2 genes)');
  assert.equal(describeValue(one.entry('k'), null), 'None');
  // A default is a value of its kind; only one set can be required, and a list keeps its rules.
  assert.doesNotThrow(() => declare({ single: true, default: set }));
  assert.throws(() => declare({ single: true, default: [set] }), { code: 'option-gene-sets-default' });
  assert.throws(() => declare({ required: true, default: [] }), { code: 'option-required' });
  assert.throws(() => declare({ kind: 'text', single: true, default: '' }), { code: 'option-single' });
  // Left to Automatic, one set the option names reads it: said by its name and size, a run of it needs nothing chosen.
  const tirosh = { name: 'S phase', genes: ['MCM5', 'PCNA'] };
  const automatic = declare({ single: true, default: null, automatic: tirosh });
  assert.equal(automatic.refuse('k', null, {}), null);
  assert.equal(describeValue(automatic.entry('k'), null), 'S phase (2 genes)');
  // Its values in words offer nothing (Automatic's set) beside one set; a set a person must name offers no nothing.
  const NOTHING = '<nothing>';
  assert.ok(optionValuesWords(automatic.entry('k'), { none: NOTHING }).endsWith(NOTHING));
  assert.ok(!optionValuesWords(one.entry('k'), { none: NOTHING }).includes(NOTHING));
  for (const odd of [{ single: true, default: null, automatic: { name: 'S', genes: [] } }, { single: true, default: tirosh, automatic: tirosh }, { default: [], automatic: tirosh }]) {
    assert.throws(() => declare(odd), { code: 'option-automatic-gene-set' }, JSON.stringify(odd));
  }
  const list = declare({ default: [] });
  assert.equal(list.refuse('k', [set, { ...set, name: 'B' }], {}), null);
  assert.match(list.refuse('k', set, {}), /must be a list of gene sets/);
});

test('an option of a library file holds its full name; an action may name it by id, by version, as an opened file or as sets of its own', () => {
  const declare = entry => defineOptions({ id: 'x', groups: [], options: [{ key: 'k', label: 'Gene sets', tip: 'compute-cells', group: 'essentials', kind: 'library', accepts: 'gene-sets', required: true, default: null, ...entry }] });
  const sets = declare({});
  const entry = { entry: 'reactome-human', version: '96', sha256: 'a'.repeat(64) };
  const own = { file: 'mine.gmt', sha256: 'b'.repeat(64) };
  for (const value of [entry, own]) assert.equal(sets.refuse('k', value, {}), null);
  assert.match(sets.refuse('k', null, {}), /Gene sets/);
  assert.equal(sets.refuse('k', null, {}, undefined, { draft: true }), null);
  // A record never holds a short name: the version it would mean changes with the library.
  for (const short of ['reactome-human', { entry: 'reactome-human' }, { entry: 'reactome-human', version: '96' }, { file: 'mine.gmt' }, { ...own, extra: 1 }]) {
    assert.match(sets.refuse('k', short, {}), /by its full name/, JSON.stringify(short));
  }
  assert.equal(describeValue(sets.entry('k'), entry), 'reactome-human 96');
  assert.equal(describeValue(sets.entry('k'), own), 'mine.gmt');
  assert.ok(sameOptionValue(entry, { ...entry }));

  const schema = optionParamSchema(sets.entry('k'));
  assertActionSchema({ type: 'object', additionalProperties: false, properties: { k: schema } });
  const given = { name: 'My sets', sets: [{ name: 'T cells', genes: ['CD3E'] }] };
  for (const value of [entry, own, null, 'reactome-human', { entry: 'reactome-human' }, { entry: 'reactome-human', version: '96' }, given]) {
    assert.equal(schemaProblem(schema, value), null, JSON.stringify(value));
  }
  for (const value of ['', 4, {}, { version: '96' }, { file: 'mine.gmt' }, { name: 'My sets', sets: [] }, { name: 'My sets', edges: [] }]) assert.notEqual(schemaProblem(schema, value), null, JSON.stringify(value));
  // One's own contents are of the option's kind.
  const network = optionParamSchema(declare({ accepts: 'network' }).entry('k'));
  assert.equal(schemaProblem(network, { name: 'Mine', edges: [{ source: 'MYC', target: 'CD3E', weight: 1 }] }), null);
  assert.notEqual(schemaProblem(network, given), null);

  assert.throws(() => declare({ accepts: 'recipes' }), { code: 'option-accepts' });
  assert.throws(() => declare({ kind: 'text', required: undefined, default: '' }), { code: 'option-accepts' });
  assert.throws(() => declare({ default: entry }), { code: 'option-library-default' });
  // What null reads by the data's organism, on an option a person need not choose: the record keeps null.
  const automatic = { human: 'hallmark-human', mouse: 'hallmark-mouse' };
  const found = declare({ required: undefined, automatic });
  assert.equal(found.refuse('k', null, {}), null);
  assert.match(optionValuesWords(found.entry('k'), { none: 'null' }), /null \(hallmark-human, or hallmark-mouse for mouse data\)$/);
  for (const odd of [{ automatic }, { required: undefined, automatic: { human: 'hallmark-human' } }, { required: undefined, automatic: { ...automatic, mouse: 'Hallmark, mouse' } }]) {
    assert.throws(() => declare(odd), { code: 'option-automatic-library' }, JSON.stringify(odd));
  }
});

test('the action parameter of a labeling with an explicit none takes false beside a field and null; a replay maps the field and leaves false', () => {
  const definition = {
    params: { type: 'object', additionalProperties: false, properties: Object.fromEntries(SAMPLES.entries.map(entry => [entry.key, optionParamSchema(entry)])) },
  };
  assertActionSchema(definition.params);
  for (const value of [false, 'sample_ID', null]) assert.equal(schemaProblem(definition.params, { batch_key: value }), null, JSON.stringify(value));
  for (const value of [true, '']) assert.notEqual(schemaProblem(definition.params, { batch_key: value }), null, JSON.stringify(value));
  assert.notEqual(schemaProblem(definition.params, { groupby: false }), null, 'a labeling with no explicit none takes no false');
  assert.deepEqual(arraysNamed(definition, { batch_key: 'sample_ID', groupby: 'cell_type' }), [{ slot: 'obs', key: 'sample_ID' }, { slot: 'obs', key: 'cell_type' }]);
  assert.deepEqual(arraysNamed(definition, { batch_key: false }), []);
  const replayed = value => mapParams(definition, { batch_key: value }, { fields: [{ from: 'sample_ID', to: 'donor' }], categories: [], genes: [], arrays: [] }).batch_key;
  assert.equal(replayed('sample_ID'), 'donor');
  assert.equal(replayed(false), false);
  // A labeling with none keeps its parameter as it was.
  assert.deepEqual(optionParamSchema(SAMPLES.entry('groupby'), { labelled: false }), { type: ['string', 'null'], minLength: 1, 'x-array': 'obs' });

  // Every recipe check of a method walks it: a method's grid holds its explicit none, and a required labeling named.
  const example = defineExample(EXAMPLE_SPEC);
  assert.ok(parameterGrid(example).some(params => params.groupby === false));
  assert.equal(schemaProblem(optionParamSchema(example.options.entry('groupby')), false), null);
});

test('composition orders its cell types by their change only where a test can say one', () => {
  const context = {};
  const record = { ...compositionOptions.defaults(context), samples: 'donor', condition: 'disease' };
  assert.equal(compositionOptions.refuse('order', 'change', record, context), null);
  for (const without of [{ samples: '' }, { condition: '' }]) {
    assert.match(compositionOptions.refuse('order', 'change', { ...record, ...without }, context), /needs samples and a condition/);
  }
});
