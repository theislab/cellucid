/**
 * @fileoverview The views read (`views.state`) and the picture of a view
 * (`view.picture`, `app/actions/definitions/reads.js`).
 *
 * The picture is the figure export's: the same snapshot and renderer as a
 * PNG download (`figure-export-engine.js` `renderFigure`), returned to the
 * caller instead of downloaded. The size asked for is the box the plot fits
 * in, as in the export (96 dpi: one figure pixel per CSS pixel): the plot
 * keeps the view's shape inside it, as framed on screen; the picture adds
 * its margins and the legend around it, and says its own size and the
 * plot's. What the figure cannot draw of the view is said in `notes`, the
 * warnings a download would ask the person about; what it draws of an
 * overlay is said there too (the vector field as arrows, the PAGA graph and
 * the connectivity edges, from the figure's own record of each panel). A
 * picture with `source: 'screen'` is the view's pane as the screen shows it
 * (the vector field's moving flow and the names drawn on the plot included,
 * the cells Level of detail leaves out counted in `notes`), so an agent
 * tuning an overlay sees what the person sees. A camera path's
 * caption on screen while the path plays is drawn on the screen's
 * picture as the person sees it, and named in every picture's notes. Every
 * picture of one view's plot is numbered (`picture`), and a box drawn on it
 * holds the cells it showed there (`picture-boxes.js`, `highlight.box`).
 *
 * @module app/reads/views
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { buildOverlayFidelityWarnings, edgesDrawnText, namesLeftOutText, pagaDrawnText } from '../exports/figure/overlay-fidelity.js';
import {
  buildViewerBackgroundFidelityWarnings,
  readActiveReferenceGridAppearance,
} from '../exports/figure/viewer-background.js';
import { kindWord } from '../actions/targets/fields.js';
import { formatCount, formatCountOf, formatPercent } from '../../utils/format-units.js';
import { openViewIds, resolveViewName, viewLabelOf, viewNameOf } from '../actions/targets/views.js';
import { CENTROID_LABEL_PX } from '../../rendering/centroid-labels.js';
import { LABEL_LINE_WIDTH } from '../../utils/label-places.js';
import { runAfterNextFrame } from '../../rendering/frame-phases.js';
import { pageDrawsFrames, yieldToFrame } from '../../utils/next-frame.js';
import { prefersReducedMotion } from '../../utils/reduced-motion.js';
import { pngSidesOf } from '../exports/figure/png-metadata.js';
import { devicePxOf, figureSizeText, formatMm, mmOfFigurePx } from '../exports/figure/figure-size.js';
import { applyColorblindSimulationToImageData } from '../exports/figure/colorblindness.js';
import { base64OfBytes } from '../../utils/byte-text.js';
import { highlightedCellsDrawn } from '../../rendering/highlighted-cells.js';
import { NO_DATASET_OPEN } from '../../words/no-dataset.js';
import { positionsOf, positionsRefusal } from '../dataset/positions-availability.js';
import { takeViewsWhole, viewsChangesBegun, viewsSteady } from '../state/managers/views-change.js';
import { figurePictureFrame } from './picture-boxes.js';
import { ContractError } from '../../utils/errors.js';

/** The title a person reads on a view's chip: the live view's label or a kept view's. */
function viewTitleOf(viewer, viewId) {
  if (viewId === 'live') return viewer.getLiveViewLabel();
  return viewer.getSnapshotViews().find(view => view.id === viewId)?.label ?? String(viewId);
}

/**
 * The camera path's caption drawn on a picture of the screen as the screen
 * shows it (`.cinematic-caption`): a compact dark label, low and centred.
 */
function drawCaption(context, caption, width, height) {
  const size = Math.max(11, Math.round(height * 0.035));
  context.font = `600 ${size}px Arial, Helvetica, sans-serif`;
  const textWidth = Math.min(context.measureText(caption).width, width * 0.8);
  const padX = size * 0.9;
  const padY = size * 0.45;
  const boxWidth = textWidth + padX * 2;
  const boxHeight = size + padY * 2;
  const x = (width - boxWidth) / 2;
  const y = height - boxHeight - Math.round(height * 0.07);
  // As `.cinematic-caption` draws it: black at --opacity-60, white text.
  context.fillStyle = 'rgba(0, 0, 0, 0.6)';
  context.fillRect(x, y, boxWidth, boxHeight);
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(caption, width / 2, y + boxHeight / 2, width * 0.8);
}

/**
 * The categories' names drawn on a picture of the screen where the screen
 * shows them (`.centroid-label`, page elements above the canvas), in the
 * label layer's own font and ink; a small picture keeps them readable.
 */
function drawNames(context, names, { layer, scale }) {
  const { fontFamily, fontSize, color } = layer.ownerDocument.defaultView.getComputedStyle(layer);
  const halo = layer.ownerDocument.defaultView.getComputedStyle(layer.firstElementChild).webkitTextStrokeColor;
  const size = Math.max(9, Number.parseFloat(fontSize) * scale);
  context.font = `${size}px ${fontFamily}`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.fillStyle = color;
  // Their lines first, under every name, in the halo and the ink of the names.
  context.beginPath();
  for (const { line } of names) {
    if (line === null) continue;
    context.moveTo(line.from.x, line.from.y);
    context.lineTo(line.to.x, line.to.y);
  }
  for (const [ink, width] of [[halo, size * (LABEL_LINE_WIDTH + 0.28)], [color, size * LABEL_LINE_WIDTH]]) {
    context.strokeStyle = ink;
    context.lineWidth = width;
    context.stroke();
  }
  context.strokeStyle = halo;
  context.lineWidth = size * 0.28;
  for (const { text, x, y } of names) {
    context.strokeText(text, x, y);
    context.fillText(text, x, y);
  }
}

/**
 * What a figure says it draws of the overlays, from its own record of its
 * panels (its provenance): the vector field once for each field a panel
 * draws (only a panel of an embedding the field is bound to draws it), and
 * the PAGA graph for each panel that draws it; and how many names over groups
 * it has no room for.
 */
function overlayNotes({ metadata, namesLeftOut = 0 }) {
  const views = metadata?.views ?? [];
  const fields = [...new Set(views.map(view => view.vectorField ?? null).filter(field => field !== null))];
  return [
    ...fields.map(field => `The vector field ${field} is drawn as arrows on a grid (the mean of nearby cells' vectors, a still picture of the flow); source "screen" shows its moving particles.`),
    ...views.filter(view => (view.paga ?? null) !== null).map(view => pagaDrawnText(view.paga)),
    ...(namesLeftOut === 0 ? [] : [namesLeftOutText(namesLeftOut)]),
    ...views.filter(view => (view.edges ?? null) !== null).map(view => `The connectivity edges are drawn: ${edgesDrawnText(view.edges)}.`),
  ];
}

/** One figure pixel per CSS pixel: the PNG is exactly `width × height`. */
const PICTURE_DPI = 96;

/**
 * @param {{
 *   state: object,
 *   viewer: object,
 *   documentRef: Document,
 *   getFigureExport: () => ({renderFigure: Function}|null),
 *   getFigurePage: () => ({picture: (box: {width: number, height: number, signal: AbortSignal|null}) => Promise<{blob: Blob, notes: string[]}>}|null),
 *   shownCaption: () => (string|null),
 *   boxes: ReturnType<typeof import('./picture-boxes.js').createPictureBoxes>,
 * }} owners - `shownCaption`: the camera path's caption on screen now, or
 *   null; the camera path's interface draws it and says what it shows, so a
 *   read below the interface never reaches into its overlay. `boxes`: where
 *   each picture's frame is remembered for a box drawn on it.
 */
export function createViewReads({ state, viewer, documentRef, getFigureExport, getFigurePage, shownCaption, boxes }) {
  if (typeof shownCaption !== 'function') throw new ContractError('view-reads-caption', 'The view reads need the caption on screen (shownCaption).');
  if (typeof boxes?.remember !== 'function') throw new ContractError('view-reads-boxes', 'The view reads need where a picture\'s frame is kept (boxes).');
  function sourceOfActiveField(viewId) {
    if (viewId === state.getActiveViewId()) return state.activeFieldSource ?? null;
    return state.viewContexts?.get(String(viewId))?.activeFieldSource ?? null;
  }

  /** How many views stand beside each other on the screen: one, unless a grid shows several and is wide enough. */
  const columnsShown = () => viewer.getRestingLayout?.()?.cols ?? 1;

  function viewsState() {
    if (!(state.pointCount > 0)) throw new ActionRefused(NO_DATASET_OPEN, { code: 'no-dataset-open' });
    const activeId = state.getActiveViewId();
    const layout = viewer.getViewLayout();
    const views = openViewIds(viewer).map(id => {
      const field = state.getFieldForView(id);
      const source = sourceOfActiveField(id);
      const embedding = state.describeViewEmbedding?.(id) ?? null;
      const tissue = state.getViewTissue?.(id) ?? null;
      const filters = state.getFilterSummaryForView(id).filter(line => line !== 'No filters active');
      const counted = state.getFilteredCountForView(id);
      let camera = null;
      try {
        camera = viewer.getViewCameraState(id);
      } catch {
        camera = null;
      }
      return {
        name: viewNameOf(viewer, id),
        label: viewLabelOf(viewer, id),
        title: viewTitleOf(viewer, id),
        live: id === 'live',
        active: id === activeId,
        representation: embedding === null ? null : { name: embedding.name, dimension: embedding.dimension },
        // A section of tissue: which way its y grows, and the micrometers of a unit where that is known.
        ...(tissue === null ? {} : { tissue }),
        colored_by: field === null || source === null ? null : { source, key: field.key, kind: kindWord(field.kind) },
        filters,
        cells_shown: counted.shown,
        cells_open: counted.total,
        camera,
      };
    });
    const pages = state.getHighlightPages();
    const activePage = state.getActivePage?.() ?? null;
    return {
      active: viewNameOf(viewer, activeId),
      layout: layout.mode,
      columns: columnsShown(),
      cameras_locked: viewer.getCamerasLocked(),
      views,
      reduced_motion: prefersReducedMotion(),
      highlights: {
        active_page: activePage?.name ?? null,
        pages: pages.map(page => ({
          name: page.name,
          cells: state.getHighlightedCellCountForPage(page.id),
          groups: page.highlightedGroups.map(group => ({
            name: String(group.label ?? group.id),
            cells: group.cellCount ?? group.cellIndices?.length ?? 0,
            enabled: group.enabled !== false,
          })),
        })),
      },
    };
  }

  /**
   * What a picture of `viewIds` draws over the coloring: the cells of the
   * highlight page shown, in the highlight's color. A picture says so, so a color
   * there is not read as the coloring's (a highlight's bright patches over a
   * gene's color scale would be taken for high expression), and how many of
   * them each view draws: the cells a filter hides, or that a map computed on
   * some of the cells gives no place, are highlighted and nowhere in it. Only
   * the screen (`screen`) leaves cells out by its level of detail.
   */
  function highlightNotes(viewIds, { screen = false } = {}) {
    if (viewer.getPresentedSmoke() !== null) {
      return ['The cells are drawn as a volumetric smoke cloud, a density of the visible cells in their colors: highlighted cells are not marked in it.'];
    }
    const page = state.getActivePage?.() ?? null;
    if (page === null || viewIds.length === 0) return [];
    const cells = state.getHighlightedCellCountForPage(page.id);
    if (!(cells > 0)) return [];
    const views = viewIds.map(viewId => ({
      name: viewNameOf(viewer, viewId),
      ...viewer.withBorrowedViewData(viewId, ({ positions, dimensionLevel, transparency, lodMembership }) => highlightedCellsDrawn({
        highlightArray: state.highlightArray, transparency, positions, dimension: dimensionLevel, lodMembership: screen ? lodMembership : null,
      })),
    }));
    const onPage = `highlighted on page "${page.name}"`;
    const meaning = 'over the coloring in the highlight\'s color: their color there is the highlight\'s, not the coloring\'s.';
    if (views.every(({ drawn }) => drawn === cells)) {
      return [`The ${formatCountOf(cells, 'cell')} ${onPage} ${cells === 1 ? 'is' : 'are'} drawn ${meaning}`];
    }
    const said = views.map(({ name, drawn, unplaced, hidden }) => {
      const detail = cells - drawn - unplaced - hidden;
      const why = [
        ...(unplaced > 0 ? [`${formatCount(unplaced)} ${unplaced === 1 ? 'has' : 'have'} no place in its embedding`] : []),
        ...(hidden > 0 ? [`${formatCount(hidden)} ${hidden === 1 ? 'is' : 'are'} hidden by its filters`] : []),
        ...(detail > 0 ? [`${formatCount(detail)} ${detail === 1 ? 'is' : 'are'} left out by its level of detail`] : []),
      ];
      return `${name} draws ${drawn === 0 ? 'none' : drawn === cells ? 'all' : formatCount(drawn)}${why.length === 0 ? '' : ` (${why.join(', ')})`}`;
    });
    return [`Of the ${formatCountOf(cells, 'cell')} ${onPage}, ${said.join('; ')}${views.some(({ drawn }) => drawn > 0) ? `, ${meaning}` : '.'}`];
  }

  /**
   * That Level of detail leaves cells of `viewId` off the screen: a figure
   * draws every cell, so only a picture of the screen says it.
   */
  function detailNotes(viewId) {
    const level = viewer.getPresentedViewState(viewId).lodMembership;
    if (level === null) return [];
    return [`Level of detail is on: the screen draws ${formatCount(level.admittedCount)} of the ${formatCountOf(level.pointCount, 'cell')}. A figure (source "figure") draws every cell.`];
  }

  /**
   * The view's pane as the screen shows it now (`source: 'screen'`): the
   * viewer's canvas (its drawing buffer is kept between frames,
   * `rendering/viewer.js`) cut to the part of the pane not under the
   * sidebar, after the next frame, fitted into width × height; once every
   * view is whole (`state/managers/views-change.js`). What the
   * figure draws otherwise (the vector field's moving flow) is here as
   * drawn, caught at that instant.
   */
  async function screenPicture(viewId, width, height, signal) {
    const paneNow = () => {
      const layout = viewer.getPresentedLayout?.() ?? null;
      const pane = layout?.panes?.find(each => each.viewId === viewId) ?? null;
      if (pane !== null) return pane;
      throw new ActionRefused(
        `${viewNameOf(viewer, viewId)} is not on the screen now (the layout shows ${(layout?.panes ?? []).map(each => viewNameOf(viewer, each.viewId)).join(', ') || 'no view'}); show it first (view_focus, or the grid layout), or take its picture with source "figure".`,
        { code: 'view-not-on-screen' },
      );
    };
    paneNow();
    const canvas = documentRef.getElementById('glcanvas');
    if (canvas === null || !(canvas.getBoundingClientRect().width > 0) || !(canvas.width > 0)) {
      throw new ActionRefused('The viewer draws nothing on screen now; take the picture with source "figure".', { code: 'viewer-draws-nothing' });
    }
    // The page draws no frame while it is hidden or out of sight, so there is no picture of the screen to wait for.
    const nextFrame = async () => {
      let drawn = false;
      const framed = new Promise(resolve => { runAfterNextFrame(() => { drawn = true; resolve(undefined); }); });
      while (!drawn) {
        if (!pageDrawsFrames()) {
          throw new ActionRefused(
            'The viewer is out of sight now (its tab is behind another, or a notebook is scrolled past it), so the browser draws nothing of it. Take the picture with source "figure", which needs no screen.',
            { code: 'viewer-draws-nothing' },
          );
        }
        await Promise.race([framed, yieldToFrame()]);
      }
      signal?.throwIfAborted?.();
    };
    // A frame drawn into a target the GPU refused is blank. The viewer finds that out in a later frame
    // (its deferred checks) and draws again: the picture is of the frame after they are read.
    const unchecked = () => viewer.getFrameScheduleState().deferredWebGLChecks.labels.length > 0;
    let begun;
    do {
      begun = await takeViewsWhole(viewsChangesBegun, signal);
      await nextFrame();
      // A backdrop or a vector field just chosen is on screen once the frames that bring it are drawn.
      while (viewer.getArrivingIn(viewId) !== null) await nextFrame();
      if (unchecked()) {
        while (unchecked()) await nextFrame();
        await nextFrame();
      }
      // What the views show changed under it: the frame is of neither state, or of the one before.
    } while (viewsSteady() !== null || viewsChangesBegun() !== begun);
    // The frame the canvas holds now: its projection and the cells it drew, for a box drawn on the picture.
    // The picture is the pane's part on screen: in the pane's CSS pixels, the rectangle its projection maps onto.
    const pane = paneNow();
    const bounds = canvas.getBoundingClientRect();
    const presented = viewer.getPresentedViewState(viewId);
    const picture = viewer.withBorrowedViewData(viewId, ({ geometryGeneration, dimensionLevel, transparency }) => boxes.remember({
      viewId,
      plot: { x: 0, y: 0, width: 1, height: 1 },
      source: {
        viewportWidth: pane.cssWidth, viewportHeight: pane.cssHeight,
        x: pane.visibleCssLeft - pane.cssLeft, y: pane.visibleCssTop - pane.cssTop, width: pane.visibleCssWidth, height: pane.visibleCssHeight,
      },
      mvpMatrix: new Float32Array(presented.renderState.mvpMatrix),
      datasetGeneration: state.getDatasetGeneration(),
      geometryGeneration,
      dimensionLevel,
      transparency,
    }));
    const scaleX = canvas.width / bounds.width;
    const scaleY = canvas.height / bounds.height;
    const sx = Math.round(pane.visibleCssLeft * scaleX);
    const sy = Math.round(pane.visibleCssTop * scaleY);
    const sw = Math.max(1, Math.round(pane.visibleCssWidth * scaleX));
    const sh = Math.max(1, Math.round(pane.visibleCssHeight * scaleY));
    const fit = Math.min(width / sw, height / sh);
    const out = documentRef.createElement('canvas');
    out.width = Math.max(1, Math.round(sw * fit));
    out.height = Math.max(1, Math.round(sh * fit));
    const context = out.getContext('2d');
    context.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
    const names = viewer.getPresentedCentroidLabels(viewId);
    if (names.length > 0) {
      const scale = out.width / pane.visibleCssWidth;
      const onPicture = ({ x, y }) => ({ x: (x - pane.visibleCssLeft) * scale, y: (y - pane.visibleCssTop) * scale });
      const placed = names.map(({ text, line, ...middle }) => ({
        text, ...onPicture(middle), line: line === null ? null : { from: onPicture(line.from), to: onPicture(line.to) },
      }));
      drawNames(context, placed, { layer: documentRef.getElementById('label-layer'), scale });
    }
    const caption = shownCaption();
    if (caption !== null) drawCaption(context, caption, out.width, out.height);
    const blob = await new Promise((resolve, reject) => out.toBlob(
      value => (value === null ? reject(Object.assign(new Error('The screen picture could not be encoded as PNG.'), { code: 'picture-not-encoded' })) : resolve(value)),
      'image/png',
    ));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // The screen has no legend (the parameter says so); nothing is left out of what it shows.
    return {
      png: base64OfBytes(bytes), width: out.width, height: out.height, picture,
      plot: { width: out.width, height: out.height }, view: viewNameOf(viewer, viewId), label: viewLabelOf(viewer, viewId),
      notes: [...detailNotes(viewId), ...highlightNotes([viewId], { screen: true }), ...(caption === null ? [] : [`The camera path is playing; its caption "${caption}" is drawn as on screen.`])],
    };
  }

  /**
   * The figure's printed size, and when it is larger than the size the
   * settings ask for, why. The settings give the figure's width in
   * millimetres and may give its height (else its plots, each in its view's
   * shape or its frame's, make it): the note says millimetres, so an agent
   * never turns the figure's pixels into printed size itself.
   */
  function sizeNotes(figure, asked, dpi, legendMovedBelow = false) {
    const notes = [`The figure is ${figureSizeText(figure)} as printed (its text at its point sizes); a PNG at ${dpi} dpi is ${devicePxOf(figure.width, dpi)} × ${devicePxOf(figure.height, dpi)} px, an SVG the same size in millimetres.`];
    const needs = "its plots' least readable size, a title or a legend needs more";
    if (figure.width > asked.width) {
      notes.push(`It is wider than the ${formatMm(mmOfFigurePx(asked.width))} mm asked: ${needs}. A narrower legend (legend_position bottom) or smaller text keeps it to the width.`);
    }
    if (asked.height === null) {
      notes.push('Its height follows from its plots\' shapes (each keeps its view\'s, or its frame\'s: frame "cells" fits the cells).');
    } else if (figure.height > asked.height) {
      notes.push(`It is higher than the ${formatMm(mmOfFigurePx(asked.height))} mm asked: ${needs}.`);
    } else {
      notes.push('Its plots keep their views\' shapes, as large as the size holds; what is left free is at its right and its foot (frame "cells" gives a plot the cells\' shape).');
    }
    if (legendMovedBelow) {
      notes.push('Its legend stands below the plot: beside it, the figure would be larger than asked.');
    }
    return notes;
  }

  /** How the views of a figure of several stand, which is the screen's way, and where another is chosen. */
  function arrangementNotes(count) {
    if (count < 2) return [];
    const columns = Math.min(columnsShown(), count);
    return [`Its ${formatCountOf(count, 'view')} stand as on the screen, ${columns === 1 ? 'one above the other' : `${columns} side by side`}: the figure page (figure_panel_add with row) puts them where you say.`];
  }

  /** A camera path's caption on screen now, which a figure leaves out. */
  function captionNotes() {
    const caption = shownCaption();
    return caption === null ? [] : [`The camera path is playing with the caption "${caption}" on screen; a figure leaves captions out (source "screen" shows it).`];
  }

  /**
   * The figure Export would download now (`source: 'export'`): the Figure
   * export panel's settings — size, frame, background, fonts, title, legends,
   * every view as lettered panels while Export all views is on — drawn by the
   * renderer of a download at 96 dpi, scaled down (never up) into
   * width × height. What an agent preparing a figure checks before the
   * person downloads it.
   */
  async function exportPicture(view, width, height, signal) {
    if (view !== undefined) {
      throw new ActionRefused(
        'A picture with source "export" draws what Export would download (every view while Export all views is on, else the selected view); leave view out, or take one view\'s picture with source "figure".',
        { code: 'picture-export-source' },
      );
    }
    const figureExport = getFigureExport();
    if (figureExport === null || typeof figureExport.renderExportPicture !== 'function') {
      throw new ActionRefused('The figure export is not available on this page.', { code: 'figure-export-not-on-page' });
    }
    const { blob, notes, plot, frame, asked, dpi, metadata, namesLeftOut, legendMovedBelow = false, colorblindMode = 'none' } = await figureExport.renderExportPicture({ signal });
    const bitmap = await createImageBitmap(blob);
    signal?.throwIfAborted?.();
    // Drawn at 96 dpi: one pixel a figure pixel (1/96 inch).
    const figure = { width: bitmap.width, height: bitmap.height };
    const fit = Math.min(1, width / figure.width, height / figure.height);
    const out = documentRef.createElement('canvas');
    out.width = Math.max(1, Math.round(figure.width * fit));
    out.height = Math.max(1, Math.round(figure.height * fit));
    // The preview's color-vision simulation, as the panel's preview draws it: an agent asked to check a
    // figure for color-blind readers could not otherwise see it. Export itself writes the true colors.
    const simulated = colorblindMode !== 'none';
    // Its pixels are read back once: said to the canvas, so it keeps them where they can be read.
    const context = out.getContext('2d', simulated ? { willReadFrequently: true } : undefined);
    context.drawImage(bitmap, 0, 0, out.width, out.height);
    bitmap.close?.();
    if (simulated) {
      const pixels = context.getImageData(0, 0, out.width, out.height);
      applyColorblindSimulationToImageData(pixels, colorblindMode);
      context.putImageData(pixels, 0, 0);
    }
    const scaled = fit < 1 || simulated ? await new Promise((resolve, reject) => out.toBlob(
      value => (value === null ? reject(Object.assign(new Error('The figure picture could not be encoded as PNG.'), { code: 'picture-not-encoded' })) : resolve(value)),
      'image/png',
    )) : blob;
    const bytes = new Uint8Array(await scaled.arrayBuffer());
    const size = pngSidesOf(bytes);
    // The engine fits no single plot when it composes every view (a grid).
    const allViews = plot === null;
    const scale = fit < 1 ? `, shown at ${formatPercent(fit * 100)} (${size.width} × ${size.height})` : '';
    const viewId = state.getActiveViewId();
    const drawnViews = (metadata?.views ?? []).map(each => each.id);
    return {
      png: base64OfBytes(bytes), width: size.width, height: size.height,
      // Scaled, the picture keeps the figure's fractions: its plot stands where the figure's does.
      picture: allViews ? null : boxes.remember(figurePictureFrame(frame, figure)),
      plot: allViews ? null : { width: plot.width * fit, height: plot.height * fit },
      view: allViews ? null : viewNameOf(viewer, viewId),
      label: allViews ? null : viewLabelOf(viewer, viewId),
      notes: [...sizeNotes(figure, asked, dpi, legendMovedBelow), `The picture is the figure at 96 dpi (${figure.width} × ${figure.height} px)${scale}.`, ...arrangementNotes(drawnViews.length), ...(simulated ? [`Drawn as a reader with ${colorblindMode} sees it (the preview's color-vision simulation); Export writes the true colors.`] : []), ...notes, ...overlayNotes({ metadata, namesLeftOut }), ...highlightNotes(drawnViews), ...captionNotes()],
    };
  }

  /** The figure page as `figure.page.export` writes it (`source: 'page'`), in a box of width × height. */
  async function pagePicture(view, width, height, signal) {
    if (view !== undefined) {
      throw new ActionRefused('A picture with source "page" draws the figure page with all its panels; leave view out.', { code: 'picture-page-source' });
    }
    const figurePage = getFigurePage();
    if (figurePage === null) throw new ActionRefused('The figure page is not on this page.', { code: 'figure-page-not-here' });
    const { blob, notes } = await figurePage.picture({ width, height, signal });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { png: base64OfBytes(bytes), ...pngSidesOf(bytes), picture: null, plot: null, view: null, label: null, notes };
  }

  async function picture({ view, source = 'figure', width, height, legend }, { signal }) {
    if (source === 'page') return pagePicture(view, width, height, signal);
    // No cells, or no view places them: there is nothing to draw.
    const refusal = positionsRefusal(positionsOf({ cells: state.pointCount > 0, layout: viewer.hasLayout('live') }), 'take a picture');
    if (refusal !== null) throw new ActionRefused(refusal, { code: 'no-positions' });
    if (source === 'export') return exportPicture(view, width, height, signal);
    if (source === 'screen') {
      const viewId = view === undefined ? state.getActiveViewId() : resolveViewName(viewer, view);
      return screenPicture(viewId, width, height, signal);
    }
    const figureExport = getFigureExport();
    if (figureExport === null || typeof figureExport.renderFigure !== 'function') {
      throw new ActionRefused('Pictures are drawn by the figure export, which is not available on this page.', { code: 'figure-export-not-on-page' });
    }
    const viewId = view === undefined ? state.getActiveViewId() : resolveViewName(viewer, view);
    const notes = await takeViewsWhole(() => [
      ...[
        ...buildViewerBackgroundFidelityWarnings(documentRef),
        ...buildOverlayFidelityWarnings({ documentRef }),
      ].map(warning => `${warning.title}: ${warning.detail}`),
      // The figure draws the highlight, or the smoke cloud without it, as the screen does.
      ...highlightNotes([viewId]),
      // A camera path's caption is on the screen, not in a figure.
      ...captionNotes(),
    ], signal);
    const { blob, plot, frame, metadata, namesLeftOut } = await figureExport.renderFigure({
      axisLabelFontSizePx: 12,
      background: 'viewer',
      backgroundColor: '#ffffff',
      centroidLabelFontSizePx: (12 * viewer.getCentroidLabelSize()) / CENTROID_LABEL_PX.standard,
      // The view whole: the export's frame would hide cells from an agent that asks for the view.
      crop: null,
      depthSort3d: true,
      dpi: PICTURE_DPI,
      emphasizeSelection: false,
      exportAllViews: false,
      fontFamily: 'Arial, Helvetica, sans-serif',
      fontSizePx: 12,
      format: 'png',
      height,
      includeAxes: false,
      includeLegend: legend,
      legendFontSizePx: 12,
      legendPosition: 'right',
      optimizedTargetCount: null,
      referenceGrid: readActiveReferenceGridAppearance(documentRef),
      selectionMutedOpacity: 0.15,
      showOrientation: false,
      signal,
      sizeOf: 'plot',
      strategy: null,
      tickFontSizePx: 12,
      title: '',
      titleFontSizePx: 15,
      width,
      xLabel: '',
      yLabel: '',
    }, { viewId });
    // The vector field as a still picture of its flow and the PAGA graph as on screen, where the figure drew them.
    notes.push(...overlayNotes({ metadata, namesLeftOut }));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const size = pngSidesOf(bytes);
    return {
      png: base64OfBytes(bytes), width: size.width, height: size.height, picture: boxes.remember(figurePictureFrame(frame, size)),
      plot: { width: plot.width, height: plot.height }, view: viewNameOf(viewer, viewId), label: viewLabelOf(viewer, viewId), notes,
    };
  }

  return { viewsState, picture };
}
