/**
 * @fileoverview The figure page: panels in rows at a printed size, one file
 * for a paper (`app/figure-page/`, which provides these).
 *
 * A panel holds the picture it was drawn as: what it was drawn from is
 * captured, so moving a view or running an analysis again never makes its
 * step out of date; the page says itself when the data under a picture is
 * another now (`figure.page.get`, `app/figure-page/data-record.js`). Every
 * change of the page is a step, as any other of the open dataset's state; its
 * files are the person's (effect `outside`, asked about before an agent
 * writes one).
 *
 * @module app/actions/definitions/figure
 */

import { defineAction } from '../catalog.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import { FIGURE_EXPORT_DPIS, FIGURE_EXPORT_SETTING_RANGES } from '../../exports/figure/session-settings.js';
import { PLOT_TARGET, stepNameOfTitle } from './analysis.js';
import { VIEW } from './params.js';

const GROUP = 'Figure page';

/** What a panel's name may be: it stands before each id of its picture in the page's SVG. */
const PANEL_NAME = Object.freeze({
  type: 'string', pattern: '^[a-z][a-z0-9_-]*$',
  description: 'A panel, by its name on the page (not its letter, which follows its place).',
  examples: ['p1'],
});
const SHARE = Object.freeze({
  type: 'number', exclusiveMinimum: 0,
  description: 'How much of its row\'s width it takes beside the others: 2 is twice as wide as 1.',
});
const LEAST_MM = FIGURE_EXPORT_SETTING_RANGES.sideMm[0];
const ROW_HEIGHT = Object.freeze({
  type: ['number', 'null'], minimum: LEAST_MM,
  description: 'The height in millimetres a row\'s pictures are drawn to fit, without its letters; null: as high as they come. The row ends with its highest picture: a view narrower than its height leaves no blank, and a plot whose names or a view whose legend needs more makes it higher.',
});
const PAGE_LETTERS = Object.freeze({ enum: ['lower', 'upper', 'none'], description: 'The panels\' letters, in the order they are read: a, b (Nature), A, B (Cell, Science), or none.' });
const TEXT = Object.freeze({ type: 'string', minLength: 1, description: 'A text of the page, at 7 pt, broken at its panel\'s width and at its own line ends.' });
const MM = Object.freeze({ type: 'number', description: 'Millimetres, as printed.' });
const NOTES = Object.freeze({ type: 'array', items: { type: 'string' }, description: 'What its picture says of itself, and where it is not drawn for its place.' });

/** What the picture of a view is drawn from, and what a plot is. */
const VIEW_INPUTS = Object.freeze([
  'cells', 'computed', 'mapping', 'expression', 'field-overlays', 'views', 'active-field', 'filters', 'colors', 'visibility', 'highlights', 'camera', 'settings',
]);
const PLOT_INPUTS = Object.freeze(['cells', 'computed', 'mapping', 'expression', 'field-overlays', 'active-field', 'filters', 'colors', 'highlights', 'analysis']);
const DRAWN_INPUTS = Object.freeze([...VIEW_INPUTS, 'analysis']);

/** What a panel is called where a step names it: its title, else the name it was given. */
const panelWords = (params, outcome, quote) => quote.bare(stepNameOfTitle(outcome?.title ?? params.panel ?? 'a panel'));
const python = (name, params) => `${name}(${Object.entries(params).map(([key, value]) => `${key}=${value === null ? 'None' : value === true ? 'True' : JSON.stringify(value)}`).join(', ')})`;

/** What a change of a panel answers: its name, where it stands, its size and the page's in mm, and what to look at on it. */
const PANEL_PLACED = Object.freeze({
  panel: 'name', letter: 'name', title: 'name', row: 'count', width: 'setting', height: 'setting', page: 'setting', notes: 'words',
});

export const figurePageActions = Object.freeze([
  defineAction({
    type: 'figure.panel.add',
    version: 3,
    title: 'Add a panel to the figure page',
    summary: 'Add one panel to the figure page (figure_page_get): a view as it is now, in the figure export\'s style (figure_export_set: labels, legend, frame, text sizes); an analysis\'s plot (analysis, in) or a computed result\'s diagnostic (result, diagnostic, pick) as it is now; or a text. The panel keeps that picture, drawn at the size of its place, whatever the view or the analysis shows after. It stands in a row of its own below the others, or at the end of the row given. Look at the page with view_picture, source "page".',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        view: { ...VIEW, description: 'A view: "View N" as the Compare views list numbers it. The selected view when no source is given.' },
        ...PLOT_TARGET,
        text: TEXT,
        panel: { ...PANEL_NAME, description: 'The name to call it by in later calls: lower-case letters, digits, - and _ (p1, p2, … when left out).' },
        row: { type: 'integer', minimum: 1, description: 'The row to stand in, at its end, from 1; one more than there are, or left out: a new row below.' },
        share: SHARE,
        height: { ...ROW_HEIGHT, description: `${ROW_HEIGHT.description} Left out: a new row of a picture is 60 mm, one of a text as high as it, and a row there is stays as it is.` },
      },
      examples: [{ view: 'View 1', panel: 'umap' }, { analysis: 'dotplot', panel: 'dots', row: 1, share: 2 }, { text: 'Cells of 14 donors.' }],
    },
    touches: ['figure'],
    reads: DRAWN_INPUTS,
    captures: DRAWN_INPUTS,
    reading: params => (params.text !== undefined ? [] : params.analysis !== undefined || params.result !== undefined ? PLOT_INPUTS : VIEW_INPUTS),
    effect: 'view',
    outcome: PANEL_PLACED,
    describe: (params, outcome, quote = PLAIN_QUOTE) => `To figure: ${params.text !== undefined ? 'a text' : panelWords(params, outcome, quote)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => (params.text !== undefined
      ? 'Added a text to the figure page'
      : `Added ${outcome?.title === undefined ? 'a panel' : quote(outcome.title)} to the figure page${outcome?.letter == null ? '' : ` as panel ${quote.bare(outcome.letter)}`}`),
    code: params => python('figure_panel_add', params),
  }),
  defineAction({
    type: 'figure.panel.set',
    title: 'Change a panel of the figure page',
    summary: 'Change one panel of the figure page (only what is given): its share of its row\'s width, a text panel\'s text, or its picture: draw draws it again of what it is of, as that is now (what a panel that is out of date needs), and view of another view.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['panel'],
      properties: {
        panel: PANEL_NAME,
        share: SHARE,
        text: TEXT,
        draw: { type: 'boolean', const: true, description: 'Draw it again: its view, analysis or result as it is now, in the figure export\'s style now.' },
        view: { ...VIEW, description: 'Draw it of this view, for a panel of a view: "View N" as the list numbers it now.' },
      },
      examples: [{ panel: 'p1', draw: true }, { panel: 'p2', share: 2 }],
    },
    touches: ['figure'],
    reads: DRAWN_INPUTS,
    captures: DRAWN_INPUTS,
    reading: params => (params.draw === true || params.view !== undefined ? DRAWN_INPUTS : []),
    effect: 'view',
    outcome: PANEL_PLACED,
    describe: (params, outcome, quote = PLAIN_QUOTE) => {
      const name = panelWords(params, outcome, quote);
      if (params.draw === true || params.view !== undefined) return `Figure: redrew ${name}`;
      return params.text !== undefined ? 'Figure: changed a text' : `Figure: width of ${name}`;
    },
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Changed ${outcome?.title === undefined ? `panel ${quote.bare(params.panel)}` : quote(outcome.title)} on the figure page: ${[
      params.draw === true || params.view !== undefined ? 'drawn again' : null, params.text !== undefined ? 'its text' : null, params.share !== undefined ? 'its width' : null,
    ].filter(Boolean).join(', ') || 'nothing'}`,
    code: params => python('figure_panel_set', params),
  }),
  defineAction({
    type: 'figure.panel.remove',
    title: 'Take a panel off the figure page',
    summary: 'Take one panel off the figure page; the others keep their rows and are lettered again.',
    group: GROUP,
    params: { type: 'object', additionalProperties: false, required: ['panel'], properties: { panel: PANEL_NAME } },
    touches: ['figure'],
    reads: [],
    effect: 'view',
    outcome: { panel: 'name', title: 'name', panels: 'count' },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Figure: removed ${panelWords(params, outcome, quote)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Took ${outcome?.title === undefined ? `panel ${quote.bare(params.panel)}` : quote(outcome.title)} off the figure page`,
    code: params => python('figure_panel_remove', params),
  }),
  defineAction({
    type: 'figure.page.set',
    version: 2,
    title: 'Lay out the figure page',
    summary: 'The figure page\'s width, letters, rows, their heights and their panels\' shares (only what is given): rows says the whole layout, each row its panels from left to right. Panels are drawn again at the size of their new places, of the same data and look; draw draws those that are out of date of their data as it is now.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        width: { type: 'number', minimum: LEAST_MM, description: 'The page\'s width in millimetres: 183 is a journal\'s two columns, 89 one.' },
        letters: PAGE_LETTERS,
        rows: {
          type: 'array', minItems: 1, items: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } },
          description: 'Every panel once, by name, in its row. A row keeps the height of the row its first panel stood in, or the next panel\'s where that had none set.',
        },
        heights: { type: 'array', minItems: 1, items: ROW_HEIGHT, description: 'Each row\'s height, in order.' },
        shares: { type: 'array', minItems: 1, items: { type: 'array', minItems: 1, items: SHARE }, description: 'Each row\'s shares, one a panel, in the order of the rows (those given, where rows are).' },
        draw: { type: 'boolean', const: true, description: 'Draw every panel that is out of date again, as figure_panel_set does one; the answer says which it drew, and of those it could not (a view closed, an analysis to run again) why.' },
      },
      examples: [{ rows: [['umap', 'dots'], ['heatmap']], heights: [60, 80] }, { width: 89, letters: 'upper' }, { draw: true }],
    },
    touches: ['figure'],
    reads: DRAWN_INPUTS,
    captures: DRAWN_INPUTS,
    reading: params => (params.draw === true ? DRAWN_INPUTS : []),
    effect: 'view',
    outcome: { width: 'setting', height: 'setting', rows: 'name', drawn: 'name', left: 'words' },
    describe: params => `Figure: ${params.rows !== undefined ? 'arranged the panels' : params.heights !== undefined ? 'row heights' : params.shares !== undefined ? 'panel widths' : params.width !== undefined ? `${params.width} mm wide` : params.letters !== undefined ? 'letters' : 'drew what was out of date again'}`,
    sentence: params => `Laid out the figure page: ${[
      params.width === undefined ? null : `${params.width} mm wide`, params.rows === undefined ? null : 'its panels in other rows',
      params.heights === undefined ? null : 'its rows\' heights', params.shares === undefined ? null : 'its panels\' widths', params.letters === undefined ? null : params.letters === 'none' ? 'no letters' : `${params.letters}-case letters`,
      params.draw === true ? 'what was out of date drawn again' : null,
    ].filter(Boolean).join(', ') || 'nothing'}`,
    code: params => python('figure_page_set', params),
  }),
  defineAction({
    type: 'figure.page.get',
    title: 'Read the figure page',
    summary: 'The figure page: its size as printed, its letters and its rows of panels, each with what it is of, its size, whether the data under its picture changed since (out_of_date; figure_panel_set with draw brings it up to date) and what its picture says of itself.',
    group: GROUP,
    params: { type: 'object', additionalProperties: false, properties: {} },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['width', 'height', 'letters', 'rows'],
      properties: {
        width: MM, height: MM, letters: PAGE_LETTERS,
        rows: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['height', 'panels'],
            properties: {
              height: ROW_HEIGHT,
              panels: {
                type: 'array',
                items: {
                  type: 'object', additionalProperties: false,
                  required: ['panel', 'letter', 'title', 'of', 'share', 'text', 'width', 'height', 'out_of_date', 'notes'],
                  properties: {
                    panel: PANEL_NAME,
                    letter: { type: ['string', 'null'] },
                    title: { type: 'string', description: 'What it is called: the view\'s name or field, the plot\'s title, a text\'s first line.' },
                    of: {
                      type: 'object', additionalProperties: false, required: ['kind'],
                      description: 'What it was drawn of, as it was named then.',
                      properties: {
                        kind: { enum: ['view', 'analysis', 'diagnostic', 'text'] },
                        view: { type: 'string' }, name: { type: ['string', 'null'] },
                        analysis: { type: 'string' }, in: PLOT_TARGET.in,
                        result: { type: 'string' }, diagnostic: { type: 'string' }, pick: PLOT_TARGET.pick,
                      },
                    },
                    share: SHARE,
                    text: { type: ['string', 'null'] },
                    width: MM, height: MM,
                    out_of_date: { type: 'array', items: { type: 'string' }, description: 'What of the data it was drawn from is another now; empty when nothing is.' },
                    notes: NOTES,
                  },
                },
              },
            },
          },
        },
      },
    },
    describe: () => 'Read the figure page',
    code: () => 'figure_page_get()',
  }),
  defineAction({
    type: 'figure.page.export',
    title: 'Save the figure page',
    summary: 'Write the figure page as one file at its printed size: a PDF or an SVG (text as text, lines and marks as vectors, a view\'s points as an image) or a PNG at a resolution. Look at it first: view_picture with source "page".',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        format: { enum: ['svg', 'pdf', 'png'], default: 'svg', description: 'svg: to edit; pdf: for a journal or a manuscript, its fonts in it; png: an image.' },
        dpi: { enum: [...FIGURE_EXPORT_DPIS], default: 300, description: 'A PNG\'s resolution.' },
      },
    },
    reads: [],
    effect: 'outside',
    awaitsOpening: true,
    confirm: 'writes-file',
    acts: { one: 'figure written', other: 'figures written' },
    result: {
      type: 'object', additionalProperties: false, required: ['file', 'bytes', 'format', 'width', 'height', 'panels'],
      properties: {
        file: { type: 'string', description: 'The file written.' },
        bytes: { type: 'integer', minimum: 0 },
        format: { enum: ['svg', 'pdf', 'png'] },
        width: MM, height: MM,
        panels: { type: 'integer', minimum: 1 },
      },
    },
    describe: params => `Saved the figure page as ${(params.format ?? 'svg').toUpperCase()}`,
    code: params => python('figure_page_export', params),
  }),
]);
