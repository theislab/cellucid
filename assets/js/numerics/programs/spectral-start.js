/**
 * @fileoverview A spectral start of a layout: each connected part of a
 * graph laid out by its own leading non-trivial eigenvectors of the
 * normalised adjacency (umap-learn's `spectral_layout`, BSD-3-Clause, read;
 * the eigenvectors are `graph-eigen.js`'s, `normalise: 'symmetric'`,
 * `answer: 'segments'`), at the place and size its cells have in the
 * latent's principal components (`latent-start.js`).
 *
 * - **A part laid out spectrally** (a segment of `graph-order.js` of at
 *   least `2·dim + 1` vertices, umap-learn's least): along each axis its
 *   eigenvector `axis + 1` (the trivial one, 0, says nothing of where a
 *   cell lies), mapped linearly from the box its values span onto the box
 *   its cells' principal-component starts span. A part whose eigenvector is
 *   one value along an axis sits at its box's middle there; a part none of
 *   whose cells has a finite start has none.
 * - **An axis the latent has no component for** (`axes < dim`: a latent of
 *   fewer columns than the layout's dimensions, or of fewer directions its
 *   cells spread along, its rank, `latent-start.js`): a part laid out
 *   spectrally spans a box about the latent's centre (0, where every
 *   principal component is centred) as deep as its widest box along the
 *   axes it has, so its eigenvector along that axis spreads it as far as
 *   along the others, as umap-learn sizes a part by its largest extent.
 *   A start of the latent's components alone would put every cell in one
 *   plane, which no layout's forces leave; umap-learn's spectral layout
 *   reads the graph alone, whatever the latent's width.
 * - **Every other cell** (of a smaller part, or with no edge) keeps its
 *   principal-component start, at the latent's centre along an axis the
 *   latent has none for.
 *
 * For a connected graph this is umap-learn's start up to an affine map of
 * each axis, which the layout's stretch to [0, 10] (`umap-layout.js`)
 * takes away. umap-learn places the parts of a graph that falls apart by a
 * spectral layout of their centroids instead; here they keep where the
 * latent puts them and how large it draws them, which costs one pass over
 * the cells and no step over pairs of parts.
 *
 * A box is a minimum and a maximum, so its bytes are those of any order
 * the cells are read in; a cell's place is a function of its own values and
 * its part's boxes. The same bits on any gang and either transport.
 *
 * Inputs: `vectors` (f32, n rows of `dim + 1`: each vertex its own segment's
 * pairs, the trivial one first), `label` and `segStart` (`graph-order.js`:
 * each vertex's segment, −1 for none; where each segment starts, the
 * segments ranked by size, largest first), `start` (f32, n rows of
 * `components`, 1 to `dim`: the principal-component start, of as many
 * components as the latent has columns up to `dim`, 0 past its rank),
 * `rank` (i32, 1: the components the latent's cells spread along,
 * `latent-start.js`'s). The axes the start has are the first
 * `axes = min(rank, components)`; a rank of 0 (every cell at one place) is
 * a box of no width along the first axis as along the others, so it is
 * taken as one axis of none. Output: `placed` (f32, n rows of `dim`).
 * Summary: `parts` (laid out spectrally), `spectral` (their cells), `kept`
 * (cells that keep their principal-component start).
 *
 * @module numerics/programs/spectral-start
 */

import { formatCountOf } from '../../utils/format-units.js';
import { AGAIN, defineProgram } from '../program.js';
import { exampleLatent, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';

/** Vertices a step of the boxes' unit reads between two checkpoints, so a stop reaches it. */
const BOX_STEP = 1 << 16;

/** Numbers of a part's box an axis: its starts' least and most, its eigenvector's least and most. */
const BOX_AXIS = 4;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'spectral-start': ${words}`), { code });
}

/**
 * A part's widest box along the `axes` axes of the start, from its boxes at
 * `at`: its depth along an axis the latent has no component for.
 * NaN where none of its cells has a start (a cell's start is finite along
 * every axis or none, so the first axis's box says it).
 *
 * @param {Float64Array} box
 * @param {number} at
 * @param {number} axes
 */
function widestBox(box, at, axes) {
  if (!(box[at + 1] >= box[at])) return NaN;
  let widest = 0;
  for (let axis = 0; axis < axes; axis++) widest = Math.max(widest, box[at + axis * BOX_AXIS + 1] - box[at + axis * BOX_AXIS]);
  return widest;
}

/** The fewest vertices of a part laid out spectrally in `dim` dimensions (umap-learn's: fewer keep another start). */
export const spectralLeast = dim => 2 * dim + 1;

export const SPECTRAL_START = defineProgram({
  id: 'spectral-start',
  wasm: false,

  shape(params, lengths) {
    const { dim, components } = params;
    if (dim !== 2 && dim !== 3) refuse('spectral-start-dimensions', `a start has 2 or 3 dimensions, not ${String(dim)}.`);
    if (!Number.isSafeInteger(components) || components < 1 || components > dim) refuse('spectral-start-components', `components is ${String(components)}, not a whole number of 1 to dim (${dim}).`);
    const n = lengths.label;
    if (!Number.isSafeInteger(n) || n < 0) refuse('spectral-start-label-length', `label holds ${formatCountOf(n ?? 0, 'value')}: one a vertex.`);
    if (lengths.vectors !== n * (dim + 1)) refuse('spectral-start-vectors-length', `vectors holds ${formatCountOf(lengths.vectors, 'value')}, not ${dim + 1} for each of ${formatCountOf(n, 'vertex', 'vertices')}.`);
    if (lengths.start !== n * components) refuse('spectral-start-start-length', `start holds ${formatCountOf(lengths.start, 'value')}, not ${components} for each of ${formatCountOf(n, 'vertex', 'vertices')}.`);
    if (!(lengths.segStart >= 1 && lengths.segStart <= n + 1)) refuse('spectral-start-seg-start-length', `segStart holds ${formatCountOf(lengths.segStart ?? 0, 'value')}: one more than the segments, at most n + 1 (${n + 1}), as graph-order writes it.`);
    const rowUnit = rowUnitOf(n);
    return {
      n, dim, components, starts: lengths.segStart, rowUnit, rowUnits: Math.ceil(n / rowUnit),
      // The most parts of a graph of n vertices that are laid out spectrally.
      boxes: Math.floor(n / spectralLeast(dim)),
    };
  },

  buffers: S => ({
    vectors: { type: 'f32', length: S.n * (S.dim + 1), role: 'input', row: S.dim + 1 },
    label: { type: 'i32', length: S.n, role: 'input' },
    // Read up to the segments only: past them, a linked array holds whatever its arena did.
    segStart: { type: 'i32', length: S.starts, role: 'input' },
    start: { type: 'f32', length: S.n * S.components, role: 'input', row: S.components },
    rank: { type: 'i32', length: 1, role: 'input' },
    // Each part laid out spectrally: by axis, its starts' least and most (along an axis of the start) and its
    // eigenvector's least and most.
    box: { type: 'f64', length: S.boxes * S.dim * BOX_AXIS, role: 'state' },
    cursor: { type: 'i32', length: 1, role: 'scratch' },
    placed: { type: 'f32', length: S.n * S.dim, role: 'output', row: S.dim },
  }),

  phases: {
    // The segments (one more than the largest label), how many of the largest are laid out spectrally, and the axes
    // the start has.
    count: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 3,
      run(c) {
        const { n, dim, components } = c.S;
        const { label, segStart, rank } = c.v;
        let segments = 0;
        for (let v = 0; v < n; v++) if (label[v] + 1 > segments) segments = label[v] + 1;
        let parts = 0;
        while (parts < segments && segStart[parts + 1] - segStart[parts] >= spectralLeast(dim)) parts++;
        c.part[0] = segments;
        c.part[1] = parts;
        c.part[2] = Math.max(1, Math.min(rank[0], components));
      },
    },

    // One unit, in steps: the box of each of the `a[0]` parts laid out spectrally, over its cells in scope order, along
    // the `a[1]` axes of the start.
    boxes: {
      units: () => 1,
      scratch: ['cursor'],
      sends: (S, b) => b.box,
      writes: (S, a, u, P, into) => into.write('box', 0, a[0] * S.dim * BOX_AXIS),
      run(c, u, a) {
        const { n, dim, components } = c.S;
        const { vectors, label, start, box, cursor } = c.v;
        const parts = a[0];
        const axes = a[1];
        if (c.step === 0) {
          for (let at = 0; at < parts * dim * BOX_AXIS; at += 2) {
            box[at] = Infinity;
            box[at + 1] = -Infinity;
          }
          cursor[0] = 0;
        }
        const from = cursor[0];
        const to = Math.min(n, from + BOX_STEP);
        for (let v = from; v < to; v++) {
          const part = label[v];
          if (part < 0 || part >= parts) continue;
          const at = part * dim * BOX_AXIS;
          let finite = 0;
          for (let axis = 0; axis < components; axis++) finite += start[v * components + axis] - start[v * components + axis];
          for (let axis = 0; axis < dim; axis++) {
            const own = at + axis * BOX_AXIS;
            if (finite === 0 && axis < axes) {
              const value = start[v * components + axis];
              if (value < box[own]) box[own] = value;
              if (value > box[own + 1]) box[own + 1] = value;
            }
            const component = vectors[v * (dim + 1) + axis + 1];
            if (component < box[own + 2]) box[own + 2] = component;
            if (component > box[own + 3]) box[own + 3] = component;
          }
        }
        cursor[0] = to;
        return to < n ? AGAIN : undefined;
      },
    },

    // A range of rows placed (`a[0]` the parts laid out spectrally, `a[1]` the axes of the start); answers the cells of
    // those parts.
    place: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.placed,
      writes: (S, a, u, P, into) => into.write('placed', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
      partial: 1,
      run(c, u, a) {
        const { dim, components } = c.S;
        const { vectors, label, start, box, placed } = c.v;
        const parts = a[0];
        const axes = a[1];
        let spectral = 0;
        for (let v = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); v < to; v++) {
          const part = label[v];
          if (part < 0 || part >= parts) {
            let finite = 0;
            for (let axis = 0; axis < components; axis++) {
              const value = start[v * components + axis];
              finite += value - value;
              placed[v * dim + axis] = value;
            }
            // The latent's centre along an axis it has no component for; a cell with no start has no place.
            for (let axis = components; axis < dim; axis++) placed[v * dim + axis] = finite === 0 ? 0 : NaN;
            continue;
          }
          spectral++;
          const at = part * dim * BOX_AXIS;
          const widest = axes < dim ? widestBox(box, at, axes) : 0;
          for (let axis = 0; axis < dim; axis++) {
            const own = at + axis * BOX_AXIS;
            const least = axis < axes ? box[own] : -widest / 2;
            const most = axis < axes ? box[own + 1] : widest / 2;
            const low = box[own + 2];
            const high = box[own + 3];
            let value;
            if (!(most >= least)) value = NaN;
            else if (high > low) value = least + ((vectors[v * (dim + 1) + axis + 1] - low) * (most - least)) / (high - low);
            else value = least + (most - least) / 2;
            placed[v * dim + axis] = value;
          }
        }
        c.part[0] = spectral;
      },
    },
  },

  *plan(S) {
    const [segments, parts, axes] = yield ['count'];
    if (parts > 0) yield ['boxes', parts, axes];
    const spectral = (yield ['place', parts, axes])[0];
    return { summary: { segments, parts, spectral, kept: S.n - spectral } };
  },

  // In vertices read, and in values placed.
  work: S => [
    { phase: 'count', count: S.n + 1, calls: 1 },
    { phase: 'boxes', count: S.n * S.dim, calls: 1 },
    { phase: 'place', count: S.n * S.dim, calls: 1 },

  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of eight (a phase of one unit: one
  // worker), for a price before this machine has run the program: what Suo's start measured in Chromium (developer
  // doc 40, the trajectory's numerics). The first run's own rates take their place.
  rates: {
    shared: { count: 2.4, boxes: 3, place: 8 },
    handed: { count: 2.4, boxes: 3, place: 10 },
  },

  examples: [
    {
      name: 'parts of 300, 40, 6 and 4 vertices and one with no edge, in two dimensions',
      params: { dim: 2, components: 2 },
      inputs: rng => exampleSpectral(rng, 2, [300, 40, 6, 4], 1),
    },
    {
      name: 'one part in three dimensions, cells with no finite start, an axis of one value',
      params: { dim: 3, components: 3 },
      inputs: rng => {
        const inputs = exampleSpectral(rng, 3, [500], 0);
        inputs.start[7 * 3 + 1] = NaN;
        inputs.start[11 * 3] = Infinity;
        for (let v = 0; v < 500; v++) inputs.vectors[v * 4 + 3] = 0.125;
        return inputs;
      },
    },
    {
      name: 'a part none of whose cells has a finite start',
      params: { dim: 2, components: 2 },
      inputs: rng => {
        const inputs = exampleSpectral(rng, 2, [30, 20], 2);
        for (let v = 0; v < 52; v++) if (inputs.label[v] === 1) inputs.start.fill(NaN, v * 2, v * 2 + 2);
        return inputs;
      },
    },
    {
      name: 'every part too small',
      params: { dim: 2, components: 2 },
      inputs: rng => exampleSpectral(rng, 2, [4, 3, 2], 3),
    },
    {
      name: 'a start of two components in three dimensions: parts about the centre along the third, a part and a cell of no edge with no finite start',
      params: { dim: 3, components: 2 },
      inputs: rng => {
        const inputs = exampleSpectral(rng, 3, [200, 30, 7], 3, 2);
        for (let v = 0; v < 240; v++) if (inputs.label[v] === 2) inputs.start.fill(NaN, v * 2, v * 2 + 2);
        inputs.start[inputs.label.indexOf(-1) * 2 + 1] = -Infinity;
        return inputs;
      },
    },
    {
      name: 'a start of one component in two dimensions',
      params: { dim: 2, components: 1 },
      inputs: rng => exampleSpectral(rng, 2, [120, 9], 1, 1),
    },
    {
      name: 'a start of three components of a latent of rank 2 in three dimensions: parts about the centre along the third',
      params: { dim: 3, components: 3 },
      inputs: rng => exampleSpectral(rng, 3, [160, 25], 2, 3, 2),
    },
    {
      name: 'a latent of rank 0, every cell at one place',
      params: { dim: 2, components: 2 },
      inputs: rng => exampleSpectral(rng, 2, [40, 6], 1, 2, 0),
    },
    {
      name: 'no vertex',
      params: { dim: 2, components: 2 },
      inputs: () => ({ vectors: new Float32Array(0), label: new Int32Array(0), segStart: Int32Array.of(0), start: new Float32Array(0), rank: Int32Array.of(2) }),
    },
  ],
});

/**
 * The inputs of an example: parts of `sizes` vertices (largest first, as
 * `graph-order.js` ranks them) and `alone` vertices in none, the vertices
 * shuffled, each part's vectors drawn (NaN past the pairs a part holds, as
 * `graph-eigen.js` answers), the starts drawn, of `components` columns, 0
 * past the latent's `rank`, as `latent-start.js` writes them.
 */
function exampleSpectral(rng, dim, sizes, alone, components = dim, rank = components) {
  const n = sizes.reduce((sum, size) => sum + size, 0) + alone;
  const order = Int32Array.from({ length: n }, (_, v) => v);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  const label = new Int32Array(n).fill(-1);
  const segStart = new Int32Array(n + 1);
  let first = 0;
  sizes.forEach((size, part) => {
    for (let at = first; at < first + size; at++) label[order[at]] = part;
    first += size;
    segStart[part + 1] = first;
  });
  const vectors = new Float32Array(n * (dim + 1)).fill(NaN);
  for (let v = 0; v < n; v++) {
    if (label[v] < 0) continue;
    const pairs = Math.min(dim + 1, sizes[label[v]]);
    for (let j = 0; j < pairs; j++) vectors[v * (dim + 1) + j] = rng.unit() * 2 - 1;
  }
  const start = exampleLatent(rng, n, components);
  for (let v = 0; v < n; v++) start.fill(0, v * components + Math.min(rank, components), (v + 1) * components);
  return { vectors, label, segStart: segStart.subarray(0, sizes.length + 1), start, rank: Int32Array.of(rank) };
}
