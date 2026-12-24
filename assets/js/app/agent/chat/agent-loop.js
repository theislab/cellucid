/**
 * @fileoverview One turn of the chat bar's agent: from the person's message
 * to the agent's last word.
 *
 * The model is called with the conversation and the catalog's tools; each
 * tool call it makes is run in this tab (`bridge/tool-call.js`: dispatched as
 * the agent, in this turn, so every change is a step of the person's
 * history labeled with the agent's name); the results go back to the model;
 * and so on until it answers without a call. Every message is added to the
 * conversation as it completes (`conversation.js`), so the chat shows it and
 * keeps it with the history.
 *
 * - **Stop** (the turn's signal) ends the turn at once: the words streamed
 *   so far are kept, a tool call running is stopped (a change it made is
 *   rolled back) and the calls not yet run are answered "not run", so the
 *   conversation stays one the model can be sent again.
 * - **Waiting out failures.** Too many requests, an overloaded provider and
 *   a dropped connection are tried again after a wait that grows (1 s, 2 s,
 *   4 s, … up to a minute, with jitter), or the wait the provider asked for;
 *   a dropped connection is tried again at once when the browser is back
 *   online. The turn says what it waits for and until when, and waits until
 *   the call goes through, the person stops it, or the chat's budget is
 *   spent (checked before each try). An answer Cellucid could not read is
 *   tried once more (a second answer usually reads; each try costs). Every
 *   other failure ends the turn with its sentence (a refused key, no credit,
 *   a model the key may not use).
 * - **Every call is counted.** A call that failed or was stopped after the
 *   provider began to answer cost tokens too, as do the summarizer's calls:
 *   the next message or note of the turn carries them (`otherCalls`,
 *   `conversation.js` `usageOf`), so the chat's tokens and its budget count
 *   every call made.
 * - **A conversation too long** for the model is summarised (`context.js`)
 *   and the call made again.
 * - **Reasoning refused.** A model's reasoning is bound to the account and
 *   the conversation it was made in; when its provider refuses it (the
 *   person's key is another account's now), the call is made again without
 *   the reasoning so far, and the chat goes on.
 * - Calls run one after the other, in the order the model made them: two
 *   changes never race, and each result is the state after it.
 * - **Figures.** A picture a tool returns is numbered by the conversation
 *   (`figures`, `figures.js` `takeFigure`: its recipe kept, its image held),
 *   and the model is told its id after the result's content, so its reply
 *   can show it (`![…](figure:f3)`); the result's own content is what any
 *   agent receives.
 * - **A tool found by words** (`bridge/find-tools.js`): the model's list holds
 *   the everyday tools; `cellucid_find_tools` is answered here, from every
 *   tool there is, and `cellucid_call` is read as the call of the tool it
 *   names as it comes, so what follows (its card, its step, its figure, the
 *   switch, a question to the person) is that tool's own.
 * - **A question with choices** (`ask.js`, the chat's own tool): the call
 *   is answered at once and the turn ends after that reply's calls; the
 *   person's answer is their next message.
 * - **A declined reply** (the provider's safety check stopped it) ends the
 *   turn: none of its calls is run, and the turn is left out of what is sent
 *   next (`conversation.js`).
 * - **Never silence.** A turn always ends with words for the person: the
 *   reply, a question with choices, or a note (stopped, an error, a
 *   refusal, the longest answer reached, the budget spent, or a reply with
 *   no words: a model may end after its reasoning alone).
 *
 * @module app/agent/chat/agent-loop
 */

import { addTokens, appendMessage, firstLineOf, keepEpoch, modelMessages, newEpoch, summarize, usageOf } from './conversation.js';
import { formatCount } from '../../../utils/format-units.js';
import { SUMMARY_SYSTEM, nextPromptTokens, overflows, summaryInputOf } from './context.js';
import { runToolCall } from '../bridge/tool-call.js';
import { ASKED_TEXT, ASK_TOOL, askOf } from './ask.js';
import { CALL_TOOL, FIND_TOOL, callMade, foundAnswer } from '../bridge/find-tools.js';
import { toolErrorOf } from '../bridge/mcp-content.js';
import { toolTitle } from './tools.js';
import { earlierResultContent } from '../bridge/data-guard.js';
import { dataScopeNow } from '../data-scope.js';
import { ProviderError, isRetryable } from '../providers/contract.js';
import { awaitWithSignal, isCancellation, throwIfAborted } from '../../../utils/abort.js';
import { backoffDelayMs } from '../../../utils/backoff.js';

/** First wait before a call is tried again; each failure doubles it. */
const RETRY_FIRST_MS = 1_000;
/** The longest wait between two tries (coming back online tries at once). */
export const RETRY_CEILING_MS = 60_000;

/** The wait before try `attempt` + 1 (0-based) of a call that failed with `error`. */
export function retryDelayOf(error, attempt, random = Math.random) {
  if (Number.isFinite(error?.retryAfterMs) && error.retryAfterMs > 0) return error.retryAfterMs;
  return Math.round(backoffDelayMs(attempt, { firstMs: RETRY_FIRST_MS, ceilingMs: RETRY_CEILING_MS, random }));
}

function waitFor(ms, signal, win) {
  let timer = null;
  let removeOnline = () => {};
  const done = new Promise(resolve => {
    timer = setTimeout(resolve, ms);
    if (typeof win?.addEventListener === 'function') {
      const back = () => resolve();
      win.addEventListener('online', back, { once: true });
      removeOnline = () => win.removeEventListener('online', back);
    }
  });
  return awaitWithSignal(done, signal).finally(() => {
    clearTimeout(timer);
    removeOnline();
  });
}

/** The chat's budget is spent: no more calls this turn. */
class BudgetSpent extends Error {}

/** No tokens yet, of calls to the turn's model. */
function noUsage(provider, model) {
  return { provider: provider.id, model: model?.id ?? null, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };
}

/** Count one more call in `spent`, with the tokens it reported (none for one that said nothing). */
function countCall(spent, usage) {
  addTokens(spent, usage);
  if (usage?.cacheWriteLong) spent.cacheWriteLong = (spent.cacheWriteLong ?? 0) + usage.cacheWriteLong;
  spent.calls += 1;
}

/**
 * What `ask` answers, asked of a provider again while it may go through
 * later. `onFailed` hears that an attempt failed; `beforeRetry` is asked
 * before another try (it throws to give up: the chat's budget).
 */
async function askProvider(ask, { signal, setStatus, win, random, onFailed, beforeRetry }) {
  let unreadable = 0;
  for (let attempt = 0; ; attempt++) {
    throwIfAborted(signal);
    try {
      return await ask();
    } catch (error) {
      if (isCancellation(error) || signal?.aborted) {
        throwIfAborted(signal);
        throw error;
      }
      onFailed();
      const unreadableAgain = error instanceof ProviderError && error.kind === 'unreadable' && unreadable++ > 0;
      if (unreadableAgain) {
        throw new ProviderError('unreadable', `${error.message} It did again when asked once more; send your message again.`, { cause: error });
      }
      if (!isRetryable(error) && !(error instanceof ProviderError && error.kind === 'unreadable')) throw error;
      beforeRetry();
      const delay = retryDelayOf(error, attempt, random);
      const reason = error.kind === 'unreadable' ? `${error.message} Cellucid asks once more.` : error.message;
      setStatus({ phase: 'waiting', reason, retryAt: Date.now() + delay });
      await waitFor(delay, signal, win);
      setStatus({ phase: 'thinking' });
    }
  }
}

/**
 * Call the model, trying again what may go through later. `onEvent` hears
 * each event; the events of an attempt that failed are void, and its tokens
 * the caller's to count.
 */
async function callModel({ provider, request, onEvent, ...asking }) {
  await askProvider(async () => {
    for await (const event of provider.stream({ ...request, signal: asking.signal })) onEvent(event);
  }, asking);
}

/** Ever smaller shares of each tool result the summarizer is sent, until the text fits. */
const SUMMARY_SHARE_FLOOR = 2 ** -20;

/**
 * Summarize the conversation before `before` with the turn's model. Each
 * call's tokens (the failed tries' too) are added to `spent`.
 */
async function writeSummary({ conversation, before, contentOf, provider, key, model, signal, setStatus, win, random, spent, beforeRetry }) {
  setStatus({ phase: 'summarizing' });
  for (let share = 1; ; share /= 2) {
    let text = '';
    let declined = false;
    /** The tokens the call in progress reported (a later report replaces an earlier one). */
    let attempt = null;
    /** Count the call in progress; a try refused before any answer (nothing reported) cost nothing. */
    const count = (answered = false) => {
      if (attempt === null && !answered) return;
      countCall(spent, attempt);
      attempt = null;
    };
    try {
      await callModel({
        provider,
        request: {
          key, model: model.id, system: SUMMARY_SYSTEM, tools: [], outputTokens: model.outputTokens,
          messages: [{ role: 'user', text: `${summaryInputOf(conversation, before, { share, contentOf })}\n\nWrite the summary now.` }],
          // Nothing is sent after this prompt.
          cacheLength: null,
        },
        signal, setStatus, win, random, beforeRetry,
        onFailed: () => {
          text = '';
          count();
        },
        onEvent: event => {
          if (event.type === 'text') text += event.text;
          else if (event.type === 'usage') attempt = event;
          else if (event.type === 'stop') declined = event.reason === 'refusal';
        },
      });
    } catch (error) {
      if (isCancellation(error) || signal.aborted) count();
      if (error instanceof ProviderError && error.kind === 'too-long' && share > SUMMARY_SHARE_FLOOR) continue;
      throw error;
    }
    count(true);
    // What a declined summary holds is its beginning: taken for the whole, the rest of the conversation would be lost without a word.
    if (declined) {
      throw new ProviderError('request', `${provider.agent}'s safety check stopped the summary this long conversation needs. Try again, choose another model, or start a new chat.`);
    }
    if (text.trim() === '') throw new ProviderError('request', `${provider.label} wrote no summary of the conversation.`);
    summarize(conversation, text.trim(), before);
    return;
  }
}

/**
 * What the person is told of a reply the provider's safety check declined, in
 * Cellucid's words: the provider's own explanation may be absent, or be meant
 * for whoever wrote the app.
 */
const declinedText = agent => `${agent}'s safety check stopped this answer; it sometimes stops a harmless question. Try again, put it in other words, or choose another model.`;

/** The answer to a call that was not begun, and why. */
function notRunResult(call, toolIndex, why) {
  return {
    id: call.id, name: call.name, title: toolTitle(call.name, toolIndex.get(call.name)),
    content: [{ type: 'text', text: `Not run: ${why}.` }], isError: true, step: null,
  };
}

/** @typedef {{id: string, contextTokens: number|null, outputTokens: number|null, effort?: string|null}} TurnModel */

/**
 * Run one turn: the person's message (with `turn`) is in the conversation.
 *
 * @param {{
 *   conversation: object,
 *   provider: object,
 *   key: string|null,
 *   model: TurnModel|(() => Promise<TurnModel>),
 *   cacheLength?: string,
 *   budget?: number|null,
 *   system: string,
 *   tools: ReadonlyArray<object>,
 *   everyTool?: ReadonlyArray<object>,
 *   toolIndex: Map<string, object>,
 *   actions: {dispatch: Function},
 *   turn: string,
 *   signal: AbortSignal,
 *   onChange: (change: {kind: 'message'|'status'|'text', message?: object, status?: object|null}) => void,
 *   lastUsage?: {input: number, count: number}|null,
 *   win?: object|null,
 *   random?: () => number,
 *   scopeOf?: () => {summariesOnly: boolean},
 *   interrupted?: () => boolean,
 *   figures?: {before: () => Record<string, string>|null,
 *     take: (call: {definition: object|null, args: object, result: object, before: Record<string, string>|null}) => Promise<{id: string, note: string}|null>}|null,
 * }} options - `model`: what is called (its `effort` null for its own), or what finds it, asked again as a call is; `tools`: what the model is given; `everyTool`: what its search finds in (`chat/tools.js`); `lastUsage`: the prompt the conversation's last call reported, after how many
 *   model messages (the context estimate's starting point; null before the first call); `interrupted`:
 *   whether the person has said something more since the turn began: it ends once the call under way is done,
 *   the calls after it answered as not run, so the person's words are the next thing the model reads; `figures`:
 *   the state shown as a call begins (`before`) and the numbering of a picture it returned (`take`)
 * @returns {Promise<{ended: 'end'|'asked'|'interrupted'|'stopped'|'error'|'refusal'|'max-tokens'|'empty'|'budget', error?: Error,
 *   usage: {input: number, output: number, cacheRead: number, cacheWrite: number, calls: number},
 *   lastUsage: {input: number, count: number}|null}>} `usage`: every call of the turn (`usageOf`)
 */
export async function runAgentTurn({
  conversation, provider, key, model: modelOrFinder, cacheLength = '5m', budget = null, system, tools, everyTool = tools, toolIndex, actions, turn, signal, onChange,
  lastUsage = null, win = globalThis.window ?? null, random = Math.random, scopeOf = dataScopeNow, interrupted = () => false, figures = null,
}) {
  const userIndex = conversation.messages.findLastIndex(message => message.role === 'user' && message.turn === turn);
  if (userIndex === -1) throw new RangeError('A turn begins with the person\'s message in the conversation');
  const agent = provider.agent;
  let model = typeof modelOrFinder === 'function' ? null : modelOrFinder;
  let known = lastUsage;
  /** The reply being streamed, until it is added. */
  let current = null;
  /** The tokens the call in progress reported (a later report replaces an earlier one). */
  let attempt = null;
  /** Calls of this turn not on a message yet (failed or stopped tries, the summarizer's): the next message or note carries them. */
  let unrecorded = noUsage(provider, model);
  /** The calls of the reply added last, until their results are: {calls, results}. */
  let unanswered = null;
  let lastStatus = null;
  /** What the turn does now; told once per change (a reply streams many pieces, each "writing"). */
  const setStatus = status => {
    if (status !== null && lastStatus !== null && Object.keys(status).length === 1 && Object.keys(lastStatus).length === 1 && status.phase === lastStatus.phase) return;
    lastStatus = status;
    onChange({ kind: 'status', status });
  };
  const add = message => {
    if ((message.role === 'assistant' || message.role === 'note') && unrecorded.calls > 0) {
      message.otherCalls = unrecorded;
      unrecorded = noUsage(provider, model);
    }
    appendMessage(conversation, message);
    onChange({ kind: 'message', message });
  };
  /**
   * The call in progress ended without its answer (failed, stopped): what it
   * reported is still counted; a try refused before any answer cost nothing.
   */
  const countAttempt = () => {
    if (attempt === null) return;
    countCall(unrecorded, attempt);
    attempt = null;
  };
  /** What an earlier result is sent as now: under the dataset's switch, without what it held of cells. */
  const contentNow = () => (scopeOf().summariesOnly ? result => earlierResultContent(toolIndex.get(result.name) ?? null, result) : null);
  /** The tokens of this chat so far, the calls not on a message yet included. */
  const spentNow = () => {
    const recorded = usageOf(conversation);
    return recorded.input + recorded.output + unrecorded.input + unrecorded.output;
  };
  /** The prompt the next call would send (the context estimate's, `nextPromptTokens`). */
  const nextPrompt = () => nextPromptTokens({
    conversation, lastInput: known?.input ?? null, lastCount: known?.count ?? 0, system, tools, contentOf: contentNow(),
  });
  /**
   * Whether the next call would pass the chat's budget: it is not made. The
   * budget is a cap, so the call that would cross it is the one left out
   * (each call reads the whole prompt again, so a check against only what was
   * spent lets a budget end far past itself).
   */
  const overBudget = () => budget !== null && spentNow() + nextPrompt() > budget;
  /** Before another try: past the chat's budget, the turn ends there. */
  const beforeRetry = () => {
    if (overBudget()) throw new BudgetSpent();
  };
  const ended = (how, extra = {}) => ({ ended: how, ...extra, usage: usageOf(conversation, turn), lastUsage: known });

  async function summarizeBefore(before) {
    await writeSummary({ conversation, before, contentOf: contentNow(), provider, key, model, signal, setStatus, win, random, spent: unrecorded, beforeRetry });
    known = null;
    add({
      role: 'note', turn, kind: 'summary',
      text: 'The conversation grew long for the model, so it now reads a summary of the earlier messages. You still see them all, and the history keeps every step.',
    });
  }

  function budgetNote() {
    const spent = spentNow();
    const next = spent >= budget ? '' : `, and its next call would read about ${formatCount(nextPrompt())} more`;
    add({
      role: 'note', turn, kind: 'limit',
      text: `This chat used ${formatCount(spent)} tokens, its spending limit is ${formatCount(budget)}${next}; raise it in the chat settings to go on.`,
    });
    return ended('budget');
  }

  try {
    if (typeof modelOrFinder === 'function') {
      model = await askProvider(() => awaitWithSignal(modelOrFinder(), signal), { signal, setStatus, win, random, onFailed: () => {}, beforeRetry });
      unrecorded = noUsage(provider, model);
    }
    // A conversation that would not fit is summarised before the person's message.
    if (userIndex > (conversation.summary?.before ?? 0) && overflows({
      conversation, window: model.contextTokens, lastInput: known?.input ?? null, lastCount: known?.count ?? 0, system, tools, contentOf: contentNow(),
    })) {
      await summarizeBefore(userIndex);
    }
    while (true) {
      throwIfAborted(signal);
      // The person's budget for this chat: no model call past it.
      if (overBudget()) return budgetNote();
      setStatus({ phase: 'thinking' });
      current = {
        role: 'assistant', turn, provider: provider.id, agent, model: model.id, parts: [], at: Date.now(),
        epoch: null, stop: null,
      };
      const message = current;
      let sentCount = 0;
      for (let summarised = false, forgot = false; ;) {
        try {
          const contentOf = contentNow();
          keepEpoch(conversation, contentOf);
          message.epoch = conversation.epoch;
          const messages = modelMessages(conversation, { contentOf });
          sentCount = messages.length;
          await callModel({
            provider,
            request: { key, model: model.id, system, messages, tools, outputTokens: model.outputTokens, effort: model.effort ?? null, cacheLength },
            signal, setStatus, win, random, beforeRetry,
            onFailed: () => {
              message.parts = [];
              countAttempt();
            },
            onEvent: event => {
              const last = message.parts[message.parts.length - 1];
              switch (event.type) {
                case 'text':
                  if (last?.type === 'text') last.text += event.text;
                  else message.parts.push({ type: 'text', text: event.text });
                  setStatus({ phase: 'writing' });
                  onChange({ kind: 'text', message });
                  break;
                case 'thinking':
                  setStatus({ phase: 'thinking' });
                  break;
                case 'progress':
                  // A note for the person between calls: shown as it comes, before the call it introduces.
                  if (last?.type === 'progress') last.text += event.text;
                  else message.parts.push({ type: 'progress', text: event.text });
                  onChange({ kind: 'text', message });
                  break;
                case 'tool-call': {
                  // What is wrong with a call that names no tool is said when it is answered: the message keeps the call alone.
                  const { problem: _problem, ...made } = callMade(event.name, event.args);
                  message.parts.push({ type: 'tool-call', id: event.id, ...made });
                  break;
                }
                case 'opaque':
                  message.parts.push({ type: 'opaque', provider: provider.id, value: event.value });
                  break;
                case 'usage':
                  attempt = { input: event.input, output: event.output, cacheRead: event.cacheRead, cacheWrite: event.cacheWrite };
                  break;
                case 'stop':
                  message.stop = event.reason;
                  break;
                default:
              }
            },
          });
          break;
        } catch (error) {
          if (error instanceof ProviderError && error.kind === 'reasoning' && !forgot) {
            forgot = true;
            newEpoch(conversation);
            continue;
          }
          if (!(error instanceof ProviderError) || error.kind !== 'too-long' || summarised) throw error;
          // Too long: summarize what came before this turn (or, inside a turn
          // that alone grew too long, everything so far) and call again.
          summarised = true;
          message.parts = [];
          const from = conversation.summary?.before ?? 0;
          const before = userIndex > from ? userIndex : conversation.messages.length;
          if (before <= from) throw error;
          await summarizeBefore(before);
        }
      }
      current = null;
      if (attempt !== null) {
        message.usage = attempt;
        known = { input: attempt.input, count: sentCount };
        attempt = null;
      }
      if (message.stop === 'refusal') {
        // A declined reply is unfinished whatever it holds: its calls are not run, and the words already shown stay for the person alone.
        add({ ...message, parts: message.parts.filter(part => part.type === 'text' || part.type === 'progress') });
        add({ role: 'note', turn, kind: 'refusal', text: declinedText(agent) });
        // What is sent next leaves this turn out (`modelMessages`): the prompt just reported is not its beginning.
        known = null;
        return ended('refusal');
      }
      add(message);
      const calls = message.parts.filter(part => part.type === 'tool-call');
      if (calls.length === 0) {
        if (message.stop === 'max-tokens') {
          add({ role: 'note', turn, kind: 'limit', text: `The reply reached the longest answer ${model.id} gives at once; ask it to go on.` });
          return ended('max-tokens');
        }
        // Ended with no word for the person (only reasoning, or nothing): the chat says so, never silence.
        if (!message.parts.some(part => part.type === 'text' && part.text.trim() !== '')) {
          add({ role: 'note', turn, kind: 'empty', text: `${agent} ended its turn without a reply; ask it to go on, or try again.` });
          return ended('empty');
        }
        return ended('end');
      }
      // The calls' results, kept as each one comes (the conversation is saved then), so a reload
      // mid-way keeps what finished: a read that ran would be answered "the page closed before this call
      // finished". Nothing is sent to a model before every call is answered.
      const answers = { role: 'tool', turn, results: [] };
      add(answers);
      const results = answers.results;
      const answered = result => {
        results.push(result);
        onChange({ kind: 'message', message: answers });
      };
      unanswered = { calls, results, answers };
      let asked = false;
      for (const call of calls) {
        if (signal.aborted || interrupted()) {
          answered(notRunResult(call, toolIndex, signal.aborted ? 'the person stopped this turn' : 'the person has said something more, which comes next'));
          continue;
        }
        if (call.name === ASK_TOOL.name) {
          // The chat's own question: answered here, shown by the chat; the person's answer is their next message.
          const question = askOf(call.args);
          const ok = !('problem' in question);
          asked ||= ok;
          answered({
            id: call.id, name: call.name, title: ASK_TOOL.title, step: null, isError: !ok,
            content: [{ type: 'text', text: ok ? ASKED_TEXT : question.problem }],
          });
          continue;
        }
        const title = toolTitle(call.name, toolIndex.get(call.name));
        setStatus({ phase: 'tool', tool: title });
        if (call.name === FIND_TOOL.name || call.name === CALL_TOOL.name) {
          const { text, isError } = call.name === FIND_TOOL.name ? foundAnswer(everyTool, call.args)
            : { text: callMade(call.name, call.args).problem, isError: true };
          answered({ id: call.id, name: call.name, title, step: null, ...(isError ? toolErrorOf(text) : { content: [{ type: 'text', text }], isError }) });
          continue;
        }
        // The state shown as the call begins: a picture drawn while it moved keeps none (`figures.js`).
        const before = figures?.before() ?? null;
        const { result, definition, step, summariesOnly, code } = await runToolCall({
          actions, tools: toolIndex, name: call.name, args: call.args, agent, turn, signal,
          // The chat is the connection: a permission granted "in this chat" holds for its calls.
          connection: { id: conversation.id, kind: 'chat' }, scopeOf,
          // The history's turn record: the model, the chat and the message that asked.
          turnMeta: {
            model: model.id, conversation: conversation.id, message: turn,
            turnLabel: firstLineOf(conversation.messages[userIndex].text),
          },
        });
        // A picture: numbered, and its id told after the result (never inside it).
        const figure = figures === null ? null : await figures.take({ definition, args: call.args ?? {}, result, before });
        answered({
          id: call.id, name: call.name, title, isError: result.isError, step,
          content: figure === null ? result.content : [...result.content, { type: 'text', text: figure.note }],
          ...(figure === null ? {} : { figure: figure.id }),
          // Made under the dataset's switch: sent again as it is, and the turn's Sent line can say so.
          ...(summariesOnly ? { summariesOnly: true } : {}),
          // Why the action refused, as its code (kept with the chat, never sent: the model reads the sentence).
          ...(code === undefined ? {} : { code }),
        });
      }
      unanswered = null;
      throwIfAborted(signal);
      if (asked) return ended('asked');
      if (interrupted()) return ended('interrupted');
    }
  } catch (error) {
    if (isCancellation(error) || signal.aborted) {
      // The call stopped mid-answer cost what it reported so far.
      if (current !== null) countAttempt();
      // What was streamed before the Stop stays, as words only (the reply's, and the notes shown between calls).
      const words = current?.parts.filter(part => (part.type === 'text' || part.type === 'progress') && part.text !== '') ?? [];
      if (words.length > 0) add({ ...current, parts: words, stop: 'stopped' });
      add({ role: 'note', turn, kind: 'stopped', text: 'Stopped.' });
      return ended('stopped');
    }
    if (error instanceof BudgetSpent) return budgetNote();
    // Calls of the last reply not run: answered so, or the next call to the model would be refused.
    if (unanswered !== null) {
      const { calls, results, answers } = unanswered;
      unanswered = null;
      const reason = error?.message ?? String(error);
      answers.results = calls.map(call => results.find(result => result.id === call.id) ?? {
        id: call.id, name: call.name, title: toolTitle(call.name, toolIndex.get(call.name)), isError: true, step: null,
        content: [{ type: 'text', text: `Not run: the turn failed (${reason}).` }],
      });
      onChange({ kind: 'message', message: answers });
    }
    add({
      role: 'note', turn, kind: 'error',
      text: error instanceof ProviderError ? error.message : `The chat stopped: ${error?.message ?? String(error)}`,
    });
    return ended('error', { error });
  } finally {
    setStatus(null);
  }
}
