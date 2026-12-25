/**
 * Workflow 4, an agent atlas walk (the tutorial
 * `19_tutorial_agent_atlas.md` of the documentation), with the scripted
 * model in the chat bar (`app/agent/providers/scripted.js`) on the He sample
 * (71,650 cells) served from the datasets checkout as a host serves it:
 *
 * - the person asks the agent to cluster the atlas from its scVI latent,
 *   find each cluster's markers and how the clusters connect, and show it;
 *   the model is a small state machine over its own results (each call is
 *   chosen from what the earlier ones answered: the graph the neighbors made,
 *   the clustering's column, the PAGA result's name, the figure ids the chat
 *   gave), so nothing a result gives is written into it: neighbors of `scvi`
 *   → UMAP → Leiden → Marker genes by the clusters → PAGA → the PAGA graph
 *   drawn on the view → a picture of the view → PAGA's result read for the
 *   plots it lists, and a picture of its diagnostic, as the instructions say
 *   to show a computed result → a reply that shows both as figures;
 * - every change is one step, the agent's; the result's numbers say what it
 *   made; both cards are drawn, each "After step N";
 * - the person recolors: the view's card is "changed since" and Show step
 *   brings it back; the diagnostic's is of its own result and stays live;
 * - a reload reopens the chat from its kept transcript (recipes, no
 *   picture), and each card draws again from its recipe (a diagnostic whose
 *   result's values this page no longer holds says so and Make draws it);
 * - the chat's export is a ZIP of the conversation and each figure's picture
 *   at the size it was drawn;
 * - shared with the conversation and the results' values, another browser
 *   shows the pictures the author saw; shared with the results computed on
 *   open, it shows them while it computes every result again, and the cards
 *   are of the step shown once it has;
 * - the AnnData copy and the session applied by cellucid-python and
 *   cellucid-r (where `CELLUCID_PYTHON`/`CELLUCID_RSCRIPT` name them) hold the
 *   same graph, layout, clusters and PAGA; a session's figures are read and
 *   left alone by the apply;
 * - the same steps alone, kept in this browser, replay on the Garcia sample
 *   (219,731 cells): every step runs there, on Garcia's own scVI latent, and
 *   PAGA is of Garcia's clusters (a test of its own: its computing takes as
 *   long as the rest of the walk).
 *
 * The workflow with a real model is `live-agents/workflow4.spec.mjs`.
 */
import os from 'node:os';
import { readFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test, closeContextWithApplicationRetirement } from './helpers/test.mjs';
import { callsOfChat, observeProductErrors, openChat, sayAllowing, stepFacts } from './helpers/agent-chat.mjs';
import { DATASETS, SAMPLES, serveDatasets, skipWithoutSample, stopServing } from './helpers/datasets-host.mjs';
import { expectStarted, continueWhereLeftOff } from './helpers/start.mjs';
import { waitForHistory, whenHistoryKept } from './helpers/state-history.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { clickLoadSession } from './helpers/session-buttons.mjs';
import { outsideChangeSteps } from './helpers/session-files.mjs';
import { viewerInterpreter } from './helpers/viewer-interpreters.mjs';
import { SKIP as PYTHON_SKIP, python } from '../helpers/anndata-copy-python.mjs';
import { runChild } from '../helpers/sync-child.mjs';
import { openZipArchive } from '../../assets/js/formats/zip/index.js';
import { createByteReader } from '../../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../../assets/js/formats/io/byte-source.js';
import { readHistoryFile } from '../../assets/js/app/session/history-file.js';

const RSCRIPT = viewerInterpreter('CELLUCID_RSCRIPT');
const HE = Object.freeze({ id: 'he', cells: 71_650 });
const GARCIA = Object.freeze({ id: 'garcia', cells: 219_731 });
/** The width of a sample's stored scVI latent, as its store says. */
const latentWidth = ({ id }) => JSON.parse(readFileSync(path.join(DATASETS, SAMPLES[id], 'obsm', 'scvi', '.zarray'), 'utf8')).shape[1];
/** What the person asks. */
const ASK = 'Cluster this atlas from its scVI latent, find each cluster\'s markers and how the clusters connect; show me.';
/** The field the person recolors by: He's cell types. */
const CELL_TYPE = 'cell_type';

// The cores this run may use (a job's cpuset, never the whole node's), as a person's browser has them: the walk
// computes on Garcia's 219,731 cells too. The state it saves is waited for on a busy disk, where the page would
// refuse the save after its five seconds.
test.use({ device: { hardwareConcurrency: os.availableParallelism() } });

/**
 * The scripted model of workflow 4, installed before the page's modules run: the next call is chosen from the
 * results of the turn so far. A refused call ends the turn with its words, so a refusal is never asked again.
 */
function installWorkflowModel() {
  const figureOf = result => result.content.map(item => item.text ?? '').join('\n').match(/this picture is figure (f\d+)/)?.[1] ?? null;
  window.__CELLUCID_AGENT_SCRIPT__ = {
    agent: 'Claude',
    async reply(messages) {
      // By its whole address: WebKit resolves a path in an init script against the script's own place, not the page.
      const { resultValueOf } = await import(new URL('/assets/js/app/agent/bridge/mcp-content.js', location.href).href);
      const dataOf = result => resultValueOf(result.content.find(item => item.type === 'text')?.text ?? '');
      const results = messages.slice(messages.findLastIndex(message => message.role === 'user'))
        .filter(message => message.role === 'tool').flatMap(message => message.results);
      const refused = results.find(result => result.isError);
      if (refused !== undefined) return { text: `${refused.name} was refused: ${refused.content[0]?.text ?? ''}` };
      const answered = name => results.find(result => result.name === name) ?? null;
      const call = (name, args, note) => ({ calls: [{ name, args, note }] });
      const neighbors = answered('compute_neighbors');
      if (neighbors === null) return call('compute_neighbors', { use_rep: 'scvi' }, 'A neighbor graph of the scVI latent first.');
      // The graph the neighbors made, by name: the later methods follow it, not the graph the file stores.
      const graph = dataOf(neighbors).result.arrays.find(array => array.slot === 'obsp' && array.key.endsWith('connectivities')).key;
      if (answered('compute_umap') === null) return call('compute_umap', { graph, show: true }, 'A UMAP of that graph.');
      const leiden = answered('compute_leiden');
      if (leiden === null) return call('compute_leiden', { graph, show: true }, 'Leiden clusters of the same graph.');
      const clusters = dataOf(leiden).result.arrays.find(array => array.slot === 'obs').key;
      if (answered('analysis_markers_set') === null) return call('analysis_markers_set', { options: { groupBy: clusters } });
      if (answered('analysis_run') === null) return call('analysis_run', { analysis: 'markers' }, 'Marker genes of each cluster.');
      const paga = answered('compute_paga');
      if (paga === null) return call('compute_paga', { graph, groups: clusters }, 'How the clusters connect: PAGA.');
      const pagaResult = dataOf(paga).result.arrays.find(array => array.key === 'paga');
      if (answered('setting_set') === null) return call('setting_set', { setting: 'paga-overlay-enabled', value: true });
      const view = answered('view_picture');
      if (view === null) return call('view_picture', {});
      // PAGA's own plot, as the instructions say to find one: among the diagnostics its result lists.
      const read = answered('compute_result');
      if (read === null) return call('compute_result', { result: `${pagaResult.slot}/${pagaResult.key}` });
      const diagnostic = answered('analysis_picture');
      if (diagnostic === null) return call('analysis_picture', { result: dataOf(read).result, diagnostic: dataOf(read).diagnostics[0].id });
      return {
        text: `The atlas has ${dataOf(leiden).result.clusters} Leiden clusters of the scVI graph, drawn here with PAGA's graph over them:\n\n`
          + `![The UMAP colored by the clusters, PAGA's graph drawn over it](figure:${figureOf(view)})\n\n`
          + `How strongly each pair of clusters is joined:\n\n![PAGA's connectivity of the clusters](figure:${figureOf(diagnostic)})\n\n`
          + 'The strongest joins run along the main lineages; the marker genes of each cluster are in the Analysis panel.',
      };
    },
  };
}

/** Dispatch an action as the person does (the page's own dispatcher): its outcome. */
const asPerson = (page, type, params = {}) => page.evaluate(async ([actionType, actionParams]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  return (await getActions().dispatch(actionType, actionParams)).outcome ?? null;
}, [type, params]);

/** Whether a card's picture is drawn (its image decoded, not an empty box). */
const pictureDrawn = card => card.locator('.chat-figure-open img').evaluate(image => image.complete && image.naturalWidth > 0);

/** The id of the step the shown history is at, as a number. */
const headStep = async page => Number((await page.evaluate(() => window._cellucidHistories.current().active.headId)).slice(1));

/** Open sample `id` from the served catalog and wait until every cell is open and the page is at rest. */
async function openSample(page, server, { id, cells }) {
  await page.goto(`/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=${id}&acceptance=agent-workflow4`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 180_000 }).toBe(cells);
  await waitForHistory(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
}

/** The file a click downloads: its name and bytes. */
async function downloaded(page, click) {
  const downloadPromise = page.waitForEvent('download');
  await click();
  const download = await downloadPromise;
  return { name: download.suggestedFilename(), bytes: new Uint8Array(await readFile(await download.path())) };
}

/** A picture decoded by the page: its size, and whether anything is drawn on it. */
function decoded(page, bytes, mimeType = 'image/jpeg') {
  return page.evaluate(async ([data, type]) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), char => char.charCodeAt(0))], { type }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const first = pixels.slice(0, 3).join();
    let varied = false;
    for (let i = 4; i < pixels.length && !varied; i += 4) varied = pixels.slice(i, i + 3).join() !== first;
    return { width: bitmap.width, height: bitmap.height, varied };
  }, [Buffer.from(bytes).toString('base64'), mimeType]);
}

/**
 * Save… with the conversations, the results' values as chosen (`include`, or `recompute`: computed on open) and
 * the intermediates included, Save file: the file's bytes, written to the test's output as `name`.
 */
async function shareWithChats(page, testInfo, name, { results }) {
  await page.locator('#state-section').evaluate(section => { section.open = true; });
  await page.locator('#history-share-btn').click();
  await expect(page.locator('#history-share-dialog')).toBeVisible();
  await page.locator('#history-share-chats').check();
  await expect(page.locator('#history-share-summary')).toHaveText(/ · 2 figures(, \d+(\.\d+)? (KB|MB))?$/);
  await page.locator('[data-share-choice="results"]').getByRole('button', { name: results === 'include' ? 'Include' : 'Compute on open' }).click();
  if (results === 'include') await page.locator('[data-share-choice="intermediates"]').getByRole('button', { name: 'Include' }).click();
  const file = await downloaded(page, () => page.locator('#history-share-save').click());
  const at = testInfo.outputPath(name);
  await writeFile(at, file.bytes);
  expect(await outsideChangeSteps(file.bytes), 'the shared history holds no change made outside it').toEqual([]);
  return { path: at, bytes: file.bytes };
}

/**
 * What the page shows as each result is made again by a load, by the page's own signals: the history's `loading` and
 * `loaded` events, and each make the compute queue starts (kind `make`) with whether the history said it was loading
 * and what each figure card of the chat's log shows then (its `data-image` and `data-standing`).
 */
function watchLoadOrder() {
  const history = window._cellucidHistories.current();
  const order = { heard: [], makes: [], made: [] };
  const waiting = new Set();
  const changed = () => { for (const check of waiting) check(); };
  window.__cellucidLoadOrder = order;
  /** Resolves once the load ended and each of `methods` was made again. */
  window.__cellucidLoadMade = methods => new Promise(resolve => {
    const check = () => {
      if (!order.heard.includes('loaded') || !methods.every(method => order.made.includes(method))) return;
      waiting.delete(check);
      resolve();
    };
    waiting.add(check);
    check();
  });
  history.subscribe(event => {
    if (event.kind === 'loading') order.heard.push(`loading ${event.shown}`);
    if (event.kind === 'loaded') order.heard.push('loaded');
    changed();
  });
  window._cellucidCompute.queue.subscribe(event => {
    if (event.run.kind !== 'make') return;
    if (event.kind === 'ended') order.made.push(event.run.method);
    if (event.kind === 'started') {
      order.makes.push({
        method: event.run.method,
        loaded: order.heard.includes('loaded'),
        loading: history.loading,
        cards: [...document.querySelectorAll('#agent-chat-log figure.chat-figure')].map(card => [card.dataset.figure, card.dataset.image, card.dataset.standing]),
      });
    }
    changed();
  });
}

/**
 * Wait until the load watched (`watchLoadOrder`) ended and each of `made` was made again, however long this machine
 * computes; then hold its order: it showed the file's histories, and every result it made again was made with the
 * history loading and each card of `cards` ([figure, image]) on the page, saying so. Answers the methods the load
 * made again before it ended.
 */
async function loadShownFirst(page, label, { cards, made }) {
  await page.evaluate(methods => window.__cellucidLoadMade(methods), made);
  const order = await page.evaluate(() => window.__cellucidLoadOrder);
  console.log(`[agent-workflow4] ${label}, the load's order: ${JSON.stringify(order)}`);
  expect(order.heard, 'the load showed its histories, then ended').toEqual(['loading true', 'loaded']);
  const duringLoad = order.makes.filter(make => !make.loaded);
  for (const make of duringLoad) {
    expect({ loading: make.loading, cards: make.cards }, `${make.method} made again with the conversation shown`)
      .toEqual({ loading: true, cards: cards.map(([figure, image]) => [figure, image, 'loading']) });
  }
  return duringLoad.map(make => make.method);
}

/** Another browser opens He and the session file: the page and its context. */
async function openedElsewhere(browser, server, file) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = observeProductErrors(page);
  await page.addInitScript(installWorkflowModel);
  await openSample(page, server, HE);
  await page.evaluate(watchLoadOrder);
  const chooser = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await chooser).setFiles({ name: path.basename(file.path), mimeType: 'application/octet-stream', buffer: Buffer.from(file.bytes) });
  await whenActionsDone(page);
  await openChat(page);
  return { context, page, errors };
}

test.describe('workflow 4: an agent clusters an atlas and shows it', () => {
  skipWithoutSample(test, 'he');
  skipWithoutSample(test, 'garcia');

  test('on He from its scVI latent: the chain run by the agent, shown as cards, reopened, exported, shared, and applied in Python and R', async ({ page, browser, browserName }, testInfo) => {
    test.setTimeout(12 * 60_000);
    const errors = observeProductErrors(page);
    await page.addInitScript(installWorkflowModel);
    const server = await serveDatasets({ held: [SAMPLES.he] });
    try {
      await openSample(page, server, HE);
      await openChat(page);
      const before = await headStep(page);

      // 1–2. The person asks; the agent runs the chain on its own (where the page asks before heavy work, which
      // depends on the device's measured speed, the person lets it go on in this chat), then shows a view and a
      // diagnostic.
      await sayAllowing(page, ASK);
      const calls = await callsOfChat(page);
      expect(calls.filter(call => call.isError), 'no call was refused').toEqual([]);
      expect(calls.map(call => call.name)).toEqual([
        'compute_neighbors', 'compute_umap', 'compute_leiden', 'analysis_markers_set', 'analysis_run', 'compute_paga', 'setting_set', 'view_picture', 'compute_result', 'analysis_picture',
      ]);
      const answer = name => calls.find(call => call.name === name).data;
      const neighbors = answer('compute_neighbors').result;
      const graph = neighbors.arrays.find(array => array.slot === 'obsp' && array.key.endsWith('connectivities')).key;
      const distances = neighbors.arrays.find(array => array.slot === 'obsp' && array.key.endsWith('distances')).key;
      const umap = answer('compute_umap').result;
      const leiden = answer('compute_leiden').result;
      const paga = answer('compute_paga').result;
      const clusters = leiden.arrays.find(array => array.slot === 'obs').key;
      const layout = umap.arrays.find(array => array.slot === 'obsm').key;
      expect(neighbors.cells).toBe(HE.cells);
      expect(neighbors.resolved.dimensions, 'the graph is of every column of the scVI latent').toBe(latentWidth(HE));
      expect(leiden.clusters, 'Leiden finds clusters').toBeGreaterThan(1);
      expect(answer('analysis_run').result.rows, 'marker genes of the clusters').toBeGreaterThan(0);
      expect(paga.groups, 'PAGA of every cluster').toBe(leiden.clusters);
      expect(paga.edges, 'PAGA joins clusters').toBeGreaterThan(0);
      expect(paga.labelings).toEqual([clusters]);

      // One step a change, each the agent's of this turn. Marker genes opened on the clusters just shown: grouping by them
      // changes nothing and is no step, and the run says what it had opened with.
      const steps = (await stepFacts(page)).filter(step => Number(step.id.slice(1)) > before);
      expect(steps.map(step => step.type)).toEqual(['compute.neighbors', 'compute.umap', 'compute.leiden', 'analysis.run', 'compute.paga', 'setting.set']);
      const ran = steps.find(step => step.type === 'analysis.run').id;
      expect(await page.evaluate(id => window._cellucidHistories.current().active.steps.get(id).params.opened.markers.groupBy, ran)).toBe(clusters);
      expect(steps.every(step => step.origin === 'agent' && step.agent === 'Claude' && step.turn === steps[0].turn), 'every step is the agent\'s, of the one turn').toBe(true);
      const step = await headStep(page);

      // The reply shows both pictures as cards, each of the step shown.
      const log = page.locator('#agent-chat-log');
      const [viewId, plotId] = ['view_picture', 'analysis_picture'].map(name => calls.find(call => call.name === name).figure);
      expect([viewId, plotId]).toEqual(['f1', 'f2']);
      const viewCard = log.locator(`figure.chat-figure[data-figure="${viewId}"]`);
      const plotCard = log.locator(`figure.chat-figure[data-figure="${plotId}"]`);
      for (const card of [viewCard, plotCard]) {
        await expect(card).toHaveAttribute('data-standing', 'live');
        await expect(card.locator('.chat-figure-status-text')).toHaveText(`After step ${step}`);
        await expect.poll(() => pictureDrawn(card)).toBe(true);
      }
      expect(answer('analysis_picture').marks, 'PAGA\'s connectivity is drawn of groups').toBe('groups');
      await page.screenshot({ path: testInfo.outputPath('cards.png') });

      // 3. The person recolors by cell type: the view's card is of its step, changed since; the diagnostic's, of its
      // own result, stays live. Show step brings the view back.
      await page.locator('#categorical-field').selectOption(CELL_TYPE);
      await expect(viewCard.locator('.chat-figure-status-text')).toHaveText(`Of step ${step} · changed since`);
      await expect(plotCard.locator('.chat-figure-status-text')).toHaveText(`After step ${step}`);
      await viewCard.locator('.chat-figure-action').click();
      await expect(viewCard.locator('.chat-figure-status-text')).toHaveText(`After step ${step}`);
      expect(await headStep(page)).toBe(step);

      // 4. A reload: the chat reopens from its kept transcript, which holds the recipes and no picture; each card draws
      // again from its recipe (a diagnostic whose result's values are not here says so, and Make draws it).
      await whenHistoryKept(page);
      await page.goto(page.url(), { waitUntil: 'domcontentloaded' });
      await expectStarted(page);
      await waitForHistory(page);
      await page.evaluate(watchLoadOrder);
      await continueWhereLeftOff(page);
      await expect(page.locator('#agent-chat-panel')).toBeVisible();
      await expect(viewCard).toBeVisible();
      // The conversation is back, with no picture, before the page makes again any result the state shown needs
      // that this browser did not keep (one that keeps nothing between pages makes them all).
      await loadShownFirst(page, `${browserName} continued`, { cards: [[viewId, 'none'], [plotId, 'none']], made: [] });
      const kept = await page.evaluate(() => {
        const history = window._cellucidHistories.current();
        const [[, transcript]] = history.chatsOf(history.active.id);
        return JSON.stringify(transcript);
      });
      expect(JSON.parse(kept).figures.map(figure => figure.id)).toEqual([viewId, plotId]);
      expect(kept, 'the kept transcript holds no picture').not.toMatch(/data:image|iVBORw0KGgo|\/9j\/4/);
      await expect(viewCard.locator('.chat-figure-status-text')).toHaveText(`After step ${step}`);
      await expect.poll(() => pictureDrawn(viewCard)).toBe(true);
      // The page makes the results the state shown needs again (PAGA's for its graph on the view) while the card
      // asks for its picture: the card draws when PAGA's values are here first, else says so and Make draws it.
      const plotLine = plotCard.locator('.chat-figure-status-text');
      await expect(plotLine).toHaveText(new RegExp(`^(After step ${step}|Not made here)$`));
      // Looked at and pressed in one go: PAGA's values may land in between, which takes Make away.
      const pressed = await plotCard.locator('.chat-figure-action').evaluate(make => {
        if (make.hidden) return false;
        make.click();
        return true;
      });
      console.log(`[agent-workflow4] ${browserName} the diagnostic's card after the reload: ${pressed ? 'Make was pressed' : 'drawn'}`);
      await expect(plotLine).toHaveText(`After step ${step}`);
      await expect.poll(() => pictureDrawn(plotCard)).toBe(true);
      await idle(page);

      // 5. The chat's export: a ZIP of its Markdown and each picture at the size its recipe drew it.
      const sizes = await page.evaluate(() => {
        const history = window._cellucidHistories.current();
        const [[, transcript]] = history.chatsOf(history.active.id);
        return Object.fromEntries(transcript.figures.map(figure => [`figures/${figure.id}.jpg`, figure.recipe.size]));
      });
      const exported = await downloaded(page, () => page.locator('#agent-chat-export').click());
      expect(exported.name).toMatch(/\.zip$/);
      const archive = await openZipArchive(createByteReader(bytesByteSource(exported.bytes, { name: exported.name })));
      expect(archive.entries.map(entry => entry.path)).toEqual(['conversation.md', `figures/${viewId}.jpg`, `figures/${plotId}.jpg`]);
      const markdown = new TextDecoder().decode(await archive.entry('conversation.md').read());
      expect(markdown.match(/!\[[^\]]+\]\(figures\/f\d\.jpg\)/g)).toHaveLength(2);
      expect(markdown).not.toMatch(/\]\(figure:|data:/);
      for (const entry of archive.entries.filter(each => each.path.startsWith('figures/'))) {
        expect(await decoded(page, await entry.read()), entry.path).toEqual({ ...sizes[entry.path], varied: true });
      }

      // 6. Shared with the conversation and the results' values: the file holds both pictures, and another browser
      // shows them and draws the cards again.
      const included = await shareWithChats(page, testInfo, 'he-workflow4.cellucid-session', { results: 'include' });
      const read = await readHistoryFile(new Blob([included.bytes]));
      expect(read.figures.map(({ figure, mimeType }) => [figure, mimeType])).toEqual([[viewId, 'image/jpeg'], [plotId, 'image/jpeg']]);
      const withValues = await openedElsewhere(browser, server, included);
      for (const id of [viewId, plotId]) {
        const card = withValues.page.locator(`#agent-chat-log figure.chat-figure[data-figure="${id}"]`);
        await expect(card).toHaveAttribute('data-image', 'shown');
        await expect.poll(() => pictureDrawn(card)).toBe(true);
      }
      expect(withValues.errors).toEqual([]);
      await closeContextWithApplicationRetirement(withValues.context);

      // Shared with the results computed on open: the cards show the pictures the file carries while the page
      // computes again every result the state shown needs (here all four: the layout shown, the clusters colored by,
      // the PAGA graph drawn on it), and are of the step shown once it has.
      const recomputed = await shareWithChats(page, testInfo, 'he-workflow4-recompute.cellucid-session', { results: 'recompute' });
      const onOpen = await openedElsewhere(browser, server, recomputed);
      for (const id of [viewId, plotId]) {
        const card = onOpen.page.locator(`#agent-chat-log figure.chat-figure[data-figure="${id}"]`);
        await expect(card).toHaveAttribute('data-image', 'shown');
        await expect.poll(() => pictureDrawn(card)).toBe(true);
      }
      // PAGA, which the graph drawn on the view asks for, may be made as the load ends or just after it.
      const madeOnOpen = await loadShownFirst(onOpen.page, `${browserName} computed on open`, {
        cards: [[viewId, 'shown'], [plotId, 'shown']], made: ['neighbors', 'umap', 'leiden', 'paga'],
      });
      expect(madeOnOpen, 'the load itself made the results its state needs').toEqual(expect.arrayContaining(['neighbors', 'umap', 'leiden']));
      // The run that makes a result leaves the queue before the page takes the values in from the browser's storage
      // (`computed-data.js` `make`), so the results are asked for until each stands; one the page never takes in stays not made.
      await expect.poll(async () => (await asPerson(onOpen.page, 'compute.list')).results.map(row => [row.method, row.state]), 'every result computed on open')
        .toEqual([['neighbors', 'ready'], ['umap', 'ready'], ['leiden', 'ready'], ['paga', 'ready']]);
      await idle(onOpen.page);
      await expect(onOpen.page.locator(`#agent-chat-log figure.chat-figure[data-figure="${plotId}"] .chat-figure-status-text`)).toHaveText(`After step ${step}`);
      expect(onOpen.errors).toEqual([]);
      await closeContextWithApplicationRetirement(onOpen.context);

      // 7. The AnnData copy, and the session (its figures in it) applied by the packages to He as each reads it.
      const copy = await saveAnnDataCopy(page, browserName);
      const copyPath = testInfo.outputPath('he-workflow4.zarr.zip');
      await writeFile(copyPath, copy);
      const elements = { obsp: [graph, distances], obsm: [layout], obs: [clusters], paga: paga.arrays.find(array => array.key === 'paga').key };
      if (PYTHON_SKIP !== false) {
        testInfo.annotations.push({ type: 'not run', description: `the packages' applies: ${PYTHON_SKIP}` });
      } else {
        const folder = testInfo.outputPath('applied');
        const applied = python(PYTHON_SIDE, { copy: copyPath, session: included.path, store: path.join(DATASETS, SAMPLES.he), out: folder, forR: RSCRIPT !== null, elements });
        console.log(`[agent-workflow4] ${browserName} python: ${JSON.stringify(applied)}`);
        expect(applied.figures, 'the session holds the two figures, which the apply leaves alone').toEqual([viewId, plotId]);
        expect(applied.mismatched, 'cellucid-python\'s apply writes every value the copy holds').toEqual([]);
        expect(applied.written.length).toBeGreaterThan(0);
        if (RSCRIPT === null) {
          testInfo.annotations.push({ type: 'not run', description: 'cellucid-r\'s apply: CELLUCID_RSCRIPT names no Rscript' });
        } else {
          for (const kind of ['sce', 'seurat']) {
            const r = applyInR({ session: included.path, out: folder, kind });
            console.log(`[agent-workflow4] ${browserName} r ${kind}: ${JSON.stringify(r)}`);
            expect(r.compared, `cellucid-r's apply to a ${kind} writes every element Python compared`).toEqual(applied.written);
            expect(r.differ, `cellucid-r's apply to a ${kind} writes the values cellucid-python writes`).toEqual([]);
            expect(r.notApplied, `every computed result is written onto the ${kind}`).toEqual([]);
          }
        }
        await rm(folder, { recursive: true, force: true });
      }
      expect(errors).toEqual([]);
    } finally {
      await stopServing(server);
    }
  });

  test('its steps alone, kept in this browser, replayed on Garcia from Garcia\'s own scVI latent', async ({ page, browserName }) => {
    test.setTimeout(12 * 60_000);
    const errors = observeProductErrors(page);
    const server = await serveDatasets({ held: [SAMPLES.he] });
    try {
      await openSample(page, server, HE);
      const before = await headStep(page);
      // The steps the agent takes above. A UMAP of few epochs is a step as one of many is, and is run again on
      // Garcia's 219,731 cells.
      const { arrays: ofGraph } = await asPerson(page, 'compute.neighbors', { use_rep: 'scvi' });
      const graph = ofGraph.find(array => array.slot === 'obsp' && array.key.endsWith('connectivities')).key;
      await asPerson(page, 'compute.umap', { graph, maxiter: 30, show: true });
      const { arrays: ofLeiden } = await asPerson(page, 'compute.leiden', { graph, show: true });
      const clusters = ofLeiden.find(array => array.slot === 'obs').key;
      await asPerson(page, 'analysis.markers.set', { options: { groupBy: clusters } });
      await asPerson(page, 'analysis.run', { analysis: 'markers' });
      await asPerson(page, 'compute.paga', { graph, groups: clusters });
      await asPerson(page, 'setting.set', { setting: 'paga-overlay-enabled', value: true });
      await asPerson(page, 'color.by', { field: { source: 'obs', key: CELL_TYPE } });
      await idle(page);
      const steps = (await stepFacts(page)).filter(step => Number(step.id.slice(1)) > before);
      expect(steps.filter(step => /^(compute|analysis)\./.test(step.type)).map(step => step.type))
        .toEqual(expect.arrayContaining(['compute.neighbors', 'compute.umap', 'compute.leiden', 'analysis.run', 'compute.paga']));

      const plan = await asPerson(page, 'history.save', { content: 'steps', name: 'Workflow 4 on He' });
      await stopServing(server);
      const garcia = await serveDatasets({ held: [SAMPLES.garcia] });
      try {
        await openSample(page, garcia, GARCIA);
        const replayed = await asPerson(page, 'history.replay', { saved: plan.saved });
        await idle(page);
        await whenActionsDone(page);
        const report = replayed.report;
        console.log(`[agent-workflow4] ${browserName} replay on Garcia: ${JSON.stringify(report.map(entry => [entry.label, entry.outcome, entry.reason]))}`);
        expect(report.filter(entry => !['applied', 'unchanged'].includes(entry.outcome)).map(entry => `${entry.label}: ${entry.outcome} (${entry.reason})`), 'every step runs on Garcia').toEqual([]);
        const making = new Set(steps.filter(each => /^(compute|analysis)\./.test(each.type)).map(each => each.id));
        expect(report.filter(entry => making.has(entry.source) && entry.outcome !== 'applied').map(entry => entry.label), 'every computing step and the markers run on Garcia').toEqual([]);
        const there = await page.evaluate(() => window._cellucidCompute.results().map(row => ({ method: row.method, result: row.result, state: row.state })));
        expect(there.map(row => [row.method, row.state])).toEqual([['neighbors', 'ready'], ['umap', 'ready'], ['leiden', 'ready'], ['paga', 'ready']]);
        const numbers = async method => (await asPerson(page, 'compute.result', { result: there.find(row => row.method === method).result })).summary;
        const [neighborsThere, leidenThere, pagaThere] = [await numbers('neighbors'), await numbers('leiden'), await numbers('paga')];
        expect(neighborsThere.cells, 'the graph is of Garcia\'s cells').toBe(GARCIA.cells);
        console.log(`[agent-workflow4] ${browserName} Garcia: ${leidenThere.cells} cells, ${leidenThere.clusters} clusters; PAGA ${pagaThere.groups} groups, ${pagaThere.edges} edges`);
        expect(leidenThere.cells, 'the clusters are of Garcia\'s cells').toBe(GARCIA.cells);
        expect(leidenThere.clusters, 'Leiden finds Garcia\'s clusters').toBeGreaterThan(1);
        expect(pagaThere.groups, 'PAGA of Garcia\'s own clusters').toBe(leidenThere.clusters);
        expect(pagaThere.edges, 'PAGA joins Garcia\'s clusters').toBeGreaterThan(0);
      } finally {
        await stopServing(garcia);
      }
      expect(errors).toEqual([]);
    } finally {
      if (server.listening) {
        await stopServing(server);
      }
    }
  });
});

/**
 * Python's side: the session applied to He as anndata reads it (put back in its original order), every element the
 * walk made compared with the copy's; each written as R compares it (float64 values, a graph's entries by row then
 * column, the clusters as text); the figures the session holds, by id.
 */
const PYTHON_SIDE = String.raw`
import json, os, sys
import numpy as np, scipy.sparse as sp
import anndata, zarr
import cellucid

case = json.load(sys.stdin)
os.makedirs(case["out"], exist_ok=True)
elements = case["elements"]
session = cellucid.read_session(case["session"])
figures = [figure for conversation in session.conversations() for figure in conversation["figures"]]
copy = anndata.read_zarr(zarr.storage.ZipStore(case["copy"], mode="r"))
picked = cellucid.restore_original_order(anndata.read_zarr(case["store"]))
report = session.apply(picked, dry_run=False)
rows = copy.obs_names.get_indexer(picked.obs_names)
ordered = copy[rows]
mismatched, written = [], []

def write(name, values, dtype="<f8"):
    np.ascontiguousarray(values, dtype=dtype).tofile(os.path.join(case["out"], f"py-{name}"))

def entries(matrix):
    matrix = sp.coo_matrix(matrix)
    order = np.lexsort((matrix.col, matrix.row))
    return matrix.row[order], matrix.col[order], matrix.data[order].astype(np.float64)

for key in elements["obsp"]:
    a, b = sp.csr_matrix(picked.obsp[key]), sp.csr_matrix(ordered.obsp[key])
    if a.shape != b.shape or (a != b).nnz != 0:
        mismatched.append(f"obsp/{key}")
    i, j, x = entries(a)
    write(f"obsp-{key}-i", i, "<i4"); write(f"obsp-{key}-j", j, "<i4"); write(f"obsp-{key}-x", x)
    written.append(f"obsp-{key}")
for key in elements["obsm"]:
    a, b = np.asarray(picked.obsm[key], dtype=np.float64), np.asarray(ordered.obsm[key], dtype=np.float64)
    if a.shape != b.shape or not np.array_equal(a, b):
        mismatched.append(f"obsm/{key}")
    write(f"obsm-{key}", a)
    written.append(f"obsm-{key}")
for key in elements["obs"]:
    a, b = picked.obs[key], ordered.obs[key]
    if list(a.astype(str)) != list(b.astype(str)) or list(a.cat.categories) != list(b.cat.categories):
        mismatched.append(f"obs/{key}")
    with open(os.path.join(case["out"], f"py-obs-{key}"), "w") as out:
        out.write("\n".join(a.astype(str)))
    written.append(f"obs-{key}")
key = elements["paga"]
a = np.asarray(sp.csr_matrix(picked.uns[key]["connectivities"]).toarray(), dtype=np.float64)
b = np.asarray(sp.csr_matrix(copy.uns[key]["connectivities"]).toarray(), dtype=np.float64)
if a.shape != b.shape or not np.array_equal(a, b):
    mismatched.append(f"uns/{key}")
write(f"uns-{key}", a)
written.append(f"uns-{key}")

# He as R holds it, in the original order: its cells and genes, each embedding (float64, by rows) and each graph
# (its entries, rows and columns from 1), which the session's data mapping names.
if case["forR"]:
    sample = cellucid.restore_original_order(anndata.read_zarr(case["store"]))
    embeddings = {}
    for name, value in sample.obsm.items():
        value = np.asarray(value, dtype="<f8")
        value.tofile(os.path.join(case["out"], f"sample-obsm-{name}"))
        embeddings[name] = int(value.shape[1])
    graphs = []
    for name, value in sample.obsp.items():
        matrix = sp.coo_matrix(value)
        (matrix.row + 1).astype("<i4").tofile(os.path.join(case["out"], f"sample-obsp-{name}-i"))
        (matrix.col + 1).astype("<i4").tofile(os.path.join(case["out"], f"sample-obsp-{name}-j"))
        matrix.data.astype("<f8").tofile(os.path.join(case["out"], f"sample-obsp-{name}-x"))
        graphs.append({"key": name, "entries": int(matrix.nnz)})
    json.dump({"cells": sample.obs_names.tolist(), "genes": sample.var_names.tolist(), "embeddings": embeddings, "graphs": graphs, "elements": elements},
              open(os.path.join(case["out"], "object.json"), "w"))
print(json.dumps({"figures": figures, "mismatched": mismatched, "written": written,
                  "rows": sorted({row.status for row in report.plan.rows if row.kind == "computed"})}))
`;

/** R's side: He's cells as a SingleCellExperiment or a Seurat object, the session applied, each element written as Python wrote it. */
function applyInR(input) {
  const started = performance.now();
  const run = runChild(RSCRIPT, ['-e', R_SIDE, input.session, input.out, input.kind], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  expect(run.status, `${run.stderr}\n${run.stdout}`).toBe(0);
  const answer = JSON.parse(run.stdout.trim().split('\n').at(-1));
  const differ = [];
  for (const name of answer.written) {
    const parts = name.startsWith('obsp-') ? ['-i', '-j', '-x'] : [''];
    for (const part of parts) {
      if (!readFileSync(path.join(input.out, `r-${input.kind}-${name}${part}`)).equals(readFileSync(path.join(input.out, `py-${name}${part}`)))) differ.push(`${name}${part}`);
    }
  }
  return { compared: answer.written, differ, notApplied: answer.notApplied, ms: Math.round(performance.now() - started) };
}

const R_SIDE = String.raw`
args <- commandArgs(trailingOnly = TRUE)
session <- args[[1]]; out <- args[[2]]; kind <- args[[3]]
suppressMessages({library(cellucid); library(SingleCellExperiment); library(SeuratObject); library(Matrix)})
named <- jsonlite::read_json(file.path(out, "object.json"), simplifyVector = TRUE)
cells <- named$cells; genes <- named$genes; n <- length(cells)
counts <- Matrix::sparseMatrix(i = integer(), j = integer(), x = numeric(), dims = c(length(genes), n), dimnames = list(genes, cells))
object <- if (kind == "sce") {
  SingleCellExperiment(assays = list(counts = counts), colData = S4Vectors::DataFrame(row.names = cells))
} else {
  suppressWarnings(CreateSeuratObject(counts = counts))
}
for (key in names(named$embeddings)) {
  width <- named$embeddings[[key]]
  embedding <- matrix(readBin(file.path(out, paste0("sample-obsm-", key)), "double", n * width, 8L, endian = "little"), ncol = width, byrow = TRUE, dimnames = list(cells, NULL))
  name <- cellucid:::.computed_reduction_name(key, kind)
  if (kind == "sce") {
    reducedDim(object, name) <- embedding
  } else {
    prefix <- paste0(gsub("[^A-Za-z0-9]", "", name), "_")
    colnames(embedding) <- paste0(prefix, seq_len(width))
    object[[name]] <- suppressWarnings(CreateDimReducObject(embeddings = embedding, key = prefix, assay = DefaultAssay(object)))
  }
}
for (graph in split(named$graphs, seq_len(nrow(named$graphs)))) {
  read <- function(part, type, size) readBin(file.path(out, paste0("sample-obsp-", graph$key, "-", part)), type, graph$entries, size, endian = "little")
  entries <- Matrix::sparseMatrix(i = read("i", "integer", 4L), j = read("j", "integer", 4L), x = read("x", "double", 8L), dims = c(n, n), dimnames = list(cells, cells))
  if (kind == "sce") SingleCellExperiment::colPair(object, graph$key) <- entries else object[[graph$key]] <- SeuratObject::as.Graph(entries)
}
object <- cellucid_apply_session(object, session, dry_run = FALSE)
table <- attr(object, "cellucid_apply_report")$plan$rows
uns <- if (kind == "sce") S4Vectors::metadata(object) else methods::slot(object, "misc")
path_of <- function(name) file.path(out, paste0("r-", kind, "-", name))
elements <- named$elements
written <- character()
for (key in elements$obsp) {
  held <- if (kind == "sce") SingleCellExperiment::colPair(object, key, asSparse = TRUE) else methods::as(object[[key]], "CsparseMatrix")
  entries <- Matrix::summary(methods::as(held, "CsparseMatrix"))
  order <- order(entries$i, entries$j)
  writeBin(as.integer(entries$i[order] - 1L), path_of(paste0("obsp-", key, "-i")), size = 4L, endian = "little")
  writeBin(as.integer(entries$j[order] - 1L), path_of(paste0("obsp-", key, "-j")), size = 4L, endian = "little")
  writeBin(as.double(entries$x[order]), path_of(paste0("obsp-", key, "-x")), endian = "little")
  written <- c(written, paste0("obsp-", key))
}
for (key in elements$obsm) {
  name <- cellucid:::.computed_reduction_name(key, kind)
  held <- if (kind == "sce") reducedDim(object, name) else SeuratObject::Embeddings(object, name)
  writeBin(as.double(t(as.matrix(held))), path_of(paste0("obsm-", key)), endian = "little")
  written <- c(written, paste0("obsm-", key))
}
for (key in elements$obs) {
  values <- if (kind == "sce") SummarizedExperiment::colData(object)[[key]] else object[[key]][[1L]]
  writeChar(paste(as.character(values), collapse = "\n"), path_of(paste0("obs-", key)), eos = NULL)
  written <- c(written, paste0("obs-", key))
}
key <- elements$paga
writeBin(as.double(t(as.matrix(uns[[key]]$connectivities))), path_of(paste0("uns-", key)), endian = "little")
written <- c(written, paste0("uns-", key))
cat(jsonlite::toJSON(list(written = written, notApplied = as.list(table$name[table$kind == "computed" & table$status != "write"])), auto_unbox = TRUE), "\n")
`;
