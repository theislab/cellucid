/**
 * @fileoverview View actions: keeping the selected view as a panel of the
 * multiview, one for each category of a field, removing views, the layout, which view is selected, linking
 * cameras, the embedding each view shows; and hiding cells one by one (the
 * cell visibility mask).
 *
 * A view is named `"View N"` as the Compare views list numbers its rows (the
 * live view, while shown, is View 1). A step replays the same sequence of
 * views, so it names the same view again (`app/actions/targets/views.js`, the
 * one owner of view names). A view can also be given a name of its own
 * (`view.rename`): a step's sentence says it beside the number
 * ('Selected View 2 "Early"', the outcome's `label`), and the view is still
 * addressed by its number.
 *
 * The implementations are `app/ui/modules/view-controls.js` (views and
 * `cells.visibility.set`) and `app/ui/modules/representation-controls.js`
 * (embeddings).
 *
 * @module app/actions/definitions/views
 */

import { defineAction } from '../catalog.js';
import { CATEGORY_FIELD, CATEGORY_LABEL, CELLS, EMBEDDING, VIEW, VIEW_NAME, VISIBLE_CELLS_READS, arraysOfVisibleCells } from './params.js';
import { PER_VIEW_DOMAINS } from '../domains.js';
import { countNoun, formatCompactCount, formatCountOf, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { PLAIN_QUOTE } from '../targets/names.js';
import { viewWords } from '../targets/views.js';
import { TISSUE_Y, tissueImageWords, tissueWords } from '../../../data/tissue.js';

const GROUP = 'Views';



const DIMENSION_PARAM = Object.freeze({ enum: [1, 2, 3], description: 'The dimension: 1, 2 or 3.' });

/**
 * A kept view carries its own coloring, filters, cell visibility and camera:
 * keeping or removing one changes each of those per-view domains.
 */
const VIEW_SET_TOUCHES = Object.freeze(['views', ...PER_VIEW_DOMAINS]);
/** What a view shows decides its navigation mode and its camera's dimension. */
const VIEW_SHOWS_TOUCHES = Object.freeze(['views', 'camera']);

function embeddingText(embedding) {
  return `obsm["${embedding.key}"] [${embedding.columns.join(', ')}]`;
}

export const viewActions = Object.freeze([
  defineAction({
    type: 'view.keep',
    title: 'Keep the view',
    version: 3,
    summary: 'Add a view beside the others, to compare two side by side: freeze a view (the selected one, or the one named) as a new panel of the multiview, with its coloring, filters and camera, and select the new panel; '
      + 'with a branch, the view as it is at the last step of that branch of the history (to compare branches side by side).',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false,
      properties: {
        view: { ...VIEW, description: 'The view to keep, also one that is not selected (color_by and filters with a view select none); the selected view when not given.' },
        branch: {
          type: 'string', minLength: 1,
          description: 'A branch of the history in use, by its name: the kept view shows what the view kept shows at its last step (coloring, filters, hidden cells, camera).',
          examples: ['Main'],
        },
        name: { ...VIEW_NAME, description: `The kept view's name (view_rename gives or changes one later). ${VIEW_NAME.description}` },
      },
    },
    touches: VIEW_SET_TOUCHES,
    // With a branch, that branch's last step.
    reads: ['history'],
    effect: 'view',
    outcome: { view: 'name', of: 'name', selected: 'setting' },
    // The view copied holds the coloring and the filters chosen for it, one still being read included.
    awaitsLoads: true,
    setsViews: true,
    describe: (params, outcome, quote = PLAIN_QUOTE) => (outcome?.view === undefined ? 'Kept the view' : `Kept ${viewWords(outcome.view, params.name, quote)}`),
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Kept ${params.view === undefined ? 'the view' : quote.bare(params.view)}${params.branch === undefined ? '' : ` of branch ${quote(params.branch)}`}`
      + `${outcome?.view === undefined ? (params.name === undefined ? '' : ` as ${quote(params.name)}`) : ` as ${viewWords(outcome.view, params.name, quote)}`}`,
    code: params => {
      const args = [
        ...(params.view === undefined ? [] : [`view=${JSON.stringify(params.view)}`]),
        ...(params.branch === undefined ? [] : [`branch=${JSON.stringify(params.branch)}`]),
        ...(params.name === undefined ? [] : [`name=${JSON.stringify(params.name)}`]),
      ];
      return `keep_view(${args.join(', ')})`;
    },
  }),
  defineAction({
    type: 'view.split',
    title: 'Split the view by a field',
    summary: 'Keep one view for each category of a categorical column that the selected view shows cells of: a copy of the selected view '
      + 'showing that category\'s cells alone, named by it, beside the selected view, which stays as it is and selected (a UMAP split by condition).',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['field'],
      properties: {
        field: CATEGORY_FIELD,
        categories: { type: 'array', minItems: 1, uniqueItems: true, items: CATEGORY_LABEL, description: 'The categories to make a view of, in this order; every category the view shows cells of when not given.' },
      },
    },
    touches: VIEW_SET_TOUCHES,
    // The categories with cells the view shows, and what those are read through.
    reads: VISIBLE_CELLS_READS.filter(input => !VIEW_SET_TOUCHES.includes(input)),
    names: (params, before) => arraysOfVisibleCells(before),
    effect: 'view',
    outcome: { views: 'count' },
    // The views copied hold the coloring chosen for the selected one, one still being read included.
    awaitsLoads: true,
    setsViews: true,
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Split the view by ${quote.bare(params.field.key)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Split the view by ${quote.bare(params.field.key)}`
      + `${outcome?.views === undefined ? '' : ` (${formatCountOf(outcome.views, 'view')})`}`,
    code: params => `split_view(${[
      JSON.stringify(params.field.key),
      ...(params.categories === undefined ? [] : [`categories=[${params.categories.map(label => JSON.stringify(label)).join(', ')}]`]),
    ].join(', ')})`,
  }),
  defineAction({
    type: 'view.remove',
    title: 'Remove a view',
    summary: 'Remove (close) a view: a kept view is deleted; the live view (View 1) is hidden and every kept view stays. '
      + 'The last open view cannot be removed; view_clear shows the live view again.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['view'],
      properties: { view: VIEW },
    },
    touches: VIEW_SET_TOUCHES,
    reads: [],
    effect: 'view',
    setsViews: true,
    outcome: { view: 'name', label: 'name' },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Removed ${quote.bare(params.view)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Removed ${viewWords(params.view, outcome?.label, quote)}`,
    code: params => `remove_view(${JSON.stringify(params.view)})`,
  }),
  defineAction({
    type: 'view.rename',
    title: 'Name a view',
    summary: 'Give a view a name of its own, or take it away (null): its row and its pane show it beside its number, a figure\'s '
      + 'panel title after the panel\'s letter ("B. Early"). The view is still named "View N" in actions.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['view', 'name'],
      properties: {
        view: VIEW,
        name: { oneOf: [VIEW_NAME, { type: 'null', description: 'No name: the view is known by its number alone.' }], description: 'The new name, or null for none.' },
      },
    },
    touches: ['views'],
    reads: [],
    effect: 'view',
    outcome: { view: 'name', was: 'name' },
    // Typing a name and correcting it is one step per view.
    coalesce: params => params.view,
    describe: (params, outcome, quote = PLAIN_QUOTE) => (params.name === null ? `Unnamed ${quote.bare(params.view)}` : `Named ${quote.bare(params.view)} ${quote(params.name)}`),
    sentence: (params, outcome, quote = PLAIN_QUOTE) => (params.name === null
      ? `Took the name off ${viewWords(params.view, outcome?.was ?? null, quote)}`
      : `Named ${quote.bare(params.view)} ${quote(params.name)}`),
    code: params => `rename_view(${JSON.stringify(params.view)}, ${params.name === null ? 'None' : JSON.stringify(params.name)})`,
  }),
  defineAction({
    type: 'view.clear',
    title: 'Remove every kept view',
    summary: 'Remove every kept view and show the live view alone (as View 1).',
    group: GROUP,
    params: { type: 'object', additionalProperties: false, properties: {} },
    touches: VIEW_SET_TOUCHES,
    reads: [],
    effect: 'view',
    setsViews: true,
    outcome: { views: 'count' },
    describe: () => 'Removed kept views',
    sentence: (params, outcome) => (
      `Removed every kept view${outcome?.views === undefined ? '' : ` (${formatCountOf(outcome.views, 'view')})`}`
    ),
    code: () => 'clear_views()',
  }),
  defineAction({
    type: 'view.layout.set',
    title: 'Set the view layout',
    summary: 'Show every view together (grid) or the selected view alone (single). The grid puts them side by side where the window is wide enough, else one above the other; layout_sidebar_show (shown: false) hides the sidebar for room.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['layout'],
      properties: { layout: { enum: ['grid', 'single'], description: '"grid" or "single".' } },
    },
    touches: ['views'],
    reads: [],
    effect: 'view',
    outcome: { layout: 'setting' },
    describe: params => (params.layout === 'grid' ? 'Views: side by side' : 'Views: one at a time'),
    sentence: params => (params.layout === 'grid' ? 'Showed the views side by side' : 'Showed the selected view alone'),
    code: params => `set_view_layout(${JSON.stringify(params.layout)})`,
  }),
  defineAction({
    type: 'view.focus',
    title: 'Select a view',
    summary: 'Select the view the sidebar edits and the camera controls drive.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['view'],
      properties: { view: VIEW },
    },
    // The navigation mode shown is the selected view's.
    touches: VIEW_SHOWS_TOUCHES,
    reads: [],
    effect: 'view',
    setsViews: true,
    outcome: { view: 'name', label: 'name' },
    // Clicking through panes is one step.
    coalesce: () => 'focus',
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Selected ${quote.bare(params.view)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Selected ${viewWords(params.view, outcome?.label, quote)}`,
    code: params => `select_view(${JSON.stringify(params.view)})`,
  }),
  defineAction({
    type: 'view.cameras.link',
    title: 'Link cameras',
    summary: 'Let views that show the same embedding share one camera, or give each view its own.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['linked'],
      properties: { linked: { type: 'boolean', description: 'true to link, false to unlink.' } },
    },
    // Linking gives the linked views one camera.
    touches: VIEW_SHOWS_TOUCHES,
    reads: [],
    effect: 'view',
    outcome: { linked: 'setting' },
    describe: params => (params.linked ? 'Cameras: linked' : 'Cameras: separate'),
    sentence: params => (params.linked ? 'Linked the cameras of views of one embedding' : 'Gave each view its own camera'),
    code: params => `link_cameras(${params.linked ? 'True' : 'False'})`,
  }),
  defineAction({
    type: 'view.embedding.set',
    title: 'Show an embedding',
    summary: 'Show one enabled embedding in a view; the view keeps it when the data mapping changes its defaults.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['view', 'embedding'],
      properties: { view: VIEW, embedding: EMBEDDING },
    },
    touches: VIEW_SHOWS_TOUCHES,
    // The embeddings the data mapping enables.
    reads: [],
    context: ['mapping'],
    effect: 'view',
    outcome: { view: 'name', label: 'name', embedding: 'name' },
    supersede: true,
    // As the picker names it ("UMAP · 2D", the outcome's), else by its obsm key and columns.
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Showed ${quote.bare(outcome?.embedding ?? embeddingText(params.embedding))}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Showed ${quote.bare(outcome?.embedding ?? embeddingText(params.embedding))} in ${viewWords(params.view, outcome?.label, quote)}`,
    code: params => `show_embedding(${JSON.stringify(params.view)}, ${JSON.stringify(params.embedding.key)}, [${params.embedding.columns.join(', ')}])`,
  }),
  defineAction({
    type: 'view.embedding.default',
    title: 'Show the default embedding',
    summary: 'Show the dataset\'s default embedding of one dimension in a view; the view follows that default from then on.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['view', 'dimension'],
      properties: { view: VIEW, dimension: DIMENSION_PARAM },
    },
    touches: VIEW_SHOWS_TOUCHES,
    reads: [],
    context: ['mapping'],
    effect: 'view',
    outcome: { view: 'name', label: 'name', embedding: 'name' },
    supersede: true,
    describe: (params, outcome, quote = PLAIN_QUOTE) => (outcome?.embedding === undefined ? `Showed ${params.dimension}D default` : `Showed ${quote.bare(outcome.embedding)}`),
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Showed the ${params.dimension}D default${outcome?.embedding === undefined ? '' : ` (${quote.bare(outcome.embedding)})`} in ${viewWords(params.view, outcome?.label, quote)}`,
    code: params => `show_default_embedding(${JSON.stringify(params.view)}, ${params.dimension})`,
  }),
  defineAction({
    type: 'view.embedding.cycle',
    title: 'Next embedding of a dimension',
    summary: 'The 1, 2 and 3 keys: a view showing another dimension shows this dimension\'s default; one already showing it moves to the next enabled embedding.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false, required: ['view', 'dimension'],
      properties: { view: VIEW, dimension: DIMENSION_PARAM },
    },
    touches: VIEW_SHOWS_TOUCHES,
    reads: [],
    context: ['mapping'],
    effect: 'view',
    outcome: { view: 'name', label: 'name', embedding: 'name', position: 'count', count: 'count' },
    describe: (params, outcome, quote = PLAIN_QUOTE) => `Showed ${outcome?.embedding === undefined ? `the next ${params.dimension}D` : quote.bare(outcome.embedding)}`,
    sentence: (params, outcome, quote = PLAIN_QUOTE) => `Showed ${outcome?.embedding === undefined ? `the next ${params.dimension}D embedding` : quote.bare(outcome.embedding)} in ${viewWords(params.view, outcome?.label, quote)}`,
    code: params => `next_embedding(${JSON.stringify(params.view)}, ${params.dimension})`,
  }),
  defineAction({
    type: 'view.tissue.set',
    title: 'Set how a tissue is shown',
    summary: 'A tissue is an embedding of where the cells lie in a section (obsm["spatial"], "X_spatial", "spatial_…"): it is shown '
      + 'the way up of its image, over that image where the file keeps it (uns["spatial"]), with a scale bar. Say of one obsm array '
      + 'whether it is a tissue, which way its y grows and how many micrometers one of its units is; show or hide the scale bar; '
      + 'draw the image stronger or weaker, or not at all. What is left out stays as it is.',
    group: GROUP,
    params: {
      type: 'object', additionalProperties: false,
      examples: [{ key: 'spatial', y: 'up' }, { key: 'spatial', micrometers: 0.2125 }, { scale_bar: false }, { image_strength: 0.5 }],
      properties: {
        key: { type: 'string', minLength: 1, 'x-array': 'obsm', description: 'The obsm array the next three parameters are about.', examples: ['spatial'] },
        tissue: { type: 'boolean', description: 'true: the array holds the places of the cells in a tissue. false: it is an embedding, drawn with y upwards and no scale bar.' },
        y: { enum: [...TISSUE_Y], description: 'Where the tissue\'s second coordinate grows: "down", as the rows of an image do (what a tissue is shown with until this is said), or "up".' },
        micrometers: {
          oneOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'null' }],
          description: 'The micrometers one unit of the coordinates is (a pixel of the full image, for Visium), or null: what the file says.',
          examples: [0.2125],
        },
        scale_bar: { type: 'boolean', description: 'Whether every view of a tissue, and its figure, carries a scale bar.' },
        image_strength: {
          type: 'number', minimum: 0, maximum: 1,
          description: 'How strong the image of each section is drawn under its cells, on the screen and in figures: 1 as it is, 0 not at all. '
            + 'Images of several sections are drawn once the sections are side by side.',
        },
      },
    },
    touches: ['views'],
    reads: [],
    context: ['mapping'],
    effect: 'view',
    outcome: { shown: 'setting' },
    // A length typed and corrected is one step; another array, or another thing said of it, is a step of its own.
    coalesce: params => `${params.key ?? ''}:${Object.keys(params).sort().join(',')}`,
    describe: (params, outcome, quote = PLAIN_QUOTE) => {
      if (params.key === undefined) {
        return [
          ...(params.scale_bar === undefined ? [] : [`Scale bar ${params.scale_bar ? 'shown' : 'hidden'}`]),
          ...(params.image_strength === undefined ? [] : [tissueImageWords(params.image_strength)]),
        ].join(', ');
      }
      if (params.tissue === false) return `No tissue: ${quote.bare(params.key)}`;
      const said = [];
      if (params.y !== undefined) said.push(`y ${params.y}`);
      if (params.micrometers !== undefined) said.push(params.micrometers === null ? "the file's unit" : `${formatSignificant(params.micrometers, 4)} µm`);
      return `Tissue: ${[quote.bare(params.key), ...said].join(', ')}`;
    },
    sentence: (params, outcome, quote = PLAIN_QUOTE) => {
      const said = params.key === undefined ? [] : [`${quote.bare(`obsm["${params.key}"]`)} as ${outcome?.shown === undefined ? (params.tissue === false ? 'an embedding, not a tissue' : 'a tissue') : tissueWords(outcome.shown)}`];
      if (params.scale_bar !== undefined) said.push(params.scale_bar ? 'a scale bar on every tissue' : 'no scale bar');
      if (params.image_strength !== undefined) said.push(params.image_strength === 0 ? 'no tissue image' : `the tissue image at ${formatPercent(params.image_strength * 100)}`);
      return `Showed ${said.join(', with ')}`;
    },
    code: params => {
      const args = Object.entries(params).map(([name, value]) => {
        const words = value === null ? 'None' : typeof value === 'boolean' ? (value ? 'True' : 'False') : JSON.stringify(value);
        return `${name}=${words}`;
      });
      return `set_tissue(${args.join(', ')})`;
    },
  }),
  defineAction({
    type: 'cells.visibility.set',
    title: 'Hide or show cells',
    summary: 'Hide or show cells one by one in the selected view, on top of every filter.',
    group: 'Cells',
    params: {
      type: 'object', additionalProperties: false, required: ['cells', 'visible'],
      properties: {
        cells: {
          oneOf: [CELLS, { type: 'null', description: 'Every cell.' }],
          description: 'Cells by original position, or null for every cell.',
        },
        visible: { type: 'boolean', description: 'true to show them, false to hide them.' },
      },
    },
    touches: ['visibility'],
    // The view in focus; cells not open are left out.
    reads: [],
    context: ['views', 'cells'],
    effect: 'state',
    outcome: { cells: 'count', not_open: 'count' },
    describe: (params, outcome) => {
      const count = outcome?.cells ?? (params.cells === null ? null : params.cells.length);
      return `${params.visible ? 'Showed' : 'Hid'} ${params.cells === null ? 'every cell' : `${formatCompactCount(count)} ${countNoun(count, 'cell')}`}`;
    },
    sentence: (params, outcome) => {
      const count = outcome?.cells ?? (params.cells === null ? null : params.cells.length);
      return `${params.visible ? 'Showed' : 'Hid'} ${params.cells === null ? 'every cell' : formatCountOf(count, 'cell')}`;
    },
    code: params => `set_visibility(${params.cells === null ? 'None' : `<${formatCountOf(params.cells.length, 'cell')}>`}, visible=${params.visible ? 'True' : 'False'})`,
  }),
]);
