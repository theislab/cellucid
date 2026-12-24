/**
 * @fileoverview The tools the chat bar's model is given: the everyday ones
 * whole, the two that find and call every other (`bridge/find-tools.js`),
 * and the chat's own question (`ask.js`).
 *
 * The provider is sent the list with every request of a chat, and reads it
 * before the first word: a list of every tool grows with every method, and
 * what a chat costs with it. This one does not: a new method is found by
 * what its title and summary say, and nothing is added here for it. A tool
 * belongs in the list when most chats need it, which is measured, not
 * judged: how, and what a longer or a shorter list did to the answers, is
 * in the agents' decision record (developer docs 34).
 *
 * @module app/agent/chat/tools
 */

import { ALWAYS_LOAD } from '../bridge/mcp-tools.js';
import { CALL_TOOL, FIND_TOOL, FIND_TOOLS } from '../bridge/find-tools.js';
import { ASK_TOOL } from './ask.js';

/**
 * The tools at least half of the recorded chats called, beside those every
 * agent app shows from the start (an action's `everyday`); and
 * `category_rename`, which a model does not search for while it sees
 * `field_group`, though its description names it.
 */
const OFTEN_CALLED = Object.freeze([
  'analysis_composition_set', 'analysis_differential_get', 'analysis_differential_set', 'analysis_dotplot_set', 'analysis_markers_set',
  'analysis_picture', 'analysis_view_set', 'category_rename',
  'compute_highly_variable_genes', 'compute_leiden', 'compute_neighbors', 'compute_pca',
  'compute_qc_flags', 'compute_qc_metrics', 'compute_result', 'compute_scrublet', 'compute_umap',
  'field_group', 'field_summary', 'figure_export_set', 'figure_page_get', 'figure_page_set', 'figure_panel_add', 'figure_panel_set',
  'filter_category_visibility',
  'history_get', 'history_methods', 'history_note_add', 'history_turn_undo', 'library_list', 'setting_set', 'settings_list', 'views_state',
]);

/** The tools the chat answers itself: none is an action, and none carries anything of the dataset. */
const OWN_TITLES = new Map([ASK_TOOL, FIND_TOOL, CALL_TOOL].map(tool => [tool.name, tool.title]));

/** Whether the chat answers a call of `name` itself: it reads nothing of the dataset and makes no step. */
export const isOwnTool = name => OWN_TITLES.has(name);

/** What a call of `name` is called to the person; `definition`: its action, when it has one. */
export const toolTitle = (name, definition) => definition?.title ?? OWN_TITLES.get(name) ?? name;

/**
 * What the chat's model is given, the same all chat long.
 * @param {ReadonlyArray<object>} every - the catalog's tools (`mcpToolsOf`), which `cellucid_find_tools` finds in
 */
export function chatToolsOf(every) {
  const often = new Set(OFTEN_CALLED);
  const listed = every.filter(tool => often.delete(tool.name) || tool._meta?.[ALWAYS_LOAD] === true);
  if (often.size > 0) throw new RangeError(`The chat's list names tools the catalog has not: ${[...often].join(', ')}`);
  return Object.freeze([...listed, ...FIND_TOOLS, ASK_TOOL]);
}
