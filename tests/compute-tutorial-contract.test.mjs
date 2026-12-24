/**
 * The tutorials of Compute (`user_guide/web_app/h_analysis/` of the
 * documentation) each walk a workflow that a browser spec walks and holds to
 * a reference made offline. A result the page quotes is written in bold, and
 * each is one its reference holds; a number the reference does not hold (a
 * cluster count of one run, a gene family's size) is not quoted as a result,
 * since no test would hold it.
 *
 * - Counts to clusters (`16_tutorial_counts_to_clusters.md`): workflow 1 on
 *   the PBMC sample (`tests/browser/compute-workflow-counts.spec.mjs`, held to
 *   `tests/fixtures/compute/pbmc10k-reference.json`): the file's size, the
 *   flagged and kept cells, the medians and thresholds of QC flags (back from
 *   the log1p and logit scales the rule works on), the selected genes and
 *   PCA's first share of the variance.
 * - A trajectory on Pancreas (`17_tutorial_trajectory_pancreas.md`):
 *   workflow 2 (`tests/browser/compute-workflow-trajectory.spec.mjs`, held to
 *   the trajectory references `tests/fixtures/compute/trajectory-reference/`
 *   and the velocity check's bars): the file's size and clusters, the root
 *   and the cells it does not reach, the diffusion map's components, the
 *   velocity shares of scanpy's DPT and of Palantir from that root, the bars
 *   the app's pseudotimes are held to, and PAGA's pairs joined and its edges
 *   at each threshold.
 *   Its Python is code that ran: each line of a scanpy or Palantir block is a
 *   line Compute answers that ran in scanpy and Palantir on Pancreas
 *   (`method-lines.json`), or one the walk runs on the copy it saved; each
 *   call of a notebook's viewer names an action and only its parameters.
 * - Surface proteins (`27_tutorial_surface_proteins.md`): the sample with
 *   surface proteins, whose raw droplets dsb was run on
 *   (`tests/fixtures/compute/dsb-reference/`): its proteins, their isotype
 *   controls and the empty droplets of its raw file.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { pythonDocsRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { toolNameOf } from '../assets/js/app/actions/catalog.js';
import { VELOCITY_BARS } from './helpers/velocity-check.mjs';
import { SCANPY_READS_THE_COPY } from './helpers/pancreas-trajectory.mjs';

const json = relative => JSON.parse(readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8'));
const TUTORIALS_ROOT = path.join(pythonDocsRoot(), 'user_guide', 'web_app', 'h_analysis');

const count = value => Math.round(value).toLocaleString('en-US');
const percent = share => `${(share * 100).toFixed(1)}%`;
/** A share of cells as the trajectory tutorial writes it: three decimals; a bar, which has two, with two. */
const share = value => value.toFixed(3);
const bar = value => value.toFixed(2);
const logistic = value => 1 / (1 + Math.exp(-value));

/** Each number of a list, the first description kept where two hold the same text. */
function numbersOf(entries) {
  const numbers = new Map();
  for (const [text, what] of entries) if (!numbers.has(text)) numbers.set(text, what);
  return numbers;
}

/** Each number the PBMC reference holds, as the counts-to-clusters page writes it, with what it is. */
function countsNumbers() {
  const { file, flags, genes, pca } = json('./fixtures/compute/pbmc10k-reference.json');
  const { thresholds } = flags;
  const flagged = new Set([...flags.outlier, ...flags.mtOutlier]);
  const entries = [
    [count(file.cells), 'the cells of the file'],
    [count(file.genes), 'the genes of the file'],
    [count(flags.outlier.length), 'the cells outlier flags'],
    [count(flags.mtOutlier.length), 'the cells mt_outlier flags'],
    [count(flagged.size), 'the cells either flag marks'],
    [count(flags.kept), 'the cells no flag marks'],
    [count(genes.n), 'the genes selected'],
    [percent(pca.varianceRatio[0]), 'the first component\'s share of the variance'],
  ];
  for (const metric of ['log1p_total_counts', 'log1p_n_genes_by_counts']) {
    for (const at of ['median', 'lower', 'upper']) entries.push([count(Math.expm1(thresholds[metric][at])), `${metric}'s ${at}, back from log1p`]);
  }
  for (const at of ['lower', 'upper']) entries.push([percent(thresholds.pct_counts_in_top_20_genes[at] / 100), `the top-20 share's ${at}`]);
  entries.push([percent(logistic(thresholds.logit_mt_fraction.upper)), 'the mitochondrial share\'s upper bound, back from the logit']);
  return numbersOf(entries);
}

/** Each number the trajectory references hold, as the Pancreas page writes it, with what it is. */
function trajectoryNumbers() {
  const { datasets: { pancreas } } = json('./fixtures/compute/trajectory-reference/trajectory.json');
  const { paga, palantir } = json('./fixtures/compute/trajectory-reference/palantir.json');
  const { datasets: { pancreas: matrix } } = json('./fixtures/compute/pca-reference/index.json');
  const [fromRoot] = pancreas.dpt.runs;
  const entries = [
    [count(pancreas.cells), 'the cells of the file'],
    [count(matrix.vars), 'the genes of the file'],
    [count(pancreas.groups.categories.length), 'the clusters'],
    [count(fromRoot.unreached), 'the cells the root does not reach'],
    [count(pancreas.root.cell), 'the earliest Ductal cell'],
    [count(pancreas.diffmap.components), 'the diffusion map\'s components'],
    [share(fromRoot.sharePositive), 'scanpy\'s DPT share from the root'],
    [share(pancreas.dpt.sharePositive.mean), 'scanpy\'s DPT share, its mean over the diffusion map\'s seeds'],
    [share(palantir.sharePositive.min), 'Palantir\'s share from the root, its least over seeds'],
    [share(palantir.sharePositive.max), 'Palantir\'s share from the root, its most over seeds'],
    [bar(VELOCITY_BARS.dpt), 'the bar of DPT\'s share'],
    [bar(VELOCITY_BARS.palantir), 'the bar of Palantir\'s share'],
  ];
  const joined = paga.graphs.stored.connectivities.flatMap((row, a) => row.filter((weight, b) => b > a && weight > 0)).length;
  entries.push([count(joined), 'PAGA\'s pairs of clusters joined at all']);
  for (const threshold of paga.thresholds) {
    entries.push([bar(threshold), 'an edge threshold, as the slider shows it']);
    entries.push([count(paga.graphs.stored.pairsAtLeast[threshold]), `PAGA's edges of the stored graph at ${threshold}`]);
  }
  return numbersOf(entries);
}

/** Each number dsb's run on the surface proteins' sample holds, as its page writes it, with what it is. */
function proteinNumbers() {
  const { proteins, isotypes, droplets } = json('./fixtures/compute/dsb-reference/background.json');
  return numbersOf([
    [count(proteins.length), 'the proteins of the panel'],
    [count(isotypes.length), 'its isotype controls'],
    [count(droplets), 'the empty droplets of the raw file'],
  ]);
}

const TUTORIALS = [
  { page: '16_tutorial_counts_to_clusters.md', reference: 'the PBMC reference', numbers: countsNumbers },
  { page: '17_tutorial_trajectory_pancreas.md', reference: 'the trajectory references', numbers: trajectoryNumbers },
  { page: '27_tutorial_surface_proteins.md', reference: 'the DSB reference', numbers: proteinNumbers },
];

/**
 * Every number written in bold on a page, with the bold text it is in. A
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

/** The lines of each fenced Python block of a page, each block's lines as one list. */
const pythonBlocks = markdown => [...markdown.matchAll(/^( *)```python\n([\s\S]*?)^\1```/gm)]
  .map(([, indent, body]) => body.split('\n').map(line => line.slice(indent.length)).filter(line => line.trim() !== ''));

/** A call of a notebook's viewer: the method's name and the names of the arguments it passes, the call whole. */
function viewerCalls(lines) {
  const calls = [];
  const text = lines.join('\n');
  for (const match of text.matchAll(/viewer\.(\w+)\(/g)) {
    let depth = 1;
    let at = match.index + match[0].length;
    const start = at;
    while (depth > 0 && at < text.length) {
      depth += text[at] === '(' ? 1 : text[at] === ')' ? -1 : 0;
      at++;
    }
    const inside = text.slice(start, at - 1);
    // Only the call's own arguments: what is nested in a brace or bracket is a value.
    let flat = '';
    let nested = 0;
    for (const character of inside) {
      if ('{[('.includes(character)) nested++;
      if (nested === 0) flat += character;
      if ('}])'.includes(character)) nested--;
    }
    calls.push({ name: match[1], args: [...flat.matchAll(/(\w+)\s*=/g)].map(([, name]) => name) });
  }
  return calls;
}

for (const tutorial of TUTORIALS) {
  test(`the tutorial ${tutorial.page} quotes as results only numbers ${tutorial.reference} of its walk hold`, t => {
    const page = path.join(TUTORIALS_ROOT, tutorial.page);
    if (skipAbsentSibling(t, existsSync(page), `the tutorial not present at ${page}`)) return;
    const numbers = tutorial.numbers();
    const quoted = boldNumbers(readFileSync(page, 'utf8'));
    assert.ok(quoted.length > 0, 'the tutorial quotes its results in bold');
    const unheld = quoted.filter(({ number }) => !numbers.has(number)).map(({ number, bold }) => `${number} (in "${bold}")`);
    assert.deepEqual(unheld, [], `numbers the tutorial quotes that ${tutorial.reference} do not hold:\n${unheld.join('\n')}`);
  });
}

test('the trajectory tutorial\'s Python ran: each line of scanpy and Palantir is a line Compute answers that ran on Pancreas, or one the walk runs on its copy; each call of a viewer names an action and its parameters', t => {
  const page = path.join(TUTORIALS_ROOT, '17_tutorial_trajectory_pancreas.md');
  if (skipAbsentSibling(t, existsSync(page), `the tutorial not present at ${page}`)) return;
  const ran = new Set(json('./fixtures/compute/method-lines.json').chains.filter(chain => chain.dataset === 'pancreas').flatMap(chain => chain.steps.flatMap(step => step.code)));
  const onTheCopy = new Set(SCANPY_READS_THE_COPY);
  const actions = new Map(json('./fixtures/action-catalog.json').actions.map(action => [toolNameOf(action.type), action]));
  const blocks = pythonBlocks(readFileSync(page, 'utf8'));
  assert.ok(blocks.length > 0, 'the tutorial has Python');
  const notRun = [];
  const wrongCalls = [];
  let copyShown = false;
  for (const block of blocks) {
    const calls = viewerCalls(block);
    if (calls.length > 0) {
      for (const { name, args } of calls) {
        const action = actions.get(name);
        if (action === undefined) wrongCalls.push(`${name}: no action`);
        else for (const arg of args) if (!(arg in action.params.properties)) wrongCalls.push(`${name}: no parameter ${arg}`);
      }
      continue;
    }
    // A line of its own that is a comment says what the next does; every other line is code, as it ran.
    const code = block.filter(line => !line.trimStart().startsWith('#'));
    if (code.every(line => onTheCopy.has(line))) {
      copyShown ||= SCANPY_READS_THE_COPY.every(line => code.includes(line));
      continue;
    }
    notRun.push(...code.filter(line => !ran.has(line)));
  }
  assert.deepEqual(notRun, [], 'lines of scanpy and Palantir that no chain of method-lines.json ran on Pancreas (scripts/generate-method-lines.py)');
  assert.deepEqual(wrongCalls, [], 'calls of a viewer that name no action or a parameter it does not take');
  assert.ok(copyShown, 'the tutorial shows the lines the walk runs on the copy it saved');
});

test('the references\' numbers are told apart from each other as the pages write them', () => {
  const counts = countsNumbers();
  assert.equal(counts.get('6,521'), 'log1p_total_counts\'s median, back from log1p');
  assert.equal(counts.get('15.5%'), 'the mitochondrial share\'s upper bound, back from the logit');
  const flagged = boldNumbers('the **10k PBMCs** sample: it flags **915 outliers** and **1,204 cells**, and finds **24 clusters**').map(({ number }) => number);
  assert.deepEqual(flagged, ['915', '1,204', '24'], 'a figure joined to a letter is a name, not a number');
  assert.deepEqual(flagged.filter(number => !counts.has(number)), ['24'], 'a number the reference holds is found, one it does not is not');
  const trajectory = trajectoryNumbers();
  assert.equal(trajectory.get('561'), 'the earliest Ductal cell');
  assert.equal(trajectory.get('0.637'), 'scanpy\'s DPT share from the root');
  assert.equal(trajectory.get('0.10'), 'an edge threshold, as the slider shows it');
  assert.equal(trajectory.has('0.749'), false, 'the app\'s own share is held by its walk, not by a reference');
});

test('a page\'s Python blocks and its viewer\'s calls are read as written', () => {
  const page = 'Run:\n\n```python\n# from iroot\nsc.tl.dpt(adata)\n```\n\n  ```python\n  viewer.compute_dpt(root={"field": "clusters", "category": "Ductal"},\n                    show=True)\n  ```\n';
  const blocks = pythonBlocks(page);
  assert.deepEqual(blocks, [['# from iroot', 'sc.tl.dpt(adata)'], ['viewer.compute_dpt(root={"field": "clusters", "category": "Ductal"},', '                  show=True)']]);
  assert.deepEqual(viewerCalls(blocks[1]), [{ name: 'compute_dpt', args: ['root', 'show'] }], 'a value\'s own keys are not the call\'s arguments');
});
