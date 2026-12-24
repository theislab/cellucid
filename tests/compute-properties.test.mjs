/**
 * What must hold of every method of Compute, whatever the data: another order
 * of the cells or of the genes changes the order of the answer and nothing
 * else, a labeling whose categories are listed otherwise gives the same
 * answer, counts normalized to a total give the same at any scale, estimated
 * counts with fractions too, and a cell there twice gets the same number twice. Each method's inputs say what is
 * changed, and all it writes is compared (`helpers/kernel-properties.mjs`), so
 * a new method is tried without a line here; where one of these cannot hold,
 * the table below says why, and a run with nothing left to compare fails.
 *
 * The runs are the kernels' examples drawn by other seeds. The suite tries
 * one seed of each example; a wide run by hand tries as many as asked:
 * `CELLUCID_PROPERTY_SEEDS=100 node --test tests/compute-properties.test.mjs`.
 * That the cut of a run, its workers and its transport change nothing is
 * `compute-kernel-examples.mjs`; the analyses' tests,
 * `analysis-properties.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import '../assets/js/app/compute/kernels/index.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { exampleEntry } from './helpers/kernel-examples.mjs';
import { changed, estimated, madeFrom, relisted, said } from './helpers/kernel-properties.mjs';
import { WIDE_SEEDS, drawing, holds, same, shuffled, without } from './helpers/properties.mjs';

/** A method's numbers are float32 or sums of many: how far another order of the sums may move one, as a share of the largest. */
const ROUNDING = 1e-5;
/** The examples of more cells than this are tried in a wide run alone. */
const FEW_CELLS = 500;

const upTo = n => Int32Array.from({ length: n }, (_, i) => i);

/**
 * Of two as good, the one listed first is taken, so in a wide run another order takes the other at some seeds. A
 * property's `ties` is the most of the seeds that may be, for the method it is of: few seeds cannot tell a tie from an
 * answer that follows the order, so it is judged at this many or more.
 */
const TIES_JUDGED = 20;

/**
 * A search that says it is not exact starts from cells drawn by place, and misses others of the nearest in another order:
 * at most this share of a graph's edges are in one of two answers alone.
 */
const MISSED_MOST = 1 / 50;

/** The columns of the ligand-receptor table that count shuffles, where a run makes them. */
const SHUFFLED_LEFT_OUT = (name, params) => params.n_perms === null || !/\.(cellphone_pvals|specificity_rank)$/.test(name);

/** What draws by a cell's or a gene's place draws others in another order, as another seed does. */
const DRAWS_BY_PLACE = 'its random numbers go by place';

/** That other starts end in the same programs is `compute-validation-gene-programs`'s. */
const STARTS_BY_PLACE = 'the starts of its factorizations are drawn by the places of the cells and of the genes';

/**
 * Each property: the run changed (null: it says nothing of this run), and why
 * it does not hold of a method, or of some of its runs (by their parameters).
 */
const PROPERTIES = [
  {
    says: 'another order of the cells',
    change: (method, run, rng) => { const cells = shuffled(rng, run.shape.cells); return { run: changed(method, run, { cells }), cells }; },
    not: {
      umap: DRAWS_BY_PLACE, leiden: DRAWS_BY_PLACE, palantir: DRAWS_BY_PLACE, scrublet: DRAWS_BY_PLACE, 'condition-enrichment': DRAWS_BY_PLACE,
      // That another order moves it no further than harmonypy's seeds lie apart is `compute-validation-harmony`'s.
      harmony: DRAWS_BY_PLACE,
      'gene-programs': STARTS_BY_PLACE,
      // The shuffles draw a type for each cell by its place; the scores do not.
      liana: { reason: DRAWS_BY_PLACE, but: SHUFFLED_LEFT_OUT },
      // The draws take the control's cells by their place; the distances do not.
      edistance: { reason: DRAWS_BY_PLACE, but: name => !/\.pvalue(_adj)?$/.test(name) },
      // Its placement is UMAP's; the labels it carries hold.
      ingest: { reason: DRAWS_BY_PLACE, of: params => params.embedding !== false },
      'palantir-diffmap': { reason: 'the columns of two unconnected parts of as many cells are in the order of the parts', ties: 1 / 2 },
      // Its starts are drawn; the surroundings of a cell are its own.
      niches: { reason: DRAWS_BY_PLACE, but: name => name.startsWith('obsm') },
      'draw-graph': 'a start from PAGA is scattered by place, and every step carries the last bits of the sums of the one before',
    },
  },
  {
    says: 'another order of the genes',
    change: (method, run, rng) => {
      if (!run.shape.expression) return null;
      const genes = shuffled(rng, run.shape.expression.genes);
      return { run: changed(method, run, { genes }), genes };
    },
    not: {
      'gene-programs': STARTS_BY_PLACE,
      // The genes a score is measured against are drawn of those expressed alike.
      'score-genes': { reason: DRAWS_BY_PLACE, of: params => params.flavor === 'module' },
      'score-genes-cell-cycle': DRAWS_BY_PLACE,
      'highly-variable-genes': { reason: 'of genes as variable as each other, the first are taken up to the number asked', of: params => params.flavor === 'seurat_v3' },
      hashtags: {
        reason: 'its table has a row a hashtag, and a doublet names its two, in the file\'s order',
        but: name => !name.startsWith('uns/hashtags') && name !== 'obs/HTO_classification',
      },
    },
  },
  {
    says: 'the categories listed in another order',
    change: (method, run, rng) => { const other = relisted(method, run, rng); return other === null ? null : { run: other, records: false }; },
    not: {
      scrublet: DRAWS_BY_PLACE,
      // A column a sample's cluster and a sample, in their order.
      decontx: { reason: 'its ratios and shares have a column a sample\'s cluster and a sample', but: name => name.startsWith('obs/decontX_contamination') },
      // One column a batch, in the batches' order.
      combat: { reason: 'its shifts and scales have a column a batch', but: name => name.startsWith('obs') },
      niches: { reason: 'its shares have a column a cell type', but: name => !name.startsWith('obsm') },
      'neighborhood-change': { reason: 'its samples stand in the order they are listed', but: name => /\.(reference|test|difference|statistic|pvalue|pvalue_adj|reference_samples|test_samples)$/.test(name) },
      'label-agreement': 'of categories as frequent as each other in a cluster, the first names it',
      'arrange-sections': 'its sections stand in the order their categories are listed',
      liana: { reason: 'the shuffles lay the types out in their order', but: SHUFFLED_LEFT_OUT },
      paga: {
        reason: 'its drawing starts from a place drawn for each category by its place, and of two connections as strong its tree takes the first',
        but: name => !name.endsWith('.pos'), ties: 1 / 5,
      },
      dendrogram: 'its tree is written by the categories\' places, and of two branches the first listed is drawn first',
      'condition-enrichment': { reason: 'TMM measures the samples against the one nearest the mean, the first of two as near (edgeR\'s rule)', ties: 1 / 5 },
    },
  },
  {
    says: 'every count twice as large',
    change: (method, run, rng, resolved) => (Number.isFinite(resolved.params.target_sum) ? { run: changed(method, run, { scale: 2 }) } : null),
    not: { 'normalize-total': 'it writes what each cell is divided by' },
  },
  {
    says: 'every count half as large, an estimate with fractions,',
    change: (method, run, rng, resolved) => (Number.isFinite(resolved.params.target_sum) ? { run: estimated(changed(method, run, { scale: 0.5 })) } : null),
    not: { 'normalize-total': 'it writes what each cell is divided by' },
  },
  {
    says: 'every cell twice',
    change: (method, run) => { const cells = Int32Array.from([...upTo(run.shape.cells), ...upTo(run.shape.cells)]); return { run: changed(method, run, { cells }), twice: true, records: false }; },
    // Of the methods, those whose number of a cell is of itself and of shares and means of the others.
    only: ['qc-metrics', 'qc-flags', 'normalize-total', 'pca', 'label-agreement', 'dpt', 'score-genes', 'score-genes-cell-cycle', 'ulm', 'copy-number', 'label-purity', 'ingest', 'celltypist'],
    not: {
      pca: { reason: 'the residuals are clipped at the root of the number of cells', of: params => params.values === 'pearson_residuals' },
      'score-genes': { reason: 'the spread of a z-score is over one cell less than there are', of: params => params.flavor === 'mean_z' },
    },
  },
];

/** What differs between what two runs said, element by element; null when nothing does. */
function difference(one, other) {
  for (const [name, values] of Object.entries(one)) {
    const others = other[name];
    if (others === undefined || others.length !== values.length) return `${name}: ${values.length} values and ${others?.length}`;
    const largest = values.reduce((most, value) => (Number.isFinite(value) ? Math.max(most, Math.abs(value)) : most), 0);
    let [worst, where] = [0, -1];
    for (let i = 0; i < values.length; i++) {
      if (same(values[i], others[i])) continue;
      const apart = Number.isFinite(values[i]) && Number.isFinite(others[i]) ? Math.abs(values[i] - others[i]) / largest : Infinity;
      if (apart > worst) [worst, where] = [apart, i];
    }
    if (worst > ROUNDING) return `${name} at ${where}: ${values[where]} and ${others[where]}`;
  }
  return null;
}

/** The share of the edges of two graphs (`[cell, cell, weight]` one after another) that are in one of them alone. */
function edgesApart(one, other) {
  const [here, there] = [one, other].map(edges => {
    const pairs = new Set();
    for (let at = 0; at < edges.length; at += 3) pairs.add(`${edges[at]} ${edges[at + 1]}`);
    return pairs;
  });
  const alone = [...here].filter(pair => !there.has(pair)).length + [...there].filter(pair => !here.has(pair)).length;
  return alone / Math.max(1, here.size + there.size);
}

/** What the first run and the changed one say of the same cells and genes, less what `but` leaves out. */
function bothSaid(method, example, run, other, params, but) {
  const [made, remade] = [madeFrom(method, example, run), madeFrom(method, example, other.run)];
  if ((made.ended === null) !== (remade.ended === null)) return { ended: made.ended ?? remade.ended };
  const [one, two] = [said(made, { records: other.records }), said(remade, other)];
  for (const name of Object.keys(one)) {
    // A cell there twice: its numbers alone, once.
    if ((other.twice && !name.startsWith('obs')) || but?.(name, params) === false) delete one[name];
    else if (other.twice) two[name] = two[name].slice(0, two[name].length / 2);
  }
  if (made.ended === null && Object.keys(one).length === 0) throw new Error('nothing of what it writes is compared');
  if (made.summary?.exact === false) {
    for (const name of Object.keys(one)) if (name.startsWith('obsp') && edgesApart(one[name], two[name]) <= MISSED_MOST) delete one[name];
  }
  return { ended: null, one, two };
}

for (const { says, change, not, only = null } of PROPERTIES) {
  test(`${says} changes nothing else of a method's answer`, () => {
    const gaps = [];
    for (const method of METHODS) {
      if (only !== null && !only.includes(method.id)) continue;
      const except = not[method.id];
      if (typeof except === 'string') continue;
      for (const example of method.kernel.examples) {
        const { resolved, shape } = exampleEntry(method, example);
        if ((WIDE_SEEDS === null && shape.cells > FEW_CELLS) || except?.of?.(resolved.params)) continue;
        let tied = 0;
        try {
          holds(`${method.id}, ${example.name}`, {
            seeds: 1,
            draw: rng => ({ run: example.run(rng), seed: rng.u32() }),
            fails: ({ run, seed }) => {
              const other = change(method, run, drawing(seed), resolved);
              if (other === null) return null;
              const { ended, one, two } = bothSaid(method, example, run, other, resolved.params, except?.but);
              const differs = ended === null ? difference(one, two) : `one run ended: ${JSON.stringify(ended)}`;
              if (differs === null || WIDE_SEEDS === null || except?.ties === undefined) return differs;
              tied += 1;
              return null;
            },
            * smaller({ run, seed }) {
              for (const cells of without(run.shape.cells)) if (cells.length >= 3) yield { run: changed(method, run, { cells: Int32Array.from(cells) }), seed };
            },
            show: ({ run }) => `with ${run.shape.cells} cells`,
          });
        } catch (error) {
          gaps.push(error.message);
        }
        if (WIDE_SEEDS >= TIES_JUDGED && tied > WIDE_SEEDS * (except?.ties ?? 0)) gaps.push(`${method.id}, ${example.name}: differs in ${tied} of ${WIDE_SEEDS} seeds, more than ties explain`);
      }
    }
    assert.deepEqual(gaps, []);
  });
}
