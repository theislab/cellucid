/**
 * @fileoverview What the Session panel says of a session a link opened, below
 * the Dataset box: whose file it is and what it was saved on; one line for
 * what waits for the person (their copy of its data, results it left out),
 * with its button; and one for their own work on the dataset, kept here, with
 * the way back to it.
 *
 * It says what stands, so there is nothing to close: it goes when another
 * dataset or another history is shown. While no dataset is shown, the empty
 * viewer says what waits too (`onWaits`), since the panel may be closed or
 * scrolled away.
 *
 * @module ui/modules/linked-session-card
 */

import { requireExactKeys } from '../../../utils/exact-record.js';
import { webLink, writeText } from '../../utils/dom-utils.js';

const CARD_DOM_KEYS = Object.freeze(['root', 'name', 'from', 'savedOn', 'waits', 'waitsText', 'waitsAction', 'own', 'ownText', 'ownAction']);

/**
 * One line and its button.
 *
 * @typedef {{text: string, action: string, run: () => void, title?: string}} CardLine
 */

/** The failures of a host that serves a file and lets no other site read it: the person's own browser downloads it all the same. */
const NOT_LET_READ = Object.freeze(['host-no-cors', 'host-file-no-cors', 'host-unreachable-or-no-cors']);

/**
 * The way on from a session's link whose host lets no other site read it:
 * its download, in the browser's own hands, to be opened from this computer.
 *
 * @param {string} input - The link
 * @param {unknown} error - Why it was not read
 * @returns {{label: string, run: () => void}|null} Null where that is not why, or the link is no web address
 */
export function downloadOfLink(input, error) {
  const code = /** @type {{code?: unknown}|null} */ (error)?.code;
  const link = typeof code === 'string' && NOT_LET_READ.includes(code) ? webLink(input.trim(), '') : null;
  return link === null ? null : { label: 'Download it', run: () => link.click() };
}

/**
 * @param {{dom: Record<string, HTMLElement>, onWaits: (line: (CardLine & {session: string, from: string})|null) => void}} options -
 *   `onWaits`: told of each line that waits for the person, with the session it is of, and null once none does
 */
export function initLinkedSessionCard({ dom, onWaits }) {
  requireExactKeys(dom, [...CARD_DOM_KEYS], 'The linked session card');
  const controller = new AbortController();
  /** @type {{waits: CardLine|null, own: CardLine|null}} */
  const lines = { waits: null, own: null };

  for (const key of /** @type {Array<'waits'|'own'>} */ (['waits', 'own'])) {
    dom[`${key}Action`].addEventListener('click', () => lines[key]?.run(), { signal: controller.signal });
  }

  /** @param {'waits'|'own'} key @param {CardLine|null} line */
  function write(key, line) {
    lines[key] = line;
    dom[key].hidden = line === null;
    if (key === 'waits') onWaits(line === null ? null : { ...line, session: dom.name.textContent ?? '', from: `${dom.from.textContent ?? ''} · ${dom.savedOn.textContent ?? ''}` });
    if (line === null) return;
    writeText(dom[`${key}Text`], line.text);
    writeText(dom[`${key}Action`], line.action);
    dom[key].title = line.title ?? '';
  }

  function hide() {
    dom.root.hidden = true;
    write('waits', null);
    write('own', null);
  }

  return Object.freeze({
    /** @param {{name: string, from: string, savedOn: string}} session */
    show({ name, from, savedOn }) {
      write('waits', null);
      write('own', null);
      writeText(dom.name, `Session: ${name}`);
      writeText(dom.from, from);
      writeText(dom.savedOn, savedOn);
      dom.root.hidden = false;
    },
    /** What waits for the person (null: nothing does). @param {CardLine|null} line */
    waits: line => write('waits', line),
    /** Their own work, kept here (null: none is). @param {CardLine|null} line */
    own: line => write('own', line),
    hide,
    destroy() {
      controller.abort();
      hide();
    },
  });
}
