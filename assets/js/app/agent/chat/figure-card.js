/**
 * @fileoverview A figure in an agent's reply, as a card: the picture a tool
 * returned, where the reply puts it (`![what it shows](figure:f3)`,
 * `markdown.js`), with its caption and one status line.
 *
 * ```
 * <figure class="chat-figure" data-figure="f3">
 *   <button class="chat-figure-open"><img alt="…"></button>
 *   <figcaption>…</figcaption>
 *   <div class="chat-figure-status"><button aria-expanded>After step 12 ▸</button> [Show step 12 | Make | Try again]</div>
 *   <dl class="fact-list" hidden>…</dl>
 * </figure>
 * ```
 *
 * - **What it shows.** The picture as the tool returned it while this page
 *   holds it (`figures.js` `createFigureStore`); once it does not (the chat
 *   reopened, the page reloaded), the card draws it again when it first
 *   scrolls into view, by the read that drew it (its recipe's tool and
 *   parameters, dispatched as the person's own read: the one drawing path),
 *   one card at a time, and only while it is live (`figureStanding`: every
 *   state domain it depends on as when it was drawn). A live card draws
 *   again when the page's theme changes.
 * - **The status line**, one line that opens to its detail (a table: what
 *   drew it, its step, its size, what it is compared by, when), as a tool
 *   call's row opens (`transcript-view.js`):
 *   "After step 12" (live); "Of step 12 · changed since" with Show step 12
 *   (shows that step, as the history does; the card is then live); "Of a
 *   step no longer in this history"; "Of another dataset or history";
 *   "Of step 12 · loading…" (a load shows the history and is still putting
 *   back its state, computing what it needs: the card shows the picture it
 *   holds, a file's as shared); "Drawn while the view changed" (no state to
 *   compare); "Of step 12" (its state being compared); "Drawing…";
 *   "Not made here" with Make (a diagnostic of a result whose values are
 *   not in this browser: `compute.make` makes them, no step); "Could not
 *   draw" with Try again.
 * - **Open** (the picture is a button; Enter, Space): the expanded view
 *   (`figure-modal.js`), drawn at its size while live; Escape closes it and
 *   the focus is back on the card.
 * - **Read out**: the caption is the picture's alternative text and the
 *   button's name; the status line is plain text after it. A card changing
 *   announces nothing: no live region (a card redrawn while a person reads
 *   is noise).
 * - **Nothing loads** from outside: an image is a Blob of this page.
 *
 * The cards of the conversation shown are found in the log itself (the DOM
 * is their register): `refresh` re-reads where each stands after the
 * history changed, `valuesMounted` after the page's computed data mounted
 * (`compute/computed-data.js` `subscribe`), `reset` lets them go with their
 * conversation. Only a mount brings a result's values into the page (a
 * restore, an overlay that needs them, the Computed list's Make, an
 * agent's `compute_make`): a card that says "Not made here" asks after a
 * mount whether its result's values are here now (`compute.list`) and draws
 * once they are; a history change that leaves it live leaves it waiting.
 *
 * @module app/agent/chat/figure-card
 */

import { drawFigure, figureBackground, figureStanding, standingUncompared } from './figures.js';
import { stepName } from '../../history/model.js';
import { domainName } from '../../actions/domains.js';
import { sayFailure } from '../../../utils/errors.js';
import { bindDisclosure, buttonClassName, renderFactList } from '../../ui/components/controls.js';
import { isCancellation } from '../../../utils/abort.js';
import { openFigureModal } from './figure-modal.js';
import { createDomId } from '../../utils/dom-id.js';
import { upperFirst } from '../../../utils/text-case.js';
import { STATES, VALUES_REFUSALS } from '../../compute/results.js';


/**
 * The status line's words, its action and the line's tooltip for a card's
 * standing (`figureStanding`) or its drawing.
 * @param {string} standing
 * @param {object} recipe
 * @returns {{text: string, action: 'show'|'make'|'retry'|null, title: string}}
 */
function figureStatusOf(standing, recipe) {
  const step = recipe.step;
  const title = step === null ? '' : `${upperFirst(stepName(step.id))}: ${step.label}`;
  switch (standing) {
    case 'live': return { text: `After ${stepName(step.id)}`, action: null, title };
    case 'changed': return { text: `Of ${stepName(step.id)} · changed since`, action: 'show', title };
    case 'gone': return { text: 'Of a step no longer in this history', action: null, title };
    case 'elsewhere': return { text: 'Of another dataset or history', action: null, title };
    case 'loading': return { text: `Of ${stepName(step.id)} · loading…`, action: null, title: 'The history is still loading: the page is putting back the state it opened, and says where this picture stands once it has.' };
    case 'comparing': return { text: `Of ${stepName(step.id)}`, action: null, title };
    case 'drawing': return { text: 'Drawing…', action: null, title };
    case 'not-made': return { text: 'Not made here', action: 'make', title: 'Its result\'s values are not in this browser: Make computes them again from the recipe (no step).' };
    case 'failed': return { text: 'Could not draw', action: 'retry', title };
    default: return { text: 'Drawn while the view changed', action: null, title: 'The state changed while it was drawn, so it is of no step.' };
  }
}

/**
 * @param {{
 *   log: HTMLElement,
 *   actions: {dispatch: Function},
 *   store: ReturnType<typeof import('./figures.js').createFigureStore>,
 *   current: () => {conversation: {id: string, figures: Array<{id: string, recipe: object}>}, history: object|null},
 *   win?: Window,
 * }} options - `current`: the conversation shown and the dataset's history shown now
 */
export function createFigureCards({ log, actions, store, current, win = globalThis.window }) {
  const doc = log.ownerDocument;
  const controller = new AbortController();
  /** The listeners of the cards shown: let go with their conversation (`reset`), so a card left keeps nothing alive. */
  let shown = new AbortController();
  /** card element → its parts and where it stands */
  const cards = new WeakMap();
  /** The draws asked, one after another (one picture at a time). */
  let drawing = Promise.resolve();
  const seen = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.target.isConnected) seen.unobserve(entry.target);
      else if (entry.isIntersecting) {
        seen.unobserve(entry.target);
        const card = cards.get(entry.target);
        if (card !== undefined) {
          card.visible = true;
          void place(card);
        }
      }
    }
  }, { root: log });

  function recipeOf(card) {
    const { conversation } = current();
    if (conversation.id !== card.conversation) return null;
    return conversation.figures.find(figure => figure.id === card.id)?.recipe ?? null;
  }

  function setStatus(card, standing) {
    const recipe = recipeOf(card);
    if (recipe === null) return;
    card.standing = standing;
    const status = figureStatusOf(standing, recipe);
    if (card.text.textContent !== status.text) card.text.textContent = status.text;
    card.text.title = status.title;
    card.action.hidden = status.action === null;
    card.action.dataset.action = status.action ?? '';
    if (status.action !== null) {
      const words = status.action === 'show' ? `Show ${stepName(recipe.step.id)}` : status.action === 'make' ? 'Make' : 'Try again';
      if (card.action.textContent !== words) card.action.textContent = words;
    }
    card.root.dataset.standing = standing;
    renderFacts(card, recipe);
  }

  function renderFacts(card, recipe) {
    const rows = [
      { label: 'Drawn by', value: `${recipe.tool} ${JSON.stringify(recipe.params)}` },
      { label: 'Of', value: recipe.title ?? recipe.of.kind },
    ];
    if (recipe.size !== null) rows.push({ label: 'Size', value: `${recipe.size.width} × ${recipe.size.height} px` });
    if (recipe.step !== null) rows.push({ label: 'Step', value: `${stepName(recipe.step.id)} · ${recipe.step.label}` });
    rows.push({
      label: 'Compared by',
      value: recipe.state === null ? 'nothing: it was drawn while the state changed' : Object.keys(recipe.state).map(domainName).join(', '),
    });
    rows.push({ label: 'Drawn', value: new Date(recipe.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) });
    if (card.reason !== null) rows.push({ label: 'Why not drawn', value: card.reason });
    renderFactList(card.facts, rows);
  }

  function showImage(card, image) {
    if (image === null) {
      card.image.removeAttribute('src');
      card.root.dataset.image = 'none';
    } else {
      if (card.image.getAttribute('src') !== image.url) card.image.src = image.url;
      card.root.dataset.image = 'shown';
    }
    // With no picture here, a card opens only while it can draw one (live).
    card.openButton.disabled = image === null && card.standing !== 'live';
  }

  /** Draw a card's picture again by its read, after the draws asked before it. */
  function redraw(card) {
    const recipe = recipeOf(card);
    if (recipe === null) return Promise.resolve();
    setStatus(card, 'drawing');
    const run = drawing.then(async () => {
      const mountsBefore = mounts;
      try {
        // Drawn only while the state shown is the recipe's, and kept only if it still is once drawn: a picture
        // drawn while the state moved is of no state the recipe names.
        if (await figureStanding(current().history, recipe) !== 'live') return place(card, { draw: false });
        let theme;
        let background;
        let image;
        do {
          theme = themeNow();
          background = figureBackground();
          image = await drawFigure(actions, recipe);
          // The conversation was left meanwhile: nothing of it is kept.
          if (current().conversation.id !== card.conversation) return;
          if (await figureStanding(current().history, recipe) !== 'live') return place(card, { draw: false });
          // A theme chosen while it drew is no change of the state, and passes over a card being drawn (`place`):
          // the picture is drawn again in it here.
        } while (theme !== themeNow());
        const url = store.put(card.conversation, card.id, image, background);
        card.reason = null;
        card.theme = theme;
        showImage(card, { blob: image, url });
        await place(card, { draw: false });
      } catch (error) {
        if (isCancellation(error)) return;
        card.reason = sayFailure(error);
        setStatus(card, error?.code === VALUES_REFUSALS.notMade ? 'not-made' : 'failed');
        // Values mounted while it drew were not looked at for it: it was drawing.
        if (error?.code === VALUES_REFUSALS.notMade && mounts !== mountsBefore) valuesMounted();
      }
    });
    drawing = run;
    return run;
  }

  /** The page's theme now: a picture is drawn in it. */
  function themeNow() {
    return doc.documentElement.dataset.theme ?? null;
  }

  /**
   * Say where a card stands, show what it holds, and draw it when it is
   * live, in view, and holds no picture or one of another theme (`draw`
   * false: only say). A live card whose result's values were not here
   * stays "Not made here" unless they are here now (`made`): nothing but a
   * mount makes them.
   */
  async function place(card, { draw = true, made = false } = {}) {
    const recipe = recipeOf(card);
    // A draw under way says where the card stands once it ends.
    if (recipe === null || !card.root.isConnected || (draw && card.standing === 'drawing')) return;
    const now = await figureStanding(current().history, recipe);
    if (recipeOf(card) !== recipe) return;
    const standing = now === 'live' && !made && card.standing === 'not-made' ? 'not-made' : now;
    const image = store.get(card.conversation, card.id);
    setStatus(card, standing);
    showImage(card, image);
    if (draw && standing === 'live' && card.visible && (image === null || card.theme !== themeNow())) await redraw(card);
  }

  async function act(card) {
    const recipe = recipeOf(card);
    if (recipe === null) return;
    const action = card.action.dataset.action;
    try {
      if (action === 'show') {
        await actions.dispatch('history.jump', { step: recipe.step.id });
      } else if (action === 'make') {
        // Make is for the values to be here: the page may have made them meanwhile (a state it restores or shows
        // needs them), and then the picture draws all the same. A recipe is a session's work, maybe written
        // elsewhere: asked what it fetches (`compute.make`, origin `session`).
        await actions.dispatch('compute.make', { result: recipe.params.result }, { origin: 'session' }).catch(error => {
          if (error?.code !== VALUES_REFUSALS.alreadyMade) throw error;
        });
        await redraw(card);
      } else if (action === 'retry') {
        await redraw(card);
      }
    } catch (error) {
      if (isCancellation(error)) return;
      card.reason = sayFailure(error);
      setStatus(card, 'failed');
    }
  }

  function openCard(card) {
    const recipe = recipeOf(card);
    if (recipe === null) return;
    const image = store.get(card.conversation, card.id);
    if (image === null && card.standing !== 'live') return;
    // The view gives the focus back to the card's Open, which opened it.
    openFigureModal({
      opener: card.openButton,
      caption: card.caption,
      fileName: `cellucid-figure-${card.id}`,
      image,
      redraw: card.standing === 'live' ? size => drawFigure(actions, recipe, size) : null,
      status: card.text.textContent,
    });
  }

  function smallButton(className, onClick) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = buttonClassName('quiet', className);
    button.addEventListener('click', onClick, { signal: shown.signal });
    return button;
  }

  /**
   * The card of figure `id` with `caption`, or null when the conversation
   * shown numbered no such figure (the reply's line then stays its text).
   * @param {string} id
   * @param {string} caption
   * @returns {HTMLElement|null}
   */
  function card(id, caption) {
    const { conversation } = current();
    if (!conversation.figures.some(figure => figure.id === id)) return null;
    const root = doc.createElement('figure');
    root.className = 'chat-figure disclosure disclosure-inline';
    root.dataset.figure = id;
    const label = caption.trim() === '' ? `Figure ${id}` : caption.trim();
    const open = doc.createElement('button');
    open.type = 'button';
    open.className = 'chat-figure-open';
    open.setAttribute('aria-label', `Open: ${label}`);
    const image = doc.createElement('img');
    image.alt = label;
    open.appendChild(image);
    const figcaption = doc.createElement('figcaption');
    figcaption.textContent = label;
    const status = doc.createElement('div');
    status.className = 'chat-figure-status';
    // The line opens to its table, as a tool call's row does.
    const head = doc.createElement('button');
    head.type = 'button';
    head.className = 'disclosure-header chat-figure-head';
    head.setAttribute('aria-label', `About this picture: ${label}`);
    const text = doc.createElement('span');
    text.className = 'disclosure-title chat-figure-status-text';
    const chevron = doc.createElement('span');
    chevron.className = 'disclosure-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    head.append(text, chevron);
    const facts = doc.createElement('dl');
    facts.className = 'fact-list disclosure-content chat-figure-facts';
    const parts = {
      id, caption: label, conversation: conversation.id, root, openButton: open, image, text, facts,
      action: null, standing: null, visible: false, reason: null,
      /** The theme the picture held was drawn in: the page's as the tool returned it, else as the card drew it. */
      theme: themeNow(),
    };
    parts.action = smallButton('chat-figure-action', () => void act(parts));
    parts.action.hidden = true;
    facts.id = createDomId('chat-figure-facts');
    bindDisclosure({ header: head, content: facts, expanded: false, signal: shown.signal });
    open.addEventListener('click', () => openCard(parts), { signal: shown.signal });
    status.append(head, parts.action);
    root.append(open, figcaption, status, facts);
    cards.set(root, parts);
    // The picture keeps its shape while it is drawn.
    const recipe = recipeOf(parts);
    const size = recipe?.size ?? null;
    if (size !== null) open.style.setProperty('--chat-figure-ratio', `${size.width} / ${size.height}`);
    // What needs no comparison is said as the card is made; else its step alone, until its state is compared (`place`).
    if (recipe !== null) setStatus(parts, standingUncompared(current().history, recipe) ?? 'comparing');
    showImage(parts, store.get(conversation.id, id));
    seen.observe(root);
    void place(parts);
    return root;
  }

  /** Every card of the conversation shown, in the log. */
  function shownCards() {
    return [...log.querySelectorAll('figure.chat-figure')].map(element => cards.get(element)).filter(Boolean);
  }

  /** The history changed: each card says again where it stands (and draws, live and in view). */
  let refreshing = null;
  function refresh() {
    if (refreshing !== null) return;
    refreshing = win.requestAnimationFrame(() => {
      refreshing = null;
      for (const each of shownCards()) void place(each);
    });
  }

  /**
   * The computed data mounted: each card waiting for its result's values
   * that are here now is placed again, and draws. One look at a time, and
   * one more after it however many mounts came meanwhile.
   */
  let looking = Promise.resolve();
  let lookAsked = false;
  /** How many mounts were said: a draw refused for values not made looks again if one came while it drew. */
  let mounts = 0;
  function valuesMounted() {
    mounts += 1;
    if (lookAsked) return;
    lookAsked = true;
    looking = looking.then(async () => {
      lookAsked = false;
      if (controller.signal.aborted) return;
      const waiting = shownCards().filter(each => each.standing === 'not-made');
      if (waiting.length === 0) return;
      const { outcome } = await actions.dispatch('compute.list', {});
      const notMade = new Set(outcome.results.filter(row => row.state === STATES.notMade).map(row => row.result));
      for (const each of waiting) {
        const recipe = recipeOf(each);
        if (recipe !== null && each.standing === 'not-made' && !notMade.has(recipe.params.result)) void place(each, { made: true });
      }
    }).catch(error => {
      if (!isCancellation(error)) console.error('[agent chat] a figure could not follow the values made', error);
    });
  }

  // The page's theme changed: a picture still of the state shown is drawn again in it (a picture is drawn in
  // the page's theme, and a background never chosen follows it); one of another state keeps the theme it was
  // drawn in. Drawn a frame later (`refresh`), once the viewer has taken the theme's background.
  win.addEventListener('cellucid:theme-change', refresh, { signal: controller.signal });

  return Object.freeze({
    card,
    refresh,
    valuesMounted,
    /** Another conversation is shown: its cards are let go. */
    reset() {
      seen.disconnect();
      shown.abort();
      shown = new AbortController();
    },
    destroy() {
      seen.disconnect();
      shown.abort();
      controller.abort();
      if (refreshing !== null) win.cancelAnimationFrame(refreshing);
    },
  });
}
