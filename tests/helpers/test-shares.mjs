/**
 * The tests of one body run in shares by several numbered files (`<body>-<k>-of-<n>.test.mjs`, which the runner starts
 * beside one another), when one file of them all would outlast the rest of `npm test`: each file runs every n-th test of
 * the body, from the k-th, so together they run each test once.
 */
import test from 'node:test';

/**
 * `test` of `node:test` for a body run in shares: of the tests registered with it, in their order, it registers those at
 * `part - 1`, `part - 1 + parts`, `part - 1 + 2 * parts`, … and passes over the others.
 *
 * @param {number} part - From 1
 * @param {number} parts
 * @returns {(...registration: Parameters<typeof test>) => void}
 */
export function testShare(part, parts) {
  if (!(Number.isInteger(parts) && parts >= 1 && Number.isInteger(part) && part >= 1 && part <= parts)) {
    throw new RangeError(`part ${part} of ${parts}: a part is from 1 to the number of parts`);
  }
  let index = 0;
  return (...registration) => {
    if (index++ % parts === part - 1) test(...registration);
  };
}
