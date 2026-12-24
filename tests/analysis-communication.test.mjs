/**
 * Communication: what the page draws of a table of ligand-receptor
 * interactions, what it says of it, what it writes as a file, and how it
 * follows the results of Compute.
 *
 * - The picture (`analysis/communication/communication-picture.js`): the
 *   counts of a matrix, and the strongest interactions with the pairs of
 *   types they are strongest in, are those a plain search of the same rows
 *   gives, of one result and of two; every mark is its row's.
 * - The words (`communication-words.js`): two results are said to be two
 *   rankings and no test wherever they are shown together.
 * - The file (`communication-table.js`): every row that passes, once, with
 *   the columns the run wrote.
 * - The page (`ui/analysis-types/communication-ui.js`) on real runs of
 *   Compute: it says what to do while there is no result, follows a run, a
 *   renamed cell type, an undo and a result out of date, and an agent reads
 *   and exports what it shows. Its drawing is noted instead of made.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { byEarlier } from './helpers/earlier-code.mjs';

const { filterOf, interactionsPicture, typesPicture } = await import('../assets/js/app/analysis/communication/communication-picture.js');
const { interactionRows, interactionsCsvSteps, pairsCsvSteps } = await import('../assets/js/app/analysis/communication/communication-table.js');
const { WHAT_IT_SAYS, statisticsOf, wordsOf } = await import('../assets/js/app/analysis/communication/communication-words.js');
const { COMMUNICATION_OPTIONS } = await import('../assets/js/app/analysis/options/communication-options.js');
const { CommunicationUI } = await import('../assets/js/app/analysis/ui/analysis-types/communication-ui.js');
const { INTERACTIONS_METHOD, RANKINGS, interactionTable } = await import('../assets/js/app/compute/interactions.js');
const { keptCatalog } = await import('../assets/js/data/kept/catalog.js');
const { removeComputedResults } = await import('../assets/js/data/kept/computed-results.js');
const { openResultPage } = await import('./helpers/computed-result-page.mjs');
const { madeInteractions } = await import('./helpers/interactions.mjs');
const { until } = await import('./helpers/until.mjs');
const { INTERACTION_LIST } = await import('./helpers/method-runs.mjs');

globalThis.HTMLElement ??= class HTMLElement {};

const EVERY = Object.freeze({ mode: 'all' });
const only = (...ids) => ({ mode: 'subset', ids });

/** One made result as the page holds it, with its rows (`madeInteractions`). */
function sideOf(name, options) {
  const made = madeInteractions(options);
  const read = { result: `uns/${name}`, field: 'cell_type', cells: [], list: { name: 'a list', version: '1', license: 'MIT', license_url: 'https://a.licence', citation: 'A paper (2020). https://a.paper' }, notes: [`${name} has few cells`] };
  return { rows: made.rows, made, side: { name, table: interactionTable(made.spec, made.names), shuffles: options?.shuffled === false ? null : 40, read } };
}
const names = row => `${row.ligand_complex} → ${row.receptor_complex}`;
const pair = row => `${row.source} → ${row.target}`;

test('the matrix counts what passes from each type to each other, of two results over the same types, and holds no count of a type a result has not', () => {
  const [first, second] = [sideOf('one'), sideOf('two', { seed: 11, types: ['T', 'NK'] })];
  const filter = filterOf({ show: 'pairs', from: only('B'), to: EVERY, maxSpecificity: 0.4 }, null);
  assert.equal(filter.from, null, 'the matrix always shows every type: a person comes back to it from a few');
  for (const made of [[first], [first, second]]) {
    const picture = typesPicture(made.map(({ side }) => side), filter);
    assert.deepEqual(picture.groups, ['B →', 'T →', 'NK →']);
    assert.deepEqual(picture.genes, made.flatMap(() => ['→ B', '→ T', '→ NK']));
    picture.color.forEach((count, at) => {
      const [column, row] = [Math.floor(at / 3), at % 3];
      const { from, to } = picture.pairAt(column, row);
      const { rows } = made[Math.floor(column / 3)];
      const between = rows.filter(each => each.source === from && each.target === to);
      const passing = between.filter(each => each.specificity_rank <= 0.4);
      const held = [from, to].every(type => rows.some(each => each.source === type || each.target === type));
      assert.equal(count, held ? passing.length : NaN, `${from} to ${to}`);
      assert.ok(picture.hover[at].includes(!held ? 'not in this result' : between.length === 0 ? 'no interaction' : `${passing.length === between.length ? '' : `${passing.length} of `}${between.length} interaction`), picture.hover[at]);
    });
  }
});

/** What a plain search says is shown: the interactions by their strongest passing row, then the pairs of types. */
function searched(made, { rankBy, top, passes }) {
  const { column, small } = RANKINGS[rankBy];
  const weight = row => (Number.isNaN(row[column]) ? Infinity : small ? row[column] : -row[column]);
  const strongest = (entries, keyOf) => {
    const best = new Map();
    for (const row of entries) if (!best.has(keyOf(row)) || weight(row) < weight(best.get(keyOf(row)))) best.set(keyOf(row), row);
    return best;
  };
  const passing = made.map(({ rows }) => rows.filter(passes));
  const interactions = strongest(passing.flat(), names);
  const shown = [...interactions].sort((a, b) => weight(a[1]) - weight(b[1])).slice(0, top).map(([name]) => name);
  // Of each result, the pair an interaction is strongest in comes before every other pair.
  const needed = new Set(passing.flatMap(rows => [...strongest(rows.filter(row => shown.includes(names(row))), names).values()].map(pair)));
  const pairs = strongest(passing.flat().filter(row => shown.includes(names(row))), pair);
  const across = [...pairs].sort((a, b) => Number(needed.has(b[0])) - Number(needed.has(a[0])) || weight(a[1]) - weight(b[1])).slice(0, top).map(([name]) => name);
  return { shown, across, of: { interactions: interactions.size, pairs: pairs.size } };
}

test('the strongest interactions, the pairs they are strongest in and every mark are those a plain search of the rows finds', () => {
  const [first, second] = [sideOf('one'), sideOf('two', { seed: 11 })];
  for (const made of [[first], [first, second]]) {
    for (const rankBy of ['magnitude', 'specificity']) {
      for (const top of [3, 100]) {
        const options = { show: 'interactions', from: EVERY, to: only('T', 'NK'), maxSpecificity: 0.5, rankBy, top };
        const picture = interactionsPicture(made.map(({ side }) => side), filterOf(options, null), options);
        const expected = searched(made, { rankBy, top, passes: row => row.target !== 'B' && row.specificity_rank <= 0.5 });
        const what = `${made.length} result(s) by ${rankBy}, top ${top}`;
        assert.deepEqual(picture.sets.map(({ name }) => name), expected.shown, what);
        assert.deepEqual(picture.of, expected.of, what);
        const across = picture.columns.filter((_, at) => at % made.length === 0).map(({ name }) => (made.length === 1 ? name : name.replace(/ · one$/, '')));
        assert.deepEqual([...across].sort(), [...expected.across].sort(), what);
        const width = picture.columns.length;
        picture.marks.forEach((mark, at) => {
          const [y, x] = [Math.floor(at / width), at % width];
          const row = made[x % made.length].rows.find(each => names(each) === expected.shown[y] && pair(each) === across[Math.floor(x / made.length)]);
          assert.equal(mark?.row, row === undefined ? undefined : made[x % made.length].rows.indexOf(row));
          if (row === undefined) return assert.ok(Number.isNaN(picture.strength[at]) && picture.facts[at] === null);
          assert.equal(picture.strength[at], row.specificity_rank);
          assert.ok(Math.abs(picture.effect[at] + Math.log10(row.magnitude_rank)) < 1e-9);
        });
      }
    }
  }
});

test('one pair of types is drawn as bars, by CellPhoneDB\'s mean with a p that is never nothing; a result without shuffles leaves the p out of both', () => {
  const [shuffled, plain] = [sideOf('one'), sideOf('two', { shuffled: false })];
  const options = { show: 'interactions', from: only('B'), to: only('T'), maxSpecificity: null, rankBy: 'cellphonedb', top: 20 };
  const picture = interactionsPicture([shuffled.side], filterOf(options, null), options);
  assert.equal(picture.layout, 'bars');
  assert.equal(picture.strengthLabel, 'CellPhoneDB p');
  const rowOf = at => shuffled.rows[picture.marks[at].row];
  picture.effect.forEach((mean, at) => assert.deepEqual([mean, picture.strength[at]], [rowOf(at).lr_means, Math.max(rowOf(at).cellphone_pvals, 1 / 40)]));
  const both = interactionsPicture([shuffled.side, plain.side], filterOf(options, null), options);
  assert.deepEqual([both.layout, both.strengthLabel], ['dots', 'Specificity rank']);
});

/** What is shown of `made` by `options`, as the page puts it together. */
function shownOf(made, given) {
  const options = { ...COMMUNICATION_OPTIONS.defaults({}), ...given };
  const sides = made.map(({ side }) => side);
  const filter = filterOf(options, null);
  return { sides, filter, options, of: options.show === 'pairs' ? null : interactionsPicture(sides, filter, options).of };
}

/** What the line's (i) says of two results side by side; undefined where it says nothing. */
const besideWords = shown => wordsOf(shown).facts.find(({ label }) => label === 'Side by side')?.value;

test('two results are two rankings and no test, on the line, behind it and in the expanded view; one says nothing of the kind', () => {
  const [first, second] = [sideOf('one'), sideOf('two', { seed: 11 })];
  for (const show of ['pairs', 'interactions']) {
    const two = shownOf([first, second], { show });
    assert.equal(wordsOf(two).text, 'Two rankings, not a test');
    assert.match(besideWords(two), /no test/);
    assert.equal(statisticsOf(two).find(({ label }) => label === 'Side by side')?.value, besideWords(two));
    assert.deepEqual(statisticsOf(two).filter(({ href }) => href !== undefined), [{ label: 'License', value: 'MIT', href: 'https://a.licence' }, { label: 'Cite', value: 'A paper (2020).', href: 'https://a.paper' }], 'the terms of the list both read, once');
    assert.deepEqual(statisticsOf(two).filter(({ label }) => label === 'Note').map(({ value }) => value), ['one: one has few cells', 'two: two has few cells']);
    const one = shownOf([first], { show });
    assert.ok(besideWords(one) === undefined && !statisticsOf(one).some(({ label }) => label === 'Side by side'));
    for (const said of [one, two]) assert.equal(wordsOf(said).facts.at(-1).value, WHAT_IT_SAYS);
  }
  const passing = first.rows.filter(row => row.specificity_rank <= 0.05).length;
  assert.equal(wordsOf(shownOf([first], {})).text, `${passing} of ${first.rows.length} interactions`);
  assert.equal(wordsOf(shownOf([first], { maxSpecificity: null })).text, `${first.rows.length} interactions · 3 types`);
  assert.equal(wordsOf(shownOf([first], { maxSpecificity: 0 })).text, 'No interaction passes');
});

/** The whole of a `*CsvSteps` as text, a line each. */
async function linesOf(steps) {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return (await step.value.text()).trimEnd().split('\n');
}

test('the file holds every row that passes, once, with the columns the run wrote; of two results each line says whose it is', async () => {
  const [first, second] = [sideOf('one'), sideOf('two', { seed: 11, shuffled: false })];
  const wholeOf = ({ made }) => ({ names: made.names, columns: made.spec.table.columns });
  const one = shownOf([first], { show: 'interactions', maxSpecificity: 0.5 });
  const [credit, header, ...lines] = await linesOf(interactionsCsvSteps(one, [wholeOf(first)], ['whose']));
  const columns = first.made.spec.table.columns.map(({ name }) => name);
  assert.deepEqual([credit, header], ['# whose', columns.join(',')]);
  const passing = first.rows.filter(row => row.specificity_rank <= 0.5);
  assert.deepEqual(lines, passing.map(row => columns.map(name => String(row[name])).join(',')));

  const two = shownOf([first, second], { show: 'interactions', maxSpecificity: null });
  const [, both, ...every] = await linesOf(interactionsCsvSteps(two, [first, second].map(wholeOf), ['whose']));
  assert.equal(both, ['result', ...columns].join(','));
  assert.deepEqual(['uns/one', 'uns/two'].map(name => every.filter(line => line.startsWith(`${name},`)).length), [first.rows.length, second.rows.length]);
  assert.equal(new Set(interactionRows(two).map(({ side, row }) => `${side}/${row}`)).size, first.rows.length + second.rows.length);
  assert.ok(every.filter(line => line.startsWith('uns/two')).every(line => line.endsWith(',')), 'the column only the other has is empty');

  const [, ofPairs, ...pairs] = await linesOf(pairsCsvSteps(shownOf([first], { maxSpecificity: null }), ['whose']));
  assert.equal(ofPairs, 'source,target,interactions');
  assert.equal(pairs.reduce((sum, line) => sum + Number(line.split(',')[2]), 0), first.rows.length);
});

/** The Communication page over a real Compute (`helpers/computed-result-page.mjs`). */
async function openPage(t) {
  const page = await openResultPage(t, { UI: CommunicationUI, modeId: 'communication' });
  return { ...page, run: (given = {}) => page.act('compute.liana', { groupby: 'types', resource: INTERACTION_LIST, n_perms: 40, ...given }) };
}

const refusal = code => ({ name: 'ActionRefused', code });

test('the page says what to do while there is no result, draws one the moment it is computed, and follows a new name, a run again and an undo', async t => {
  const page = await openPage(t);
  const { ui, drawn } = page;
  assert.deepEqual([ui._getRunBlocker(ui.getOptions()), ui.getLastResult(), ui._hasRun()], ['Run Ligand-receptor first', null, false]);
  await assert.rejects(page.act('analysis.result', { analysis: 'communication' }), refusal('analysis-no-result'));
  await assert.rejects(page.act('analysis.export', { analysis: 'communication' }), refusal('analysis-no-result'));

  const { result } = await page.run();
  await page.settled();
  assert.equal(ui._getRunBlocker(ui.getOptions()), null);
  assert.deepEqual([drawn.length, drawn[0].plotType], [1, 'dotplot']);
  const listed = await page.act('compute.interactions', { show: 'pairs', top: 100 });
  const read = await page.act('analysis.result', { analysis: 'communication', top: 100 });
  assert.deepEqual([read.columns, read.rows], [listed.columns, listed.rows], 'the panel and Compute\'s read say the same');
  assert.deepEqual(read.of, { fields: ['types'], pages: [] });

  await page.act('category.rename', { field: { source: 'obs', key: 'types' }, category: 'alpha', name: 'A cells' });
  ui.onFieldsChanged();
  await page.settled();
  assert.ok(drawn.at(-1).data.groups.includes('A cells →') && !drawn.at(-1).data.groups.includes('alpha →'));

  // The types stand as their field lists them, across and down, with the counts that are theirs.
  const countsOf = ({ data }) => new Map(data.groups.flatMap((from, row) => data.genes.map((to, column) => [`${from}${to}`, data.color[column * data.groups.length + row]])));
  const before = drawn.at(-1);
  const types = before.data.groups.map(name => name.slice(0, -2)).reverse();
  await page.act('category.order', { field: { source: 'obs', key: 'types' }, order: types });
  ui.onFieldsChanged();
  await page.settled();
  const { data } = drawn.at(-1);
  assert.deepEqual([data.groups, data.genes], [types.map(type => `${type} →`), types.map(type => `→ ${type}`)]);
  assert.deepEqual(ui._getOptionsContext().groupsFor(null, ui.getOptions()).map(({ name }) => name), types);
  assert.deepEqual(new Map([...countsOf(drawn.at(-1))].sort()), new Map([...countsOf(before)].sort()));
  await page.history.undo();

  assert.ok(page.computed.value().results.some(({ id }) => id === result));
  await page.history.undo();
  await page.history.undo();
  await page.settled();
  assert.deepEqual([ui.getLastResult(), ui._getRunBlocker(ui.getOptions())], [null, 'Run Ligand-receptor first']);
});

test('a cell type the page is set to follows a new name; one its result does not have is said and nothing is drawn of it, clusters of another run among them; an action may name only those there are', async t => {
  const page = await openPage(t);
  const { ui } = page;
  const only = type => ({ mode: 'subset', ids: [type] });
  await page.run();
  await page.settled();
  await page.act('analysis.communication.set', { options: { show: 'interactions', maxSpecificity: null, from: only('alpha') } });
  assert.notEqual(ui.getLastResult(), null);
  await assert.rejects(page.act('analysis.communication.set', { options: { from: only('Alpha') } }), error => error.code === 'no-such-category' && isDeepStrictEqual(error.missing, { kind: 'category', name: 'Alpha', field: 'types' }) && error.message.startsWith('From: "uns/liana_res" has no cell type "Alpha"; its cell types are "alpha", '));
  assert.deepEqual(ui.getOptions().from, only('alpha'));

  // The type, then its field, called otherwise: the same choice, drawn as before.
  await page.act('category.rename', { field: { source: 'obs', key: 'types' }, category: 'alpha', name: 'A cells' });
  ui.onFieldsChanged();
  await page.act('field.rename', { field: { source: 'obs', key: 'types' }, name: 'Cell types' });
  ui.onFieldsChanged();
  await page.settled();
  assert.deepEqual([ui.getLastResult() !== null, ui.runBlocker(), ui.getOptions().from], [true, null, only('A cells')]);

  // Clusters by their numbers: a result of those another run made has others, whatever their numbers.
  await page.act('compute.leiden', { key_added: 'leiden' });
  await page.run({ groupby: 'leiden' });
  await page.settled();
  const missing = 'From: 1 missing. "uns/liana_res" has no cell type "A cells". Choose again.';
  assert.deepEqual([ui.getLastResult(), ui.runBlocker(), ui.getOptions().from], [null, missing, only('A cells')]);
  await assert.rejects(page.act('analysis.result', { analysis: 'communication' }), { message: missing });
  await page.act('analysis.communication.set', { options: { from: only('1') } });
  assert.equal(ui.runBlocker(), null);
  const leiden = { field: { source: 'obs', key: 'leiden' }, category: '1' };
  await page.act('category.rename', { ...leiden, name: 'Mine' });
  ui.onFieldsChanged();
  await page.act('compute.leiden', { key_added: 'leiden', random_state: 4 });
  await page.act('category.rename', { ...leiden, name: 'Another' });
  ui.onFieldsChanged();
  await page.settled();
  assert.deepEqual([ui.getLastResult() !== null, ui.runBlocker(), ui.getOptions().from], [true, null, only('Mine')], 'the result is of the clusters it was run on, which it keeps, by the names they had');
  const { types } = await page.act('compute.interactions', { top: 1 });
  assert.deepEqual([types.includes('Mine'), types.includes('Another')], [true, false]);
  assert.ok((await ui.getStanding()).reasons.some(reason => reason.startsWith('The groups of "leiden" it read were replaced since')));
  await page.run({ groupby: 'leiden' });
  await page.settled();
  assert.deepEqual([ui.getLastResult(), ui.runBlocker()], [null, 'From: new clusters. Cluster "Mine" of "uns/liana_res" is not the cluster this was set up with. Choose again.']);
  await page.act('analysis.communication.set', { options: { from: only('Another') } });
  assert.deepEqual([ui.getLastResult() !== null, ui.runBlocker()], [true, null]);

  // Called otherwise, the clusters are the ones they were, and those of another run are others.
  await page.act('field.rename', { field: { source: 'obs', key: 'leiden' }, name: 'Clusters' });
  ui.onFieldsChanged();
  await page.settled();
  assert.deepEqual([ui.getLastResult() !== null, ui.runBlocker()], [true, null]);
  await page.act('compute.leiden', { key_added: 'leiden' });
  await page.run({ groupby: 'Clusters' });
  await page.settled();
  assert.deepEqual([ui.getLastResult(), ui.runBlocker()], [null, 'From: new clusters. Cluster "Another" of "uns/liana_res" is not the cluster this was set up with. Choose again.']);
});

test('two results stand beside each other by the cells each was run on; one removed is said by name, and nothing of it stays drawn', async t => {
  const page = await openPage(t);
  const { ui, drawn } = page;
  const condition = name => ({ field: 'condition', categories: [name] });
  await page.run({ cells: condition('control'), key_added: 'pairs_control' });
  await page.run({ cells: condition('treated'), key_added: 'pairs_treated' });
  await page.settled();
  assert.equal(drawn.at(-1).shown.sides[0].read.result, 'uns/pairs_treated', 'left to itself it shows the newest');
  await page.act('analysis.communication.set', { options: { beside: 'uns/pairs_control', show: 'interactions', maxSpecificity: null } });
  const { shown, data } = drawn.at(-1);
  assert.deepEqual(shown.sides.map(({ name }) => name), ['treated', 'control']);
  assert.ok(data.columns.every(({ name }, at) => name.endsWith(at % 2 === 0 ? ' · treated' : ' · control')));
  const read = await page.act('analysis.result', { analysis: 'communication', top: 1000 });
  assert.equal(read.columns[0], 'result');
  assert.deepEqual(read.about.cautions, [`Side by side: ${besideWords(shown)}`, `It says: ${WHAT_IT_SAYS}`], 'an agent is told as a person is');
  for (const name of ['treated', 'control']) {
    const alone = await page.act('compute.interactions', { result: `uns/pairs_${name}`, max_specificity_rank: null, top: 1000 });
    assert.deepEqual(read.rows.filter(([side]) => side === name).map(row => row.slice(1)), alone.rows);
  }
  await assert.rejects(page.act('analysis.communication.set', { options: { result: 'uns/pairs_control' } }), refusal('analysis-value-not-taken'));
  await assert.rejects(page.act('analysis.communication.set', { options: { result: 'uns/none' } }), refusal('analysis-value-not-taken'));

  await page.act('compute.remove', { result: 'uns/pairs_control' });
  await page.settled();
  assert.deepEqual([ui.getLastResult(), ui.runBlocker()], [null, 'Second result: no longer here']);
});

test('the notification of a run, and the result\'s own Show, open the page on it, and values that are not in this browser are asked for there', async t => {
  const page = await openPage(t);
  const { ui, drawn } = page;
  await page.run({ key_added: 'first' });
  const [first] = page.compute.interactions.rows();
  await page.run({ key_added: 'second', n_perms: 30 });
  await until(() => page.offers.length === 2, 'both runs told');
  assert.deepEqual(page.offers.map(({ label }) => label), ['Show', 'Show']);
  await page.act('analysis.communication.set', { options: { result: 'uns/first' } });
  page.offers[1].run();
  await until(() => drawn.at(-1)?.shown.sides[0].read.result === 'uns/second', 'the second result drawn');
  const [shows, ...others] = page.compute.showActions(page.compute.results().find(row => row.id === first.id));
  assert.deepEqual([shows.label, shows.type, shows.params, others], ['Show', 'analysis.communication.set', { show: true, options: { result: 'uns/first' } }, []]);
  await page.act(shows.type, shows.params);
  assert.equal(drawn.at(-1).shown.sides[0].read.result, 'uns/first');

  // This browser lets its values go: read again, they are not here.
  await page.history.undo();
  await page.history.undo();
  await page.history.undo();
  const kept = (await keptCatalog(page.disk.environment).list()).find(each => each.id === first.id);
  assert.deepEqual(await removeComputedResults([`result:${kept.path}`], page.disk.environment), { removed: 1, held: 0 });
  await page.history.redo();
  await page.settled();
  assert.equal(ui._getRunBlocker(ui.getOptions()), 'Not computed in this browser');
  await assert.rejects(page.act('analysis.result', { analysis: 'communication' }), { code: 'analysis-no-result' });
  const made = new Promise(resolve => {
    const stop = page.computed.subscribe(() => {
      if (page.computed.statusOf(first.id)?.made !== true) return;
      stop();
      resolve();
    });
  });
  ui._asked(ui.getOptions()).way.onClick();
  await made;
  await page.settled();
  assert.deepEqual([ui._getRunBlocker(ui.getOptions()), ui.getLastResult().shown.sides[0].read.result], [null, 'uns/first']);
});

test('a result out of date is said with Compute\'s reasons and is not exported', async t => {
  const page = await openPage(t);
  const { ui } = page;
  const mine = await page.act('field.duplicate', { field: { source: 'obs', key: 'types' }, name: 'mine' });
  assert.ok(mine);
  await page.run({ groupby: 'mine' });
  await page.settled();
  assert.deepEqual(await ui.getStanding(), { reasons: [], changes: [], another: false });
  await page.act('category.merge', { field: { source: 'obs', key: 'mine' }, category: 'alpha', into: 'beta' });
  await page.settled();
  const [row] = page.compute.interactions.rows();
  assert.equal(row.stale, true);
  assert.deepEqual(await ui.getStanding(), { reasons: row.staleReasons, changes: row.staleReasons, another: false });
  await assert.rejects(page.act('analysis.export', { analysis: 'communication' }), error => error.code === 'analysis-result-stale' && error.message.endsWith('Run Ligand-receptor again to export it.'));
});

test('a result of another version of Cellucid says so and is exported as it was made, by its name beside another', async t => {
  const page = await openPage(t);
  const { ui } = page;
  await byEarlier([INTERACTIONS_METHOD], () => page.run({ key_added: 'first' }));
  await page.settled();
  const [{ otherVersion }] = page.compute.interactions.rows();
  assert.match(otherVersion.words, /of another version of Cellucid$/);
  assert.deepEqual([ui.otherVersion(), await ui.getStanding()], [otherVersion, { reasons: [otherVersion.reason], changes: [], another: false }]);
  assert.ok((await new Blob([(await ui.tableFile()).csv]).text()).includes(`# ${otherVersion.words}.`));
  await page.run({ key_added: 'second', n_perms: 30 });
  await page.act('analysis.communication.set', { options: { result: 'uns/second', beside: 'uns/first' } });
  assert.deepEqual(ui.otherVersion(), { words: `first: ${otherVersion.words}`, reason: `first: ${otherVersion.reason}` });
});
