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
 *   `info-tips-contract.test.mjs` checks the tip links).
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { INFO_TIPS } from '../assets/js/app/ui/components/info-tips.js';
import { choicesOf, defineOptions, describeValue, isSentenceCase, sameOptionValue } from '../assets/js/app/analysis/options/option-schema.js';
import { assertActionSchema, schemaProblem } from '../assets/js/app/actions/schema.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { followedParamSchema, optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { arraysNamed, namesMapped } from '../assets/js/app/actions/param-names.js';
import { mapParams } from '../assets/js/app/history/replay.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { defineMethod } from '../assets/js/app/compute/methods/define-method.js';
import { EXAMPLE_TRAJECTORY_SPEC } from './helpers/compute-example-method.mjs';
import { MARKER_OPTIONS } from '../assets/js/app/analysis/options/marker-options.js';
import { DE_OPTIONS } from '../assets/js/app/analysis/options/de-options.js';
import { SIGNATURE_OPTIONS } from '../assets/js/app/analysis/options/signature-options.js';
import { CORRELATION_OPTIONS } from '../assets/js/app/analysis/options/correlation-options.js';
import { dotplotOptions } from '../assets/js/app/analysis/options/dotplot-options.js';
import { compositionOptions } from '../assets/js/app/analysis/options/composition-options.js';

const SCHEMAS = [
  MARKER_OPTIONS,
  DE_OPTIONS,
  SIGNATURE_OPTIONS,
  CORRELATION_OPTIONS,
  dotplotOptions,
  compositionOptions,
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
    ['genesPanel', 'differential', 'signature', 'correlation', 'dotplot', 'composition'],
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
    assert.deepEqual(schema.validate(defaults).errors, [], 'a record is valid without a context too');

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
    colorField: null,
  };
  const fromData = value => typeof value === 'string' && value.startsWith('probe_');
  const gaps = [];
  const owners = [
    ...ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => ({ of: `the ${mode.title} analysis`, options: mode.options })),
    ...METHODS.map(method => ({ of: `the ${method.title} method`, options: method.options })),
    // The kinds of a trajectory method (a root, terminal states, a pseudotime), whichever method first has them.
    { of: 'the example trajectory method', options: defineMethod(EXAMPLE_TRAJECTORY_SPEC).options },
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
      } else if (entry.kind === 'latent' || entry.kind === 'graph') {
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
      } else {
        assert.equal(entry.kind, 'variable', where);
        assert.deepEqual(finds({ type: 'categorical_obs', key: probe('cluster') }), [{ slot: 'obs', key: probe('cluster') }], where);
        assert.deepEqual(finds({ type: 'gene_expression', key: probe('score') }), [], `${where}: a gene is no array`);
        assert.deepEqual(finds(null), [], where);
      }
    }
  }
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
 * not open. Each call answers a reason, or null.
 */
const TRAJECTORY_CONTEXT = Object.freeze({
  cellRefusal: (value, record) => {
    if (value.field !== 'clusters') return 'no-field';
    if (!['Ductal', 'Alpha'].includes(value.category)) return 'no-category';
    if (value.cell === null) return record.cells === 'visible' && value.category === 'Alpha' ? 'category-outside-scope' : null;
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
    { field: 'clusters', category: 'Ductal', cell: '2' }, { field: 'clusters', category: 'Ductal', cell: 2, cells: [2] },
  ]) {
    assert.notEqual(TRAJECTORY.refuse('root', shape, draft), null, JSON.stringify(shape));
  }
  const refused = (root, record = draft) => {
    const reason = TRAJECTORY.refuse('root', root, { ...record, root }, TRAJECTORY_CONTEXT);
    return reason === null ? null : reason.slice(reason.indexOf(': ') + 2);
  };
  assert.equal(refused({ field: 'clusters', category: 'Ductal', cell: 1 }), null);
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
  assert.throws(() => declare({ kind: 'cell', default: null, required: 'yes' }), TypeError);
  assert.throws(() => declare({ kind: 'cell', default: { field: 'clusters', category: 'Ductal', cell: null }, required: true }), TypeError);
  for (const kind of ['latent', 'graph', 'labeling', 'categories', 'result']) {
    assert.throws(() => declare({ kind, default: null, required: true, ...(kind === 'labeling' ? { automatic: 'none' } : {}) }), TypeError, `${kind}: its null is a choice`);
  }
});

test('a cell and categories in words: each form its own, never a raw value', () => {
  const root = TRAJECTORY.entry('root');
  const terminal = TRAJECTORY.entry('terminal');
  const words = [
    describeValue(root, null),
    describeValue(root, { field: 'clusters', category: 'Ductal', cell: null }),
    describeValue(root, { field: 'clusters', category: 'Ductal', cell: 1834 }),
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
