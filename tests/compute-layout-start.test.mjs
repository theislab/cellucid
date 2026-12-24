/**
 * Where a layout starts from the latent space a graph was made from, for
 * every method that starts one there: each whose kernel runs the
 * principal-component start (`assets/js/numerics/programs/latent-start.js`),
 * through the starts said once in `app/compute/kernels/layout-start.js`,
 * offering a choice of them (UMAP, ForceAtlas2) or the PCA start alone
 * (t-SNE).
 *
 * As the references do it (umap-learn's and scanpy's `tl.umap`,
 * openTSNE's and scanpy's `tl.tsne`, whose PCA starts are scikit-learn's
 * PCA):
 * - a PCA start of more dimensions than the latent has columns is refused
 *   before anything is read, in the method's words, with the latent's
 *   columns and the layout's dimensions; one of more dimensions than the
 *   directions its cells spread along (its rank: spatial coordinates stored
 *   as x, y and 0) is refused by the run, in the method's words, with the
 *   rank;
 * - a spectral start reads the graph's eigenvectors, one a dimension,
 *   whatever the latent's width or rank.
 * Every layout either start makes spreads along every axis: a start that
 * put every cell in one plane would leave the layout there, as no layout's
 * forces have a part across it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { LATENT_START } from '../assets/js/numerics/programs/latent-start.js';
import { exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { formatCountOf } from '../assets/js/utils/format-units.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { resolvedMethod } from './helpers/compute-run.mjs';
import { LAYOUT_STARTS } from '../assets/js/app/compute/kernels/facts/layout-start.js';

/** The methods whose layout starts from the latent's principal components. */
const STARTED = METHODS.filter(method => method.kernel?.programs.includes(LATENT_START));

/** The starts a layout takes from the latent the graph was made from (a PAGA start reads a PAGA result instead). */
const LATENT_STARTS = [LAYOUT_STARTS.pca, LAYOUT_STARTS.spectral];

const CELLS = 200;

/**
 * The least share of its widest axis a layout spans along every other. A
 * start in one plane leaves 0; the layouts here span 0.29 and more.
 */
const SPREAD_SHARE = 0.1;

/** The latent widths each case is laid out from: fewer columns than any layout's dimensions, as many, and more. */
const WIDTHS = [1, 2, 3, 5];

/**
 * The latents each layout is laid out from: of each width of `WIDTHS`, and
 * two of rank 2 in more columns, as spatial coordinates are stored: (x, y,
 * 0), and (x, 0, y, 0) far from the origin.
 */
const LATENTS = [
  ...WIDTHS.map(width => ({ width, rank: width, of: rng => exampleLatent(rng, CELLS, width) })),
  { width: 3, rank: 2, of: rng => planted(exampleLatent(rng, CELLS, 3), 3, [0, 0, null]) },
  { width: 4, rank: 2, of: rng => planted(exampleLatent(rng, CELLS, 4), 4, [3000, null, -1500, null]) },
];

/** A latent of `width` columns, each column moved by its offset, or 0 throughout where the offset is null. */
function planted(latent, width, offsets) {
  for (let at = 0; at < latent.length; at++) {
    const offset = offsets[at % width];
    latent[at] = offset === null ? 0 : latent[at] + offset;
  }
  return latent;
}

/** The option of a method, or undefined where it has none. */
const optionOf = (method, key) => method.options.entries.find(entry => entry.key === key);

/** Every case of a method: each start it offers from the latent (the PCA start where it offers no choice) and each of its dimensions. */
function casesOf(method) {
  const starts = optionOf(method, 'init_pos') === undefined ? [null] : LATENT_STARTS;
  const dimensions = optionOf(method, 'n_components')?.values ?? [null];
  return starts.flatMap(initPos => dimensions.map(n => ({
    ...(initPos === null ? {} : { init_pos: initPos }),
    ...(n === null ? {} : { n_components: n }),
  })));
}

/** The dimensions a method's recipe lays out (its embedding's columns). */
const dimensionsOf = (method, resolved) => method.kernel.widths(resolved).embedding;

test('a PCA start of more dimensions than the latent has columns is refused before anything is read, in the method\'s words; a spectral start is not', () => {
  assert.ok(STARTED.length > 0, 'no method\'s kernel lists the latent-start program: the cases here walk none');
  for (const method of STARTED) {
    for (const options of casesOf(method)) {
      for (const width of WIDTHS) {
        const asked = { ...method.options.defaults(), ...options };
        const shape = { cells: CELLS, width, entriesMost: CELLS * 8, distances: true };
        const wide = method.kernel.resolve(asked, { ...shape, width: 8 });
        const dimensions = dimensionsOf(method, wide);
        const what = `${method.id} ${JSON.stringify(options)} from ${width} columns`;
        if (asked.init_pos !== LAYOUT_STARTS.spectral && width < dimensions) {
          assert.throws(() => method.kernel.resolve(asked, shape), error => {
            assert.ok(error instanceof KernelRefusal, `${what}: ${error}`);
            assert.deepEqual([error.code, error.facts], ['latent-too-narrow', { columns: width, dimensions }], what);
            const words = refusalSentence(method, error);
            assert.ok(words.includes(String(dimensions)), `${what}: the words name the dimensions: ${words}`);
            return true;
          });
        } else {
          assert.equal(method.kernel.resolve(asked, shape).params.dimensions, width, `${what}: the recipe records the latent's columns`);
        }
      }
    }
  }
});

test('every layout that offers a start (a UMAP, a ForceAtlas2), from a latent of 1, 2, 3 or 5 columns or of rank 2 in 3 or 4, from either start, in 2 and 3 dimensions, spreads along every axis; a PCA start past the rank is refused with it, in the method\'s words', () => {
  const layouts = STARTED.filter(method => optionOf(method, 'init_pos') !== undefined);
  assert.ok(layouts.length > 0, `no method of ${STARTED.map(method => method.id).join(', ')} offers a choice of start (init_pos): the cases here walk none`);
  for (const method of layouts) {
    for (const options of casesOf(method)) {
      for (const { width, rank, of } of LATENTS) {
        const rng = makeStream(3);
        const graph = exampleGraph(rng, { n: CELLS, groups: 3, degree: 6, alone: 2 });
        const latent = of(rng);
        const shape = { cells: CELLS, width, entriesMost: graph.indices.length };
        const what = `${method.id} ${JSON.stringify(options)} from ${width} columns of rank ${rank}`;
        let entry;
        try {
          entry = resolvedMethod(method.id, { ...options, maxiter: 30 }, shape);
        } catch (error) {
          // Refused as the test above holds.
          assert.ok(error instanceof KernelRefusal && options.init_pos === LAYOUT_STARTS.pca && width < options.n_components, `${what}: ${error}`);
          continue;
        }
        const arrays = { graph: { ...graph, diagonal: new Float32Array(CELLS) }, rep: { values: latent } };
        if (options.init_pos === LAYOUT_STARTS.pca && rank < options.n_components) {
          // Its columns are enough and its rank is not: the run refuses once the latent's covariance is solved.
          assert.throws(() => computeInline([{ ...entry, arrays }]), error => {
            assert.ok(error instanceof KernelRefusal, `${what}: ${error}`);
            assert.deepEqual([error.code, error.facts], ['latent-rank', { columns: width, rank, dimensions: options.n_components }], what);
            const words = refusalSentence(method, error);
            assert.ok(words.includes(formatCountOf(rank, 'direction')), `${what}: the words name the rank: ${words}`);
            return true;
          });
          continue;
        }
        const [made] = computeInline([{ ...entry, arrays }]);
        const embedding = made.elements.find(element => element.slot === 'obsm');
        const [rows, dim] = embedding.array.shape;
        assert.deepEqual([rows, dim], [CELLS, options.n_components], what);
        const values = embedding.array.values;
        assert.ok(values.every(Number.isFinite), `${what}: every cell placed`);
        // A start in one plane leaves the layout there (a span of 0); a layout of a part's eigenvectors, or of the
        // latent's components, spans each axis a share of the widest.
        const spans = Array.from({ length: dim }, (_, axis) => spanOf(values, dim, axis));
        for (const [axis, span] of spans.entries()) assert.ok(span > SPREAD_SHARE * Math.max(...spans), `${what}: axis ${axis} spans ${span} (${spans.join(', ')})`);
      }
    }
  }
});

/** The span of a layout of `dim` columns along `axis`. */
function spanOf(values, dim, axis) {
  let least = Infinity;
  let most = -Infinity;
  for (let at = axis; at < values.length; at += dim) {
    least = Math.min(least, values[at]);
    most = Math.max(most, values[at]);
  }
  return most - least;
}
