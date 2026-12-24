/**
 * `compute.result` with `by` (`app/compute/actions.js`, the table
 * `diagnostics.js` `tableBy`): each column of the cells a result wrote, by
 * the categories of a field, on a page of the product's kernels on real
 * threads (`helpers/compute-page.mjs`), for every kind of result the
 * clustering and the scores make:
 *
 * - a labeling (Leiden's clusters, a sub-clustering's `leiden_R`, a rung of
 *   a ladder) crossed with the field: each group's cells of each category,
 *   as counted from the stored column and the field's codes;
 * - a column of numbers (a gene score; the cell cycle's two scores beside
 *   its phase): each group's cells, mean and quartiles by numpy's linear
 *   rule, as computed from the stored column;
 * - a table of the cells (the usages of gene programs): each of its columns'
 *   mean over each category's cells, and what the result draws by a field of
 *   the page (its programs) drawn by that one, which the answer names;
 * - a result that wrote no column of the cells (the dendrogram) and a field
 *   that groups no cells, refused in a sentence that names them.
 *
 * And what an agent is sent of it: under "names and summaries only" the
 * quartiles and medians left out and the means kept, a table by a field an
 * agent shaped refused; a turn of the chat's agent (the scripted provider)
 * that sub-clusters, reads the table and colors by it. The run's refusal of
 * a dendrogram whose cells leave a category empty names that category from
 * what the run read.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { catalogDocument } from '../assets/js/app/actions/catalog.js';
import { resultValueOf } from '../assets/js/app/agent/bridge/mcp-content.js';
import { mcpToolsOf, toolIndexOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { runToolCall } from '../assets/js/app/agent/bridge/tool-call.js';
import { runAgentTurn } from '../assets/js/app/agent/chat/agent-loop.js';
import { appendMessage, createConversation } from '../assets/js/app/agent/chat/conversation.js';
import { createScriptedProvider } from '../assets/js/app/agent/providers/scripted.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { specOfRead } from '../assets/js/data/kept/computed-format.js';
import { quantileLinear } from '../assets/js/numerics/order-stats.js';
import { GROUPS, loadFieldsOf, openComputePage, ownCopyOf, readElement } from './helpers/compute-page.mjs';
import { PASS_GENES, plantedCounts } from './helpers/compute-counts.mjs';

const N = 480;
const NUMBERS = ['group', 'cells', 'mean', 'median', 'q25', 'q75', 'without_value'];

/**
 * A page of `N` planted cells: `cell_type` (cell i in GROUPS[i % 4]), a latent, a graph and counts of `PASS_GENES`; its
 * fields read as the page's loader reads them (a categorical as its codes and categories: the colors a refinement
 * carries are read of the column it replaces), the notices of a read kept in place of cards no page here draws.
 */
async function openPage(t, genes = PASS_GENES) {
  const page = await openComputePage(t, { dataset: { n: N, graph: true, X: plantedCounts(N, 'csr', 1, genes).X, genes: [...genes] } });
  loadFieldsOf(t, page);
  return page;
}

/** A result's stored column of `key`, as the store hands it (`specOfRead`). */
async function storedColumn(page, name, key) {
  const { result } = indexOf(page.computed.value()).byKey.get(name);
  return specOfRead({ slot: 'obs', key, modality: null, role: 'final' }, await readElement(page, result.id, 'obs', key)).column;
}

/** Each group of `cell_type` crossed with a stored labeling: the rows `by` answers, by falling cells. */
function crossedRows(column) {
  const width = column.categories.length + 1;
  const counts = GROUPS.map(() => new Array(width).fill(0));
  for (let cell = 0; cell < N; cell++) {
    const code = column.codes[cell];
    counts[cell % GROUPS.length][code < 0 ? width - 1 : code] += 1;
  }
  return GROUPS.map((group, at) => [group, counts[at].reduce((sum, each) => sum + each, 0), ...counts[at]])
    .sort((a, b) => b[1] - a[1] || GROUPS.indexOf(a[0]) - GROUPS.indexOf(b[0]));
}

/** Each group of `cell_type` of a stored column of numbers: cells, mean, quartiles and cells with no value, by falling mean. */
function numberRows(values) {
  return GROUPS.map((group, at) => {
    const finite = [];
    for (let cell = at; cell < N; cell += GROUPS.length) if (Number.isFinite(values[cell])) finite.push(Number(values[cell]));
    const sorted = Float64Array.from(finite).sort();
    const quartile = p => quantileLinear(sorted, sorted.length, p);
    const mean = finite.reduce((sum, value) => sum + value, 0) / finite.length;
    return [group, N / GROUPS.length, mean, quartile(0.5), quartile(0.25), quartile(0.75), N / GROUPS.length - finite.length];
  }).sort((a, b) => b[2] - a[2] || GROUPS.indexOf(a[0]) - GROUPS.indexOf(b[0]));
}

/** Two rows equal, their numbers to the last bits a sum in another order can move. */
function assertRows(actual, expected, label) {
  assert.equal(actual.length, expected.length, label);
  actual.forEach((row, at) => row.forEach((value, column) => {
    const want = expected[at][column];
    if (typeof want === 'number' && !Number.isInteger(want)) assert.ok(Math.abs(value - want) <= 1e-12 * Math.max(1, Math.abs(want)), `${label} row ${at} column ${column}: ${value} against ${want}`);
    else assert.equal(value, want, `${label} row ${at} column ${column}`);
  }));
}

test('a labeling by a field: Leiden\'s clusters, a sub-clustering and a rung of a ladder, each group\'s cells of each category', async t => {
  const page = await openPage(t);
  await page.act('compute.leiden', {});
  const read = await page.act('compute.result', { result: 'obs/leiden', by: 'cell_type' });
  const leiden = await storedColumn(page, 'obs/leiden', 'leiden');
  assert.equal(read.by.length, 1, 'one table: Leiden writes one column of the cells');
  const [table] = read.by;
  assert.deepEqual([table.column, table.columns], ['leiden', ['group', 'cells', ...leiden.categories.map(name => `leiden_${name}`), 'without_value']]);
  assert.deepEqual(table.rows, crossedRows(leiden));
  assert.equal(table.of, GROUPS.length);
  // Without by the answer is as it was; top cuts each table's rows, and says how many there are.
  assert.equal(Object.hasOwn(await page.act('compute.result', { result: 'obs/leiden' }), 'by'), false);
  const two = await page.act('compute.result', { result: 'obs/leiden', by: 'cell_type', top: 2 });
  assert.deepEqual([two.by[0].rows, two.by[0].of], [table.rows.slice(0, 2), GROUPS.length]);

  // A field the page calls otherwise is named by either name, and the fields there are as a person reads them.
  const types = page.state.obsData.fields.findIndex(field => field.key === 'cell_type');
  page.state.renameField('obs', types, 'Cell types');
  for (const by of ['cell_type', 'Cell types']) assert.deepEqual((await page.act('compute.result', { result: 'obs/leiden', by })).by, read.by);
  await assert.rejects(page.act('compute.result', { result: 'obs/leiden', by: 'nowhere' }), error => error.code === 'table-by-unknown' && error.message.includes('"Cell types"') && !error.message.includes('"cell_type"'));
  page.state.renameField('obs', types, 'cell_type');

  // A sub-clustering of one category: the others keep theirs, the refined one's cells are its clusters.
  await page.act('compute.leiden', { restrict_to: { field: 'cell_type', categories: ['alpha'] } });
  const refined = await page.act('compute.result', { result: 'obs/leiden_R', by: 'cell_type' });
  // What its numbers are of, which the data guard holds to groups an agent shaped: the field its restriction names;
  // the whole dataset's clusters are of none.
  assert.deepEqual([read.of, refined.of], [{ fields: [], pages: [] }, { fields: ['cell_type'], pages: [] }]);
  const column = await storedColumn(page, 'obs/leiden_R', 'leiden_R');
  assert.deepEqual(refined.by[0].rows, crossedRows(column));
  const at = name => refined.by[0].columns.indexOf(`leiden_R_${name}`);
  for (const row of refined.by[0].rows.filter(each => each[0] !== 'alpha')) assert.equal(row[at(row[0])], row[1], `${row[0]} keeps its cells`);
  const alpha = refined.by[0].rows.find(row => row[0] === 'alpha');
  const pieces = column.categories.filter(name => String(name).startsWith('alpha,'));
  assert.ok(pieces.length > 1 && pieces.reduce((sum, name) => sum + alpha[at(name)], 0) === alpha[1], 'alpha\'s cells are its clusters\'');

  // A rung of a ladder is a labeling as any: its table, beside the ladder's own.
  await page.act('compute.leiden', { resolutions: [0.5, 2] });
  const rung = await page.act('compute.result', { result: 'obs/leiden_r0.5', by: 'cell_type' });
  assert.deepEqual(rung.by[0].rows, crossedRows(await storedColumn(page, 'obs/leiden_r0.5', 'leiden_r0.5')));
  assert.deepEqual(rung.tables.find(each => each.id === 'ladder').rows.map(row => row[0]), [0.5, 1, 2], 'the ladder of its graph and seed: 0.5, 2 and the first run at 1');

  // By a field of the person's own: its groups at the result's cells, as it is now.
  await ownCopyOf(page, 'cell_type', { name: 'mine' });
  const own = await page.act('compute.result', { result: 'obs/leiden', by: 'mine' });
  assert.deepEqual(own.by, read.by);
  // What a result computed by it is drawn by, and says it read: the field and its categories as they are called now, one
  // group once a cell of it changed group.
  const place = () => page.state.obsData.fields.findIndex(field => field._userDefinedId !== undefined && field._isDeleted !== true);
  await page.act('compute.label-purity', { labels: 'mine' });
  await page.act('compute.paga', { groups: 'mine' });
  await page.act('compute.dendrogram', { groupby: 'mine' });
  const drawn = async (result, id) => (await page.act('compute.result', { result })).tables.find(each => each.id === id).rows;
  const purity = async () => (await drawn('obs/mine_purity', 'by-group')).map(row => row[0]);
  assert.deepEqual((await purity()).sort(), [...GROUPS].sort());
  const leaves = await drawn('uns/dendrogram_mine', 'dendrogram');
  page.state.renameField('obs', place(), 'Types');
  page.state.renameCategory('obs', place(), 0, 'A');
  const named = GROUPS.map((name, at) => (at === 0 ? 'A' : name));
  assert.deepEqual((await purity()).sort(), [...named].sort());
  assert.deepEqual(await drawn('uns/dendrogram_mine', 'dendrogram'), leaves.map(([at, name, ...rest]) => [at, name === GROUPS[0] ? 'A' : name, ...rest]));
  const paga = await page.act('compute.result', { result: 'uns/paga' });
  const { value: groupsRow } = paga.recipe.find(row => row.name === 'Groups');
  assert.equal(groupsRow, 'Types (your field)');
  assert.ok(paga.reference_line.startsWith('# obs["Types"] is a field made in Cellucid'), paga.reference_line);
  page.state.mergeCategoriesToNewField(place(), 1, 2, { editInPlace: true });
  assert.equal((await purity()).length, 1);

  // A field that groups no cells, and one that is not there, are refused naming the fields there are.
  for (const by of ['X_scVI', 'nowhere']) {
    await assert.rejects(page.act('compute.result', { result: 'obs/leiden', by }), error => error instanceof ActionRefused && error.code === 'table-by-unknown'
      && error.message.includes(`"${by}"`) && error.message.includes('"cell_type"'));
  }
});

test('numbers by a field: a gene score and the cell cycle\'s scores and phase, each group\'s cells, mean and quartiles; the dendrogram has no column to table', async t => {
  const page = await openPage(t);
  await page.act('compute.score-genes', { gene_list: { name: 'set', genes: ['g0', 'g1', 'g2'] }, flavor: 'mean' });
  const score = await page.act('compute.result', { result: 'obs/set', by: 'cell_type' });
  assert.deepEqual([score.by.length, score.by[0].column, score.by[0].columns], [1, 'set', NUMBERS]);
  assertRows(score.by[0].rows, numberRows((await storedColumn(page, 'obs/set', 'set')).values), 'the score');

  await page.act('compute.score-genes-cell-cycle', { s_genes: { name: 'S', genes: ['g0', 'g1', 'g2'] }, g2m_genes: { name: 'G2M', genes: ['g3', 'g4', 'g5'] } });
  const cycle = await page.act('compute.result', { result: 'obs/phase', by: 'cell_type' });
  assert.deepEqual(cycle.by.map(table => table.column), ['S_score', 'G2M_score', 'phase', 'phase_agreement']);
  for (const table of [cycle.by[0], cycle.by[1], cycle.by[3]]) assertRows(table.rows, numberRows((await storedColumn(page, 'obs/phase', table.column)).values), table.column);
  assert.deepEqual(cycle.by[2].rows, crossedRows(await storedColumn(page, 'obs/phase', 'phase')));

  // The dendrogram writes a record of its groups, no column of the cells: refused by name, its own table read instead.
  await page.act('compute.dendrogram', { groupby: 'cell_type' });
  const tree = await page.act('compute.result', { result: 'uns/dendrogram_cell_type' });
  assert.deepEqual(tree.tables.map(table => table.id), ['dendrogram']);
  await assert.rejects(page.act('compute.result', { result: 'uns/dendrogram_cell_type', by: 'cell_type' }),
    { code: 'table-by-unwritten' });
});

test('a table of the cells by a field: each program\'s mean usage in each category, and the programs told by that field', async t => {
  const page = await openPage(t, Array.from({ length: 16 }, (_, gene) => `g${gene}`));
  await page.act('compute.gene-programs', { n_programs: 3, restarts: 6 });
  await ownCopyOf(page, 'cell_type', { name: 'mine' });
  const { result } = indexOf(page.computed.value()).byKey.get('obsm/X_cnmf_k3');
  const { columns, values } = specOfRead({ slot: 'obsm', key: 'X_cnmf_k3', modality: null, role: 'usages' }, await readElement(page, result.id, 'obsm', 'X_cnmf_k3')).frame;
  const read = await page.act('compute.result', { result: 'obsm/X_cnmf_k3', by: 'mine' });
  assert.equal(read.by.length, 1);
  const [table] = read.by;
  assert.deepEqual([table.column, table.columns, table.of], ['X_cnmf_k3', ['column', ...GROUPS], 3]);
  const means = columns.map((name, column) => [name, ...GROUPS.map((_, group) => {
    let sum = 0;
    for (let cell = group; cell < N; cell += GROUPS.length) sum += values[cell * columns.length + column];
    return sum / (N / GROUPS.length);
  })]);
  assertRows(table.rows, means, 'usages');
  // The result's own table is of that field too, and the answer says which it read; without one, the page's own.
  const strongest = answer => answer.tables.find(each => each.id === 'programs').rows.map(row => [row[0], row[1]]);
  assert.deepEqual(strongest(read), means.map(([name, ...each]) => [name, GROUPS[each.indexOf(Math.max(...each))]]));
  assert.deepEqual(read.of, { fields: ['mine'], pages: [] });
  assert.deepEqual((await page.act('compute.result', { result: 'obsm/X_cnmf_k3' })).of, { fields: ['cell_type'], pages: [] });
});

test('a dendrogram whose cells leave categories empty is refused by the run, naming the first from the labeling it read', async t => {
  const page = await openPage(t);
  await assert.rejects(page.act('compute.dendrogram', { groupby: 'cell_type', cells: { field: 'cell_type', categories: ['alpha', 'beta'] } }),
    error => error.code === 'kernel-refused' && error.message.includes('"gamma"') && !error.message.includes('"delta"'));
});

test('what an agent is sent: quartiles withheld under names and summaries only, a field an agent shaped refused; a turn that sub-clusters and reads the table', async t => {
  const page = await openPage(t);
  const catalog = getActionCatalog();
  const tools = toolIndexOf(catalog);
  await page.act('compute.score-genes', { gene_list: { name: 'set', genes: ['g0', 'g1', 'g2'] }, flavor: 'mean' });
  const called = async (args, scope) => {
    const { result } = await runToolCall({ actions: page.dispatcher, tools, name: 'compute_result', args, agent: 'Claude', turn: 'turn-by', signal: null, scopeOf: () => scope });
    return result;
  };
  const open = resultValueOf((await called({ result: 'obs/set', by: 'cell_type' }, { summariesOnly: false })).content[0].text);
  const guarded = await called({ result: 'obs/set', by: 'cell_type' }, { summariesOnly: true });
  const sent = resultValueOf(guarded.content[0].text);
  assert.deepEqual(sent.by[0].columns, ['group', 'cells', 'mean', 'without_value']);
  assert.deepEqual(sent.by[0].rows, open.by[0].rows.map(row => [row[0], row[1], row[2], row[6]]));
  const note = guarded.content[0].text.slice(guarded.content[0].text.lastIndexOf('[Cellucid:'));
  assert.ok(['median', 'q25', 'q75'].every(name => note.includes(name)) && note.includes('left out'), `the agent is told what was left out: ${note}`);
  const shaped = await called({ result: 'obs/set', by: 'cell_type' }, { summariesOnly: true, shaped: { field: key => key === 'cell_type', page: () => false } });
  assert.equal(shaped.isError, true);
  assert.match(shaped.content[0].text, /whose groups an agent made by naming cells/);

  // The chat's agent, played by the scripted provider, under the switch: it sub-clusters a category and reads the
  // refinement by the field, then a gene score's table by it; every call answers, the sub-clustering is its turn's step.
  const replies = [
    { text: 'Refining alpha.', calls: [{ name: 'compute_leiden', args: { restrict_to: { field: 'cell_type', categories: ['alpha'] } } }] },
    { text: 'Reading it by cell type.', calls: [{ name: 'compute_result', args: { result: 'obs/leiden_R', by: 'cell_type' } }] },
    { text: 'And the score.', calls: [{ name: 'compute_result', args: { result: 'obs/set', by: 'leiden_R' } }] },
    { text: 'alpha splits in two or more clusters; the other cell types keep theirs.' },
  ];
  const sentTo = [];
  const provider = createScriptedProvider({ agent: 'Claude', reply: messages => { sentTo.push(messages); return replies.shift(); } });
  const conversation = createConversation({ id: 'chat-by', now: 1 });
  appendMessage(conversation, { role: 'user', text: 'Split alpha and tell me how it splits.', turn: 'turn-1', at: 2 });
  const ended = await runAgentTurn({
    conversation, provider, key: null, model: { id: 'scripted', contextTokens: null, outputTokens: null }, system: 'Work in Cellucid.',
    tools: mcpToolsOf(catalogDocument(catalog)), toolIndex: tools, actions: page.dispatcher, turn: 'turn-1', signal: new AbortController().signal,
    onChange: () => {}, win: null, random: () => 0.5, scopeOf: () => ({ summariesOnly: true }),
  });
  assert.equal(ended.ended, 'end');
  const results = conversation.messages.filter(message => message.role === 'tool').flatMap(message => message.results);
  assert.deepEqual(results.map(each => [each.name, each.isError]), [['compute_leiden', false], ['compute_result', false], ['compute_result', false]]);
  const table = resultValueOf(results[1].content[0].text).by[0];
  assert.deepEqual(table.rows, crossedRows(await storedColumn(page, 'obs/leiden_R', 'leiden_R')));
  // The score by the refinement's clusters: one row a cluster, its mean sent and its quartiles not.
  const scores = resultValueOf(results[2].content[0].text).by[0];
  const refined = await storedColumn(page, 'obs/leiden_R', 'leiden_R');
  assert.deepEqual([scores.columns, scores.of], [['group', 'cells', 'mean', 'without_value'], refined.categories.length]);
  const steps = [...page.history.active.steps.values()].filter(step => step.by?.turn === 'turn-1');
  assert.deepEqual(steps.map(step => step.type), ['compute.leiden']);
  assert.equal(sentTo.length, 4, 'each result went back to the model');
});
