/**
 * Whether what is being opened has come to rest: its first view drawn and
 * every cell asked for read.
 *
 * A large dataset opens with a first view and grows in place to the cells
 * asked for (`app/open-cells-resize.js`). Until then a count is of the cells
 * open so far, and what is computed on them is out of date a moment later.
 * The person sees the opening move; an agent or a notebook's script sees an
 * answer like any other. So this one place says what is still to come
 * (`openingOf`, in the dataset's summary), and lets what must have every cell
 * wait for the rest, by its event (`openingAtRest`: `app/actions/dispatcher.js`,
 * `awaitsOpening`).
 *
 * An opening is under way from the moment it starts until its first view is
 * drawn (`data/opening-progress.js`); its growth begins before that ends, so
 * no moment between the two is at rest.
 *
 * @module data/opening-rest
 */

import { getOpeningProgress } from './opening-progress.js';
import { awaitWithSignal } from '../utils/abort.js';
import { formatCountOf } from '../utils/format-units.js';
import { createListenerSet } from '../utils/listener-set.js';
import { promiseWithResolvers } from '../utils/promise-resolvers.js';

/** @typedef {{to: number, stopped: string|null}} OpeningGrowth - `to`: the cells asked for; `stopped`: why reading them ended before, or null while it goes on */

/** @type {OpeningGrowth|null} */
let growth = null;
const changed = createListenerSet('the opening\'s growth');

/**
 * The growth of the cells open, said by its owner (`app/open-cells-resize.js`):
 * null once the cells asked for are open, or another dataset is.
 *
 * @param {OpeningGrowth|null} next
 */
export function setOpeningGrowth(next) {
  growth = next === null ? null : Object.freeze({ to: next.to, stopped: next.stopped });
  changed.notify();
}

/**
 * What an opening under way waits on, in a few words, or null at rest. A
 * growth that stopped is at rest: nothing is still to come.
 *
 * @param {ReturnType<typeof getOpeningProgress>} [progress]
 * @returns {string|null}
 */
export function openingUnderWay(progress = getOpeningProgress()) {
  const opening = progress.snapshot();
  if (opening !== null && opening.state === 'running') return `Opening ${opening.title}`;
  return growth !== null && growth.stopped === null ? `Reading the ${formatCountOf(growth.to, 'cell')} asked for` : null;
}

/** Whether the cells open are still growing to those asked for. */
export function openingGrows() {
  return growth !== null && growth.stopped === null;
}

/**
 * What is still to come of the cells the open dataset was asked to open with
 * (`subset`: its reader's, whose plan says it from the first view on, before
 * its growth begins), or null: they are all open.
 *
 * @param {{growth?: {target: number}|null}|null} [subset]
 * @returns {OpeningGrowth|null}
 */
export function openingOf(subset = null) {
  if (growth !== null) return growth;
  return subset?.growth != null && openingUnderWay() !== null ? Object.freeze({ to: subset.growth.target, stopped: null }) : null;
}

/**
 * Resolves once `holds()` does, now or as what is being opened changes;
 * rejects with `signal`'s reason when it aborts first.
 *
 * @param {() => boolean} holds
 * @param {AbortSignal|null} signal
 * @param {ReturnType<typeof getOpeningProgress>} progress
 * @returns {Promise<void>}
 */
async function once(holds, signal, progress) {
  while (!holds()) {
    const { promise: moved, resolve } = promiseWithResolvers();
    const look = () => {
      if (holds()) resolve();
    };
    const stops = [progress.subscribe(look), changed.add(look)];
    try {
      await awaitWithSignal(moved, signal);
    } finally {
      for (const stop of stops) stop();
    }
  }
}

/**
 * Resolves once no opening is under way (one begun meanwhile is waited for
 * too); rejects with `signal`'s reason when it aborts first. `tell` hears
 * what it waits on, again when that changes.
 *
 * @param {AbortSignal|null} [signal]
 * @param {(words: string) => void} [tell]
 * @param {ReturnType<typeof getOpeningProgress>} [progress]
 * @returns {Promise<void>}
 */
export async function openingAtRest(signal = null, tell = () => {}, progress = getOpeningProgress()) {
  for (let words = openingUnderWay(progress); words !== null; words = openingUnderWay(progress)) {
    tell(words);
    const said = words;
    await once(() => openingUnderWay(progress) !== said, signal, progress);
  }
}

/**
 * Resolves once no opening waits for its first view: what grows after it is
 * read behind what the person does.
 *
 * @param {AbortSignal|null} [signal]
 * @param {ReturnType<typeof getOpeningProgress>} [progress]
 * @returns {Promise<void>}
 */
export function firstViewStands(signal = null, progress = getOpeningProgress()) {
  return once(() => progress.snapshot()?.state !== 'running', signal, progress);
}

/**
 * Resolves once an opening is under way: the one that is, or the next.
 *
 * @param {AbortSignal|null} [signal]
 * @param {ReturnType<typeof getOpeningProgress>} [progress]
 * @returns {Promise<void>}
 */
export function openingBegins(signal = null, progress = getOpeningProgress()) {
  return once(() => openingUnderWay(progress) !== null, signal, progress);
}
