/**
 * @fileoverview What the caller of a call that takes long is told while it
 * runs. Whoever asked from outside the tab (an agent's app) sees none of the
 * tab's cards, so the cards' words go to it: what each job begun for the call
 * is doing, how far it is and what is left, or why nothing moves (a host that
 * limits its readers). They are looked at every `LOOK_EVERY_MS` and told when
 * they changed. A call with no news is said to go on every `AGAIN_AFTER_MS`:
 * an app that hears nothing shows nothing, or takes the call for lost.
 *
 * A call that ends before the first look tells nothing.
 *
 * @module app/agent/bridge/call-progress
 */

import { formatDuration } from '../../../utils/format-units.js';

/** How often the cards are looked at: a person reads a line no faster. */
export const LOOK_EVERY_MS = 2_000;

/** After this long without news, the call is said to go on: well under the minute after which an app may give a silent call up. */
export const AGAIN_AFTER_MS = 30_000;

/**
 * Follow one call until the returned function is called.
 *
 * @param {{
 *   title: string,
 *   work: () => Array<{id: string, words: string}>,
 *   waitsFor: () => string|null,
 *   held: () => boolean,
 *   tell: (message: string) => void,
 *   now: () => number,
 *   timers: {setTimeout: Function, clearTimeout: Function},
 * }} options - `title`: what the call does, as people name it; `work`: the
 *   jobs with a card open (`jobsUnderWay`), of which those begun before the
 *   call are not its own; `waitsFor`: what it waits for before it may begin,
 *   or null; `held`: whether nothing is to be said now (the person is asked,
 *   which the caller was told)
 * @returns {() => void}
 */
export function followCall({ title, work, waitsFor, held, tell, now, timers }) {
  const startedAt = now();
  const before = new Set(work().map(job => job.id));
  let said = null;
  let saidAt = startedAt;
  const look = () => {
    timer = timers.setTimeout(look, LOOK_EVERY_MS);
    if (held()) return;
    const jobs = work().filter(job => !before.has(job.id));
    const news = waitsFor() ?? (jobs.length === 0 ? null : jobs.map(job => job.words).join('; '));
    const at = now();
    if (news !== null && news !== said) {
      said = news;
      tell(news);
    } else if (at - saidAt >= AGAIN_AFTER_MS) {
      tell(`${news ?? title} (${formatDuration(Math.round((at - startedAt) / 1000) * 1000)} so far)`);
    } else {
      return;
    }
    saidAt = at;
  };
  let timer = timers.setTimeout(look, LOOK_EVERY_MS);
  return () => timers.clearTimeout(timer);
}
