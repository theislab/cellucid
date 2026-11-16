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
import { choicesOf, isSentenceCase } from '../assets/js/app/analysis/options/option-schema.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { followedParamSchema, optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { arraysNamed } from '../assets/js/app/actions/param-names.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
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
  ];
  let named = 0;
  for (const { of, options } of owners) {
    const record = options.defaults(context);
    for (const entry of options.entries) {
      const where = `${of}, option "${entry.key}"`;
      const schema = optionParamSchema(entry);
      const definition = { params: { type: 'object', properties: { [entry.key]: schema } } };
      const finds = value => arraysNamed(definition, { [entry.key]: value });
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
