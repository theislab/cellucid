/**
 * The view card (`relay/view-app.js`, MCP Apps `ui://cellucid/view`) in a
 * host played by the spec: a page that frames the card's HTML in a
 * sandboxed iframe and speaks the host's side of the MCP Apps protocol over
 * `postMessage`, as Claude and ChatGPT do.
 *
 * - The card asks `ui/initialize` with its app info and protocol version,
 *   takes the host's theme and style variables, then says
 *   `ui/notifications/initialized`; nothing is sent to it before that.
 * - A picture's result (`view_picture`) is drawn; its notes are shown; the
 *   dataset's name heads the card, Open in Cellucid opens its link. Refresh
 *   asks the same tool with the arguments it was called with
 *   (`ui/notifications/tool-input`), at the card's width.
 * - A plot's picture (`analysis_picture`) is headed by its title; Refresh
 *   asks for the same plot at the card's width, in the shape it was asked
 *   at. The tool is the one the host names (`toolInfo`), or, from a host
 *   that names none, the one the call's arguments are for (a plot's names its
 *   target); a refusal is said, and Refresh asks again.
 * - A dataset opened (`dataset_open`, no picture) is drawn by asking the
 *   host for `view_picture` at the card's width; Refresh asks again.
 * - A picture left out (larger than a chat takes) says so; a tool error is
 *   said; teardown is answered.
 * - The card reaches nothing but its host: no request leaves the frame.
 *
 * Every result's text is the tab's: its JSON between the data tags
 * (`resultDataText`), then Cellucid's own sentences.
 */
import { expect, test } from './helpers/test.mjs';
import { viewAppHtml } from '../../relay/view-app.js';
import { resultDataText } from '../../assets/js/app/agent/bridge/relay-protocol.js';

/** A result's text as the tab writes it (`mcp-content.js`): its JSON as data. */
const dataText = value => resultDataText(JSON.stringify(value));
const EMPTY = dataText({});

/** A 64 × 48 PNG of one color, as base64. */
async function pngOf(page, color) {
  return page.evaluate(async fill => {
    const canvas = new OffscreenCanvas(64, 48);
    const context = canvas.getContext('2d');
    context.fillStyle = fill;
    context.fillRect(0, 0, 64, 48);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, color);
}

const HOST = `<!doctype html><html><head><meta charset="utf-8"><title>host</title></head><body>
<iframe id="card" sandbox="allow-scripts" style="width:600px;height:900px;border:0"></iframe>
<script>
  window.hostLog = [];
  window.hostInitialized = false;
  window.hostCalls = [];
  window.hostAnswers = {};
  // The tool the host says the card was opened for (its context's toolInfo), if it says one.
  window.hostToolInfo = null;
  const frame = document.getElementById('card');
  window.addEventListener('message', event => {
    if (event.source !== frame.contentWindow) return;
    const message = event.data;
    window.hostLog.push(message);
    const reply = result => frame.contentWindow.postMessage({ jsonrpc: '2.0', id: message.id, result }, '*');
    switch (message.method) {
      case 'ui/initialize':
        reply({ protocolVersion: '2026-01-26', hostInfo: { name: 'spec-host', version: '1' }, hostCapabilities: { openLinks: {}, serverTools: {} },
          hostContext: { theme: 'dark', styles: { variables: { '--color-text-primary': 'rgb(1, 2, 3)' } }, displayMode: 'inline',
          ...(window.hostToolInfo ? { toolInfo: window.hostToolInfo } : {}) } });
        return;
      case 'ui/notifications/initialized':
        window.hostInitialized = true;
        return;
      case 'tools/call':
        window.hostCalls.push(message.params);
        reply(window.hostAnswers[message.params.name]);
        return;
      case 'ui/open-link':
        reply({});
        return;
      default:
    }
  });
  window.send = message => frame.contentWindow.postMessage(message, '*');
</script></body></html>`;

/** The card loaded in the host, initialized; `tool` is the tool the host says it is for, if any. */
async function openCard(page, tool = null) {
  await page.setContent(HOST);
  await page.evaluate(name => { window.hostToolInfo = name ? { id: 7, tool: { name, inputSchema: { type: 'object' } } } : null; }, tool);
  await page.evaluate(html => { document.getElementById('card').srcdoc = html; }, viewAppHtml());
  await expect.poll(() => page.evaluate(() => window.hostInitialized)).toBe(true);
  return page.frameLocator('#card');
}

/** The host tells the card the arguments its tool was called with, then the tool's result. */
async function callShown(page, args, result) {
  await page.evaluate(([input, params]) => {
    window.send({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: input } });
    window.send({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params });
  }, [args, result]);
}

/** A picture tool's result as the tab answers it: its data, then the image. */
const pictureResult = (png, data, meta) => ({
  content: [{ type: 'text', text: dataText(data) }, { type: 'image', data: png, mimeType: 'image/png' }],
  isError: false,
  ...(meta ? { _meta: meta } : {}),
});

/** The canvas's color at its center, from inside the card. */
function centreColor(page) {
  return page.frameLocator('#card').locator('#picture').evaluate(canvas => {
    if (canvas.hidden || canvas.width === 0) return null;
    const [r, g, b] = canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
    return [r, g, b];
  });
}

test('the card speaks MCP Apps: initialize, then a picture drawn, Refresh and Open in Cellucid through its host', async ({ page }) => {
  const outside = [];
  page.on('request', request => {
    if (!request.url().startsWith('about:') && !request.url().startsWith('data:')) outside.push(request.url());
  });
  await page.setContent(HOST);
  const red = await pngOf(page, '#ff0000');
  const blue = await pngOf(page, '#0000ff');
  const meta = { 'cellucid/view': { dataset: 'Pancreas', link: 'https://app.cellucid.com/?dataset=pancreas', step: { name: 'step 3', label: 'Colored by cell_type' }, version: '0.9.7' } };
  await page.evaluate(html => { document.getElementById('card').srcdoc = html; }, viewAppHtml());
  await expect.poll(() => page.evaluate(() => window.hostInitialized)).toBe(true);
  const initialize = await page.evaluate(() => window.hostLog.find(message => message.method === 'ui/initialize'));
  expect(initialize.params).toEqual({
    appInfo: { name: 'Cellucid view', version: expect.any(String) },
    appCapabilities: { availableDisplayModes: ['inline'] },
    protocolVersion: '2026-01-26',
  });
  const card = page.frameLocator('#card');
  // The host's theme and its style variables.
  await expect(card.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(card.locator('h1')).toHaveCSS('color', 'rgb(1, 2, 3)');

  // A picture's result is drawn, headed with its dataset (the view has no name of its own).
  await callShown(page, { view: 'View 2', legend: false, width: 320, height: 240 }, pictureResult(red,
    { png: { image: 1, mimeType: 'image/png', bytes: 100 }, width: 64, height: 48, label: null, notes: ['The grid is not drawn.'] }, meta));
  await expect.poll(() => centreColor(page)).toEqual([255, 0, 0]);
  await expect(card.locator('#title')).toHaveText('Pancreas');
  await expect(card.locator('#notes')).toHaveText('The grid is not drawn.');
  await expect(card.locator('#open')).toHaveText('Open in Cellucid');
  // The step is said as the tab names it (`_meta`'s `step.name`, as the chat's figure cards name it) with its label.
  const { step } = meta['cellucid/view'];
  await expect(card.locator('#status')).toContainText(`, after ${step.name}: ${step.label}.`);
  // It says its size to the host: the height of what it shows, less than its frame's here, and no more than the frame's width.
  await expect.poll(() => page.evaluate(() => window.hostLog.findLast(message => message.method === 'ui/notifications/size-changed')?.params))
    .toEqual({ width: 600, height: await card.locator('main').evaluate(main => Math.ceil(main.getBoundingClientRect().height)) });

  // Refresh asks the host for the same view, as it was asked, at the card's width.
  await page.evaluate(([png, metadata, text]) => {
    window.hostAnswers.view_picture = { content: [{ type: 'text', text }, { type: 'image', data: png, mimeType: 'image/png' }], isError: false, _meta: metadata };
  }, [blue, meta, EMPTY]);
  await card.locator('#refresh').click();
  await expect.poll(() => centreColor(page)).toEqual([0, 0, 255]);
  const [refresh] = await page.evaluate(() => window.hostCalls);
  expect(refresh.name).toBe('view_picture');
  expect(refresh.arguments.width).toBeGreaterThanOrEqual(240);
  expect(refresh.arguments).toEqual({ view: 'View 2', legend: false, width: refresh.arguments.width, height: Math.round(refresh.arguments.width * 0.62) });

  await card.locator('#open').click();
  await expect.poll(() => page.evaluate(() => window.hostLog.find(message => message.method === 'ui/open-link')?.params)).toEqual({ url: 'https://app.cellucid.com/?dataset=pancreas' });

  // Teardown is answered.
  await page.evaluate(() => window.send({ jsonrpc: '2.0', id: 99, method: 'ui/resource-teardown', params: { reason: 'done' } }));
  await expect.poll(() => page.evaluate(() => window.hostLog.some(message => message.id === 99 && message.result !== undefined))).toBe(true);
  expect(outside).toEqual([]);
});

test('a dataset opened is drawn by asking for its view', async ({ page }) => {
  const card = await openCard(page);
  const green = await pngOf(page, '#00ff00');
  await page.evaluate(([png, text]) => {
    window.hostAnswers.view_picture = { content: [{ type: 'text', text }, { type: 'image', data: png, mimeType: 'image/png' }], isError: false };
  }, [green, EMPTY]);
  // dataset_open (named by its arguments) answers with text and metadata, no picture: the card asks for one.
  await callShown(page, { name: 'Lung' }, {
    content: [{ type: 'text', text: dataText({ name: 'Lung', kind: 'sample', cells: 10, total_cells: 10, genes: 5, saved_states: 0, already_open: false }) }],
    isError: false, _meta: { 'cellucid/view': { dataset: 'Lung', link: null, version: '0.9.7' } },
  });
  await expect.poll(() => centreColor(page)).toEqual([0, 255, 0]);
  await expect(card.locator('#title')).toHaveText('Lung');
  // No public link: the button opens Cellucid itself.
  await expect(card.locator('#open')).toHaveText('Open Cellucid');
  expect((await page.evaluate(() => window.hostCalls)).map(call => call.name)).toEqual(['view_picture']);
});

test('a picture left out and an error are said', async ({ page }) => {
  // A view's picture larger than a chat takes.
  const leftOut = await openCard(page);
  await callShown(page, { width: 9000, height: 600 }, {
    content: [{ type: 'text', text: `${dataText({ png: 'x' })}\n[Cellucid: picture 1 is 9,000 × 600 pixels, more than a chat takes (8,000 a side), so it is left out. Ask for a smaller one.]` }],
    isError: false,
  });
  await expect(leftOut.locator('#status')).toHaveText('Cellucid: picture 1 is 9,000 × 600 pixels, more than a chat takes (8,000 a side), so it is left out. Ask for a smaller one.');
  await page.evaluate(() => window.send({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: {
    content: [{ type: 'text', text: 'No Cellucid tab is connected to this chat.' }], isError: true,
  } }));
  await expect(leftOut.locator('#status')).toHaveText('No Cellucid tab is connected to this chat.');
});

/** A plot's picture as `analysis_picture` answers it (64 × 48 here; the size asked is in the call). */
const plotData = (titled, of) => ({
  png: { image: 1, mimeType: 'image/png', bytes: 100 }, width: 64, height: 48, title: titled, of, marks: 'groups',
  notes: ['Drawn at 64 × 48 px.'], stale: false,
});
const MARKERS_OF = { kind: 'analysis', analysis: 'markers', in: 1, shows: null, pages: ['Page 1'], fields: [], label: 'Marker genes in window 1' };

test('a plot\'s picture: a refusal said, then Refresh draws the same plot at the card\'s width, headed by its title', async ({ page }) => {
  const outside = [];
  page.on('request', request => {
    if (!request.url().startsWith('about:') && !request.url().startsWith('data:')) outside.push(request.url());
  });
  const card = await openCard(page, 'analysis_picture');
  const red = await pngOf(page, '#ff0000');
  const meta = { 'cellucid/view': { dataset: 'Pancreas', link: null, step: { name: 'step 4', label: 'Ran Marker genes' }, version: '0.9.7' } };
  // The plot was not run yet: the refusal is said, and the card knows which plot it is for.
  const args = { analysis: 'markers', in: 1, width: 1000, height: 500 };
  await callShown(page, args, { content: [{ type: 'text', text: 'Marker genes in window 1 has no result yet: run it first (analysis_run).' }], isError: true, _meta: meta });
  await expect(card.locator('#status')).toHaveText('Marker genes in window 1 has no result yet: run it first (analysis_run).');
  await expect(card.locator('#picture')).toBeHidden();

  await page.evaluate(result => { window.hostAnswers.analysis_picture = result; }, pictureResult(red, plotData('Marker genes', MARKERS_OF), meta));
  await card.locator('#refresh').click();
  await expect.poll(() => centreColor(page)).toEqual([255, 0, 0]);
  const [refresh] = await page.evaluate(() => window.hostCalls);
  expect(refresh.name).toBe('analysis_picture');
  expect(refresh.arguments.width).toBeGreaterThanOrEqual(240);
  // The shape it was asked at: 1000 × 500.
  expect(refresh.arguments).toEqual({ analysis: 'markers', in: 1, width: refresh.arguments.width, height: Math.round(refresh.arguments.width / 2) });
  await expect(card.locator('#title')).toHaveText('Marker genes');
  await expect(card.locator('#picture')).toHaveAttribute('aria-label', 'Marker genes of Pancreas');
  await expect(card.locator('#notes')).toHaveText('Drawn at 64 × 48 px.');
  // The status names the step the plot was drawn after, as the view's meta names and labels it.
  await expect(card.locator('#status')).toContainText(`after ${meta['cellucid/view'].step.name}: ${meta['cellucid/view'].step.label}`);
  expect(outside).toEqual([]);
});

test('from a host that names no tool, a plot\'s picture is known by its arguments; Refresh keeps its picks', async ({ page }) => {
  const card = await openCard(page);
  const green = await pngOf(page, '#00ff00');
  const blue = await pngOf(page, '#0000ff');
  const of = { kind: 'diagnostic', result: 'obs/total_counts', method: 'qc-metrics', diagnostic: 'distributions', pick: [{ key: 'metric', value: 'total_counts' }], fields: [], label: 'QC metrics' };
  // Asked at the tool's own size (800 × 600): neither side named.
  const args = { result: 'obs/total_counts', diagnostic: 'distributions', pick: [{ key: 'metric', value: 'total_counts' }] };
  await callShown(page, args, pictureResult(green, plotData('Distributions of the metrics', of)));
  await expect.poll(() => centreColor(page)).toEqual([0, 255, 0]);
  await expect(card.locator('#title')).toHaveText('Distributions of the metrics');
  await expect(card.locator('#status')).toBeVisible();

  await page.evaluate(result => { window.hostAnswers.analysis_picture = result; }, pictureResult(blue, plotData('Distributions of the metrics', of)));
  await card.locator('#refresh').click();
  await expect.poll(() => centreColor(page)).toEqual([0, 0, 255]);
  const calls = await page.evaluate(() => window.hostCalls);
  expect(calls.map(call => call.name)).toEqual(['analysis_picture']);
  expect(calls[0].arguments).toEqual({ ...args, width: calls[0].arguments.width, height: Math.round(calls[0].arguments.width * 0.75) });
});
