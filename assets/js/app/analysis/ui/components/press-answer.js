/**
 * @fileoverview What a press in the expanded view did, said in one line at
 * the control pressed: done, refused or failed alike. The view may fill the
 * window, where a notice card has no room, and a person looks at the button
 * they pressed. A card says it only once the view is closed, when the line is
 * gone (`sayInCard`).
 *
 * The line's room is held while it is empty, so nothing beside it moves.
 *
 * @module analysis/ui/components/press-answer
 */

import { createButton, createDetailedStatusLine } from '../../../ui/components/controls.js';
import { createFittedWords } from '../../../ui/components/fitted-words.js';
import { failureDetails, sayFailure } from '../../../../utils/errors.js';

/**
 * @typedef {Object} PressAnswer
 * @property {string} line - What came of it, in few words, without a full stop
 * @property {readonly string[]} [shorter] - The line in fewer words, the fuller first, for a place without room for all of it
 * @property {string|null} rest - What else there is to know, in whole sentences: behind the line's (i)
 * @property {'muted'|'success'|'warning'|'danger'} tone
 * @property {unknown} [error] - What failed, for a card's Details
 * @property {string} [category] - A card's (`download` where it is of a file or the figure)
 * @property {{title: string, run: () => void}} [open] - What it made can be opened, from the same line
 */

/** @type {PressAnswer} */
const NOTHING = Object.freeze({ line: '', rest: null, tone: 'muted' });

/**
 * What came of a press that failed or was refused.
 *
 * @param {string} line - "PNG not saved"
 * @param {string} why
 * @param {{refused?: boolean, error?: unknown}} [how] - `refused`: nothing broke, the person can put it right
 * @returns {PressAnswer}
 */
export const notDone = (line, why, { refused = false, error } = {}) => ({ line, rest: why, tone: refused ? 'warning' : 'danger', ...(error === undefined ? {} : { error }) });

/** Why a file is not written now, as an answer: something the person can put right. */
export const notSavedYet = (/** @type {string} */ format, /** @type {string} */ why) => notDone(`${format} not saved`, why, { refused: true });

/** What a press says while its work goes on. @returns {PressAnswer} */
export const underWay = (/** @type {string} */ doing) => ({ line: `${doing}…`, rest: null, tone: 'muted' });

/**
 * The cells behind the view colored by a name pressed in it, which the view hides.
 * @returns {PressAnswer}
 */
export const mapColored = (/** @type {string} */ name) => ({ line: `Map colored by ${name}`, shorter: [`Colored by ${name}`, 'Map colored'], rest: null, tone: 'success' });

/**
 * Write a file a person asked for and answer for it; null where there is
 * nothing to write.
 *
 * @param {string} format - `PNG`, `SVG`, `PDF`, `CSV` or `GMT`
 * @param {() => Promise<string[]|null>|string[]|null} write - Writes it, and gives what there is to say of it in whole
 *   sentences; null when it wrote nothing
 * @param {{refusal: (format: string) => Promise<PressAnswer|null>, otherVersion: () => ({reason: string}|null)}} of - Why
 *   no file is written now; and what is said of a result another version of Cellucid computed (`app/compute/other-version.js`)
 * @returns {Promise<PressAnswer|null>}
 */
export async function answerForFile(format, write, { refusal, otherVersion }) {
  const made = otherVersion();
  const refused = await refusal(format);
  if (refused !== null) return refused;
  let rest;
  try {
    rest = await write();
  } catch (error) {
    return notDone(`${format} not saved`, sayFailure(error), { error });
  }
  if (rest === null) return null;
  const whole = made === null ? rest : [...rest, made.reason];
  return { line: `${format} saved`, rest: whole.length === 0 ? null : whole.join(' '), tone: made === null ? 'success' : 'warning' };
}

/**
 * An answer as a notice card: what came of a press whose line is gone.
 *
 * @param {import('../../../../utils/notices.js').NoticeCards} notifications
 * @param {PressAnswer} answer
 */
export function sayInCard(notifications, { line, rest, tone, error, category = 'download' }) {
  const publish = tone === 'danger' ? 'error' : tone === 'warning' ? 'warning' : 'success';
  notifications[publish](`${line}.${rest === null ? '' : ` ${rest}`}`, { ...(error === undefined ? {} : failureDetails(error)), category });
}

/**
 * The line at a control of the expanded view.
 *
 * @param {{label: string}} options - The (i)'s accessible name ("About the file saved")
 */
export function createPressLine({ label }) {
  const status = createDetailedStatusLine({ tip: 'press-answer', label });
  status.root.classList.add('press-answer');
  /** @type {PressAnswer|null} */
  let said = null;
  const words = createFittedWords(status.root, text => status.set(text, (said ?? NOTHING).rest, (said ?? NOTHING).tone));
  /** @type {(() => void)|null} */
  let next = null;
  const action = createButton({ label: 'Open', variant: 'quiet-primary', className: 'btn-compact press-answer-next', onClick: () => next?.() });
  action.hidden = true;
  status.row.append(action);

  /** Say an answer; null empties the line. */
  function say(/** @type {PressAnswer|null} */ answer) {
    said = answer;
    const { line, shorter = [], open = null } = answer ?? NOTHING;
    words.say([line, ...shorter]);
    next = open?.run ?? null;
    action.hidden = open === null;
    if (open !== null) action.title = open.title;
  }

  return { root: status.root, say, says: (/** @type {PressAnswer} */ answer) => said === answer };
}

/** @typedef {ReturnType<typeof createPressLine>} PressLine */

/**
 * Buttons that each write a file, in one row, and the line that answers for
 * them after the last.
 *
 * @param {Array<{label: string, title: string, press: () => Promise<PressAnswer|null>}>} files - `press`: its owner hears
 *   of one that rejects
 * @param {(answer: PressAnswer|null, line: PressLine) => void} say - Says a press's answer on the line or, once that is gone, in a card
 * @returns {{root: HTMLDivElement, line: PressLine}}
 */
export function createFileRow(files, say) {
  const root = document.createElement('div');
  root.className = 'press-answer-row';
  const line = createPressLine({ label: 'About the file saved' });
  for (const { label, title, press } of files) {
    root.append(createButton({
      label, title, variant: 'quiet', onClick: () => {
        line.say(underWay('Saving'));
        press().then(answer => say(answer, line), () => line.say(null));
      },
    }));
  }
  root.append(line.root);
  return { root, line };
}
