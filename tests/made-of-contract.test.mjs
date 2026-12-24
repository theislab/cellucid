/**
 * What a result was made of, and whether that is still so: every way a field
 * changes, against every result made of fields, asked where a person and an
 * agent read it: the analysis, the computed result, the figure page and the
 * history (`analysis/shared/result-provenance.js`, `compute/results.js`,
 * `figure-page/data-record.js`, `history/provenance.js`). The four say the
 * same, and say it again once the change is undone and redone.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { getActions } from '../assets/js/app/actions/index.js';
import { changesSince, dataNow, plotReads } from '../assets/js/app/figure-page/data-record.js';
import { openAnalysedPage } from './helpers/analysed-page.mjs';
import { LANDS_AT_ONCE } from './helpers/lands-at-once.mjs';
import { throughSession } from './helpers/through-session.mjs';
import { until } from './helpers/until.mjs';

const N = 120;
const only = (...ids) => ({ mode: 'subset', ids });
const obs = key => ({ source: 'obs', key });
const cells = valueOf => Array.from({ length: N }, (_, cell) => valueOf(cell));
/** A column sent from a notebook. */
const sent = (key, valueOf, categories = null) => ['field.push', { key, kind: categories === null ? 'continuous' : 'categorical', categories, n_obs: N, cells: null, values: cells(valueOf) }];
const donorOf = cell => Math.floor(cell / 3) % 6;

/** What is known of each donor, added as a column of the cells. */
const facts = armOf => ['field.from-table', {
  field: obs('donor'), columns: [{ name: 'arm', kind: 'categorical' }], rows: Array.from({ length: 6 }, (_, donor) => ({ category: `d${donor}`, values: [armOf(donor)] })),
}];

/** The person's own fields: columns sent from a notebook, a copy of the file's, and one of a table. */
const OWN = [
  sent('groups', cell => cell % 3, ['T', 'B', 'NK']),
  ['field.duplicate', { field: obs('donor'), name: 'donors' }],
  facts(donor => (donor < 3 ? 'ctrl' : 'case')),
  sent('years', cell => 20 + 7 * donorOf(cell)),
  sent('mark', cell => cell % 17),
];

/** Each result: how it is made, and the fields it was made of. */
const MADE = {
  markers: { of: ['groups'], run: ['markers', { groupBy: 'groups', minCells: 2 }] },
  enrichment: { of: ['groups'], run: ['enrichment', { source: 'markers', method: 'ora', geneSets: { name: 'Own', sets: [{ name: 'S1', genes: ['CD4', 'CD8'] }] }, minSize: 1, minCells: 0 }] },
  differential: {
    of: ['groups', 'donors', 'years'],
    run: ['differential', { compare: 'categories', field: 'groups', categoriesA: only('T', 'NK'), categoriesB: only('B'), replicates: 'donors', adjustFor: ['years'], paired: false, minCells: 2, minCellsPerSample: 1, filterByExpression: false }],
  },
  dotplot: { of: ['groups', 'mark'], run: ['dotplot', { groupBy: 'groups', geneSets: [{ name: 'S', genes: ['CD4', 'LYZ'] }], fields: ['mark'] }] },
  signature: { of: ['groups'], run: ['signature', { groupBy: 'groups', geneSets: [{ name: 'S', genes: ['CD4', 'LYZ'] }] }] },
  samples: { of: ['groups', 'donors'], run: ['samples', { samples: 'donors', cellTypes: 'groups', minCellsPerSample: 1, topGenes: 5 }] },
  composition: { of: ['groups', 'donors', 'arm', 'years'], run: ['composition', { cellTypes: 'groups', samples: 'donors', condition: 'arm', paired: false, adjustFor: ['years'] }] },
  correlation: { of: ['groups', 'mark'], run: ['correlation', { variableX: { type: 'gene_expression', key: 'CD3' }, variableY: { type: 'continuous_obs', key: 'mark' }, colorBy: 'groups' }] },
  dendrogram: { of: ['groups'], compute: ['compute.dendrogram', { groupby: 'groups' }] },
};

/** Every way a field of the person's own changes (`held`). */
const CHANGES = [
  ['merging two groups', [['category.merge', { field: obs('groups'), category: 'NK', into: 'B' }]], ['groups']],
  ['deleting a group, the first: its cells are Unassigned', [['category.delete', { field: obs('groups'), category: 'NK' }]], []],
  ['deleting a second, which joins it', [['category.delete', { field: obs('groups'), category: 'NK' }], ['category.delete', { field: obs('groups'), category: 'B' }]], ['groups']],
  ['the column sent again with other values', [sent('groups', cell => (cell % 3 === 2 ? 1 : cell % 3), ['T', 'B', 'NK'])], ['groups']],
  ['a number sent again with other values', [sent('mark', cell => cell % 13)], ['mark']],
  ['another number sent again', [sent('years', cell => 30 + 5 * donorOf(cell))], ['years']],
  ['the same table given again', [facts(donor => (donor < 3 ? 'ctrl' : 'case'))], []],
  ['a table that says otherwise of a donor', [facts(donor => (donor < 2 ? 'ctrl' : 'case'))], ['arm']],
  ['merging two donors', [['category.merge', { field: obs('donors'), category: 'd2', into: 'd0' }]], ['donors']],
  ['the same column sent again', [sent('groups', cell => cell % 3, ['T', 'B', 'NK'])], []],
  ['sent again with other names, the same cells', [sent('groups', cell => cell % 3, ['Tcell', 'Bcell', 'NKcell'])], []],
  ['sent again with its categories in another order, the same cells', [sent('groups', cell => 2 - cell % 3, ['NK', 'B', 'T'])], []],
  ['renaming a group', [['category.rename', { field: obs('groups'), category: 'T', name: 'T cells' }]], []],
  ['renaming the field', [['field.rename', { field: obs('groups'), name: 'kinds' }]], []],
  ['exchanging the names of two groups', [['T', 'held'], ['B', 'T'], ['held', 'B']].map(([category, name]) => ['category.rename', { field: obs('groups'), category, name }]), []],
  ['another order', [['category.order', { field: obs('groups'), order: ['NK', 'T', 'B'] }]], []],
  ['another color', [['color.category', { field: obs('groups'), category: 'T', color: '#123456' }]], []],
  ['deleting the field', [['field.delete', { field: obs('groups') }]], ['groups'], { gone: true }],
  ['deleting it and restoring it', [['field.delete', { field: obs('groups') }], ['field.restore', { field: obs('groups') }]], []],
];

const LOOKS = 'a field or a category was renamed, or its order changed';

/** A page with the results of `made` on it, and what says of each whether it stands. */
async function madePage(t, made, { own = OWN } = {}) {
  const page = await openAnalysedPage(t);
  page.uiOf('correlation').onPageSelectionChange([page.highlight('Early', Array.from({ length: 60 }, (_, cell) => cell))]);
  for (const [type, params] of own) await page.act(type, params);
  const steps = new Map();
  const panels = new Map();
  const shape = domain => page.history.shownShape(domain);
  const recordOf = reads => dataNow(reads, shape, () => null);
  for (const [name, { run, compute }] of Object.entries(made)) {
    if (compute !== undefined) steps.set((await page.step(...compute)).id, name);
    else {
      await page.act(`analysis.${run[0]}.set`, { options: run[1] });
      steps.set((await page.step('analysis.run', { analysis: run[0] })).id, name);
      const reads = plotReads({ kind: 'analysis', analysis: run[0], in: 'panel', fields: [] }, shape, []);
      panels.set(name, { reads, then: await recordOf(reads) });
    }
  }
  await page.settled();
  const base = page.history.active.headId;
  /** The results out of date as each says it, with its reasons. */
  const asked = async () => {
    await page.settled();
    const analysis = {};
    for (const [name, { run }] of Object.entries(made)) {
      if (run === undefined) continue;
      const changes = await page.uiOf(run[0]).getChanges();
      if (changes.length > 0) analysis[name] = changes;
    }
    const { results } = await page.act('compute.list', {});
    const computed = Object.fromEntries(results.filter(({ stale }) => stale).map(({ method, stale_reasons: reasons }) => [method, reasons]));
    const { stale } = await page.act('history.stale', {});
    const figure = {};
    const looks = [];
    for (const [name, { reads, then }] of panels) {
      const said = changesSince(then, await recordOf(reads));
      const changes = said.filter(each => each !== LOOKS);
      if (changes.length > 0) figure[name] = changes;
      if (changes.length < said.length) looks.push(name);
    }
    return { looks, analysis, computed, history: Object.fromEntries(stale.map(({ step, reasons }) => [steps.get(step) ?? step, reasons])), figure };
  };
  return { page, asked, base, jump: to => page.act('history.jump', { step: to }) };
}

const names = said => Object.keys(said).sort();
const NONE = { looks: [], analysis: {}, computed: {}, history: {}, figure: {} };

/**
 * Every change of a table on one page: which results each place calls out of
 * date after it, after its undo and after its redo. A change is `[what,
 * actions, fields that hold other values since, more]`; `gone`: those fields
 * are none any more; `apart`: it is done among groups the results did not
 * read, so the figure page says nothing of it, no new name or order either.
 */
async function held(t, { own, made, changes: table }) {
  const { page, asked, base, jump } = await madePage(t, made, { own });
  assert.deepEqual(await asked(), NONE);
  for (const [said, changes, fields, { gone = false, apart = false } = {}] of table) {
    await t.test(said, async () => {
      try {
        for (const [type, params] of changes) await page.act(type, params);
        const labels = [];
        for (let at = page.history.active.headId; at !== base; at = page.history.active.steps.get(at).parent) labels.push(page.history.active.steps.get(at).label);
        assert.ok(!labels.includes('Changed outside the history'), labels.join(' < '));
        const after = await asked();
        const tip = page.history.active.headId;
        const old = (changed, kind) => Object.entries(made).filter(([, { of, [kind]: how }]) => how !== undefined && of.some(field => changed.includes(field))).map(([name]) => name).sort();
        const [analyses, computed] = ['run', 'compute'].map(kind => old(fields, kind));
        assert.deepEqual({ analysis: names(after.analysis), computed: names(after.computed), history: names(after.history), figure: names(after.figure) },
          { analysis: analyses, computed, history: [...analyses, ...computed].sort(), figure: analyses });
        if (apart) assert.deepEqual(after.looks, []);
        for (const [name, reasons] of Object.entries(after.analysis)) assert.match(reasons.join(' '), gone ? /is deleted/ : /read other values of/, name);
        await jump(base);
        assert.deepEqual(await asked(), NONE, 'undone, every result stands');
        await jump(tip);
        assert.deepEqual(await asked(), after, 'redone, they say what they said');
      } finally {
        await jump(base);
      }
    });
  }
}

test('each way a field of one\'s own changes puts what was made of it out of date, everywhere alike, and nothing else', { timeout: 600_000 }, t => held(t, { own: OWN, made: MADE, changes: CHANGES }));

const agreed = mapping => ['field.consensus', {
  key: 'agreed', field: obs('cell_type'), mapping: mapping.map(([category, label]) => ({ category, status: 'consensus', label, voters: 3 })), settings: { minAnnotators: 1, threshold: 0.5 },
  provenance: { repository: 'lab/votes', branch: 'main', commit: 'a'.repeat(40), pulledAt: '2026-01-01T00:00:00.000Z' },
}];

/** A comparison kept within one group, and one of a group with every other cell: of the others, neither reads which is which. */
const WITHIN = ['differential', { compare: 'categories', field: 'arm', categoriesA: only('case'), categoriesB: only('ctrl'), replicates: '', adjustFor: null, within: 'category', withinField: 'groups', withinCategories: only('T'), minCells: 2 }];
const AGAINST_REST = ['differential', { compare: 'categories', field: 'groups', categoriesA: only('T'), categoriesB: { mode: 'all' }, replicates: '', adjustFor: null, within: 'all', minCells: 2 }];

/** What is done to the group they read, and among the others. */
const AMONG_GROUPS = [
  ['the category merged with another', [['category.merge', { field: obs('groups'), category: 'T', into: 'B' }]], ['T of groups']],
  ['some of its cells given to another', [sent('groups', cell => (cell % 6 === 0 ? 1 : cell % 3), ['T', 'B', 'NK'])], ['T of groups']],
  ['the category renamed', [['category.rename', { field: obs('groups'), category: 'T', name: 'T cells' }]], []],
  ['the column sent again with other names and other groups beside it', [sent('groups', cell => (cell % 3 === 0 ? 2 : cell % 2), ['x', 'y', 'T cells'])], []],
  ['two other groups merged', [['category.merge', { field: obs('groups'), category: 'NK', into: 'B' }]], [], { apart: true }],
  ['another group deleted', [['category.delete', { field: obs('groups'), category: 'NK' }]], [], { apart: true }],
  ['another group renamed, and another order', [['category.rename', { field: obs('groups'), category: 'NK', name: 'Killer' }], ['category.order', { field: obs('groups'), order: ['Killer', 'T', 'B'] }]], [], { apart: true }],
  ['the field deleted', [['field.delete', { field: obs('groups') }]], ['T of groups'], { gone: true }],
];

test('a comparison of one group with every other cell reads which cells are in it, and not how the others are grouped', { timeout: 600_000 }, t => held(t, {
  own: OWN, made: { differential: { of: ['T of groups'], run: AGAINST_REST } }, changes: AMONG_GROUPS,
}));

test('a comparison within a category reads that category\'s cells, a number the cells are compared by its values, a consensus its labels', { timeout: 600_000 }, t => held(t, {
  own: [...OWN, agreed([['T', 'T cell'], ['B', 'B cell'], ['NK', 'NK cell']])],
  made: {
    differential: { of: ['T of groups', 'arm'], run: WITHIN },
    markers: { of: ['agreed'], run: ['markers', { groupBy: 'agreed', minCells: 2 }] },
  },
  changes: [
    ...AMONG_GROUPS,
    ['the consensus built again', [agreed([['T', 'T cell'], ['B', 'Lymphocyte'], ['NK', 'Lymphocyte']])], ['agreed']],
    ['the consensus built again, called otherwise', [agreed([['T', 'T'], ['B', 'B'], ['NK', 'NK']])], []],
  ],
}));

/** Clusters and a score computed here, again in the place of the one before. */
const leiden = resolution => ['compute.leiden', { resolution, key_added: 'leiden' }];
const scored = gene => ['compute.score-genes', { gene_list: { name: 'activity', genes: [gene] }, key_added: 'activity', ctrl_size: 2, n_bins: 2 }];

test('a change of a column of the file, or of clusters computed here, puts what was made of it out of date', { timeout: 600_000 }, t => held(t, {
  own: [leiden(1), scored('CD4')],
  made: {
    markers: { of: ['cell_type'], run: ['markers', { groupBy: 'cell_type', minCells: 2 }] },
    differential: { of: ['donor', 'age'], run: ['differential', { compare: 'number', number: 'age', replicates: 'donor', within: 'all', minCells: 2, minCellsPerSample: 1, filterByExpression: false }] },
    dotplot: { of: ['leiden', 'activity'], run: ['dotplot', { groupBy: 'leiden', geneSets: [{ name: 'S', genes: ['CD4', 'LYZ'] }], fields: ['activity'] }] },
    dendrogram: { of: ['cell_type'], compute: ['compute.dendrogram', { groupby: 'cell_type' }] },
  },
  changes: [
    ['merging two of its groups, which makes a field of one\'s own', [['category.merge', { field: obs('cell_type'), category: 'NK', into: 'B' }]], ['cell_type'], { gone: true }],
    ['deleting one of its groups', [['category.delete', { field: obs('cell_type'), category: 'NK' }]], ['cell_type'], { gone: true }],
    ['deleting it', [['field.delete', { field: obs('cell_type') }]], ['cell_type'], { gone: true }],
    ['renaming a group and the field', [['category.rename', { field: obs('cell_type'), category: 'T', name: 'T cells' }], ['field.rename', { field: obs('cell_type'), name: 'kinds' }]], []],
    ['another order and another color', [['category.order', { field: obs('cell_type'), order: ['NK', 'T', 'B'] }], ['color.category', { field: obs('cell_type'), category: 'T', color: '#123456' }]], []],
    ['clusters computed again, other groups', [leiden(8)], ['leiden']],
    ['clusters computed again, the same groups', [leiden(1)], []],
    ['a score computed again', [scored('NKG7')], ['activity']],
  ],
}));

test('an enrichment is out of date once the markers it read are others, not once they are the same again', { timeout: 600_000 }, async t => {
  const { page, asked } = await madePage(t, { markers: MADE.markers, enrichment: MADE.enrichment });
  const again = options => page.run('markers', options);
  await again({ minCells: 2 });
  assert.deepEqual(names((await asked()).analysis), [], 'the same markers');
  await again({ testGroups: only('T', 'B') });
  const after = await asked();
  // The markers' own step and picture are of a result that is shown no more.
  assert.deepEqual([names(after.analysis), after.figure.enrichment, 'enrichment' in after.history], [['enrichment'], ['the result it was read from is another now'], true]);
});

test('a result put back from a session says what it said before it was saved', { timeout: 600_000 }, async t => {
  const { page, asked, base, jump } = await madePage(t, { differential: MADE.differential, markers: MADE.markers });
  for (const changes of [[], CHANGES[0][1]]) {
    for (const [type, params] of changes) await page.act(type, params);
    const before = await asked();
    for (const name of ['differential', 'markers']) {
      const ui = page.uiOf(name);
      await ui.importResult(await throughSession(ui.exportResult()));
    }
    assert.deepEqual((await asked()).analysis, before.analysis);
    assert.equal(names(before.analysis).length, 2 * changes.length);
    await jump(base);
  }
});

test('the results another matrix or other gene names would close are those shown', { timeout: 600_000 }, async t => {
  const page = await openAnalysedPage(t);
  assert.equal(page.module.resultsShown(), 0);
  await page.run('composition', { cellTypes: 'cell_type', samples: 'donor', condition: 'condition' });
  await page.run('markers', { groupBy: 'cell_type', minCells: 2 });
  assert.equal(page.module.resultsShown(), 2);
});

const renamed = pairs => pairs.map(([category, name]) => ['category.rename', { field: obs('groups'), category, name }]);
const MERGED = ['two of its groups merged', [['category.merge', { field: obs('groups'), category: 'NK', into: 'B' }]], true];
const EXCHANGED = ['two names exchanged', renamed([['T', 'held'], ['B', 'T'], ['held', 'B']]), false];
const DELETED = ['the field deleted', [['field.delete', { field: obs('groups') }]], true];

const LOOKED = [
  ['another order', [['category.order', { field: obs('groups'), order: ['NK', 'T', 'B'] }]], false],
  ['another color', [['color.category', { field: obs('groups'), category: 'T', color: '#123456' }]], false],
];

/** What a person does while a run goes, and whether the result is then of something else than there is. */
const MEANWHILE = {
  markers: [
    MERGED, EXCHANGED, DELETED, ...LOOKED,
    ['the options set otherwise', [['analysis.markers.set', { options: { testGroups: only('T') } }]], true],
    ['another field deleted', [['field.delete', { field: obs('mark') }]], false],
  ],
  ...Object.fromEntries(['differential', 'dotplot', 'signature', 'samples', 'composition', 'correlation'].map(name => [name, [MERGED, EXCHANGED, DELETED, ...LOOKED]])),
};

/** Press an analysis's Run, do `during` once its run has begun, let it land; the step of the run. */
async function whileItRuns(page, name, during) {
  const ui = page.uiOf(name);
  const { computeRun } = ui;
  const [began, hold] = [Promise.withResolvers(), Promise.withResolvers()];
  ui.computeRun = async (...of) => { began.resolve(); await hold.promise; return computeRun.apply(ui, of); };
  try {
    const running = page.step('analysis.run', { analysis: name });
    await Promise.race([began.promise, running]);
    await during();
    hold.resolve();
    const run = await running;
    await page.settled();
    return run;
  } finally {
    hold.resolve();
    ui.computeRun = computeRun;
  }
}

test('a run is of what there was when it was pressed, says what changed since, and is given again by a verify, which does it before the change', { timeout: 600_000 }, async t => {
  const page = await openAnalysedPage(t);
  for (const [type, params] of OWN) await page.act(type, params);
  let base = page.history.active.headId;
  const within = [['two groups merged beside the one it is kept within', MERGED[1], false], ['that one merged', [['category.merge', { field: obs('groups'), category: 'T', into: 'B' }]], true]];
  for (const [name, table, options = MADE[name].run[1]] of [['differential', within, WITHIN[1]], ...Object.entries(MEANWHILE)]) {
    if (name === 'correlation') {
      await page.act('history.jump', { step: base });
      await page.act('highlight.cells', { cells: Array.from({ length: 60 }, (_, cell) => cell), page: 'Early' });
      await page.act('analysis.pages.set', { analysis: name, pages: ['Early'] });
      base = page.history.active.headId;
    }
    for (const [said, changes, other] of table) {
      await t.test(`${name}: ${said}`, async () => {
        await page.act('history.jump', { step: base });
        await page.act(`analysis.${name}.set`, { options });
        const steps = [];
        const run = await whileItRuns(page, name, async () => {
          for (const change of changes) steps.push(await page.step(...change));
        });
        assert.deepEqual([run.parent, run.readAt], [steps.at(-1).id, other ? steps[0].parent : steps.at(-1).id]);
        assert.equal((await page.uiOf(name).getChanges()).length > 0, other);
        const { stale } = await page.act('history.stale', {});
        assert.deepEqual(stale.map(({ step }) => step), other ? [run.id] : []);
        if (other) assert.ok(stale[0].reasons[0].includes(`step ${steps[0].id.slice(1)} `), stale[0].reasons[0]);
        const { reproduced, domains } = await page.act('history.verify', { branch: page.history.active.branches.get(page.history.active.activeBranch).name });
        assert.deepEqual([reproduced, domains], [true, []]);
      });
    }
  }
});

test('a comparison of results is of those there were when it was pressed, and of no other after it ran again', { timeout: 600_000 }, async t => {
  const page = await openAnalysedPage(t);
  await page.run('markers', { groupBy: 'cell_type', minCells: 2 });
  const first = page.history.active.headId;
  const ui = page.uiOf('compare');
  const compared = () => [...new Set(ui._lastResult.raw.sources.map(({ step }) => step))];
  await whileItRuns(page, 'compare', () => page.run('markers', { testGroups: only('T', 'B') }));
  assert.deepEqual([compared(), await ui.getChanges()], [[first], ['There is a newer result than those compared.']]);
  await page.run('compare');
  assert.equal(compared().includes(first), false);
  assert.deepEqual(await ui.getChanges(), []);
});

test('what a result advises is a step of its own and the run of it another, as if set and run by hand', async t => {
  // Each pool has cells of both conditions, so the samples could be paired and are not.
  const page = await openAnalysedPage(t);
  // What the page's own controls dispatch goes to this page.
  const removers = [
    getActions().provide('analysis.differential.set', (params, { signal }) => page.dispatcher.dispatch('analysis.differential.set', params, { signal })),
    getActions().provide('analysis.run', params => page.dispatcher.dispatch('analysis.run', params), LANDS_AT_ONCE),
  ];
  t.after(() => { for (const remove of removers) remove(); });
  const ui = await page.run('differential', { compare: 'categories', field: 'condition', categoriesA: only('case'), categoriesB: only('ctrl'), replicates: 'pool', adjustFor: null, paired: false, within: 'all', minCells: 2, minCellsPerSample: 1, filterByExpression: false });
  const before = page.history.active.headId;
  const advice = ui._resultSay(ui._lastResult).actions.find(({ label }) => /pair/i.test(label));
  advice.onClick();
  const head = () => page.history.active.steps.get(page.history.active.headId);
  await until(() => head().id !== before && head().type === 'analysis.run', 'run by the advice');
  await page.settled();
  const run = head();
  const set = page.history.active.steps.get(run.parent);
  assert.deepEqual([set.type, set.parent, set.params.options, run.params.analysis], ['analysis.differential.set', before, { paired: true }, 'differential']);
  assert.equal(ui._lastResult.full.summary.replicates.paired, true);
  assert.deepEqual([await ui.getChanges(), (await page.act('history.stale', {})).stale], [[], []]);
});
