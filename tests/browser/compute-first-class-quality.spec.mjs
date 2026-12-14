/**
 * The first-class matrix on the quality fixture (doublets by sample, layout
 * quality of two layouts compared, label purity, label propagation,
 * labeling agreement, batch mixing and condition enrichment, beside the
 * file's own twin of each): a test a method and the walks that leave the
 * page (`helpers/compute-first-class-walks.mjs`), and every computation
 * taken back and brought again, the cells read again under a view that
 * wears what was computed.
 *
 * Then what scanpy does with the AnnData saved of Pancreas once its
 * doublets are scored (one sample), its UMAP's quality compared with its
 * other dimension, and the purity, the propagation and the agreement of its
 * clusters computed (`scripts/check-scanpy-reads-copy.py`):
 * `sc.pl.scrublet_score_distribution` reads the doublets' scores and record,
 * `sc.pl.umap` draws every column written, and cellucid-python's apply of
 * the saved session to the sample writes every element the copy holds.
 * (Batch mixing and condition enrichment need a sample field Pancreas does
 * not hold: anndata's reading of them and both packages' applies are the
 * matrix's `anndata` walk on the fixture, and scanpy draws them in
 * cellucid-python's golden test.)
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './helpers/test.mjs';
import { QUALITY_FIXTURE, fixturesOf } from './helpers/compute-first-class.mjs';
import { act, firstClassTests, openFixture, rowsOf, settled, undoneAndReread } from './helpers/compute-first-class-walks.mjs';
import { WITH_VALUES, shared } from './helpers/history-share.mjs';
import { copyElements, saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { PANCREAS_STORE, openPancreas } from './helpers/pancreas-sample.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { PYTHON, SKIP as PYTHON_SKIP } from '../helpers/anndata-copy-python.mjs';
import { runChild } from '../helpers/sync-child.mjs';

const CHECK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'check-scanpy-reads-copy.py');
/** Pancreas's cells. */
const PANCREAS_CELLS = 3696;

firstClassTests(test, fixturesOf(import.meta.url));

test('every quality check and graph tool is taken back and brought again, and the cells read again under a view that wears what was computed', async ({ page }) => {
  test.setTimeout(300_000);
  await openFixture(page, QUALITY_FIXTURE);
  const computedOf = key => rowsOf(QUALITY_FIXTURE).find(row => row.computed.key === key).computed;
  await undoneAndReread(page, QUALITY_FIXTURE, { field: computedOf('annotation_propagated_2'), embedding: { key: 'X_umap' } });
});

test.describe('the quality checks of Pancreas, saved', () => {
  skipWithoutSample(test, 'pancreas');

  test('scanpy draws the doublets\' scores by their record and every column written, and cellucid-python\'s apply writes what the copy holds', async ({ page, browserName }, testInfo) => {
    test.setTimeout(10 * 60_000);
    const opened = await openPancreas(page, 'compute-first-class-quality', PANCREAS_CELLS);
    try {
      const made = {};
      for (const [name, type, params] of [
        ['doublets', 'compute.scrublet', { batch_key: false }],
        ['layout', 'compute.layout-quality', { basis: 'X_umap', basis2: null, split: true }],
        ['purity', 'compute.label-purity', { labels: 'clusters' }],
        ['propagation', 'compute.label-propagation', { labels: 'clusters', unlabeled: { field: 'clusters', categories: ['Ductal'] } }],
        ['agreement', 'compute.label-agreement', { labels: 'clusters', reference: 'clusters_coarse' }],
      ]) {
        const outcome = await act(page, type, params);
        expect(outcome.refused, `${type} ${JSON.stringify(params)}`).toBeUndefined();
        await settled(page);
        made[name] = outcome.arrays;
      }
      const keyOf = (name, slot) => made[name].filter(array => array.slot === slot).map(array => array.key);
      // Pancreas stores none of these keys: each is the one scanpy (or the method) names it.
      expect({
        doublets: [...keyOf('doublets', 'obs'), ...keyOf('doublets', 'uns')], layout: keyOf('layout', 'obs'), purity: keyOf('purity', 'obs'),
        propagation: keyOf('propagation', 'obs'), agreement: [...keyOf('agreement', 'obs'), ...keyOf('agreement', 'uns')],
      }).toEqual({
        doublets: ['doublet_score', 'predicted_doublet', 'scrublet'],
        layout: ['umap_quality', 'umap_torn', 'umap_crushed', 'umap_3d_quality', 'umap_vs_umap_3d_quality', 'umap_3d_torn', 'umap_3d_crushed'],
        purity: ['clusters_purity'], propagation: ['clusters_propagated', 'clusters_propagated_confidence'],
        agreement: ['clusters_vs_clusters_coarse_agreement', 'clusters_vs_clusters_coarse_agreement'],
      });
      const session = testInfo.outputPath('pancreas-quality.cellucid-session');
      await writeFile(session, await shared(page, WITH_VALUES));
      const copy = await saveAnnDataCopy(page, browserName);
      const elements = Object.values(made).flat();
      const held = await copyElements(page, copy, elements);
      expect(elements.filter((_, at) => held[at] === null).map(element => `${element.slot}/${element.key}`), 'every element the walk made is in the copy').toEqual([]);

      if (PYTHON_SKIP !== false) {
        testInfo.annotations.push({ type: 'not run', description: `scanpy's reading of the copy and cellucid-python's apply: ${PYTHON_SKIP}` });
        return;
      }
      const copyPath = testInfo.outputPath('pancreas-quality.zarr.zip');
      await writeFile(copyPath, copy);
      const columns = elements.filter(element => element.slot === 'obs').map(element => element.key);
      const run = runChild(PYTHON, [
        '-I', CHECK, copyPath, '--scrublet', '--color', ...columns,
        '--session', session, '--store', PANCREAS_STORE, '--compare', ...elements.map(({ slot, key }) => `${slot}/${key}`),
      ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      expect(run.status, `${run.stderr}\n${run.stdout}`).toBe(0);
      const read = JSON.parse(run.stdout.trim().split('\n').at(-1));
      console.log(`[compute-first-class-quality] ${browserName} python: ${JSON.stringify(read)}`);
      // One sample: scanpy's plot reads the record of the whole, one row, its threshold the one Cellucid found.
      expect(read.scrublet, 'sc.pl.scrublet_score_distribution of the copy').toEqual({ drawn: 'drawn', rows: 1, batched_by: null, thresholds: { '': expect.any(Number) } });
      for (const key of columns) expect(read.colored[key].drawn, `sc.pl.umap(color='${key}')`).toBe('drawn');
      expect(read.colored.predicted_doublet.dtype, 'every cell has a call: scanpy\'s booleans').toBe('bool');
      expect(read.colored.clusters_propagated.dtype, 'the labels carried over, a categorical').toBe('category');
      expect(read.applied, 'cellucid-python\'s apply writes every element the copy holds').toEqual({ rows: ['write'], mismatched: [] });
    } finally {
      await opened.close();
    }
  });
});
