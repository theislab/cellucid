/**
 * @fileoverview The reads an agent, a notebook or a test makes of the open
 * dataset (`app/actions/definitions/reads.js`), provided on the page's
 * dispatcher: the picture of a plot (`pictures.js`) among them, drawn by
 * owners handed in; and a box drawn on a picture of a view
 * (`highlight.box`), resolved against that picture into the cells it holds
 * and recorded as a person's Box (`picture-boxes.js`); and the list of the library a method reads beside the dataset
 * (`library.js`). The history provides its own read (`history.get`,
 * `app/history/history.js`); the analyses theirs (`analysis/actions.js`);
 * settings and layout theirs (`ui/modules/settings-actions.js`,
 * `ui/modules/layout-actions.js`).
 *
 * @module app/reads
 */

import { createGeneNamer } from '../actions/genes-named.js';
import { createDatasetReads } from './dataset.js';
import { createViewReads } from './views.js';
import { createFramingReads } from './framing.js';
import { createVectorFieldReads } from './vector-field.js';
import { createPictureReads } from './pictures.js';
import { listLibrary } from './library.js';
import { getCurrentHistory } from '../history/current.js';
import { createPictureBoxes, provideHighlightBox } from './picture-boxes.js';

/**
 * @param {{
 *   actions: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   state: object,
 *   viewer: object,
 *   dataSourceManager: object|null,
 *   documentRef: Document,
 *   getFigureExport: () => ({renderFigure: Function}|null),
 *   getFigurePage: () => ({picture: Function}|null),
 *   shownCaption: () => (string|null),
 *   analysisTarget: Parameters<typeof createPictureReads>[0]['analysisTarget'],
 *   diagnosticTarget: Parameters<typeof createPictureReads>[0]['diagnosticTarget'],
 *   pictures: import('./pictures.js').PictureEngine,
 * }} owners - `shownCaption`: the camera path's caption on screen now
 *   (`createViewReads`); `analysisTarget()`, `diagnosticTarget()`: what resolves an analysis's plot and a
 *   computed result's diagnostic to its drawing, null while its owner is not on the page; `pictures`: the plots'
 *   picture engine (`createPictureReads`)
 * @returns {() => void} Removes the reads.
 */
export function installReadActions({ actions, state, viewer, dataSourceManager, documentRef, getFigureExport, getFigurePage, shownCaption, analysisTarget, diagnosticTarget, pictures }) {
  if (typeof actions?.provide !== 'function') throw new TypeError('Reads need the action dispatcher.');
  const dataset = createDatasetReads({ state, viewer, dataSourceManager, getHistory: getCurrentHistory });
  const boxes = createPictureBoxes({ state, viewer });
  const views = createViewReads({ state, viewer, documentRef, getFigureExport, getFigurePage, shownCaption, boxes });
  const framing = createFramingReads({ state, viewer });
  const vectorField = createVectorFieldReads({ state, viewer });
  const plots = createPictureReads({ definition: actions.catalog.get('analysis.picture'), analysisTarget, diagnosticTarget, pictures });
  const nameGenes = () => {
    actions.setNamer(createGeneNamer({ state }));
    return () => actions.setNamer(null);
  };
  const removers = [
    nameGenes(),
    actions.provide('dataset.summary', async ({ when_open: whenOpen }, { signal }) => {
      // Which matrices hold counts is read of their first values, after the first view.
      if (whenOpen) await state.whenMappingCompleted(signal);
      return dataset.summary();
    }),
    actions.provide('fields.list', params => dataset.listFields(params)),
    actions.provide('field.categories', (params, ctx) => dataset.categories(params, ctx)),
    actions.provide('genes.search', (params, ctx) => dataset.searchGenes(params, ctx)),
    actions.provide('cells.values', (params, ctx) => dataset.cellValues(params, ctx)),
    actions.provide('field.summary', (params, ctx) => dataset.fieldSummary(params, ctx)),
    actions.provide('vector-field.summary', (params, ctx) => vectorField.summary(params, ctx)),
    actions.provide('library.list', (params, ctx) => listLibrary(params, ctx)),
    actions.provide('views.state', () => views.viewsState()),
    actions.provide('view.picture', (params, ctx) => views.picture(params, ctx)),
    provideHighlightBox({ actions, boxes }),
    actions.provide('analysis.picture', (params, ctx) => plots.picture(params, ctx)),
    actions.provide('camera.framing', (params, ctx) => framing.framing(params, ctx)),
  ];
  return () => {
    for (const remove of removers) remove();
  };
}
