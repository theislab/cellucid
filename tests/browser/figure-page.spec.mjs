/**
 * The figure page (`app/figure-page/`) as it is made and kept: a view, an
 * analysis's plot and a text on one page.
 *
 * - Each of its actions is one step of the history that changes only the
 *   page: undo puts every part of the state back exactly, redo gives it again.
 * - Saved in a session file and opened in another tab, it is the same page
 *   with the same pictures, drawn by nobody again.
 * - Its files are read back, not looked at: the SVG is in millimetres at the
 *   page's size with its text as text, and holds each category's color as
 *   the view shows it; the PNG has the pixels of its size at its resolution,
 *   which it says, and the same color where the SVG has it. What the page
 *   looks like beside the panels' own files is
 *   `tests/figure-page.test.mjs`'s.
 *
 * And its window (`app/ui/modules/figure-page/`), by hand from the first
 * panel to the files: *Add to figure* at the view and at a plot, a panel
 * dragged beside another and moved by keys, a border by keys, a typed
 * height, a text, panels out of date drawn again, one taken off. After each,
 * the page's own answer is what the sheet shows.
 *
 * In every engine: each draws the SVG's own images (the points) its way.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { applyUndoRedo, takeSteps, waitForHistory } from './helpers/state-history.mjs';
import { clickLoadSession, clickSaveSession } from './helpers/session-buttons.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { expectPdfOfSvg } from './helpers/figure-files.mjs';
import { readPdf } from '../helpers/pdf-file.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { pageRenderer, untilSame } from './helpers/settled-frame.mjs';

const DATASET_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=figure-page-ci`;
const CELL_TYPE = { source: 'obs', key: 'cell_type' };

async function openCurrentUi(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
}

/** One action of the page, as an agent gives it: its outcome. */
const act = (page, type, params = {}) => page.evaluate(async ([name, given]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  return (await getActions().dispatch(name, given)).outcome;
}, [type, params]);

/** The page's value: each panel's row, share and picture (its length and digest). */
const pageValue = page => page.evaluate(async () => {
  const { getStateDomains } = await import('/assets/js/app/actions/index.js');
  const { hashValue } = await import('/assets/js/app/history/value-pool.js');
  const value = await getStateDomains().owner('figure').capture();
  return {
    width: value.width, letters: value.letters, hash: await hashValue(value),
    rows: value.rows.map(row => row.panels.map(panel => `${panel.id} ${panel.share} ${panel.picture === null ? panel.text : panel.picture.svg.length}`)),
  };
});

async function download(page, params) {
  const [file] = await Promise.all([page.waitForEvent('download'), act(page, 'figure.page.export', params)]);
  return file;
}

test('a page of a view, a plot and a text is made in steps, kept in a session, and written as an SVG, a PDF and a PNG of its size and colors', async ({ page, context }, testInfo) => {
  test.setTimeout(180_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await openCurrentUi(page);
  await takeSteps(page, [
    ['color.by', { field: CELL_TYPE }],
    ['analysis.dotplot.set', { options: { groupBy: 'cell_type', groups: { mode: 'all' }, geneSets: [{ name: 'Set', genes: ['CD3E'] }] } }],
    ['analysis.run', { analysis: 'dotplot' }],
  ]);
  await waitForPageAtRest(page);

  const report = await applyUndoRedo(page, [
    ['figure.panel.add', { panel: 'map' }],
    ['figure.panel.add', { analysis: 'dotplot', row: 1, share: 2 }],
    ['figure.panel.add', { text: 'Three types of cells.\nEach point is a cell, β细胞 at 10⁻³.' }],
    ['figure.panel.set', { panel: 'map', share: 2 }],
    ['figure.panel.set', { panel: 'map', draw: true }],
    ['figure.page.set', { rows: [['p1', 'map'], ['p2']], heights: [70, null], letters: 'upper' }],
    ['figure.panel.add', { view: 'View 1', panel: 'gone' }],
    ['figure.panel.remove', { panel: 'gone' }],
  ]);
  for (const outcome of report) {
    expect(outcome.refused, outcome.type).toBeNull();
    // Drawn again of the same data and look, a panel is the same: its step changes nothing another could see.
    expect(outcome.changed.every(domain => domain === 'figure'), `${outcome.type} changes the page only: ${outcome.changed}`).toBe(true);
    expect([outcome.step, outcome.differs, outcome.redone], outcome.type).toEqual([true, [], []]);
  }
  const made = await pageValue(page);
  expect(made.rows.map(row => row.map(panel => panel.split(' ')[0]))).toEqual([['p1', 'map'], ['p2']]);

  // Saved, and opened in another tab.
  const [saved] = await Promise.all([page.waitForEvent('download'), clickSaveSession(page)]);
  const session = testInfo.outputPath('figure-page.cellucid-session');
  await saved.saveAs(session);
  const other = await context.newPage();
  other.on('pageerror', error => errors.push(error.stack ?? error.message));
  await openCurrentUi(other);
  const chooser = other.waitForEvent('filechooser');
  await clickLoadSession(other);
  await (await chooser).setFiles(session);
  await expect.poll(() => pageValue(other)).toEqual(made);
  const { rows, height } = await act(other, 'figure.page.get');
  expect(rows.flatMap(row => row.panels).map(({ letter, title, out_of_date }) => [letter, title, out_of_date])).toEqual([['A', 'Dot plot', []], ['B', 'cell_type', []], [null, 'Three types of cells.', []]]);

  // The files.
  const svgFile = await download(other, { format: 'svg' });
  await expectDownloadNamed(svgFile, 'Current UI fixture figure.svg');
  const svg = await readFile(await svgFile.path(), 'utf8');
  const colors = await other.evaluate(() => {
    const field = window._cellucidState.getFieldForView('live');
    return Object.fromEntries(field.categories.map((name, at) => [name, window._cellucidState.getColorForCategory(field, at).map(channel => Math.round(channel * 255))]));
  });
  const drawn = await other.evaluate(({ text, names }) => {
    const host = document.createElement('div');
    host.style.cssText = 'position:absolute;left:0;top:0;width:2000px';
    host.innerHTML = text;
    document.body.append(host);
    const root = host.querySelector('svg');
    const frame = root.getBoundingClientRect();
    const perPx = root.viewBox.baseVal.width / frame.width;
    const map = root.querySelector('#map');
    const words = [...root.querySelectorAll('text')].map(each => each.textContent.trim()).filter(Boolean);
    // A category's swatch: the filled rectangle beside its name.
    const swatches = Object.fromEntries(names.map(name => {
      const label = [...map.querySelectorAll('text')].find(each => each.textContent.trim() === name).getBoundingClientRect();
      const swatch = [...map.querySelectorAll('rect')].find(each => {
        const box = each.getBoundingClientRect();
        return box.width < 30 && box.right <= label.left + 1 && box.top < label.bottom && box.bottom > label.top;
      });
      const box = swatch.getBoundingClientRect();
      return [name, { fill: getComputedStyle(swatch).fill.match(/\d+/g).slice(0, 3).map(Number), x: ((box.left + box.right) / 2 - frame.left) * perPx, y: ((box.top + box.bottom) / 2 - frame.top) * perPx }];
    }));
    const points = [...map.querySelectorAll('image')].map(each => each.getBoundingClientRect())
      .map(box => ({ x: (box.left - frame.left) * perPx, y: (box.top - frame.top) * perPx, width: box.width * perPx, height: box.height * perPx }));
    host.remove();
    return { width: root.getAttribute('width'), height: root.getAttribute('height'), words, swatches, points };
  }, { text: svg, names: Object.keys(colors) });
  expect(drawn.width).toBe('183mm');
  expect(Math.abs(parseFloat(drawn.height) - height)).toBeLessThan(0.06);
  expect(drawn.points, 'the points are one image of the view').toHaveLength(1);
  for (const words of ['A', 'B', 'CD3E', 'Three types of cells.', 'Each point is a cell, β细胞 at 10⁻³.', ...Object.keys(colors)]) expect(drawn.words).toContain(words);
  for (const [name, color] of Object.entries(colors)) expect(drawn.swatches[name].fill, name).toEqual(color);

  // The PDF: the same page; what its fonts lack (细胞) is drawn by the browser and is text all the same.
  const loads = () => other.evaluate(() => performance.getEntriesByType('resource').map(({ name }) => name).filter(name => /figure-pdf|Liberation/.test(name)).length);
  expect(await loads(), 'nothing of a PDF loads before one is asked for').toBe(0);
  const pdfFile = await download(other, { format: 'pdf' });
  await expectDownloadNamed(pdfFile, 'Current UI fixture figure.pdf');
  const pdf = await readFile(await pdfFile.path());
  const read = readPdf(pdf);
  expect(Math.abs(read.page.width - 183 / 25.4 * 72)).toBeLessThan(0.001);
  const line = read.texts.filter(({ text }) => text.includes('Each point') || text.includes('at 10'));
  expect(line.map(({ text }) => text).join('')).toBe('Each point is a cell, β细胞 at 10⁻³.');
  expect(line.map(({ blank }) => blank).join('')).toBe('细胞');
  const written = read.pictures.find(({ box }) => box[3] - box[1] < 12);
  let ink = 0;
  for (let y = 0; y < written.height; y += 2) for (let x = 0; x < written.width; x += 2) if (written.pixel(x, y).opacity > 0.5) ink += 1;
  expect(ink / (written.width * written.height / 4), 'the share of the characters\' picture that is ink').toBeGreaterThan(0.05);

  const pngFile = await download(other, { format: 'png', dpi: 300 });
  const bytes = await readFile(await pngFile.path());
  const png = decodePng(bytes);
  expect([png.width, png.height]).toEqual([183, parseFloat(drawn.height)].map(mm => Math.round(Number((mm / 25.4 * 96).toFixed(3)) * 300 / 96)));
  const resolution = bytes.indexOf('pHYs');
  expect(bytes.readUInt32BE(resolution + 4)).toBe(Math.round(300 / 0.0254));
  const pixelAt = (x, y) => {
    const at = (Math.round(y * 300 / 96) * png.width + Math.round(x * 300 / 96)) * png.channels;
    return [...png.pixels.subarray(at, at + 3)];
  };
  for (const [name, color] of Object.entries(colors)) {
    const { x, y } = drawn.swatches[name];
    expect(pixelAt(x, y), name).toEqual(color);
  }
  // The SVG's own image is drawn in it (an engine may draw an SVG before the images it holds are read).
  const [points] = drawn.points;
  let inked = 0;
  for (let x = 4; x < points.width - 4; x += 1) for (let y = 4; y < points.height - 4; y += 1) if (Math.min(...pixelAt(points.x + x, points.y + y)) < 200) inked += 1;
  expect(inked, 'pixels of points').toBeGreaterThan(100);
  expect(errors).toEqual([]);
});

/** Each row of the page as it answers: its height and its panels' names. */
const rowsOf = async page => (await act(page, 'figure.page.get')).rows.map(row => [row.height, ...row.panels.map(panel => panel.panel)]);

/** Drag from the middle of one element to a point of another (its box from 0 to 1 each way), as a mouse does. */
async function dragTo(page, from, to, { x, y }) {
  const [start, end] = [await from.boundingBox(), await to.boundingBox()];
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 4 });
  await page.mouse.move(end.x + end.width * x, end.y + end.height * y, { steps: 4 });
  // A line between two panels, of no width of its own.
  await expect(page.locator('.figure-page-mark')).toHaveJSProperty('hidden', false);
  await page.mouse.up();
}

test('a view\'s panel holds its own cells whichever view the frame was fitted to, and says what a frame drawn by hand leaves out', async ({ page }) => {
  await openCurrentUi(page);
  await takeSteps(page, [
    ['color.by', { field: CELL_TYPE }],
    ['view.keep', {}],
    ['view.focus', { view: 'View 1' }],
    ['filter.category.visibility', { field: CELL_TYPE, categories: ['beta', 'gamma'], visible: false }],
    ['figure-export.set', { frame: 'cells' }],
  ]);
  await waitForPageAtRest(page);
  /** A panel's file, its hour aside, and what the page says of it. */
  const panelOf = async id => {
    const { rows } = await act(page, 'figure.page.get');
    const { notes, out_of_date } = rows.flatMap(row => row.panels).find(panel => panel.panel === id);
    const svg = await page.evaluate(async name => {
      const { getStateDomains } = await import('/assets/js/app/actions/index.js');
      const value = await getStateDomains().owner('figure').capture();
      return new TextDecoder().decode(value.rows.flatMap(row => row.panels).find(panel => panel.id === name).picture.svg);
    }, id);
    return { svg: svg.replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, ''), notes, out_of_date };
  };
  const frame = () => page.evaluate(async () => (await (await import('/assets/js/app/actions/index.js')).getActions().dispatch('figure-export.get', {})).outcome.frame);

  // The frame is around View 1's cells, those of one type; View 2 shows all three.
  const ofOther = await frame();
  await act(page, 'figure.panel.add', { view: 'View 2', panel: 'all' });
  // Export writes the view in focus in the frame its preview shows: it says that the frame holds another view's cells.
  await page.locator('#figure-export-section > summary').click();
  await page.getByRole('button', { name: /^Framing\b/ }).click();
  const note = page.locator('.figure-export-shape-note');
  const leftOut = async () => (await act(page, 'view.picture', { source: 'export' })).notes.filter(each => each.includes('fitted to other cells'));
  await expect(note).not.toContainText('Cells cut off');
  expect(await leftOut()).toEqual([]);
  await takeSteps(page, [['view.focus', { view: 'View 2' }]]);
  await expect(note).toContainText('Cells cut off:');
  expect(await leftOut()).toHaveLength(1);
  await note.getByRole('button', { name: 'Fit the cells' }).click();
  await expect(note).not.toContainText('Cells cut off');
  await expect.poll(frame).not.toEqual(ofOther);
  await act(page, 'figure.panel.add', { view: 'View 2', panel: 'own' });
  // The same bytes; on a software renderer, once its draws have settled: each drawn again, in the frame it was drawn in.
  const { verdict, captures: [all] } = await untilSame({
    draw: async round => {
      if (round > 0) {
        for (const [view, panel] of [['View 1', 'all'], ['View 2', 'own']]) {
          await takeSteps(page, [['view.focus', { view }], ['figure-export.set', { frame: 'cells' }]]);
          await act(page, 'figure.panel.set', { panel, draw: true });
        }
      }
      return [await panelOf('all'), await panelOf('own')];
    },
    compare: ([other, its]) => (other.svg === its.svg ? null : 'the panel drawn with the frame around another view\'s cells is not the one drawn with its own'),
    timeout: test.info().config.metadata.expectTimeoutMs,
    renderer: await pageRenderer(page),
  });
  expect(verdict).toBeNull();
  expect(all.notes.filter(note => note.includes('leaves out'))).toEqual([]);

  await takeSteps(page, [['figure-export.set', { frame: { lock_aspect: false, rect: { x: 0, y: 0, width: 0.5, height: 1 } } }]]);
  await act(page, 'figure.panel.add', { view: 'View 2', panel: 'half' });
  expect((await panelOf('half')).notes).toEqual(expect.arrayContaining([expect.stringMatching(/^The frame of Figure export leaves out \d+ of its 120 cells\.$/)]));

  // The highlighted cells a picture draws are in it: once the page holds others, it is out of date; one that drew none is not.
  await takeSteps(page, [['figure-export.set', { frame: null }], ['highlight.category', { field: CELL_TYPE, categories: ['alpha'] }]]);
  await act(page, 'figure.panel.add', { view: 'View 2', panel: 'lit' });
  expect((await panelOf('lit')).out_of_date).toEqual([]);
  await takeSteps(page, [['highlight.page.clear', {}], ['highlight.category', { field: CELL_TYPE, categories: ['beta'] }]]);
  expect((await panelOf('lit')).out_of_date).toEqual(['a highlight page it shows holds other cells']);
  expect((await panelOf('all')).out_of_date).toEqual([]);

  // With the filter off its cells are drawn again, in gray: no picture, title or read calls them hidden.
  const shown = async () => (await act(page, 'field.categories', { field: CELL_TYPE })).categories.map(category => category.shown);
  const title = page.locator('#figure-export-title');
  await takeSteps(page, [['view.focus', { view: 'View 1' }]]);
  await expect(title).toHaveValue(/showing only alpha|hiding/);
  expect(await shown()).toEqual([true, false, false]);
  await takeSteps(page, [['filter.enable', { field: CELL_TYPE, kind: 'category', enabled: false }]]);
  await act(page, 'figure.panel.add', { view: 'View 1', panel: 'off' });
  const off = await panelOf('off');
  expect(off.svg).not.toContain('(hidden)');
  expect(off.svg.match(/fill="rgb\(128, 128, 128\)"/g)).toHaveLength(2);
  await expect(title).toHaveValue('Current UI fixture • cell_type');
  expect(await shown()).toEqual([true, true, true]);
});

test('the figure page is filled, arranged and saved by hand in its window', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await openCurrentUi(page);
  await takeSteps(page, [
    ['color.by', { field: CELL_TYPE }],
    ['analysis.dotplot.set', { options: { groupBy: 'cell_type', groups: { mode: 'all' }, geneSets: [{ name: 'Set', genes: ['CD3E'] }] } }],
    ['analysis.run', { analysis: 'dotplot' }],
  ]);
  await waitForPageAtRest(page);
  const sheet = page.locator('.figure-page-window');
  const status = sheet.locator('.status-line');
  const panel = name => sheet.locator(`.figure-page-panel[data-panel="${name}"]`);

  // The view, from Figure export; the plot, from its expanded view. Each opens the window or adds to it.
  await page.locator('#figure-export-section > summary').click();
  await page.locator('#figure-export-add').click();
  await expect(status).toHaveText(/^1 panel · 183 × [\d.]+ mm$/);
  await act(page, 'analysis.open', { analysis: 'dotplot' });
  await page.locator('#page-analysis-section').getByRole('button', { name: /Expand/ }).click();
  const modal = page.locator('.analysis-modal.open');
  await modal.getByRole('button', { name: 'Add to figure' }).click();
  const answer = modal.locator('.analysis-options-answer');
  await expect(answer.locator('.status-line')).toHaveText('Now panel b');
  await answer.getByRole('button', { name: 'Open' }).click();
  await expect(modal).toHaveCount(0);
  await expect(status).toHaveText(/^2 panels/);
  expect(await rowsOf(page)).toEqual([[60, 'p1'], [60, 'p2']]);

  // A row set higher than its view comes to, as wide as the page is: the box says the height the row has.
  const height = sheet.getByRole('textbox', { name: 'Height of row 1' });
  await height.fill('5000');
  await height.press('Enter');
  await expect.poll(async () => (await rowsOf(page))[0][0]).toBe(5000);
  const [{ height: has }] = (await act(page, 'figure.page.get')).rows[0].panels;
  expect(has).toBeLessThan(1000);
  await expect.poll(async () => Math.abs(Number(await height.inputValue()) - has)).toBeLessThan(1);
  await height.fill('60');
  await height.press('Enter');
  await expect.poll(async () => (await rowsOf(page))[0][0]).toBe(60);

  // Beside the view, by a drag; the border between them by keys; each picture as wide as the page says.
  await dragTo(page, panel('p2'), panel('p1'), { x: 0.9, y: 0.5 });
  await expect.poll(() => rowsOf(page)).toEqual([[60, 'p1', 'p2']]);
  await sheet.getByRole('separator').press('ArrowLeft');
  await expect.poll(async () => (await act(page, 'figure.page.get')).rows[0].panels.map(({ share }) => share)[0]).toBeLessThan(1);
  const [{ panels }] = (await act(page, 'figure.page.get')).rows;
  expect(panels[0].share + panels[1].share).toBeCloseTo(2, 6);
  // A picture drawn anew has its own shape once it is read (`decode`); until then it has the one before.
  const shown = await sheet.locator('.figure-page-picture').evaluateAll(async images => {
    await Promise.all(images.map(image => image.decode()));
    return images.map(image => ({
      wide: image.getBoundingClientRect().width, own: image.naturalWidth / image.naturalHeight, drawn: image.getBoundingClientRect().width / image.getBoundingClientRect().height,
    }));
  });
  expect(shown[0].wide / shown[1].wide).toBeCloseTo(panels[0].width / panels[1].width, 2);
  for (const { own, drawn } of shown) expect(drawn).toBeCloseTo(own, 1);

  // A typed height, and none; the letters; the width.
  await height.fill('45');
  await height.press('Enter');
  await expect.poll(async () => (await rowsOf(page))[0][0]).toBe(45);
  await expect(sheet.locator('.figure-page-height')).toHaveText(['mm']);
  // What is no height is refused on its box, which keeps it, and the row stays.
  for (const typed of ['tall', '4']) {
    await height.fill(typed);
    await height.press('Enter');
    await expect(height, typed).toHaveAttribute('aria-invalid', 'true');
    await expect(height).toHaveValue(typed);
  }
  expect((await rowsOf(page))[0][0]).toBe(45);
  await height.fill('');
  await height.press('Enter');
  await expect.poll(async () => (await rowsOf(page))[0][0]).toBeNull();
  await sheet.getByRole('combobox', { name: 'Letters of the panels' }).selectOption('upper');
  await expect(panel('p2').locator('.figure-page-letter')).toHaveText('B');
  await sheet.getByRole('combobox', { name: 'Width of the page' }).selectOption('120');
  await expect(status).toHaveText(/^2 panels · 120 × /);

  // A text: written, moved to the top by keys, changed; Escape leaves it as it was.
  await sheet.getByRole('button', { name: 'Add text' }).click();
  await page.keyboard.type('Three types.');
  await page.keyboard.press('Control+Enter');
  await expect(panel('p3').locator('.figure-page-text')).toHaveText('Three types.');
  const grip = panel('p3').locator('.reorder-grip');
  await grip.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await rowsOf(page)).map(row => row.slice(1))).toEqual([['p3'], ['p1', 'p2']]);
  await expect(grip).toBeFocused();
  // A press let go is over, whatever the browser collected while it was held: the panel does not go with the mouse,
  // and the next Escape is the text's. The press is on another panel, as two on one are a double click.
  const { x, y, width: across, height: down } = await panel('p1').boundingBox();
  await page.mouse.move(x + across / 2, y + down / 2);
  await page.mouse.down();
  await page.requestGC();
  await page.mouse.up();
  await page.mouse.move(x + across / 2 + 40, y + down / 2 + 40);
  await expect(panel('p1')).not.toHaveClass(/is-moving/);
  await panel('p3').dblclick();
  await page.keyboard.type('Not kept');
  await page.keyboard.press('Escape');
  await panel('p3').dblclick();
  await page.keyboard.press('End');
  await page.keyboard.type(' Of 14 donors.');
  await status.click();
  await expect(panel('p3').locator('.figure-page-text')).toHaveText('Three types. Of 14 donors.');

  // A category renamed: both pictures say they are out of date, and one press draws them again.
  const [first] = await page.evaluate(() => window._cellucidState.getFieldForView('live').categories);
  await takeSteps(page, [['category.rename', { field: CELL_TYPE, category: first, name: 'Renamed' }]]);
  await expect(status).toHaveText(/ · A, B out of date$/);
  await expect(sheet.locator('.figure-page-panel.is-stale')).toHaveCount(2);
  await sheet.getByRole('button', { name: 'Update', exact: true }).click();
  await expect(status).not.toHaveText(/out of date/);
  await expect(sheet.getByRole('button', { name: 'Update', exact: true })).toBeHidden();

  // One taken off, and put back; then the files, from the window's own buttons.
  await panel('p2').hover();
  await panel('p2').getByRole('button', { name: /^Take .* off the page$/ }).click();
  await expect(panel('p2')).toHaveCount(0);
  await act(page, 'history.undo');
  await expect(panel('p2')).toHaveCount(1);
  const files = new Map();
  for (const [button, name] of [['SVG', 'Current UI fixture figure.svg'], ['PDF', 'Current UI fixture figure.pdf'], ['PNG', 'Current UI fixture figure.png']]) {
    const [file] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: button, exact: true }).click()]);
    await expectDownloadNamed(file, name);
    await expect(status).toHaveText(new RegExp(` · saved as ${button}$`));
    files.set(button, await readFile(await file.path()));
  }
  expect(files.get('SVG').toString('utf8')).toContain('Renamed');
  await expectPdfOfSvg(page, { svg: files.get('SVG').toString('utf8'), pdf: files.get('PDF'), name: 'figure page' });

  // Closed, the keyboard goes on from what brought it up last, behind the expanded plot that is closed since: Expand.
  const close = page.locator('.figure-page-frame').getByRole('button', { name: 'Close the figure page' });
  await close.focus();
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('#page-analysis-section').getByRole('button', { name: /Expand/ })).toBeFocused();
  // Opened again it is the same page, and closed from there the focus is on Open again.
  const open = page.locator('#figure-page-open');
  await open.focus();
  await page.keyboard.press('Enter');
  await expect(status).toHaveText(/^3 panels/);
  await close.focus();
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveCount(0);
  await expect(open).toBeFocused();
  // A panel whose names find no room says so in the page's line; which, behind its (i).
  await open.click();
  await expect(status).toHaveText(/^3 panels/);
  await expect(status).not.toHaveText(/names left out/);
  await act(page, 'setting.set', { setting: 'toggle-centroid-labels', value: true });
  await act(page, 'setting.set', { setting: 'label-size', value: 40 });
  await act(page, 'figure.panel.add', { row: 1, panel: 'crowded' });
  await expect(status).toHaveText(/ · names left out in [A-Z]$/);
  expect((await act(page, 'figure.page.get')).rows.flatMap(row => row.panels).find(({ panel }) => panel === 'crowded').notes[0]).toMatch(/^Drawn without \d+ names? over groups\./);
  // Nothing in it is wider than the narrowest window.
  await page.setViewportSize({ width: 320, height: 700 });
  await expect.poll(() => sheet.evaluate(root => root.scrollWidth - root.clientWidth)).toBe(0);
  await expect.poll(() => sheet.locator('.figure-page-scroll').evaluate(root => root.scrollWidth - root.clientWidth)).toBe(0);
  expect(errors).toEqual([]);
});
