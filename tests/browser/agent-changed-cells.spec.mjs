/**
 * A conversation in which the cells, the map and the names change under what
 * the agent made before, with the scripted model in the chat bar
 * (`app/agent/providers/scripted.js`) on Pancreas (3,696 cells):
 *
 * - it clusters every cell, then the endocrine cells alone under the same
 *   name: the answer says what that takes the place of, and Undo has it back;
 * - it names groups, computes a map and shows it: the names stand on the map
 *   made after them; the cells of one hidden and another renamed, the hidden
 *   one's name stays away, on the screen and in a figure of it;
 * - it sorts some cells by pseudotime, computes the PCA again and sorts them
 *   anew: the graph and the diffusion map are made again first, and the new
 *   order is of the data as they are;
 * - it clears a highlight an open analysis is drawn from: one step, taken
 *   back by one Undo with its cells.
 */
import { expect, test } from './helpers/test.mjs';
import { callsOfChat, installScriptedModel, observeProductErrors, openChat, queueReplies, sayAllowing, stepFacts } from './helpers/agent-chat.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { openPancreas } from './helpers/pancreas-sample.mjs';
import { resultLine } from './helpers/result-line.mjs';

const CELLS = 3696;
const CLUSTERS = Object.freeze({ source: 'obs', key: 'clusters' });
const MINE = Object.freeze({ source: 'obs', key: 'lineage' });
const NO_CELLS = 'No cells in these groups.';
const ENDOCRINE = Object.freeze(['Alpha', 'Beta', 'Delta', 'Epsilon']);

/** The person says `text`, the model makes `calls`, each once the one before is answered: their results. */
async function ask(page, text, calls) {
  const before = (await callsOfChat(page)).length;
  await queueReplies(page, [...calls.map(([name, args]) => ({ calls: [{ name, args }] })), { text: 'Done.' }]);
  await sayAllowing(page, text);
  const answered = (await callsOfChat(page)).slice(before);
  expect(answered.map(({ name, isError, text }) => [name, isError === true ? text : 'answered'])).toEqual(calls.map(([name]) => [name, 'answered']));
  return answered.map(({ data }) => data);
}

/** The names standing on the map. */
const namesShown = page => page.evaluate(() => [...document.querySelectorAll('.centroid-label')]
  .filter(label => label.style.display !== 'none').map(label => label.textContent).sort());

const highlighted = page => page.evaluate(() => window._cellucidState.getTotalHighlightedCellCount());

test.describe('an agent whose cells, map and names change', () => {
  skipWithoutSample(test, 'pancreas');

  test('says what a run replaces, keeps names on a new map and off hidden cells, sorts cells anew after a new PCA, and clears a highlight an analysis uses', async ({ page }) => {
    test.setTimeout(600_000);
    const errors = observeProductErrors(page);
    await page.addInitScript(installScriptedModel);
    const server = await openPancreas(page, 'agent-changed-cells', CELLS);
    await openChat(page);

    await test.step('clusters of a part, under the name of every cell\'s, say what they take the place of', async () => {
      const [, , all, part] = await ask(page, 'Cluster these cells, then the endocrine ones on their own.', [
        ['compute_pca', {}],
        ['compute_neighbors', {}],
        ['compute_leiden', { show: true }],
        ['compute_leiden', { cells: { field: 'clusters', categories: [...ENDOCRINE] }, show: true }],
      ]);
      expect((all.result.notes ?? []).join(' ')).not.toContain('takes the place');
      expect((part.result.notes ?? []).filter(note => note.includes('takes the place'))).toEqual([
        expect.stringMatching(/^leiden takes the place of the one computed on 3,696 cells; this one is of [\d,]+\. Undo brings the earlier one back/),
      ]);
      await ask(page, 'Undo that, I want the clusters of every cell.', [['history_undo', {}]]);
      const [{ categories, missing }] = await ask(page, 'How many cells are in each?', [['field_categories', { field: { source: 'obs', key: 'leiden' } }]]);
      // A cell with no edge to another is in no cluster, and is counted as such.
      expect(categories.reduce((sum, { cells }) => sum + cells, missing)).toBe(CELLS);
    });

    await test.step('names given on one map stand on a map computed after them, and only over cells that are shown', async () => {
      await ask(page, 'Call the endocrine cells Endocrine and the ductal ones Ductal, and show me the names on a new UMAP.', [
        ['field_group', { field: CLUSTERS, name: MINE.key, groups: [{ label: 'Endocrine', categories: [...ENDOCRINE] }, { label: 'Ductal cells', categories: ['Ductal'] }], rest: 'Progenitors' }],
        ['color_by', { field: CLUSTERS }],
        ['setting_set', { setting: 'toggle-centroid-labels', value: true }],
        ['compute_umap', { key_added: 'X_umap_new', show: true }],
        ['color_by', { field: MINE }],
      ]);
      await expect.poll(() => namesShown(page)).toEqual(['Ductal cells', 'Endocrine', 'Progenitors']);
      const [, , picture] = await ask(page, 'Hide the endocrine cells and call the ductal ones Ducts.', [
        ['filter_category_visibility', { field: CLUSTERS, categories: [...ENDOCRINE], visible: false }],
        ['category_rename', { field: MINE, category: 'Ductal cells', name: 'Ducts' }],
        ['view_picture', { width: 640, height: 480 }],
      ]);
      expect(picture).not.toBeNull();
      await expect.poll(() => namesShown(page)).toEqual(['Ducts', 'Progenitors']);
      // What a figure writes on the map: the names the state gives it for the view.
      expect(await page.evaluate(() => window._cellucidState.getCentroidsForView('live').labels
        .filter(({ alpha }) => alpha > 0).map(({ el }) => el.textContent).sort())).toEqual(['Ducts', 'Progenitors']);
      await ask(page, 'Show them again.', [['filter_category_visibility', { field: CLUSTERS, categories: [...ENDOCRINE], visible: true }]]);
    });

    await test.step('a pseudotime asked again after a new PCA has its graph and its diffusion map made again first', async () => {
      const sorted = { cells: { field: 'clusters', categories: ['Ngn3 high EP', 'Pre-endocrine'] }, root: { field: 'clusters', category: 'Ngn3 high EP' } };
      // Pancreas has a PCA and a graph of its own; these are the agent's, and the next steps read its graph.
      await ask(page, 'Make a graph from a PCA of your own, use it from now on and sort the progenitors by pseudotime.', [
        ['compute_pca', { key_added: 'own_pca' }], ['compute_neighbors', { use_rep: 'own_pca', key_added: 'own' }], ['mapping_set', { knn: 'own_connectivities' }],
        ['compute_dpt', { ...sorted, key_added: 'first' }],
      ]);
      const before = (await stepFacts(page)).length;
      const results = await ask(page, 'Take 30 components for it and sort them again.', [
        ['compute_pca', { n_comps: 30, key_added: 'own_pca' }], ['compute_dpt', { ...sorted, key_added: 'second' }], ['compute_list', {}],
      ]);
      expect((await stepFacts(page)).slice(before).map(({ type }) => type)).toEqual(['compute.pca', 'compute.neighbors', 'compute.diffmap', 'compute.dpt']);
      const states = Object.fromEntries(results.at(-1).results.map(({ result, state }) => [result, state]));
      expect([states['obsm/X_diffmap'], states['obs/dpt_pseudotime_second']]).toEqual(['ready', 'ready']);
      expect(states['obs/dpt_pseudotime_first']).not.toBe('ready');
    });

    await test.step('a highlight an open analysis is drawn from is cleared in one step, and one Undo brings its cells back', async () => {
      await ask(page, 'Highlight the alpha cells and draw their Gcg by cluster.', [
        ['highlight_category', { field: CLUSTERS, categories: ['Alpha'], page: 'Alphas' }],
        ['analysis_detailed_set', { variable: { type: 'gene_expression', key: 'Gcg' }, options: { cells: 'page:Alphas', groupBy: 'clusters' }, plot: 'violinplot' }],
      ]);
      const alphas = await highlighted(page);
      expect(alphas).toBeGreaterThan(0);
      const before = (await stepFacts(page)).length;
      await ask(page, 'Clear the highlight.', [['highlight_clear_all', {}]]);
      expect(await highlighted(page)).toBe(0);
      expect((await stepFacts(page)).slice(before).map(({ type }) => type)).toEqual(['highlight.clear-all']);
      // The analysis is run again of the emptied page and says so; with the cells back it is drawn again.
      const line = resultLine(page.locator('#analysis-panel-detailed'));
      await expect(line).toHaveText(/^Failed after /);
      await expect(page.locator('.notification', { hasText: NO_CELLS })).toBeVisible();
      await ask(page, 'No, bring it back.', [['history_undo', {}]]);
      expect(await highlighted(page)).toBe(alphas);
      await expect(line).not.toHaveText(/^Failed after /);
    });

    // A run refused for want of cells is written to the console too.
    expect(errors.filter(error => !error.includes(NO_CELLS))).toEqual([]);
    await server.close();
  });
});
