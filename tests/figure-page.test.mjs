/**
 * The figure page (`app/figure-page/`): panels in rows at a printed size,
 * each with the picture it keeps, and the one file they make.
 *
 * The page is driven here through its actions over an export and a plot
 * engine that write small SVGs of the size asked, so what is asked of them,
 * and when, is seen; the walk in a browser
 * (`tests/browser/figure-page.spec.mjs`) has the real ones.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { panelMarkup, pageSvg } from '../assets/js/app/figure-page/compose.js';
import { changesSince, dataNow, plotReads, viewReads } from '../assets/js/app/figure-page/data-record.js';
import { createFigurePage } from '../assets/js/app/figure-page/index.js';
import { EMPTY_PAGE, LETTER_STRIP_MM, PANEL_GAP_MM, markOf, panelNamed, panelsOf, placePage, placeUnder, placesToMove, rowsOf, rowsWithMoved, sharesWithBorder, withPanels } from '../assets/js/app/figure-page/page.js';
import { createFigureDomain } from '../assets/js/app/state/domains/figure.js';
import { withDefaults } from '../assets/js/app/actions/schema.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { releaseResidentMemory } from '../assets/js/data/memory-budget.js';

const near = (actual, expected, by = 0.15) => assert.ok(Math.abs(actual - expected) <= by, `${actual} is not ${expected} (± ${by})`);

/** An SVG as a view's or a plot's renderer writes one: its own clip, gradient and references, and what it is of. */
const svgOf = (words, width, height) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width / 96 * 25.4}mm" height="${height / 96 * 25.4}mm" viewBox="0 0 ${width} ${height}" style="fill: none" class="main-svg">`
  + `<defs><clipPath id="clip_single"><rect width="${width}" height="${height}"/></clipPath><linearGradient id='g1'><stop offset="0"/></linearGradient></defs>`
  + `<g clip-path="url(#clip_single)" style="fill: url(&quot;#g1&quot;)"><text data-note="1 > 0 # one">${words}</text><use xlink:href="#clip_single"/><path style="fill: url('#g1')" d="M0,0"/></g></svg>`;

/** A page over an export and plots that record what they are asked to draw. */
function setUp({ target = {}, history = null } = {}) {
  const handlers = {};
  const drawn = [];
  // `gone`: how many drawings from now on find that what they were to draw is no longer there.
  const shown = { color: 'cell_type', gone: 0, highlighted: false, cells: null, categories: [], fields: [] };
  let changed = () => {};
  const catalog = getActionCatalog();
  const page = createFigurePage({
    actions: { provide(type, handler) { handlers[type] = handler; return () => { delete handlers[type]; }; } },
    state: { pointCount: 10, getActiveViewId: () => 'live', getFieldForView: () => ({ key: shown.color }), get obsData() { return { fields: shown.fields }; } },
    viewer: { hasLayout: () => true, getSnapshotViews: () => [], getLiveViewHidden: () => false, getViewLayout: () => ({ mode: 'single', liveViewHidden: false }), getViewName: () => null },
    getHistory: () => history,
    getFigureExport: () => ({
      captureViewPanel: async () => {
        const words = shown.color;
        return {
          held: { positions: new Float32Array(300) },
          highlighted: shown.highlighted,
          categories: shown.categories,
          draw: async ({ width, height }) => {
            if (shown.gone > 0) {
              shown.gone -= 1;
              return null;
            }
            drawn.push({ words, width, height });
            return { blob: new Blob([svgOf(words, width, height ?? width)]), legendMovedBelow: false, namesLeftOut: width < 200 ? 2 : 0, cells: shown.cells };
          },
        };
      },
    }),
    analysisTarget: () => async ({ analysis, in: where = 'panel' }) => ({
      title: 'Dot plot', of: { kind: 'analysis', analysis, in: where, pages: [], fields: [], label: '' }, changes: [], again: 'Run it again', otherVersion: null, notes: [], colors: [],
      drawing: async () => ({ drawing: { plotType: 'dotplot', pageData: {}, options: {} } }), ...target,
    }),
    diagnosticTarget: () => null,
    plotFile: async (_drawing, { size, title }) => {
      const px = mm => Math.round(mm / 25.4 * 96);
      // It needs 100 mm across for its names.
      const width = Math.max(px(size.width), px(100));
      drawn.push({ words: title, width: px(size.width), height: px(size.height) });
      return { image: new Blob([svgOf(title, width, px(size.height))]), width: 0, height: 0, larger: false, note: size.width < 45 ? '4 of 9 names fit below the plot' : null };
    },
    datasetName: () => 'Heart',
    onDatasetChange: listener => { changed = listener; return () => {}; },
  });
  /** An action as the dispatcher runs it: its parameters checked and filled in, and the step it records. */
  async function act(type, params = {}) {
    const step = { params };
    const outcome = await handlers[type](withDefaults(catalog.get(type).params, params), { signal: null, meta: null, stepWith: next => { step.params = next; } });
    return { outcome, step: step.params };
  }
  return { page, act, drawn, shown, openAnother: () => changed() };
}

test('a page places its panels in rows: shares of the width, letters in reading order, a text without one', async () => {
  const { act, page } = setUp();
  assert.equal((await act('figure.panel.add', { panel: 'umap' })).outcome.letter, 'a');
  await act('figure.panel.add', { panel: 'genes', row: 1, share: 2 });
  await act('figure.panel.add', { text: 'Cells of 14 donors.\nEach a point.', panel: 'legend' });
  await act('figure.panel.add', { panel: 'low', height: 30 });

  const placed = page.placed();
  const [first, text, last] = placed.rows;
  assert.deepEqual(placed.rows.flatMap(row => row.panels.map(panel => panel.letter)), ['a', 'b', null, 'c']);
  const free = 183 - PANEL_GAP_MM;
  near(first.panels[0].width, free / 3);
  near(first.panels[1].width, (free * 2) / 3);
  near(first.panels[1].x, free / 3 + PANEL_GAP_MM);
  near(first.height, 60 + LETTER_STRIP_MM);
  // A text is as high as its lines and stands where the row begins; the row below it follows.
  assert.deepEqual(text.panels[0].lines, ['Cells of 14 donors.', 'Each a point.']);
  near(text.y, first.height + PANEL_GAP_MM);
  near(text.height, 2 * 1.3 * 7 / 72 * 25.4);
  near(last.y, text.y + text.height + PANEL_GAP_MM);
  near(placed.height, last.y + 30 + LETTER_STRIP_MM);

  await act('figure.page.set', { letters: 'upper' });
  assert.deepEqual(page.placed().rows.flatMap(row => row.panels.map(panel => panel.letter)), ['A', 'B', null, 'C']);
  await act('figure.page.set', { letters: 'none' });
  near(page.placed().rows[0].height, 60);
});

test('a panel is put before any other, at a row\'s end or in a row of its own: the pointer and the keyboard have the same places', () => {
  const panel = id => ({ id, share: 1, of: { kind: 'text' }, title: id, text: id, picture: null, drawn: null, reads: null, data: null });
  const pageOf = rows => ({ ...EMPTY_PAGE, rows: rows.map(ids => ({ height: 30, panels: ids.map(panel) })) });
  const page = pageOf([['a', 'b', 'c'], ['d']]);
  const cases = [
    ['a', { row: 0, at: 2 }, [['b', 'a', 'c'], ['d']]],
    ['a', { row: 0, at: 3 }, [['b', 'c', 'a'], ['d']]],
    ['c', { row: 0, at: 0 }, [['c', 'a', 'b'], ['d']]],
    ['b', { row: 1, at: 0 }, [['a', 'c'], ['b', 'd']]],
    ['b', { row: 1, at: null }, [['a', 'c'], ['b'], ['d']]],
    ['b', { row: 2, at: null }, [['a', 'c'], ['d'], ['b']]],
    ['d', { row: 0, at: 3 }, [['a', 'b', 'c', 'd']]],
    // Where it stands already: before itself, after itself, a row of its own around its own row.
    ['b', { row: 0, at: 1 }, null], ['b', { row: 0, at: 2 }, null], ['d', { row: 1, at: null }, null], ['d', { row: 2, at: null }, null],
  ];
  for (const [id, to, rows] of cases) assert.deepEqual(rowsWithMoved(page, id, to), rows, `${id} to ${JSON.stringify(to)}`);

  // Each place offered makes other rows, and moving again and again reaches every arrangement of three panels.
  const seen = new Set();
  const left = [[['a', 'b', 'c']]];
  while (left.length > 0) {
    const rows = left.pop();
    if (seen.has(JSON.stringify(rows))) continue;
    seen.add(JSON.stringify(rows));
    for (const id of ['a', 'b', 'c']) {
      const places = placesToMove(pageOf(rows), id);
      assert.equal(new Set(places.map(place => JSON.stringify(place.rows))).size, places.length);
      left.push(...places.map(place => place.rows));
    }
  }
  assert.equal(seen.size, 6 * 4, 'six orders, each cut into rows four ways');

  // A line marks each place, and the point on that line is for it.
  const placed = placePage(page, { wrap: text => [text] });
  for (const { row, at } of placesToMove(page, 'd')) {
    const mark = markOf(placed, { row, at });
    assert.deepEqual(placeUnder(placed, { x: mark.x + mark.width / 2, y: mark.y + mark.height / 2 }), { row, at });
  }
  assert.deepEqual(placeUnder(placed, { x: 5, y: placed.height + 40 }), { row: 2, at: null }, 'under the page: a row of its own at its end');
});

test('a border between two panels moves their widths alone, never under the least a picture has', async () => {
  const { page, act } = setUp();
  for (const id of ['a', 'b', 'c']) await act('figure.panel.add', { panel: id, ...(id === 'a' ? {} : { row: 1 }) });
  const widths = () => page.placed().rows[0].panels.map(panel => panel.width);
  const before = widths();
  await act('figure.page.set', { shares: sharesWithBorder(page.value(), { row: 0, at: 0, by: 20, least: 10 }) });
  const after = widths();
  near(after[0], before[0] + 20, 0.3);
  near(after[1], before[1] - 20, 0.3);
  near(after[2], before[2], 0.3);
  await act('figure.page.set', { shares: sharesWithBorder(page.value(), { row: 0, at: 1, by: 500, least: 10 }) });
  near(widths()[2], 10, 0.3);
  // Shares go with the rows given in the same step; a list that does not fit them is refused.
  await act('figure.page.set', { rows: [['c'], ['a', 'b']], shares: [[1], [3, 1]] });
  assert.deepEqual(page.value().rows.map(row => row.panels.map(panel => panel.share)), [[1], [3, 1]]);
  await assert.rejects(act('figure.page.set', { shares: [[1, 1], [1]] }), { code: 'figure-page-shares' });
});

test('a panel keeps what it was drawn of: laid out again at another size it is the same picture, whatever the view shows by then', async () => {
  const { act, page, drawn, shown } = setUp();
  const { step } = await act('figure.panel.add');
  assert.deepEqual(step, { panel: 'p1' }, 'the step names the panel');
  const px = mm => Math.round(mm / 25.4 * 96);
  assert.deepEqual(drawn.splice(0), [{ words: 'cell_type', width: px(183), height: px(60) }]);

  shown.color = 'CD3E';
  await act('figure.panel.add', { row: 1 });
  // The first is drawn again for half the row, of what it was; the second of what the view shows now.
  assert.deepEqual(drawn.splice(0).map(({ words, width }) => ({ words, width })), [{ words: 'cell_type', width: px(89.5) }, { words: 'CD3E', width: px(89.5) }]);
  assert.match(new TextDecoder().decode(panelNamed(page.value(), 'p1').picture.svg), /cell_type/);

  // Rows that leave every place as it is draw nothing.
  await act('figure.page.set', { rows: [['p2', 'p1']] });
  assert.deepEqual(drawn, []);
  assert.deepEqual(panelsOf(page.value()).map(panel => panel.id), ['p2', 'p1']);

  await act('figure.panel.set', { panel: 'p1', draw: true });
  assert.deepEqual(drawn.map(each => each.words), ['CD3E'], 'drawn again, it shows what its view does now');
});

test('a picture that cannot be drawn again is scaled into a narrower place, never stretched into a wider one, and the page says so', async () => {
  const { act, page, drawn } = setUp();
  await act('figure.panel.add');
  releaseResidentMemory('all');
  drawn.length = 0;
  await act('figure.page.set', { width: 91.5 });
  assert.deepEqual(drawn, []);
  const narrow = page.placed().rows[0].panels[0];
  near(narrow.scale, 0.5, 0.005);
  near(narrow.width, 91.5);
  assert.match((await page.described()).rows[0].panels[0].notes[0], /^It was drawn as 183 × 60 mm and stands scaled to 50%: draw it again/);
  await act('figure.page.set', { width: 250 });
  assert.equal(page.placed().rows[0].panels[0].scale, 1);
  near(page.placed().rows[0].panels[0].width, 183);
});

test('a view whose cloud changed before it was drawn is taken again; one drawn already keeps its picture, and the page says so', async () => {
  const { act, page, drawn, shown } = setUp();
  shown.gone = 1;
  await act('figure.panel.add');
  assert.equal(drawn.splice(0).length, 1);
  shown.gone = 1;
  await act('figure.page.set', { width: 91.5 });
  assert.deepEqual(drawn, []);
  near(page.placed().rows[0].panels[0].scale, 0.5, 0.005);
  assert.match((await page.described()).rows[0].panels[0].notes[0], /draw it again/);
  await act('figure.panel.set', { panel: 'p1', draw: true });
  assert.equal(page.placed().rows[0].panels[0].scale, 1);
});

test('a plot that needs more room than its place is scaled to it and says so, as a panel says which names it has no room for; its row grows to a picture higher than it', async () => {
  const { act, page } = setUp();
  await act('figure.panel.add', { analysis: 'dotplot', panel: 'dots', height: null });
  assert.equal(page.placed().rows[0].panels[0].scale, 1);
  await act('figure.panel.add', { row: 1, panel: 'umap' });
  await act('figure.page.set', { width: 89 });
  const [dots] = page.placed().rows[0].panels;
  near(dots.width, (89 - PANEL_GAP_MM) / 2);
  near(dots.scale, 0.425, 0.005);
  const { rows } = await page.described();
  assert.deepEqual(rows[0].panels.map(panel => panel.notes[0]), ['4 of 9 names fit below the plot.', 'Drawn without 2 names over groups. They find no room beside the others: a larger figure, or smaller text for Centroids (Text sizes), has more.']);
  assert.match(rows[0].panels[0].notes[1], /^It needs 100 × 28 mm for its names, so it is scaled to 42% of that/);
  assert.deepEqual(rows[0].panels[0].of, { kind: 'analysis', analysis: 'dotplot', in: 'panel' });
});

test('what the page cannot do is refused before it changes: a stale result, a picture under 10 mm, rows that leave a panel out', async () => {
  const stale = setUp({ target: { changes: ['The open cells changed since this result.'] } });
  await assert.rejects(stale.act('figure.panel.add', { analysis: 'dotplot' }), { code: 'analysis-result-stale', message: /The open cells changed since this result\. Run it again to add it\.$/ });
  const { act, page } = setUp();
  await assert.rejects(act('figure.panel.add', { analysis: 'dotplot', text: 'x' }), { code: 'figure-panel-one-source' });
  await assert.rejects(act('figure.panel.add', { row: 2 }), { code: 'no-such-figure-row' });
  await assert.rejects(act('figure.page.export'), { code: 'figure-page-empty' });
  await act('figure.panel.add');
  await act('figure.panel.add', { row: 1 });
  const before = page.value();
  await assert.rejects(act('figure.panel.add', { panel: 'p1' }), { code: 'figure-panel-taken' });
  await assert.rejects(act('figure.page.set', { width: 20 }), { code: 'figure-panel-too-narrow' });
  await assert.rejects(act('figure.page.set', { rows: [['p1', 'p3', 'p1']] }), { code: 'figure-page-rows', message: /"p2" is not named .*no panel "p3"; "p1" is named twice/ });
  await assert.rejects(act('figure.page.set', { heights: [10, 20] }), { code: 'figure-page-heights' });
  await assert.rejects(act('figure.panel.set', { panel: 'p1', text: 'x' }), { code: 'figure-panel-no-text' });
  await assert.rejects(act('figure.panel.remove', { panel: 'p9' }), { code: 'no-such-figure-panel', message: 'The figure page has no panel "p9"; it has "p1" and "p2".' });
  assert.equal(page.value(), before);
});

test('another dataset starts with an empty page, and a value put back draws nothing', async () => {
  const { act, page, drawn, openAnother } = setUp();
  await act('figure.panel.add');
  const kept = page.value();
  openAnother();
  assert.equal(page.value(), EMPTY_PAGE);
  drawn.length = 0;
  page.restore(kept);
  assert.equal(page.value(), kept);
  assert.deepEqual(drawn, []);
});

test('a panel\'s markup on the page is its own file\'s, ids aside, and no id is on the page twice', async () => {
  const { act, page } = setUp();
  await act('figure.panel.add', { panel: 'umap' });
  await act('figure.panel.add', { panel: 'umap2', row: 1 });
  await act('figure.panel.add', { text: 'n < 3 & more', panel: 'text' });
  const value = page.value();
  const svg = pageSvg(value, page.placed(), { title: 'Heart figure' });

  for (const id of ['umap', 'umap2']) {
    const own = new TextDecoder().decode(panelNamed(value, id).picture.svg);
    const body = own.slice(own.indexOf('>') + 1, own.lastIndexOf('</svg>'));
    const start = svg.indexOf('>', svg.indexOf(`<g id="${id}"`)) + 1;
    const placed = svg.slice(start, start + body.length + 40);
    assert.equal(placed.replaceAll(`${id}-`, '').slice(0, body.length), body);
  }
  const ids = [...svg.matchAll(/\sid=["']([^"']+)["']/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids, ['umap', 'umap-clip_single', 'umap-g1', 'umap2', 'umap2-clip_single', 'umap2-g1']);
  const named = [...svg.matchAll(/(?:url\((?:&quot;|')?|href=")#([\w-]+)/g)].map(([, id]) => id);
  assert.equal(named.length, 8);
  assert.ok(named.every(id => ids.includes(id)), named.join());
  // The root's own style goes with its group; its size and its namespaces are the page's.
  assert.match(svg, /<g id="umap" transform="translate\(0 15\.118\)" style="fill: none">/);
  assert.match(svg, /^<svg [^>]*width="183mm" height="[\d.]+mm" viewBox="0 0 691\.654 [\d.]+">/);
  assert.match(svg, />n &lt; 3 &amp; more<\/text>/);
  assert.throws(() => panelMarkup('no picture', 'a-', ''), { code: 'figure-page-picture' });

  // A plot's file is in units of its own, more an inch than the page's: it stands at its printed size all the same.
  const umap = panelNamed(value, 'umap');
  const finer = new TextDecoder().decode(umap.picture.svg).replace(/viewBox="0 0 (\S+) (\S+)"/, (_, width, height) => `viewBox="0 0 ${1.25 * width} ${1.25 * height}"`);
  const plot = withPanels(value, panel => (panel.id === 'umap' ? { ...panel, picture: { ...panel.picture, svg: new TextEncoder().encode(finer) } } : panel));
  assert.match(pageSvg(plot, page.placed(), { title: 'Heart figure' }), /<g id="umap" transform="translate\(0 15\.118\) scale\(0\.8\)"/);
});

/** What the history shows, by domain, as `shownShape` answers it. */
const shapes = change => {
  const values = {
    cells: { open: null, genes: null },
    computed: { results: [], inputs: {} },
    mapping: { expression: 'X', geneNames: '_index', log1p: null, modality: null },
    expression: { normalize: true, log1p: true },
    'field-overlays': { renamedFields: [], renamedCategories: [], deletedFields: [], userFields: [] },
    views: { views: [{ embedding: { key: 'X_umap', columns: [0, 1] } }] },
    'active-field': { views: [{ source: 'obs', key: 'leiden' }] },
    highlights: { active: 'page_1', pages: [{ id: 'page_1', name: 'Page 1', groups: [{ enabled: true, cells: { $array: 'uint32:3:aa' } }] }] },
    analysis: { windows: [], docked: { openMode: null, modes: {} } },
    ...change,
  };
  return domain => values[domain];
};

test('a panel is out of date when the data under its picture is another, or a category it shows has another color, never for what it does not show', async () => {
  const plain = { highlighted: false, categories: [0, 2], name: 'live' };
  let leiden = ['red', 'green', 'blue'];
  const legend = field => (field.key === 'leiden' ? leiden : null);
  const reads = viewReads(0, shapes(), plain);
  assert.deepEqual(reads, { arrays: ['obs/leiden', 'obsm/X_umap'], fields: [{ source: 'obs', key: 'leiden' }], colors: [{ field: { source: 'obs', key: 'leiden' }, view: 'live', categories: [0, 2] }], pages: [], genes: false, result: null });
  const then = await dataNow(reads, shapes(), legend);
  const since = async change => changesSince(then, await dataNow(reads, shapes(change), legend));

  assert.deepEqual(await since({}), []);
  // The view colored by something else, genes read otherwise, a page changed: none of it is in the picture.
  assert.deepEqual(await since({ 'active-field': { views: [{ source: 'var', key: 'CD3E' }] }, expression: { normalize: false, log1p: false }, highlights: { active: null, pages: [] } }), []);
  assert.deepEqual(await since({ cells: { open: { n: 5 }, genes: null } }), ['other cells are open']);
  const names = entries => ({ 'field-overlays': { renamedFields: [], renamedCategories: entries, deletedFields: [], userFields: [] } });
  assert.deepEqual(await since(names([{ source: 'obs', field: 'leiden', category: '3', name: 'B cells' }])), ['a field or a category was renamed, or its order changed']);
  assert.deepEqual(await since(names([{ source: 'obs', field: 'phase', category: 'S', name: 'Synthesis' }])), []);
  const result = { id: 'r1', recipe: {}, elements: [{ slot: 'obs', key: 'leiden', modality: null, digest: 'd1' }] };
  assert.deepEqual(await since({ computed: { results: [result], inputs: {} } }), ['a result it shows was computed again']);
  // Of its categories, the two it draws; given back, their colors are its own again; of other groups at the same places, no color is said.
  leiden = ['red', 'black', 'blue'];
  assert.deepEqual(await since({}), []);
  leiden = ['red', 'black', 'black'];
  assert.deepEqual(await since({}), ['a category it shows has another color now']);
  assert.deepEqual(await since({ computed: { results: [result], inputs: {} } }), ['a result it shows was computed again']);
  leiden = ['red', 'green', 'blue'];
  assert.deepEqual(await since({}), []);

  const gene = viewReads(0, shapes({ 'active-field': { views: [{ source: 'var', key: 'CD3E' }] } }), plain);
  assert.deepEqual([gene.genes, gene.fields, gene.colors], [true, [], []]);
  assert.deepEqual(changesSince(await dataNow(gene, shapes(), legend), await dataNow(gene, shapes({ expression: { normalize: false, log1p: true } }), legend)), ['gene values are read differently']);

  // The highlighted cells it draws are in the picture, those of the page that was active: another page made active leaves them true.
  const highlighted = viewReads(0, shapes(), { ...plain, highlighted: true });
  assert.deepEqual(highlighted, { ...reads, pages: ['page_1'] });
  const drawn = await dataNow(highlighted, shapes(), legend);
  const [first] = shapes()('highlights').pages;
  const pages = change => shapes({ highlights: { active: 'page_2', pages: [{ ...first, ...change }, { id: 'page_2', name: 'Page 2', groups: [] }] } });
  assert.deepEqual(changesSince(drawn, await dataNow(highlighted, pages({}), legend)), []);
  assert.deepEqual(changesSince(drawn, await dataNow(highlighted, pages({ groups: [{ enabled: true, cells: { $array: 'uint32:3:bb' } }] }), legend)), ['a highlight page it shows holds other cells']);
});

test('a view\'s panel says which of its cells the frame leaves out, and that it is out of date once others are highlighted', async () => {
  let highlights = shapes()('highlights');
  const { act, page, shown } = setUp({ history: { shownShape: domain => (domain === 'highlights' ? highlights : shapes()(domain)) } });
  const asked = () => page.described().then(({ rows }) => rows[0].panels.map(({ notes, out_of_date }) => [notes, out_of_date]));
  shown.cells = { outside: 1846, drawn: 3000 };
  shown.highlighted = true;
  await act('figure.panel.add', { panel: 'umap' });
  assert.deepEqual(await asked(), [[['The frame of Figure export leaves out 1,846 of its 3,000 cells.'], []]]);
  highlights = { ...highlights, pages: [{ ...highlights.pages[0], groups: [] }] };
  assert.deepEqual((await asked())[0][1], ['a highlight page it shows holds other cells']);
  shown.cells = { outside: 0, drawn: 3000 };
  shown.highlighted = false;
  await act('figure.panel.set', { panel: 'umap', draw: true });
  assert.deepEqual(await asked(), [[[], []]]);
});

test('every panel out of date is drawn again in one step; one that cannot be keeps its picture and says why', async () => {
  let open = null;
  const target = {};
  const { act, page, drawn, shown } = setUp({ target, history: { shownShape: domain => (domain === 'cells' ? { open, genes: null } : shapes()(domain)) } });
  await act('figure.panel.add', { panel: 'umap' });
  await act('figure.panel.add', { analysis: 'dotplot', panel: 'dots', row: 1 });
  await act('figure.panel.add', { text: 'Ten cells.', panel: 'words' });
  const stale = async () => (await page.described()).rows.flatMap(row => row.panels).filter(panel => panel.out_of_date.length > 0).map(panel => panel.panel);
  const pictures = () => Object.fromEntries(panelsOf(page.value()).map(panel => [panel.id, panel.picture]));
  assert.deepEqual(await stale(), []);
  drawn.length = 0;
  assert.deepEqual((await act('figure.page.set', { draw: true })).outcome.drawn, []);
  assert.deepEqual(drawn, []);

  [open, shown.color] = [{ n: 5 }, 'phase'];
  assert.deepEqual(await stale(), ['umap', 'dots']);
  target.changes = ['Other cells are open.'];
  const before = pictures();
  const { outcome } = await act('figure.page.set', { draw: true });
  assert.deepEqual([outcome.drawn, outcome.left], [['umap'], [{ panel: 'dots', letter: 'b', title: 'Dot plot', why: 'The result of Dot plot is out of date: Other cells are open. Run it again to add it.' }]]);
  assert.deepEqual(drawn.map(({ words }) => words), ['phase']);
  assert.notEqual(pictures().umap, before.umap);
  assert.equal(pictures().dots, before.dots);
  assert.deepEqual(await stale(), ['dots']);
  // Only what cannot be drawn is left: said as a refusal, the page as it was.
  await assert.rejects(act('figure.page.set', { draw: true }), { code: 'figure-page-not-drawn' });
  target.changes = [];
  await act('figure.page.set', { draw: true });
  assert.deepEqual(await stale(), []);
});

test('a new color puts every panel that shows its category out of date, one press draws them all again, and given back it leaves none', async () => {
  const target = { colors: [{ field: 'leiden', names: ['1', '2'] }] };
  const { act, page, drawn, shown } = setUp({ target, history: { shownShape: shapes() } });
  const field = { key: 'leiden', kind: 'category', categories: ['1', '2', '3'], _categoryColors: Uint8Array.from({ length: 9 }, (_, at) => at) };
  const colored = (category, value) => {
    field._categoryColors = field._categoryColors.slice();
    field._categoryColors[3 * category] = value;
  };
  [shown.fields, shown.categories] = [[field], [0, 1, 2]];
  await act('figure.panel.add', { panel: 'umap' });
  await act('figure.panel.add', { analysis: 'signature', panel: 'scores' });
  const stale = async () => (await page.described()).rows.flatMap(row => row.panels).filter(panel => panel.out_of_date.length > 0).map(panel => [panel.panel, ...panel.out_of_date]);
  assert.deepEqual(await stale(), []);
  // The plot has no group of the third.
  colored(2, 200);
  assert.deepEqual(await stale(), [['umap', 'a category it shows has another color now']]);
  colored(2, 6);
  assert.deepEqual(await stale(), []);
  colored(1, 200);
  assert.deepEqual(await stale(), [['umap', 'a category it shows has another color now'], ['scores', 'a category it shows has another color now']]);
  drawn.length = 0;
  assert.deepEqual((await act('figure.page.set', { draw: true })).outcome.drawn, ['umap', 'scores']);
  assert.equal(drawn.length, 2);
  assert.deepEqual(await stale(), []);
});

test('a page that changes while it is read is described as it was when asked', async () => {
  const { act, page } = setUp({ history: { shownShape: shapes() } });
  await act('figure.panel.add', { panel: 'umap' });
  await act('figure.panel.add', { analysis: 'dotplot', panel: 'dots' });
  const before = await page.described();
  const asked = page.described();
  await act('figure.panel.remove', { panel: 'dots' });
  await act('figure.page.set', { width: 89, letters: 'none' });
  assert.deepEqual(await asked, before);
});

test('an analysis\'s panel reads what its settings and its result name', async () => {
  const held = {
    settings: { selectedPages: ['page_1'], config: { dataSource: { type: 'gene_expression', variable: 'CD3E' } }, options: { compare: 'pages', groupBy: '' } },
    result: null,
  };
  const shape = shapes({ analysis: { windows: [], docked: { openMode: 'detailed', modes: { detailed: held } } } });
  const none = () => null;
  const reads = plotReads({ kind: 'analysis', analysis: 'detailed', in: 'panel', fields: [] }, shape, []);
  assert.equal(reads.genes, true);
  assert.deepEqual(reads.pages, ['page_1']);
  const then = await dataNow(reads, shape, none);
  const cut = shapes({ analysis: shape('analysis'), highlights: { active: 'page_1', pages: [{ id: 'page_1', name: 'Page 1', groups: [] }] } });
  assert.deepEqual(changesSince(then, await dataNow(reads, cut, none)), ['a highlight page it shows holds other cells']);
  assert.deepEqual(plotReads({ kind: 'diagnostic', result: 'obs/leiden', fields: ['leiden'] }, shape, []), { arrays: ['obs/leiden'], fields: [{ source: 'obs', key: 'leiden' }], colors: [], pages: [], genes: false, result: null });
});

test('two values of the page are the same when their panels are of the same thing at the same size, and a change is said a line each', async () => {
  const { act, page } = setUp();
  await act('figure.panel.add', { panel: 'umap' });
  const first = page.value();
  await act('figure.panel.set', { panel: 'umap', draw: true });
  const again = page.value();
  const domain = createFigureDomain({ figurePage: page });
  assert.notEqual(first.rows[0].panels[0].drawn, again.rows[0].panels[0].drawn);
  assert.deepEqual(domain.canonical(first), domain.canonical(again));
  assert.deepEqual(domain.describe(first, again), ['Figure page: a drawn again']);
  assert.deepEqual(domain.describe(domain.absent(), first), ['Figure page: a added (cell_type)']);
  await act('figure.panel.add', { text: 'Note', panel: 'note' });
  await act('figure.page.set', { rows: [['note', 'umap']], width: 120 });
  assert.deepEqual(domain.describe(again, page.value()), ['Figure page: "Note" added (Note)', 'Figure page: 120 mm wide (was 183)']);
  assert.throws(() => domain.restore({ rows: null }), { code: 'figure-page-to-restore' });
});

test('a page read on another machine stands where it stood', async () => {
  const { act, page } = setUp();
  await act('figure.panel.add');
  await act('figure.panel.add', { row: 1, share: 0.5 });
  const wrap = text => [text];
  assert.deepEqual(placePage(structuredClone(page.value()), { wrap }), placePage(page.value(), { wrap }));
});
