/**
 * @fileoverview Saying what a state names of numbered groups that came out
 * different here, and that is left out.
 *
 * Cluster 3 of one run is not cluster 3 of another, nor is program 3. So a
 * filter, colors, names or an order a state gives to clusters, or to the
 * numbered columns of a table, are left out where the ones here are not the
 * ones they were given to (`fields.js` `showsGroupsOf`, the one place that
 * decides), each once, in one sentence for each field, or for each table. A highlight made
 * from such a cluster keeps its cells and its label and only names the
 * cluster no more: nothing shown changes, so nothing is said of it.
 *
 * A history gathers the parts of the state it puts back
 * (`history.js` `restoreTo`): a load says them in its one notice
 * (`session-serializer.js` `describeUnrestored`); an undo, or names dropped
 * as clusters are first computed, says them here.
 *
 * @module app/state/domains/left-out
 */

import { createListenerSet } from '../../../utils/listener-set.js';
import { notices } from '../../../utils/notices.js';
import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { createGathering } from './gathering.js';

/**
 * One thing left out: of which domain, the field as it is shown (a table's
 * columns by the table), what of it came out different, the groups it names
 * (`fields.js` `groupsRef`), and what it is to the person.
 *
 * @typedef {{domain: string, field: string, parts: 'clusters'|'columns', of: string, what: 'filter'|'colors'|'names'|'order'|'highlight'}} LeftOut
 */

/** What a sentence says is left out, in the order it says them. */
const SAID = Object.freeze(['filter', 'colors', 'names', 'order']);
/** Those a sentence says of as one thing. */
const ONE = Object.freeze(['filter', 'order']);

/** The parts said before, by what they are: an undo and a redo over the same one say it once. */
const told = new Set();

/**
 * One sentence for each field something is left out of; none for highlights.
 *
 * @param {ReadonlyArray<LeftOut>} parts
 * @returns {string[]}
 */
export function leftOutSentences(parts) {
  /** @type {Map<string, {held: Set<string>, parts: string}>} */
  const byField = new Map();
  for (const { field, parts: differ, what } of parts) {
    if (!SAID.includes(what)) continue;
    if (!byField.has(field)) byField.set(field, { held: new Set(), parts: differ });
    byField.get(field).held.add(what);
  }
  return [...byField].map(([field, { held, parts: differ }]) => {
    const what = SAID.filter(part => held.has(part));
    const list = what.length === 1 ? what[0] : `${what.slice(0, -1).join(', ')} and ${what.at(-1)}`;
    const verb = what.length === 1 && ONE.includes(what[0]) ? 'is' : 'are';
    return `The ${list} on ${PLAIN_QUOTE(field)} ${verb} left out: its ${differ} came out different here.`;
  });
}

/**
 * The label of the step that records what was left out: what stands in a
 * list of steps where a filter, colors, names or an order of a saved state went.
 *
 * @param {ReadonlyArray<LeftOut>} parts
 * @returns {string}
 */
export function leftOutLabel(parts) {
  const fields = [...new Set(parts.map(part => part.field))];
  const differ = [...new Set(parts.map(part => part.parts))].join(' and ');
  const what = [...SAID, 'highlight'].filter(each => parts.some(part => part.what === each)).map(each => (each === 'highlight' ? 'highlight links' : each));
  return `Left out on ${fields.map(PLAIN_QUOTE).join(', ')}, whose ${differ} came out different here: ${what.join(', ')}`;
}

/** @type {ReturnType<typeof createGathering<LeftOut>>} */
const gathering = createGathering(parts => {
  tellLeftOut(parts);
  outside.notify(parts);
});
/** @type {import('../../../utils/listener-set.js').ListenerSet<[LeftOut[]]>} */
const outside = createListenerSet('what was left out');

/** Hear what is left out while no state is put back; returns the unsubscribe. */
export const onLeftOut = outside.add;

/** Run `task`, which puts a state back, and gather what it leaves out (`gathering.js`). */
export const gatherLeftOut = gathering.gather;

/** Report parts left out: to the restore under way, or to the person. @param {LeftOut[]} parts */
export const reportLeftOut = gathering.report;

/**
 * Say to the person what was left out and not said before.
 * @param {ReadonlyArray<LeftOut>} parts
 */
export function tellLeftOut(parts) {
  const id = ({ field, of, what }) => JSON.stringify([field, of, what]);
  const fresh = parts.filter(part => !told.has(id(part)));
  for (const part of fresh) told.add(id(part));
  const sentences = leftOutSentences(fresh);
  // Said once, and nowhere else to read: it stays until dismissed.
  if (sentences.length > 0) notices.warning(sentences.join(' '), { category: 'data', duration: 0 });
}
