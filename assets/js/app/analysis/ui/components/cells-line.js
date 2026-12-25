/**
 * @fileoverview The line above a form's status line that says how many cells
 * its run takes, against the open ones: "10,084 of 11,769 cells". The one
 * such line of every form with a choice of cells, Analysis's
 * (`base/form-based-analysis.js`) and Compute's (`compute/ui/family-row.js`),
 * so a form that declares the choice has it with nothing to add. When it is
 * shown and what it says is `shared/cells-taken.js` `cellsLines`; of a line
 * given in more words and in fewer, it says the fullest that fits its panel
 * (`ui/components/fitted-words.js`).
 *
 * It is apart from the status line because it holds in every state of the
 * form: while the run needs something first, is refused, is priced or waits.
 * It is no live region: it follows a filter being dragged, and is read with
 * Run, which it describes (`aria-describedby`, its `id`).
 *
 * @module analysis/ui/components/cells-line
 */

import { createFittedWords } from '../../../ui/components/fitted-words.js';
import { createDomId } from '../../../utils/dom-id.js';
import { writeText } from '../../../utils/dom-utils.js';

/**
 * @returns {{root: HTMLParagraphElement, set: (lines: readonly string[]) => void}} `set` takes the line in its words,
 *   the fullest first; none leaves no line
 */
export function createCellsLine() {
  const root = document.createElement('p');
  root.className = 'status-line cells-line';
  root.dataset.tone = 'muted';
  root.id = createDomId('cells-line');
  root.hidden = true;
  const words = createFittedWords(root, text => writeText(root, text));
  return {
    root,
    set(lines) {
      root.hidden = lines.length === 0;
      words.say(lines.length === 0 ? '' : lines);
    },
  };
}
