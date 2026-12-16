/**
 * When two captures count as the same picture: when every byte of every
 * pixel is equal.
 *
 * Two draws of identical inputs (data, camera, viewport, draw order, GPU
 * stores) through the same drawing path give identical pixels: at once on a
 * hardware renderer, and on a software one once it has settled the code it
 * runs its programs on, where a parity spec draws both sides again while they
 * differ (`settled-frame.mjs`). No tolerance either way. A pixel that still differs is a defect, reported with how
 * many differ, by how much, and where.
 */

/**
 * Compare two RGBA buffers of the same size: how many pixels differ, by how
 * much at most, and the first few with their position and both values.
 */
export function comparePixels(left, right, width) {
  if (left.length !== right.length) {
    throw new RangeError(`Pixel buffers differ in size: ${left.length} vs ${right.length}`);
  }
  let lit = 0;
  let mismatched = 0;
  let maxDelta = 0;
  const first = [];
  for (let index = 0; index < left.length; index += 4) {
    if (left[index + 3] !== 0) lit += 1;
    let delta = 0;
    for (let channel = 0; channel < 4; channel++) {
      delta = Math.max(delta, Math.abs(left[index + channel] - right[index + channel]));
    }
    if (delta === 0) continue;
    mismatched += 1;
    if (delta > maxDelta) maxDelta = delta;
    if (first.length < 8) {
      const pixel = index / 4;
      first.push([
        pixel % width,
        Math.floor(pixel / width),
        Array.from(left.subarray(index, index + 4)),
        Array.from(right.subarray(index, index + 4)),
      ]);
    }
  }
  return { lit, mismatched, maxDelta, first };
}

/** How many settled comparisons (`untilSame`, `settled-frame.mjs`) are giving their verdict now, in this realm. */
let settledComparisons = 0;

/**
 * Run `compare` as a settled comparison's verdict: `untilSame` gives every
 * verdict through it, and only there may `pixelParityVerdict` be asked.
 *
 * @template T
 * @param {() => T} compare
 * @returns {T}
 */
export function settledVerdict(compare) {
  settledComparisons += 1;
  try {
    return compare();
  } finally {
    settledComparisons -= 1;
  }
}

/**
 * Null when `report` ({lit, mismatched, maxDelta, first}) shows no pixel that
 * differs, otherwise one line saying how many differ, by how much at most and
 * the first few with both values.
 *
 * Asked only inside a settled comparison (`untilSame`, which draws both
 * sides again while a software renderer has not settled): outside one it
 * throws, since a verdict of "the same bytes" taken from one pair of draws
 * fails on a software renderer that has not settled the code it runs its
 * programs on. That two pictures differ is read from `comparePixels`'s
 * `mismatched` alone.
 */
export function pixelParityVerdict(report, label = 'capture') {
  if (settledComparisons === 0) {
    throw new Error(`${label}: a verdict that two pictures are the same bytes is given only inside untilSame ` +
      '(tests/browser/helpers/settled-frame.mjs), which draws both sides again until a software renderer has settled.');
  }
  const { lit, mismatched, maxDelta } = report;
  if (mismatched === 0) return null;
  return (
    `${label}: ${mismatched} of ${lit} lit pixels differ, max delta ${maxDelta}, ` +
    `first ${JSON.stringify(report.first ?? [])}`
  );
}
