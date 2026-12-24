/**
 * The first-class matrix on the clusterings' fixture (a sub-clustering, a
 * ladder, a gene score, the cell cycle and the dendrogram, beside scanpy's
 * own of each): a test a method and the walks that leave the page
 * (`helpers/compute-first-class-walks.mjs`), and every computation taken
 * back and brought again, the cells read again under a view that wears what
 * was computed.
 *
 * Then what scanpy does with the AnnData saved of Pancreas once the T
 * clusters are refined, a ladder computed, a gene set scored, the cell
 * cycle scored and the dendrogram of its clusters made
 * (`scripts/check-scanpy-reads-copy.py`): `sc.pl.dotplot(…,
 * dendrogram=True)` orders the clusters by the dendrogram written, without
 * computing one; `sc.pl.umap` draws `leiden_R`, the rungs, the score and
 * the phase (Pancreas holds its own S and G2/M scores, so the cell cycle's
 * set is numbered: `phase_2`); and cellucid-python's apply of the saved
 * session to the sample writes every element the copy holds. (cellucid-r's
 * apply of the same methods onto a SingleCellExperiment and a Seurat object,
 * the dendrogram in `metadata(x)` and `misc`, and their reading back, are
 * the matrix's `anndata` walk on the fixture.)
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { CLUSTERING_FIXTURE, fixturesOf } from './helpers/compute-first-class.mjs';
import { act, firstClassTests, openFixture, rowsOf, settled, undoneAndReread } from './helpers/compute-first-class-walks.mjs';
import { WITH_VALUES, shared } from './helpers/history-share.mjs';
import { copyElements, saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { PANCREAS_STORE, openPancreas } from './helpers/pancreas-sample.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { PYTHON, SKIP as PYTHON_SKIP } from '../helpers/anndata-copy-python.mjs';
import { runChild } from '../helpers/sync-child.mjs';

const CHECK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'check-scanpy-reads-copy.py');
/** Pancreas's cells, and the genes its dot plot draws: each endocrine type's own. */
const PANCREAS_CELLS = 3696;
const PANCREAS_GENES = ['Ins1', 'Ins2', 'Gcg', 'Sst', 'Ghrl', 'Neurog3', 'Sox9'];

firstClassTests(test, fixturesOf(import.meta.url));

test('every computation of the clusterings and scores is taken back and brought again, and the cells read again under a view that wears what was computed', async ({ page }) => {
  test.setTimeout(300_000);
  await openFixture(page, CLUSTERING_FIXTURE);
  const computedOf = key => rowsOf(CLUSTERING_FIXTURE).find(row => row.computed.key === key).computed;
  await undoneAndReread(page, CLUSTERING_FIXTURE, { field: computedOf('leiden_R_2'), embedding: { key: 'X_umap' } });
});

test.describe('the clusterings and scores of Pancreas, saved', () => {
  skipWithoutSample(test, 'pancreas');

  test('scanpy orders the dot plot by the dendrogram written and draws each clustering and score, and cellucid-python\'s apply writes what the copy holds', async ({ page, browserName }, testInfo) => {
    test.setTimeout(10 * 60_000);
    const opened = await openPancreas(page, 'compute-first-class-clustering', PANCREAS_CELLS);
    try {
      const made = {};
      for (const [name, type, params] of [
        ['refined', 'compute.leiden', { restrict_to: { field: 'clusters', categories: ['Ductal'] } }],
        ['ladder', 'compute.leiden', { resolutions: [0.5, 1] }],
        ['score', 'compute.score-genes', { gene_list: { name: 'Beta markers', genes: ['Ins1', 'Ins2', 'Pdx1', 'Nkx6-1'] } }],
        ['cycle', 'compute.score-genes-cell-cycle', {}],
        ['dendrogram', 'compute.dendrogram', { groupby: 'clusters' }],
      ]) {
        const outcome = await act(page, type, params);
        expect(outcome.refused, `${type} ${JSON.stringify(params)}`).toBeUndefined();
        await settled(page);
        made[name] = (outcome.rungs ?? [outcome]).flatMap(each => each.arrays);
      }
      const keyOf = (name, slot) => made[name].filter(array => array.slot === slot).map(array => array.key);
      const [refined] = keyOf('refined', 'obs');
      const rungs = keyOf('ladder', 'obs');
      const [score] = keyOf('score', 'obs');
      const cycle = keyOf('cycle', 'obs');
      const [tree] = keyOf('dendrogram', 'uns');
      // Pancreas stores S_score and G2M_score: the cell cycle's set of keys is numbered as one.
      expect({ refined, rungs, score, cycle, tree }).toEqual({
        refined: 'leiden_R', rungs: ['leiden_r0.5', 'leiden'], score: 'Beta markers', cycle: ['S_score_2', 'G2M_score_2', 'phase_2', 'phase_agreement_2'], tree: 'dendrogram_clusters',
      });
      // Shared with every value (it holds no intermediate, so the Save dialog offers no choice of them).
      const session = testInfo.outputPath('pancreas-clustering.cellucid-session');
      await writeFile(session, await shared(page, WITH_VALUES));
      const copy = await saveAnnDataCopy(page, browserName);
      const elements = Object.values(made).flat();
      const held = await copyElements(page, copy, elements);
      expect(elements.filter((_, at) => held[at] === null).map(element => `${element.slot}/${element.key}`), 'every element the walk made is in the copy').toEqual([]);

      if (PYTHON_SKIP !== false) {
        testInfo.annotations.push({ type: 'not run', description: `scanpy's reading of the copy and cellucid-python's apply: ${PYTHON_SKIP}` });
        return;
      }
      const copyPath = testInfo.outputPath('pancreas-clustering.zarr.zip');
      await writeFile(copyPath, copy);
      const run = runChild(PYTHON, [
        '-I', CHECK, copyPath, '--dotplot', 'clusters', ...PANCREAS_GENES, '--color', refined, ...rungs, score, ...cycle,
        '--session', session, '--store', PANCREAS_STORE, '--compare', ...elements.map(({ slot, key }) => `${slot}/${key}`),
      ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      expect(run.status, `${run.stderr}\n${run.stdout}`).toBe(0);
      const read = JSON.parse(run.stdout.trim().split('\n').at(-1));
      console.log(`[compute-first-class-clustering] ${browserName} python: ${JSON.stringify(read)}`);
      // The dot plot read the dendrogram the copy holds, and drew the clusters in its order.
      const { categories } = await act(page, 'field.categories', { field: { source: 'obs', key: 'clusters' } });
      expect({ ...read.dotplot, order: [...read.dotplot.order].sort() }, 'sc.pl.dotplot(…, dendrogram=True) of the copy').toEqual({
        key: tree, drawn: 'drawn', held: true, dendrogram: 'read', order: categories.map(category => category.label).sort(),
      });
      for (const key of [refined, ...rungs, 'phase_2']) {
        expect(read.colored[key], `sc.pl.umap(color='${key}')`).toEqual({ dtype: 'category', categories: expect.any(Array), drawn: 'drawn' });
      }
      for (const key of [score, 'S_score_2', 'G2M_score_2', 'phase_agreement_2']) expect(read.colored[key], `sc.pl.umap(color='${key}')`).toEqual({ dtype: 'float32', drawn: 'drawn' });
      expect(read.colored.phase_2.categories.sort(), 'the phases').toEqual(['G1', 'G2M', 'S']);
      expect(read.applied, 'cellucid-python\'s apply writes every element the copy holds').toEqual({ rows: ['write'], mismatched: [] });
    } finally {
      await opened.close();
    }
  });
});
