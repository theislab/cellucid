/**
 * @fileoverview The body of a job's card, one for every long piece of work
 * the app shows: a save, an export, a computation, a read, a session load
 * (the notification center's cards, `app/notification-center.js`). The panel
 * that started one says it in a line of its own (`jobs/job-watch.js`).
 *
 * - **The title**, alone on its line: which job it is. It is never cut: a
 *   title holding a name of the person's (a field, a file) comes with a
 *   shorter one (`shortTitle`), shown where the whole does not fit.
 * - **The bar**: how far the job has come, or moving without a share while
 *   that is not known.
 * - **One short line**: of the share, the rate and the time left, what is
 *   known (`53% · 12 MB/s · ~13 s left`), or the one word for why nothing
 *   moves (`Queued`), or how the job ended (`Done in 45 s`).
 *
 * Everything else is behind the (i) beside the title, and kept current while
 * it is open: the step under way, the amount read, the job's notes, and once
 * it ended, its outcome in a sentence and a failure's own words.
 *
 * A screen reader is told the step, each quarter of the share and the
 * outcome, not every tick: the line changes several times a second, and a
 * hidden element beside it changes only then.
 *
 * @module app/jobs/job-card
 */

import { createInfoTip } from '../ui/components/controls.js';
import { writeText } from '../utils/dom-utils.js';
import { createDomId } from '../utils/dom-id.js';
import { formatPercent } from '../../utils/format-units.js';
import { failureLines, jobLine } from './job-parts.js';

/** @typedef {import('./job-parts.js').JobParts} JobParts */

/** Whether `element`'s one line of text is wider than the element. */
function overflows(element) {
  return element.scrollWidth > element.clientWidth;
}

/**
 * Show the first of `texts` that fits `element` on one line, else the last.
 * Nothing is measured when there is no choice.
 */
function writeFitting(element, texts) {
  for (const [index, text] of texts.entries()) {
    writeText(element, text);
    if (index === texts.length - 1 || !overflows(element)) return index;
  }
  return texts.length - 1;
}

/**
 * @typedef {Object} JobCard
 * @property {HTMLElement} head - The title and its (i)
 * @property {HTMLElement} bar
 * @property {HTMLElement} line
 * @property {HTMLElement} said - What a screen reader is told
 * @property {HTMLElement} popover - What the (i) opens
 * @property {() => void} fit - Choose the title and the line that fit the card's width now
 * @property {() => boolean} isOpen - Whether the (i) is open
 * @property {(names: {title: string, shortTitle?: string|null}) => void} name
 * @property {(parts: JobParts) => void} write - Show a running job's parts; one left out keeps what it was
 * @property {(ended: {state: 'done'|'failed'|'cancelled', line: string, message?: string|null, brief?: string|null, details?: string}) => void} end
 */

/**
 * The elements of one job's card, kept current in place: the caller puts
 * `head`, `bar`, `line`, `said` and `popover` in its card, in that order,
 * its buttons under them.
 *
 * @param {{title: string, shortTitle?: string|null}} names
 * @returns {JobCard}
 */
export function createJobCard(names) {
  const part = (tag, className) => {
    const element = document.createElement(tag);
    element.className = className;
    return element;
  };
  const head = part('div', 'job-card-head');
  const title = part('div', 'job-card-title');
  title.id = createDomId('job-title');
  const info = createInfoTip({ tip: 'job', label: 'About this job' });
  head.append(title, info.button);
  const bar = part('div', 'job-progress');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-labelledby', title.id);
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  const fill = part('div', 'job-progress-bar');
  bar.append(fill);
  const line = part('div', 'job-card-line');
  // It changes several times a second: `said` tells what is news.
  line.setAttribute('aria-live', 'off');
  const said = part('div', 'sr-only job-card-said');
  // The job's own lines, first under the tip's title (`renderInfoTip`).
  const facts = part('div', 'job-card-facts');
  facts.setAttribute('data-info-tip-live', '');
  info.popover.querySelector('.info-tip-header').after(facts);

  /** @type {{title: string, shortTitle: string|null}} */
  let called = { title: '', shortTitle: null };
  /** @type {JobParts} */
  let parts = {};
  /** @type {{state: 'done'|'failed'|'cancelled', line: string, message: string|null, brief: string|null, details: string}|null} */
  let ended = null;
  /** The step or state last told, and the quarter of the share. */
  let toldStep = null;
  let toldQuarter = 0;

  /** The lines behind the (i), each an element kept while its text changes. */
  function drawFacts() {
    const step = parts.step ? `Step: ${parts.step}` : null;
    let lines = [step, parts.amount, parts.notes];
    if (ended !== null) {
      const outcome = ended.message === ended.line ? null : ended.message;
      // What a finished job adds says itself what it is (`Left out: …`); a failure's own words are named, where the
      // message does not hold them already.
      const own = outcome !== null && outcome.includes(ended.details.replace(/\.$/, '')) ? '' : ended.details;
      lines = ended.state === 'done'
        ? [outcome, ended.details, parts.amount, parts.notes]
        : [outcome, step, parts.amount, parts.notes, own === '' ? null : `Details: ${own}`];
    }
    lines = lines.filter(Boolean);
    // A title shown short is whole here.
    if (title.textContent !== called.title) lines.unshift(called.title);
    while (facts.children.length > lines.length) facts.lastElementChild.remove();
    while (facts.children.length < lines.length) facts.append(part('p', 'info-tip-now'));
    lines.forEach((text, index) => writeText(facts.children[index], text));
  }

  function drawTitle() {
    writeFitting(title, called.shortTitle === null ? [called.title] : [called.title, called.shortTitle]);
  }

  /** A failure says why on the line in the words that fit (`failureLines`); the whole is behind the (i). */
  function drawLine() {
    if (ended === null) writeText(line, jobLine(parts));
    else writeFitting(line, ended.state === 'failed' && ended.message !== null ? failureLines(ended.message, ended.brief, ended.line) : [ended.line]);
  }

  /** Tell a screen reader a new step or state, and each quarter of the share, with the job's name. */
  function tell() {
    const doing = parts.state ?? parts.step ?? null;
    const quarter = [75, 50, 25, 0].find(mark => (parts.share ?? 0) >= mark);
    const news = doing !== toldStep;
    if (!news && quarter <= toldQuarter) return;
    const first = toldStep === null && said.textContent === '';
    toldStep = doing;
    toldQuarter = quarter;
    const told = [doing, quarter > 0 ? formatPercent(quarter) : null].filter(Boolean).join(', ');
    // The card arriving reads its title out; what changes after names the job it is about.
    if (told !== '') writeText(said, first ? told : `${called.title}: ${told}`);
  }

  const card = {
    head,
    bar,
    line,
    said,
    popover: info.popover,
    isOpen: () => info.button.getAttribute('aria-expanded') === 'true',
    fit() {
      drawTitle();
      drawLine();
      drawFacts();
    },
    name({ title: whole, shortTitle = null }) {
      called = { title: whole, shortTitle };
      info.button.setAttribute('aria-label', `About this job: ${whole}`);
      drawTitle();
      drawFacts();
    },
    write(next) {
      parts = { ...parts, ...next };
      const share = parts.share ?? null;
      bar.classList.toggle('indeterminate', share === null);
      fill.style.width = share === null ? '' : `${share}%`;
      if (share === null) bar.removeAttribute('aria-valuenow');
      else bar.setAttribute('aria-valuenow', String(Math.floor(share)));
      drawLine();
      drawFacts();
      tell();
    },
    end({ state, line: short, message = null, brief = null, details = '' }) {
      ended = { state, line: short, message, brief, details };
      bar.remove();
      drawLine();
      drawFacts();
      // Named once: what came of a method often begins with its name ("ComBat: 20 batches").
      const outcome = message ?? short;
      writeText(said, outcome.startsWith(called.title) ? outcome : `${called.title}: ${outcome}`);
    },
  };
  card.name(names);
  return card;
}
