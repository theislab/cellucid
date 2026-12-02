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
 * - **Every other cell** (of a smaller part, or with no edge) keeps its
 *   principal-component start.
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
 * segments ranked by size, largest first), `start` (f32, n rows of `dim`:
 * the principal-component start). Output: `placed` (f32, n rows of `dim`).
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
function refuse(words) {
  throw new RangeError(`Program 'spectral-start': ${words}`);
}

/** The fewest vertices of a part laid out spectrally in `dim` dimensions (umap-learn's: fewer keep another start). */
export const spectralLeast = dim => 2 * dim + 1;

export const SPECTRAL_START = defineProgram({
  id: 'spectral-start',
  wasm: false,

  shape(params, lengths) {
    const { dim } = params;
    if (dim !== 2 && dim !== 3) refuse(`a start has 2 or 3 dimensions, not ${String(dim)}.`);
    const n = lengths.label;
    if (!Number.isSafeInteger(n) || n < 0) refuse(`label holds ${formatCountOf(n ?? 0, 'value')}: one a vertex.`);
    if (lengths.vectors !== n * (dim + 1)) refuse(`vectors holds ${formatCountOf(lengths.vectors, 'value')}, not ${dim + 1} for each of ${formatCountOf(n, 'vertex', 'vertices')}.`);
    if (lengths.start !== n * dim) refuse(`start holds ${formatCountOf(lengths.start, 'value')}, not ${dim} for each of ${formatCountOf(n, 'vertex', 'vertices')}.`);
    if (!(lengths.segStart >= 1 && lengths.segStart <= n + 1)) refuse(`segStart holds ${formatCountOf(lengths.segStart ?? 0, 'value')}: one more than the segments, at most n + 1 (${n + 1}), as graph-order writes it.`);
    const rowUnit = rowUnitOf(n);
    return {
      n, dim, starts: lengths.segStart, rowUnit, rowUnits: Math.ceil(n / rowUnit),
      // The most parts of a graph of n vertices that are laid out spectrally.
      boxes: Math.floor(n / spectralLeast(dim)),
    };
  },

  buffers: S => ({
    vectors: { type: 'f32', length: S.n * (S.dim + 1), role: 'input', row: S.dim + 1 },
    label: { type: 'i32', length: S.n, role: 'input' },
    // Read up to the segments only: past them, a linked array holds whatever its arena did.
    segStart: { type: 'i32', length: S.starts, role: 'input' },
    start: { type: 'f32', length: S.n * S.dim, role: 'input', row: S.dim },
    // Each part laid out spectrally: by axis, its starts' least and most and its eigenvector's least and most.
    box: { type: 'f64', length: S.boxes * S.dim * BOX_AXIS, role: 'state' },
    cursor: { type: 'i32', length: 1, role: 'scratch' },
    placed: { type: 'f32', length: S.n * S.dim, role: 'output', row: S.dim },
  }),

  phases: {
    // The segments (one more than the largest label), and how many of the largest are laid out spectrally.
    count: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 2,
      run(c) {
        const { n, dim } = c.S;
        const { label, segStart } = c.v;
        let segments = 0;
        for (let v = 0; v < n; v++) if (label[v] + 1 > segments) segments = label[v] + 1;
        let parts = 0;
        while (parts < segments && segStart[parts + 1] - segStart[parts] >= spectralLeast(dim)) parts++;
        c.part[0] = segments;
        c.part[1] = parts;
      },
    },

    // One unit, in steps: the box of each of the `a[0]` parts laid out spectrally, over its cells in scope order.
    boxes: {
      units: () => 1,
      scratch: ['cursor'],
      sends: (S, b) => b.box,
      writes: (S, a, u, P, into) => into.write('box', 0, a[0] * S.dim * BOX_AXIS),
      run(c, u, a) {
        const { n, dim } = c.S;
        const { vectors, label, start, box, cursor } = c.v;
        const parts = a[0];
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
          for (let axis = 0; axis < dim; axis++) finite += start[v * dim + axis] - start[v * dim + axis];
          for (let axis = 0; axis < dim; axis++) {
            const own = at + axis * BOX_AXIS;
            if (finite === 0) {
              const value = start[v * dim + axis];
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

    // A range of rows placed (`a[0]` the parts laid out spectrally); answers the cells of those parts.
    place: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.placed,
      writes: (S, a, u, P, into) => into.write('placed', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
      partial: 1,
      run(c, u, a) {
        const { dim } = c.S;
        const { vectors, label, start, box, placed } = c.v;
        const parts = a[0];
        let spectral = 0;
        for (let v = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); v < to; v++) {
          const part = label[v];
          if (part < 0 || part >= parts) {
            for (let axis = 0; axis < dim; axis++) placed[v * dim + axis] = start[v * dim + axis];
            continue;
          }
          spectral++;
          const at = part * dim * BOX_AXIS;
          for (let axis = 0; axis < dim; axis++) {
            const own = at + axis * BOX_AXIS;
            const least = box[own];
            const most = box[own + 1];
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
    const [segments, parts] = yield ['count'];
    if (parts > 0) yield ['boxes', parts];
    const spectral = (yield ['place', parts])[0];
    return { summary: { segments, parts, spectral, kept: S.n - spectral } };
  },

  // In vertices read, and in values placed.
  work: S => [
    { phase: 'count', count: S.n + 1 },
    { phase: 'boxes', count: S.n * S.dim },
    { phase: 'place', count: S.n * S.dim },
  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of eight (a phase of one unit: one
  // worker), for a price before this machine has run the program: what Suo's start measured in Chromium (developer
  // doc 40). The first run's own rates take their place.
  rates: {
    shared: { count: 2.4, boxes: 3, place: 8 },
    handed: { count: 2.4, boxes: 3, place: 10 },
  },

  examples: [
    {
      name: 'parts of 300, 40, 6 and 4 vertices and one with no edge, in two dimensions',
      params: { dim: 2 },
      inputs: rng => exampleSpectral(rng, 2, [300, 40, 6, 4], 1),
    },
    {
      name: 'one part in three dimensions, cells with no finite start, an axis of one value',
      params: { dim: 3 },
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
      params: { dim: 2 },
      inputs: rng => {
        const inputs = exampleSpectral(rng, 2, [30, 20], 2);
        for (let v = 0; v < 52; v++) if (inputs.label[v] === 1) inputs.start.fill(NaN, v * 2, v * 2 + 2);
        return inputs;
      },
    },
    {
      name: 'every part too small',
      params: { dim: 2 },
      inputs: rng => exampleSpectral(rng, 2, [4, 3, 2], 3),
    },
    {
      name: 'no vertex',
      params: { dim: 2 },
      inputs: () => ({ vectors: new Float32Array(0), label: new Int32Array(0), segStart: Int32Array.of(0), start: new Float32Array(0) }),
    },
  ],
});

/**
 * The inputs of an example: parts of `sizes` vertices (largest first, as
 * `graph-order.js` ranks them) and `alone` vertices in none, the vertices
 * shuffled, each part's vectors drawn (NaN past the pairs a part holds, as
 * `graph-eigen.js` answers), the starts drawn.
 */
function exampleSpectral(rng, dim, sizes, alone) {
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
  return { vectors, label, segStart: segStart.subarray(0, sizes.length + 1), start: exampleLatent(rng, n, dim) };
}
