/**
 * Shows the opening under way (`data/opening-progress.js`) from its first
 * moment, in one of two places:
 *
 * - **The startup overlay**, centered over the empty viewer, while no dataset
 *   is shown (the first load, from a link, a sample, a server or a notebook):
 *   what is opened, the step under way, a progress bar, how much has arrived,
 *   how fast and how long is left, and Cancel.
 * - **A job's card with Cancel** (`jobs/job-card.js`), while another dataset
 *   stays on screen: how far, how fast and how long is left on its one line,
 *   the rest behind its (i).
 *
 * While the requests to the host it reads from are spaced apart (a host
 * that stopped answering for a while: `formats/io/hosts.js`), the opening
 * says so on a line of its own, with Forget, which sends them unspaced
 * again (`data/host-link-memory.js` `forgetHostPace`): what slows an
 * opening is said where it slows it.
 *
 * How it ended goes to the notification center: opened (with how long it
 * took; over the empty viewer the dataset appearing says it), failed (one short sentence; the
 * failure's own message is folded under its Details, and the layer that
 * failed logs it to the console), or cancelled. Nothing is written into the
 * sidebar.
 *
 * An opening that waits for the person to pick one of the objects a file
 * holds (an `.rda` of several Seurat objects, `handle.choose()`) shows the
 * same panel with one button per object, wherever the opening is shown;
 * Cancel stays. Where it asks for an amount (the molecules a droplet of a
 * raw Cell Ranger file has at least), a number box stands above the buttons,
 * and the first of them says how many things that opens as it is typed.
 *
 * A failed opening whose layer said what it means and offered ways on (the
 * data the page's address names, at startup) stays over the empty viewer:
 * one plain sentence, the failure's own message folded under Details, and
 * its actions (Try again, Open without this link). The app around it works;
 * a newer opening replaces it. So does a failure said as a card while a
 * dataset was shown: the next opening withdraws it as it begins, so a
 * refused file's card does not stay through later openings, reading as if the
 * dataset shown had failed.
 *
 * With no opening shown and no dataset on screen (an ordinary start, None
 * chosen, a link opened without, an opening canceled), the same panel is the
 * beginning: the ways to open data (`beginning`, `ui/onboarding/start.js`),
 * after the plot in the page's order, so Tab comes to them from it, before
 * the sidebar. `refreshEmptyViewer`
 * re-reads it when the cells on screen come or go. What waits for the person
 * before anything can be shown (a session a link opened, whose data are
 * theirs to open) is said there in place of the beginning, with its button
 * (`sayInEmptyViewer`).
 *
 * @module app/opening-progress-view
 */

import { notices } from '../utils/notices.js';
import { createButton, createInfoTip } from './ui/components/controls.js';
import { setControlAvailability } from './utils/control-availability.js';
import { getOpeningProgress } from '../data/opening-progress.js';
import { readWaits } from '../data/read-activity-log.js';
import { endedLine } from './jobs/job-parts.js';
import { forgetHostPace } from '../data/host-link-memory.js';
import { describeHostFault, explainedSentence, isExplainedFailure } from '../data/data-source.js';
import { refusalInBrief } from '../data/refusals-in-brief.js';
import { formatBytes, formatCountOf, formatDuration } from '../utils/format-units.js';
import { debounce } from '../utils/debounce.js';
import { writeText } from './utils/dom-utils.js';

/** A running opening's figures are drawn at most this often (its name and its end at once); a second's tick keeps the elapsed time live. */
const UPDATE_EVERY_MS = 200;
const TICK_MS = 1000;

function stepText(snapshot) {
  return /[.…]$/.test(snapshot.step) ? snapshot.step : `${snapshot.step}…`;
}

function finishedText(snapshot) {
  if (snapshot.message !== null) return snapshot.message;
  const read = snapshot.bytes > 0 ? `, ${formatBytes(snapshot.bytes)} read` : '';
  return `Opened ${snapshot.title} (${formatDuration(snapshot.elapsedMs)}${read}).`;
}

/** The text of an error and of the errors it aggregates or was caused by. */
function rawText(error) {
  if (error === null || error === undefined) return '';
  if (typeof error === 'string') return error;
  const own = error instanceof Error ? error.message : String(error);
  const parts = [own];
  if (error instanceof AggregateError) parts.push(...error.errors.map(rawText));
  else {
    // What caused it: the standard `cause`, or a data source error's `details.cause`.
    const cause = error?.cause ?? error?.details?.cause;
    if (cause !== undefined && cause !== error) parts.push(rawText(cause));
  }
  // A message that already quotes its cause says it once.
  return parts.filter((part, index) => part !== '' && !parts.slice(0, index).some(earlier => earlier.includes(part)))
    .join(' — ');
}

/**
 * What a failed opening's notification says: a layer's own sentence as it
 * is, a failure written for the person (`explainedFailure`) as it is with
 * what caused it under Details, and anything else as one short sentence
 * with the failure's message under Details. `brief`: the reason in the few
 * words of the card's line, where the failure has some
 * (`data/refusals-in-brief.js`).
 *
 * @returns {{message: string, details: string, brief: string|null}}
 */
function failureNotice(snapshot) {
  const { error } = snapshot;
  if (typeof error === 'string') return { message: error, details: '', brief: null };
  const brief = refusalInBrief(error);
  if (isExplainedFailure(error)) {
    const message = explainedSentence(error);
    return { message, details: rawText(message === error.message ? error.cause ?? error.details?.cause : error), brief };
  }
  // A host's answer says whose problem it is; only a cause nobody can name
  // is the generic sentence.
  const fault = describeHostFault(error);
  return { message: fault?.sentence ?? `Could not open ${snapshot.title}.`, details: rawText(error), brief };
}

function buildOverlay(documentOwner, onCancel) {
  const root = documentOwner.createElement('div');
  root.className = 'opening-overlay';
  root.dataset.state = 'running';
  root.hidden = true;
  const panel = documentOwner.createElement('section');
  panel.className = 'opening-panel';
  panel.setAttribute('aria-label', 'Opening data');
  const title = documentOwner.createElement('p');
  title.className = 'opening-title';
  const step = documentOwner.createElement('p');
  step.className = 'opening-step';
  step.setAttribute('role', 'status');
  step.setAttribute('aria-live', 'polite');
  const bar = documentOwner.createElement('div');
  bar.className = 'job-progress opening-bar indeterminate';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-label', 'Opening progress');
  const fill = documentOwner.createElement('div');
  fill.className = 'job-progress-bar';
  bar.appendChild(fill);
  const detail = documentOwner.createElement('p');
  detail.className = 'opening-detail tabular-nums';
  // How the opening reads its data, when the person should know it up front
  // (a file that cannot be read in parts).
  const note = documentOwner.createElement('p');
  note.className = 'opening-note';
  note.hidden = true;
  // The pace its host's requests are spaced at, while there is one, with its own Forget.
  const pace = documentOwner.createElement('p');
  pace.className = 'opening-pace tabular-nums';
  pace.hidden = true;
  const paceText = documentOwner.createElement('span');
  const paceForget = createButton({ label: 'Forget', variant: 'quiet', className: 'opening-pace-forget' });
  pace.append(paceText, paceForget);
  const cancel = createButton({ label: 'Cancel', className: 'btn-compact opening-cancel', onClick: onCancel });
  // A failed opening: the failure's own message, folded (the brand card's
  // Details, components/_brand-card.css), and the ways on.
  const failure = documentOwner.createElement('details');
  failure.className = 'brand-details opening-failure';
  const failureSummary = documentOwner.createElement('summary');
  failureSummary.textContent = 'Details';
  const failureText = documentOwner.createElement('p');
  failureText.className = 'brand-details-text';
  failure.append(failureSummary, failureText);
  // What a person should know before they pick (`choice.facts`), its (i) beside it.
  const facts = documentOwner.createElement('div');
  facts.className = 'opening-facts';
  facts.hidden = true;
  const actions = documentOwner.createElement('div');
  actions.className = 'opening-actions';
  panel.append(title, step, bar, detail, pace, note, failure, facts, actions, cancel);
  root.appendChild(panel);
  return { root, panel, title, step, bar, fill, detail, pace, paceText, paceForget, note, cancel, failure, failureText, facts, actions };
}

/** The shown view's re-read of the empty viewer (one view per page). @type {((options?: {atOnce?: boolean}) => void)|null} */
let settleEmptyOfView = null;

/**
 * What the empty viewer says in place of its beginning: `run` is its button's.
 * @typedef {{title: string, text: string, action: string, run: () => void}} EmptyViewerWords
 */

/** @type {EmptyViewerWords|null} */
let waitingWords = null;
/** The shown view's redraw of the empty viewer's panel, where it stands. @type {(() => void)|null} */
let redrawEmptyOfView = null;

/**
 * Say in the empty viewer what waits for the person; null: its beginning
 * again. A failure or an opening shown there stays until it ends.
 *
 * @param {EmptyViewerWords|null} words
 */
export function sayInEmptyViewer(words) {
  waitingWords = words;
  redrawEmptyOfView?.();
}

/**
 * The cells on screen came or went (a dataset published, None chosen): the
 * empty viewer's panel is shown or withdrawn to match.
 *
 * @param {{atOnce?: boolean}} [options] - `atOnce`: with no wait for an opening that may follow
 */
export function refreshEmptyViewer(options) {
  settleEmptyOfView?.(options);
}

/** How long the viewer is empty before it says so: an opening's end and its first cells are not one moment. */
const EMPTY_AFTER_MS = 250;

/**
 * Show every opening of the page.
 *
 * @param {Object} options
 * @param {() => boolean} options.hasDataset - Whether a dataset is on screen
 *   now (an opening begun then shows as a notification)
 * @param {HTMLElement|null} [options.beginning] - The ways to open data, shown over the empty viewer
 * @param {Document} [options.documentOwner]
 * @param {HTMLElement} [options.host] - Where the overlay stands in the page's order
 * @param {Object} [options.progress] - Opening progress
 * @param {import('../utils/notices.js').NoticeCards} [options.notifications] - Where its notices are published (`utils/notices.js`)
 * @returns {() => void} Stop showing openings
 */
export function showOpeningProgress({
  hasDataset,
  beginning = null,
  documentOwner = document,
  host = documentOwner.body,
  progress = getOpeningProgress(),
  notifications = notices,
  forgetPace = forgetHostPace,
}) {
  if (typeof hasDataset !== 'function') throw new TypeError('The opening view needs hasDataset().');
  const overlay = buildOverlay(documentOwner, () => progress.cancel());
  if (beginning !== null) {
    beginning.classList.add('opening-beginning');
    overlay.panel.append(beginning);
  }
  host.appendChild(overlay.root);
  // A question closes on Escape, as every dialog does: the opening that asks it is stopped.
  overlay.panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || overlay.root.dataset.state !== 'choosing') return;
    // The (i) that is open closes first.
    if (overlay.facts.querySelector('[aria-expanded="true"]') !== null) return;
    event.preventDefault();
    event.stopPropagation();
    progress.cancel();
  });
  /** The host whose pace the overlay's line shows, or null. */
  let pacedOrigin = null;
  overlay.paceForget.addEventListener('click', () => {
    if (pacedOrigin !== null) forgetPace(pacedOrigin);
  });

  /** @type {{id: number, mode: 'overlay'|'notification', notificationId: string|null, title: string|null}|null} The opening shown, and the name it was last drawn with */
  let shown = null;
  let latest = null;
  let drawTimer = null;
  let tick = null;

  /** The names of an opening's card: what is opened, or that a dataset is where its name is too long for a line. */
  function cardNames(snapshot) {
    return { title: `Opening ${snapshot.title}`, shortTitle: 'Opening a dataset' };
  }

  /**
   * What an opening's card says once it opened: the dataset itself, its line
   * that it opened and when; of a catalog whose datasets are only listed,
   * the catalog, its line how many and what to do.
   */
  function openedCard(snapshot) {
    return snapshot.listed === null
      ? { title: snapshot.title, shortTitle: 'Dataset opened', line: `Opened in ${formatDuration(snapshot.elapsedMs)}` }
      : { title: snapshot.title, shortTitle: 'Datasets listed', line: `${formatCountOf(snapshot.listed, 'dataset')} listed. Choose one.` };
  }

  /** What an opening's card says of it (`JobParts`, `jobs/job-card.js`). */
  function cardParts(snapshot) {
    const state = snapshot.retrying ? 'Retrying' : snapshot.waiting ? readWaits() : snapshot.stalled !== null ? 'Stalled' : null;
    return {
      step: snapshot.step,
      rate: snapshot.rate,
      remainingMs: snapshot.remainingMs,
      amount: snapshot.amount,
      state,
      // Why nothing moves, how its host's requests are spaced, how it reads its data.
      notes: [state === null ? null : snapshot.detail, snapshot.pace ? `${snapshot.pace.line}.` : null, snapshot.note].filter(Boolean).join('\n') || null,
    };
  }

  /**
   * The pace line: shown while the requests of the opening's host are
   * spaced, with what Forget does as its tooltip. The opening's title names
   * the host, so the line says the spacing alone and stays one line beside
   * its Forget.
   */
  function drawPace(snapshot) {
    const pace = snapshot.pace ?? null;
    pacedOrigin = pace?.origin ?? null;
    // Forget pressed from the keyboard goes with its line: the focus goes on to Cancel, the control under it.
    const focused = pace === null && overlay.paceForget.ownerDocument?.activeElement === overlay.paceForget;
    overlay.pace.hidden = pace === null;
    if (focused) overlay.cancel.focus();
    if (pace === null) return;
    overlay.paceText.textContent = pace.short;
    overlay.pace.title = pace.why;
    overlay.paceForget.setAttribute('aria-label', `Forget the spacing of requests to ${new URL(pace.origin).host}`);
  }

  function drawNote(snapshot) {
    overlay.note.textContent = snapshot.note ?? '';
    overlay.note.hidden = !snapshot.note;
  }

  /** The facts of a question, one a line, what each means behind one (i) for all of them. */
  function drawFacts(facts) {
    overlay.facts.hidden = facts.length === 0;
    overlay.facts.replaceChildren();
    if (facts.length === 0) return;
    const lines = documentOwner.createElement('ul');
    lines.className = 'opening-facts-lines';
    lines.append(...facts.map(({ text, tone }) => {
      const line = documentOwner.createElement('li');
      line.textContent = text;
      if (tone !== undefined) line.dataset.tone = tone;
      return line;
    }));
    const { button, popover } = createInfoTip({ tip: 'samples-together', label: 'About the samples together' });
    const detail = documentOwner.createElement('p');
    detail.className = 'info-tip-now';
    detail.dataset.infoTipLive = '';
    detail.textContent = facts.map(fact => fact.detail).join('\n');
    popover.querySelector('.info-tip-header')?.after(detail);
    overlay.facts.append(lines, button, popover);
  }

  /** Answer the question shown, which goes at once: what the answer opens may take a while. */
  function answerChoice(choice, answer) {
    clearChoice();
    choice.choose(answer);
  }

  /** The number box of a question that asks for an amount (`OpeningQuestion`), and the button that opens what has as much. */
  function amountControls(choice) {
    const { before, after, noun, value, note, levels, held } = choice.amount;
    const row = documentOwner.createElement('label');
    row.className = 'opening-amount';
    const input = documentOwner.createElement('input');
    input.type = 'number';
    input.inputMode = 'numeric';
    input.min = '1';
    input.step = '1';
    input.className = 'obs-select tabular-nums';
    input.value = String(value);
    input.setAttribute('aria-label', `${before} this many ${after}`);
    row.append(before, input, after);
    const typed = () => (input.value !== '' && input.validity.valid ? Number(input.value) : null);
    const open = createButton({
      label: 'Open',
      variant: 'primary',
      className: 'btn-compact',
      onClick: () => answerChoice(choice, { amount: /** @type {number} */ (typed()) }),
    });
    const count = () => {
      const amount = typed();
      const things = amount === null ? 0 : held[levels.findIndex(level => level >= amount)] ?? 0;
      setControlAvailability(open, amount === null ? 'Type a whole number of 1 or more.' : things === 0 ? `No ${noun} has as many.` : null);
      writeText(open, amount === null ? 'Open' : `Open ${formatCountOf(things, noun)}`);
    };
    input.addEventListener('input', count);
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !open.disabled) open.click();
    });
    count();
    const said = documentOwner.createElement('p');
    said.className = 'opening-note';
    said.textContent = note;
    return { input, controls: [row, said, open] };
  }

  /** What the person is asked of the file, in the panel, whatever the mode. */
  function drawChoice(snapshot) {
    const { choice } = snapshot;
    const key = `${snapshot.id}:${choice.question}`;
    overlay.root.hidden = false;
    overlay.root.dataset.state = 'choosing';
    overlay.title.textContent = `Opening ${snapshot.title}`;
    overlay.step.textContent = choice.question;
    overlay.detail.textContent = snapshot.detail ?? '';
    if (overlay.actions.dataset.choice === key) return;
    overlay.actions.dataset.choice = key;
    drawFacts(choice.facts);
    const asked = choice.amount === null ? null : amountControls(choice);
    overlay.actions.replaceChildren(...(asked?.controls ?? []), ...choice.options.map((label, index) => createButton({
      label,
      variant: index === choice.preferred ? 'primary' : 'secondary',
      className: 'btn-compact',
      onClick: () => answerChoice(choice, index),
    })));
    if (asked === null) {
      overlay.actions.children[choice.preferred ?? 0]?.focus();
    } else {
      asked.input.focus();
      asked.input.select();
    }
  }

  function clearChoice() {
    if (overlay.actions.dataset.choice === undefined) return;
    delete overlay.actions.dataset.choice;
    overlay.actions.replaceChildren();
    if (shown?.mode === 'notification') overlay.root.hidden = true;
  }

  function drawRunning(snapshot) {
    if (snapshot.choice) {
      drawChoice(snapshot);
      return;
    }
    clearChoice();
    if (shown.mode === 'overlay') {
      overlay.root.hidden = false;
      overlay.root.dataset.state = 'running';
      overlay.root.dataset.retrying = String(snapshot.retrying);
      overlay.title.textContent = `Opening ${snapshot.title}`;
      overlay.step.textContent = stepText(snapshot);
      overlay.detail.textContent = snapshot.detail ?? '';
      drawPace(snapshot);
      drawNote(snapshot);
      const percent = snapshot.percent;
      overlay.bar.classList.toggle('indeterminate', percent === null);
      overlay.fill.style.width = percent === null ? '' : `${percent}%`;
      if (percent === null) overlay.bar.removeAttribute('aria-valuenow');
      else overlay.bar.setAttribute('aria-valuenow', String(Math.round(percent)));
      return;
    }
    const { title, shortTitle } = cardNames(snapshot);
    if (shown.notificationId === null) {
      shown.notificationId = notifications.progress(title, snapshot.percent, {
        ...cardParts(snapshot),
        shortTitle,
        category: 'data',
        onCancel: () => {
          progress.cancel();
        },
      });
      return;
    }
    try {
      notifications.updateProgress(shown.notificationId, snapshot.percent, { ...cardParts(snapshot), title, shortTitle });
    } catch (error) {
      // Dismissed by hand: the opening goes on, without its notification.
      if (error?.code !== 'notification-missing') throw error;
    }
  }

  /** The failed opening over the empty viewer, until it is acted on or replaced. */
  function drawFailure(snapshot) {
    overlay.root.dataset.state = 'failed';
    overlay.panel.setAttribute('aria-label', snapshot.failed === 'session' ? 'Session not opened' : 'Data not opened');
    overlay.title.textContent = `The ${snapshot.failed} could not be opened`;
    overlay.step.textContent = snapshot.summary;
    overlay.failure.open = false;
    // The failure's message and what caused it (a host's failure: the requests made).
    overlay.failureText.textContent = rawText(snapshot.error) || (snapshot.message ?? '');
    overlay.actions.replaceChildren(...snapshot.actions.map((action, index) => createButton({
      label: action.label,
      variant: index === 0 ? 'primary' : 'secondary',
      className: 'btn-compact',
      onClick: () => {
        clearFailure();
        action.run();
        settleEmpty();
      },
    })));
    overlay.root.hidden = false;
    // Nothing else holds focus this early; a keyboard user starts on the way on.
    const active = documentOwner.activeElement;
    if (active === null || active === documentOwner.body) overlay.actions.firstElementChild?.focus();
  }

  /** Whether the panel stands for the empty viewer: its beginning, or what waits for the person there. */
  const showsEmpty = () => overlay.root.dataset.state === 'empty' || overlay.root.dataset.state === 'waiting';

  function drawEmpty() {
    const waiting = waitingWords;
    overlay.root.dataset.state = waiting === null ? 'empty' : 'waiting';
    overlay.panel.setAttribute('aria-label', waiting?.title ?? 'Open data');
    if (waiting !== null) {
      overlay.title.textContent = waiting.title;
      overlay.step.textContent = waiting.text;
      overlay.actions.replaceChildren(createButton({
        label: waiting.action,
        variant: 'primary',
        className: 'btn-compact',
        onClick: waiting.run,
      }));
    }
    overlay.root.hidden = false;
  }
  const redrawEmpty = () => { if (showsEmpty()) drawEmpty(); };
  redrawEmptyOfView = redrawEmpty;

  const drawEmptyIfFree = () => {
    if (shown === null && !hasDataset() && overlay.root.dataset.state === 'running') drawEmpty();
  };
  // The empty viewer's panel is drawn once nothing else showed for EMPTY_AFTER_MS.
  const drawEmptySoon = debounce(drawEmptyIfFree, EMPTY_AFTER_MS);
  /** Show the empty viewer's panel when nothing else is, withdraw it when a dataset is. */
  function settleEmpty({ atOnce = false } = {}) {
    drawEmptySoon.cancel();
    const state = overlay.root.dataset.state;
    if (hasDataset()) {
      if (showsEmpty()) clearEmpty();
      return;
    }
    if (shown !== null || state === 'failed' || state === 'choosing' || showsEmpty()) return;
    if (atOnce) drawEmptyIfFree();
    else drawEmptySoon();
  }

  function clearEmpty() {
    if (!showsEmpty()) return;
    if (overlay.root.dataset.state === 'waiting') overlay.actions.replaceChildren();
    overlay.root.dataset.state = 'running';
    overlay.panel.setAttribute('aria-label', 'Opening data');
    overlay.root.hidden = true;
  }
  settleEmptyOfView = settleEmpty;

  function clearFailure() {
    if (overlay.root.dataset.state !== 'failed') return;
    overlay.root.dataset.state = 'running';
    overlay.panel.setAttribute('aria-label', 'Opening data');
    overlay.actions.replaceChildren();
    overlay.root.hidden = true;
  }

  function settleNotification(close) {
    const id = shown.notificationId;
    shown.notificationId = null;
    if (id === null) return false;
    try {
      close(id);
      return true;
    } catch (error) {
      if (error?.code !== 'notification-missing') throw error;
      return false;
    }
  }

  function drawEnded(snapshot) {
    clearChoice();
    const failedHere = shown.mode === 'overlay' && snapshot.state === 'failed' && snapshot.summary !== null;
    overlay.root.hidden = true;
    clearInterval(tick);
    tick = null;
    switch (snapshot.state) {
      case 'done':
        // Over the empty viewer, the dataset appearing says it opened; what
        // opened shows none (a catalog connected, whose datasets are now
        // listed) says so in its layer's words. Over a dataset already shown, the outcome is said even
        // when the opening was too quick for its card to appear: the person
        // chose it, and what opened (and how many cells) is news.
        if (!settleNotification(id => notifications.complete(id, finishedText(snapshot), {
          ...openedCard(snapshot), announce: true,
        })) && snapshot.message !== null && !(shown.mode === 'overlay' && hasDataset())) {
          notifications.success(snapshot.message, { category: 'data' });
        }
        break;
      case 'failed': {
        // The layer that failed logged its error to the console. Over the
        // empty viewer the failure is said there, once, with its ways on;
        // a card saying it again beside it would only repeat it.
        if (failedHere) {
          settleNotification(id => notifications.dismiss(id));
          drawFailure(snapshot);
          break;
        }
        const { message, details, brief } = failureNotice(snapshot);
        // Ways on the failing layer offered (Try again, for a host's
        // problem that may pass) ride on the card as its action.
        const way = snapshot.actions[0] ?? null;
        // The opening's card, also where it failed before its card was made.
        const card = { ...cardNames(snapshot), line: endedLine('failed', snapshot.elapsedMs) };
        if (way !== null) {
          // A card keeps the buttons it was made with (its Cancel): this one gives way to one with the way on.
          settleNotification(id => notifications.dismiss(id));
          progress.untilNextOpening(notifications.error(message, { ...card, category: 'data', details, brief, action: { label: way.label, run: way.run } }));
          break;
        }
        const progressCard = shown.notificationId;
        if (settleNotification(id => notifications.fail(id, message, { details, brief }))) {
          progress.untilNextOpening(progressCard);
        } else {
          progress.untilNextOpening(notifications.error(message, { ...card, category: 'data', details, brief }));
        }
        break;
      }
      case 'cancelled':
        if (!settleNotification(id => notifications.cancelled(id, snapshot.message, { announce: true }))) {
          notifications.info(snapshot.message, { category: 'data', duration: 3000 });
        }
        break;
      default:
        settleNotification(id => notifications.dismiss(id));
    }
    shown = null;
    settleEmpty();
  }

  function draw() {
    drawTimer = null;
    const snapshot = latest;
    if (snapshot === null || shown === null || snapshot.id !== shown.id) return;
    if (snapshot.state === 'running') {
      shown.title = snapshot.title;
      drawRunning(snapshot);
    } else drawEnded(snapshot);
  }

  const stop = progress.subscribe(snapshot => {
    latest = snapshot;
    if (snapshot === null) return;
    if (shown !== null && shown.id !== snapshot.id) {
      // A newer opening began while the last one's end was still to draw.
      clearTimeout(drawTimer);
      drawTimer = null;
      overlay.root.hidden = true;
      settleNotification(id => notifications.dismiss(id));
      shown = null;
    }
    if (shown === null) {
      if (snapshot.state !== 'running') return;
      // A newer opening replaces a failure still shown, over the viewer or
      // as a card, and every notice kept until it began (`untilNextOpening`),
      // and the empty viewer's panel.
      clearFailure();
      clearEmpty();
      drawEmptySoon.cancel();
      for (const id of progress.takeEarlierNotices()) notifications.dismiss(id);
      // From its first moment: the first state is drawn at once.
      shown = { id: snapshot.id, mode: hasDataset() ? 'notification' : 'overlay', notificationId: null, title: null };
      tick = setInterval(() => {
        latest = progress.snapshot();
        draw();
      }, TICK_MS);
      draw();
      return;
    }
    // The end is drawn at once, and so is a new name: what is opened is said
    // from the moment it is known, however soon the next name or the end
    // follows (a catalog's name for a sample, then the file's own). Only the
    // figures of a running opening wait for the next drawing.
    if (snapshot.state !== 'running' || snapshot.title !== shown.title) {
      clearTimeout(drawTimer);
      draw();
      return;
    }
    drawTimer ??= setTimeout(draw, UPDATE_EVERY_MS);
  });

  return () => {
    stop();
    clearTimeout(drawTimer);
    drawEmptySoon.cancel();
    clearInterval(tick);
    if (settleEmptyOfView === settleEmpty) settleEmptyOfView = null;
    if (redrawEmptyOfView === redrawEmpty) redrawEmptyOfView = null;
    overlay.root.remove();
  };
}
