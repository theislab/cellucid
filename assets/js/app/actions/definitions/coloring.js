/**
 * @fileoverview Actions on how the cells are colored: by which field or
 * gene, a category's color, a categorical's palette, and a continuous
 * field's color map, log scale, gray for zero and color range.
 *
 * They act on the view in focus, as the sidebar does. A continuous setting
 * names the field it is for, which must be the one the view is colored by:
 * a step replayed where another field is shown is refused by name instead of
 * changing that one.
 *
 * @module app/actions/definitions/coloring
 */

import { defineAction } from '../catalog.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import { viewWords } from '../targets/views.js';
import { CATEGORY_PALETTES, CONTINUOUS_COLORMAPS } from '../../../data/palettes.js';
import {
  CATEGORY_FIELD, CATEGORY_LABEL, FIELD, COLOR, SHOWN_FIELD_READS, VIEW, appliedRange, fieldArgument, boundCode, fieldCoalesceKey, fieldWords, rangeWords, RANGE_APPLIED,
} from './params.js';

export const COLORMAP_IDS = Object.freeze(CONTINUOUS_COLORMAPS.map(colormap => colormap.id));
/** A color map's name as the legend shows it (`Viridis`), by its id. */
const COLORMAP_LABELS = new Map(CONTINUOUS_COLORMAPS.map(colormap => [colormap.id, colormap.label]));
/** A category palette's name as the legend shows it, by its id (`default`: the colors a field opens with). */
const CATEGORY_PALETTE_LABELS = new Map([['default', 'Default'], ...CATEGORY_PALETTES.map(palette => /** @type {[string, string]} */ ([palette.id, palette.label]))]);

const CONTINUOUS_FIELD = Object.freeze({
  ...FIELD,
  description: 'The numeric field or gene the view in focus is colored by, by name.',
});

/** A switch of a field's colors, the shown continuous one's unless told: its name resolves in the shown field (context); `reads`, what it is computed from. @param {any} options */
function switchAction({ type, title, summary, word, code, reads = [], context = SHOWN_FIELD_READS, field = CONTINUOUS_FIELD }) {
  return defineAction({
    type,
    title,
    summary,
    group: 'Colors',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'enabled'],
      properties: { field, enabled: { type: 'boolean' } },
    },
    touches: ['colors'],
    reads,
    context,
    effect: 'view',
    outcome: { enabled: 'setting' },
    describe: p => `${word}: ${p.enabled ? 'on' : 'off'}`,
    code: p => `${code}(${fieldArgument(p.field)}, ${p.enabled ? 'True' : 'False'})`,
  });
}

export const coloringActions = Object.freeze([
  defineAction({
    type: 'color.by',
    title: 'Color the cells by a field or gene',
    version: 2,
    summary: 'Color a view by a column of the cells (source "obs") or a gene (source "var"), reading it first when needed; null clears the coloring. It colors the view it was asked for, whichever is selected once the values are read.',
    group: 'Colors',
    everyday: true,
    params: {
      type: 'object', additionalProperties: false, required: ['field'],
      properties: {
        field: {
          ...FIELD,
          type: ['object', 'null'],
          description: 'The field or gene by name; null colors the cells by nothing.',
        },
        view: { ...VIEW, description: 'The view: "View N" as the Compare views list numbers it; the selected view when left out.' },
      },
    },
    touches: ['active-field', 'filters', 'colors'],
    reads: [],
    context: ['field-overlays', 'mapping', 'views'],
    effect: 'view',
    outcome: { field: 'name', source: 'setting', kind: 'setting', label: 'name', notes: 'words' },
    // A newer choice for the same view replaces one still being read.
    supersede: true,
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Color: ${p.field === null ? 'none' : fieldWords(p.field, quote)}${p.view === undefined ? '' : ` in ${quote.bare(p.view)}`}`,
    sentence: (p, outcome, quote = PLAIN_QUOTE) => `${p.field === null ? 'Cleared the coloring' : `Colored by ${fieldWords(p.field, quote)}`}${p.view === undefined ? '' : ` in ${viewWords(p.view, outcome?.label, quote)}`}`,
    code: p => {
      const args = [...(p.field === null ? [] : [fieldArgument(p.field)]), ...(p.view === undefined ? [] : [`view=${JSON.stringify(p.view)}`])].join(', ');
      return p.field === null ? `clear_color(${args})` : `color_by(${args})`;
    },
  }),
  defineAction({
    type: 'color.category',
    title: 'Color one category',
    summary: 'Give one category of a categorical column another color in the view in focus: each view keeps its own colors, so view_focus first selects the view to change (a view not colored by the column shows no change).',
    group: 'Colors',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'category', 'color'],
      properties: { field: CATEGORY_FIELD, category: CATEGORY_LABEL, color: COLOR },
    },
    touches: ['colors'],
    reads: [],
    context: ['field-overlays', 'views'],
    effect: 'view',
    outcome: { color: 'setting' },
    // Dragging the color picker is one step.
    coalesce: p => `${fieldCoalesceKey(p.field)}:${p.category}`,
    describe: (p, outcome, quote = PLAIN_QUOTE) => `Recolored ${quote.bare(p.category)}`,
    code: p => `color_category(${JSON.stringify(p.field.key)}, ${JSON.stringify(p.category)}, ${JSON.stringify(p.color.toLowerCase())})`,
  }),
  defineAction({
    type: 'color.category.palette',
    title: 'Choose a category palette',
    summary: 'Draw every category of a categorical column in one palette in the view in focus (each view keeps its own); a color given to one category gives way. "default" gives back the colors the column opens with (its file\'s, else Cellucid\'s).',
    group: 'Colors',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'palette'],
      properties: {
        field: CATEGORY_FIELD,
        palette: {
          type: 'string',
          enum: [...CATEGORY_PALETTE_LABELS.keys()],
          description: 'The palette by its id: default, cellucid, okabe-ito, tol-bright or tol-muted (these three stay apart for red–green colorblind readers), tableau10.',
        },
      },
    },
    touches: ['colors'],
    reads: [],
    context: ['field-overlays', 'views'],
    effect: 'view',
    outcome: { palette: 'setting' },
    describe: p => `Palette: ${CATEGORY_PALETTE_LABELS.get(p.palette) ?? p.palette}`,
    code: p => `category_palette(${JSON.stringify(p.field.key)}, ${JSON.stringify(p.palette)})`,
  }),
  switchAction({
    type: 'color.category.small-on-top',
    title: 'Small groups on top',
    summary: 'Draw the groups of a categorical column from the largest to the smallest, each over every larger one, so a small group is not buried; or without regard to the groups (off, the default): where cells overlap, chance decides which lies on top, the same each time. In the view in focus (each view keeps its own), its figures included.',
    word: 'Small groups on top',
    code: 'small_groups_on_top',
    context: ['field-overlays', 'views'],
    field: CATEGORY_FIELD,
  }),
  defineAction({
    type: 'color.continuous.colormap',
    title: 'Choose a color map',
    summary: 'The color map a numeric field or gene is drawn with in the view in focus (each view keeps its own).',
    group: 'Colors',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'colormap'],
      properties: {
        field: CONTINUOUS_FIELD,
        colormap: { type: 'string', enum: [...COLORMAP_IDS], description: 'The color map by its id (viridis, magma, coolwarm, …).' },
      },
    },
    touches: ['colors'],
    reads: [],
    context: SHOWN_FIELD_READS,
    effect: 'view',
    outcome: { colormap: 'setting' },
    describe: p => `Color map: ${COLORMAP_LABELS.get(p.colormap) ?? p.colormap}`,
    code: p => `colormap(${fieldArgument(p.field)}, ${JSON.stringify(p.colormap)})`,
  }),
  switchAction({
    type: 'color.continuous.log',
    title: 'Log color scale',
    summary: 'Color a numeric field or gene on a log scale, or a linear one, in the view in focus (each view keeps its own).',
    word: 'Log color scale',
    code: 'log_color_scale',
  }),
  switchAction({
    type: 'color.continuous.zero-gray',
    title: 'Gray for zero',
    summary: 'Draw a gene\'s zeros in gray beneath the expressing cells, or in the color map\'s lowest color, in the view in focus (each view keeps its own).',
    word: 'Gray for zero',
    code: 'gray_for_zero',
  }),
  switchAction({
    type: 'color.continuous.rescale',
    title: 'Rescale colors to the visible range',
    summary: 'Stretch the color map over the visible range of a numeric field or gene, or over all its values, in the view in focus (each view keeps its own).',
    word: 'Rescale to range',
    code: 'rescale_colors',
    // Turned on, the colors span the visible range: the filter's, else the open cells' values.
    reads: ['filters', 'cells'],
    context: SHOWN_FIELD_READS,
  }),
  defineAction({
    type: 'color.continuous.range',
    title: 'Set the color range',
    summary: 'The values the color map spans for a numeric field or gene, its colors rescaled to them, in the view in focus (each view keeps its own).',
    group: 'Colors',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'min', 'max'],
      properties: { field: CONTINUOUS_FIELD, min: { type: 'number' }, max: { type: 'number' } },
    },
    touches: ['colors'],
    // Kept within the open cells' values.
    reads: [],
    context: [...SHOWN_FIELD_READS, 'cells'],
    effect: 'view',
    outcome: RANGE_APPLIED,
    coalesce: p => fieldCoalesceKey(p.field),
    describe: (p, outcome) => `Colors: ${rangeWords(...appliedRange(p, outcome))}`,
    code: p => `color_range(${fieldArgument(p.field)}, ${boundCode(p.min)}, ${boundCode(p.max)})`,
  }),
]);
