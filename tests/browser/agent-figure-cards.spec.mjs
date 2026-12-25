/**
 * A figure in an agent's reply, as a person meets it (`app/agent/chat/figure-card.js`):
 * the scripted model takes a picture of the view and shows it with
 * `![…](figure:f1)`; the card shows the picture, opens it large (Escape
 * closes it and the focus is back on the card), says "changed since" once
 * the person recolors, shows its step again with Show step, is drawn again in
 * the theme the person changes to (the background, never picked, follows it),
 * one chosen while it draws too, and after a reload draws its picture again
 * from its recipe. A diagnostic's card of a computed result stays live while
 * another result is computed (it is compared at its own result), and after a
 * reload, its result's values not made yet, reads "Not made here" until Make
 * makes them (no step) and it draws; made by the page instead (the Computed
 * list's Make), it draws by itself, and another result's values made leave
 * it waiting, unchanged. Nothing a card shows is loaded from outside the page.
 *
 * Figures leave the page as pictures (`figure-image.js`, `export.js`,
 * `session/session-figures.js`): the chat's export is a ZIP of its Markdown
 * and each picture at its size, a figure of a step no longer shown drawn at
 * its step and the step shown put back; the share dialog says how many
 * figures a file with conversations holds and the size of their pictures;
 * opened in another browser, the conversation shows what its author saw.
 */
import { expect, test } from './helpers/test.mjs';
import {
  AGENT_DATASET_URL, CELL_TYPE, COLOR_BY_SCORE, installScriptedModel, observeProductErrors, openAgentDataset, openChat, queueReplies, say,
} from './helpers/agent-chat.mjs';
import { continueWhereLeftOff, expectStarted } from './helpers/start.mjs';
import { APP_ORIGIN, SAMPLE_ORIGIN } from './helpers/origins.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { clickLoadSession } from './helpers/session-buttons.mjs';
import { closeContextWithApplicationRetirement } from './helpers/test.mjs';
import { whenHistoryKept } from './helpers/state-history.mjs';
import { openZipArchive } from '../../assets/js/formats/zip/index.js';
import { createByteReader } from '../../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../../assets/js/formats/io/byte-source.js';
import { readHistoryFile } from '../../assets/js/app/session/history-file.js';

test.beforeEach(({ page }) => page.addInitScript(installScriptedModel));

/** The lightness (0 to 255) of the card's picture at its corner: the background it was drawn on. */
async function pictureBackground(card) {
  return card.locator('.chat-figure-open img').evaluate(async image => {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    context.drawImage(image, 2, 2, 1, 1, 0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    return Math.round((red + green + blue) / 3);
  });
}

/** Whether the card's picture is drawn (its image decoded, not an empty box). */
async function pictureDrawn(card) {
  return card.locator('.chat-figure-open img').evaluate(image => image.complete && image.naturalWidth > 0);
}

test('a reply\'s figure: drawn, opened and closed, changed since a recolor, its step shown again, redrawn in the theme chosen and after a reload', async ({ page }, testInfo) => {
  const errors = observeProductErrors(page);
  // Every request of the page, by its address and kind: a card loads nothing from outside it.
  const requests = [];
  page.on('request', request => requests.push({ url: request.url(), type: request.resourceType() }));
  await openAgentDataset(page);
  await openChat(page);
  await queueReplies(page, [
    { text: 'Coloring, then a picture.', calls: [COLOR_BY_SCORE, { name: 'view_picture', args: { width: 320, height: 240 } }] },
    { text: 'The score rises along the main branch:\n\n![Cells colored by score](figure:f1)\n\nThe tips score highest.' },
  ]);
  await say(page, 'Color by score and show me');

  const log = page.locator('#agent-chat-log');
  const card = log.locator('figure.chat-figure[data-figure="f1"]');
  const status = card.locator('.chat-figure-status-text');
  const action = card.locator('.chat-figure-action');
  await expect(card).toBeVisible();
  await expect(card.locator('figcaption')).toHaveText('Cells colored by score');
  await expect(card.locator('.chat-figure-open img')).toHaveAttribute('alt', 'Cells colored by score');
  await expect(card).toHaveAttribute('data-standing', 'live');
  await expect.poll(() => pictureDrawn(card)).toBe(true);
  const shownStep = await page.evaluate(() => window._cellucidHistories.current().active.headId);
  const step = Number(shownStep.slice(1));
  await expect(status).toHaveText(`After step ${step}`);
  await expect(action).toBeHidden();
  // The words around it stay the reply's; the model was told the id after the picture's result.
  await expect(log.locator('.agent-msg-agent').last()).toContainText('The tips score highest.');
  const told = await page.evaluate(() => window.__agentRequests[1].messages.at(-1).results.at(-1).content.at(-1).text);
  expect(told).toContain('figure:f1');

  // The line opens to what drew it and what it is compared by.
  const head = card.locator('.chat-figure-head');
  await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  await expect(card.locator('.chat-figure-facts')).toBeVisible();
  await expect(card.locator('.chat-figure-facts')).toContainText('view.picture');
  await page.screenshot({ path: testInfo.outputPath('figure-card-light.png') });
  await head.click();
  await expect(card.locator('.chat-figure-facts')).toBeHidden();

  // Open: the picture large; Escape closes it and the focus is back on the card.
  await card.locator('.chat-figure-open').click();
  const modal = page.locator('.analysis-modal.chat-figure-modal');
  await expect(modal).toBeVisible();
  await expect(modal.locator('.chat-figure-modal-image')).toHaveAttribute('alt', 'Cells colored by score');
  await expect.poll(() => modal.locator('.chat-figure-modal-image').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(modal).toHaveCSS('opacity', '1');
  await expect(modal.locator('.analysis-modal-content')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: testInfo.outputPath('figure-open-light.png') });
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(card.locator('.chat-figure-open')).toBeFocused();

  // The person recolors: the picture is of a state no longer shown.
  await page.evaluate(async field => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    await getActions().dispatch('color.by', { field });
  }, CELL_TYPE);
  await expect(status).toHaveText(`Of step ${step} · changed since`);
  await expect(action).toHaveText(`Show step ${step}`);
  await expect(card).toHaveAttribute('data-standing', 'changed');
  await expect.poll(() => pictureDrawn(card), { message: 'the picture as drawn stays' }).toBe(true);
  // Show step: the history shows it again, and the card is live.
  await action.click();
  await expect.poll(() => page.evaluate(() => window._cellucidHistories.current().active.headId)).toBe(shownStep);
  await expect(status).toHaveText(`After step ${step}`);
  await expect(action).toBeHidden();

  // The theme changes (Display, under Visualization), and the background, never picked, follows it. Neither is a
  // change of the state the picture is of: the card stays live, and its picture is drawn again in the dark theme.
  const picture = card.locator('.chat-figure-open img');
  const light = await picture.getAttribute('src');
  expect(await pictureBackground(card)).toBeGreaterThan(160);
  await page.locator('#visualization-section > summary').click();
  await expect(page.locator('#visualization-section')).toHaveAttribute('open', '');
  await page.locator('#theme-select').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(picture).not.toHaveAttribute('src', light);
  await expect(status).toHaveText(`After step ${step}`);
  await expect(action).toBeHidden();
  expect(await pictureBackground(card)).toBeLessThan(96);
  await page.screenshot({ path: testInfo.outputPath('figure-card-dark.png') });
  await card.locator('.chat-figure-open').click();
  await expect.poll(() => modal.locator('.chat-figure-modal-image').evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await expect(modal).toHaveCSS('opacity', '1');
  await expect(modal.locator('.analysis-modal-content')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: testInfo.outputPath('figure-open-dark.png') });
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  // Back to light, and dark again once the picture is drawn for it but before the card has it: its bytes are read a
  // frame after the theme changed, so the card is still drawing when the cards follow the change. The one shown at the
  // end is dark.
  const dark = await picture.getAttribute('src');
  await page.evaluate(() => {
    const { arrayBuffer } = Blob.prototype;
    Blob.prototype.arrayBuffer = async function arrayBufferAsTheThemeChanges() {
      if (this.type !== 'image/png') return arrayBuffer.call(this);
      Blob.prototype.arrayBuffer = arrayBuffer;
      const theme = document.getElementById('theme-select');
      theme.value = 'dark';
      theme.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(resolve => { requestAnimationFrame(resolve); });
      return arrayBuffer.call(this);
    };
  });
  await page.locator('#theme-select').selectOption('light');
  await expect(picture).not.toHaveAttribute('src', dark);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(status).toHaveText(`After step ${step}`);
  expect(await pictureBackground(card)).toBeLessThan(96);

  // A reload: the conversation comes back with its figure as a recipe, and the card draws it again.
  await whenHistoryKept(page);
  await page.goto(AGENT_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await continueWhereLeftOff(page);
  await expect(page.locator('#agent-chat-panel')).toBeVisible();
  const again = page.locator('#agent-chat-log figure.chat-figure[data-figure="f1"]');
  await expect(again).toBeVisible();
  await expect(again.locator('.chat-figure-status-text')).toHaveText(`After step ${step}`);
  await expect.poll(() => pictureDrawn(again)).toBe(true);
  await expect(again).toHaveAttribute('data-image', 'shown');

  const outside = requests.filter(({ url }) => !url.startsWith(APP_ORIGIN) && !url.startsWith(SAMPLE_ORIGIN) && !url.startsWith('blob:') && !url.startsWith('data:'));
  expect(outside).toEqual([]);
  // The only images fetched are the page's own files; a card's are blobs this page made.
  expect(requests.filter(({ url, type }) => type === 'image' && !url.startsWith('blob:') && !url.startsWith(`${APP_ORIGIN}/assets/`))).toEqual([]);
  expect(errors).toEqual([]);
});

/** Dispatch an action as the person does (the page's own dispatcher): its outcome. */
const asPerson = (page, type, params = {}) => page.evaluate(async ([actionType, actionParams]) => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  return (await getActions().dispatch(actionType, actionParams)).outcome ?? null;
}, [type, params]);

/** The state of the computed result named `name` (`compute.list`). */
const resultState = async (page, name) => (await asPerson(page, 'compute.list')).results.find(row => row.result === name)?.state ?? null;

/**
 * The agent shows the distributions of the QC metrics the person computed: the result's name and the step its card is
 * of, once the card is drawn.
 */
async function diagnosticShown(page) {
  await openAgentDataset(page);
  await openChat(page);
  // The person computes the cells' QC metrics; the agent shows its distributions.
  await asPerson(page, 'compute.qc-metrics', {});
  await idle(page);
  const name = (await asPerson(page, 'compute.list')).results.find(row => row.method === 'qc-metrics').result;
  await queueReplies(page, [
    { calls: [{ name: 'analysis_picture', args: { result: name, diagnostic: 'distributions', width: 480, height: 320 } }] },
    { text: `The counts per cell:\n\n![Counts per cell](figure:f1)` },
  ]);
  await say(page, 'Show the QC distributions');
  const card = page.locator('#agent-chat-log figure.chat-figure[data-figure="f1"]');
  const status = card.locator('.chat-figure-status-text');
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-standing', 'live');
  await expect.poll(() => pictureDrawn(card)).toBe(true);
  const step = Number((await page.evaluate(() => window._cellucidHistories.current().active.headId)).slice(1));
  await expect(status).toHaveText(`After step ${step}`);
  return { name, step };
}

test('a diagnostic\'s figure: drawn, live while another result is computed, after a reload not made here until Make', async ({ page }) => {
  const errors = observeProductErrors(page);
  const { name, step } = await diagnosticShown(page);
  const card = page.locator('#agent-chat-log figure.chat-figure[data-figure="f1"]');
  const status = card.locator('.chat-figure-status-text');

  // Another result computed: a step, and another result in the computed state, but not this picture's.
  await asPerson(page, 'compute.highly-variable-genes', { flavor: 'seurat' });
  await idle(page);
  await expect.poll(() => page.evaluate(() => window._cellucidHistories.current().active.headId)).not.toBe(`s${step}`);
  await expect(status).toHaveText(`After step ${step}`);
  await expect(card).toHaveAttribute('data-standing', 'live');

  // A reload: the figure comes back as its recipe, and its result as a recipe too, its values not in this page
  // until they are made. The card says so and offers Make, which makes them (no step), then draws.
  await whenHistoryKept(page);
  await page.goto(AGENT_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await continueWhereLeftOff(page);
  const make = card.locator('.chat-figure-action');
  await expect(card).toBeVisible();
  await expect(status).toHaveText('Not made here');
  expect(await resultState(page, name)).toBe('not-made');
  await expect(make).toHaveText('Make');
  await expect(card).toHaveAttribute('data-image', 'none');
  const steps = await page.evaluate(() => window._cellucidHistories.current().active.steps.size);
  await make.click();
  await expect(status).toHaveText(`After step ${step}`);
  await expect(make).toBeHidden();
  await expect.poll(() => pictureDrawn(card)).toBe(true);
  expect(await resultState(page, name)).toBe('ready');
  expect(await page.evaluate(() => window._cellucidHistories.current().active.steps.size), 'Make records no step').toBe(steps);
  expect(errors).toEqual([]);
});

test('a diagnostic\'s figure after a reload waits for its own result\'s values, whoever makes them, and then draws by itself', async ({ page }) => {
  const errors = observeProductErrors(page);
  const { name, step } = await diagnosticShown(page);
  await asPerson(page, 'compute.highly-variable-genes', { flavor: 'seurat' });
  await idle(page);
  const card = page.locator('#agent-chat-log figure.chat-figure[data-figure="f1"]');
  const line = card.locator('.chat-figure-status-text');
  const make = card.locator('.chat-figure-action');

  // Reloaded, and the values made by the page, not the card (the person's Make in Computed): the card follows
  // the computed data and draws, no click. Another result's values made first leave it as it is: it waits for its
  // own, saying so, and reads nothing meanwhile.
  await whenHistoryKept(page);
  await page.goto(AGENT_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await continueWhereLeftOff(page);
  await expect(line).toHaveText('Not made here');
  const other = (await asPerson(page, 'compute.list')).results.find(row => row.method === 'highly-variable-genes').result;
  expect(await resultState(page, other)).toBe('not-made');
  // What the card's line says, the pictures read and the lists of results read, from here on.
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const text = document.querySelector('#agent-chat-log figure.chat-figure[data-figure="f1"] .chat-figure-status-text');
    const seen = window._figureStatusSeen = [];
    const pictures = window._figurePictureReads = [];
    const lists = window._figureListsRead = [];
    new MutationObserver(() => seen.push(text.textContent)).observe(text, { childList: true, characterData: true, subtree: true });
    getActions().subscribe(event => {
      if (event.kind === 'start' && event.type === 'analysis.picture') pictures.push(event.params.result);
      if (event.kind === 'done' && event.type === 'compute.list') lists.push(event.outcome);
    });
  });
  await asPerson(page, 'compute.make', { result: other });
  // The card, waiting, looks at what is made once the values are mounted (a list of the results read).
  await expect.poll(() => page.evaluate(() => window._figureListsRead.length)).toBeGreaterThanOrEqual(1);
  expect(await resultState(page, other)).toBe('ready');
  expect(await resultState(page, name)).toBe('not-made');
  expect(await page.evaluate(() => [...window._figureStatusSeen]), 'another result made: the card still waits, unchanged').toEqual([]);
  expect(await page.evaluate(() => [...window._figurePictureReads]), 'and draws nothing').toEqual([]);
  await expect(make).toBeVisible();
  await asPerson(page, 'compute.make', { result: name });
  await expect(line).toHaveText(`After step ${step}`);
  await expect(make).toBeHidden();
  await expect.poll(() => pictureDrawn(card)).toBe(true);
  expect(await page.evaluate(() => [...window._figurePictureReads]), 'its own values made: drawn once').toEqual([name]);
  expect(errors).toEqual([]);
});

/** The file a click downloads: its name and bytes. */
async function downloaded(page, click) {
  const downloadPromise = page.waitForEvent('download');
  await click();
  const download = await downloadPromise;
  const { readFile } = await import('node:fs/promises');
  return { name: download.suggestedFilename(), bytes: new Uint8Array(await readFile(await download.path())) };
}

/** A picture decoded by the page as the person's browser would: its size and whether anything is drawn on it. */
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
    // Opaque everywhere: a JPEG has no transparency, so the picture stands on its background.
    let opaque = true;
    for (let i = 3; i < pixels.length && opaque; i += 4) opaque = pixels[i] === 255;
    return { width: bitmap.width, height: bitmap.height, varied, opaque };
  }, [Buffer.from(bytes).toString('base64'), mimeType]);
}

/** The chat's export, read: its file name, its Markdown and each picture's size. */
async function exportedChat(page) {
  const file = await downloaded(page, () => page.locator('#agent-chat-export').click());
  const archive = await openZipArchive(createByteReader(bytesByteSource(file.bytes, { name: file.name })));
  const pictures = {};
  for (const entry of archive.entries.filter(each => each.path.startsWith('figures/'))) pictures[entry.path] = await decoded(page, await entry.read());
  return { name: file.name, paths: archive.entries.map(entry => entry.path), markdown: new TextDecoder().decode(await archive.entry('conversation.md').read()), pictures };
}

test('figures leave the page as pictures: the export a ZIP with each at its size, a share carrying them, shown to whoever opens it', async ({ page, browser }, testInfo) => {
  test.setTimeout(240_000);
  const errors = observeProductErrors(page);
  await openAgentDataset(page);
  await openChat(page);
  await queueReplies(page, [
    { text: 'By score, then by type.', calls: [COLOR_BY_SCORE, { name: 'view_picture', args: { width: 320, height: 240 } }] },
    { calls: [{ name: 'color_by', args: { field: CELL_TYPE } }, { name: 'view_picture', args: { width: 400, height: 300 } }] },
    { text: 'By score:\n\n![Cells colored by score](figure:f1)\n\nBy type:\n\n![Cells colored by type](figure:f2)' },
  ]);
  await say(page, 'Show the cells by score, then by type');
  const log = page.locator('#agent-chat-log');
  const first = log.locator('figure.chat-figure[data-figure="f1"]');
  const second = log.locator('figure.chat-figure[data-figure="f2"]');
  await expect(first).toHaveAttribute('data-standing', 'changed');
  await expect(second).toHaveAttribute('data-standing', 'live');
  const step = Number((await page.evaluate(() => window._cellucidHistories.current().active.headId)).slice(1));
  // The size each picture was drawn at, as its recipe keeps it (a view's picture adds its legend to the box asked).
  const sizes = await page.evaluate(() => {
    const history = window._cellucidHistories.current();
    const [[, transcript]] = history.chatsOf(history.active.id);
    return Object.fromEntries(transcript.figures.map(figure => [`figures/${figure.id}.jpg`, figure.recipe.size]));
  });
  const drawnAt = path => ({ ...sizes[path], varied: true, opaque: true });

  // The export: the pictures the tool returned, each at the size it was drawn, and the recipe line of each.
  const held = await exportedChat(page);
  expect(held.name).toMatch(/^cellucid-chat-.*\.zip$/);
  expect(held.paths).toEqual(['conversation.md', 'figures/f1.jpg', 'figures/f2.jpg']);
  expect(held.pictures['figures/f1.jpg']).toEqual(drawnAt('figures/f1.jpg'));
  expect(held.pictures['figures/f2.jpg']).toEqual(drawnAt('figures/f2.jpg'));
  expect(held.markdown).toContain('![Cells colored by score](figures/f1.jpg)');
  expect(held.markdown).toMatch(/\*Figure f2 · `view_picture \{"width":400,"height":300,"view":"View 1"\}` · after step \d+ \(/);
  expect(held.markdown).not.toMatch(/\]\(figure:|data:/);

  // A reload: the figures come back as recipes. The one of the step shown draws itself; the other, of a step no
  // longer shown, has no picture until the export draws it at its step and shows the step shown again.
  await whenHistoryKept(page);
  await page.goto(AGENT_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await continueWhereLeftOff(page);
  await expect(second).toHaveAttribute('data-image', 'shown');
  await expect(first).toHaveAttribute('data-image', 'none');
  await expect(first.locator('.chat-figure-status-text')).toHaveText(/^Of step \d+ · changed since$/);

  // Share with the conversations: the dialog says how many figures go and, once drawn, their pictures' size.
  await page.locator('#history-share-btn').click();
  await expect(page.locator('#history-share-dialog')).toBeVisible();
  await page.locator('#history-share-chats').check();
  await expect(page.locator('#history-share-summary')).toHaveText(/ · 2 figures, \d+(\.\d+)? (KB|MB)$/);
  await page.locator('#history-share-inside-btn').click();
  await expect(page.locator('#history-share-inside dt:text-is("Conversations") + dd')).toHaveText(/^1, with 2 figures: 1 picture \(\d+(\.\d+)? (KB|MB)\), 1 recipe$/);
  await page.screenshot({ path: testInfo.outputPath('share-dialog-light.png') });
  await page.locator('#history-share-dialog .app-dialog-close').click();

  const drawnAtItsStep = await exportedChat(page);
  expect(drawnAtItsStep.paths).toEqual(['conversation.md', 'figures/f1.jpg', 'figures/f2.jpg']);
  expect(drawnAtItsStep.pictures['figures/f1.jpg']).toEqual(drawnAt('figures/f1.jpg'));
  expect(await page.evaluate(() => window._cellucidHistories.current().active.headId), 'the step shown is shown again').toBe(`s${step}`);
  // The picture drawn at its step is the card's now: what the export drew, the share carries.
  await expect(first).toHaveAttribute('data-image', 'shown');

  // In the dark theme, the dialog's row and its summary; both pictures go.
  await page.locator('#visualization-section > summary').click();
  await page.locator('#theme-select').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('#history-share-btn').click();
  await page.locator('#history-share-chats').check();
  await page.locator('#history-share-inside-btn').click();
  await expect(page.locator('#history-share-inside dt:text-is("Conversations") + dd')).toHaveText(/^1, with 2 figures: 2 pictures \(\d+(\.\d+)? (KB|MB)\)$/);
  await page.screenshot({ path: testInfo.outputPath('share-dialog-dark.png') });
  const shared = await downloaded(page, () => page.locator('#history-share-save').click());
  const read = await readHistoryFile(new Blob([shared.bytes]));
  expect(read.figures.map(({ figure, mimeType }) => [figure, mimeType])).toEqual([['f1', 'image/jpeg'], ['f2', 'image/jpeg']]);
  for (const picture of read.figures) expect(await decoded(page, picture.bytes)).toMatchObject({ varied: true, opaque: true });

  // Another browser opens the file: the conversation shows the pictures its author saw, of the step each was of.
  const other = await browser.newContext();
  const recipient = await other.newPage();
  const recipientErrors = observeProductErrors(recipient);
  await recipient.addInitScript(installScriptedModel);
  await openAgentDataset(recipient);
  const chooserPromise = recipient.waitForEvent('filechooser');
  await clickLoadSession(recipient);
  await (await chooserPromise).setFiles({ name: 'figures.cellucid-session', mimeType: 'application/octet-stream', buffer: Buffer.from(shared.bytes) });
  await openChat(recipient);
  const received = recipient.locator('#agent-chat-log figure.chat-figure[data-figure="f1"]');
  await expect(received).toBeVisible();
  await expect(received).toHaveAttribute('data-image', 'shown');
  await expect.poll(() => pictureDrawn(received)).toBe(true);
  await expect(recipient.locator('#agent-chat-log figure.chat-figure[data-figure="f2"]')).toHaveAttribute('data-image', 'shown');
  await closeContextWithApplicationRetirement(other);
  expect(recipientErrors).toEqual([]);
  expect(errors).toEqual([]);
});
