/**
 * @fileoverview The figure page of the open dataset: its value, its panels'
 * drawings and its actions (`app/actions/definitions/figure.js`).
 *
 * A panel is drawn from its view or its plot once, when it is added or drawn
 * again, and its picture is kept in the page's value (`page.js`). What it is
 * drawn of is kept too while this page of the browser is open and has the
 * room (`drawings`: the view's own snapshot, `figure-export-engine.js`
 * `captureView`; the plot's drawing, `reads/pictures.js` `PlotTarget`), so
 * when its place changes size it is laid out again at it, of the same data
 * and the same look, with its text at its printed size. A drawing let go (a
 * page opened from a session, memory needed elsewhere, a smoke cloud that
 * changed since, which is drawn and not copied) leaves the picture as it was drawn, scaled down where its place is narrower, which the page says;
 * drawn again, a panel shows what it is of as that is now.
 *
 * A change is whole or none: the page's new value is published once every
 * picture it needs is drawn. An undo puts a value back with its pictures and
 * draws nothing.
 *
 * @module app/figure-page
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { PLAIN_QUOTE, categoryDisplayName, listNames, plainSentence, quoteName } from '../actions/targets/names.js';
import { resolveViewName, viewLabelOf, viewNameOf, viewWords } from '../actions/targets/views.js';
import { positionsOf, positionsRefusal } from '../dataset/positions-availability.js';
import { FIGURE_EXPORT_SETTING_RANGES } from '../exports/figure/session-settings.js';
import { FIGURE_PX_PER_INCH, figurePxOfMm, formatMm } from '../exports/figure/figure-size.js';
import { namesLeftOutText } from '../exports/figure/overlay-fidelity.js';
import { plotTargetKind } from '../reads/pictures.js';
import { fieldRef, findField } from '../state/domains/fields.js';
import { viewIdsOf, viewOwner } from '../state/domains/view-list.js';
import { textMeasureIn, wrapWords } from '../../utils/text-measure.js';
import { fieldCategoryCss } from '../utils/category-state.js';
import { downloadBlob, safeFileName } from '../utils/download.js';
import { registerResidentHolder } from '../../data/memory-budget.js';
import { formatCount, formatCountOf, formatPercent } from '../../utils/format-units.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { createOpaqueId } from '../../utils/opaque-id.js';
import { pagePng, pageSvg } from './compose.js';
import { pdfOfFigure } from '../exports/figure/figure-pdf.js';
import { changesSince, dataNow, plotReads, viewReads } from './data-record.js';
import { mappingAsRead } from '../state/domains/mapping.js';
import {
  EMPTY_PAGE, ROUNDING_MM, ROW_HEIGHT_MM, SAME_MM, arranged, drawnFor, nextPanelId, panelNamed, panelsOf, placePage, placesOf, withPanel, withPanels,
} from './page.js';

/**
 * What a panel is drawn of, kept to draw it at another size.
 * `draw` answers null when what it was to draw is gone (a smoke cloud that changed since).
 * @typedef {{bytes: number, draw: (place: {width: number, height: number|null}, signal: AbortSignal|null) => Promise<{svg: Uint8Array, leftOut: string|null, notes: string[]}|null>}} PanelDrawing
 */

/** The height a plot is drawn at in a row that has none, to its width: Plotly's own 3:2. */
const PLOT_HEIGHT = 2 / 3;
/** The least side a picture is drawn at, in millimetres: a figure's own. */
const LEAST_MM = FIGURE_EXPORT_SETTING_RANGES.sideMm[0];

/** The bytes of the typed arrays an object holds, each buffer once. */
function bytesHeld(object) {
  const seen = new Set();
  let bytes = 0;
  const walk = value => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (ArrayBuffer.isView(value)) {
      if (!seen.has(value.buffer)) bytes += value.buffer.byteLength;
      seen.add(value.buffer);
    } else for (const item of Object.values(value)) walk(item);
  };
  walk(object);
  return bytes;
}

/** A picture's printed size in millimetres, as its own root says it. */
function sizeOfSvg(svg) {
  const root = /<svg\b[^>]*\swidth="([\d.]+)mm" height="([\d.]+)mm"/.exec(new TextDecoder().decode(svg.subarray(0, 4096)));
  if (root === null) throw Object.assign(new Error('A panel\'s picture says no size'), { code: 'figure-page-picture' });
  return { width: Number(root[1]), height: Number(root[2]) };
}

const measure = textMeasureIn('');
const wrap = (text, room, fontPx) => wrapWords(text, room, fontPx, measure);

/** What a text panel is called: its first line. */
const titleOfText = text => text.split('\n')[0];

/**
 * @param {{
 *   actions: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   state: any,
 *   viewer: any,
 *   getHistory: () => ({shownShape: (domain: string) => unknown}|null),
 *   getFigureExport: () => ({captureViewPanel: Function}|null),
 *   analysisTarget: () => import('../reads/pictures.js').AnalysisTargetResolver|null,
 *   diagnosticTarget: () => import('../reads/pictures.js').DiagnosticTargetResolver|null,
 *   plotFile: import('../reads/pictures.js').PictureEngine['file'],
 *   datasetName: () => string|null,
 *   onDatasetChange: (listener: () => void) => () => void,
 * }} owners - as `installReadActions` takes them; `datasetName`: what its files are named by
 */
export function createFigurePage({ actions, state, viewer, getHistory, getFigureExport, analysisTarget, diagnosticTarget, plotFile, datasetName, onDatasetChange }) {
  /** @type {import('./page.js').FigurePage} */
  let page = EMPTY_PAGE;
  const listeners = createListenerSet('the figure page');
  /** By a panel's `drawn`, the one used last at the end. @type {Map<string, PanelDrawing>} */
  const drawings = new Map();
  const heldNow = () => [...drawings.values()].reduce((sum, drawing) => sum + drawing.bytes, 0);
  const unregister = registerResidentHolder('positions', {
    label: 'the figure page\'s drawings',
    bytes: heldNow,
    trim: budget => {
      const before = drawings.size;
      for (const id of [...drawings.keys()]) {
        if (heldNow() <= budget) break;
        drawings.delete(id);
      }
      return before === drawings.size ? null : 'what the figure page\'s panels are drawn of';
    },
  });

  function publish(next) {
    page = next;
    listeners.notify();
  }

  function requireCells(purpose) {
    const refusal = positionsRefusal(positionsOf({ cells: state.pointCount > 0, layout: viewer.hasLayout('live') }), purpose);
    if (refusal !== null) throw new ActionRefused(refusal, { code: 'no-positions' });
  }

  function requirePanel(id) {
    const panel = panelNamed(page, id);
    if (panel === undefined) {
      const ids = panelsOf(page).map(each => each.id);
      throw new ActionRefused(ids.length === 0 ? 'The figure page has no panels.' : `The figure page has no panel ${quoteName(id)}; it has ${listNames(ids)}.`, { code: 'no-such-figure-panel' });
    }
    return panel;
  }

  // The mapping with how its matrices are read, so somebody saying of a matrix what it was read as is no change of a panel's data.
  const shapeOf = history => (/** @type {string} */ domain) => (domain === 'mapping' ? mappingAsRead(state, history.shownShape(domain)) : history.shownShape(domain));

  /** What a source reads of the data now, with its hashes; nulls where no history says them. */
  async function recordOf(readsOf) {
    const history = getHistory();
    if (history === null) return { reads: null, data: null };
    const shape = shapeOf(history);
    const reads = readsOf(shape);
    return { reads, data: await dataNow(reads, shape, legendNow) };
  }

  /** The colors of the view called `view`, or of the one in focus once that is closed. @type {import('./data-record.js').LegendColors} */
  function legendNow(ref, view) {
    const id = viewIdsOf(viewer).find(each => viewNameOf(viewer, each) === view) ?? state.getActiveViewId();
    const field = findField(viewOwner(state, id), ref)?.field;
    return Array.isArray(field?.categories) ? field.categories.map((_, at) => fieldCategoryCss(field, at)) : null;
  }

  /** Categories of fields a plot draws in the colors of their legends, which are those of the view in focus, by reference and place. */
  function colorsRead(colors) {
    const view = viewNameOf(viewer, state.getActiveViewId());
    return colors.flatMap(({ field: called, names }) => {
      const field = state.obsData.fields.find(({ key, _isDeleted }) => key === called && _isDeleted !== true);
      return field === undefined ? [] : [{ field: fieldRef(field, 'obs'), view, categories: field.categories.flatMap((category, at) => (names.includes(categoryDisplayName(category)) ? [at] : [])) }];
    });
  }

  /** A view as a panel's source: its snapshot now. */
  async function viewSource(name, signal) {
    requireCells('add a view to the figure page');
    const figureExport = getFigureExport();
    if (figureExport === null || typeof figureExport.captureViewPanel !== 'function') {
      throw new ActionRefused('The figure export is not available on this page.', { code: 'figure-export-not-on-page' });
    }
    const viewId = name === undefined ? state.getActiveViewId() : resolveViewName(viewer, name);
    const label = viewLabelOf(viewer, viewId);
    const colored = state.getFieldForView(viewId)?.key ?? null;
    let captured = await figureExport.captureViewPanel({ viewId, signal });
    // Read in the turn of the page the view was copied in.
    const record = await recordOf(shape => viewReads(viewIdsOf(viewer).indexOf(viewId), shape, { ...captured, name: viewNameOf(viewer, viewId) }));
    let drawn = false;
    return {
      of: { kind: 'view', view: viewNameOf(viewer, viewId), name: label },
      title: label ?? colored ?? viewNameOf(viewer, viewId),
      ...record,
      drawing: {
        bytes: bytesHeld(captured.held),
        draw: async ({ width, height }, stop) => {
          const size = { width: figurePxOfMm(width), height: height === null ? null : figurePxOfMm(height), signal: stop };
          let made = await captured.draw(size);
          // A cloud that changed before it was drawn once is the view's of now.
          while (made === null && !drawn) {
            captured = await figureExport.captureViewPanel({ viewId, signal: stop });
            made = await captured.draw(size);
          }
          if (made === null) return null;
          drawn = true;
          const { blob, legendMovedBelow, namesLeftOut, cells } = made;
          return {
            svg: new Uint8Array(await blob.arrayBuffer()),
            leftOut: namesLeftOut === 0 ? null : namesLeftOutText(namesLeftOut),
            notes: [
              ...(legendMovedBelow ? ['Its legend stands below the plot, where it has more room.'] : []),
              ...(cells === null || cells.outside === 0 ? [] : [`The frame of Figure export leaves out ${formatCount(cells.outside)} of its ${formatCountOf(cells.drawn, 'cell')}.`]),
            ],
          };
        },
      },
    };
  }

  /** A plot as a panel's source: an analysis's or a diagnostic's drawing now. */
  async function plotSource(params, type, { signal, meta }) {
    const kind = plotTargetKind(params, type);
    const owner = kind === 'analysis' ? analysisTarget() : diagnosticTarget();
    if (owner === null) {
      if (kind === 'analysis') throw new ActionRefused('The analyses are not loaded on this page yet.', { code: 'analyses-not-loaded', type });
      throw new ActionRefused('Compute is not on this page.', { code: 'compute-not-on-page', type });
    }
    const named = Object.fromEntries(['analysis', 'in', 'result', 'diagnostic', 'pick'].filter(key => params[key] !== undefined).map(key => [key, params[key]]));
    const target = await /** @type {any} */ (owner)(named, { size: { width: 800, height: 600 }, meta, type });
    if ((target.changes ?? []).length > 0) {
      throw new ActionRefused(`The result of ${target.title} is out of date: ${target.changes.join(' ')} ${target.again} to add it.`, { code: 'analysis-result-stale', type });
    }
    const read = await target.drawing(signal);
    const of = { ...target.of, ...(read.of ?? {}) };
    return {
      of: of.kind === 'analysis'
        ? { kind: 'analysis', analysis: of.analysis, in: of.in }
        : { kind: 'diagnostic', result: of.result, diagnostic: of.diagnostic, pick: of.pick },
      title: kind === 'analysis' ? target.title : of.label,
      ...await recordOf(shape => plotReads(of, shape, colorsRead(target.colors))),
      drawing: {
        bytes: bytesHeld(read.drawing),
        draw: async ({ width, height }, stop) => {
          const file = await plotFile(read.drawing, {
            format: 'svg', size: { width, height: height ?? width * PLOT_HEIGHT, dpi: 300 }, title: target.title, otherVersion: target.otherVersion, signal: stop,
          });
          return { svg: new Uint8Array(await file.image.arrayBuffer()), leftOut: file.note === null ? null : `${file.note}.`, notes: target.notes };
        },
      },
    };
  }

  /** A panel with its source as that is now (a view's: `view`, or its own), not drawn yet. */
  async function takenAgain(panel, view, type, ctx) {
    const { of } = panel;
    const source = of.kind === 'view' ? await viewSource(view ?? of.view, ctx.signal)
      : await plotSource(of.kind === 'analysis' ? { analysis: of.analysis, in: of.in } : { result: of.result, diagnostic: of.diagnostic, pick: of.pick }, type, ctx);
    return { ...panel, of: source.of, title: source.title, picture: null, drawn: keep(source.drawing), reads: source.reads, data: source.data };
  }

  /** Keep what a panel is drawn of; answers the name its panel holds it by. */
  function keep(drawing) {
    const id = createOpaqueId();
    drawings.set(id, drawing);
    return id;
  }

  /**
   * `next` with every picture drawn for its place: each panel new, or in a
   * place of another size, whose drawing is held.
   */
  async function drawnAll(next, type, signal) {
    const places = placesOf(next);
    for (const [id, place] of places) {
      if (place.width < LEAST_MM - SAME_MM) {
        throw new ActionRefused(`Panel ${quoteName(id)} would be ${formatMm(place.width)} mm wide, and a picture needs ${LEAST_MM} mm: give its row fewer panels, it a larger share, or the page more width.`, { code: 'figure-panel-too-narrow', type });
      }
    }
    /** @type {Map<string, import('./page.js').PanelPicture>} */
    const pictures = new Map();
    for (const panel of panelsOf(next)) {
      const place = places.get(panel.id);
      const drawing = panel.drawn === null ? undefined : drawings.get(panel.drawn);
      if (place === undefined || drawing === undefined || (panel.picture !== null && drawnFor(panel.picture, place))) continue;
      const made = await drawing.draw(place, signal);
      signal?.throwIfAborted();
      if (made === null) {
        // Let go: the panel keeps the picture it has.
        drawings.delete(/** @type {string} */ (panel.drawn));
        continue;
      }
      const { svg, leftOut, notes } = made;
      pictures.set(panel.id, { svg, ...sizeOfSvg(svg), asked: place, leftOut, notes });
      // Used last.
      drawings.delete(/** @type {string} */ (panel.drawn));
      drawings.set(/** @type {string} */ (panel.drawn), drawing);
    }
    return pictures.size === 0 ? next : withPanels(next, panel => (pictures.has(panel.id) ? { ...panel, picture: /** @type {any} */ (pictures.get(panel.id)) } : panel));
  }

  const placedNow = () => placePage(page, { wrap });

  /** Why the picture of a panel of `of` is not simply its own at its place's size, in sentences. */
  function notesOf(of, panel, placed) {
    if (panel.picture === null) return [];
    const place = placesOf(of).get(panel.id);
    const { picture } = panel;
    const size = `${formatMm(picture.width)} × ${formatMm(picture.height)} mm`;
    return [
      ...(picture.leftOut === null ? [] : [picture.leftOut]),
      ...picture.notes,
      ...(drawnFor(picture, place)
        ? (placed.scale < 1 ? [`It needs ${size} for its names, so it is scaled to ${formatPercent(placed.scale * 100)} of that and its text is smaller.`] : [])
        : [`It was drawn as ${size} and stands ${placed.scale < 1 ? `scaled to ${formatPercent(placed.scale * 100)}` : 'as it was'}: draw it again to fill its place, as what it is of is now.`]),
      ...(picture.height > (place.height ?? Infinity) + ROUNDING_MM && placed.scale === 1 ? [`It is higher than the ${formatMm(place.height)} mm of its row, which grew to it.`] : []),
    ];
  }

  /** The page as an agent and the window read it: as it is when asked, though it may change while its data are compared. */
  async function described() {
    const asked = page;
    const placed = placedNow();
    const history = getHistory();
    const rows = [];
    for (const [at, row] of asked.rows.entries()) {
      const panels = [];
      for (const [place, panel] of row.panels.entries()) {
        const stands = placed.rows[at].panels[place];
        panels.push({
          panel: panel.id, letter: stands.letter, title: panel.title, of: panel.of, share: panel.share, text: panel.text,
          width: Number(stands.width.toFixed(1)), height: Number(stands.height.toFixed(1)),
          out_of_date: history === null || panel.reads === null || panel.data === null ? [] : changesSince(panel.data, await dataNow(panel.reads, shapeOf(history), legendNow)),
          notes: notesOf(asked, panel, stands),
        });
      }
      rows.push({ height: row.height, panels });
    }
    return { width: asked.width, height: Number(placed.height.toFixed(1)), letters: asked.letters, rows };
  }

  /** What a change of a panel answers. */
  function outcomeOf(id) {
    const placed = placedNow();
    const at = placed.rows.findIndex(row => row.panels.some(each => each.id === id));
    const stands = placed.rows[at].panels.find(each => each.id === id);
    const panel = panelNamed(page, id);
    return {
      panel: id, letter: stands.letter, title: panel.title, row: at + 1, width: Number(stands.width.toFixed(1)), height: Number(stands.height.toFixed(1)),
      page: { width: page.width, height: Number(placed.height.toFixed(1)) }, notes: notesOf(page, panel, stands),
    };
  }

  function requireSome(type) {
    if (page.rows.length === 0) throw new ActionRefused('The figure page is empty: add a panel first (figure_panel_add).', { code: 'figure-page-empty', type });
  }

  /** What the page's files are called. */
  const fileTitle = () => `${datasetName() ?? 'Cellucid'} figure`;

  /** The page as a file. @param {{format: 'svg'|'pdf'|'png', dpi: number, signal: AbortSignal|null}} how */
  async function fileOf({ format, dpi, signal }) {
    const placed = placedNow();
    const title = fileTitle();
    const svg = pageSvg(page, placed, { title });
    const blob = format === 'png' ? await pagePng(svg, placed, { dpi, title, signal })
      : format === 'pdf' ? (await pdfOfFigure(svg, { signal })).file : new Blob([svg], { type: 'image/svg+xml' });
    return { blob, title, width: placed.width, height: placed.height };
  }

  const SOURCES = Object.freeze(['view', 'analysis', 'result', 'text']);

  const handlers = {
    'figure.panel.add': async (params, ctx) => {
      const type = 'figure.panel.add';
      const { signal, stepWith } = ctx;
      const named = SOURCES.filter(key => params[key] !== undefined);
      if (named.length > 1) {
        throw new ActionRefused(`A panel is of one thing: give ${named.slice(0, -1).join(', ')} or ${named.at(-1)}.`, { code: 'figure-panel-one-source', type });
      }
      if (params.panel !== undefined && panelNamed(page, params.panel) !== undefined) {
        throw new ActionRefused(`The figure page has a panel ${quoteName(params.panel)} already; draw it again with figure_panel_set, or give this one another name.`, { code: 'figure-panel-taken', type });
      }
      if (params.row !== undefined && params.row > page.rows.length + 1) {
        throw new ActionRefused(`The figure page has ${page.rows.length === 0 ? 'no rows' : formatCountOf(page.rows.length, 'row')}: a new one is row ${page.rows.length + 1}.`, { code: 'no-such-figure-row', type });
      }
      const source = named[0] === 'text'
        ? { of: { kind: 'text' }, title: titleOfText(params.text), reads: null, data: null, drawing: null }
        : named[0] === 'analysis' || named[0] === 'result' ? await plotSource(params, type, ctx) : await viewSource(params.view, signal);
      const id = params.panel ?? nextPanelId(page);
      // The step says the panel's name: the steps after it name it so, whichever step before it goes.
      if (params.panel === undefined) stepWith({ ...params, panel: id });
      const row = params.row === undefined ? null : params.row - 1;
      const height = params.height !== undefined ? params.height : source.drawing === null ? null : ROW_HEIGHT_MM;
      const added = withPanel(page, {
        id, share: params.share ?? 1, of: source.of, title: source.title, text: params.text ?? null, picture: null,
        drawn: source.drawing === null ? null : keep(source.drawing), reads: source.reads, data: source.data,
      }, { row, height });
      const next = params.height === undefined || row === null ? added : { ...added, rows: added.rows.map((each, at) => (at === row ? { ...each, height } : each)) };
      publish(await drawnAll(next, type, signal));
      return outcomeOf(id);
    },

    'figure.panel.set': async (params, ctx) => {
      const type = 'figure.panel.set';
      const panel = requirePanel(params.panel);
      if (params.text !== undefined && panel.of.kind !== 'text') {
        throw new ActionRefused(`Panel ${quoteName(panel.id)} is a picture: only a text panel has a text.`, { code: 'figure-panel-no-text', type });
      }
      if ((params.draw === true || params.view !== undefined) && panel.of.kind === 'text') {
        throw new ActionRefused(`Panel ${quoteName(panel.id)} is a text, which nothing draws.`, { code: 'figure-panel-not-drawn', type });
      }
      if (params.view !== undefined && panel.of.kind !== 'view') {
        throw new ActionRefused(`Panel ${quoteName(panel.id)} is not of a view.`, { code: 'figure-panel-not-a-view', type });
      }
      let changed = {
        ...panel,
        ...(params.share === undefined ? {} : { share: params.share }),
        ...(params.text === undefined ? {} : { text: params.text, title: titleOfText(params.text) }),
      };
      if (params.draw === true || params.view !== undefined) changed = await takenAgain(changed, params.view, type, ctx);
      publish(await drawnAll(withPanels(page, each => (each.id === panel.id ? changed : each)), type, ctx.signal));
      return outcomeOf(panel.id);
    },

    'figure.panel.remove': async (params, { signal }) => {
      const panel = requirePanel(params.panel);
      publish(await drawnAll(withPanels(page, each => (each.id === panel.id ? null : each)), 'figure.panel.remove', signal));
      return { panel: panel.id, title: panel.title, panels: panelsOf(page).length };
    },

    'figure.page.set': async (params, ctx) => {
      const type = 'figure.page.set';
      let next = { ...page, ...(params.width === undefined ? {} : { width: params.width }), ...(params.letters === undefined ? {} : { letters: params.letters }) };
      if (params.rows !== undefined) {
        const ids = panelsOf(page).map(panel => panel.id);
        const named = params.rows.flat();
        const missing = ids.filter(id => !named.includes(id));
        const unknown = named.filter(id => !ids.includes(id));
        const twice = named.filter((id, at) => named.indexOf(id) !== at);
        if (missing.length + unknown.length + twice.length > 0) {
          throw new ActionRefused([
            'The rows name every panel once',
            missing.length === 0 ? null : `${listNames(missing)} ${missing.length === 1 ? 'is' : 'are'} not named (figure_panel_remove takes a panel off)`,
            unknown.length === 0 ? null : `there is no panel ${listNames([...new Set(unknown)])}`,
            twice.length === 0 ? null : `${listNames([...new Set(twice)])} ${twice.length === 1 ? 'is' : 'are'} named twice`,
          ].filter(Boolean).join('; ').concat('.'), { code: 'figure-page-rows', type });
        }
        next = arranged(next, params.rows);
      }
      if (params.heights !== undefined) {
        if (params.heights.length !== next.rows.length) {
          throw new ActionRefused(`Give the page's ${formatCountOf(next.rows.length, 'row')} a height each (null: as high as what it holds), not ${params.heights.length}.`, { code: 'figure-page-heights', type });
        }
        next = { ...next, rows: next.rows.map((row, at) => ({ ...row, height: params.heights[at] })) };
      }
      if (params.shares !== undefined) {
        const counts = next.rows.map(row => row.panels.length);
        if (params.shares.length !== counts.length || params.shares.some((shares, at) => shares.length !== counts[at])) {
          throw new ActionRefused(`Give a share for each panel of each row: the page's rows have ${listNames(counts.map(String))} panels.`, { code: 'figure-page-shares', type });
        }
        next = { ...next, rows: next.rows.map((row, at) => ({ ...row, panels: row.panels.map((panel, place) => ({ ...panel, share: params.shares[at][place] })) })) };
      }
      /** Drawn again, and why each of the others could not be. */
      const again = new Map();
      const left = [];
      const refusals = [];
      if (params.draw === true) {
        for (const { panel, letter, title, out_of_date: changes } of (await described()).rows.flatMap(row => row.panels)) {
          if (changes.length === 0) continue;
          try {
            again.set(panel, await takenAgain(/** @type {import('./page.js').FigurePanel} */ (panelNamed(next, panel)), undefined, type, ctx));
          } catch (error) {
            if (!(error instanceof ActionRefused)) throw error;
            left.push({ panel, letter, title, why: plainSentence(error.message) });
            refusals.push(`${quoteName(title)}: ${error.message}`);
          }
        }
        if (again.size === 0 && left.length > 0) throw new ActionRefused(refusals.join(' '), { code: 'figure-page-not-drawn', type });
        next = withPanels(next, panel => again.get(panel.id) ?? panel);
      }
      publish(await drawnAll(next, type, ctx.signal));
      return {
        width: page.width, height: Number(placedNow().height.toFixed(1)), rows: page.rows.map(row => row.panels.map(panel => panel.id)),
        ...(params.draw === true ? { drawn: [...again.keys()], left } : {}),
      };
    },

    'figure.page.get': () => described(),

    'figure.page.export': async (params, { signal, saveFile }) => {
      requireSome('figure.page.export');
      const { blob, title, width, height } = await fileOf({ format: params.format, dpi: params.dpi, signal });
      const file = `${safeFileName(title)}.${params.format}`;
      if (saveFile === null) downloadBlob(blob, file, { signal });
      else saveFile(blob, file);
      return { file, bytes: blob.size, format: params.format, width: Number(width.toFixed(1)), height: Number(height.toFixed(1)), panels: panelsOf(page).length };
    },
  };

  const removers = Object.entries(handlers).map(([type, handler]) => actions.provide(type, /** @type {any} */ (handler)));
  // Another dataset's page starts empty; what was drawn of this one is let go.
  removers.push(onDatasetChange(() => {
    drawings.clear();
    if (page !== EMPTY_PAGE) publish(EMPTY_PAGE);
  }));

  return {
    /** The page's value (the `figure` state domain). */
    value: () => page,
    /** Put a value back, with its pictures. @param {import('./page.js').FigurePage} value */
    restore(value) { if (value !== page) publish(value); },
    described,
    placed: placedNow,
    /** The views a panel can be of, as the Compare views list has them. @returns {Array<{view: string, words: string}>} */
    views: () => viewIdsOf(viewer).map(id => ({ view: viewNameOf(viewer, id), words: viewWords(viewNameOf(viewer, id), viewLabelOf(viewer, id)) })),
    subscribe: listener => listeners.add(listener),
    /**
     * The page as a PNG inside a box of pixels (`view.picture` with source `page`).
     * @param {{width: number, height: number, signal: AbortSignal|null}} box
     */
    async picture({ width, height, signal }) {
      requireSome('view.picture');
      const placed = placedNow();
      const perMm = FIGURE_PX_PER_INCH / 25.4;
      const dpi = FIGURE_PX_PER_INCH * Math.min(width / (placed.width * perMm), height / (placed.height * perMm));
      const { blob } = await fileOf({ format: 'png', dpi, signal });
      const { rows } = await described();
      return {
        blob,
        notes: [
          `The figure page, ${formatMm(placed.width)} × ${formatMm(placed.height)} mm as printed, with ${panelsOf(page).length === 1 ? '1 panel' : `${panelsOf(page).length} panels`}.`,
          ...rows.flatMap(row => row.panels).flatMap(panel => [
            ...(panel.out_of_date.length === 0 ? [] : [`Out of date: ${panel.out_of_date.join('; ')}.`]), ...panel.notes,
          ].map(note => `${panel.letter ?? panel.panel} (${viewWords(panel.title, null, PLAIN_QUOTE)}): ${note}`)),
        ],
      };
    },
    destroy() {
      for (const remove of removers.splice(0)) remove();
      unregister();
      drawings.clear();
    },
  };
}
