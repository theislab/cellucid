/**
 * Which spec files each part of a browser run gets: every part about as long
 * as the others on the machine it runs on.
 *
 * A part's time is what its files took on GitHub's machines
 * (`scripts/browser-spec-seconds.json`, written by
 * `scripts/measure-browser-specs.py`), by system and engine: a file that takes
 * two minutes on Linux may take ten on a Mac, and a spec that needs the real
 * packages has a time of its own where they are (`PACKAGES_SET`), for without
 * them most of its tests skip. A count of tests says little of it: one test may
 * take a second or five minutes. A file nobody has measured
 * yet weighs the median of those that were, so a new spec needs no entry.
 *
 * The parts are filled heaviest file first, each into the lightest part so
 * far. The longest part is then longer than the mean by less than one file, so
 * what keeps parts even is that no file is much longer than a part's share.
 *
 * Every part of a run plans the same parts from the same tree, so each file is
 * in exactly one of them without the parts asking each other.
 *
 * @module scripts/lib/browser-parts
 */

import { readFileSync } from 'node:fs';

import { PACKAGES_SET } from '../test-suites.mjs';

const MEASURED = new URL('../browser-spec-seconds.json', import.meta.url);

/** Where nothing at all is measured, every file weighs the same. */
const UNMEASURED_SECONDS = 30;

/** @param {number[]} values */
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * What each name weighs: its seconds in `known`, or the median of `known` for
 * a name it does not hold. Never nothing, for a file whose tests all skip
 * still has to be opened, and one that weighed nothing would be dealt out as
 * if it were not there.
 *
 * @param {ReadonlyMap<string, number>} known
 * @returns {(name: string) => number}
 */
export function weighing(known) {
  const usual = known.size === 0 ? UNMEASURED_SECONDS : median([...known.values()]);
  return name => Math.max(1, known.get(name) ?? usual);
}

/**
 * How many seconds each spec file takes in `engine` on `system`, in the set
 * `set` (`CELLUCID_BROWSER_SET`).
 *
 * @param {'Linux' | 'macOS' | 'Windows'} system
 * @param {string} engine
 * @param {string} [set]
 * @param {{ cells: string[], seconds: Record<string, (number | null)[]> }} [measured]
 * @returns {(file: string) => number}
 */
export function secondsOn(system, engine, set = '', measured = JSON.parse(readFileSync(MEASURED, 'utf8'))) {
  const cell = measured.cells.indexOf(`${system} ${engine}${set === PACKAGES_SET ? ` ${PACKAGES_SET}` : ''}`);
  return weighing(new Map(Object.entries(measured.seconds)
    .map(([file, row]) => [file, row[cell] ?? null])
    .filter(([, seconds]) => seconds !== null)));
}

/**
 * Deal `files` out to `count` parts, in the order they were given within each.
 *
 * @template {{ file: string }} Item
 * @param {ReadonlyArray<Item>} files
 * @param {number} count
 * @param {(file: string) => number} secondsOf
 * @param {(files: Item[]) => boolean} fits - Whether one part may hold these files
 * @returns {{ files: Item[], seconds: number }[]}
 */
export function dealFiles(files, count, secondsOf, fits) {
  const parts = Array.from({ length: count }, () => ({ files: [], seconds: 0 }));
  const place = new Map(files.map((item, index) => [item, index]));
  const heaviestFirst = [...files].sort((a, b) => secondsOf(b.file) - secondsOf(a.file) || (a.file < b.file ? -1 : 1));
  const inOrder = items => items.sort((a, b) => place.get(a) - place.get(b));
  for (const item of heaviestFirst) {
    const part = [...parts].sort((a, b) => a.seconds - b.seconds).find(candidate => fits(inOrder([...candidate.files, item])));
    if (part === undefined) {
      throw Object.assign(new RangeError(`${count} parts do not hold ${files.length} spec files: no part has room for ${item.file}; run more parts.`), { code: 'parts-too-few' });
    }
    part.files = inOrder([...part.files, item]);
    part.seconds += secondsOf(item.file);
  }
  return parts;
}
