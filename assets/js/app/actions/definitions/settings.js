/**
 * @fileoverview Settings: every stable control of the sidebar (render,
 * navigation, overlays, cell info, the selection tool), one generic action.
 *
 * The settings are the control inventory of `state-serializer/ui-controls.js`
 * (`controlDomainOf`: everything but the layout's and the views' controls),
 * read from the markup: a control added to `index.html` is a setting the
 * agent can list and set, the history records and a session saves, with no
 * code here. A person's change is recorded by observation
 * (`ui/modules/settings-actions.js`); an agent, a host or a replay sets one
 * through `setting.set`, which sets the control and dispatches its event, the
 * path a session restore takes.
 *
 * The Figure export panel's settings are one record of the same domain
 * (`exportSessionSettings`: a frame drawn on the preview and a title that
 * follows the dataset are no control's value), set by `figure-export.set`,
 * whose parameters are that record's settings
 * (`app/exports/figure/session-settings.js`); a person's change
 * is recorded by observation there too.
 *
 * @module app/actions/definitions/settings
 */

import { defineAction } from '../catalog.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import {
  FIGURE_EXPORT_PARAMS,
  FIGURE_EXPORT_SETTINGS,
} from '../../exports/figure/session-settings.js';
import { formatCountOf } from '../../../utils/format-units.js';

/**
 * Each figure-export parameter's name in a step's label ("Figure: axes off"), short enough for one line of the
 * history's narrowest row; a parameter not named here is said by its key.
 */
const FIGURE_STEP_NAMES = Object.freeze({
  auto_text_size: 'auto text',
  background: 'background',
  background_color: 'bg color',
  depth_sort: 'depth sort',
  download: 'download',
  dpi: 'DPI',
  emphasize_selection: 'emphasis',
  export_all_views: 'all views',
  font_family: 'font',
  font_sizes: 'text sizes',
  frame: 'frame',
  height: 'height',
  include_axes: 'axes',
  include_legend: 'legend',
  legend_position: 'legend place',
  optimized_target_count: 'point count',
  preview: 'preview',
  reference_grid: 'grid',
  selection_muted_opacity: 'fade',
  show_orientation: 'orientation',
  size_preset: 'size',
  svg_strategy: 'SVG points',
  title: 'title',
  title_follows_dataset: 'auto title',
  width: 'width',
  x_label: 'x label',
  y_label: 'y label',
});

const SETTING_KINDS = Object.freeze(['number', 'count', 'switch', 'choice', 'color', 'text']);

/** A setting value as a timeline label shows it: what the control shows for it, else the value. */
function shownValue(params, outcome, quote) {
  if (typeof outcome?.shown === 'string' && outcome.shown.length > 0) return quote.bare(outcome.shown);
  return typeof params.value === 'string' ? quote.bare(params.value) : String(params.value);
}

/** One setting as `settings.list` gives it (`describeSetting` in ui-controls.js). */
const SETTING_SCHEMA = Object.freeze({
  type: 'object', additionalProperties: false,
  required: ['id', 'label', 'section', 'kind', 'value', 'available'],
  properties: {
    id: { type: 'string', description: 'What setting.set names it by.' },
    label: { type: 'string', description: 'Its name in the sidebar.' },
    section: { type: ['string', 'null'], description: 'The sidebar section it is in.' },
    kind: { type: 'string', enum: [...SETTING_KINDS], description: 'number (a slider or box), count (a whole number of at least 1), switch, choice, color (a #rrggbb color) or text.' },
    value: { type: ['string', 'number', 'boolean'], description: 'Its value now, as setting.set takes it.' },
    shown: { type: 'string', description: 'What the sidebar shows for the value (a slider\'s position is not always the value it means).' },
    at: { type: 'number', description: 'Where the slider stands now while its value is a word (automatic): a number above it is more, one below less.' },
    min: { type: 'number' },
    max: { type: 'number' },
    step: { type: 'number' },
    options: {
      type: 'array',
      description: 'A choice\'s options; for a number or a switch, the word it also takes for none chosen.',
      items: {
        type: 'object', additionalProperties: false, required: ['value', 'label'],
        properties: { value: { type: 'string' }, label: { type: 'string' } },
      },
    },
    available: { type: 'boolean', description: 'False while another setting switches it off.' },
  },
});

export const settingsActions = Object.freeze([
  defineAction({
    type: 'setting.set',
    title: 'Change a setting',
    summary: 'Set one render, navigation, overlay or tool setting of the sidebar; settings.list names each, with its kind, range and choices. Show labels (the categories\' names on the map) and Show centroids are each view\'s own: they are set in the selected view.',
    group: 'Settings',
    params: {
      type: 'object', additionalProperties: false, required: ['setting', 'value'],
      properties: {
        setting: {
          type: 'string', minLength: 1,
          description: 'The setting\'s id, as settings.list gives it.',
          examples: ['point-size'],
        },
        value: {
          type: ['string', 'number', 'boolean'],
          description: 'A number for a slider, true or false for a switch, a value of its options where it has them, #rrggbb for a color.',
          examples: [20],
        },
      },
    },
    // A setting is the settings domain's; the render mode also decides the
    // view layout (Smoke shows one view), which is the views'.
    touches: ['settings', 'views'],
    // A vector-field setting's choices are the mapping's vector fields of the embedding shown.
    reads: [],
    context: ['mapping'],
    effect: 'view',
    outcome: { label: 'name', shown: 'setting', value: 'setting' },
    // A slider dragged, a box typed into: one step per setting while it is
    // the last thing changed.
    coalesce: params => params.setting,
    // "Shader: Density ink", "Fog: 50", "LOD: off": the setting by the name its step gives it and the value
    // its control shows (the outcome's, `stepWordsOf` in `state-serializer/ui-controls.js`).
    describe: (params, outcome, quote = PLAIN_QUOTE) => {
      const label = quote.bare(typeof outcome?.label === 'string' ? outcome.label : params.setting);
      return `${label}: ${typeof params.value === 'boolean' ? (params.value ? 'on' : 'off') : shownValue(params, outcome, quote)}`;
    },
    code: params => `set_setting(${JSON.stringify(params.setting)}, ${JSON.stringify(params.value)})`,
  }),
  defineAction({
    type: 'figure-export.set',
    version: 5,
    title: 'Change figure export settings',
    summary: 'Set Figure export options: width (millimetres or a journal column) and height (else its plots make it), both exact, text in points at its printed size, frame (frame "cells" fits it to the cells, so plots take their shape, not the pane\'s), background, fonts, title and axis labels, axes, legend, preview, what Export downloads; only those given change, nothing is exported (figure-export.get reads them; view.picture with source "export" shows the figure they make).',
    group: 'Settings',
    // The panel's settings are one record of the settings domain
    // (`exportSessionSettings`), not controls of the generic inventory: a
    // frame drawn on the preview and a title that follows the dataset are
    // no control's value. A person's change is recorded by observation
    // (`figure-export-ui.js`).
    params: FIGURE_EXPORT_PARAMS,
    touches: ['settings'],
    reads: [],
    effect: 'view',
    outcome: { changed: 'name' },
    // A width typed, a frame dragged, a title typed: one step while the same options change.
    coalesce: params => Object.keys(params).sort().join(','),
    // "Figure: axes off", "Figure: size preset", "Figure: 3 settings": what changed, one line of the history's
    // narrowest row (a switch with its state; other values, a preset's name or a title, are in the step's parameters).
    describe: params => {
      const entries = Object.entries(params);
      if (entries.length !== 1) return `Figure: ${entries.length === 0 ? 'unchanged' : formatCountOf(entries.length, 'setting')}`;
      const [[key, value]] = entries;
      return `Figure: ${FIGURE_STEP_NAMES[key] ?? key.replaceAll('_', ' ')}${typeof value === 'boolean' ? ` ${value ? 'on' : 'off'}` : ''}`;
    },
    code: params => `set_figure_export(${Object.entries(params).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(', ')})`,
  }),
  defineAction({
    type: 'figure-export.get',
    title: 'Read the figure export settings',
    summary: 'The Figure export panel\'s settings now, each named as figure-export.set names it: what Export would write, and what a session or the history put back.',
    group: 'Settings',
    params: { type: 'object', additionalProperties: false, properties: {} },
    reads: [],
    effect: 'read',
    // Every setting, as `figure-export.set` takes it: one set of names both ways.
    result: FIGURE_EXPORT_SETTINGS,
    describe: () => 'Read the figure export settings',
    code: () => 'get_figure_export()',
  }),
  defineAction({
    type: 'settings.list',
    title: 'List the settings',
    summary: 'Every setting of the sidebar with its label, section, kind, value (and where an automatic slider stands), range or choices, and whether it can be changed now.',
    group: 'Settings',
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        section: {
          type: 'string', minLength: 1,
          description: 'Only the settings of the sidebar section with this title (Coloring & filtering, with the names drawn on the plot: Show labels; Visualization, Navigation, …).',
        },
      },
    },
    reads: [],
    effect: 'read',
    result: {
      type: 'object', additionalProperties: false, required: ['settings'],
      properties: { settings: { type: 'array', items: SETTING_SCHEMA } },
    },
    describe: () => 'Read the settings',
    code: params => (params.section === undefined ? 'list_settings()' : `list_settings(section=${JSON.stringify(params.section)})`),
  }),
]);
