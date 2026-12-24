/**
 * Every (i) tip in the interface is complete and points at documentation that
 * exists.
 *
 * - every tip the markup or a component names is in the registry
 *   (assets/js/app/ui/components/info-tips.js), and every registry entry is
 *   used;
 * - every static tip takes its words from the registry, never inline copy;
 * - every entry has a title, a body and at least one docs link whose text
 *   names its target (never a bare URL);
 * - the link list is pinned, so a changed target is a reviewed change;
 * - when the documentation tree is present (the sibling cellucid-python
 *   checkout, or CELLUCID_PYTHON_DOCS), every link resolves to a page that
 *   exists and to a heading anchor on it, computed the way Sphinx computes
 *   section ids.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { absentSibling, pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import {
  DOCS_BASE_URL,
  INFO_TIPS,
  docsUrl,
  renderInfoTip,
} from '../assets/js/app/ui/components/info-tips.js';

import { methodTips } from '../assets/js/app/compute/methods/index.js';
import { INTERACTIVE_SPATIAL_INDEX_POINT_THRESHOLD } from '../assets/js/rendering/viewer.js';
import { parsePage } from './helpers/parsed-page.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const page = parsePage(await readFile(path.join(ROOT, 'index.html'), 'utf8'));

function jsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const relative = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...jsFiles(relative));
    else if (entry.name.endsWith('.js')) out.push(relative);
  }
  return out;
}

const componentSources = await Promise.all(
  jsFiles('assets/js/app').map(async file => [file, await readFile(path.join(ROOT, file), 'utf8')]),
);

// The tips the page names, as its parsed markup holds them.
const staticKeys = page.querySelectorAll('[data-info-tip]').map(element => element.getAttribute('data-info-tip'));
// A component names a tip through `createInfoTip({ tip: '…' })`, a `tip: '…'`
// option of a control builder (field, select field, disclosure), a template's
// `data-info-tip="…"`, or the community panel's `createInfoTooltip(label, key)`.
const componentKeys = componentSources.flatMap(([, source]) => [
  ...[...source.matchAll(/\btip:\s*'([a-z][a-z0-9-]*)'/g)].map(match => match[1]),
  ...[...source.matchAll(/data-info-tip="([a-z][a-z0-9-]*)"/g)].map(match => match[1]),
  ...[...source.matchAll(/createInfoTooltip\('[^']+',\s*'([^']+)'\)/g)].map(match => match[1]),
  // A key handed through a helper's positional argument (the community
  // panel's peer disclosures) is still a named use of the registry.
  ...Object.keys(INFO_TIPS).filter(key => (
    new RegExp(`createPeerDisclosure\\([^)]*'${key}'`).test(source)
  )),
]);

test('every tip the interface names is in the registry, and every entry is used', () => {
  // A row, a method and an option of Compute name their tips through the method registry, not by a literal.
  const used = new Set([...staticKeys, ...componentKeys, ...Object.keys(methodTips())]);
  assert.ok(staticKeys.length >= 35, `the sidebar names its tips (${staticKeys.length})`);
  assert.ok(componentKeys.length >= 8, `components name their tips (${componentKeys.length})`);
  for (const key of used) assert.ok(Object.hasOwn(INFO_TIPS, key), `unknown tip "${key}"`);
  for (const key of Object.keys(INFO_TIPS)) assert.ok(used.has(key), `tip "${key}" is never shown`);
});

test('every static info button opens a registry tip, with no inline copy', () => {
  const buttons = page.querySelectorAll('button.info-btn');
  assert.ok(buttons.length >= 35);
  const live = [];
  for (const button of buttons) {
    const controls = button.getAttribute('aria-controls');
    assert.ok(controls, `#${button.id} names its popover`);
    // Empty, but for the live lines its component keeps current (how a
    // setting was chosen, what a tool needs first).
    const popover = page.getElementById(controls);
    assert.ok(popover !== null && popover.matches('div.info-tooltip[data-info-tip]') && popover.hidden && popover.getAttribute('data-info-tip') !== '',
      `#${controls} is a hidden popover that names its registry tip`);
    assert.equal(popover.textContent.trim(), '', `#${controls} holds no copy of its own`);
    for (const line of popover.children) {
      assert.ok(line.matches('p.info-tip-now[data-info-tip-live], ul.info-tip-now[data-info-tip-live]') && line.children.length === 0, `#${controls}: #${line.id} is a live line, or a list of them`);
      live.push(line.id);
    }
  }
  assert.deepEqual(live.sort(), ['agent-app-needs', 'agent-chat-usage-apart', 'color-by-unlisted', 'dataset-copy-facts', 'dataset-left-out-notes', 'empty-view-notes', 'highlight-tool-hint', 'hp-antialias-status', 'hp-performance-status']);
  assert.deepEqual(page.querySelectorAll('.info-tooltip-content, .info-step'), [], 'tip text lives in the registry only');
});

test('every tip has a title, a body and docs links named by their target', () => {
  for (const [key, tip] of Object.entries(INFO_TIPS)) {
    assert.ok(tip.title.trim().length > 0, `${key}: title`);
    assert.ok(tip.body.length > 0, `${key}: body`);
    const text = tip.body.flatMap(block => (typeof block === 'string' ? [block] : block.list)).join(' ');
    assert.ok(text.length >= 80, `${key}: the tip says enough to be useful (${text.length} chars)`);
    assert.doesNotMatch(text, /https?:\/\//, `${key}: no raw URL in the text`);
    assert.equal(text.split('`').length % 2, 1, `${key}: code spans are balanced`);
    assert.ok(tip.links.length >= 1, `${key}: at least one docs link`);
    for (const link of tip.links) {
      assert.ok(link.label.length >= 3 && link.label.length <= 40, `${key}: link text "${link.label}"`);
      assert.doesNotMatch(link.label, /https?:|docs\.cellucid|\.html/, `${key}: link text names the page, not the URL`);
      assert.match(link.page, /^[a-z]_[a-z0-9_]+\/[a-z0-9_]+$/, `${key}: page path ${link.page}`);
      assert.match(link.anchor, /^[a-z][a-z0-9-]*$/, `${key}: anchor ${link.anchor}`);
      assert.ok(docsUrl(link).startsWith(DOCS_BASE_URL));
    }
  }
});

/** Every distinct link the tips use, pinned. */
const PINNED_LINKS = [
  // Compute's rows, methods and options: the method registry's tips (`methodTips`), each to its section of the guide.
  ...new Set(Object.values(methodTips()).flatMap(tip => tip.links.map(link => `${link.page}#${link.anchor}`))),
  'b_data_loading/13_data_mapping#neighbor-graph',
  'b_data_loading/13_data_mapping#genes-and-expression',
  'b_data_loading/13_data_mapping#expression-values',
  'b_data_loading/13_data_mapping#values-of-proteins',
  'b_data_loading/13_data_mapping#latent-space',
  'b_data_loading/13_data_mapping#vector-fields',
  'b_data_loading/18_open_loom_and_10x#several-samples-as-one-dataset',
  'b_data_loading/21_subsampled_loading#cells-to-open',
  'b_data_loading/21_subsampled_loading#genes-on-a-sample-of-the-cells',
  'b_data_loading/21_subsampled_loading#genes-read-for',
  'b_data_loading/21_subsampled_loading#how-the-cells-are-chosen',
  'f_highlighting_selection/02_selection_tools_document_each_tool#neighbors',
  'a_orientation/03_quick_tour_60_seconds#fast-path-click-by-click',
  'a_orientation/04_ui_glossary_terminology#job-cards',
  'b_data_loading/01_loading_options_overview#at-a-glance',
  'b_data_loading/01_loading_options_overview#fast-path-choose-a-workflow-decision-tree',
  'b_data_loading/01_loading_options_overview#stored-in-this-browser',
  'b_data_loading/01_loading_options_overview#what-a-browser-removes-by-itself',
  'b_data_loading/03_browser_file_picker_tutorial#fast-path-wet-lab-friendly',
  'b_data_loading/03_browser_file_picker_tutorial#hidden-metadata-files',
  'b_data_loading/04_server_tutorial#fast-path-cli',
  'b_data_loading/04_server_tutorial#launch-choices-what-the-viewer-opens-on',
  'b_data_loading/04_server_tutorial#remote-server-access-ssh-tunnel-workflow',
  'b_data_loading/06_dataset_identity_why_it_matters#the-one-sentence-definition',
  'b_data_loading/07_file_format_expectations#a-column-the-browser-cannot-read',
  'b_data_loading/07_file_format_expectations#what-cellucid-reads',
  'b_data_loading/17_open_r_objects#what-is-read',
  'b_data_loading/11_custom_dataset_repository#the-repository-contract',
  'b_data_loading/13_data_mapping#at-a-glance',
  'b_data_loading/13_data_mapping#choose-the-embeddings-views-can-show',
  'b_data_loading/13_data_mapping#dimension-and-columns-of-an-array',
  'b_data_loading/13_data_mapping#the-default-of-each-dimension-and-the-best-guess',
  'b_data_loading/13_data_mapping#several-embeddings-at-once',
  'b_data_loading/14_open_from_link#the-address-bar',
  'b_data_loading/01_loading_options_overview#the-dataset-box',
  'b_data_loading/14_open_from_link#what-you-can-paste',
  'b_data_loading/14_open_from_link#why-a-link-can-be-refused',
  'b_data_loading/16_private_drive_onedrive#google-drive',
  'b_data_loading/16_private_drive_onedrive#onedrive-and-sharepoint',
  'b_data_loading/16_private_drive_onedrive#revoke-access',
  'b_data_loading/16_private_drive_onedrive#what-cellucid-sees-and-keeps',
  'b_data_loading/16_private_drive_onedrive#work-and-school-accounts-administrator-approval',
  'c_core_interactions/01_navigation_modes_orbit_planar_free_fly#each-view-navigates-on-its-own',
  'c_core_interactions/01_navigation_modes_orbit_planar_free_fly#pick-the-right-mode-fast-guidance',
  'c_core_interactions/08_camera_path#the-keyframes-list',
  'c_core_interactions/09_paga_graph_overlay#the-controls',
  'c_core_interactions/10_tissue_sections#the-tissue-block',
  'c_core_interactions/08_camera_path#playback-settings',
  'c_core_interactions/02_camera_controls_advanced#free-fly-controls',
  'c_core_interactions/02_camera_controls_advanced#keyboard-shortcuts-that-affect-camera-navigation',
  'd_fields_coloring_legends/08_cell_info#cost-on-large-datasets',
  'b_data_loading/12_sample_dataset_provenance#what-to-do-with-this',
  'l_sessions_sharing/13_share_links_badges_and_embeds#which-datasets-can-be-shared',
  'l_sessions_sharing/13_share_links_badges_and_embeds#a-link-that-opens-a-session',
  'l_sessions_sharing/13_share_links_badges_and_embeds#open-in-cellucid-badge',
  'l_sessions_sharing/13_share_links_badges_and_embeds#embed-in-a-web-page',
  'd_fields_coloring_legends/08_cell_info#what-the-card-shows',
  'c_core_interactions/03_render_modes_points_vs_volumetric_smoke#choose-the-representation-before-tuning-it',
  'c_core_interactions/03_render_modes_points_vs_volumetric_smoke#points-mode',
  'c_core_interactions/03_render_modes_points_vs_volumetric_smoke#density-ink',
  'c_core_interactions/03_render_modes_points_vs_volumetric_smoke#smoke-controls-exact-current-inventory',
  'c_core_interactions/03_render_modes_points_vs_volumetric_smoke#what-is-rebuilt-and-when',
  'c_core_interactions/03_render_modes_points_vs_volumetric_smoke#what-the-smoke-cloud-shows',
  'c_core_interactions/04_view_layout_live_snapshots_small_multiples#exact-controls',
  'c_core_interactions/04_view_layout_live_snapshots_small_multiples#linked-cameras',
  'c_core_interactions/04_view_layout_live_snapshots_small_multiples#one-view-for-each-condition',
  'c_core_interactions/04_view_layout_live_snapshots_small_multiples#select-and-edit-the-intended-panel',
  'c_core_interactions/05_dimension_switching_1d_2d_3d#keys-1-2-and-3',
  'c_core_interactions/07_screenshots#connectivity-edges',
  'd_fields_coloring_legends/01_field_types_and_sources#categorical-vs-continuous-what-changes-in-the-app',
  'd_fields_coloring_legends/02_field_selector_ux#deleted-fields-panel-restore-vs-delete-for-good',
  'd_fields_coloring_legends/02_field_selector_ux#new-field-from-this-one',
  'd_fields_coloring_legends/02_field_selector_ux#the-one-active-field-rule-obs-vs-gene-expression',
  'd_fields_coloring_legends/03_color_by_behavior#categorical-color-by-discrete-labels',
  'd_fields_coloring_legends/03_color_by_behavior#live-filtering-vs-filter-performance-predictability',
  'd_fields_coloring_legends/03_color_by_behavior#log-scale-coloring-only',
  'd_fields_coloring_legends/03_color_by_behavior#rescale-to-range-contrast-control',
  'd_fields_coloring_legends/04_legend_behavior#categorical-legend-checkboxes-swatches-category-tools',
  'd_fields_coloring_legends/04_legend_behavior#gray-for-zero',
  'd_fields_coloring_legends/04_legend_behavior#log-scale-toggle',
  'd_fields_coloring_legends/04_legend_behavior#small-groups-on-top',
  'e_filtering/01_filtering_mental_model#mental-model-one-sentence',
  'e_filtering/02_outlier_filtering_per_active_field#what-this-filter-is-and-is-not',
  'e_filtering/02_outlier_filtering_per_active_field#stored-or-computed',
  'e_filtering/03_filter_stack_ui_active_filters#practical-path-what-each-control-means-exact-semantics',
  'f_highlighting_selection/02_selection_tools_document_each_tool#tool-overview-choose-quickly',
  'f_highlighting_selection/02_selection_tools_document_each_tool#universal-rules-apply-to-all-tools',
  'f_highlighting_selection/03_highlight_ui#create-categorical-turn-pages-into-a-real-obs-column',
  'f_highlighting_selection/03_highlight_ui#highlight-pages-tabs-alternative-workspaces',
  'h_analysis/01_analysis_mental_model#a-result-keeps-the-cells-it-ran-on',
  'h_analysis/01_analysis_mental_model#what-puts-a-result-out-of-date',
  'h_analysis/02_analysis_ui_overview#page-selection-ui-pages',
  'h_analysis/02_analysis_ui_overview#running-canceling-and-running-again',
  'h_analysis/02_analysis_ui_overview#title-and-axes-of-a-plot',
  'h_analysis/03_analysis_mode_quick_insights#what-quick-mode-is-for-and-what-it-is-not',
  'h_analysis/04_analysis_mode_detailed_analysis#brackets-between-groups',
  'h_analysis/04_analysis_mode_detailed_analysis#choosing-the-right-plot-type',
  'h_analysis/04_analysis_mode_detailed_analysis#one-value-a-sample',
  'h_analysis/04_analysis_mode_detailed_analysis#what-detailed-mode-is-for',
  'h_analysis/04_analysis_mode_detailed_analysis#what-is-compared',
  'h_analysis/05_analysis_mode_correlation_analysis#cells',
  'h_analysis/05_analysis_mode_correlation_analysis#pearson-vs-spearman',
  'h_analysis/05_analysis_mode_correlation_analysis#what-correlation-mode-is-for',
  'h_analysis/06_analysis_mode_differential_expression_de#a-number-as-the-condition',
  'h_analysis/06_analysis_mode_differential_expression_de#adjust-for-other-fields',
  'h_analysis/06_analysis_mode_differential_expression_de#enough-donors',
  'h_analysis/06_analysis_mode_differential_expression_de#filters-and-labels',
  'h_analysis/06_analysis_mode_differential_expression_de#groups-pages-or-categories',
  'h_analysis/06_analysis_mode_differential_expression_de#one-category-against-another',
  'h_analysis/06_analysis_mode_differential_expression_de#paired-samples',
  'h_analysis/06_analysis_mode_differential_expression_de#replicates-pseudobulk',
  'h_analysis/06_analysis_mode_differential_expression_de#several-groups',
  'h_analysis/06_analysis_mode_differential_expression_de#smallest-change-tested',
  'h_analysis/06_analysis_mode_differential_expression_de#statistics-exact-implementation',
  'h_analysis/06_analysis_mode_differential_expression_de#what-de-is-for-in-cellucid',
  'h_analysis/06_analysis_mode_differential_expression_de#which-test-of-the-samples',
  'h_analysis/06_analysis_mode_differential_expression_de#within-compare-inside-some-cells',
  'h_analysis/07_analysis_mode_gene_signature#cells',
  'h_analysis/07_analysis_mode_gene_signature#gene-sets',
  'h_analysis/07_analysis_mode_gene_signature#genes-not-in-the-dataset',
  'h_analysis/07_analysis_mode_gene_signature#group-by-a-field',
  'h_analysis/07_analysis_mode_gene_signature#methods',
  'h_analysis/07_analysis_mode_gene_signature#scores-are-fields',
  'h_analysis/07_analysis_mode_gene_signature#what-a-gene-signature-is-user-facing',
  'h_analysis/08_analysis_mode_genes_panel#excluded-and-selected-genes',
  'h_analysis/08_analysis_mode_genes_panel#expression-matrix',
  'h_analysis/08_analysis_mode_genes_panel#filters',
  'h_analysis/08_analysis_mode_genes_panel#group-by-and-compare-against',
  'h_analysis/08_analysis_mode_genes_panel#groups-and-cells',
  'h_analysis/08_analysis_mode_genes_panel#ranking',
  'h_analysis/08_analysis_mode_genes_panel#small-groups',
  'h_analysis/08_analysis_mode_genes_panel#test',
  'h_analysis/08_analysis_mode_genes_panel#what-marker-genes-is-for',
  'h_analysis/09_exporting_analysis_results#what-a-press-says',
  'h_analysis/12_analysis_mode_composition#adjust-for-other-fields',
  'h_analysis/12_analysis_mode_composition#cell-types-samples-and-condition',
  'h_analysis/12_analysis_mode_composition#cells',
  'h_analysis/12_analysis_mode_composition#compare-each-condition-with-a-reference',
  'h_analysis/12_analysis_mode_composition#display',
  'h_analysis/12_analysis_mode_composition#follow-a-number',
  'h_analysis/12_analysis_mode_composition#paired-samples',
  'h_analysis/12_analysis_mode_composition#tests',
  'h_analysis/12_analysis_mode_composition#what-composition-answers',
  'h_analysis/12_analysis_mode_composition#without-samples',
  'h_analysis/13_analysis_mode_dot_plot#group-by-and-genes',
  'h_analysis/13_analysis_mode_dot_plot#groups-and-cells',
  'h_analysis/13_analysis_mode_dot_plot#layout',
  'h_analysis/13_analysis_mode_dot_plot#numeric-fields',
  'h_analysis/13_analysis_mode_dot_plot#proteins-beside-genes',
  'h_analysis/13_analysis_mode_dot_plot#values',
  'h_analysis/13_analysis_mode_dot_plot#what-a-dot-plot-shows',
  'i_vector_field_velocity/02_enabling_overlay_and_selecting_field#availability-states',
  'i_vector_field_velocity/03_core_parameters_document_exact_ui_labels#exact-labels-ranges-and-initial-values',
  'j_community_annotation/01_annotator_guide#connect-to-the-annotation-repo-first-time',
  'j_community_annotation/01_annotator_guide#publish-your-work-direct-push-vs-pull-request',
  'j_community_annotation/01_annotator_guide#pull-latest-what-it-does-and-why-it-matters',
  'j_community_annotation/02_author_guide#build-a-consensus-column-optional-local',
  'j_community_annotation/02_author_guide#export-a-consensus-snapshot-for-downstream-tools',
  'j_community_annotation/02_author_guide#merge-duplicate-suggestions-moderation',
  'j_community_annotation/02_author_guide#tune-consensus-rules-per-column',
  'j_community_annotation/03_ui_reference#consensus-snapshot-local-cache',
  'j_community_annotation/03_ui_reference#annotated-columns-author-only',
  'j_community_annotation/03_ui_reference#profile-optional-and-your-identity-modal',
  'j_community_annotation/index#how-consensus-is-computed',
  'j_community_annotation/index#quickstart-choose-your-path',
  'j_community_annotation/index#where-data-lives-local-vs-github',
  'k_figure_export/02_export_ui_walkthrough#download-options-and-large-dataset-strategies',
  'k_figure_export/02_export_ui_walkthrough#fast-path-export-a-decent-figure-in-2-minutes',
  'k_figure_export/02_export_ui_walkthrough#framing-overlay-crop-mental-model',
  'k_figure_export/02_export_ui_walkthrough#preview-vs-export',
  'k_figure_export/02_export_ui_walkthrough#style-controls-that-affect-export-readability',
  'k_figure_export/02_export_ui_walkthrough#titles-captions-legends-axes',
  'k_figure_export/03_export_formats_and_renderers#decision-table-choose-the-right-mode',
  'k_figure_export/10_figure_page#a-panel-keeps-its-picture',
  'k_figure_export/10_figure_page#the-layout',
  'l_sessions_sharing/02_what_gets_saved_and_restored#quick-summary-read-this-if-you-only-have-60-seconds',
  'l_sessions_sharing/03_save_restore_ux#which-save-do-i-need',
  'l_sessions_sharing/04_official_sample_states#for-your-own-catalog',
  'n_benchmarking_performance/02_performance_considerations_what_gets_slow_and_why#rendering-points-measured',
  'n_benchmarking_performance/03_large_dataset_best_practices#fast-path-large-dataset-survival-checklist-copy-paste-mental-defaults',
  'n_benchmarking_performance/05_benchmark_tools#analyze-performance-why-is-it-slow',
  'n_benchmarking_performance/05_benchmark_tools#copy-situation-report-use-this-for-bug-reports',
  'n_benchmarking_performance/05_benchmark_tools#data-patterns-how-to-choose',
  'n_benchmarking_performance/05_benchmark_tools#quick-start-3-minutes',
  'n_benchmarking_performance/06_edge_cases_performance#edge-case-multiview-on-a-large-dataset',
  'n_benchmarking_performance/06_edge_cases_performance#edge-case-two-settings-changed-themselves-when-you-opened-another-dataset',
  'o_accessibility_privacy_security/02_privacy_model#origin-private-file-system-dataset-derived-kept-across-visits',
  'm_state_history/01_the_history#delete-one-step',
  'm_state_history/01_the_history#steps-of-agents-and-notebooks',
  'o_accessibility_privacy_security/02_privacy_model#sessionstorage-per-tab-clears-when-the-tab-closes',
  'o_accessibility_privacy_security/02_privacy_model#localstorage-persists-until-cleared',
  'b_data_loading/01_loading_options_overview#my-datasets',
  'o_accessibility_privacy_security/02_privacy_model#indexeddb-larger-local-cache-persists-until-cleared',
  'm_state_history/01_the_history#undo-and-redo',
  'm_state_history/02_branches_histories_and_comparing#branches',
  'm_state_history/02_branches_histories_and_comparing#compare-two-steps',
  'm_state_history/03_saved_states_and_autosave#continue-where-you-left-off',
  'm_state_history/04_tour_methods_and_report#copy-methods-paragraph',
  'm_state_history/04_tour_methods_and_report#play-as-a-tour',
  'm_state_history/04_tour_methods_and_report#print-report',
  'd_fields_coloring_legends/04_legend_behavior#keep-only-some-cells-of-a-category-the-count',
  'd_fields_coloring_legends/04_legend_behavior#choose-a-palette',
  'd_fields_coloring_legends/04_legend_behavior#the-order-of-categories',
  'o_accessibility_privacy_security/02_privacy_model#what-goes-over-the-network-and-why',  'm_state_history/01_the_history#the-history-graph',
  'm_state_history/02_branches_histories_and_comparing#the-branch-map',
  'm_state_history/03_saved_states_and_autosave#the-open-dialog',
  'm_state_history/05_recording_groups_notes_and_cleanup#history-settings',
  'm_state_history/05_recording_groups_notes_and_cleanup#recently-deleted',
  'm_state_history/06_sharing_and_replay#replay-a-history-on-another-dataset',
  'm_state_history/06_sharing_and_replay#save-anndata-with-this-state',
  'm_state_history/06_sharing_and_replay#save-a-history',
  'g_agents/01_chat_bar#settings',
  'g_agents/01_chat_bar#turns',
  'h_analysis/20_gene_set_library#what-the-library-is',
  'h_analysis/20_gene_set_library#your-own-file',
  'h_analysis/21_analysis_mode_enrichment#gene-sets-and-networks',
  'h_analysis/21_analysis_mode_enrichment#genes',
  'h_analysis/21_analysis_mode_enrichment#method',
  'h_analysis/21_analysis_mode_enrichment#reading-the-numbers',
  'h_analysis/21_analysis_mode_enrichment#test',
  'h_analysis/21_analysis_mode_enrichment#the-plot',
  'h_analysis/21_analysis_mode_enrichment#the-result-it-reads',
  'h_analysis/21_analysis_mode_enrichment#what-enrichment-shows',
  'h_analysis/22_analysis_mode_communication#interactions',
  'h_analysis/22_analysis_mode_communication#interactions-shown',
  'h_analysis/22_analysis_mode_communication#pairs-of-types',
  'h_analysis/22_analysis_mode_communication#reading-the-ranks',
  'h_analysis/22_analysis_mode_communication#two-conditions-side-by-side',
  'h_analysis/22_analysis_mode_communication#what-communication-shows',
  'h_analysis/23_analysis_mode_samples#cells',
  'h_analysis/23_analysis_mode_samples#how-it-is-computed',
  'h_analysis/23_analysis_mode_samples#samples-cell-types-and-fields',
  'h_analysis/23_analysis_mode_samples#what-samples-answers',
  'h_analysis/24_analysis_mode_genome_heatmap#choosing-what-is-drawn',
  'h_analysis/24_analysis_mode_genome_heatmap#reading-the-picture',
  'h_analysis/24_analysis_mode_genome_heatmap#what-the-genome-heatmap-shows',
  'h_analysis/25_analysis_mode_compare_results#reading-the-plot',
  'h_analysis/25_analysis_mode_compare_results#the-heatmap-of-all',
  'h_analysis/25_analysis_mode_compare_results#what-is-compared',
  'h_analysis/25_analysis_mode_compare_results#what-it-is-for',
  'h_analysis/25_analysis_mode_compare_results#why-two-lists-are-not-a-difference',
  'h_analysis/26_analysis_mode_clones#what-clones-answers',
  'h_analysis/26_analysis_mode_clones#clones-groups-and-samples',
  'h_analysis/26_analysis_mode_clones#the-numbers-of-clones',
  'h_analysis/26_analysis_mode_clones#the-test-of-clones',
  'g_agents/01_chat_bar#what-a-chat-costs',
  'g_agents/01_chat_bar#what-is-sent-sent',
  'g_agents/02_use_cellucid_in_your_ai_app#approve-it-once',
  'g_agents/02_use_cellucid_in_your_ai_app#what-the-relay-carries-and-keeps',
  'g_agents/02_use_cellucid_in_your_ai_app#your-app',
  'g_agents/03_permissions_and_what_agents_see#permissions',
  'g_agents/03_permissions_and_what_agents_see#what-agents-are-sent',
  'd_fields_coloring_legends/02_field_selector_ux#add-facts-from-a-table',
  'd_fields_coloring_legends/02_field_selector_ux#combine-two-categorical-fields',
  'd_fields_coloring_legends/02_field_selector_ux#cut-a-numeric-field-into-ranges',
  'd_fields_coloring_legends/02_field_selector_ux#group-categories-into-a-new-field',
  // The keyboard shortcuts page, generated from the shortcut table.
  'o_accessibility_privacy_security/03_keyboard_shortcuts#categories-groups-and-genes',
  'o_accessibility_privacy_security/03_keyboard_shortcuts#moving-by-keys',
];

const usedLinks = [...new Set(Object.values(INFO_TIPS).flatMap(tip => tip.links.map(link => `${link.page}#${link.anchor}`)))].sort();

test('the docs links are the pinned, reviewed set', () => {
  assert.deepEqual(usedLinks, [...PINNED_LINKS].sort());
});

// ---------------------------------------------------------------------------
// Resolution against the documentation source, when it is checked out.
// ---------------------------------------------------------------------------

const DOCS_ROOT = pythonDocsRoot();
const WEB_APP_DOCS = path.join(DOCS_ROOT, 'user_guide', 'web_app');

/** The text a Markdown heading renders to: markup removed, link text kept. */
function headingText(markdown) {
  return markdown
    .replace(/\{[a-z]+\}`([^`<]*?)(?:\s*<[^>]*>)?`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*|__|\*/g, '')
    .trim();
}

/** docutils `make_id`: the section id Sphinx gives a heading. */
function sectionId(text) {
  const ascii = text
    .normalize('NFKD')
    .replace(/[^\x00-\x7f]/g, '')
    .toLowerCase()
    .split(/\s+/)
    .join(' ');
  return ascii.replace(/[^a-z0-9]+/g, '-').replace(/^[-0-9]+|-+$/g, '');
}

async function headingIds(page) {
  const markdown = await readFile(path.join(WEB_APP_DOCS, `${page}.md`), 'utf8');
  const ids = new Set();
  let fence = null;
  for (const line of markdown.split('\n')) {
    const fenceMatch = /^(`{3,}|~{3,}|:{3,})/.exec(line);
    if (fenceMatch) {
      if (fence === null) fence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) ids.add(sectionId(headingText(heading[2])));
  }
  return ids;
}

test('every docs link resolves to a page and heading in the documentation', async t => {
  if (skipAbsentSibling(t, existsSync(WEB_APP_DOCS), `documentation tree not present at ${DOCS_ROOT}`)) return;
  const missing = [];
  for (const link of usedLinks) {
    const [page, anchor] = link.split('#');
    if (!existsSync(path.join(WEB_APP_DOCS, `${page}.md`))) {
      missing.push(`${page}.md does not exist`);
      continue;
    }
    if (!(await headingIds(page)).has(anchor)) missing.push(`${page} has no heading #${anchor}`);
  }
  assert.deepEqual(missing, []);
});

test('a live line in a tooltip stays, first under the title, when its tip is drawn', () => {
  const make = (tag, documentRef) => {
    const node = {
      tagName: tag,
      ownerDocument: documentRef,
      children: [],
      dataset: {},
      attributes: new Map(),
      className: '',
      textContent: '',
      setAttribute(name, value) { this.attributes.set(name, value); },
      appendChild(child) {
        if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
        child.parent = this;
        this.children.push(child);
        return child;
      },
      append(...children) { for (const child of children) this.appendChild(child); },
      replaceChildren(...children) {
        this.children = [];
        for (const child of children) this.appendChild(child);
      },
      querySelectorAll(selector) {
        assert.equal(selector, '[data-info-tip-live]');
        const found = [];
        const walk = element => {
          for (const child of element.children ?? []) {
            if (child.attributes?.has('data-info-tip-live')) found.push(child);
            walk(child);
          }
        };
        walk(this);
        return found;
      },
    };
    return node;
  };
  const documentRef = {
    createElement: tag => make(tag, documentRef),
    createTextNode: text => ({ textContent: text }),
  };
  const popover = make('div', documentRef);
  const line = make('p', documentRef);
  line.setAttribute('data-info-tip-live', '');
  line.textContent = 'Chosen automatically: 1,000 cells in 2D.';
  popover.appendChild(line);
  renderInfoTip(popover, 'antialiasing');
  const [content] = popover.children;
  assert.equal(content.children[0].className, 'info-tip-header');
  assert.equal(content.children[1], line, 'the live line is the same element, kept');
  renderInfoTip(popover, 'antialiasing');
  assert.equal(popover.children[0].children[1], line, 'and survives a second drawing');
});

test('the cell-info tip and page state the spatial-index threshold the viewer uses', async () => {
  // The viewer builds a spatial index in a worker for every view of
  // INTERACTIVE_SPATIAL_INDEX_POINT_THRESHOLD cells or more.
  const threshold = INTERACTIVE_SPATIAL_INDEX_POINT_THRESHOLD.toLocaleString('en-US');
  const tip = INFO_TIPS['cell-info'].body.filter(block => typeof block === 'string').join('\n');
  assert.match(tip, new RegExp(`view of ${threshold} cells or more`));
  const pagePath = path.join(WEB_APP_DOCS, 'd_fields_coloring_legends/08_cell_info.md');
  if (!absentSibling(existsSync(pagePath), `${pagePath} is not there`)) {
    assert.match(await readFile(pagePath, 'utf8'), new RegExp(`view of ${threshold} cells`));
  }
});
