/**
 * Genome heatmap: what the page draws of a table of copy number along the
 * genome, what it says of it, what it writes as a file, and how it follows
 * the results of Compute.
 *
 * - The table (`compute/genome-table.js`): its groups, chromosomes and arms,
 *   and a group's mean on an arm.
 * - The picture (`analysis/copy-number/genome-picture.js`,
 *   `plots/types/genome-heatmap.js`): the groups and chromosomes chosen, the
 *   normal cells last, a color range that is the same on either side of 0;
 *   every square stands for its windows, at any width, and never for two
 *   arms.
 * - The file (`genome-arms.js`): every window shown, once, by the columns the
 *   run wrote.
 * - The page (`ui/analysis-types/genome-heatmap-ui.js`) on real runs of
 *   Compute: what is told of any page that draws a table of Compute's is held
 *   by `analysis-communication.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { openResultPage } from './helpers/computed-result-page.mjs';
import { FIELD_RUNS } from './helpers/method-runs.mjs';
import './helpers/plot-figures.mjs';
import { until } from './helpers/until.mjs';

globalThis.HTMLElement ??= class HTMLElement {};

const { genomeTable } = await import('../assets/js/app/compute/genome-table.js');
const { getActions } = await import('../assets/js/app/actions/index.js');
const { armsByField } = await import('../assets/js/app/analysis/copy-number/arms-by-field.js');
const { armRows, windowsCsvSteps } = await import('../assets/js/app/analysis/copy-number/genome-arms.js');
const { armAt, genomePicture } = await import('../assets/js/app/analysis/copy-number/genome-picture.js');
const { WHAT_IT_SAYS, statisticsOf, wordsOf } = await import('../assets/js/app/analysis/copy-number/genome-words.js');
const { GENOME_HEATMAP_OPTIONS } = await import('../assets/js/app/analysis/options/genome-heatmap-options.js');
const { default: genomeHeatmap, squareAt } = await import('../assets/js/app/analysis/plots/types/genome-heatmap.js');
const { widestOf } = await import('../assets/js/app/analysis/plots/text-measure.js');
const { GenomeHeatmapUI } = await import('../assets/js/app/analysis/ui/analysis-types/genome-heatmap-ui.js');

const GROUPS = Object.freeze(['T cell', 'none here', 'tumor A', 'tumor B', 'fibroblast']);
/** The windows of each arm of a made genome, in its order: chromosome 1 of two arms, 2 of one, X of two. */
const GENOME = Object.freeze([['1', '1p', 5], ['1', '1q', 7], ['2', '2', 1], ['X', 'Xp', 2], ['X', 'Xq', 4]]);
const WINDOWS = 19;

/**
 * A made table as Compute keeps one (`uns['cnv']`): four groups of cells of
 * the five of their field; tumor A gains 1q, tumor B loses X, the normal
 * types next to nothing.
 */
function madeTable() {
  const rows = [];
  [0, 2, 3, 4].forEach(group => {
    let window = 0;
    for (const [chromosome, arm, count] of GENOME) {
      for (let at = 0; at < count; at++, window++) {
        const change = group === 2 && arm === '1q' ? 0.3 : group === 3 && chromosome === 'X' ? -0.2 : 0;
        rows.push({ group, chromosome, arm, start: window * 1000 + 1, end: window * 1000 + 5000, genes: 100 - (window % 3), mean: change + ((group + window) % 5 - 2) / 1000 });
      }
    }
  });
  const text = name => {
    const texts = [...new Set(rows.map(row => row[name]))].sort();
    return { name, kind: 'text', codes: Uint32Array.from(rows, row => texts.indexOf(row[name])), texts };
  };
  const numbers = name => ({ name, kind: 'numbers', values: Float64Array.from(rows, row => row[name]) });
  return { rows, table: genomeTable({ table: { columns: [{ name: 'group', kind: 'labels', codes: Int32Array.from(rows, row => row.group) }, text('chromosome'), text('arm'), ...['start', 'end', 'genes', 'mean'].map(numbers)] } }, GROUPS) };
}

const MADE = madeTable();
const READ = Object.freeze({
  result: 'uns/cnv', field: 'cell_type', cells: [], normal: { field: 'cell_type', categories: ['T cell', 'fibroblast'] }, arms: 'cnv_arms', table: MADE.table, notes: ['One note'],
  record: { params: { dynamic_threshold: 1.5 }, quiet_width: 0.02, n_genes: 700, positions: { name: 'positions', version: '116', license: 'MIT', license_url: 'https://a.licence', citation: 'A paper (2020). https://a.paper' } },
});
const only = (...ids) => ({ mode: 'subset', ids });
const shownOf = (given = {}, read = READ, table = read.table) => {
  const options = { ...GENOME_HEATMAP_OPTIONS.defaults({}), ...given };
  return { read, field: read.field, table, options, picture: genomePicture({ table, field: read.field, normal: read.normal }, options) };
};
const drawnRows = ({ picture }) => picture.rows.map(({ name }) => name);
/** The rows of the made table a picture shows, in its order. */
const windowsShown = ({ picture: { rows, columns } }) => rows.flatMap(({ name }) => {
  const own = MADE.rows.filter(row => GROUPS[row.group] === name);
  return [...columns].map(window => own[window]);
});

test('a table is its groups with cells, its chromosomes and their arms, and a group\'s mean on an arm is that of the arm\'s windows', () => {
  const { table, rows } = MADE;
  assert.deepEqual(table.groups, ['T cell', 'tumor A', 'tumor B', 'fibroblast']);
  assert.deepEqual([table.windows, table.chromosomes], [WINDOWS, [{ name: '1', from: 0, to: 12 }, { name: '2', from: 12, to: 13 }, { name: 'X', from: 13, to: 19 }]]);
  assert.deepEqual(table.arms.map(({ name, chromosome, to, from }) => [chromosome, name, to - from]), GENOME.map(arm => [...arm]));
  table.groups.forEach((name, group) => table.arms.forEach((arm, at) => {
    const own = rows.filter(row => GROUPS[row.group] === name && row.arm === arm.name).map(({ mean }) => mean);
    assert.ok(Math.abs(table.armMeans[group * table.arms.length + at] - own.reduce((sum, mean) => sum + mean, 0) / own.length) < 1e-12);
  }));
});

test('the normal cells stand last whatever the order, and are parted only where the rows are of their field', () => {
  assert.deepEqual([drawnRows(shownOf()), shownOf().picture.others], [['tumor A', 'tumor B', 'T cell', 'fibroblast'], 2]);
  assert.deepEqual(drawnRows(shownOf({ chromosomes: only('X'), order: 'change' })).slice(0, 2), ['tumor B', 'tumor A']);
  assert.deepEqual(drawnRows(shownOf({ rows: only('fibroblast', 'tumor B') })), ['tumor B', 'fibroblast']);
  const elsewhere = shownOf({}, { ...READ, field: 'sample' });
  assert.deepEqual([drawnRows(elsewhere), elsewhere.picture.others], [MADE.table.groups, 4]);
});

test('the colors reach as far on either side of 0, by what is drawn or as asked', () => {
  const sizes = windowsShown(shownOf()).map(({ mean }) => Math.abs(mean)).sort((a, b) => a - b);
  const { picture } = shownOf();
  assert.equal(picture.limit, sizes[Math.floor(0.99 * sizes.length)]);
  assert.equal(picture.beyond, sizes.at(-1) > picture.limit);
  assert.deepEqual((({ limit, beyond }) => [limit, beyond])(shownOf({ limit: 0.1 }).picture), [0.1, true]);
  assert.deepEqual((({ limit, beyond }) => [limit, beyond])(shownOf({ limit: 5 }).picture), [5, false]);
  // The names of the bar's two ends stand whole within the plot, however narrow, where they are widest: colors with windows beyond them.
  for (const width of [90, 200, 300]) {
    const cut = shownOf({ limit: 0.051 }).picture;
    const [{ colorbar }] = genomeHeatmap.buildTraces(cut, {}, null, { width, height: genomeHeatmap.panelRoom(cut, { width }).height });
    assert.deepEqual(colorbar.ticktext, ['≤ −0.051', '0', '≥ +0.051']);
    assert.ok(colorbar.len > 0 && colorbar.len + widestOf(colorbar.ticktext, colorbar.tickfont) <= width, `the ends of the color bar at ${width} px`);
  }
});

test('every square drawn is the mean of its windows in its group, of one arm, and a press on it finds that arm; at any width', () => {
  for (const width of [90, 300, 1200]) {
    for (const given of [{}, { chromosomes: only('1', 'X') }, { rows: only('tumor A', 'tumor B') }]) {
      const shown = shownOf(given);
      const { picture } = shown;
      const viewport = { width, height: genomeHeatmap.panelRoom(picture, { width }).height };
      const [trace] = genomeHeatmap.buildTraces(picture, {}, null, viewport);
      const layout = genomeHeatmap.buildLayout(picture, {}, null, viewport);
      const own = windowsShown(shown);
      const squares = trace.z.filter(row => row.some(value => value !== null));
      assert.equal(squares.length, picture.rows.length);
      let across = 0;
      trace.z.forEach((row, at) => {
        if (row.every(value => value === null)) return;
        const y = (trace.y[at] + trace.y[at + 1]) / 2;
        row.forEach((value, column) => {
          const [from, to] = [trace.x[column], trace.x[column + 1]];
          const place = squareAt(picture, { x: (from + to) / 2, y });
          assert.equal(picture.rows[place.row].name, picture.rows[squares.indexOf(row)].name);
          const windows = own.slice(place.row * picture.columns.length + from, place.row * picture.columns.length + to);
          assert.ok(Math.abs(value - windows.reduce((sum, { mean }) => sum + mean, 0) / windows.length) < 1e-12);
          assert.deepEqual([...new Set(windows.map(({ arm }) => arm))], [picture.table.arms[armAt(picture, place.column)].name]);
          assert.ok(trace.customdata[at][column].includes(windows[0].arm));
          across = Math.max(across, windows.length);
        });
      });
      assert.ok(across === 1 || width === 90);
      assert.deepEqual([trace.zmin, trace.zmax], [-picture.limit, picture.limit]);
      for (const { name } of picture.rows) assert.ok([...(layout.yaxis.ticktext ?? []), ...layout.annotations.map(({ text }) => text)].some(text => text.startsWith(name.slice(0, 3))), `${name} is named at ${width} px`);
    }
  }
  const { picture } = shownOf();
  assert.equal(squareAt(picture, { x: 1, y: 2.5 }), null, 'the caption is no group');
});

test('in the groups of another field, an arm is the mean of its cells\' own means and as wide as its windows; a cell outside the run counts nowhere', async () => {
  const { arms } = MADE.table;
  const cells = arms.map((_, arm) => Float32Array.from([1, 3, NaN, -2, 5], value => value + arm / 8));
  let steps = 0;
  const table = await armsByField(MADE.table, { codes: Uint8Array.from([1, 1, 1, 0, 255]), categories: ['b', 'a', 'none here'] }, async name => cells[arms.findIndex(arm => arm.name === name)], { yieldIfSliceSpent: () => { steps++; } });
  assert.equal(steps, arms.length, 'the thread can be handed back after every arm, by one clock for them all');
  assert.deepEqual(table.groups, ['b', 'a']);
  assert.deepEqual([...table.means], [...arms.map((_, arm) => -2 + arm / 8), ...arms.map((_, arm) => 2 + arm / 8)]);
  const shown = shownOf({ chromosomes: only('1', 'X') }, { ...READ, field: 'clone' }, table);
  assert.deepEqual([...shown.picture.edges], [0, 5, 12, 14, 18]);
  assert.equal(wordsOf(shown).text, '2 groups · 4 arms');
  assert.deepEqual(armRows(shown).map(({ windows }) => windows).sort((a, b) => a - b), [2, 2, 4, 4, 5, 5, 7, 7]);
  const viewport = { width: 300, height: genomeHeatmap.panelRoom(shown.picture, { width: 300 }).height };
  const [trace] = genomeHeatmap.buildTraces(shown.picture, {}, null, viewport);
  assert.deepEqual(trace.x, [0, 5, 12, 14, 18]);
  assert.deepEqual(squareAt(shown.picture, { x: 13, y: 0.9 }), { row: 0, column: 2 });
});

test('it says which cells were normal and that it is no measurement of DNA, wherever it is read', () => {
  const shown = shownOf({ chromosomes: only('1') });
  const { text, facts } = wordsOf(shown);
  assert.equal(text, '4 groups · 12 windows');
  assert.equal(facts.find(({ label }) => label === 'Normal cells').value, '"T cell" and "fibroblast" of cell_type, below the line.');
  assert.ok(facts.find(({ label }) => label === 'Most changed').value.startsWith('1q in tumor A (+0.3)'));
  for (const said of [facts, statisticsOf(shown)]) {
    assert.equal(said.at(-1).value, WHAT_IT_SAYS);
    assert.ok(said.some(({ label, value }) => label === 'Note' && value === 'One note'));
  }
  assert.equal(wordsOf(shownOf({ rows: only() })).text, 'No group is chosen');
  assert.equal(wordsOf(shownOf({ chromosomes: only() })).text, 'No chromosome is chosen');
});

test('the file holds every window shown, once, as the run wrote it', async () => {
  const shown = shownOf({ chromosomes: only('1', '2'), rows: only('tumor A', 'T cell') });
  const steps = windowsCsvSteps(shown, ['whose']);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const [credit, header, ...lines] = (await step.value.text()).trimEnd().split('\n');
  const columns = ['chromosome', 'arm', 'start', 'end', 'genes', 'mean'];
  assert.deepEqual([credit, header], ['# whose', ['group', ...columns].join(',')]);
  assert.deepEqual(lines, windowsShown(shown).map(row => [GROUPS[row.group], ...columns.map(name => row[name])].join(',')));
});

test('the page draws a run\'s table as it is, an agent reads its arms, and a press colors the cells by one', async t => {
  const page = await openResultPage(t, { UI: GenomeHeatmapUI, modeId: 'genomeHeatmap' });
  const { ui, drawn } = page;
  assert.equal(ui._getRunBlocker(ui.getOptions()), 'Run Copy number first');
  ui._openSource();
  assert.deepEqual(page.opened, [['scores', 'copy-number']], 'its form, of the several of the row');
  await assert.rejects(page.act('analysis.result', { analysis: 'genome-heatmap' }), error => error.code === 'analysis-no-result' && error.message.includes('compute_copy_number'));

  await page.act('compute.copy-number', { ...FIELD_RUNS.find(([method]) => method === 'copy-number')[1]({ types: 'types' }), groupby: 'types' });
  await page.settled();
  const { picture, read } = drawn.at(-1).shown;
  assert.deepEqual([picture.rows.map(({ name }) => name), picture.others], [['gamma', 'delta', 'alpha', 'beta'], 2]);
  const said = await page.act('analysis.result', { analysis: 'genome-heatmap', top: 100 });
  assert.deepEqual(said.columns, ['group', 'arm', 'mean', 'windows', 'normal']);
  assert.deepEqual(said.rows, armRows(drawn.at(-1).shown).map(({ group, arm, mean, windows, normal }) => [group, arm, mean, windows, normal]));
  assert.deepEqual(said.about.cautions, [`It says: ${WHAT_IT_SAYS}`]);
  assert.deepEqual(said.of, { fields: ['types'], pages: [] });

  const pressed = [];
  t.after(getActions().provide('color.by', params => { pressed.push(params.field); return {}; }));
  ui._pressedMark(drawn.at(-1), { x: 0.5, y: 0.5 });
  await until(() => pressed.length > 0, 'the cells colored by the arm');
  assert.deepEqual(pressed, [{ source: 'obs', key: `${read.arms}[${read.table.arms[0].name}]` }]);
  assert.equal((await page.adapter.getObsFieldData(pressed[0].key)).kind, 'continuous');

  // The rows stand as the legend of their field lists the groups, the normal cells last still.
  const order = ['beta', 'delta', 'alpha', 'gamma'];
  await page.act('category.order', { field: { source: 'obs', key: 'types' }, order });
  ui.onFieldsChanged();
  await page.settled();
  assert.deepEqual(drawn.at(-1).shown.picture.rows.map(({ name }) => name), ['delta', 'gamma', 'beta', 'alpha']);
  assert.deepEqual(ui._getOptionsContext().groupsFor({ key: 'rows' }, ui.getOptions()).map(({ name }) => name), order);
  await page.history.undo();

  await page.act('category.rename', { field: { source: 'obs', key: 'types' }, category: 'alpha', name: 'A cells' });
  ui.onFieldsChanged();
  await page.settled();
  assert.deepEqual(drawn.at(-1).shown.picture.rows.map(({ name, normal }) => [name, normal]).slice(2), [['A cells', true], ['beta', true]], 'normal under the name they have now');

  await page.act('analysis.genome-heatmap.set', { options: { by: 'condition' } });
  await page.settled();
  const byCondition = drawn.at(-1).shown;
  assert.deepEqual([byCondition.field, byCondition.picture.rows.map(({ name }) => name), byCondition.table.genes], ['condition', byCondition.table.groups, null]);
  assert.deepEqual((await page.act('analysis.result', { analysis: 'genome-heatmap' })).of.fields, ['condition']);
});
