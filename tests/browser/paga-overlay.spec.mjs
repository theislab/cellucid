/**
 * The PAGA graph drawn over the cells (`rendering/overlays/paga/`), read
 * back from the screen in each engine: every node a disc of its group's
 * color, placed as its centroid is; every edge at its weight's full opacity exactly the ink of
 * the background, dark on white and light on black; an edge below the
 * threshold not drawn; a group the view hides a ring of its color with the
 * cells under it showing through; a transition an arrow whose head ends at
 * its target's rim; and in a 3-D view the nearer of two nodes covers the
 * farther, whichever order the plan holds them in.
 *
 * The plans are made in the page with the plan function and handed to the
 * viewer as the page's controls hand them. A node is found on the screen by
 * its color, which no cell has. Pixels are compared exactly: a node's fill
 * and an edge at full opacity are opaque, so a pixel wholly inside one is
 * its color to the byte.
 *
 * Then the controls (Visualization › PAGA graph), as a person and an agent
 * use them on files with a PAGA: offered only while the dataset has one
 * (computed here, or stored in the file), drawn by Show when done, each
 * knob a setting with one step and an exact Undo, the result's departure
 * taking the graph with it; a stored velocity PAGA's transitions; a PAGA
 * whose groups changed drawn nowhere, with why; a failed draw drawing
 * nothing and saying why, the switch left on as it is set (no change outside
 * the history), until a knob tries again; a result removed leaving the
 * overlay's choice in its own step; every view drawing its own centroids; a
 * saved session reopening with the graph as it was; and the Figure export's
 * preview, a bitmap of the screen's pixels, drawing every line of the graph
 * at least a pixel of the screen wide, so a hidden group's ring and the ink
 * of its edges and outlines are there to the byte.
 *
 * And what the graph stands between (`rendering/pane-layers.js`): over the
 * neighbor edges and under the centroids, on the screen, in a kept view, in
 * every kind of figure and in the preview.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { installMultiDimensionFixture } from './helpers/multi-dimension-fixture.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { act } from './helpers/compute-rows.mjs';
import { whenActionsDone, waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { outsideSteps, waitForHistory } from './helpers/state-history.mjs';
import { clickLoadSession } from './helpers/session-buttons.mjs';
import { lookAt } from './helpers/walk.mjs';
import { EDGE_RGB, layNeighborEdges } from './helpers/neighbor-edges.mjs';
import { WITHOUT_NOTICES } from './helpers/what-pages-said.mjs';

const ROOT = appUrl('/tests/browser/fixtures/generated-paga-overlay/');
const DATASET_ID = 'paga-overlay';

/** Four groups, each a color, at fixed places of the live view's render space. */
const GROUPS = Object.freeze([
  { category: 'Ductal', rgb: [220, 40, 40], at: [-0.45, -0.3, 0] },
  { category: 'Ngn3 high', rgb: [40, 170, 60], at: [0.45, -0.3, 0] },
  { category: 'Pre-endocrine', rgb: [60, 80, 220], at: [0.45, 0.35, 0] },
  { category: 'Beta', rgb: [230, 160, 20], at: [-0.45, 0.35, 0] },
]);

async function openDataset(page, embedding) {
  await installMultiDimensionFixture(page, { root: ROOT, datasetId: DATASET_ID, name: 'PAGA overlay fixture', cellCount: 300 });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET_ID}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('PAGA overlay fixture');
  await page.evaluate(async key => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const columns = key.endsWith('3d') ? [0, 1, 2] : [0, 1];
    await getActions().dispatch('view.embedding.set', { view: 'View 1', embedding: { key, columns } });
  }, embedding);
  await readyForGesture(page);
}

/**
 * Plan the graph of `groups` for the live view and hand it to the viewer;
 * answer each node's group and radius (CSS pixels) and the plan's edges.
 */
function showGraph(page, options) {
  return page.evaluate(async ({ groups, edges, kind, visibleCounts, style }) => {
    const { planPagaGraph, PAGA_DEFAULT_STYLE } = await import('/assets/js/rendering/overlays/paga/paga-plan.js');
    const viewer = window._cellucidViewer;
    const dimension = viewer.getViewDimension('live');
    const pairs = { a: Uint32Array.from(edges, edge => edge[0]), b: Uint32Array.from(edges, edge => edge[1]), w: Float32Array.from(edges, edge => edge[2]) };
    const plan = planPagaGraph({
      record: {
        n: groups.length,
        connectivities: pairs,
        tree: null,
        transitions: { from: pairs.a, to: pairs.b, w: pairs.w },
      },
      categories: groups.map(group => group.category),
      centroids: groups.map(group => ({ category: group.category, position: group.at.slice(0, dimension), n_points: 50 })),
      sizes: null,
      colors: groups.map(group => group.rgb),
      visibleCounts,
      style: { ...PAGA_DEFAULT_STYLE, edges: kind, opacity: 1, ...style },
      layoutKey: viewer.getViewLayoutKey('live'),
      dimension,
    });
    viewer.setPagaOverlay(new Map([['live', plan]]));
    return {
      nodes: plan.nodes.map(node => ({ group: node.group, radiusPx: node.radiusPx })),
      edges: plan.edges.map(edge => ({ a: edge.a, b: edge.b, widthPx: edge.widthPx, headLengthPx: edge.headLengthPx })),
    };
  }, { kind: 'connectivities', visibleCounts: null, style: {}, ...options });
}

/**
 * The canvas once the page is at rest, decoded: the pixel at an image point
 * (device pixels), where the pixels of exactly one color lie (their count
 * and their mean, the centre of a disc or a ring of that color), and the
 * device pixels a CSS pixel. The sidebar floats over the canvas, so the
 * pixels it covers are its controls' (the History's red Recording dot among
 * them), never a cell's or the graph's: a color is looked for beside it.
 */
async function canvasPixels(page) {
  await readyForGesture(page);
  const { ratio, sidebar } = await page.evaluate(() => {
    const canvas = document.getElementById('glcanvas').getBoundingClientRect();
    const panel = document.getElementById('sidebar');
    const box = panel === null || panel.classList.contains('hidden') ? null : panel.getBoundingClientRect();
    return {
      ratio: window.devicePixelRatio,
      sidebar: box === null ? null : { left: box.left - canvas.left, right: box.right - canvas.left, top: box.top - canvas.top, bottom: box.bottom - canvas.top },
    };
  });
  const underSidebar = (column, row) => sidebar !== null
    && column >= sidebar.left * ratio && column < sidebar.right * ratio
    && row >= sidebar.top * ratio && row < sidebar.bottom * ratio;
  const image = decodePng(await page.locator('#glcanvas').screenshot(WITHOUT_NOTICES));
  const at = (x, y) => {
    const offset = (Math.floor(y) * image.width + Math.floor(x)) * image.channels;
    return [image.pixels[offset], image.pixels[offset + 1], image.pixels[offset + 2]];
  };
  return {
    ratio,
    at,
    /**
     * @param {number[]} rgb
     * @param {{x: number, y: number, width: number, height: number}|null} [region] - CSS pixels of the canvas
     */
    find(rgb, region = null) {
      let count = 0;
      let x = 0;
      let y = 0;
      const [top, bottom] = region === null ? [0, image.height] : [Math.ceil(region.y * ratio), Math.floor((region.y + region.height) * ratio)];
      const [left, right] = region === null ? [0, image.width] : [Math.ceil(region.x * ratio), Math.floor((region.x + region.width) * ratio)];
      for (let row = top; row < bottom; row++) {
        for (let column = left; column < right; column++) {
          if (underSidebar(column, row)) continue;
          const offset = (row * image.width + column) * image.channels;
          if (image.pixels[offset] === rgb[0] && image.pixels[offset + 1] === rgb[1] && image.pixels[offset + 2] === rgb[2]) {
            count += 1;
            x += column + 0.5;
            y += row + 0.5;
          }
        }
      }
      return { count, x: x / Math.max(count, 1), y: y / Math.max(count, 1) };
    },
  };
}

/** A point `share` of the way from `from` to `to`. */
const between = (from, to, share) => ({ x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share });

/** The ink of the background (`paga-plan.js` `PAGA_INK`), dark on white and light on black. */
const INK = { white: [0x30, 0x35, 0x3c], black: [0xd7, 0xdb, 0xe0] };

test('each node is its group\'s color, each edge the background\'s ink, a hidden group a ring over the cells, and an edge below the threshold not drawn', async ({ page }) => {
  await openDataset(page, 'X_umap_2d');
  const edges = [[0, 1, 1], [1, 2, 1], [2, 3, 0.005], [0, 3, 1]];
  for (const background of ['white', 'black']) {
    await test.step(`on ${background}`, async () => {
      await page.evaluate(mode => window._cellucidViewer.setBackground(mode), background);
      await page.evaluate(() => window._cellucidViewer.setPagaOverlay(null));
      const bare = await canvasPixels(page);
      for (const group of GROUPS) expect(bare.find(group.rgb).count, 'no cell has a group\'s color').toBe(0);
      const graph = await showGraph(page, { groups: GROUPS, edges, visibleCounts: [50, 50, 50, 0] });
      const drawn = await canvasPixels(page);
      // Each node is a disc of its group's color, placed as its centroid is: Ductal left of Ngn3 high, level
      // with it; Pre-endocrine above Ngn3 high. Its fill is a disc inside its outline.
      const [ductal, ngn3, pre, beta] = GROUPS.map(group => drawn.find(group.rgb));
      const inside = radius => Math.PI * ((radius - 1.25) * drawn.ratio - 1) ** 2;
      for (const [node, found] of [[0, ductal], [1, ngn3], [2, pre]]) {
        expect(found.count, GROUPS[node].category).toBeGreaterThan(inside(graph.nodes[node].radiusPx) * 0.9);
        expect(drawn.at(found.x, found.y)).toEqual(GROUPS[node].rgb);
      }
      expect(ductal.x).toBeLessThan(ngn3.x);
      expect(Math.abs(ductal.y - ngn3.y)).toBeLessThan(1);
      expect(pre.y).toBeLessThan(ngn3.y);
      expect(Math.abs(pre.x - ngn3.x)).toBeLessThan(1);
      // An edge of weight 1 at full opacity, halfway between its nodes: the ink.
      const ink = INK[background];
      const ductalNgn3 = between(ductal, ngn3, 0.5);
      const ngn3Pre = between(ngn3, pre, 0.5);
      expect(drawn.at(ductalNgn3.x, ductalNgn3.y)).toEqual(ink);
      expect(drawn.at(ngn3Pre.x, ngn3Pre.y)).toEqual(ink);
      // The hidden group: a ring of its color (its pixels' mean is its centre), the cells through its middle.
      expect(beta.count).toBeGreaterThan(0);
      expect(drawn.at(beta.x, beta.y)).toEqual(bare.at(beta.x, beta.y));
      // The edge of weight 0.005 is under the threshold: what the cells show there.
      const under = between(pre, beta, 0.5);
      expect(drawn.at(under.x, under.y)).toEqual(bare.at(under.x, under.y));
      // The edge to the hidden group is drawn at half its opacity: neither the ink nor what is under it.
      const toHidden = between(ductal, beta, 0.5);
      expect(drawn.at(toHidden.x, toHidden.y)).not.toEqual(ink);
      expect(drawn.at(toHidden.x, toHidden.y)).not.toEqual(bare.at(toHidden.x, toHidden.y));
    });
  }
});

test('a transition is an arrow whose head ends at its target\'s rim', async ({ page }) => {
  await openDataset(page, 'X_umap_2d');
  await page.evaluate(() => window._cellucidViewer.setBackground('white'));
  const graph = await showGraph(page, { groups: GROUPS, edges: [[0, 1, 1]], kind: 'transitions' });
  const drawn = await canvasPixels(page);
  const from = drawn.find(GROUPS[0].rgb);
  const to = drawn.find(GROUPS[1].rgb);
  const [arrow] = graph.edges;
  const radius = graph.nodes[1].radiusPx * drawn.ratio;
  const head = arrow.headLengthPx * drawn.ratio;
  const span = Math.hypot(to.x - from.x, to.y - from.y);
  // Inside the head, on its axis and off it by more than the line's half width: the ink.
  const inHead = between(from, to, (span - radius - head * 0.75) / span);
  const across = (arrow.widthPx / 2 + 1.5) * drawn.ratio;
  expect(drawn.at(inHead.x, inHead.y)).toEqual(INK.white);
  expect(drawn.at(inHead.x, inHead.y - across)).toEqual(INK.white);
  expect(drawn.at(inHead.x, inHead.y + across)).toEqual(INK.white);
  // Along the line, as far off its axis, the line is not there.
  const onLine = between(from, to, 0.4);
  expect(drawn.at(onLine.x, onLine.y - across)).not.toEqual(INK.white);
  // Two pixels inside the target's rim: its outline and fill, not the head.
  const rim = between(from, to, (span - radius + 2 * drawn.ratio) / span);
  expect(drawn.at(rim.x + 2 * drawn.ratio, rim.y)).toEqual(GROUPS[1].rgb);
});

test('in a 3-D view the nearer of two nodes covers the farther, whichever order the plan holds them in', async ({ page }) => {
  await openDataset(page, 'X_umap_3d');
  await page.evaluate(() => window._cellucidViewer.setBackground('white'));
  // Two places on one line of sight through the origin, one on each side of
  // it: the eye in render space is where the view and model matrices put
  // the camera's origin.
  const sight = await page.evaluate(() => {
    const { mat4, vec3 } = window.glMatrix;
    const state = window._cellucidViewer.getViewRenderState('live', null);
    const toEye = mat4.multiply(mat4.create(), state.viewMatrix, state.modelMatrix);
    const eye = vec3.transformMat4(vec3.create(), [0, 0, 0], mat4.invert(mat4.create(), toEye));
    const towardEye = vec3.normalize(vec3.create(), eye);
    return { near: Array.from(vec3.scale(vec3.create(), towardEye, 0.3)), far: Array.from(vec3.scale(vec3.create(), towardEye, -0.3)) };
  });
  const near = { category: 'near', rgb: [220, 40, 40], at: sight.near };
  const far = { category: 'far', rgb: [40, 60, 220], at: sight.far };
  for (const [order, groups] of [['near first', [near, far]], ['far first', [far, near]]]) {
    await showGraph(page, { groups, edges: [] });
    const drawn = await canvasPixels(page);
    // The two discs are one on the screen: the nearer is drawn whole, the farther not at all.
    expect(drawn.find(near.rgb).count, order).toBeGreaterThan(100);
    expect(drawn.find(far.rgb).count, order).toBe(0);
  }
});

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** scanpy's PAGA of five groups by `clusters`, with a velocity graph's transitions (`scripts/generate-paga-records.py`). */
const VELOCITY_FILE = { file: path.join(HERE, '..', 'fixtures', 'paga-records', 'velocity.h5ad'), name: 'velocity' };
/** The same PAGA over a `clusters` whose last two categories were merged after it ran. */
const MISALIGNED_FILE = { file: path.join(HERE, '..', 'fixtures', 'paga-records', 'misaligned.h5ad'), name: 'misaligned' };
/** A file with a neighbor graph and the cell types, and no PAGA (the first-class matrix's latent fixture). */
const NO_PAGA_FILE = { file: path.join(HERE, 'fixtures', 'compute-first-class.h5ad'), name: 'compute-first-class' };

const block = page => page.locator('#paga-overlay-controls');
const statusLine = page => page.locator('#paga-overlay-info .status-line');
const statusDetail = page => page.locator('#paga-overlay-info .status-line-detail');
const COUNTS = /^(\d+) groups · (\d+) of (\d+) edges$/;
/** The block held to the interface's rule (one line a label and the status line, a slider's row on one row), pictured when a walk is asked for. */
const BLOCK_LOOK = Object.freeze({
  subject: '#paga-overlay-controls',
  oneLine: '#paga-overlay-info .status-line, #paga-overlay-controls .section-title, #paga-overlay-controls .control-block > label',
  oneRow: '#paga-overlay-controls .slider-row',
  controls: 'button, select, input',
});

/**
 * The page opened on the sample, then the file picked, its own history recording (the sample has as many cells, so
 * the file is told by its name), the view showing two columns of an embedding, the cells colored by a gene.
 */
async function openPicked(page, { file, name }) {
  await openSessionSectionsOnLoad(page);
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=paga-overlay`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await openCollapsedPanels(page);
  await chooseFiles(page.locator('#user-data-file-input'), file);
  await waitForHistory(page, { dataset: name });
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  const shown = await page.evaluate(() => window._cellucidState.getViewLayoutKey('live'));
  if (shown === null) {
    await act(page, 'view.embedding.set', { view: 'View 1', embedding: { key: 'X_pca', columns: [0, 1] } });
  }
  const gene = await page.evaluate(() => window._cellucidState.varData.fields[0]?.key ?? null);
  if (gene !== null) await act(page, 'color.by', { field: { source: 'var', key: gene } });
  await settle(page);
}

async function settle(page) {
  await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
  await whenActionsDone(page);
  await waitForPageAtRest(page);
}

/** The legend's colors of a categorical field, RGB bytes a category. */
function legendColors(page, key) {
  return page.evaluate(async fieldKey => {
    const state = window._cellucidState;
    const index = state.getFields().findIndex(field => field.key === fieldKey);
    await state.ensureFieldLoaded(index, { silent: true });
    const colors = state.getLegendModel(state.getFields()[index]).colors;
    return state.getFields()[index].categories.map((_, at) => [colors[at * 3], colors[at * 3 + 1], colors[at * 3 + 2]]);
  }, key);
}

/** How many of `colors` the canvas shows as a node's fill (a run of pixels of exactly that color), in `region` of it. */
async function nodesDrawn(page, colors, region = null) {
  const drawn = await canvasPixels(page);
  return colors.filter(rgb => drawn.find(rgb, region).count >= 4).length;
}

/** The counts the status line says, or null while it says something else. */
async function counted(page) {
  const match = COUNTS.exec((await statusLine(page).textContent()) ?? '');
  return match === null ? null : { groups: Number(match[1]), drawn: Number(match[2]), edges: Number(match[3]) };
}

test('a computed PAGA is offered beside the file\'s once it lands, drawn by Show when done, each knob one step with an exact Undo, and gone with its step', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await openPicked(page, VELOCITY_FILE);
  await expect(block(page), 'the file stores uns[\'paga\']').toBeVisible();
  await expect(page.locator('#paga-overlay-result-row'), 'one PAGA: no choice to make').toBeHidden();
  const colors = await legendColors(page, 'clusters');
  expect(await nodesDrawn(page, colors), 'no cell has a group\'s color').toBe(0);

  await act(page, 'compute.paga', { groups: 'clusters', graph: 'connectivities', show: true });
  await settle(page);
  await expect(page.locator('#paga-overlay-enabled'), 'Show when done turns the graph on').toBeChecked();
  await expect(page.locator('#paga-overlay-result-row'), 'two PAGA results: the choice is offered').toBeVisible();
  await expect(page.locator('#paga-overlay-result'), 'the result just computed is the one shown').toHaveValue('uns/paga_2');
  await expect(statusLine(page)).toHaveText(COUNTS);
  const atDefault = await counted(page);
  expect(atDefault.groups).toBe(colors.length);
  expect(atDefault.drawn).toBeGreaterThan(0);
  expect(await nodesDrawn(page, colors)).toBeGreaterThan(colors.length / 2);
  await lookAt(page, testInfo, 'two results, one drawn', BLOCK_LOOK);

  // The threshold is a setting: one step, the edges counted again, and Undo puts both back.
  await act(page, 'setting.set', { setting: 'paga-overlay-threshold', value: 0.5 });
  await settle(page);
  await expect(page.locator('#paga-overlay-threshold-display')).toHaveText('0.50');
  await expect.poll(async () => (await counted(page))?.drawn ?? Infinity).toBeLessThan(atDefault.drawn + 1);
  expect(await counted(page)).toMatchObject({ groups: atDefault.groups, edges: atDefault.edges });
  await act(page, 'history.undo');
  await settle(page);
  await expect(page.locator('#paga-overlay-threshold')).toHaveValue('0.01');
  await expect.poll(() => counted(page)).toEqual(atDefault);

  // A person's change of the edges is one step too; a spanning tree joins its groups with fewer edges than there
  // are groups.
  await page.locator('#paga-overlay-edges').selectOption('tree');
  await settle(page);
  await expect.poll(async () => (await counted(page))?.edges ?? Infinity).toBeLessThan(atDefault.groups);
  await act(page, 'history.undo');
  await settle(page);
  await expect(page.locator('#paga-overlay-edges')).toHaveValue('connectivities');

  // Removing the result the overlay names takes it out of the choice, in the removal's own step: Automatic draws the
  // file's PAGA, nothing changed outside the history, and Undo puts the choice back.
  await act(page, 'compute.remove', { result: 'uns/paga_2' });
  await settle(page);
  await expect(page.locator('#paga-overlay-result')).toHaveValue('');
  await expect(page.locator('#paga-overlay-enabled')).toBeChecked();
  expect(await outsideSteps(page)).toEqual([]);
  await act(page, 'history.undo');
  await settle(page);
  await expect(page.locator('#paga-overlay-result')).toHaveValue('uns/paga_2');
  await expect.poll(() => counted(page)).toEqual(atDefault);

  // Undo of the computation: its result leaves, the choice with it, and the switch is off as it was.
  await act(page, 'history.undo');
  await settle(page);
  await expect(page.locator('#paga-overlay-result-row')).toBeHidden();
  await expect(page.locator('#paga-overlay-result')).toHaveValue('');
  await expect(page.locator('#paga-overlay-enabled')).not.toBeChecked();
  await expect(block(page), 'the file\'s own is still offered').toBeVisible();
  expect(await nodesDrawn(page, colors)).toBe(0);
});

test('a dataset with no PAGA offers no PAGA graph; one computed is offered and drawn, and Undo of it, the only one, takes the block away again', async ({ page }) => {
  test.setTimeout(180_000);
  await openPicked(page, NO_PAGA_FILE);
  await expect(block(page), 'no PAGA, stored or computed: no block').toBeHidden();
  const colors = await legendColors(page, 'cell_type');
  expect(await nodesDrawn(page, colors), 'no cell has a group\'s color').toBe(0);

  await act(page, 'compute.paga', { groups: 'cell_type', graph: 'connectivities', show: true });
  await settle(page);
  await expect(block(page), 'a PAGA computed: the block is offered').toBeVisible();
  await expect(page.locator('#paga-overlay-result-row'), 'one PAGA: no choice to make').toBeHidden();
  await expect(page.locator('#paga-overlay-enabled'), 'Show when done turns the graph on').toBeChecked();
  await expect(statusLine(page)).toHaveText(COUNTS);
  expect(await nodesDrawn(page, colors)).toBeGreaterThan(colors.length / 2);

  // Undo of the computation: the only PAGA leaves, the block with it, and nothing is drawn on screen or in a figure.
  await act(page, 'history.undo');
  await settle(page);
  await expect(block(page), 'no PAGA again: no block').toBeHidden();
  await expect(page.locator('#paga-overlay-enabled'), 'the switch is off as it was').not.toBeChecked();
  expect(await nodesDrawn(page, colors)).toBe(0);
  expect(await figureSvg(page)).not.toContain('cellucid-paga');

  // Redo brings it back, offered and drawn.
  await act(page, 'history.redo');
  await settle(page);
  await expect(block(page)).toBeVisible();
  await expect(page.locator('#paga-overlay-enabled')).toBeChecked();
  await expect(statusLine(page)).toHaveText(COUNTS);
});

test('a stored PAGA is offered at opening, its transitions are arrows, and a draw that fails draws nothing and says why, the switch left as it is set', async ({ page }) => {
  test.setTimeout(180_000);
  await openPicked(page, VELOCITY_FILE);
  await expect(block(page), 'the file stores uns[\'paga\']').toBeVisible();
  await expect(page.locator('#paga-overlay-enabled')).not.toBeChecked();
  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: true });
  await settle(page);
  await expect(statusLine(page)).toHaveText(/^5 groups · \d+ of \d+ edges$/);
  await expect(page.locator('#paga-overlay-edges option[value="transitions"]')).toBeEnabled();
  await act(page, 'setting.set', { setting: 'paga-overlay-edges', value: 'transitions' });
  await settle(page);
  const transitions = await counted(page);
  expect(transitions.edges).toBeGreaterThan(0);
  expect(await nodesDrawn(page, await legendColors(page, 'clusters'))).toBeGreaterThan(2);

  // A draw the GPU refuses: the graph goes and the line says why; the switch is the setting, and stays on.
  await page.evaluate(() => {
    const draw = WebGL2RenderingContext.prototype.drawArraysInstanced;
    window.__restoreDraw = () => { WebGL2RenderingContext.prototype.drawArraysInstanced = draw; };
    WebGL2RenderingContext.prototype.drawArraysInstanced = function (mode, first, count, instances) {
      if (count === 9) throw new Error('planted edge draw failure');
      return draw.call(this, mode, first, count, instances);
    };
  });
  await act(page, 'setting.set', { setting: 'paga-overlay-opacity', value: 50 });
  await expect(statusLine(page)).toHaveText('Not drawn: see (i)');
  await page.evaluate(() => window.__restoreDraw());
  await expect(statusDetail(page)).toContainText('planted edge draw failure');
  await expect(page.locator('#paga-overlay-enabled')).toBeChecked();
  await settle(page);
  expect(await nodesDrawn(page, await legendColors(page, 'clusters'))).toBe(0);
  // A knob of the graph tries again, and it is drawn; the failure changed nothing outside the history.
  await act(page, 'setting.set', { setting: 'paga-overlay-opacity', value: 60 });
  await settle(page);
  await expect(statusLine(page)).toHaveText(COUNTS);
  expect(await outsideSteps(page)).toEqual([]);
});

test('a PAGA computed on some cells places its groups at those cells\' centroids; a group with none of them has no node', async ({ page }) => {
  test.setTimeout(180_000);
  await openPicked(page, VELOCITY_FILE);
  const colors = await legendColors(page, 'clusters');
  await act(page, 'compute.paga', {
    groups: 'clusters', graph: 'connectivities', cells: { field: 'clusters', categories: ['A', 'B', 'C'] }, show: true,
  });
  await settle(page);
  await expect(page.locator('#paga-overlay-result')).toHaveValue('uns/paga_2');
  // Every category is a group; D and E have no cell in the scope, so no centroid and no node.
  await expect(statusLine(page)).toHaveText(/^3 of 5 groups · \d+ of \d+ edges$/);
  const drawn = await canvasPixels(page);
  expect(colors.map(rgb => drawn.find(rgb).count >= 4)).toEqual([true, true, true, false, false]);
});

test('a PAGA whose groups changed since it ran is drawn nowhere, and says why', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openPicked(page, MISALIGNED_FILE);
  await expect(block(page)).toBeVisible();
  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: true });
  await settle(page);
  await expect(statusLine(page)).toHaveText('Not drawn: see (i)');
  await expect(statusDetail(page)).toContainText("obs['clusters']");
  expect(await nodesDrawn(page, await legendColors(page, 'clusters'))).toBe(0);
  await page.locator('#paga-overlay-info .info-btn').click();
  await lookAt(page, testInfo, 'not drawn, why', { ...BLOCK_LOOK, beside: '#paga-overlay-info .info-tooltip' });
  await page.keyboard.press('Escape');
});

test('a PAGA of clusters is not drawn on the clusters of another run with as many under their key; Undo draws it again', async ({ page }) => {
  test.setTimeout(180_000);
  await openPicked(page, NO_PAGA_FILE);
  // At this resolution the planted groups split, each start its own way.
  const cluster = start => act(page, 'compute.leiden', { graph: 'connectivities', key_added: 'leiden', resolution: 3, random_state: start });
  const clusters = () => page.evaluate(() => {
    const { summary, elements } = window._cellucidComputed.value().results.findLast(result => result.method === 'leiden');
    return { count: summary.clusters, digest: elements[0].digest };
  });
  await cluster(0);
  await act(page, 'compute.paga', { groups: 'leiden', graph: 'connectivities', show: true });
  await settle(page);
  const drawn = await statusLine(page).textContent();
  expect(drawn).not.toContain('Not drawn');

  // The first start that gives as many clusters of other cells.
  const before = await clusters();
  for (let start = 1; ; start++) {
    await cluster(start);
    const { count, digest } = await clusters();
    if (count === before.count && digest !== before.digest) break;
    await act(page, 'history.undo');
  }
  await settle(page);
  await expect(statusLine(page)).toHaveText('Not drawn: leiden changed');
  expect(await nodesDrawn(page, await legendColors(page, 'leiden'))).toBe(0);

  await act(page, 'history.undo');
  await settle(page);
  await expect(statusLine(page)).toHaveText(drawn);
});

test('every view draws the graph at its own centroids, and a saved session reopens with the graph as it was', async ({ page }) => {
  test.setTimeout(240_000);
  await openPicked(page, VELOCITY_FILE);
  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: true });
  await act(page, 'setting.set', { setting: 'paga-overlay-threshold', value: 0.2 });
  await settle(page);
  const colors = await legendColors(page, 'clusters');

  // A kept view beside the live one: each pane draws the nodes.
  await act(page, 'view.keep');
  await settle(page);
  const panes = await page.evaluate(() => window._cellucidViewer.getPresentedLayout().panes.map(pane => ({ x: pane.cssLeft, y: pane.cssTop, width: pane.cssWidth, height: pane.cssHeight })));
  expect(panes.length).toBe(2);
  for (const pane of panes) expect(await nodesDrawn(page, colors, pane), 'each pane draws its nodes').toBeGreaterThan(colors.length / 2);
  await act(page, 'view.clear');
  await settle(page);
  const before = await counted(page);
  expect(before).not.toBeNull();

  // Saved, changed, and the file loaded again: on, the same result and threshold.
  await page.locator('#history-share-btn').click();
  await expect(page.locator('#history-share-dialog')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.locator('#history-share-save').click();
  const bytes = await readFile(await (await download).path());
  await expect(page.locator('#history-share-dialog')).toBeHidden();
  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: false });
  await act(page, 'setting.set', { setting: 'paga-overlay-threshold', value: 0.01 });
  await settle(page);
  expect(await nodesDrawn(page, colors)).toBe(0);
  const chooser = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await chooser).setFiles({ name: 'paga.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
  await expect(page.locator('#paga-overlay-enabled')).toBeChecked();
  await settle(page);
  await expect(page.locator('#paga-overlay-threshold')).toHaveValue('0.2');
  await expect.poll(() => counted(page)).toEqual(before);
  expect(await nodesDrawn(page, colors)).toBeGreaterThan(colors.length / 2);
});

/**
 * The figure of a view, as `view.picture` (source figure) draws it with the
 * same box and legend: its SVG text, the same plan the PNG draws, so its
 * shapes' coordinates are the PNG's pixels (one figure pixel each at 96 dpi).
 */
function figureSvg(page, { width = 640, height = 480, legend = true, exportAllViews = false, strategy = 'full-vector' } = {}) {
  return page.evaluate(async ({ width, height, legend, exportAllViews, strategy }) => {
    const { readActiveReferenceGridAppearance } = await import('/assets/js/app/exports/figure/viewer-background.js');
    const { blob } = await window._cellucidUi.figureExport.renderFigure({
      axisLabelFontSizePx: 12, background: 'viewer', backgroundColor: '#ffffff', centroidLabelFontSizePx: 12, crop: null,
      depthSort3d: true, dpi: null, emphasizeSelection: false, exportAllViews, fontFamily: 'Arial, Helvetica, sans-serif',
      fontSizePx: 12, format: 'svg', height, includeAxes: false, includeLegend: legend, legendFontSizePx: 12,
      legendPosition: 'right', optimizedTargetCount: strategy === 'optimized-vector' ? 1000 : null, referenceGrid: readActiveReferenceGridAppearance(document),
      selectionMutedOpacity: 0.15, showOrientation: false, sizeOf: 'plot', signal: new AbortController().signal, strategy,
      tickFontSizePx: 12, title: '', titleFontSizePx: 15, width, xLabel: '', yLabel: '',
    });
    return blob.text();
  }, { width, height, legend, exportAllViews, strategy });
}

/** The figure PNG `view.picture` returns (source figure), decoded, with its notes. */
async function figurePicture(page, params = {}) {
  const picture = await act(page, 'view.picture', { source: 'figure', width: 640, height: 480, legend: true, ...params });
  const image = decodePng(Buffer.from(picture.png, 'base64'));
  return {
    notes: picture.notes,
    at(x, y) {
      const offset = (Math.floor(y) * image.width + Math.floor(x)) * image.channels;
      return [image.pixels[offset], image.pixels[offset + 1], image.pixels[offset + 2]];
    },
    count(rgb) {
      let count = 0;
      for (let offset = 0; offset < image.pixels.length; offset += image.channels) {
        if (image.pixels[offset] === rgb[0] && image.pixels[offset + 1] === rgb[1] && image.pixels[offset + 2] === rgb[2]) count += 1;
      }
      return count;
    },
  };
}

/** Each node of an SVG figure's PAGA groups (one a panel): its group and centre; each edge: its name and line. */
function svgGraphs(svg) {
  const unescape = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&amp;/g, '&');
  return [...svg.matchAll(/<g class="cellucid-paga">(.*?)<\/g><\/g>(?!<g data-)/gs)].map(([graph]) => ({
    nodes: [...graph.matchAll(/<g data-group="([^"]*)">(?:<circle [^>]*\/>)?<circle cx="([\d.-]+)" cy="([\d.-]+)" r="[\d.]+" fill="([^"]*)"/g)]
      .map(match => ({ group: unescape(match[1]), x: Number(match[2]), y: Number(match[3]), hollow: match[4] === 'none' })),
    edges: [...graph.matchAll(/<g data-edge="([^"]*)"><line x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)" stroke="([^"]*)"[^>]*stroke-opacity="([\d.]+)"/g)]
      .map(match => ({ name: unescape(match[1]), x1: Number(match[2]), y1: Number(match[3]), x2: Number(match[4]), y2: Number(match[5]), ink: match[6], opacity: Number(match[7]) })),
  }));
}

/** The figure's single plot, from the SVG's clip. */
function svgPlot(svg) {
  const [, x, y, width, height] = /<clipPath id="clip_single"><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(svg).map(Number);
  return { x, y, width, height };
}

const CLUSTERS = Object.freeze(['A', 'B', 'C', 'D', 'E']);

test('screen and figure agree: the same nodes in the same colors and places, a hidden group a ring in both, the same edges, in the ink of each surface', async ({ page }) => {
  test.setTimeout(240_000);
  await openPicked(page, VELOCITY_FILE);
  const colors = await legendColors(page, 'clusters');
  const bareFigure = await figurePicture(page);
  for (const rgb of colors) expect(bareFigure.count(rgb), 'no cell of the figure has a group\'s color').toBe(0);
  expect(svgGraphs(await figureSvg(page)), 'no graph shown: none drawn').toEqual([]);

  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: true });
  await act(page, 'setting.set', { setting: 'paga-overlay-opacity', value: 100 });
  await act(page, 'filter.category.visibility', { field: { source: 'obs', key: 'clusters' }, categories: ['E'], visible: false });
  await settle(page);
  await expect(statusLine(page)).toHaveText(COUNTS);
  const said = await counted(page);

  // The figure draws the plan the screen draws: its nodes and edges are the ones the controls count.
  const svg = await figureSvg(page);
  const [graph] = svgGraphs(svg);
  expect(graph.nodes.map(node => node.group).sort()).toEqual([...CLUSTERS]);
  expect(graph.edges.length).toBe(said.drawn);
  expect(graph.nodes.filter(node => node.hollow).map(node => node.group)).toEqual(['E']);

  const screen = await canvasPixels(page);
  const figure = await figurePicture(page);
  expect(figure.notes).toContain(`The PAGA graph paga of clusters is drawn as on screen: 5 groups, ${said.drawn} ${said.drawn === 1 ? 'edge' : 'edges'} ≥ 0.01.`);
  const plot = svgPlot(svg);
  const pane = await page.evaluate(() => {
    const shown = window._cellucidViewer.getPresentedLayout().panes.find(each => each.viewId === 'live');
    // The part of the pane beside the sidebar, which is what a figure holds.
    return { left: shown.visibleCssLeft, top: shown.visibleCssTop, width: shown.visibleCssWidth, height: shown.visibleCssHeight };
  });
  for (const [index, group] of CLUSTERS.entries()) {
    const rgb = colors[index];
    const node = graph.nodes.find(each => each.group === group);
    const onScreen = screen.find(rgb);
    if (group === 'E') {
      // Hidden: a ring of its color in both, what is under it at its centre.
      expect(onScreen.count, 'the ring on screen').toBeGreaterThan(0);
      expect(screen.at(onScreen.x, onScreen.y)).not.toEqual(rgb);
      expect(figure.count(rgb), 'the ring in the figure').toBeGreaterThan(0);
      expect(figure.at(node.x, node.y)).not.toEqual(rgb);
      continue;
    }
    // A node's centre is its group's color on screen and in the figure, exactly.
    expect(screen.at(onScreen.x, onScreen.y), `${group} on screen`).toEqual(rgb);
    expect(figure.at(node.x, node.y), `${group} in the figure`).toEqual(rgb);
    // And the figure's centre is the screen's, carried onto the plot: within the pixel the screen's centre is read to.
    const fromScreenX = plot.x + (onScreen.x / screen.ratio - pane.left) * plot.width / pane.width;
    const fromScreenY = plot.y + (onScreen.y / screen.ratio - pane.top) * plot.height / pane.height;
    expect(Math.abs(fromScreenX - node.x), `${group} across`).toBeLessThan(1);
    expect(Math.abs(fromScreenY - node.y), `${group} down`).toBeLessThan(1);
  }

  // The edge of weight 1 (B to C) at full opacity is the ink of each surface's background, exactly, at its middle.
  for (const background of ['white', 'black']) {
    await page.evaluate(mode => window._cellucidViewer.setBackground(mode), background);
    await settle(page);
    const drawn = svgGraphs(await figureSvg(page))[0];
    const edge = drawn.edges.find(each => each.name === 'B – C' || each.name === 'C – B');
    expect(edge.opacity).toBe(1);
    expect(edge.ink).toBe(`rgb(${INK[background].join(',')})`);
    const picture = await figurePicture(page);
    expect(picture.at((edge.x1 + edge.x2) / 2, (edge.y1 + edge.y2) / 2), `the edge on ${background} paper`).toEqual(INK[background]);
    const onScreen = await canvasPixels(page);
    const b = onScreen.find(colors[1]);
    const c = onScreen.find(colors[2]);
    const middle = between(b, c, 0.5);
    expect(onScreen.at(middle.x, middle.y), `the edge on the ${background} screen`).toEqual(INK[background]);
  }
});

/** What the view shows over its cells: its neighbor edges in a color (null for none), the graph, and the centroids of its groups as points. */
async function showLayers(page, { edges, graph, centroids }) {
  await page.evaluate(shown => {
    const viewer = window._cellucidViewer;
    if (shown.edges !== null) viewer.setConnectivityColor(...shown.edges);
    viewer.setShowConnectivity(shown.edges !== null);
    for (const viewId of ['live', ...viewer.getSnapshotViews().map(view => view.id)]) viewer.setShowCentroidPoints(shown.centroids, viewId);
  }, { edges, centroids });
  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: graph });
  await settle(page);
}

/**
 * What stands over what on a surface, read from its pictures: every pixel of
 * the graph's ink is the ink with the edges on, though the edges run under
 * it; and every pixel where a centroid is solid is the centroid's with the
 * graph on, though the graph is drawn there. A centroid is solid where it has
 * one color, the pixels beside it too, and black under it changes nothing
 * against the white paper. Where its outline and its fill mix in a pixel the
 * engine rounds, and what lies under both can turn the last digit
 * (CoreGraphics), whichever is on top.
 *
 * @param {Record<string, {width: number, pixels: Buffer, channels: number}>} pictures - of one size, by what is shown
 * @returns {{inkOverEdges: number, inkLost: number, centroidOverGraph: number, centroidLost: number}} pixels
 */
function stacking({ graph, edges, graphAndEdges, centroids, centroidsOverBlack, centroidsAndEdges, everything }) {
  const { channels } = graph;
  const same = (a, b, at) => a.pixels[at] === b.pixels[at] && a.pixels[at + 1] === b.pixels[at + 1] && a.pixels[at + 2] === b.pixels[at + 2];
  const is = (picture, rgb, at) => picture.pixels[at] === rgb[0] && picture.pixels[at + 1] === rgb[1] && picture.pixels[at + 2] === rgb[2];
  // A Hybrid's raster is scaled to the picture, so a pixel mixes with those beside it.
  const oneColor = (one, other) => [0, 1, 2].every(channel => centroids.pixels[one + channel] === centroids.pixels[other + channel]);
  const solid = at => [0, -channels, channels, -graph.width * channels, graph.width * channels]
    .every(beside => same(centroids, centroidsOverBlack, at + beside) && oneColor(at, at + beside));
  const counts = { inkOverEdges: 0, inkLost: 0, centroidOverGraph: 0, centroidLost: 0 };
  for (let at = 0; at < graph.pixels.length; at += channels) {
    if (!is(edges, EDGE_RGB, at)) continue;
    if (is(graph, INK.white, at)) counts[is(graphAndEdges, INK.white, at) ? 'inkOverEdges' : 'inkLost'] += 1;
    if (solid(at) && !same(graphAndEdges, centroidsAndEdges, at)) {
      counts[same(everything, centroidsAndEdges, at) ? 'centroidOverGraph' : 'centroidLost'] += 1;
    }
  }
  return counts;
}

/** An SVG figure as a browser draws it, decoded. */
async function svgPicture(page, svg) {
  const png = await page.evaluate(async markup => {
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight });
    canvas.getContext('2d').drawImage(image, 0, 0);
    URL.revokeObjectURL(image.src);
    return canvas.toDataURL('image/png').split(',')[1];
  }, svg);
  return decodePng(Buffer.from(png, 'base64'));
}

test('the graph lies over the neighbor edges and under the centroids, on the screen, in a kept view and in every figure', async ({ page }) => {
  test.setTimeout(480_000);
  await openPicked(page, VELOCITY_FILE);
  await page.evaluate(() => window._cellucidViewer.setBackground('white'));
  await act(page, 'color.by', { field: { source: 'obs', key: 'clusters' } });
  await act(page, 'setting.set', { setting: 'paga-overlay-opacity', value: 100 });
  await layNeighborEdges(page);
  await settle(page);

  const shown = {
    graph: { edges: null, graph: true, centroids: false },
    edges: { edges: EDGE_RGB, graph: false, centroids: false },
    graphAndEdges: { edges: EDGE_RGB, graph: true, centroids: false },
    centroids: { edges: null, graph: false, centroids: true },
    centroidsOverBlack: { edges: [0, 0, 0], graph: false, centroids: true },
    centroidsAndEdges: { edges: EDGE_RGB, graph: false, centroids: true },
    everything: { edges: EDGE_RGB, graph: true, centroids: true },
  };
  /** The canvas alone: no panel and no notice over it. */
  const screen = async () => {
    await readyForGesture(page);
    const picture = await page.evaluate(() => {
      const canvas = document.getElementById('glcanvas');
      const copy = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height });
      copy.getContext('2d').drawImage(canvas, 0, 0);
      return copy.toDataURL('image/png').split(',')[1];
    });
    return decodePng(Buffer.from(picture, 'base64'));
  };
  /** Each surface's picture of each of `shown`, held to one stacking. */
  const holds = async (view, surfaces) => {
    const pictures = Object.fromEntries(Object.keys(surfaces).map(name => [name, {}]));
    for (const [state, layers] of Object.entries(shown)) {
      await showLayers(page, layers);
      for (const [name, draw] of Object.entries(surfaces)) pictures[name][state] = await draw();
    }
    const counted = Object.entries(pictures).map(([name, taken]) => [name, stacking(taken)]);
    expect(Object.fromEntries(counted.map(([name, { inkLost, centroidLost }]) => [name, { inkLost, centroidLost }])), view)
      .toEqual(Object.fromEntries(counted.map(([name]) => [name, { inkLost: 0, centroidLost: 0 }])));
    for (const [name, { inkOverEdges, centroidOverGraph }] of counted) {
      expect(inkOverEdges, `${view}, ${name}: the graph over an edge`).toBeGreaterThan(20);
      expect(centroidOverGraph, `${view}, ${name}: a centroid over the graph`).toBeGreaterThan(20);
    }
  };
  const png = async () => decodePng(Buffer.from((await act(page, 'view.picture', { source: 'figure', width: 640, height: 480, legend: false })).png, 'base64'));
  const svg = strategy => async () => svgPicture(page, await figureSvg(page, { legend: false, strategy }));
  await holds('in 2-D', { screen, PNG: png, 'Hybrid SVG': svg('hybrid'), 'Full SVG': svg('full-vector'), 'Optimized SVG': svg('optimized-vector') });

  // In 3-D, beside a kept view: each pane draws its own, and the figure of the live one is as the screen.
  await act(page, 'view.keep');
  await act(page, 'view.embedding.set', { view: 'View 1', embedding: { key: 'X_pca', columns: [0, 1, 2] } });
  await settle(page);
  await layNeighborEdges(page, await page.evaluate(() => window._cellucidViewer.getSnapshotViews()[0].id));
  await holds('in 3-D beside a kept view', { screen, PNG: png, 'Hybrid SVG': svg('hybrid') });
});

test.describe('on a screen of two device pixels a CSS pixel', () => {
  test.use({ deviceScaleFactor: 2 });

  test('the figure\'s preview draws the graph at the screen\'s pixels: a hidden group\'s ring and the ink of the edges and outlines exactly, gone with the graph, and over the edges and under the centroids', async ({ page }) => {
    test.setTimeout(240_000);
    await openPicked(page, VELOCITY_FILE);
    const hidden = (await legendColors(page, 'clusters'))[CLUSTERS.indexOf('E')];
    await page.evaluate(() => window._cellucidViewer.setBackground('white'));
    await act(page, 'filter.category.visibility', { field: { source: 'obs', key: 'clusters' }, categories: ['E'], visible: false });
    await settle(page);

    // The preview, without a legend, so only the graph can draw the hidden group's color.
    if ((await page.locator('#figure-export-section').getAttribute('open')) === null) await page.locator('#figure-export-section > summary').click();
    // One part of the panel is open at a time.
    const open = async name => {
      const header = page.getByRole('button', { name });
      if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
      await expect(header).toHaveAttribute('aria-expanded', 'true');
    };
    await open(/^Labels and annotations\b/);
    await page.locator('#figure-export-legend').uncheck();
    await open(/^Framing\b/);
    await page.getByLabel('Show preview').check();
    await expect(page.locator('.figure-export-preview-status')).toHaveText(/^Preview sample: /);
    const canvas = page.locator('canvas.figure-export-preview');
    // Its bitmap is the pixels it is shown on.
    const size = await canvas.evaluate(element => ({ width: element.width, shown: element.clientWidth }));
    expect(size.width).toBe(Math.round(size.shown * 2));
    /** How many pixels of the preview are exactly the hidden group's color, and exactly the ink of white paper. */
    const drawn = () => canvas.evaluate((element, wanted) => {
      const { data } = element.getContext('2d').getImageData(0, 0, element.width, element.height);
      const counts = wanted.map(() => 0);
      for (let offset = 0; offset < data.length; offset += 4) {
        wanted.forEach((rgb, index) => {
          if (data[offset] === rgb[0] && data[offset + 1] === rgb[1] && data[offset + 2] === rgb[2] && data[offset + 3] === 255) counts[index] += 1;
        });
      }
      return { ring: counts[0], ink: counts[1] };
    }, [hidden, INK.white]);

    await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: true });
    await act(page, 'setting.set', { setting: 'paga-overlay-opacity', value: 100 });
    await settle(page);
    await expect.poll(async () => (await drawn()).ring, 'the hidden group\'s ring').toBeGreaterThan(0);
    expect((await drawn()).ink, 'the edges and the nodes\' outlines').toBeGreaterThan(0);

    await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: false });
    await settle(page);
    await expect.poll(drawn, 'nothing else in the preview has either color').toEqual({ ring: 0, ink: 0 });

    // What its last drawing copied in and drew in ink, in order. In the dots' look the edges are a picture of their
    // own; in the density ink the cells and the edges are one, and the centroids over the graph another.
    await canvas.evaluate((element, inkStyle) => {
      const context = element.getContext('2d');
      let order = [];
      const note = part => { if (order.at(-1) !== part) order.push(part); };
      const { clearRect, drawImage, stroke } = context;
      context.clearRect = function (...args) {
        order = [];
        return clearRect.apply(this, args);
      };
      context.drawImage = function (...args) {
        note('picture');
        return drawImage.apply(this, args);
      };
      context.stroke = function (...args) {
        if (this.strokeStyle === inkStyle) note('graph');
        return stroke.apply(this, args);
      };
      window.__previewOrder = () => order;
    }, `#${INK.white.map(channel => channel.toString(16).padStart(2, '0')).join('')}`);
    await layNeighborEdges(page);
    await act(page, 'color.by', { field: { source: 'obs', key: 'clusters' } });
    await page.evaluate(() => window._cellucidViewer.setShowCentroidPoints(true, 'live'));
    await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: true });
    for (const [look, order] of [['full', ['picture', 'graph']], ['ink', ['picture', 'graph', 'picture']]]) {
      await act(page, 'setting.set', { setting: 'hp-shader-quality', value: look });
      await settle(page);
      await expect.poll(() => page.evaluate(() => window.__previewOrder()), look).toEqual(order);
    }
  });
});

test('a figure draws the graph as the settings are now, a setting changed a moment before included; every panel of a grid draws its own', async ({ page }) => {
  test.setTimeout(240_000);
  await openPicked(page, VELOCITY_FILE);
  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: true });
  await settle(page);
  const atDefault = await counted(page);
  // The threshold set and the figure drawn at once: the figure waits for the plan the screen will draw.
  await act(page, 'setting.set', { setting: 'paga-overlay-threshold', value: 0.6 });
  const [raised] = svgGraphs(await figureSvg(page));
  await settle(page);
  const now = await counted(page);
  expect(now.drawn).toBeLessThan(atDefault.drawn);
  expect(raised.edges.length).toBe(now.drawn);
  // Switched off: the figure writes nothing of a graph.
  await act(page, 'setting.set', { setting: 'paga-overlay-enabled', value: false });
  expect(await figureSvg(page)).not.toContain('cellucid-paga');
  await act(page, 'history.undo');
  await settle(page);

  // A kept view in 3-D beside the live one in 2-D: the grid's panels each draw the graph at their own centroids.
  await act(page, 'view.keep');
  await act(page, 'view.embedding.set', { view: 'View 2', embedding: { key: 'X_pca', columns: [0, 1, 2] } });
  await settle(page);
  const grid = svgGraphs(await figureSvg(page, { exportAllViews: true, width: 1000, height: 500 }));
  expect(grid.length, 'one graph a panel').toBe(2);
  for (const panel of grid) expect(panel.nodes.map(node => node.group).sort()).toEqual([...CLUSTERS]);
  const spread = panel => panel.nodes.map(node => `${node.x.toFixed(0)},${node.y.toFixed(0)}`).join(' ');
  expect(spread(grid[0]), 'each panel its own centroids').not.toBe(spread(grid[1]));
  const kept = await figurePicture(page, { view: 'View 2' });
  expect(kept.notes.some(note => note.startsWith('The PAGA graph paga of clusters is drawn as on screen'))).toBe(true);
});
