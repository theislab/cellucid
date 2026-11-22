/**
 * The counts-to-clusters tutorial (`user_guide/web_app/h_analysis/
 * 16_tutorial_counts_to_clusters.md` of the documentation) walks workflow 1
 * on the PBMC sample, the file `tests/browser/compute-workflow-counts.spec.mjs`
 * walks and holds to the reference chain run on it
 * (`tests/fixtures/compute/pbmc10k-reference.json`). A result the page
 * quotes is written in bold, and each is one the reference holds: the file's
 * size, the flagged and kept cells, the medians and thresholds of QC flags
 * (back from the log1p and logit scales the rule works on), the selected
 * genes and PCA's first share of the variance. A number the reference does
 * not hold (a cluster count of one run, a gene family's size) is not quoted
 * as a result, since no test would hold it.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';

const REFERENCE = fileURLToPath(new URL('./fixtures/compute/pbmc10k-reference.json', import.meta.url));
const TUTORIAL = path.join(pythonDocsRoot(), 'user_guide', 'web_app', 'h_analysis', '16_tutorial_counts_to_clusters.md');

const count = value => Math.round(value).toLocaleString('en-US');
const percent = share => `${(share * 100).toFixed(1)}%`;
const logistic = value => 1 / (1 + Math.exp(-value));

/** Each number the reference holds, as the page writes it, with what it is. */
function referenceNumbers(reference) {
  const { file, flags, genes, pca } = reference;
  const { thresholds } = flags;
  const flagged = new Set([...flags.outlier, ...flags.mtOutlier]);
  const numbers = new Map([
    [count(file.cells), 'the cells of the file'],
    [count(file.genes), 'the genes of the file'],
    [count(flags.outlier.length), 'the cells outlier flags'],
    [count(flags.mtOutlier.length), 'the cells mt_outlier flags'],
    [count(flagged.size), 'the cells either flag marks'],
    [count(flags.kept), 'the cells no flag marks'],
    [count(genes.n), 'the genes selected'],
    [percent(pca.varianceRatio[0]), 'the first component\'s share of the variance'],
  ]);
  for (const metric of ['log1p_total_counts', 'log1p_n_genes_by_counts']) {
    for (const at of ['median', 'lower', 'upper']) numbers.set(count(Math.expm1(thresholds[metric][at])), `${metric}'s ${at}, back from log1p`);
  }
  for (const at of ['lower', 'upper']) numbers.set(percent(thresholds.pct_counts_in_top_20_genes[at] / 100), `the top-20 share's ${at}`);
  numbers.set(percent(logistic(thresholds.logit_mt_fraction.upper)), 'the mitochondrial share\'s upper bound, back from the logit');
  return numbers;
}

/**
 * Every number written in bold on the page, with the bold text it is in. A
 * figure joined to a letter is part of a name (`10k PBMCs`, `10x Genomics`),
 * not a number.
 */
function boldNumbers(markdown) {
  const found = [];
  for (const [, bold] of markdown.matchAll(/\*\*([^*\n]+)\*\*/g)) {
    for (const [number] of bold.matchAll(/(?<![\w.,])\d[\d,]*(?:\.\d+)?%?(?![\w])/g)) found.push({ number, bold });
  }
  return found;
}

test('the tutorial quotes as results only numbers the reference of its walk holds', t => {
  if (skipAbsentSibling(t, existsSync(TUTORIAL), `the tutorial not present at ${TUTORIAL}`)) return;
  const numbers = referenceNumbers(JSON.parse(readFileSync(REFERENCE, 'utf8')));
  const quoted = boldNumbers(readFileSync(TUTORIAL, 'utf8'));
  assert.ok(quoted.length > 0, 'the tutorial quotes its results in bold');
  const unheld = quoted.filter(({ number }) => !numbers.has(number)).map(({ number, bold }) => `${number} (in "${bold}")`);
  assert.deepEqual(unheld, [], `numbers the tutorial quotes that the reference does not hold:\n${unheld.join('\n')}`);
});

test('the reference\'s numbers are told apart from each other as the page writes them', () => {
  const reference = JSON.parse(readFileSync(REFERENCE, 'utf8'));
  const numbers = referenceNumbers(reference);
  assert.equal(numbers.get('6,521'), 'log1p_total_counts\'s median, back from log1p');
  assert.equal(numbers.get('15.5%'), 'the mitochondrial share\'s upper bound, back from the logit');
  const flagged = boldNumbers('the **10k PBMCs** sample: it flags **915 outliers** and **1,204 cells**, and finds **24 clusters**').map(({ number }) => number);
  assert.deepEqual(flagged, ['915', '1,204', '24'], 'a figure joined to a letter is a name, not a number');
  assert.deepEqual(flagged.filter(number => !numbers.has(number)), ['24'], 'a number the reference holds is found, one it does not is not');
});
