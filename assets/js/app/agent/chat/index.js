/**
 * @fileoverview The chat bar: talk to an agent (Claude, or OpenAI's models
 * behind ChatGPT) with your own API key, inside the Cellucid tab, about the
 * dataset shown; the agent reads it and acts in it through the same tools
 * and the same history as everything else.
 *
 * - **One system.** The tools are the catalog's MCP tools
 *   (`bridge/mcp-tools.js`): the everyday ones whole, the others found by
 *   words (`tools.js`). A call is run as every agent call is
 *   (`bridge/tool-call.js`), the instructions are `instructionsFor('chat')`.
 *   Each message the person sends is one turn (`turn-<id>`): every step the
 *   agent takes in answer carries it, the agent's name and the chat as its
 *   connection (`meta.connection`, kind `chat`, the conversation's id), so
 *   the State panel groups and labels them, Undo turn takes the turn back
 *   (`history-link.js` `undoAgentTurn`), and a permission granted "in this
 *   chat" holds for it.
 * - **Presence and permissions.** A turn is attached to the agent presence
 *   (`presence/`): while the chat is open it shows its own turns (Stop in
 *   the composer, Undo turn under each turn); collapsed, the activity line
 *   does. What the person's permissions ask about shows its card there, and
 *   the chat says it waits (the dispatcher's `asking` and `answered`). The
 *   model is told the permissions (and the person's own instructions) with
 *   the message after they change, so it plans by them; the system prompt
 *   and the tools stay the same all chat long (a model's reasoning is bound
 *   to the exact tools it was given, so no tool says a permission, unlike a
 *   connector's list, `mcp-tools.js`).
 * - **Kept with the history** (`history.setChat`, after every message), so
 *   the autosave and a session file carry the chat beside its steps. The
 *   chat bar belongs to the tab; a history belongs to a dataset: showing
 *   another dataset or history shows its latest chat (or a new one),
 *   restoring a session the session's; its other chats are in the menu of
 *   earlier chats. A turn running then stops and is
 *   kept where it began, unless its own agent opened that dataset
 *   (`dataset.open`): then it goes on there, and the conversation is kept
 *   with both histories (the one it left, up to there). Messages and steps link both ways
 *   (`history-link.js`): a reply's step shows in the history (Show), a turn
 *   in the history opens its message (Chat), and its badge names the model.
 * - **Providers, models, effort, keys** (`providers/`, `keys.js`): the
 *   person picks the provider, a model from the provider's own list, the
 *   effort the model takes (none: the model's default); a key is kept for
 *   this tab unless Remember is ticked.
 * - **A message while a turn runs** waits above the field: the turn ends
 *   once the calls under way are answered, and the message is the next turn
 *   (`takeWaiting`, `sendWaiting`). One sent while a saved state or a session
 *   opens waits the same way until the history it opens is shown
 *   (`sendHeld`): sent at once, it would go with the history that is replaced.
 * - **Attach the selection** (`selection.js`): while cells are highlighted
 *   that the conversation does not know yet (not attached to an earlier
 *   message, not highlighted when its last turn ended), a chip above the
 *   message field ("Selection: 1,234 cells ×") attaches a reference to them
 *   (the page, its groups, the counts) to the next message; × leaves it out
 *   until the selection changes.
 * - **Clickable choices** (`ask.js`): a question the model asks with
 *   choices shows them as buttons above the message field; a click sends
 *   the choice as the person's message.
 * - **What is sent** (`../data-scope.js`): the model is told the dataset's
 *   switch with the person's message when it changes; the tool call refuses
 *   and leaves out what the switch keeps out.
 * - **Figures** (`figures.js`, `figure-card.js`): a picture a tool returns
 *   is numbered by the conversation and kept as its recipe; a reply shows
 *   it as a card where it writes `![…](figure:f3)`. The images are held in
 *   memory for the conversation shown and let go when another is shown or
 *   the chat closes; a card draws its picture again, by the same read, while
 *   the state it showed is the state shown. Exported (a ZIP of the Markdown
 *   and the pictures) and in a session file with its conversations, a
 *   figure is carried as its picture (`figure-image.js`).
 * - **For the person:** suggestions made from the dataset shown, Edit (a
 *   message back in the field), Try again, Copy an answer, Export the chat
 *   (Markdown; with its figures' pictures, a ZIP), each turn's tokens and what left this browser (Sent), a
 *   token budget per chat (none unless set), their own instructions for
 *   agents, and `/` to open the chat from anywhere on the page.
 *
 * @module app/agent/chat
 */

import {
  appendMessage, closeInterrupted, conversationFrom, conversationName, costOf, createConversation, keptConversations, sentOf, transcriptOf,
  unreadConversationNotice, usageOf,
} from './conversation.js';
import { runAgentTurn } from './agent-loop.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { createKeyStore } from './keys.js';
import { effortKey, readChatPreferences, writeChatPreferences } from './preferences.js';
import { chatUsedText, createTranscriptView, sentText, tokensText, workingTextOf } from './transcript-view.js';
import { createFigureStore, takeFigure } from './figures.js';
import { createFigureCards } from './figure-card.js';
import { conversationArchive, conversationMarkdown, shownFigures, turnNoteOf } from './export.js';
import { createFigurePictures } from './figure-image.js';
import { provideFigurePictures } from '../../session/session-figures.js';
import { readSuggestionFacts, suggestionsFor } from './suggestions.js';
import { pendingQuestion } from './ask.js';
import { createSelectionSource, sameSelection, selectionLabel, selectionTitle } from './selection.js';
import { dataScopeNow } from '../data-scope.js';
import { chatFoldsForFilm } from '../dock.js';
import { providersForPage } from '../providers/index.js';
import { EFFORT_LABELS, ProviderError, modelToCall } from '../providers/contract.js';
import { instructionsFor } from '../instructions.js';
import { mcpToolsOf, toolIndexOf } from '../bridge/mcp-tools.js';
import { chatToolsOf } from './tools.js';
import { settingsTold } from '../settings-told.js';
import { historySettings, offDomainsOf } from '../../history/history-settings.js';
import {
  historySeen, historySinceSentence, noteTurn, registerTurnLink, revealStep, turnSteps, turnsChanged, undoAgentTurn,
} from '../history-link.js';
import { askHowToUndoTurn } from '../undo-turn-question.js';
import { catalogDocument } from '../../actions/catalog.js';
import { getCurrentHistory, isHistoryOpening, subscribeCurrentHistory } from '../../history/current.js';
import { stepOfReader } from '../../history/describe.js';
import { createOpaqueId } from '../../../utils/opaque-id.js';
import { downloadBlob, fileTimestamp } from '../../utils/download.js';
import { failureSentence, joinFailure, sayFailure } from '../../../utils/errors.js';
import { notices } from '../../../utils/notices.js';
import { pageVersion } from '../../utils/page-version.js';
import { ICONS, createIconButton, onWholeEntered, readWholeInput } from '../../ui/components/controls.js';
import { watchEdits } from '../../ui/components/edits.js';
import { openMenu } from '../../ui/components/menu.js';
import { refuseEntry } from '../../ui/core/focus-field.js';
import { cancel, isCancellation, throwIfAborted } from '../../../utils/abort.js';
import { formatAgo, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { provideShortcut } from '../../ui/onboarding/keyboard-shortcuts.js';
import { noteSeenAddressesIn } from '../../ui/modules/seen-addresses.js';
import { copyText } from '../../utils/clipboard.js';
import { realmHosts } from '../../../formats/io/hosts.js';

const REQUIRED = [
  'dock', 'toggle', 'toggleLabel', 'panel', 'status', 'newButton', 'earlierButton', 'exportButton', 'settingsButton', 'collapseButton',
  'settings', 'provider', 'keyRow', 'keyLabel', 'key', 'remember', 'forget', 'keyLink', 'model', 'effortRow', 'effort', 'cacheRow', 'cache',
  'permissionsSummary', 'permissionsChange', 'instructions', 'budget', 'settingsStatus', 'usage',
  'log', 'form', 'tray', 'input', 'send', 'stop',
];

/** The effort choice that leaves the model's own default. */
const MODEL_DEFAULT = '';

/**
 * @param {{
 *   dom: Record<string, HTMLElement>,
 *   actions: {dispatch: Function, catalog: object, subscribe: Function},
 *   presence: {attach: Function, refresh: Function, permissions: object, bindPermissionsLine: Function},
 *   providers?: ReadonlyArray<object>,
 *   keys?: ReturnType<typeof createKeyStore>,
 *   history?: {current: () => object|null, opening: () => boolean, subscribe: (listener: () => void) => () => void},
 *   computed: {subscribe: (listener: () => void) => () => void},
 *   selection?: ReturnType<typeof createSelectionSource>,
 *   dataScope?: {now: () => {summariesOnly: boolean}},
 *   opensAsSide?: () => boolean,
 *   win?: Window,
 * }} options - `computed`: the page's computed data (`compute/computed-data.js`), which says
 *   after every mount; `selection`: the person's highlighted cells (`selection.js`); `dataScope`: what
 *   agents may be sent of the dataset shown (`../data-scope.js`); `opensAsSide`: whether the
 *   open chat is the dock's side panel on this window (`../dock.js`), else the bar over the plot
 */
export function initAgentChat({
  dom, actions, presence, computed,
  providers = providersForPage(),
  keys = createKeyStore(),
  history = { current: getCurrentHistory, opening: isHistoryOpening, subscribe: subscribeCurrentHistory },
  selection = createSelectionSource(null),
  dataScope = { now: () => dataScopeNow() },
  opensAsSide = () => true,
  win = globalThis.window,
}) {
  for (const name of REQUIRED) {
    if (!(dom?.[name] instanceof HTMLElement)) throw new TypeError(`The chat bar requires its ${name}.`);
  }
  const doc = dom.panel.ownerDocument;
  const controller = new AbortController();
  const { signal } = controller;
  const toolIndex = toolIndexOf(actions.catalog);
  // The same tools all chat long: a model's reasoning is bound to the exact
  // tools it was given (Anthropic refuses reasoning sent back with other
  // tools), and the prompt cache holds only while they stay. So no tool says
  // the person's permissions; the model is told them with the message after
  // they change (`contextFor`).
  const everyTool = mcpToolsOf(catalogDocument(actions.catalog));
  const tools = chatToolsOf(everyTool);
  const system = instructionsFor('chat');
  const preferences = readChatPreferences();

  let providerId = providers.some(provider => provider.id === preferences.provider) ? preferences.provider : providers[0].id;
  const chosenModels = { ...preferences.models };
  const chosenEfforts = { ...preferences.efforts };
  let personInstructions = preferences.instructions;
  let budget = preferences.budget;
  let cacheLength = preferences.cache;
  // A setting being typed shows what is typed until it is committed (`ui/components/edits.js`).
  const settingEdits = watchEdits(dom.settings, { signal, onEnd: () => renderSettings() });
  /** providerId → {key, list, error, loading} */
  const modelLists = new Map();
  let conversation = createConversation();
  let bound = null;
  let lastUsage = null;
  /** The turn running: {turn, controller, status, streaming, detach, asking}. */
  let running = null;
  let open = preferences.open;
  /**
   * Whether the chat shows its turns itself now (presence's `shownElsewhere`). Made here, not in a turn: presence
   * keeps it after the turn ends (its Undo turn), and a closure made in a turn shares that turn's scope, so it would
   * keep the turn's conversation after the chat has left it.
   */
  const chatShown = () => open;
  /** A camera path plays (`setFilmPlaying`), and whether the person opened the chat during it. */
  let filmPlaying = false;
  let keptForFilm = false;
  /** The chat had the focus when it folded for the film: its message field gets it back. */
  let refocusAfterFilm = false;
  let settingsOpen = false;
  let watched = null;
  let unwatch = () => {};
  /**
   * A load under way showed its histories (the history's `loading`): its conversation is shown, and the load's end
   * (`loaded`) leaves it and a turn the person began meanwhile as they are.
   */
  let shownByLoad = false;
  let destroyed = false;
  let countdown = null;
  let suggestions = suggestionsFor();
  let suggestionsKey = null;
  /** The selection the person left out (×), until it changes. */
  let leftOut = null;
  /** What the person sent while a turn runs or a saved state opens, until it is sent on (`sendWaiting`, `sendHeld`), or null. */
  let waiting = null;
  /** The turns of a conversation (its person's messages'): its agent's own steps are of these. */
  const ownTurnsOf = chat => new Set(chat.messages.filter(message => message.role === 'user').map(message => message.turn));
  /** The history the conversation's turns act in, when it is the one shown. */
  function boundTree() {
    return bound !== null && bound.history === history.current() && bound.history.active?.id === bound.historyId ? bound.history.active : null;
  }

  /** The images of the figures this page holds (`figures.js`). */
  const figureStore = createFigureStore();
  /** The figure cards of the conversation shown, against the history shown. */
  const cards = createFigureCards({
    log: dom.log, actions, store: figureStore, win,
    current: () => ({ conversation, history: history.current() }),
  });
  /** The figures' pictures as files carry them: the chat's export, and every session file the page writes. */
  const figurePictures = createFigurePictures({
    store: figureStore, actions, history: () => history.current(), shown: () => conversation.id,
  });
  const unprovideFigurePictures = provideFigurePictures(figurePictures.picturesOf);
  // A mount may bring the values a diagnostic's card waits for: the page made them (a restore, an overlay, a Make).
  const unsubscribeComputed = computed.subscribe(() => cards.valuesMounted());

  const view = createTranscriptView({
    log: dom.log,
    figure: (id, caption) => cards.card(id, caption),
    onUndoTurn: turn => void undoTurn(turn),
    onSuggestion: text => {
      dom.input.value = text;
      void send();
    },
    onRevealStep: stepId => revealStep(stepId),
    onEdit: text => {
      dom.input.value = text;
      resizeInput();
      dom.input.focus({ preventScroll: true });
    },
    onRetry: turn => {
      // Only a turn of this page's own (a received one offers no Try again: `offersRetry`).
      if (conversation.received.includes(turn)) return;
      const asked = conversation.messages.find(message => message.role === 'user' && message.turn === turn);
      if (asked === undefined || running !== null) return;
      // What the person is typing stays in the field.
      void send(asked.text);
    },
    onCopy: (text, button) => void copyText(text, { what: 'the answer', button, category: 'agent' }),
  });

  // ----------------------------------------------------- Above the field

  /** What sits above the message field: the message that waits, the question's choices, the selection's chip. */
  const tray = createTray();

  function createTray() {
    const choices = doc.createElement('div');
    choices.className = 'agent-chat-choices';
    choices.setAttribute('role', 'group');
    choices.hidden = true;
    const chip = doc.createElement('span');
    chip.className = 'agent-chat-chip agent-chat-selection';
    chip.hidden = true;
    const chipText = doc.createElement('span');
    chipText.className = 'agent-chat-chip-text';
    // Named with the selection it leaves out once one is attached (`renderTray`).
    const remove = createIconButton({ label: 'Leave out the selection', icon: ICONS.close, className: 'agent-chat-chip-remove' });
    remove.addEventListener('click', () => {
      leftOut = selection.current();
      renderTray();
      dom.input.focus({ preventScroll: true });
    }, { signal });
    chip.append(chipText, remove);
    const next = doc.createElement('span');
    next.className = 'agent-chat-chip agent-chat-waiting';
    next.hidden = true;
    const nextText = doc.createElement('span');
    nextText.className = 'agent-chat-chip-text';
    const takeBack = createIconButton({ label: 'Take the message back into the field', icon: ICONS.close, className: 'agent-chat-chip-remove' });
    takeBack.addEventListener('click', () => {
      keepInField(waiting);
      dom.input.focus({ preventScroll: true });
    }, { signal });
    next.append(nextText, takeBack);
    const said = doc.createElement('p');
    said.className = 'sr-only';
    said.setAttribute('role', 'status');
    dom.tray.replaceChildren(next, choices, chip, said);
    return { next, nextText, choices, chip, chipText, remove, said, shownQuestion: null, choicesShown: new AbortController() };
  }

  /** The message that waits, back in the field before what is typed there. */
  function keepInField(text) {
    waiting = null;
    if (text !== null) dom.input.value = dom.input.value.trim() === '' ? text : `${text}\n\n${dom.input.value}`;
    resizeInput();
    renderSendButtons();
    renderTray();
  }

  /** Whether a saved state or a session is opening and its history is not shown yet. */
  const historyComing = () => history.opening() && !shownByLoad;

  /**
   * Take what the person sends while a turn runs (the agent reads it as soon as the step it is on ends) or
   * while a saved state opens (it is sent in the conversation that brings).
   */
  function takeWaiting(text) {
    waiting = waiting === null ? text : `${waiting}\n\n${text}`;
    tray.said.textContent = running === null
      ? 'Your message is sent once the history being opened is shown.'
      : `Your message is read when the step ${provider().agent} is on ends.`;
    renderSendButtons();
    renderTray();
  }

  /**
   * The turn of `from` ended: what waits is the next message, unless the chat
   * now waits for the person (a question, a failure, the spending limit, a
   * key), or shows another conversation. Then it goes back into the field.
   */
  function sendWaiting(how, from) {
    if (waiting === null || destroyed) return;
    const text = waiting;
    if (conversation !== from || !ready() || ['asked', 'error', 'budget'].includes(how)) {
      keepInField(text);
      return;
    }
    waiting = null;
    void send(text);
  }

  /** Send what waited for a saved state or a session to open, once its history is shown or it did not open. */
  function sendHeld() {
    if (waiting === null || running !== null || historyComing()) return;
    sendWaiting('opened', conversation);
  }

  /**
   * The selection attached to the next message, or null (none, or left out).
   * One the conversation knows (`conversation.highlighted`) is not attached
   * again: it would go with every message, and what its agent highlighted
   * would come back to it as "the person attached their selection".
   */
  function attachedSelection() {
    const now = selection.current();
    if (now === null || sameSelection(now, leftOut)) return null;
    return sameSelection(now, conversation.highlighted) ? null : now;
  }

  function renderTray() {
    if (destroyed) return;
    tray.next.hidden = waiting === null;
    if (waiting !== null) {
      tray.nextText.textContent = `Next: ${waiting}`;
      tray.next.title = running === null
        ? `Sent once the history being opened is shown:\n${waiting}`
        : `Read when the step ${provider().agent} is on ends; Stop has it read now:\n${waiting}`;
    }
    const attached = attachedSelection();
    tray.chip.hidden = attached === null;
    if (attached !== null) {
      const words = selectionLabel(attached);
      if (tray.chipText.textContent !== words) tray.chipText.textContent = words;
      const title = `Attached to your message: ${selectionTitle(attached)}`;
      tray.chip.title = title;
      tray.remove.setAttribute('aria-label', `Leave out the selection (${selectionTitle(attached)})`);
      tray.remove.title = 'Leave out the selection';
    }
    const question = running === null ? pendingQuestion(conversation) : null;
    const key = question === null ? null : `${conversation.id}:${question.id}`;
    if (key !== tray.shownQuestion) {
      tray.shownQuestion = key;
      // The buttons' listeners go with them.
      tray.choicesShown.abort();
      tray.choicesShown = new AbortController();
      const owner = AbortSignal.any([signal, tray.choicesShown.signal]);
      tray.choices.replaceChildren(...(question?.choices ?? []).map(choice => {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-compact agent-chat-choice';
        button.textContent = choice;
        button.title = `Answer: ${choice}`;
        button.addEventListener('click', () => {
          // The choice is the answer; what the person was typing stays in the field, which takes the focus.
          dom.input.focus({ preventScroll: true });
          void send(choice);
        }, { signal: owner });
        return button;
      }));
      tray.choices.hidden = question === null;
      if (question !== null) {
        tray.choices.setAttribute('aria-label', question.question);
        tray.said.textContent = `Choices: ${question.choices.join(', ')}. They are above the message field; you can also type an answer.`;
      }
    }
    dom.tray.hidden = tray.next.hidden && tray.chip.hidden && tray.choices.hidden;
  }

  function provider() {
    return providers.find(candidate => candidate.id === providerId) ?? providers[0];
  }

  function keyOf(chosen = provider()) {
    return chosen.needsKey ? keys.get(chosen.id)?.key ?? null : null;
  }

  function ready(chosen = provider()) {
    return !chosen.needsKey || keyOf(chosen) !== null;
  }

  // --------------------------------------------------------------- Models

  function modelEntry(chosen = provider()) {
    const key = keyOf(chosen);
    let entry = modelLists.get(chosen.id);
    if (entry === undefined || entry.key !== key) {
      entry = { key, list: null, error: null, loading: null };
      modelLists.set(chosen.id, entry);
    }
    return entry;
  }

  function loadModels(chosen = provider()) {
    const entry = modelEntry(chosen);
    if (!ready(chosen) || entry.list !== null || entry.loading !== null) return entry.loading ?? Promise.resolve();
    entry.loading = chosen.models({ key: entry.key, signal })
      .then(list => { entry.list = list; entry.error = null; })
      .catch(error => { if (!signal.aborted) entry.error = error; })
      .finally(() => {
        entry.loading = null;
        renderSettings();
        renderHeader();
      });
    renderSettings();
    return entry.loading;
  }

  /** The model to call; null while the key's models are not known and the person chose none. */
  const chosenModel = (chosen = provider()) => modelToCall(chosen, { list: modelEntry(chosen).list, wanted: chosenModels[chosen.id] ?? null });

  /** The model of a turn, with the person's effort for it. The key's models are listed first; it throws why they could not be, when no model is known without them. */
  async function turnModel(chosen) {
    await loadModels(chosen);
    const model = chosenModel(chosen);
    if (model !== null) return { ...model, effort: chosenEffort(chosen, model) };
    throw modelEntry(chosen).error ?? new ProviderError('model', `${chosen.label} lists no model that this ${chosen.keyLabel ?? 'key'} may use.`);
  }

  /** The effort to send for the model, or null for the model's own default. */
  function chosenEffort(chosen, model) {
    const effort = chosenEfforts[effortKey(chosen.id, model.id)] ?? null;
    return effort !== null && model.efforts?.includes(effort) ? effort : null;
  }

  // -------------------------------------------------------------- Drawing

  function setStatus(text, tone = 'muted') {
    if (dom.status.textContent !== text) dom.status.textContent = text;
    dom.status.dataset.tone = tone;
  }

  /** Send, or Stop while a turn runs; both while something more is typed. */
  function renderSendButtons() {
    dom.send.hidden = running !== null && dom.input.value.trim() === '';
    dom.stop.hidden = running === null;
  }

  function renderHeader() {
    const chosen = provider();
    const label = `Ask ${chosen.agent}`;
    if (dom.toggleLabel.textContent !== label) dom.toggleLabel.textContent = label;
    dom.toggle.dataset.busy = String(running !== null);
    dom.toggle.setAttribute('aria-expanded', String(shownOpen()));
    dom.dock.dataset.chatOpen = String(shownOpen());
    if (!ready(chosen)) {
      // Short enough for a phone's header; the settings (open by themselves) name the provider and its key.
      setStatus('Add an API key to start.', 'info');
    } else if (running !== null && running.status !== null) {
      setStatus(workingTextOf(running.status), running.status.phase === 'waiting' ? 'warning' : 'info');
    } else if (!realmHosts.online()) {
      setStatus('This browser is offline; a message waits until it is back.', 'warning');
    } else {
      const model = chosenModel(chosen);
      const effort = model === null ? null : chosenEffort(chosen, model);
      const name = model === null ? chosen.agent : model.label.startsWith(chosen.agent) ? model.label : `${chosen.agent} · ${model.label}`;
      setStatus(effort === null ? name : `${name} · ${EFFORT_LABELS[effort].toLowerCase()} effort`);
    }
    renderSendButtons();
    dom.newButton.disabled = running !== null || conversation.messages.length === 0;
    dom.exportButton.disabled = conversation.messages.length === 0;
  }

  function renderSettings() {
    const chosen = provider();
    if (dom.provider.options.length !== providers.length) {
      dom.provider.replaceChildren(...providers.map(candidate => new Option(candidate.label, candidate.id)));
    }
    dom.provider.value = chosen.id;
    const turnRunning = running === null ? null : 'a turn is running; stop it or wait for it to end to change this';
    setControlAvailability(dom.provider, turnRunning);
    dom.keyRow.hidden = !chosen.needsKey;
    const kept = chosen.needsKey ? keys.get(chosen.id) : null;
    if (chosen.needsKey) {
      dom.keyLabel.textContent = chosen.keyLabel;
      dom.key.placeholder = kept === null ? chosen.keyPlaceholder : 'Kept · type a new key to replace it';
      dom.keyLink.href = chosen.keyUrl;
      dom.remember.checked = kept?.remembered === true;
      setControlAvailability(dom.remember, kept === null ? 'no key is kept yet; enter one first' : null);
      dom.forget.disabled = kept === null;
    }
    const entry = modelEntry(chosen);
    const current = chosenModel(chosen);
    const listed = entry.list ?? (current === null ? [] : [current]);
    dom.model.replaceChildren(...(listed.length === 0 ? [new Option(chosen.startsWith.label, '')]
      : listed.map(model => new Option(model.label === model.id ? model.id : `${model.label} (${model.id})`, model.id))));
    dom.model.value = current?.id ?? '';
    setControlAvailability(dom.model, turnRunning ?? (ready(chosen) ? null : `enter your ${chosen.keyLabel} first to list its models`));
    const efforts = current?.efforts ?? [];
    dom.effortRow.hidden = efforts.length === 0;
    dom.effort.replaceChildren(new Option('Model\'s default', MODEL_DEFAULT), ...efforts.map(effort => new Option(EFFORT_LABELS[effort], effort)));
    dom.effort.value = (current === null ? null : chosenEffort(chosen, current)) ?? MODEL_DEFAULT;
    setControlAvailability(dom.effort, turnRunning);
    if (!settingEdits.editing(dom.instructions)) dom.instructions.value = personInstructions;
    if (!settingEdits.editing(dom.budget)) dom.budget.value = budget === null ? '' : String(budget);
    // Only a provider that offers a choice of cache length shows it (Claude's; OpenAI caches by itself).
    dom.cacheRow.hidden = !(chosen.cacheLengths?.length > 1);
    dom.cache.value = cacheLength;
    setControlAvailability(dom.cache, turnRunning);
    let text;
    let tone = 'muted';
    if (chosen.needsKey && kept === null) {
      text = `${chosen.agent} needs your ${chosen.keyLabel}; it stays in this browser.`;
      tone = 'info';
    } else if (entry.loading !== null) {
      text = 'Listing the models of this key…';
    } else if (entry.error !== null) {
      text = entry.error.message;
      tone = entry.error.kind === 'auth' ? 'danger' : 'warning';
    } else if (chosen.needsKey) {
      text = kept.remembered ? 'Key remembered on this browser until you forget it.' : 'Key kept for this tab only.';
    } else {
      text = `${chosen.label} needs no key.`;
    }
    dom.settingsStatus.textContent = text;
    dom.settingsStatus.dataset.tone = tone;
    const used = usageOf(conversation);
    dom.usage.textContent = chatUsedText(used, costOf(conversation), budget);
    // The same tokens apart, first behind the line's (i).
    dom.usageApart.hidden = used.calls === 0;
    dom.usageApart.textContent = used.calls === 0 ? '' : `${tokensText(used, null)}.`;
  }

  /** The steps of each turn (counted again only when the history changed, not every frame of a reply). */
  let stepsCache = null;
  function stepsByTurn() {
    stepsCache ??= turnSteps(bound?.history === history.current() ? bound.history.active : null);
    return stepsCache;
  }

  let frame = null;
  function renderLog() {
    if (destroyed || frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (destroyed) return;
      drawLog();
    });
  }

  /** The log as it is, now and not on the next frame: a turn's end shows its last reply with Send. */
  function renderLogNow() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    if (!destroyed) drawLog();
  }

  function drawLog() {
    // The status line follows the turn in the same frame as the log (a streamed piece changes both at most once a frame).
    renderHeader();
    view.render(conversation, {
      streaming: running?.streaming ?? null,
      status: running?.status ?? null,
      running: running?.turn ?? null,
      turnSteps: stepsByTurn(),
      toolIndex,
      sentOf: turn => sentText(sentOf(conversation, turn), providerLabelOfTurn(turn), { received: conversation.received.includes(turn) }),
      usageOf: turn => tokensText(usageOf(conversation, turn), costOf(conversation, turn)),
      suggestions,
    });
  }

  function providerLabelOfTurn(turn) {
    const reply = conversation.messages.find(message => message.role === 'assistant' && message.turn === turn);
    const id = reply?.provider ?? provider().id;
    return providers.find(candidate => candidate.id === id)?.label.replace(/^.*\((.+)\)$/, '$1') ?? id;
  }

  /**
   * Whether the open chat is folded to its button for a playing camera path
   * (`chatFoldsForFilm`): the person's choice to keep it open is untouched,
   * and it comes back when the path stops.
   */
  function foldedForFilm() {
    return open && chatFoldsForFilm({
      playing: filmPlaying,
      sidePanel: opensAsSide(),
      drafting: dom.input.value.trim() !== '',
      asking: running === null && pendingQuestion(conversation) !== null,
      kept: keptForFilm,
    });
  }

  /** Whether the chat is shown open: open, and not folded for a film. */
  function shownOpen() {
    return open && !foldedForFilm();
  }

  function render() {
    if (destroyed) return;
    stepsCache = null;
    const folding = foldedForFilm();
    if (folding && dom.panel.contains(doc.activeElement)) refocusAfterFilm = true;
    renderHeader();
    renderSettings();
    dom.panel.hidden = !open || folding;
    if (!folding && refocusAfterFilm) {
      refocusAfterFilm = false;
      // Back to the message field, unless the person has put the focus elsewhere since.
      const idle = doc.activeElement === null || doc.activeElement === doc.body;
      if (open && idle) dom.input.focus({ preventScroll: true });
    }
    dom.settings.hidden = !settingsOpen;
    dom.settingsButton.setAttribute('aria-expanded', String(settingsOpen));
    dom.earlierButton.hidden = earlierConversations().length === 0;
    dom.earlierButton.disabled = running !== null;
    renderLog();
    renderTray();
    presence.refresh();
  }

  /** The suggestions of the empty chat, made from the dataset shown (`suggestions.js`). */
  function refreshSuggestions() {
    const tree = watched?.active ?? null;
    const key = tree === null ? null : `${watched.dataset?.id ?? ''}:${tree.id}`;
    if (key === suggestionsKey) return;
    suggestionsKey = key;
    // No dataset's history: no dataset is open.
    if (watched === null) {
      suggestions = suggestionsFor({ dataset: false });
      renderLog();
      return;
    }
    const steps = tree === null ? 0 : tree.steps.size - 1;
    void readSuggestionFacts(actions, steps).then(facts => {
      if (destroyed || suggestionsKey !== key) return;
      suggestions = suggestionsFor(facts);
      renderLog();
    });
  }

  function setOpen(next, { focus = true } = {}) {
    // Opened by the person while a path plays: it stays open for this play.
    if (next && filmPlaying) keptForFilm = true;
    open = next;
    writeChatPreferences({ open });
    render();
    if (open) {
      refreshSuggestions();
      // Opening the chat says, once per dataset, what agents send, before anything goes out.
      presence.showNotice?.();
    }
    if (open && focus) {
      if (!ready()) openSettings();
      else dom.input.focus({ preventScroll: true });
    } else if (!open && focus) {
      dom.toggle.focus({ preventScroll: true });
    }
  }

  function openSettings() {
    settingsOpen = true;
    render();
    const chosen = provider();
    if (chosen.needsKey && keys.get(chosen.id) === null) dom.key.focus({ preventScroll: true });
    else dom.provider.focus({ preventScroll: true });
  }

  /** The export under way (its Stop), one at a time. */
  let exporting = null;

  /**
   * Export the conversation shown: its Markdown, and with the pictures of
   * the figures its replies show, a ZIP (`export.js`). A figure the page
   * does not hold is drawn again; one of a step no longer shown is drawn at
   * its step (not while a turn acts on the history), behind a progress card
   * with Cancel.
   */
  async function exportChat() {
    if (conversation.messages.length === 0 || exporting !== null) return;
    const exported = conversation;
    const job = new AbortController();
    exporting = job;
    const figures = shownFigures(exported);
    const progress = figures.length === 0 ? null : notices.progress('Export the chat', 0, {
      category: 'download', onCancel: () => cancel(job, 'user', 'Exporting the chat was canceled.'),
    });
    try {
      const pictures = figures.length === 0 ? new Map() : await figurePictures.exportPictures(exported.id, figures, {
        showSteps: running === null, signal: job.signal,
        onProgress: (done, total) => notices.updateProgress(progress, (100 * done) / total, { amount: `${formatCount(done)} of ${formatCountOf(total, 'picture')}` }),
      });
      const markdown = conversationMarkdown(exported, { dataset: watched?.dataset?.name ?? null, version: pageVersion(doc), toolIndex, pictures });
      const { blob, fileName } = await conversationArchive(markdown, pictures, `cellucid-chat-${fileTimestamp()}`);
      // Stopped after its last picture: nothing is handed to the browser.
      throwIfAborted(job.signal);
      downloadBlob(blob, fileName);
      if (progress !== null) notices.complete(progress, `Exported the chat: ${fileName}`, { announce: true });
    } catch (error) {
      if (isCancellation(error) || job.signal.aborted) {
        if (progress !== null) notices.cancelled(progress, 'Nothing was written.');
        return;
      }
      if (progress !== null) notices.fail(progress, failureSentence(error));
      else notices.error(`Exporting the chat failed: ${sayFailure(error)}`, { category: 'download' });
    } finally {
      if (exporting === job) exporting = null;
    }
  }

  // ---------------------------------------------------------------- Saving

  /** Keep `which` conversation with the history `home` (nothing before its first message). */
  function saveConversation(home, which) {
    if (home === null || which.messages.length === 0 || home.history.destroyed) return;
    try {
      home.history.setChat(home.historyId, which.id, transcriptOf(which));
    } catch (error) {
      console.error('[agent chat] the conversation could not be kept with the history', error);
    }
  }

  /** Keep the conversation shown with the history shown. */
  function save() {
    saveConversation(bound, conversation);
  }

  function show(next) {
    // The images of the conversation left go with it (a card draws its picture again when it is shown again).
    if (next !== conversation) figureStore.release(conversation.id);
    conversation = next;
    lastUsage = null;
    cards.reset();
    view.reset();
    render();
    turnsChanged();
  }

  /** The other conversations kept with the history shown, the most recent first. */
  function earlierConversations() {
    const tree = watched?.active ?? null;
    if (tree === null || bound?.history !== watched || bound.historyId !== tree.id) return [];
    return keptConversations(watched.chatsOf(tree.id)).filter(kept => kept.id !== conversation.id);
  }

  /** Show a conversation kept with the history `tree` (`transcript`), to be read and gone on with. */
  function showKept(tree, transcript) {
    const kept = conversationFrom(transcript);
    // Kept mid-turn (the page closed while a call ran or waited): each call left is answered with what became of it.
    if (closeInterrupted(kept, {
      // As the model may be sent them: under the dataset's switch, without what the data guard withholds.
      stepsOfTurn: turn => [...tree.steps.values()].filter(step => step.by.turn === turn && step.type !== null)
        .map(step => (dataScope.now().summariesOnly ? stepOfReader(step, actions.catalog) : step)),
      toolOf: name => toolIndex.get(name),
    }) > 0) saveConversation({ history: watched, historyId: tree.id }, kept);
    show(kept);
  }

  /** Show one of the earlier conversations; one that cannot be shown is said, and the one shown stays. */
  function showEarlier(transcript) {
    if (running !== null) return false;
    try {
      showKept(watched.active, transcript);
      return true;
    } catch (error) {
      console.error('[agent chat] a saved conversation could not be shown', error);
      notices.warning(joinFailure('This chat could not be shown', sayFailure(error)), { category: 'session' });
      return false;
    }
  }

  /** The menu of the earlier chats, under its button. */
  function openEarlierChats() {
    const now = Date.now();
    const items = earlierConversations().map(kept => {
      const name = conversationName(kept);
      const when = formatAgo(kept.updatedAt ?? null, now);
      return {
        label: name, hint: when.short, title: `${name}\nLast message ${when.long}`,
        run: () => { if (showEarlier(kept)) dom.input.focus({ preventScroll: true }); },
      };
    });
    if (items.length > 0) openMenu({ anchor: dom.earlierButton, label: 'Earlier chats', className: 'agent-chat-earlier-menu', items });
  }

  /**
   * The history in use changed (another dataset, another history, a loaded session). `putBack`: a load that
   * failed after it showed its histories shows the one there was again.
   */
  function followHistory({ loaded = false, putBack = false } = {}) {
    const tree = watched?.active ?? null;
    if (tree === null) return;
    // What the empty chat offers is made when the chat is open (`setOpen` makes it on opening).
    if (open) refreshSuggestions();
    if (!loaded && bound !== null && bound.history === watched && bound.historyId === tree.id) return;
    const previous = bound;
    bound = { history: watched, historyId: tree.id };
    if (running !== null && (loaded ? running.datasetActions > 0 : running.openedDataset || running.historyActions > 0)) {
      // The agent of this turn opened another dataset, or one of its history
      // actions shows another history (verifying a branch replays it on a
      // history of its own and comes back; starting, using or replaying one
      // shows that one), or a saved state was loaded by its own opening of
      // one (`history.saved.open`, under way): the chat belongs to the tab,
      // so the turn goes on where the agent now acts, and the conversation
      // is kept with that history too (the one it left keeps it up to here).
      running.home = bound;
      save();
      render();
      return;
    }
    // Anything else shown under a running turn (the person opened another
    // dataset or history, a session was loaded) stops it; it is kept where it began.
    if (running !== null) {
      stopTurn(loaded ? 'A saved state was loaded, so the turn stopped.' : 'Another dataset or history was shown, so the turn stopped.');
    }
    const keptChats = watched.chatsOf(tree.id);
    const [saved = null] = keptConversations(keptChats);
    // The history the load replaced is gone with what was said in it: that conversation is an earlier chat of this one.
    if (loaded && previous?.history === watched && !watched.histories().some(({ id }) => id === previous.historyId)) {
      if (running !== null) running.home = bound;
      if (!putBack) saveConversation(bound, conversation);
    }
    // A kept conversation this version cannot show is said, never dropped silently.
    const tellUnread = (error = undefined) => {
      const notice = unreadConversationNotice(keptChats, error);
      if (notice !== null) notices.warning(notice.message, { category: 'session', details: notice.details });
    };
    if (saved === null) tellUnread();
    if (saved !== null) {
      try {
        showKept(tree, saved);
        return;
      } catch (error) {
        console.error('[agent chat] a saved conversation could not be shown', error);
        tellUnread(error);
      }
    }
    // A conversation begun with nothing to keep it with goes on here.
    if (previous === null && conversation.messages.length > 0) {
      save();
      render();
      return;
    }
    // The agent's last turn was in the conversation left behind: the first message of this new
    // one says which history is shown now and what is in effect there.
    const fresh = createConversation();
    fresh.seen = conversation.seen;
    show(fresh);
  }

  function watchHistory() {
    const next = history.current();
    if (next === watched) return;
    unwatch();
    watched = next;
    suggestionsKey = null;
    shownByLoad = false;
    unwatch = watched === null ? () => {} : watched.subscribe(event => {
      if (event.kind === 'history') {
        followHistory();
      } else if (event.kind === 'loading') {
        // A load shows the histories it read before the page computes what their head needs: their conversation
        // is drawn now, with the pictures the file brought, so it is on the page before that work starts. Taken
        // back (the load failed), the history there was is shown again, as a load shows one.
        shownByLoad = event.shown === true;
        followHistory({ loaded: true, putBack: !shownByLoad });
        renderLogNow();
        sendHeld();
      } else if (event.kind === 'loaded') {
        if (!shownByLoad) followHistory({ loaded: true });
        shownByLoad = false;
      } else if (event.kind === 'step' || event.kind === 'moved' || event.kind === 'edited') {
        // A step made, a move, and an edit (a delete, a turn undone, a restore): the turns' steps change.
        stepsCache = null;
        renderLog();
      }
      // What a card shows may be the state shown again, or no longer: another step, history or dataset.
      cards.refresh();
    });
    followHistory();
    render();
    cards.refresh();
  }

  // ------------------------------------------------------------------ Turns

  function stopTurn(reason = 'Stopped by the person.') {
    if (running === null) return;
    cancel(running.controller, 'user', reason);
  }

  /**
   * What Cellucid tells the model with this message: the person's
   * permissions, the dataset's switch, what their History settings leave
   * out of the history (camera moves; panels) and their own instructions, when any
   * changed since the last message that told them (the model plans by them).
   */
  function contextFor() {
    const told = [settingsTold({
      permissions: presence.permissions.get(), summariesOnly: dataScope.now().summariesOnly, offDomains: offDomainsOf(historySettings()),
    })];
    const own = personInstructions.trim();
    if (own !== '') told.push(`The person's own instructions for agents: ${own}`);
    const now = told.join(' ');
    const last = conversation.messages.findLast(message => message.role === 'user' && message.context)?.context ?? null;
    return now === last ? null : now;
  }

  /**
   * Send the message field's words, or `given` (a choice clicked, a message
   * tried again or one that waited: the field keeps what the person was
   * typing). While a turn runs, or a saved state opens, they wait for it (`takeWaiting`).
   * @param {string|null} [given]
   */
  async function send(given = null) {
    const text = (given ?? dom.input.value).trim();
    if (text === '' || destroyed) return;
    if (running !== null) {
      if (given !== null) return;
      dom.input.value = '';
      resizeInput();
      noteSeenAddressesIn(text);
      takeWaiting(text);
      return;
    }
    if (historyComing()) {
      if (given === null) {
        dom.input.value = '';
        resizeInput();
        noteSeenAddressesIn(text);
      }
      takeWaiting(text);
      return;
    }
    // What agents send of this dataset is said before the first message goes out (once per dataset).
    presence.showNotice?.();
    const chosen = provider();
    if (!ready(chosen)) {
      openSettings();
      return;
    }
    const turn = `turn-${createOpaqueId()}`;
    if (given === null) {
      dom.input.value = '';
      resizeInput();
      // What the person typed (not a choice the agent offered): the addresses in it are
      // ones they have seen, which the agent may open without asking.
      noteSeenAddressesIn(text);
    }
    const context = contextFor();
    // What the person did since the agent's last turn (`conversation.seen`, kept with the conversation:
    // its turn undone, their steps, another history shown).
    const since = historySinceSentence(boundTree(), conversation.seen, ownTurnsOf(conversation), { conversation: conversation.id });
    // Where the history stood as the turn began: a step someone else takes while it runs is told next time.
    const startTree = boundTree();
    const turnStart = startTree === null ? null : { history: startTree.id, next: startTree.nextStep ?? 0 };
    const attached = attachedSelection();
    if (attached !== null) conversation.highlighted = attached;
    appendMessage(conversation, {
      role: 'user', text, turn, at: Date.now(),
      ...(context === null ? {} : { context }),
      ...(since === null ? {} : { since }),
      ...(attached === null ? {} : { attached: { selection: attached } }),
    });
    if (bound === null && watched?.active) bound = { history: watched, historyId: watched.active.id };
    save();
    turnsChanged();
    const turnController = new AbortController();
    const turnConversation = conversation;
    running = {
      turn, controller: turnController, status: { phase: 'thinking' }, streaming: null, detach: () => {}, before: null,
      // Where the turn's conversation is kept, whether its agent opened another dataset,
      // and how many of its history actions run now (each may show another history).
      conversation, home: bound, openedDataset: false, datasetActions: 0, historyActions: 0, provider: chosen.id,
    };
    running.detach = presence.attach({
      agent: chosen.agent,
      turn,
      connection: { id: conversation.id, kind: 'chat' },
      stop: () => cancel(turnController, 'user', `The person stopped ${chosen.agent}.`),
      shownElsewhere: chatShown,
    });
    render();
    let result;
    try {
      result = await runAgentTurn({
        // The model list may be a round trip to the provider: the turn is under way meanwhile, the
        // message taken and Stop on offer, and the model is chosen from the list once it is here.
        conversation, provider: chosen, key: keyOf(chosen), model: () => turnModel(chosen), cacheLength, budget, system, tools, everyTool, toolIndex, actions, turn,
        signal: turnController.signal, lastUsage, win, interrupted: () => waiting !== null,
        // A picture is numbered in the conversation of the turn, against the history it was drawn in.
        figures: {
          before: () => history.current()?.shownHashes() ?? null,
          take: call => takeFigure({
            ...call, conversation: turnConversation, history: history.current(),
            // A turn that goes on after its conversation was left (stopped on the way) keeps no image of it.
            store: turnConversation === conversation ? figureStore : null,
          }),
        },
        onChange: change => {
          if (running?.turn !== turn) return;
          if (change.kind === 'status') {
            if (running.status?.phase !== 'asking') running.status = change.status;
            else running.before = change.status;
            tickCountdown();
          } else if (change.kind === 'text') {
            running.streaming = change.message;
          } else if (change.kind === 'message') {
            if (change.message.role === 'assistant') running.streaming = null;
            saveConversation(running.home, running.conversation);
          }
          renderLog();
        },
      });
    } finally {
      const ended = running;
      running = null;
      ended?.detach();
      // What is highlighted as the turn ends is known to its conversation (its agent may have made it).
      turnConversation.highlighted = selection.current();
      // The history as the turn ends (others' steps taken while it ran left out), kept with the
      // conversation (a reload, a save or a share keeps it): the next message says what changed since.
      if (turnConversation === conversation) {
        const endTree = boundTree();
        if (endTree !== null) {
          turnConversation.seen = historySeen(endTree, {
            from: turnStart !== null && turnStart.history === endTree.id ? turnStart.next : null,
            ownTurns: ownTurnsOf(turnConversation),
            conversation: turnConversation.id,
          });
        }
      }
      if (ended !== null) saveConversation(ended.home, ended.conversation);
      tickCountdown();
    }
    // A turn that made steps keeps the chat's account of it as its summary note when the agent wrote none.
    try {
      await noteTurn(history.current(), { turn, agent: chosen.agent, text: turnNoteOf(turnConversation, turn) });
    } catch (error) {
      console.error('[chat] the turn\'s note could not be kept', error);
    }
    // The context budget follows the conversation the turn was in, if it is still the one shown.
    if (conversation === turnConversation) lastUsage = result.lastUsage;
    if (result.error?.kind === 'auth' || result.error?.kind === 'model') {
      modelLists.delete(chosen.id);
      if (result.error.kind === 'auth') openSettings();
    }
    // Send comes back with the turn's last reply in the log: `render` alone drew the log a frame after it.
    render();
    renderLogNow();
    turnsChanged();
    sendWaiting(result.ended, turnConversation);
  }

  /** A wait's countdown on the status line, each second while the turn waits. */
  function tickCountdown() {
    const waiting = running?.status?.phase === 'waiting';
    if (waiting && countdown === null) {
      countdown = win.setInterval(() => {
        renderHeader();
        renderLog();
      }, 1000);
    } else if (!waiting && countdown !== null) {
      win.clearInterval(countdown);
      countdown = null;
    }
  }

  async function undoTurn(turn) {
    const current = history.current();
    if (current === null || bound?.history !== current) return;
    try {
      // Others acted after it began: the person chooses only its steps or everything since (`history-link.js`).
      await undoAgentTurn(current, turn, { ask: askHowToUndoTurn });
    } catch (error) {
      appendMessage(conversation, { role: 'note', turn: null, kind: 'error', text: `Undoing the turn failed: ${sayFailure(error)}` });
    }
    renderLog();
  }

  function newChat() {
    if (running !== null) return;
    show(createConversation());
    dom.input.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- Wiring

  function resizeInput() {
    dom.input.style.height = 'auto';
    dom.input.style.height = `${dom.input.scrollHeight}px`;
  }

  const unregisterTurnLink = registerTurnLink({
    reveal(turn) {
      const holds = chat => chat.messages.some(message => message.role === 'user' && message.turn === turn);
      if (!holds(conversation)) {
        // A turn of an earlier chat: that chat is shown (not over a turn that runs).
        const kept = earlierConversations().find(holds);
        if (kept === undefined || !showEarlier(kept)) return false;
      }
      if (!shownOpen()) setOpen(true, { focus: false });
      requestAnimationFrame(() => view.reveal(turn));
      return true;
    },
  });

  // The button of a chat folded for a film opens it again for the rest of the play.
  dom.toggle.addEventListener('click', () => setOpen(!shownOpen()), { signal });
  dom.collapseButton.addEventListener('click', () => setOpen(false), { signal });
  dom.newButton.addEventListener('click', newChat, { signal });
  dom.earlierButton.addEventListener('click', openEarlierChats, { signal });
  dom.exportButton.addEventListener('click', exportChat, { signal });
  dom.settingsButton.addEventListener('click', () => {
    if (settingsOpen) {
      settingsOpen = false;
      render();
    } else {
      openSettings();
    }
  }, { signal });
  dom.provider.addEventListener('change', () => {
    providerId = dom.provider.value;
    writeChatPreferences({ provider: providerId });
    void loadModels();
    render();
  }, { signal });
  dom.key.addEventListener('change', () => {
    const value = dom.key.value.trim();
    dom.key.value = '';
    if (value === '') return;
    const chosen = provider();
    keys.set(chosen.id, value, { remember: dom.remember.checked });
    modelLists.delete(chosen.id);
    void loadModels(chosen);
    render();
  }, { signal });
  dom.key.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      dom.key.dispatchEvent(new Event('change'));
    }
  }, { signal });
  dom.remember.addEventListener('change', () => {
    keys.remember(provider().id, dom.remember.checked);
    renderSettings();
  }, { signal });
  dom.forget.addEventListener('click', () => {
    const chosen = provider();
    // A turn running on this key stops with it: no call goes out with a key the person took back.
    if (running !== null && running.provider === chosen.id) stopTurn(`The ${chosen.keyLabel} was forgotten, so the turn stopped.`);
    keys.forget(chosen.id);
    modelLists.delete(chosen.id);
    render();
    dom.key.focus({ preventScroll: true });
  }, { signal });
  dom.model.addEventListener('change', () => {
    chosenModels[provider().id] = dom.model.value;
    writeChatPreferences({ models: { [provider().id]: dom.model.value } });
    renderSettings();
    renderHeader();
  }, { signal });
  dom.effort.addEventListener('change', () => {
    const chosen = provider();
    const key = effortKey(chosen.id, chosenModel(chosen).id);
    const value = dom.effort.value === MODEL_DEFAULT ? null : dom.effort.value;
    if (value === null) delete chosenEfforts[key];
    else chosenEfforts[key] = value;
    writeChatPreferences({ efforts: { [key]: value } });
    renderHeader();
  }, { signal });
  const unbindPermissionsLine = presence.bindPermissionsLine({ summary: dom.permissionsSummary, change: dom.permissionsChange });
  const unsubscribePermissions = presence.permissions.subscribe(() => renderSettings());
  // The person is asked about a call of this chat's turn (`asking`, then
  // `answered`, from the dispatcher): the chat says it waits for them.
  // An action of this turn that opens another dataset, or a history action
  // of it while it runs: the turn goes on where it shows (`followHistory`).
  const unsubscribeAsking = actions.subscribe(event => {
    if (running === null || event.meta?.turn !== running.turn || event.meta.connection?.kind !== 'chat') return;
    const effect = actions.catalog.get(event.type).effect;
    if (effect === 'dataset' && (event.kind === 'start' || event.kind === 'done' || event.kind === 'failed')) {
      if (event.kind !== 'done') running.openedDataset = event.kind === 'start';
      running.datasetActions = Math.max(0, running.datasetActions + (event.kind === 'start' ? 1 : -1));
      return;
    }
    if (effect === 'history' && (event.kind === 'start' || event.kind === 'done' || event.kind === 'failed')) {
      running.historyActions = Math.max(0, running.historyActions + (event.kind === 'start' ? 1 : -1));
      return;
    }
    if (event.kind !== 'asking' && event.kind !== 'answered') return;
    if (event.kind === 'asking') {
      if (running.status?.phase !== 'asking') running.before = running.status;
      running.status = { phase: 'asking' };
    } else {
      running.status = running.before ?? { phase: 'thinking' };
      running.before = null;
    }
    renderHeader();
    renderLog();
  });
  dom.instructions.addEventListener('change', () => {
    personInstructions = dom.instructions.value.trim();
    writeChatPreferences({ instructions: personInstructions });
  }, { signal });
  dom.cache.addEventListener('change', () => {
    cacheLength = dom.cache.value;
    writeChatPreferences({ cache: cacheLength });
    renderSettings();
  }, { signal });
  onWholeEntered(dom.budget, () => {
    const typed = readWholeInput(dom.budget);
    // Only an emptied box lifts the limit: one that holds no number of tokens keeps the limit there was, and says so.
    if (typed !== null && !(Number.isSafeInteger(typed) && typed > 0)) {
      refuseEntry(dom.budget, 'The limit must be a whole number of tokens, 1 or more, typed without a thousands separator.');
      return;
    }
    budget = typed;
    writeChatPreferences({ budget });
    renderSettings();
  }, { signal });
  dom.form.addEventListener('submit', event => {
    event.preventDefault();
    void send();
  }, { signal });
  dom.input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void send();
    }
  }, { signal });
  dom.input.addEventListener('input', () => {
    resizeInput();
    renderSendButtons();
  }, { signal });
  dom.stop.addEventListener('click', () => stopTurn(), { signal });
  // `/` (`shortcut-table.js`) opens the chat at its message field.
  const withdrawChatKey = provideShortcut('chat.open', () => {
    if (!shownOpen()) setOpen(true);
    else dom.input.focus({ preventScroll: true });
  });
  // A window turned wide or narrow during a film: the chat folds as the bar only.
  win?.addEventListener?.('resize', () => { if (filmPlaying) render(); }, { signal });
  win?.addEventListener?.('online', () => renderHeader(), { signal });
  win?.addEventListener?.('offline', () => renderHeader(), { signal });

  // The highlights can change many times a frame (a drag of a range): the chip follows once a frame.
  let selectionFrame = null;
  const unsubscribeSelection = selection.subscribe(() => {
    if (selectionFrame !== null || destroyed) return;
    selectionFrame = requestAnimationFrame(() => {
      selectionFrame = null;
      // A selection made anew attaches again (one left out stays out only while it is the same).
      if (leftOut !== null && !sameSelection(selection.current(), leftOut)) leftOut = null;
      renderTray();
    });
  });
  const unsubscribeCurrent = history.subscribe(() => {
    watchHistory();
    sendHeld();
  });
  watchHistory();
  if (open) {
    void loadModels();
    refreshSuggestions();
  }
  render();

  return Object.freeze({
    get open() { return open; },
    /**
     * A camera path started or stopped playing: while it plays, the open chat
     * as the bar over the plot folds to its button (`chatFoldsForFilm`).
     */
    setFilmPlaying(playing) {
      if (typeof playing !== 'boolean') throw new TypeError('setFilmPlaying takes whether a camera path plays.');
      if (playing === filmPlaying) return;
      filmPlaying = playing;
      if (!playing) keptForFilm = false;
      render();
    },
    /** Whether the open chat is folded for a playing camera path. */
    get foldedForFilm() { return foldedForFilm(); },
    /** Whether a turn runs now. */
    get busy() { return running !== null; },
    /** The conversation shown (tests). */
    get conversation() { return conversation; },
    destroy() {
      if (destroyed) return;
      stopTurn('Cellucid closed.');
      destroyed = true;
      if (frame !== null) cancelAnimationFrame(frame);
      if (countdown !== null) win.clearInterval(countdown);
      unregisterTurnLink();
      unsubscribePermissions();
      unbindPermissionsLine();
      unsubscribeAsking();
      unsubscribeSelection();
      if (selectionFrame !== null) cancelAnimationFrame(selectionFrame);
      unsubscribeCurrent();
      unwatch();
      withdrawChatKey();
      controller.abort();
      unsubscribeComputed();
      cards.destroy();
      if (exporting !== null) cancel(exporting, 'closed', 'Cellucid closed.');
      unprovideFigurePictures();
      figureStore.clear();
      view.destroy();
    },
  });
}
