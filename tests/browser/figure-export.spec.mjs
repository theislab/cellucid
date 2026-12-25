import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, test } from './helpers/test.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { expectPdfOfSvg } from './helpers/figure-files.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { expectContained, tabWalk } from './helpers/dialog-keys.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { comparePixels, pixelParityVerdict } from './helpers/pixel-parity.mjs';
import { pageRenderer, untilSame } from './helpers/settled-frame.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { keepCanvasInMemory } from './helpers/canvas-in-memory.mjs';
import {
  VECTOR_DATASET,
  expectVelocityBuilt,
  listVectorDataset,
  watchVelocityBuild,
} from './helpers/vector-catalog.mjs';

const PREPARED_DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', error => {
    errors.push(`page: ${error.stack || error.message}`);
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`);
    }
  });
  return errors;
}

async function installExportProbe(page) {
  await page.addInitScript(() => {
    const events = [];
    Object.defineProperty(window, '__figureExportAcceptance', {
      value: { events },
      configurable: false,
      writable: false,
    });

    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      events.push({
        kind: 'download-url',
        type: blob.type,
        size: blob.size,
      });
      return createObjectURL(blob);
    };

    // Every encode runs in the figure-export worker; what the page asks of it
    // and its answers are recorded as they pass.
    const NativeWorker = window.Worker;
    window.Worker = class RecordingWorker extends NativeWorker {
      postMessage(message, ...rest) {
        if (typeof message?.op === 'string') events.push({ kind: 'worker-op', op: message.op });
        return super.postMessage(message, ...rest);
      }

      set onmessage(handler) {
        super.onmessage = handler === null ? null : (event) => {
          events.push({ kind: 'worker-answer' });
          const result = event.data?.result;
          if (result instanceof Blob) {
            events.push({
              kind: 'worker-blob-ready',
              type: result.type,
              size: result.size,
            });
          }
          handler(event);
        };
      }

      get onmessage() {
        return super.onmessage;
      }
    };

    // The drawing commands on canvases off the page (the PNG figure is one),
    // each with its canvas and the run of synchronous code it was given in: a
    // run ends at the first microtask checkpoint after it, so two commands of
    // one run share a number.
    const canvasIds = new WeakMap();
    let run = 0;
    let runOpen = false;
    const inRun = () => {
      if (!runOpen) {
        runOpen = true;
        queueMicrotask(() => { runOpen = false; run += 1; });
      }
      return run;
    };
    let nextCanvas = 0;
    const idOf = canvas => {
      if (!canvasIds.has(canvas)) canvasIds.set(canvas, nextCanvas++);
      return canvasIds.get(canvas);
    };
    const context = CanvasRenderingContext2D.prototype;
    for (const name of ['fillRect', 'strokeRect', 'clearRect', 'fill', 'stroke', 'fillText', 'strokeText', 'drawImage', 'putImageData', 'getImageData']) {
      const native = context[name];
      context[name] = function (...args) {
        if (!this.canvas.isConnected) {
          events.push({ kind: name === 'getImageData' ? 'figure-read' : 'figure-draw', canvas: idOf(this.canvas), run: inRun() });
        }
        return native.apply(this, args);
      };
    }
  });
}

/**
 * The PNG figure's composition, from the probe's events of one export: the
 * first canvas read once the worker was first asked something (the figure's
 * pixels; a check that the browser draws a canvas that size reads before),
 * every drawing command on that canvas since, and the worker answers that
 * came after the first of them.
 */
function pngComposition(events) {
  const firstOp = events.findIndex(event => event.kind === 'worker-op');
  const readAt = events.findIndex((event, index) => index > firstOp && event.kind === 'figure-read');
  if (firstOp < 0 || readAt < 0) return null;
  const read = events[readAt];
  const draws = events
    .map((event, index) => ({ event, index }))
    .filter(({ event, index }) => index > firstOp && index < readAt && event.kind === 'figure-draw' && event.canvas === read.canvas);
  if (draws.length === 0) return { runs: [], readRun: read.run, answersWhileComposing: 0 };
  return {
    runs: [...new Set(draws.map(({ event }) => event.run))],
    readRun: read.run,
    answersWhileComposing: events.slice(draws[0].index, readAt).filter(event => event.kind === 'worker-answer').length,
  };
}

async function openFigureExport(page, acceptance) {
  await page.goto(
    `${PREPARED_DATASET_URL}&acceptance=${encodeURIComponent(acceptance)}`,
    { waitUntil: 'domcontentloaded' },
  );
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture',
  );
  await expect(page.locator('#filter-count')).toHaveText(
    'Showing all 120 cells',
  );

  await page.locator('#figure-export-section > summary').click();
  await expect(page.locator('#figure-export-section')).toHaveAttribute('open', '');

  await page.getByRole('button', { name: /^Framing\b/ }).click();
  // The figure's width in millimetres: 120 mm, the 1.5 column preset.
  const widthInput = page.getByLabel('Figure width (mm)');
  await expect(widthInput).toHaveAttribute('aria-label', 'Figure width (mm)');
  await widthInput.fill('120');
  await expect(page.getByLabel('Figure width preset')).toHaveValue('one-and-half-column');
  await page.getByRole('button', { name: /^Download\b/ }).click();
  await expect(page.getByLabel('Download format')).toHaveAttribute(
    'aria-label',
    'Download format',
  );
  await expect(page.getByLabel('PNG DPI')).toHaveAttribute(
    'aria-label',
    'PNG DPI',
  );
  await expect(page.getByLabel('Vector point strategy')).toHaveAttribute(
    'aria-label',
    'Vector point strategy',
  );
  await expect(page.getByLabel('Optimized vector target points')).toHaveAttribute(
    'aria-label',
    'Optimized vector target points',
  );
}

async function resetExportProbe(page) {
  await page.evaluate(() => {
    window.__figureExportAcceptance.events.length = 0;
  });
}

async function exportOne({
  page,
  testInfo,
  mode,
  strategy,
  artifactLabel,
}) {
  await page.getByLabel('Download format').selectOption(mode);
  if (strategy !== null) {
    await page.getByLabel('Vector point strategy').selectOption(strategy);
  }
  await resetExportProbe(page);

  const downloadPromise = page.waitForEvent('download');
  await page.locator('#figure-export-btn').click();
  const download = await downloadPromise;
  await expect(page.locator('#figure-export-btn')).toHaveText('Export');
  expect(await download.failure()).toBeNull();

  const extension = mode;
  const contentType = { png: 'image/png', svg: 'image/svg+xml', pdf: 'application/pdf' }[mode];
  const outputPath = testInfo.outputPath(`${artifactLabel}.${extension}`);
  await download.saveAs(outputPath);
  await testInfo.attach(`${artifactLabel}.${extension}`, {
    path: outputPath,
    contentType,
  });

  const bytes = await readFile(outputPath);
  const events = await page.evaluate(
    () => [...window.__figureExportAcceptance.events],
  );
  const downloadEvents = events.filter(event => event.kind === 'download-url');
  expect(downloadEvents).toHaveLength(1);
  expect(downloadEvents[0]).toEqual({
    kind: 'download-url',
    type: contentType,
    size: bytes.length,
  });
  await expectDownloadNamed(download, new RegExp(`^[A-Za-z0-9._-]+\\.${extension}$`));

  return { bytes, events, outputPath };
}

function parsePngTextChunks(bytes) {
  expect(bytes.subarray(0, PNG_SIGNATURE.length)).toEqual(PNG_SIGNATURE);

  const metadata = new Map();
  let offset = PNG_SIGNATURE.length;
  let sawIend = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    expect(dataEnd + 4).toBeLessThanOrEqual(bytes.length);

    if (type === 'iTXt') {
      const data = bytes.subarray(dataStart, dataEnd);
      const keywordEnd = data.indexOf(0);
      expect(keywordEnd).toBeGreaterThan(0);
      const keyword = data.toString('ascii', 0, keywordEnd);
      let cursor = keywordEnd + 1;
      expect(data[cursor++]).toBe(0);
      expect(data[cursor++]).toBe(0);
      const languageEnd = data.indexOf(0, cursor);
      expect(languageEnd).toBeGreaterThanOrEqual(cursor);
      cursor = languageEnd + 1;
      const translatedEnd = data.indexOf(0, cursor);
      expect(translatedEnd).toBeGreaterThanOrEqual(cursor);
      cursor = translatedEnd + 1;
      metadata.set(keyword, data.toString('utf8', cursor));
    }

    offset = dataEnd + 4;
    if (type === 'IEND') {
      expect(length).toBe(0);
      expect(offset).toBe(bytes.length);
      sawIend = true;
      break;
    }
  }
  expect(sawIend).toBe(true);
  return metadata;
}

function decodeXmlText(value) {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function assertCurrentMetadata(metadata, {
  format,
  strategy,
  dpi,
}) {
  expect(metadata.generator).toBe('https://cellucid.com');
  expect(metadata.exporter).toEqual({
    name: 'Cellucid',
    website: 'https://cellucid.com',
  });
  expect(Number.isFinite(Date.parse(metadata.exportedAt))).toBe(true);
  expect(metadata.dataset.name).toBe('Current UI fixture');
  expect(metadata.dataset.id).toBe('current-ui');
  // Provenance names every exported panel; a single-view export carries one
  // record and no panel letter, and the "no filters" placeholder is not a
  // filter.
  expect(metadata.views).toHaveLength(1);
  expect(metadata.views[0]).toMatchObject({
    panel: null,
    id: 'live',
    filters: [],
  });
  expect(metadata.view).toBeUndefined();
  expect(metadata.filters).toBeUndefined();
  // The figure's width in figure pixels (1/96 inch: 120 mm is 454), which it fills; its height is its plots'.
  expect(metadata.export).toMatchObject({
    format,
    width: 454,
    height: null,
    dpi,
    strategy,
    includeAxes: true,
    includeLegend: true,
  });
}

/**
 * The PNG size of the 120 mm export these tests make, as the product derives
 * it: the figure fills 454 figure pixels (120 mm at 1/96 inch) exactly, at
 * the height `fillSingleViewFigure` (`utils/layout.js`) lays out for the live
 * view's aspect and the panel's title, axes and legend: the axes' margins
 * come from their measured tick labels and the panel's text sizes, in points
 * (`planFigureAxes`), so they are read from the panel and the live view
 * here, not assumed.
 */
async function expectedPngSize(page) {
  const figure = await page.evaluate(async () => {
    const { figureSourceAspect } = await import(
      '/assets/js/app/ui/modules/figure-export/utils/plot-fit.js'
    );
    const { fillSingleViewFigure } = await import(
      '/assets/js/app/ui/modules/figure-export/utils/layout.js'
    );
    const { figurePxOfPt } = await import(
      '/assets/js/app/exports/figure/figure-size.js'
    );
    const { computeSourceAxisBounds, figureAxisTitles, figureViewHasAxes } = await import(
      '/assets/js/app/ui/modules/figure-export/components/axes-builder.js'
    );
    const { representationComponentNames } = await import('/assets/js/data/representation-names.js');
    const state = window._cellucidState;
    const { renderState, cameraState, dimensionLevel } = window._cellucidViewer.getPresentedViewState('live');
    const value = id => document.getElementById(id).value;
    // Text sizes are points; the layout takes figure pixels.
    const number = id => figurePxOfPt(Number(value(id)));
    const plotAspect = figureSourceAspect({ renderState });
    const hasAxes = document.getElementById('figure-export-axes').checked
      && figureViewHasAxes({ dimension: dimensionLevel, navigationMode: cameraState.navigationMode });
    const bounds = hasAxes ? computeSourceAxisBounds({
      renderState,
      dimension: dimensionLevel,
      cameraState,
      normTransform: state.dimensionManager.getNormTransform(state.getViewLayoutKey('live')),
    }) : null;
    const field = state.getFieldForView('live');
    const includeLegend = document.getElementById('figure-export-legend').checked;
    const layout = fillSingleViewFigure({
      width: 454,
      height: null,
      plotAspect,
      title: value('figure-export-title'),
      titleFontSizePx: number('figure-export-title-font-size'),
      axes: bounds === null ? null : {
        bounds,
        // An empty box titles the axis by the live view's component.
        ...figureAxisTitles(
          { xLabel: value('figure-export-xlabel'), yLabel: value('figure-export-ylabel') },
          representationComponentNames(state.dimensionManager.getLayout(state.getViewLayoutKey('live')))
        ),
        tickFontPx: number('figure-export-tick-font-size'),
        labelFontPx: number('figure-export-axis-font-size'),
      },
      includeLegend,
      legendPosition: document.querySelector('select[aria-label="Legend position"]').value === 'bottom' ? 'bottom' : 'right',
      legendModel: includeLegend && field ? state.getLegendModel(field) : null,
      legendFieldKey: includeLegend && field ? field.key : null,
      legendFontSizePx: number('figure-export-legend-font-size'),
      fontFamily: value('figure-export-font'),
    });
    return {
      aspect: plotAspect,
      laid: { width: layout.plotRect.width, height: layout.plotRect.height },
      totalWidth: layout.totalWidth,
      totalHeight: layout.totalHeight,
    };
  });
  // The figure is exactly 120 mm wide; the plot keeps the view's shape.
  expect(figure.totalWidth).toBe(454);
  expect(Math.abs(figure.laid.width / figure.laid.height - figure.aspect)).toBeLessThan(0.02);
  const dpiScale = 300 / 96;
  return {
    width: Math.round(figure.totalWidth * dpiScale),
    height: Math.round(figure.totalHeight * dpiScale),
  };
}

function assertPngArtifact(bytes, expectedSize) {
  expect(bytes.toString('ascii', 12, 16)).toBe('IHDR');
  expect(bytes.readUInt32BE(16)).toBe(expectedSize.width);
  expect(bytes.readUInt32BE(20)).toBe(expectedSize.height);
  const chunks = parsePngTextChunks(bytes);
  expect(chunks.get('Software')).toBe('Cellucid (cellucid.com)');
  expect(chunks.get('Website')).toBe('https://cellucid.com');
  const metadata = JSON.parse(chunks.get('Comment'));
  assertCurrentMetadata(metadata, {
    format: 'png',
    strategy: null,
    dpi: 300,
  });
}

function assertSvgArtifact(bytes, strategy) {
  const svg = bytes.toString('utf8');
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
  expect(svg.endsWith('</svg>')).toBe(true);
  const jsonMatch = svg.match(
    /<cellucid:json>([\s\S]+?)<\/cellucid:json>/,
  );
  expect(jsonMatch).not.toBeNull();
  const metadata = JSON.parse(decodeXmlText(jsonMatch[1]));
  assertCurrentMetadata(metadata, {
    format: 'svg',
    strategy,
    dpi: null,
  });

  if (strategy === 'hybrid') {
    expect(svg).toMatch(
      /<image [^>]*href="data:image\/png;base64,[A-Za-z0-9+/=]+"/,
    );
    // The points are drawn at 300 dpi at the figure's size (not a fixed 2×).
    for (const [, attributes] of svg.matchAll(/<image ([^>]*)>/g)) {
      const boxWidth = Number(attributes.match(/\swidth="([\d.]+)"/)[1]);
      const png = Buffer.from(attributes.match(/href="data:image\/png;base64,([^"]+)"/)[1], 'base64');
      expect(Math.abs(png.readUInt32BE(16) - boxWidth * 300 / 96)).toBeLessThanOrEqual(1);
    }
  } else {
    expect(svg).not.toMatch(/<image [^>]*href="data:image\/png;base64,/);
    expect(svg).toMatch(/<circle\b/);
  }
}

test('figure-export UI teardown aborts a pending renderer without download or terminal toast', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await openFigureExport(
    page,
    `figure-export-teardown-${testInfo.project.name}`,
  );
  await page.getByLabel('Download format').selectOption('png');

  const downloads = [];
  page.on('download', download => {
    downloads.push(download.suggestedFilename());
  });
  // Hold the worker's encoded PNG: the renderer is then pending on it.
  await page.evaluate(() => {
    window.__figureExportNativeWorker = window.Worker;
    window.__figureExportLateEncode = null;
    window.Worker = class HoldingWorker extends window.__figureExportNativeWorker {
      set onmessage(handler) {
        super.onmessage = handler === null ? null : (event) => {
          if (
            event.data?.result instanceof Blob &&
            event.data.result.type === 'image/png'
          ) {
            window.__figureExportLateEncode = () => handler(event);
            return;
          }
          handler(event);
        };
      }

      get onmessage() {
        return super.onmessage;
      }
    };
  });

  await page.locator('#figure-export-btn').click();
  await page.waitForFunction(
    () => typeof window.__figureExportLateEncode === 'function'
  );
  // The teardown stops the export; the PNG it waited for arrives after,
  // and the export has ended once the teardown says so: nothing it would
  // have done after the PNG can still come.
  await page.evaluate(async () => {
    const controls = document.querySelector('#figure-export-controls');
    if (typeof controls?.__cellucidCleanup !== 'function') {
      throw new Error('Figure-export cleanup owner is unavailable.');
    }
    const exportEnded = controls.__cellucidCleanup();
    const deliver = window.__figureExportLateEncode;
    window.Worker = window.__figureExportNativeWorker;
    deliver();
    delete window.__figureExportLateEncode;
    delete window.__figureExportNativeWorker;
    await exportEnded;
  });

  expect(downloads).toEqual([]);
  await expect(
    page.locator('.notification').filter({ hasText: /Export the figure|Export failed|Exported \d+ file/ })
  ).toHaveCount(0);
  expect(productErrors).toEqual([]);
});

test('figure-export UI teardown detaches and fences retained DOM handlers', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await page.addInitScript(() => {
    const nativeAddEventListener =
      EventTarget.prototype.addEventListener;
    const retainedTitleInputHandlers = [];
    Object.defineProperty(window, '__figureExportDomLifecycleProbe', {
      configurable: false,
      writable: false,
      value: { retainedTitleInputHandlers },
    });
    EventTarget.prototype.addEventListener = function addEventListener(
      type,
      listener,
      options,
    ) {
      if (
        type === 'input' &&
        typeof listener === 'function' &&
        typeof Element === 'function' &&
        this instanceof Element &&
        this.id === 'figure-export-title'
      ) {
        retainedTitleInputHandlers.push(listener);
      }
      return nativeAddEventListener.call(
        this,
        type,
        listener,
        options,
      );
    };
  });
  await openFigureExport(
    page,
    `figure-export-dom-teardown-${testInfo.project.name}`,
  );

  const outcome = await page.evaluate(async () => {
    const probe = window.__figureExportDomLifecycleProbe;
    const title = document.querySelector('#figure-export-title');
    const preview = document.querySelector(
      '#figure-export-preview-enabled'
    );
    if (!(title instanceof HTMLInputElement)) {
      throw new Error('Figure title input is unavailable.');
    }
    if (!(preview instanceof HTMLInputElement)) {
      throw new Error('Figure preview toggle is unavailable.');
    }
    if (probe.retainedTitleInputHandlers.length < 2) {
      throw new Error(
        'Figure title handlers were not retained by the lifecycle probe.'
      );
    }

    await window._cellucidUi.destroy();
    preview.checked = true;
    title.value = '';

    const nativeSetTimeout = window.setTimeout;
    let scheduledTimeouts = 0;
    window.setTimeout = function observedSetTimeout(...args) {
      scheduledTimeouts += 1;
      return nativeSetTimeout.apply(this, args);
    };
    try {
      title.dispatchEvent(new Event('input', { bubbles: true }));
      for (const handler of probe.retainedTitleInputHandlers) {
        handler.call(
          title,
          new Event('input', { bubbles: true })
        );
      }
    } finally {
      window.setTimeout = nativeSetTimeout;
    }

    return {
      retainedHandlerCount:
        probe.retainedTitleInputHandlers.length,
      scheduledTimeouts,
    };
  });

  expect(outcome.retainedHandlerCount).toBeGreaterThanOrEqual(2);
  expect(outcome.scheduledTimeouts).toBe(0);
  expect(productErrors).toEqual([]);
});

function crc32(bytes) {
  let value = 0xffff_ffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      value = (value & 1) === 1
        ? (0xedb8_8320 ^ (value >>> 1))
        : (value >>> 1);
    }
  }
  return (value ^ 0xffff_ffff) >>> 0;
}

function readStoredZipEntries(bytes) {
  const entries = [];
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    const localOffset = offset;
    expect(bytes.readUInt16LE(offset + 6)).toBe(0x0800);
    expect(bytes.readUInt16LE(offset + 8)).toBe(0);
    expect(bytes.readUInt16LE(offset + 10)).toBe(0);
    expect(bytes.readUInt16LE(offset + 12)).toBe(0x0021);
    const expectedCrc = bytes.readUInt32LE(offset + 14);
    const compressedSize = bytes.readUInt32LE(offset + 18);
    const uncompressedSize = bytes.readUInt32LE(offset + 22);
    expect(compressedSize).toBe(uncompressedSize);
    const filenameLength = bytes.readUInt16LE(offset + 26);
    const extraLength = bytes.readUInt16LE(offset + 28);
    expect(extraLength).toBe(0);
    const nameStart = offset + 30;
    const dataStart = nameStart + filenameLength;
    const dataEnd = dataStart + uncompressedSize;
    expect(dataEnd).toBeLessThanOrEqual(bytes.length);
    const entryBytes = bytes.subarray(dataStart, dataEnd);
    expect(crc32(entryBytes)).toBe(expectedCrc);
    entries.push({
      filename: bytes.toString('utf8', nameStart, dataStart),
      bytes: entryBytes,
      crc: expectedCrc,
      localOffset,
    });
    offset = dataEnd;
  }

  const centralOffset = offset;
  const centralNames = [];
  let centralIndex = 0;
  while (bytes.readUInt32LE(offset) === 0x02014b50) {
    const entry = entries[centralIndex];
    expect(entry).toBeDefined();
    expect(bytes.readUInt16LE(offset + 8)).toBe(0x0800);
    expect(bytes.readUInt16LE(offset + 10)).toBe(0);
    expect(bytes.readUInt32LE(offset + 16)).toBe(entry.crc);
    expect(bytes.readUInt32LE(offset + 20)).toBe(entry.bytes.length);
    expect(bytes.readUInt32LE(offset + 24)).toBe(entry.bytes.length);
    expect(bytes.readUInt32LE(offset + 42)).toBe(entry.localOffset);
    const filenameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const nameStart = offset + 46;
    centralNames.push(
      bytes.toString('utf8', nameStart, nameStart + filenameLength),
    );
    offset = nameStart + filenameLength + extraLength + commentLength;
    centralIndex++;
  }

  expect(centralIndex).toBe(entries.length);
  expect(bytes.readUInt32LE(offset)).toBe(0x06054b50);
  expect(bytes.readUInt16LE(offset + 8)).toBe(entries.length);
  expect(bytes.readUInt16LE(offset + 10)).toBe(entries.length);
  expect(bytes.readUInt32LE(offset + 12)).toBe(offset - centralOffset);
  expect(bytes.readUInt32LE(offset + 16)).toBe(centralOffset);
  expect(bytes.readUInt16LE(offset + 20)).toBe(0);
  expect(offset + 22).toBe(bytes.length);
  expect(centralNames).toEqual(entries.map(entry => entry.filename));
  return entries;
}

test('exports PNG and every vector strategy as SVG and PDF through the visible UI, at the height typed', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await installExportProbe(page);
  await openFigureExport(page, `figure-export-artifacts-${testInfo.project.name}`);

  await test.step('exports PNG and every explicit strategy through the visible UI', async () => {
    const png = await exportOne({
      page,
      testInfo,
      mode: 'png',
      strategy: null,
      artifactLabel: `${testInfo.project.name}-figure-export`,
    });
    assertPngArtifact(png.bytes, await expectedPngSize(page));
    // The cells are drawn and the file is encoded by the worker; the page
    // composes the figure in one run of synchronous code, after the worker's
    // last answer, as a browser rasterizes antialiased rules differently when
    // a composition is flushed in pieces.
    const ops = png.events.filter(event => event.kind === 'worker-op').map(event => event.op);
    expect(ops).toContain('encodePng');
    if (!await page.evaluate(async () => (await import('/assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js')).figureExportRasterizesOnPage())) {
      expect(ops).toContain('rasterizePoints');
    }
    const composition = pngComposition(png.events);
    expect(composition, 'the figure is read from its canvas').not.toBeNull();
    expect(composition.runs, 'the figure is drawn').not.toEqual([]);
    expect(composition.runs).toEqual([composition.readRun]);
    expect(composition.answersWhileComposing).toBe(0);

    for (const strategy of [
      'full-vector',
      'optimized-vector',
      'hybrid',
    ]) {
      const svg = await exportOne({
        page,
        testInfo,
        mode: 'svg',
        strategy,
        artifactLabel: `${testInfo.project.name}-figure-export-${strategy}`,
      });
      assertSvgArtifact(svg.bytes, strategy);
      const pdf = await exportOne({ page, testInfo, mode: 'pdf', strategy, artifactLabel: `${testInfo.project.name}-figure-export-${strategy}` });
      const read = await expectPdfOfSvg(page, { svg: svg.bytes.toString('utf8'), pdf: pdf.bytes, name: `view ${strategy}` });
      expect(read.pictures.length > 0, 'its points are a picture in Hybrid alone').toBe(strategy === 'hybrid');
    }

    expect(productErrors).toEqual([]);
  });

  await test.step('a height typed is the file\'s, in PNG and SVG; one too small for the figure is said', async () => {
    const readout = page.locator('.figure-export-size-readout');
    const typeHeight = async mm => {
      await page.getByRole('button', { name: /^Framing\b/ }).click();
      await page.getByLabel('Figure height (mm)').fill(mm);
    };
    const openDownload = () => page.getByRole('button', { name: /^Download\b/ }).click();
    const said = page.locator('#notification-center');
    const exported = async (mode, strategy) => {
      const { bytes } = await exportOne({ page, testInfo, mode, strategy, artifactLabel: `${testInfo.project.name}-figure-height-${mode}` });
      return bytes;
    };
    await typeHeight('90');
    await expect(readout).toHaveText('120 × 90 mm');
    await openDownload();
    const png = await exported('png', null);
    // 120 × 90 mm is 454 × 340 figure pixels (1/96 inch), at 300 dpi.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([Math.round(454 * 300 / 96), Math.round(340 * 300 / 96)]);
    const svg = (await exported('svg', 'full-vector')).toString('utf8');
    const [, width, height, viewBox] = /^<svg [^>]*\bwidth="([\d.]+)mm" height="([\d.]+)mm" viewBox="([^"]+)"/.exec(svg);
    expect(viewBox).toBe('0 0 454 340');
    expect(Math.abs(Number(width) - 120)).toBeLessThan(0.15);
    expect(Math.abs(Number(height) - 90)).toBeLessThan(0.15);
    await expect(said).not.toContainText('larger than asked');

    // Ten millimetres hold no plot with its axes: the figure is as high as they need, and says so.
    await typeHeight('10');
    await openDownload();
    const larger = await exported('png', null);
    expect(larger.readUInt32BE(20)).toBeGreaterThan(Math.round(38 * 300 / 96));
    await expect(said).toContainText(/Exported 1 file: \d+ × \d+ mm, larger than asked/);
    await typeHeight('');
    await expect(readout).toHaveText('120 mm wide · height from its plot');
    await openDownload();
    expect(productErrors).toEqual([]);
  });
});

test('exports the sculpted shader quality and density ink through the visible UI', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await installExportProbe(page);
  await openFigureExport(page, `figure-export-looks-${testInfo.project.name}`);

  await test.step('exports the sculpted shader quality as PNG and every vector strategy', async () => {
    // Sculpted draws opaque points whose depth-pass edge is a multisample
    // coverage mask, and fogs by mixing toward the paper; the export runs the
    // same programs and state, so it must complete in every format.
    await page.evaluate(() => {
      const select = document.getElementById('hp-shader-quality');
      select.value = 'sculpted';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const png = await exportOne({
      page,
      testInfo,
      mode: 'png',
      strategy: null,
      artifactLabel: `${testInfo.project.name}-figure-export-sculpted`,
    });
    assertPngArtifact(png.bytes, await expectedPngSize(page));
    for (const strategy of ['full-vector', 'hybrid']) {
      const svg = await exportOne({
        page,
        testInfo,
        mode: 'svg',
        strategy,
        artifactLabel: `${testInfo.project.name}-figure-export-sculpted-${strategy}`,
      });
      assertSvgArtifact(svg.bytes, strategy);
    }
    expect(productErrors).toEqual([]);
  });

  await test.step('exports density ink as PNG and Hybrid SVG, and names the ink where a strategy writes circles', async () => {
    // The ink is a density, not discs: PNG and Hybrid draw it through the
    // screen's passes; Full and Optimized vector are blocked before anything
    // is written, the blocker naming the ink and the ways out.
    await page.evaluate(() => window._cellucidViewer.setShaderQuality('ink'));
    const png = await exportOne({
      page,
      testInfo,
      mode: 'png',
      strategy: null,
      artifactLabel: `${testInfo.project.name}-figure-export-ink`,
    });
    assertPngArtifact(png.bytes, await expectedPngSize(page));
    const hybrid = await exportOne({
      page,
      testInfo,
      mode: 'svg',
      strategy: 'hybrid',
      artifactLabel: `${testInfo.project.name}-figure-export-ink-hybrid`,
    });
    assertSvgArtifact(hybrid.bytes, 'hybrid');
    for (const strategy of ['full-vector', 'optimized-vector']) {
      await page.getByLabel('Download format').selectOption('svg');
      await page.getByLabel('Vector point strategy').selectOption(strategy);
      await resetExportProbe(page);
      await page.locator('#figure-export-btn').click();
      const blocked = page.locator('.figure-export-warning');
      await expect(blocked).toHaveCount(1);
      await expect(blocked).toContainText('Density ink');
      await expect(blocked).toContainText('Hybrid');
      await page.locator('.figure-export-modal .app-dialog-actions').getByRole('button', { name: 'Back' }).click();
      await expect(blocked).toHaveCount(0);
      expect((await page.evaluate(() => [...window.__figureExportAcceptance.events])).filter(event => event.kind === 'download-url')).toEqual([]);
    }
    expect(productErrors).toEqual([]);
  });
});

/**
 * The pane of the live view beside the sidebar, as the screen drew it, once
 * every frame has settled, or drawn again (`redrawViewer`) where `again`: the
 * drawing buffer's pixels, top row first, and the size of that part, which is
 * what a figure holds.
 */
async function paneOnScreen(page, again) {
  const pane = await page.evaluate(async redraw => {
    const { readViewerPixels, redrawnViewerPixels } = await import('/tests/browser/helpers/settled-frame.mjs');
    const viewer = window._cellucidViewer;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    while (!viewer.getFrameScheduleState().settled) await frame();
    const { viewportWidth: whole, viewportHeight: height, coveredLeft: left } = viewer.getPresentedViewState('live').renderState;
    const gl = viewer.getGLContext();
    if (gl.drawingBufferWidth !== whole || gl.drawingBufferHeight !== height || !Number.isInteger(left)) {
      throw new Error(`The live pane is ${whole}×${height}, ${left} of it covered, of a ${gl.drawingBufferWidth}×${gl.drawingBufferHeight} buffer.`);
    }
    const pixels = redraw ? await redrawnViewerPixels(viewer) : readViewerPixels(viewer);
    const width = whole - left;
    const rows = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const from = (height - 1 - y) * whole;
      rows.set(pixels.subarray((from + left) * 4, (from + whole) * 4), y * width * 4);
    }
    let binary = '';
    for (let at = 0; at < rows.length; at += 0x8000) binary += String.fromCharCode(...rows.subarray(at, at + 0x8000));
    return { width, height, rgba: btoa(binary) };
  }, again);
  return { width: pane.width, height: pane.height, rgba: Buffer.from(pane.rgba, 'base64') };
}

/** Hidden, no part of the pane lies under the sidebar: a figure of it then starts at the pane's own first pixel. */
async function showSidebar(page, shown) {
  await page.evaluate(async value => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const outcome = await getActions().dispatch('layout.sidebar.show', { shown: value });
    if (outcome.error) throw new Error(outcome.error);
  }, shown);
  if (shown) return;
  await expect.poll(() => page.evaluate(() => {
    const viewer = window._cellucidViewer;
    return viewer.getFrameScheduleState().settled && viewer.getPresentedViewState('live').renderState.coveredLeft;
  })).toBe(0);
}

/**
 * The plot of a `view.picture` figure of the live view at the pane's size,
 * no legend (its margins then equal on every side), as RGBA, top row first.
 */
async function figurePlotOf(page, pane) {
  const picture = await page.evaluate(async ([width, height]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const outcome = await getActions().dispatch('view.picture', { source: 'figure', width, height, legend: false });
    if (outcome.error) throw new Error(outcome.error);
    return outcome.outcome;
  }, [pane.width, pane.height]);
  expect(picture.plot, 'the plot is the size of the pane\'s part beside the sidebar').toEqual({ width: pane.width, height: pane.height });
  const image = decodePng(Buffer.from(picture.png, 'base64'));
  const left = (image.width - pane.width) / 2;
  const top = (image.height - pane.height) / 2;
  expect(Number.isInteger(left) && Number.isInteger(top), 'the plot sits on whole pixels').toBe(true);
  const plot = Buffer.alloc(pane.width * pane.height * 4);
  for (let y = 0; y < pane.height; y++) {
    for (let x = 0; x < pane.width; x++) {
      const from = ((top + y) * image.width + left + x) * image.channels;
      const to = (y * pane.width + x) * 4;
      plot[to] = image.pixels[from];
      plot[to + 1] = image.pixels[from + 1];
      plot[to + 2] = image.pixels[from + 2];
      plot[to + 3] = image.channels === 4 ? image.pixels[from + 3] : 255;
    }
  }
  return plot;
}

test('a figure of a pane is the pane\'s bytes in every look, drawn in the worker or on the page, the ink by colours and by values, with its centroids and edges', async ({
  page,
}) => {
  test.setTimeout(420_000);
  // On a plain background every look's points are drawn over the figure's
  // paper as the screen draws them over its background, and the plot's frame
  // lies outside the plot: the points at the pane's size are the pane's
  // pixels, whichever thread draws them. The density ink in each coloring it
  // mixes: a categorical field's colours, a continuous field's values through
  // its colour map, and its colours.
  const productErrors = observeProductErrors(page);
  await page.goto(`${PREPARED_DATASET_URL}&acceptance=figure-export-pane-parity`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  const looks = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const outcome = await getActions().dispatch('setting.set', { setting: 'background-select', value: 'white' });
    if (outcome.error) throw new Error(outcome.error);
    const viewer = window._cellucidViewer;
    viewer.setAdaptiveLOD(false);
    viewer.setShowCentroidPoints(false, 'live');
    viewer.setShowCentroidLabels(false, 'live');
    // The orbit compass is a navigation aid, which no figure carries: the
    // pane is compared without it in the orbit mode of 3-D.
    viewer.setShowOrbitAnchor(false);
    // The fixture's map is flat; its latent space of three columns is the one in 3-D.
    const { compareEmbeddingRefs } = await import('/assets/js/data/data-mapping.js');
    const { enabled, defaults } = window._cellucidState.getDataMapping().embeddings;
    const deep = { key: 'latent_space', columns: [0, 1, 2] };
    const mapped = await getActions().dispatch('mapping.set', {
      embeddings: { enabled: [...enabled, deep].sort(compareEmbeddingRefs), defaults: { ...defaults, '3d': deep } },
    });
    if (mapped.error) throw new Error(mapped.error);
    return (await import('/assets/js/rendering/shader-quality.js')).SHADER_QUALITIES;
  });
  const showDimension = dimension => page.evaluate(async wanted => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const outcome = await getActions().dispatch('view.embedding.default', { view: 'View 1', dimension: wanted });
    if (outcome.error) throw new Error(outcome.error);
  }, dimension);
  await showDimension(3);
  const colorBy = field => page.evaluate(async key => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return (await getActions().dispatch('color.by', { field: { source: 'obs', key } })).outcome;
  }, field);
  const placement = () => page.evaluate(async () => (
    await import('/assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js')
  ).figureExportRasterizesOnPage());
  const parity = async label => {
    // The pane, then a figure of it. While the two differ the pane is drawn
    // again and the figure exported again, until they are the same bytes or
    // the suite's bound runs out (`untilSame`): the rasterizer keeps its
    // context and programs, as the viewer does, but a software renderer may run a
    // program's first draws on other code than its later ones.
    const { verdict, captures } = await untilSame({
      draw: async round => {
        const pane = await paneOnScreen(page, round > 0);
        return [pane, await figurePlotOf(page, pane)];
      },
      compare: ([pane, figure]) => pixelParityVerdict(comparePixels(pane.rgba, figure, pane.width), label),
      timeout: test.info().config.metadata.expectTimeoutMs,
      renderer: await pageRenderer(page),
    });
    // The pane holds the cells: pixels that are not its white paper.
    const [pane] = captures;
    let drawn = 0;
    for (let at = 0; at < pane.rgba.length; at += 4) {
      if (pane.rgba[at] !== 255 || pane.rgba[at + 1] !== 255 || pane.rgba[at + 2] !== 255) drawn += 1;
    }
    expect(drawn, `${label}: the pane holds the cells`).toBeGreaterThan(100);
    expect(verdict, `${label}: the figure is the pane's bytes`).toBeNull();
  };
  const everyLook = async where => {
    for (const look of looks) {
      await page.evaluate(async quality => {
        const { getActions } = await import('/assets/js/app/actions/index.js');
        const outcome = await getActions().dispatch('setting.set', { setting: 'hp-shader-quality', value: quality });
        if (outcome.error) throw new Error(outcome.error);
      }, look);
      await colorBy('cell_type');
      await parity(`${where}: ${look}, a categorical field's colours`);
      if (look !== 'ink') continue;
      expect(await page.evaluate(() => window._cellucidViewer.getInkColoring('live').field)).toBe('categorical');
      await colorBy('score');
      await page.evaluate(() => window._cellucidViewer.setInkMix('values'));
      expect(await page.evaluate(() => window._cellucidViewer.getInkColoring('live').field)).toBe('continuous');
      await parity(`${where}: ink, a continuous field's values`);
      await page.evaluate(() => window._cellucidViewer.setInkMix('colors'));
      await parity(`${where}: ink, a continuous field's colours`);
      await page.evaluate(() => window._cellucidViewer.setInkMix('values'));
    }
  };

  await showSidebar(page, false);
  // The whole pane, drawn where the export draws it (the worker, where it has WebGL2).
  await everyLook('where measured');
  expect(typeof await placement()).toBe('boolean');
  // Drawn on the page, as where a worker has no WebGL2.
  await page.evaluate(async () => (
    await import('/assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js')
  ).setFigureExportWorkerWebgl2(false));
  expect(await placement()).toBe(true);
  await everyLook('on the page');

  // The centroids as the pane draws them: among the cells in 3-D, over them in 2-D, in a point look and the ink.
  await page.evaluate(() => window._cellucidViewer.setShowCentroidPoints(true, 'live'));
  for (const dimension of [3, 2]) {
    await showDimension(dimension);
    for (const look of ['full', 'sculpted', 'ink']) {
      await page.evaluate(async quality => {
        const { getActions } = await import('/assets/js/app/actions/index.js');
        const outcome = await getActions().dispatch('setting.set', { setting: 'hp-shader-quality', value: quality });
        if (outcome.error) throw new Error(outcome.error);
      }, look);
      await colorBy('cell_type');
      await parity(`${dimension}-D, ${look}, the centroids`);
    }
  }

  // The connectivity edges as the pane draws them: over the cells, under the
  // centroids, each at its strength's opacity and, in 3-D, through the fog.
  await page.evaluate(async () => {
    const { edgePayloadOf } = await import('/tests/browser/helpers/viewer-payloads.mjs');
    const viewer = window._cellucidViewer;
    const cells = viewer.getPointCount();
    // Each cell to the next: lines across the whole pane, at four strengths.
    const sources = Uint32Array.from({ length: cells - 1 }, (_value, cell) => cell);
    const destinations = Uint32Array.from({ length: cells - 1 }, (_value, cell) => cell + 1);
    const strengths = Float32Array.from({ length: cells - 1 }, (_value, edge) => 0.25 + 0.25 * (edge % 4));
    viewer.setupEdgesV2(edgePayloadOf(sources, destinations, strengths, cells));
    viewer.setShowConnectivity(true);
  });
  for (const dimension of [2, 3]) {
    await showDimension(dimension);
    for (const look of ['full', 'sculpted', 'ink']) {
      await page.evaluate(async quality => {
        const { getActions } = await import('/assets/js/app/actions/index.js');
        const outcome = await getActions().dispatch('setting.set', { setting: 'hp-shader-quality', value: quality });
        if (outcome.error) throw new Error(outcome.error);
      }, look);
      await colorBy('cell_type');
      expect(await page.evaluate(() => window._cellucidViewer.getFigureConnectivityEdges('live')?.shownCount ?? 0)).toBeGreaterThan(100);
      await parity(`${dimension}-D, ${look}, the connectivity edges`);
    }
  }
  // And drawn where the export draws it, as the records of its edges cross to the worker.
  await page.evaluate(async () => (
    await import('/assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js')
  ).setFigureExportWorkerWebgl2(null));
  await parity('3-D, ink, the connectivity edges where measured');
  expect(productErrors).toEqual([]);
});

/**
 * Show the open dataset as the smoke cloud, holding still: from the smallest
 * volume and noise, which are quick to make, once the noise is there.
 */
async function showStillSmoke(page) {
  await setSliders(page, { 'smoke-grid': '0', 'noise-resolution': '0', 'smoke-speed': '0' });
  await page.locator('#render-mode').evaluate(select => {
    select.value = 'smoke';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => window._cellucidViewer.hasSmokeVolume() && window._cellucidViewer.getPresentedSmoke() !== null);
}

/** Move sliders of the sidebar (`{id: value}`), as a drag's last input event does. */
async function setSliders(page, values) {
  for (const [id, value] of Object.entries(values)) {
    await page.locator(`#${id}`).evaluate((input, next) => {
      input.value = next;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
  }
}

/** Open the fixture's Figure export and show its smoke cloud alone in the pane, the sidebar hidden. */
async function openSmokeExport(page, acceptance) {
  await installExportProbe(page);
  await openFigureExport(page, acceptance);
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    viewer.setShowOrbitAnchor(false);
    // What the points are drawn with and the cloud is not: a figure of it holds none.
    viewer.setShowCentroidPoints(true, 'live');
    viewer.setShowCentroidLabels(false, 'live');
  });
  await showSidebar(page, false);
  await showStillSmoke(page);
}

test('a figure of the smoke cloud is the screen\'s bytes, marched into the frame and into a smaller target', async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const productErrors = observeProductErrors(page);
  await openSmokeExport(page, `figure-export-smoke-${testInfo.project.name}`);
  // Marched straight into the frame (1.00×), and into a smaller target and upsampled (0.50×).
  for (const [slider, shown] of [['100', '1.00×'], ['33', '0.50×']]) {
    await setSliders(page, { 'cloud-resolution': slider });
    await expect(page.locator('#cloud-resolution-display')).toHaveText(shown);
    for (const [background, paper] of [['white', 255], ['black', 0]]) {
      await page.evaluate(async value => {
        const { getActions } = await import('/assets/js/app/actions/index.js');
        const outcome = await getActions().dispatch('setting.set', { setting: 'background-select', value });
        if (outcome.error) throw new Error(outcome.error);
      }, background);
      const label = `${shown} on ${background}`;
      const { verdict, captures: [pane] } = await untilSame({
        draw: async round => {
          const drawn = await paneOnScreen(page, round > 0);
          return [drawn, await figurePlotOf(page, drawn)];
        },
        compare: ([drawn, figure]) => pixelParityVerdict(comparePixels(drawn.rgba, figure, drawn.width), label),
        timeout: test.info().config.metadata.expectTimeoutMs,
        renderer: await pageRenderer(page),
      });
      let clouded = 0;
      for (let at = 0; at < pane.rgba.length; at += 4) if (pane.rgba[at] !== paper || pane.rgba[at + 1] !== paper || pane.rgba[at + 2] !== paper) clouded += 1;
      expect(clouded, `${label}: the pane holds the cloud`).toBeGreaterThan(100);
      expect(verdict, `${label}: the figure is the pane's bytes`).toBeNull();
    }
  }
  expect(productErrors).toEqual([]);
});

test('the smoke cloud is downloaded as PNG and Hybrid SVG and circles are blocked; a figure holds the cloud of the cells left, and its labels', async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const productErrors = observeProductErrors(page);
  await openSmokeExport(page, `figure-export-smoke-files-${testInfo.project.name}`);
  await setSliders(page, { 'cloud-resolution': '33' });
  await expect(page.locator('#cloud-resolution-display')).toHaveText('0.50×');
  // The files a person downloads: the PNG, and the Hybrid SVG with the cloud as its image.
  await showSidebar(page, true);
  await resetExportProbe(page);
  const png = await exportOne({ page, testInfo, mode: 'png', strategy: null, artifactLabel: `${testInfo.project.name}-smoke` });
  assertPngArtifact(png.bytes, await expectedPngSize(page));
  const hybrid = await exportOne({ page, testInfo, mode: 'svg', strategy: 'hybrid', artifactLabel: `${testInfo.project.name}-smoke-hybrid` });
  assertSvgArtifact(hybrid.bytes, 'hybrid');
  const svg = hybrid.bytes.toString('utf8');
  expect(svg).toContain('Drawn as a volumetric smoke cloud');
  expect(svg, 'neither the cells nor their centroids').not.toContain('<circle');
  for (const strategy of ['full-vector', 'optimized-vector']) {
    await page.getByLabel('Download format').selectOption('svg');
    await page.getByLabel('Vector point strategy').selectOption(strategy);
    await resetExportProbe(page);
    await page.locator('#figure-export-btn').click();
    const blocked = page.locator('.figure-export-warning');
    await expect(blocked).toHaveCount(1);
    await expect(blocked).toContainText('smoke cloud');
    await expect(blocked).toContainText('Hybrid');
    await page.locator('.figure-export-modal .app-dialog-actions').getByRole('button', { name: 'Back' }).click();
    await expect(blocked).toHaveCount(0);
    expect((await page.evaluate(() => [...window.__figureExportAcceptance.events])).filter(event => event.kind === 'download-url')).toEqual([]);
  }
  // A figure asked as a filter hides cells, frames before the cloud on screen is built again, is of the cloud of the cells left.
  const [every, asked, left] = (await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const picture = async () => (await getActions().dispatch('view.picture', { source: 'figure', width: 320, height: 240 })).outcome.png;
    const before = await picture();
    const during = new Promise(resolve => {
      const off = window._cellucidState.on('visibility:changed', () => {
        off();
        resolve(picture());
      });
    });
    await getActions().dispatch('filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: ['beta'], visible: false });
    const pictures = [before, await during];
    for (let frame = 0; frame < 3; frame++) await new Promise(resolve => requestAnimationFrame(resolve));
    return [...pictures, await picture()];
  })).map(png => decodePng(Buffer.from(png, 'base64')).pixels);
  expect(Buffer.compare(left, every), 'the filter changes the cloud').not.toBe(0);
  expect(Buffer.compare(asked, left), 'the cloud of the cells left').toBe(0);
  // A panel of the figure page keeps the picture it has once the cloud, which is drawn and not copied, is another, and says so.
  const [panel] = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const act = async (type, params) => (await getActions().dispatch(type, params)).outcome;
    await act('figure.panel.add', { panel: 'cloud' });
    await act('filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: ['beta'], visible: true });
    for (let frame = 0; frame < 3; frame++) await new Promise(resolve => requestAnimationFrame(resolve));
    await act('figure.page.set', { width: 90 });
    return (await act('figure.page.get', {})).rows[0].panels;
  });
  expect(panel.notes.join(' ')).toContain('draw it again');
  await page.getByRole('button', { name: 'Close the figure page' }).click();
  // The centroid labels, which a figure of the cloud holds too, follow its camera on screen: where they stand for the points.
  const labelsAfter = change => page.evaluate(async (next) => {
    const viewer = window._cellucidViewer;
    if (next === 'shown') viewer.setShowCentroidLabels(true, 'live');
    if (next === 'zoomed') {
      const camera = viewer.getCameraState();
      viewer.setCameraState({ ...camera, orbit: { ...camera.orbit, radius: camera.orbit.radius * 0.8, targetRadius: camera.orbit.targetRadius * 0.8 } });
    }
    if (next === 'points') {
      const mode = document.getElementById('render-mode');
      mode.value = 'points';
      mode.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, change).then(() => waitForPageAtRest(page)).then(() => page.locator('#label-layer .centroid-label').evaluateAll(
    elements => elements.map(({ textContent, style }) => [textContent, style.display, style.left, style.top])
  ));
  const shownLabels = await labelsAfter('shown');
  expect(shownLabels.some(([, display]) => display === 'block'), 'the cloud is drawn with its labels').toBe(true);
  const zoomed = await labelsAfter('zoomed');
  expect(zoomed, 'the labels moved with the camera').not.toEqual(shownLabels);
  expect(await labelsAfter('points'), 'the same places over the points').toEqual(zoomed);
  expect(productErrors).toEqual([]);
});

// Neither look is made of dots: the ink and the cloud are densities of every cell.
for (const { look, acceptance, show } of [
  {
    look: 'density ink',
    acceptance: 'figure-export-preview-ink',
    show: page => page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      const outcome = await getActions().dispatch('setting.set', { setting: 'hp-shader-quality', value: 'ink' });
      if (outcome.error) throw new Error(outcome.error);
    }),
  },
  { look: 'smoke cloud', acceptance: 'figure-export-preview-smoke', show: showStillSmoke },
]) test(`the preview draws the ${look} as the file does: its plot is the figure's pass of every cell at the preview's pixels, framed outside`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  // The preview draws the look through the figure's own point pass, not as
  // sampled dots. Its plot, found by the
  // frame drawn just outside it, is the pixels of a figure's plot of the same
  // size, byte for byte.
  const productErrors = observeProductErrors(page);
  await openFigureExport(page, acceptance);
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    for (const [type, params] of [
      ['setting.set', { setting: 'background-select', value: 'white' }],
      ['figure-export.set', {
        background: 'white', include_axes: false, include_legend: false, show_orientation: false,
        title_follows_dataset: false, title: '', emphasize_selection: false,
        preview: { enabled: true, colorblind_mode: 'none' },
      }],
    ]) {
      const outcome = await getActions().dispatch(type, params);
      if (outcome.error) throw new Error(outcome.error);
    }
    const viewer = window._cellucidViewer;
    viewer.setShowCentroidPoints(false, 'live');
    viewer.setShowCentroidLabels(false, 'live');
  });
  // The preview is open already: it follows the view into the look.
  await show(page);
  await expect(page.locator('.figure-export-preview-status')).toHaveText('Preview: every visible cell');
  const canvas = page.locator('canvas.figure-export-preview');
  // The plot: inside the longest runs of the frame's colour (the ring's top and bottom rows), and what it holds.
  const previewPlot = () => canvas.evaluate(element => {
    const { width, height } = element;
    const { data } = element.getContext('2d').getImageData(0, 0, width, height);
    const frame = [0xe5, 0xe7, 0xeb];
    const isFrame = at => data[at] === frame[0] && data[at + 1] === frame[1] && data[at + 2] === frame[2] && data[at + 3] === 255;
    let best = { length: 0, rows: [], x: 0 };
    for (let y = 0; y < height; y++) {
      let run = 0;
      for (let x = 0; x <= width; x++) {
        if (x < width && isFrame((y * width + x) * 4)) { run += 1; continue; }
        if (run > best.length) best = { length: run, rows: [y], x: x - run };
        else if (run === best.length && run > 0) best.rows.push(y);
        run = 0;
      }
    }
    if (best.rows.length !== 2) return null;
    const rect = { x: best.x + 1, y: best.rows[0] + 1, width: best.length - 2, height: best.rows[1] - best.rows[0] - 1 };
    const ring = [];
    for (let y = rect.y - 1; y <= rect.y + rect.height; y++) {
      for (const x of [rect.x - 1, rect.x + rect.width]) ring.push(isFrame((y * width + x) * 4));
    }
    const rgba = [];
    let inked = 0;
    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        const at = (y * width + x) * 4;
        rgba.push(data[at], data[at + 1], data[at + 2], data[at + 3]);
        if (data[at] !== 255 || data[at + 1] !== 255 || data[at + 2] !== 255) inked += 1;
      }
    }
    return { rect, framed: ring.every(Boolean), inked, rgba };
  });
  // The preview's plot once the look has landed in it.
  const landed = async () => {
    await expect.poll(async () => (await previewPlot())?.inked ?? 0, `the ${look} lands in the preview`).toBeGreaterThan(100);
    return previewPlot();
  };
  const shown = await landed();
  expect(shown.framed, 'the frame rings the plot, outside it').toBe(true);
  const { width, height } = shown.rect;
  // A figure whose plot covers the preview's plot pixels: the box that fits that plot (the plot keeps the pane's
  // shape, in figure pixels; on its whole margins it covers the device pixels its size rounds to).
  const devicePixels = plot => ({ width: Math.round(plot.width), height: Math.round(plot.height) });
  const pictureIn = box => page.evaluate(async ([boxWidth, boxHeight]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const outcome = await getActions().dispatch('view.picture', { source: 'figure', width: boxWidth, height: boxHeight, legend: false });
    if (outcome.error) throw new Error(outcome.error);
    return outcome.outcome;
  }, box);
  let picture = null;
  let box = null;
  for (box of [[width, height], [width + 50, height], [width, height + 50]]) {
    picture = await pictureIn(box);
    const covered = devicePixels(picture.plot);
    if (covered.width === width && covered.height === height) break;
  }
  expect(devicePixels(picture.plot), 'a figure with the preview\'s plot pixels').toEqual({ width, height });
  /** The figure's plot pixels, RGBA, top row first. */
  const plotOf = figure => {
    const image = decodePng(Buffer.from(figure.png, 'base64'));
    const left = (image.width - width) / 2;
    const top = (image.height - height) / 2;
    expect(Number.isInteger(left) && Number.isInteger(top), 'the plot sits on whole pixels').toBe(true);
    const plot = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const from = ((top + y) * image.width + left + x) * image.channels;
        plot.set([image.pixels[from], image.pixels[from + 1], image.pixels[from + 2], image.channels === 4 ? image.pixels[from + 3] : 255], (y * width + x) * 4);
      }
    }
    return plot;
  };
  // The preview turned off and on draws its points again (a new sample asks
  // the figure's pass anew), and the figure is exported again. While the two
  // differ both are drawn again, until they are the same bytes or the
  // suite's bound runs out (`untilSame`): a software renderer may run a program's
  // first draws on other code than its later ones.
  const showPreview = enabled => page.evaluate(async on => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const settings = await getActions().dispatch('figure-export.get', {});
    if (settings.error) throw new Error(settings.error);
    const outcome = await getActions().dispatch('figure-export.set', { preview: { ...settings.outcome.preview, enabled: on } });
    if (outcome.error) throw new Error(outcome.error);
  }, enabled);
  const { verdict } = await untilSame({
    draw: async round => {
      if (round === 0) return [shown, plotOf(picture)];
      await showPreview(false);
      await showPreview(true);
      const again = await landed();
      expect(again.rect, 'the preview\'s plot where it was').toEqual(shown.rect);
      return [again, plotOf(await pictureIn(box))];
    },
    compare: ([preview, plot]) => pixelParityVerdict(comparePixels(Buffer.from(preview.rgba), plot, width), `the preview's ${look} and the figure's`),
    timeout: test.info().config.metadata.expectTimeoutMs,
    renderer: await pageRenderer(page),
  });
  expect(verdict).toBeNull();
  if (look === 'smoke cloud') {
    // A picture a later one replaced fails late (held here): what the preview says is the later one's.
    await page.evaluate(() => {
      const make = window.createImageBitmap;
      window.__pictureAsked = new Promise(asked => {
        window.createImageBitmap = () => {
          window.createImageBitmap = make;
          return new Promise((_resolve, reject) => { asked({ fail: () => reject(new Error('A picture replaced long ago.')) }); });
        };
      });
    });
    await showPreview(false);
    await showPreview(true);
    await page.evaluate(async () => { await window.__pictureAsked; });
    await showPreview(false);
    await showPreview(true);
    await landed();
    await page.evaluate(async () => { (await window.__pictureAsked).fail(); });
    await waitForPageAtRest(page);
    await expect(page.locator('.figure-export-preview-status')).toHaveText('Preview: every visible cell');
  }
  expect(productErrors).toEqual([]);
});

test('a figure is on white until Match viewer, and the preview and the file carry the viewer\'s grid and its connectivity edges', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await installExportProbe(page);
  await openFigureExport(page, `figure-export-gates-${testInfo.project.name}`);
  // The preview's drawing, counted on its own context: its frames (each
  // clears the canvas), and the lines stroked and the images drawn in the
  // latest one.
  await page.locator('canvas.figure-export-preview').evaluate(canvas => {
    const context = canvas.getContext('2d');
    const drawn = { frames: 0, strokes: 0, images: 0 };
    window.__previewDrawn = drawn;
    const clear = context.clearRect.bind(context);
    context.clearRect = (...args) => {
      if (args[2] >= canvas.width && args[3] >= canvas.height) { drawn.frames += 1; drawn.strokes = 0; drawn.images = 0; }
      return clear(...args);
    };
    const stroke = context.stroke.bind(context);
    context.stroke = (...args) => { drawn.strokes += 1; return stroke(...args); };
    const drawImage = context.drawImage.bind(context);
    context.drawImage = (...args) => { drawn.images += 1; return drawImage(...args); };
  });
  const previewDrawn = () => page.evaluate(() => ({ ...window.__previewDrawn }));
  const gridCheckbox = page.locator('#figure-export-reference-grid');
  /**
   * The person's choice of the grid (its change event, as its click sends,
   * from the Labels and annotations section while another is open), and the
   * strokes of the first preview frame drawn after it: a frame begun after the
   * change reads the choice, so it is counted from the change on.
   */
  const strokesAfterChoosing = async include => {
    const before = await gridCheckbox.evaluate((checkbox, checked) => {
      checkbox.checked = checked;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      return window.__previewDrawn.frames;
    }, include);
    await expect.poll(async () => (await previewDrawn()).frames).toBeGreaterThan(before);
    await waitForPageAtRest(page);
    return (await previewDrawn()).strokes;
  };

  // The Grid background: the preview and the file carry the viewer's grid.
  // The Visualization panel is closed here: the background is set as its control would.
  expect(await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return (await getActions().dispatch('setting.set', { setting: 'background-select', value: 'grid' })).outcome !== undefined;
  })).toBe(true);
  await expect(page.locator('html')).toHaveAttribute('data-viewer-background', 'grid');

  // White paper with nothing on it, until the person chooses what is on screen: the grid comes and goes with it.
  const written = async paper => {
    const svg = (await exportOne({
      page, testInfo, mode: 'svg', strategy: 'full-vector', artifactLabel: `${testInfo.project.name}-on-${paper}`,
    })).bytes.toString('utf8');
    return { paper: svg.match(/<rect [^>]*fill="(#[0-9a-f]{6})"/)?.[1], grid: svg.includes('class="cellucid-reference-grid"') };
  };
  const background = page.locator('#figure-export-background');
  const choose = async (value, checked) => {
    await page.getByRole('button', { name: /^Style\b/ }).click();
    await background.selectOption(value);
    await expect(gridCheckbox).toBeChecked({ checked });
    await page.getByRole('button', { name: /^Download\b/ }).click();
  };
  const screen = await page.evaluate(async () => (
    await import('/assets/js/utils/hex-color.js')
  ).hexOfRgb01(window._cellucidViewer.getRenderState().bgColor));
  await expect(background).toHaveValue('white');
  expect(await written('start')).toEqual({ paper: '#ffffff', grid: false });
  await choose('viewer', true);
  expect(await written('viewer')).toEqual({ paper: screen, grid: true });
  await choose('white', false);
  expect(await written('white')).toEqual({ paper: '#ffffff', grid: false });

  const includeGrid = on => gridCheckbox.evaluate((checkbox, checked) => {
    checkbox.checked = checked;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  }, on);

  // The preview (Framing): drawn with the grid, without it, and with it again.
  await page.getByRole('button', { name: /^Framing\b/ }).click();
  await page.getByLabel('Show preview').check();
  const plainStrokes = await strokesAfterChoosing(false);
  const gridStrokes = await strokesAfterChoosing(true);
  // A press held on the plot moves nothing until the pointer does: what changes meanwhile is drawn.
  const plot = await page.locator('#glcanvas').boundingBox();
  await page.mouse.move(plot.x + plot.width * 0.7, plot.y + plot.height * 0.1);
  await page.mouse.down();
  expect(await strokesAfterChoosing(false), 'drawn while a press is held').toBe(plainStrokes);
  await page.mouse.up();
  expect(await strokesAfterChoosing(true)).toBe(gridStrokes);

  // The file (Download): with the grid and without it.
  await page.getByRole('button', { name: /^Download\b/ }).click();
  const gridSvg = await exportOne({ page, testInfo, mode: 'svg', strategy: 'full-vector', artifactLabel: `${testInfo.project.name}-grid` });
  expect(gridSvg.bytes.toString('utf8')).toContain('class="cellucid-reference-grid"');
  await includeGrid(false);
  const plainSvg = await exportOne({ page, testInfo, mode: 'svg', strategy: 'full-vector', artifactLabel: `${testInfo.project.name}-no-grid` });
  expect(plainSvg.bytes.toString('utf8')).not.toContain('cellucid-reference-grid');
  await includeGrid(true);
  const gridRules = (gridSvg.bytes.toString('utf8').match(/<line /g)?.length ?? 0) - (plainSvg.bytes.toString('utf8').match(/<line /g)?.length ?? 0);
  expect(gridRules, 'the file\'s grid rules').toBeGreaterThan(20);
  expect(gridStrokes - plainStrokes, 'the preview strokes the grid the file carries').toBe(gridRules);

  // Edges shown: the preview draws the worker's sketch of them over its dots
  // as soon as they are (the viewer says its panes' overlay changed), and
  // the file draws each edge the pane shows as a line.
  await page.evaluate(async () => {
    const { edgePayloadOf } = await import('/tests/browser/helpers/viewer-payloads.mjs');
    const viewer = window._cellucidViewer;
    const cells = viewer.getPointCount();
    const sources = Uint32Array.from({ length: cells - 1 }, (_value, cell) => cell);
    const destinations = Uint32Array.from({ length: cells - 1 }, (_value, cell) => cell + 1);
    viewer.setupEdgesV2(edgePayloadOf(sources, destinations, new Float32Array(cells - 1).fill(1), cells));
  });
  const showEdges = async show => {
    const before = await page.evaluate(shown => {
      window._cellucidViewer.setShowConnectivity(shown);
      return window.__previewDrawn.frames;
    }, show);
    await expect.poll(async () => (await previewDrawn()).frames).toBeGreaterThan(before);
  };
  const imagesDrawn = async () => (await previewDrawn()).images;
  await page.getByRole('button', { name: /^Framing\b/ }).click();
  expect(await imagesDrawn(), 'no edges, no sketch').toBe(0);
  await showEdges(true);
  await expect.poll(imagesDrawn, { message: 'the preview draws the edges' }).toBe(1);
  await showEdges(false);
  await expect.poll(imagesDrawn).toBe(0);
  await showEdges(true);
  await expect.poll(imagesDrawn).toBe(1);
  const shown = await page.evaluate(() => window._cellucidViewer.getFigureConnectivityEdges('live').shownCount);
  expect(shown).toBeGreaterThan(100);
  await page.getByRole('button', { name: /^Download\b/ }).click();
  await resetExportProbe(page);
  const edgesSvg = (await exportOne({ page, testInfo, mode: 'svg', strategy: 'full-vector', artifactLabel: `${testInfo.project.name}-edges` })).bytes.toString('utf8');
  const edgeGroup = edgesSvg.match(/<g class="cellucid-edges"[^>]*>(.*?)<\/g>/s);
  expect(edgeGroup, 'the file holds the edges').not.toBeNull();
  expect(edgeGroup[1].match(/<line /g)?.length, 'a line for each edge the pane shows').toBe(shown);
  await expect(page.locator('.figure-export-warning')).toHaveCount(0);
  expect(productErrors).toEqual([]);
});

test('a background the preview cannot draw is said under it, once asked for, until Refresh', async ({ page }, testInfo) => {
  await openFigureExport(page, `figure-export-no-look-${testInfo.project.name}`);
  // From here a new canvas gets no WebGL2: the look's own context, which nothing has made yet.
  await page.evaluate(async () => {
    window.__refusedContexts = 0;
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      if (kind === 'webgl2') { window.__refusedContexts += 1; return null; }
      return getContext.call(this, kind, ...rest);
    };
    const { getActions } = await import('/assets/js/app/actions/index.js');
    await getActions().dispatch('setting.set', { setting: 'background-select', value: 'abyss-dark' });
  });
  // A painted look is drawn on its own paper only: on white its switch is off and says so.
  const grid = page.locator('#figure-export-reference-grid');
  await page.getByRole('button', { name: /^Style\b/ }).click();
  await page.locator('#figure-export-background').selectOption('transparent');
  await expect(grid).toBeDisabled();
  await page.locator('#figure-export-background').selectOption('viewer');
  await expect(grid).toBeEnabled();
  await expect(grid).toBeChecked();
  await page.getByRole('button', { name: /^Framing\b/ }).click();
  await page.getByLabel('Show preview').check();
  const note = page.locator('.figure-export-missing-note');
  await expect(note).toHaveText('Drawn without the background.');
  await expect(note).toHaveAttribute('title', /\S/);
  await expect(page.locator('.figure-export-preview-status')).toHaveText(/^Preview sample: /);
  const asked = () => page.evaluate(() => window.__refusedContexts);
  const before = await asked();
  // Redrawn by a choice the background does not depend on.
  await page.getByLabel('Colorblind preview').selectOption('deuteranopia');
  await waitForPageAtRest(page);
  expect(await asked(), 'a redraw asks for nothing that failed').toBe(before);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(asked).toBeGreaterThan(before);
  await expect(note).toBeVisible();
});

test('the point pass drawn on the page equals the one drawn in the worker', async ({
  page,
}, testInfo) => {
  // A browser whose workers have no WebGL2 (WebKitGTK, WPE) draws the point
  // pass on the page, with the same handler. Here both placements export the
  // same view: the Hybrid SVG's point raster is the same PNG, and the PNG
  // export completes.
  const productErrors = observeProductErrors(page);
  await installExportProbe(page);
  await openFigureExport(page, `figure-export-point-pass-${testInfo.project.name}`);
  const pointRasters = svg => [...svg.toString('utf8').matchAll(
    /<image [^>]*href="(data:image\/png;base64,[A-Za-z0-9+/=]+)"/g,
  )].map(match => match[1]);
  const placement = () => page.evaluate(async () => {
    const client = await import(
      '/assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js'
    );
    return client.figureExportRasterizesOnPage();
  });
  // The context the point passes draw with where they run now: renderer,
  // granted attributes, samples (`describeRasterContext`).
  const rasterContext = () => page.evaluate(async () => {
    const client = await import(
      '/assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js'
    );
    const session = client.openFigureExportWorkerSession();
    try {
      return await session.request('rasterContext', { antialias: window._cellucidViewer.getAntialiasing() });
    } finally {
      session.close();
    }
  });

  const exportPointPass = artifactLabel => exportOne({ page, testInfo, mode: 'svg', strategy: 'hybrid', artifactLabel });
  /** The point passes drawn where measured (`onPage` as measured) or on the page (true). */
  const placeOnPage = onPage => page.evaluate(async drawnOnPage => {
    const client = await import(
      '/assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js'
    );
    client.setFigureExportWorkerWebgl2(!drawnOnPage);
  }, onPage);
  const first = await exportPointPass(`${testInfo.project.name}-point-pass-measured`);
  // The worker was asked; on this engine it answered either way.
  const measuredOnPage = await placement();
  expect(typeof measuredOnPage).toBe('boolean');
  const measuredContext = await rasterContext();

  await placeOnPage(true);
  expect(await placement()).toBe(true);
  const pageContext = await rasterContext();
  // The inputs first: two contexts that differ need not draw the same pixels.
  expect(pageContext, 'the page\'s raster context, as the one measured').toEqual(measuredContext);
  // Each placement's export, where measured and then on the page. While their
  // point rasters differ both are exported again, until they are the same
  // bytes or the suite's bound runs out (`untilSame`): the rasterizer keeps
  // its context and programs, but a software renderer may run a program's first draws
  // on other code than its later ones.
  const { verdict, captures } = await untilSame({
    draw: async round => {
      let measured = first;
      if (round > 0) {
        await placeOnPage(measuredOnPage);
        measured = await exportPointPass(`${testInfo.project.name}-point-pass-measured`);
        await placeOnPage(true);
      }
      return [measured, await exportPointPass(`${testInfo.project.name}-point-pass-on-page`)];
    },
    compare: ([measured, onPage]) => (JSON.stringify(pointRasters(measured.bytes)) === JSON.stringify(pointRasters(onPage.bytes))
      ? null
      : 'the point rasters drawn on the page are not those drawn where measured (point-pass-placements.json)'),
    timeout: testInfo.config.metadata.expectTimeoutMs,
    renderer: await pageRenderer(page),
  });
  const [measured, onPage] = captures;
  assertSvgArtifact(onPage.bytes, 'hybrid');
  const [measuredRasters, pageRasters] = [pointRasters(measured.bytes), pointRasters(onPage.bytes)];
  if (verdict !== null) {
    // What each placement drew with, and where its pixels differ.
    const differing = await page.evaluate(async ([left, right]) => {
      // Decoded from the data URL here, not fetched: Firefox answered the
      // page's fetch of these data URLs with a NetworkError.
      const read = async url => {
        const binary = atob(url.slice(url.indexOf(',') + 1));
        const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      return Promise.all(left.map(async (url, index) => {
        const [a, b] = [await read(url), await read(right[index] ?? url)];
        if (a.width !== b.width || a.height !== b.height) return { size: [a.width, a.height, b.width, b.height] };
        let count = 0;
        let drawn = 0;
        const first = [];
        for (let at = 0; at < a.data.length; at += 4) {
          if (a.data[at + 3] !== 0) drawn++;
          if (a.data[at] === b.data[at] && a.data[at + 1] === b.data[at + 1] && a.data[at + 2] === b.data[at + 2] && a.data[at + 3] === b.data[at + 3]) continue;
          count++;
          if (first.length < 32) {
            first.push({ x: (at / 4) % a.width, y: Math.floor(at / 4 / a.width), measured: Array.from(a.data.subarray(at, at + 4)), onPage: Array.from(b.data.subarray(at, at + 4)) });
          }
        }
        return { count, drawn, first };
      }));
    }, [measuredRasters, pageRasters]);
    await testInfo.attach('point-pass-placements.json', {
      body: JSON.stringify({ measuredOnPage, contexts: { measured: measuredContext, onPage: pageContext }, rasters: differing }, null, 2),
      contentType: 'application/json',
    });
  }
  expect(verdict).toBeNull();
  expect(pageRasters.length).toBeGreaterThan(0);

  const png = await exportOne({
    page,
    testInfo,
    mode: 'png',
    strategy: null,
    artifactLabel: `${testInfo.project.name}-point-pass-on-page`,
  });
  assertPngArtifact(png.bytes, await expectedPngSize(page));
  expect(productErrors).toEqual([]);
});

test('framing preview exposes an exact keyboard and toggle lifecycle', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await openFigureExport(
    page,
    `figure-export-framing-accessibility-${testInfo.project.name}`,
  );

  const previewStatus = page.locator('.figure-export-preview-status');
  await expect(previewStatus).toHaveAttribute('role', 'status');
  await expect(previewStatus).toHaveAttribute('aria-live', 'polite');
  await expect(previewStatus).toHaveAttribute('aria-atomic', 'true');

  // openFigureExport() finishes in the Download sub-accordion.
  await page.getByRole('button', { name: /^Framing\b/ }).click();
  await page.getByLabel('Show preview').check();
  await page.getByLabel('Frame export').check();
  const previewCanvas = page.locator('canvas.figure-export-preview');
  await expect(previewCanvas).toHaveAttribute('role', 'img');
  await expect(previewCanvas).toHaveAttribute('tabindex', '0');
  await expect(previewCanvas).toHaveAttribute('aria-disabled', 'false');
  await expect(previewCanvas).toHaveAttribute(
    'aria-label',
    /Arrow keys move the frame; Shift plus arrow keys resize it; Home resets it/,
  );

  await previewCanvas.focus();
  await previewCanvas.press('Shift+ArrowLeft');
  await expect(previewCanvas).toHaveAttribute(
    'aria-label',
    /with 98 percent width/,
  );
  await previewCanvas.press('ArrowRight');
  await expect(previewCanvas).toHaveAttribute(
    'aria-label',
    /starts at 2 percent from the left/,
  );
  await previewCanvas.press('Home');
  await expect(previewCanvas).toHaveAttribute(
    'aria-label',
    /with 100 percent width and 100 percent height/,
  );

  const confirm = page.getByRole('button', { name: 'Confirm' });
  await expect(confirm).toHaveAttribute('aria-pressed', 'false');
  await confirm.click();
  const edit = page.getByRole('button', { name: 'Edit' });
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  await expect(previewCanvas).toHaveAttribute('tabindex', '-1');
  await expect(previewCanvas).toHaveAttribute('aria-disabled', 'true');

  expect(productErrors).toEqual([]);
});

test('the preview reads the viewer\'s data in place, rests while the camera moves, and its frame follows one pointer', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await openFigureExport(page, `figure-export-preview-reads-${testInfo.project.name}`);
  // Every read of the view's arrays, by the way it is made.
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const reads = { borrowed: 0, copied: 0 };
    window.__previewReads = reads;
    const borrow = viewer.withBorrowedViewData.bind(viewer);
    viewer.withBorrowedViewData = (...args) => { reads.borrowed += 1; return borrow(...args); };
    for (const name of ['getViewPositions', 'getViewColors', 'getViewTransparency']) {
      const read = viewer[name].bind(viewer);
      viewer[name] = (...args) => { reads.copied += 1; return read(...args); };
    }
  });
  const reads = () => page.evaluate(() => ({ ...window.__previewReads }));
  await page.getByRole('button', { name: /^Framing\b/ }).click();
  // At rest first: a change the opening still makes has the preview build its sample once more.
  await waitForPageAtRest(page);
  await page.getByLabel('Show preview').check();
  await expect.poll(async () => (await reads()).borrowed).toBeGreaterThan(0);
  expect((await reads()).copied, 'the preview copies none of the view\'s arrays').toBe(0);

  // A camera in motion: from the moment the view says it moves, the preview drops its sample, and rebuilds once it rests.
  // Until then the cells may still be measured for the note on the shape, which follows the first drawing in its own time.
  const moved = await page.evaluate(async () => {
    const viewer = window._cellucidViewer;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const start = viewer.getCameraState();
    let before = null;
    const stop = viewer.onPresentedViewStateChanged(({ reason }) => {
      if (reason === 'camera-changing') before ??= window.__previewReads.borrowed;
    });
    for (let step = 1; step <= 12; step++) {
      viewer.setCameraState({ ...start, orbit: { ...start.orbit, theta: start.orbit.theta + step * 0.02 } });
      await frame();
    }
    stop();
    return { during: window.__previewReads.borrowed - before, after: window.__previewReads.borrowed };
  });
  expect(moved.during, 'no sample is rebuilt while the camera moves').toBe(0);
  await expect.poll(async () => (await reads()).borrowed, 'and one is once it rests').toBeGreaterThan(moved.after);

  // The frame is moved by the pointer that took it, and by no other.
  await page.getByLabel('Frame export').check();
  const canvas = page.locator('canvas.figure-export-preview');
  await canvas.focus();
  for (let step = 0; step < 10; step++) await canvas.press('Shift+ArrowLeft');
  await expect(canvas).toHaveAttribute('aria-label', /with 80 percent width/);
  const label = () => canvas.getAttribute('aria-label');
  const box = await canvas.boundingBox();
  const at = { x: box.x + box.width * 0.4, y: box.y + box.height * 0.5 };
  // The listener is in place before the press: an evaluate is not ordered before an input event.
  await page.evaluate(() => {
    window.__framePress = new Promise(resolve => {
      document.querySelector('canvas.figure-export-preview').addEventListener('pointerdown', event => resolve(event.pointerId), { once: true });
    });
  });
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  const pointerId = await page.evaluate(() => window.__framePress);
  const other = (x, type = 'pointermove') => page.evaluate(([id, clientX, clientY, eventType]) => {
    document.querySelector('canvas.figure-export-preview').dispatchEvent(new PointerEvent(eventType, {
      pointerId: id, isPrimary: false, pointerType: 'touch', clientX, clientY, bubbles: true,
    }));
  }, [pointerId + 7, x, at.y, type]);
  const held = await label();
  await other(at.x + 40);
  expect(await label(), 'another pointer moves nothing').toBe(held);
  // One move, so the first place the frame is seen at is where it stays.
  await page.mouse.move(at.x - 30, at.y);
  await expect.poll(label, 'the pointer that took the frame moves it').not.toBe(held);
  // Its capture lost (the browser took the pointer), the drag ends there.
  const dropped = await label();
  await page.evaluate(id => {
    document.querySelector('canvas.figure-export-preview').dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: id, bubbles: true }));
  }, pointerId);
  await page.mouse.move(at.x - 60, at.y, { steps: 3 });
  expect(await label(), 'a lost capture ends the drag').toBe(dropped);
  await page.mouse.up();
  // A press of a second pointer takes no frame.
  await other(at.x, 'pointerdown');
  await other(at.x + 50);
  expect(await label()).toBe(dropped);
  expect(productErrors).toEqual([]);
});

test('the preview draws the vector field while the overlay shows it, and is the same pixels again once it is switched off', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  await listVectorDataset(page);
  await keepCanvasInMemory(page, 'canvas.figure-export-preview');
  await page.goto(
    `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=${VECTOR_DATASET.id}&acceptance=figure-export-preview-vector-field`,
    { waitUntil: 'domcontentloaded' },
  );
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(VECTOR_DATASET.name);
  await openCollapsedPanels(page);
  await page.locator('#figure-export-section > summary').click();
  await expect(page.locator('#figure-export-section')).toHaveAttribute('open', '');
  await page.getByRole('button', { name: /^Framing\b/ }).click();
  // At rest first: a change the opening still makes has the preview draw once more, after its pixels are read.
  await waitForPageAtRest(page);
  await page.getByLabel('Show preview').check();
  await expect(page.locator('.figure-export-preview-status')).toHaveText(/^Preview sample: /);
  const canvas = page.locator('canvas.figure-export-preview');
  /** The preview's pixels, as a digest. */
  const pixels = () => canvas.evaluate(async element => {
    const { data } = element.getContext('2d').getImageData(0, 0, element.width, element.height);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  });
  const without = await pixels();

  // The views the viewer says its overlay changed in, one entry a change.
  await page.evaluate(() => {
    window.__overlayChanges = [];
    window._cellucidViewer.onPresentedViewStateChanged(event => {
      if (event.reason === 'overlay') window.__overlayChanges.push(event.viewId);
    });
  });
  const overlayChanges = () => page.evaluate(() => window.__overlayChanges.splice(0));

  const overlay = page.locator('#velocity-overlay-enabled');
  await watchVelocityBuild(page);
  await overlay.check();
  await expectVelocityBuilt(page);
  // The overlay's particles keep the screen drawing; the preview draws arrows, which do not move.
  await expect.poll(pixels, 'the preview draws the field').not.toBe(without);
  expect(await overlayChanges(), 'one change, in the one view').toHaveLength(1);
  // A faster flow draws the same field: nothing says it changed. Another color scheme is another.
  const speed = page.locator('#velocity-speed');
  await speed.fill('200');
  await speed.dispatchEvent('change');
  await expect(speed).toHaveValue('200');
  expect(await overlayChanges(), 'the speed changes no field drawn').toEqual([]);
  const withField = await pixels();
  await page.locator('#velocity-colormap').selectOption('magma');
  await expect.poll(pixels, 'the preview draws the field in its new colors').not.toBe(withField);
  expect(await overlayChanges()).toHaveLength(1);

  await overlay.uncheck();
  await expect.poll(pixels, 'and none once the overlay is off').toBe(without);
  expect(await overlayChanges()).toHaveLength(1);

  // A draw of the field that fails stops it on screen, the switch left on: the view says so once, and the preview
  // draws no field the screen does not.
  await watchVelocityBuild(page);
  await overlay.check();
  await expectVelocityBuilt(page);
  await expect.poll(pixels, 'the preview draws the field again').not.toBe(without);
  expect(await overlayChanges()).toHaveLength(1);
  await page.locator('#glcanvas').evaluate(element => {
    const gl = element.getContext('webgl2');
    const originals = {};
    for (const name of ['drawArrays', 'drawArraysInstanced', 'drawElements', 'drawElementsInstanced']) {
      originals[name] = gl[name];
      // The overlay's next draw fails, once: its frames are the ones the velocity overlay's modules draw.
      gl[name] = (...args) => {
        if (!/\/overlays\/velocity\//.test(new Error().stack ?? '')) return originals[name].apply(gl, args);
        for (const [key, original] of Object.entries(originals)) gl[key] = original;
        throw new Error('A draw of the vector field failed.');
      };
    }
  });
  await expect.poll(() => page.evaluate(() => window.__overlayChanges.length), 'the view says it draws the field no more').toBe(1);
  await expect.poll(pixels, 'and the preview draws it no more').toBe(without);
  await expect(overlay).toBeChecked();
  expect(await overlayChanges()).toHaveLength(1);
  expect(productErrors).toEqual([]);
});

test('figure-export modal confines focus and restores its exact invoker', async ({
  page,
  browserName,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await openFigureExport(
    page,
    `figure-export-modal-accessibility-${testInfo.project.name}`,
  );

  const exportButton = page.locator('#figure-export-btn');
  await exportButton.focus();
  await page.evaluate(async () => {
    const { showFigureExportModal } = await import(
      '/assets/js/app/ui/modules/figure-export/components/modal.js'
    );
    const content = document.createElement('div');
    for (const label of ['First action', 'Last action']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      content.appendChild(button);
    }
    window.__figureModalClosed = false;
    showFigureExportModal({
      title: 'Focus ownership test',
      content,
      onClose: () => {
        window.__figureModalClosed = true;
      },
    });
  });

  const modal = page.getByRole('dialog', { name: 'Focus ownership test' });
  await expect(modal).toBeVisible();
  await expect(page.getByRole('button', { name: 'First action' })).toBeFocused();
  // A modal <dialog>: the page behind it is inert, so Tab never reaches it
  // and the plot cannot take focus.
  expect(await page.locator('dialog.figure-export-modal').evaluate(dialog => dialog.matches(':modal'))).toBe(true);
  const walk = await tabWalk(page, browserName, 'dialog.figure-export-modal', 5);
  expectContained(walk, 'Tab');
  expect(walk.filter(stop => stop.inside).map(stop => stop.at))
    .toEqual(expect.arrayContaining(['Last action', '×', 'First action']));
  await page.getByRole('button', { name: 'First action' }).focus();
  await page.locator('#glcanvas').evaluate(canvas => canvas.focus());
  await expect(page.getByRole('button', { name: 'First action' })).toBeFocused();

  await page.keyboard.press('Escape');
  // Escape closes the dialog at once (no longer shown, focus back with its
  // invoker) and the dialog settles on the native close event, a task later:
  // it leaves the page and `onClose` runs, in one turn. The dialog element
  // gone from the page is that turn done; the dialog only hidden is not.
  await expect(page.locator('dialog.figure-export-modal')).toHaveCount(0);
  await expect(modal).toHaveCount(0);
  await expect(exportButton).toBeFocused();
  expect(await page.evaluate(() => window.__figureModalClosed)).toBe(true);
  expect(productErrors).toEqual([]);
});

test('delivers the staged SVG, PDF and PNG batch as one atomic ZIP', async ({
  page,
}, testInfo) => {
  const productErrors = observeProductErrors(page);
  await installExportProbe(page);
  await openFigureExport(page, `figure-export-batch-${testInfo.project.name}`);

  await page.getByLabel('Download format').selectOption('all');
  await page.getByLabel('Vector point strategy').selectOption('full-vector');
  await resetExportProbe(page);

  const downloadPromise = page.waitForEvent('download');
  await page.locator('#figure-export-btn').click();
  const download = await downloadPromise;
  await expect(page.locator('#figure-export-btn')).toHaveText('Export');
  expect(await download.failure()).toBeNull();
  await expectDownloadNamed(download, /^[A-Za-z0-9._-]+_batch_[0-9]{8}_[0-9]{6}\.zip$/);
  const outputPath = testInfo.outputPath(
    `${testInfo.project.name}-figure-export-batch.zip`,
  );
  await download.saveAs(outputPath);
  await testInfo.attach(
    `${testInfo.project.name}-figure-export-batch.zip`,
    {
      path: outputPath,
      contentType: 'application/zip',
    },
  );
  const archiveBytes = await readFile(outputPath);

  const events = await page.evaluate(
    () => [...window.__figureExportAcceptance.events],
  );
  const pngReadyIndex = events.findIndex(
    event => (
      event.kind === 'worker-blob-ready' &&
      event.type === 'image/png'
    ),
  );
  const firstDownloadIndex = events.findIndex(
    event => event.kind === 'download-url',
  );
  expect(pngReadyIndex).toBeGreaterThanOrEqual(0);
  expect(firstDownloadIndex).toBeGreaterThan(pngReadyIndex);
  expect(events.filter(event => event.kind === 'download-url')).toEqual([{
    kind: 'download-url',
    type: 'application/zip',
    size: archiveBytes.length,
  }]);

  const entries = readStoredZipEntries(archiveBytes);
  expect(entries.map(entry => path.extname(entry.filename))).toEqual(['.svg', '.pdf', '.png', '.png', '.png']);
  for (const entry of entries) {
    expect(entry.filename).toMatch(/^[A-Za-z0-9._-]+\.(?:svg|pdf|png)$/);
  }
  const [svg, pdf, , at300] = entries;
  assertSvgArtifact(svg.bytes, 'full-vector');
  // The SVG and the PDF of one download are one drawing.
  await expectPdfOfSvg(page, { svg: Buffer.from(svg.bytes).toString('utf8'), pdf: pdf.bytes, name: 'view of a batch' });
  assertPngArtifact(at300.bytes, await expectedPngSize(page));
  expect(productErrors).toEqual([]);
});
