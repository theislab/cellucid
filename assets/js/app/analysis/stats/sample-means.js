/**
 * @fileoverview One value a sample: the mean of the values its cells of a
 * group have. A plot of them shows each sample once and a test of them counts
 * samples, where one of the cells takes a donor's thousands of cells for
 * thousands of donors. The mean is of the values as they are plotted
 * (`log1p(norm.)`), as `groupby(sample).mean()` of scanpy's `obs_df` has it;
 * a sum of counts and its model are Differential expression's
 * (`pseudobulk.js`).
 *
 * Pure (importable in Node). The means are written as steps
 * (`shared/concurrency-utils.js` `Steps`): the page's thread runs them in
 * slices.
 *
 * @module analysis/stats/sample-means
 */

/** Cells one step of a pass covers: where the page's thread may be handed back within a group. */
const CELLS_A_STEP = 65_536;

/**
 * Of whom a page's values are, where each is a sample's.
 *
 * @typedef {Object} PageSamples
 * @property {string} field - The field that names the samples
 * @property {Uint32Array} codes - By value: its sample's code
 * @property {string[]} names - By value: its sample's name
 * @property {Uint32Array} cells - By value: how many cells it is the mean of
 * @property {number} withoutSample - Cells of the group with a value and no sample
 * @property {ArrayLike<number>} cellIndices - The group's cells
 */

/**
 * Pages of cells as pages of samples: each page's values are its samples'
 * means, ascending, with whose each is (`samples`). A sample whose cells of
 * the group have no value has none.
 *
 * @param {ReadonlyArray<{values: ArrayLike<number>, cellIndices: ArrayLike<number>, variableInfo: Object}>} pages
 * @param {{field: string, codes: ArrayLike<number>, missingCode: number, names: ReadonlyArray<string>}} samples - Each
 *   cell's sample, and the samples' names by code
 * @returns {import('../shared/concurrency-utils.js').Steps<Array<Object & {values: Float64Array, samples: PageSamples}>>}
 */
export function* sampleMeansSteps(pages, { field, codes, missingCode, names }) {
  const sums = new Float64Array(names.length);
  const counts = new Uint32Array(names.length);
  const made = [];
  for (const { cellIndices, ...page } of pages) {
    const { values } = page;
    sums.fill(0);
    counts.fill(0);
    let withoutSample = 0;
    for (let from = 0; from < values.length; from += CELLS_A_STEP) {
      const to = Math.min(values.length, from + CELLS_A_STEP);
      for (let i = from; i < to; i++) {
        const value = values[i];
        if (!Number.isFinite(value)) continue;
        const code = codes[cellIndices[i]];
        if (code === missingCode) {
          withoutSample += 1;
          continue;
        }
        sums[code] += value;
        counts[code] += 1;
      }
      yield;
    }
    const held = [];
    for (let code = 0; code < counts.length; code++) if (counts[code] > 0) held.push({ code, mean: sums[code] / counts[code] });
    held.sort((a, b) => a.mean - b.mean || a.code - b.code);
    made.push({
      ...page,
      values: Float64Array.from(held, ({ mean }) => mean),
      variableInfo: { ...page.variableInfo, meanPer: field },
      samples: {
        field,
        codes: Uint32Array.from(held, ({ code }) => code),
        names: held.map(({ code }) => names[code]),
        cells: Uint32Array.from(held, ({ code }) => counts[code]),
        withoutSample,
        cellIndices,
      },
    });
  }
  return made;
}

/** The cells of a page: its own, or those its samples' means are of. */
export const cellsOfPage = page => page.samples?.cellIndices ?? page.cellIndices;

/**
 * The values of the same samples side by side, as a test that compares each
 * sample with itself takes them.
 *
 * @param {ReadonlyArray<{values: ArrayLike<number>, samples: PageSamples}>} pages
 * @returns {{groups: Float64Array[], samples: number, inSeveral: number, inEvery: number}} `groups`: by page, every
 *   sample's value, NaN where it has none; `inSeveral`, `inEvery`: the samples with one in two of the pages or more, and in
 *   each of them
 */
export function valuesBySample(pages) {
  const place = new Map([...new Set(pages.flatMap(({ samples }) => [...samples.codes]))].sort((a, b) => a - b).map((code, at) => [code, at]));
  const held = new Uint32Array(place.size);
  const groups = pages.map(({ values, samples }) => {
    const own = new Float64Array(place.size).fill(NaN);
    samples.codes.forEach((code, i) => {
      own[place.get(code)] = values[i];
      held[place.get(code)] += 1;
    });
    return own;
  });
  const over = least => held.reduce((count, of) => count + (of >= least ? 1 : 0), 0);
  return { groups, samples: place.size, inSeveral: over(2), inEvery: over(pages.length) };
}
