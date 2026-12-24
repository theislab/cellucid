/**
 * @fileoverview What a restore could not use, said in one place: gathered by
 * the restore under way, which says how it ended in one notice, or said by
 * itself where none is.
 *
 * Two kinds are gathered so: the settings this version cannot use
 * (`unread-settings.js`), and what names groups that came out different here
 * (`left-out.js`). Said beside the restore's own notice, either would sit
 * next to "Session fully restored".
 *
 * @module app/state/domains/gathering
 */

/**
 * @template T
 * @param {(parts: T[]) => void} say - Says parts no restore is gathering
 */
export function createGathering(say) {
  /** The restores gathering, the latest last. @type {T[][]} */
  const open = [];
  return Object.freeze({
    /**
     * Run `task` and gather what is reported meanwhile. A restore that another
     * one supersedes gathers only until it ends.
     *
     * @template R
     * @param {() => Promise<R>} task
     * @returns {Promise<{result: R, parts: T[]}>}
     */
    async gather(task) {
      /** @type {T[]} */
      const parts = [];
      open.push(parts);
      try {
        return { result: await task(), parts };
      } finally {
        open.splice(open.indexOf(parts), 1);
      }
    },
    /** Give `parts` to the restore gathering them, or say them; nothing when none. @param {T[]} parts */
    report(parts) {
      if (parts.length === 0) return;
      if (open.length > 0) open[open.length - 1].push(...parts);
      else say(parts);
    },
  });
}
