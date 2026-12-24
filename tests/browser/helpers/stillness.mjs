/**
 * Whether a page stands still, and what kept it from it.
 *
 * A settle reads the page round after round (`tests/browser/helpers/control-walk.mjs`,
 * `history-keyboard-chrome.spec.mjs`) and ends when its readings agree. One
 * that gives up says which of them never did, with the two last values, so
 * its failure names its cause without a recording. Runs in the page:
 * `await import('/tests/browser/helpers/stillness.mjs')`.
 */

/** The most characters of a value a failure prints. */
const SAID = 160;

/**
 * Two values of a fact as they are said: from a little before where they
 * begin to differ.
 * @param {string|undefined} from
 * @param {string|undefined} to
 */
function apart(from = 'nothing', to = 'nothing') {
  let at = 0;
  while (at < from.length && from[at] === to[at]) at += 1;
  const start = Math.max(0, at - 20);
  const cut = text => `${start > 0 ? '…' : ''}${text.slice(start, start + SAID)}${text.length > start + SAID ? '…' : ''}`;
  return `from ${cut(from)} to ${cut(to)}`;
}

/**
 * An element as a failure names it: its id, or its classes inside the nearest
 * element with one, and whether it is on the screen.
 * @param {Element} element
 */
export function elementWords(element) {
  const holder = element.closest('[id]');
  const own = `${element.localName}${[...element.classList].map(name => `.${name}`).join('')}`;
  const name = holder === element ? `#${element.id}` : `${holder === null ? '' : `#${holder.id} `}${own}`;
  return element.getClientRects().length > 0 ? name : `${name} (not on the screen)`;
}

/**
 * The readings of one settle.
 *
 * `take` one a round: what is under way now, in words ("the camera"), and
 * the facts compared with the round before, by name. It says how many
 * rounds in a row the page stood still for: nothing under way, every fact as
 * it was.
 */
export function createStillness() {
  let rounds = 0;
  let agreed = 0;
  /** @type {Map<string, string>|null} */
  let last = null;
  /** The rounds each thing was under way in. @type {Map<string, number>} */
  const underWay = new Map();
  /** How often each fact changed, and between which values last. @type {Map<string, {times: number, from: string|undefined, to: string|undefined}>} */
  const changed = new Map();
  return {
    /**
     * @param {{underWay: string[], facts: Record<string, unknown>}} reading
     * @returns {number}
     */
    take(reading) {
      rounds += 1;
      const now = new Map(Object.entries(reading.facts).map(([name, value]) => [name, JSON.stringify(value)]));
      let same = last !== null;
      if (last !== null) {
        for (const name of new Set([...last.keys(), ...now.keys()])) {
          if (last.get(name) === now.get(name)) continue;
          same = false;
          changed.set(name, { times: (changed.get(name)?.times ?? 0) + 1, from: last.get(name), to: now.get(name) });
        }
      }
      for (const name of new Set(reading.underWay)) underWay.set(name, (underWay.get(name) ?? 0) + 1);
      agreed = same && reading.underWay.length === 0 ? agreed + 1 : 0;
      last = now;
      return agreed;
    },
    /** What kept the page from standing still, the most often first. */
    words() {
      const all = [
        ...[...underWay].map(([name, times]) => ({ times, text: `${name} under way in ${times}` })),
        ...[...changed].map(([name, { times, from, to }]) => ({ times, text: `${name} changed ${times} times, last ${apart(from, to)}` })),
      ].sort((a, b) => b.times - a.times);
      return `in ${rounds} rounds: ${all.length === 0 ? 'nothing moved' : all.map(({ text }) => text).join('; ')}`;
    },
  };
}
