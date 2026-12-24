/**
 * A shown result after its fields changed is what a run made after the change
 * is, for every analysis: by its names (`analysis/shared/result-names.js`),
 * with two fields and two categories that exchanged theirs, and by the order
 * and the colors it is drawn in (`data/data-layer.js` `looksOf`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { openAnalysedPage } from './helpers/analysed-page.mjs';

const only = (...ids) => ({ mode: 'subset', ids });
const obs = key => ({ source: 'obs', key });

/** What is renamed, in this order: each field to a name that says what the first one did (`utils/field-roles.js`), by which a run chooses what to look at. */
const RENAMES = [
  ...[['cell_type', 'T', 'held'], ['cell_type', 'B', 'T'], ['cell_type', 'held', 'B'], ['condition', 'case', 'disease'], ['donor', 'd0', 'first'], ['pool', 'p1', 'second'], ['site', 'north', 'cold']]
    .map(([field, category, name]) => ['category.rename', { field: obs(field), category, name }]),
  ...[['obs', 'cell_type', 'celltype'], ['obs', 'condition', 'held'], ['obs', 'site', 'condition'], ['obs', 'held', 'site'], ['obs', 'donor', 'donor_id'], ['obs', 'pool', 'pool_id'], ['obs', 'age', 'age_years'], ['obs', 'score', 'mark']]
    .map(([source, key, name]) => ['field.rename', { field: { source, key }, name }]),
];

/** The renames that give every name back. */
const BACK = [
  ...[['obs', 'celltype', 'cell_type'], ['obs', 'site', 'held'], ['obs', 'condition', 'site'], ['obs', 'held', 'condition'], ['obs', 'donor_id', 'donor'], ['obs', 'pool_id', 'pool'], ['obs', 'age_years', 'age'], ['obs', 'mark', 'score']]
    .map(([source, key, name]) => ['field.rename', { field: { source, key }, name }]),
  ...[['cell_type', 'B', 'held'], ['cell_type', 'T', 'B'], ['cell_type', 'held', 'T'], ['condition', 'disease', 'case'], ['donor', 'first', 'd0'], ['pool', 'second', 'p1'], ['site', 'cold', 'north']]
    .map(([field, category, name]) => ['category.rename', { field: obs(field), category, name }]),
];

const OWN_SETS = { name: 'Own', sets: [{ name: 'S1', genes: ['CD4', 'CD8'] }, { name: 'S2', genes: ['LYZ', 'NKG7'] }] };
const SAMPLES = { minCells: 2, minCellsPerSample: 1, filterByExpression: false };

/** Every analysis that keeps a result, in each form its result has; one that reads another's comes after it. */
const RUNS = [
  ['markers of groups', 'markers', { groupBy: 'cell_type', minCells: 2, testGroups: only('T', 'B'), compareAgainst: 'group', referenceGroup: 'NK' }],
  ['the genes the markers list', 'enrichment', { source: 'markers', method: 'ora', geneSets: OWN_SETS, minSize: 1, minCells: 0, groups: only('T'), direction: 'down' }],
  ['two groups of several categories', 'differential', { ...SAMPLES, compare: 'categories', field: 'cell_type', categoriesA: only('T', 'NK'), categoriesB: only('B'), replicates: 'donor', adjustFor: ['age'], paired: false }],
  ['the genes of a comparison', 'enrichment', { source: 'differential', method: 'ora' }],
  ['a group against the rest, in some categories', 'differential', { ...SAMPLES, compare: 'categories', field: 'cell_type', categoriesA: only('T'), categoriesB: { mode: 'all' }, replicates: '', adjustFor: null, within: 'category', withinField: 'condition', withinCategories: only('case') }],
  ['a comparison in each category', 'differential', { ...SAMPLES, compare: 'categories', field: 'condition', categoriesA: only('case'), categoriesB: only('ctrl'), replicates: 'donor', adjustFor: ['age'], within: 'each', withinField: 'cell_type' }],
  ['any difference', 'differential', { ...SAMPLES, compare: 'any', field: 'cell_type', groups: { mode: 'all' }, replicates: 'pool', adjustFor: null, within: 'all' }],
  ['a change with a number', 'differential', { ...SAMPLES, compare: 'number', number: 'age', replicates: 'donor', within: 'all' }],
  ['a dot plot with a field', 'dotplot', { groupBy: 'cell_type', geneSets: [{ name: 'S', genes: ['CD4', 'LYZ'] }], fields: ['score'] }],
  ['scores by a field', 'signature', { groupBy: 'cell_type', geneSets: [{ name: 'S', genes: ['CD4', 'LYZ'] }] }],
  ['samples by their cell types', 'samples', { samples: 'donor', cellTypes: 'cell_type', minCellsPerSample: 1, topGenes: 5 }],
  ['proportions of samples in both conditions', 'composition', { cellTypes: 'cell_type', samples: 'pool', condition: 'condition', paired: true }],
  ['proportions of samples of one condition', 'composition', { cellTypes: 'cell_type', samples: 'donor', condition: 'condition', paired: false, adjustFor: ['age'] }],
  ['two variables colored by a field', 'correlation', { variableX: { type: 'gene_expression', key: 'CD3' }, variableY: { type: 'continuous_obs', key: 'score' }, colorBy: 'cell_type' }],
];

/** What says which group is which inside one result, and what a run says of itself: neither is a name of the dataset. */
const INSIDE = new Set(['duration', 'durationMs', 'computeDuration', 'computedAt', 'elapsedMs', 'tuning', 'memory', 'code']);

/** A kept result as plain values, a number that is none by its name. */
function plain(value) {
  if (ArrayBuffer.isView(value)) return Array.from(value, plain);
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !INSIDE.has(key)).map(([key, held]) => [key, plain(held)]));
}

/** What a result keeps and says, without what its run called what was renamed since (`provenance.names`), which a run after the rename has not. */
const kept = ui => {
  const shown = ui._lastResult;
  const { names: _, ...provenance } = ui.getResultProvenance();
  return plain({ ...Object.fromEntries(ui._keptParts().map(part => [part, shown[part]])), title: shown.title, subtitle: shown.subtitle, provenance });
};

test('a result after a rename is what a run after the rename gives, and again with every name given back', { timeout: 600_000 }, async t => {
  const page = await openAnalysedPage(t);
  page.uiOf('correlation').onPageSelectionChange([page.highlight('Early', Array.from({ length: 60 }, (_, cell) => cell))]);
  const rename = async list => {
    for (const [type, params] of list) await page.act(type, params);
    await page.settled();
  };
  for (const [said, name, options] of RUNS) {
    await t.test(said, async () => {
      const ui = await page.run(name, options);
      const before = kept(ui);
      await rename(RENAMES);
      const followed = kept(ui);
      const changes = await ui.getChanges();
      await page.act('analysis.run', { analysis: name });
      const again = kept(ui);
      await rename(BACK);
      assert.notDeepEqual(followed, before, 'it says other names');
      assert.deepEqual(changes, [], 'it stands');
      assert.deepEqual(followed, again);
      assert.deepEqual(kept(ui), before);
    });
  }
});

/** Another order and other colors of what the results are of; and those there were. */
const LOOKS = [
  ['category.order', { field: obs('cell_type'), order: ['NK', 'T', 'B'] }], ['category.order', { field: obs('condition'), order: ['case', 'ctrl'] }], ['category.order', { field: obs('donor'), order: ['d5', 'd1', 'd0', 'd2', 'd4', 'd3'] }],
  ...[['cell_type', 'T', '#102030'], ['condition', 'case', '#405060'], ['donor', 'd1', '#708090'], ['pool', 'p2', '#0a0b0c']].map(([field, category, color]) => ['color.category', { field: obs(field), category, color }]),
];

test('what a result draws after a new order and new colors is what a run after them draws', { timeout: 600_000 }, async t => {
  const page = await openAnalysedPage(t);
  page.uiOf('correlation').onPageSelectionChange([page.highlight('Early', Array.from({ length: 60 }, (_, cell) => cell))]);
  const drawn = ui => plain(ui._lastResult.data);
  let followed = 0;
  for (const [said, name, options] of RUNS) {
    await t.test(said, async () => {
      const ui = await page.run(name, options);
      const before = drawn(ui);
      const at = page.history.active.headId;
      for (const [type, params] of LOOKS) await page.act(type, params);
      await page.settled();
      const now = drawn(ui);
      assert.deepEqual(await ui.getChanges(), [], 'it stands');
      const labels = [];
      for (let step = page.history.active.headId; step !== at; step = page.history.active.steps.get(step).parent) labels.push(page.history.active.steps.get(step).label);
      assert.equal(labels.length, LOOKS.length, `a step each and no other: ${labels.join(', ')}`);
      await page.act('analysis.run', { analysis: name });
      assert.deepEqual(now, drawn(ui));
      followed += Number(JSON.stringify(now) !== JSON.stringify(before));
      await page.act('history.jump', { step: at });
      await page.settled();
      assert.deepEqual(drawn(ui), before, 'undone, it draws what it drew');
    });
  }
  assert.ok(followed >= 6, `${followed} drew otherwise`);
});

/** A column sent from a notebook, a cell's group by its place. */
const sent = (categories, codeOf) => ['field.push', { key: 'groups', kind: 'categorical', categories, n_obs: 120, cells: null, values: Array.from({ length: 120 }, (_, cell) => codeOf(cell)) }];

test('a group of one\'s own field is known by its cells: given again under another name, or in another place, a result calls it so', { timeout: 600_000 }, async t => {
  const page = await openAnalysedPage(t);
  await page.act(...sent(['T', 'B', 'NK'], cell => cell % 3));
  const runs = [
    ['markers', { groupBy: 'groups', minCells: 2, testGroups: only('T', 'B'), compareAgainst: 'group', referenceGroup: 'NK' }],
    ['differential', { ...SAMPLES, compare: 'categories', field: 'groups', categoriesA: only('T', 'NK'), categoriesB: only('B'), replicates: 'donor', adjustFor: null, paired: false }],
  ];
  const base = page.history.active.headId;
  for (const [said, change] of [
    ['other names', sent(['CD4', 'CD19', 'CD56'], cell => cell % 3)],
    ['other names in another order', sent(['CD56', 'CD19', 'CD4'], cell => 2 - cell % 3)],
    ['its name deleted', ['category.delete', { field: obs('groups'), category: 'NK' }]],
  ]) {
    for (const [name, options] of runs) {
      await t.test(`${name}: ${said}`, async () => {
        const ui = await page.run(name, options);
        const before = kept(ui);
        await page.act(...change);
        await page.settled();
        const followed = kept(ui);
        assert.deepEqual(await ui.getChanges(), []);
        assert.notDeepEqual(followed, before);
        await page.act('analysis.run', { analysis: name });
        const again = kept(ui);
        await page.act('history.jump', { step: base });
        await page.settled();
        // The groups as the column held them when it ran, by which a dendrogram of them is found.
        for (const { metadata } of [followed, again]) if (metadata !== undefined) delete metadata.grouping;
        assert.deepEqual(followed, again);
      });
    }
  }
});
