/**
 * @fileoverview The one way state changes: `dispatch(type, params, meta)`.
 *
 * Every control, every agent tool call, every Python or R command and every
 * replayed step goes through here, so each one is checked against the same
 * schema, ordered the same way, recorded as one history step with who made
 * it, and undoable the same way.
 *
 * - **Implementations** are provided by the module that owns the state
 *   (`provide(type, handler)`), so the orchestration that already lives there
 *   (reading a field before showing it, superseding an older choice) is reused
 *   as it is. A dispatch of a type nobody provides fails and names the type.
 * - **Ordering.** Two actions whose domains overlap run one after the other,
 *   in dispatch order; actions on disjoint domains run side by side. A
 *   `supersede` action cancels the unfinished one of its type first.
 * - **Required actions.** An implementation may say what must be done first
 *   (`provide(type, handler, {requires})`: `requires(params, ctx)` answers
 *   `[{type, params}]`, read from one state as a plan is). Each is dispatched
 *   in order as an action of its own, with its own step, for the same origin,
 *   agent and turn, under the go-ahead the outer action was given (it is not
 *   asked about again). Their meta and the outer action's name the chain
 *   they are one run of (`meta.chain`: `{id, of}`, `of` the outer action's
 *   type), which only this dispatcher sets. One that fails or is refused
 *   ends the outer action (`ActionRefused`, code `requirement-failed`); the
 *   required steps already recorded stay, each a valid step of its own. A
 *   cancellation passes as itself.
 * - **Long work that changes no state** (a definition with `prepares`,
 *   `provide(type, handler, {plan, prepare})`). After its go-ahead and what
 *   it requires, the action is applied in three stages. **Plan**, short and
 *   in order: behind the gate and the actions on the domains it reads or
 *   touches, the recorder takes a reading of its declared inputs
 *   (`recorder.reading`), and `plan(params, ctx)` resolves every name against
 *   that one state (a history move restores domain by domain, so a read
 *   outside the order could see the cells of no state); a refusal here has
 *   cost nothing. What it answers may narrow the reading to the inputs it
 *   read (`reads`). **Prepare**, long and outside every order:
 *   `prepare(planned, {signal, meta, heavy})` holds no domain, so the
 *   person's actions, every move of the history and `whenApplied` pass it,
 *   and `idle` does too (it waits for work that holds no state, as one
 *   waiting for the person does); `preparing()` lists such work and
 *   `whenPrepared()` waits for it. **Land**: the gate again, then the action
 *   is applied as any other, its handler given `ctx.planned` and
 *   `ctx.prepared`; the step it records holds the reading (the inputs as they
 *   were planned on, and the time since), so an input changed meanwhile makes
 *   it stale. A failure or a Stop at any stage releases the reading; before
 *   landing nothing was changed, so nothing is put back.
 * - **Recording.** A recorder (the history) is told before and after; it
 *   captures the touched domains and keeps one step when something changed.
 *   A handler that fails after changing something is rolled back to the
 *   before-values, so a failed action leaves no half-state. A read, a move
 *   of the history (effect `history`: undo, redo, a jump), another dataset
 *   opened and an act outside the state (effect `outside`: a file written,
 *   a publication) record nothing and run at once.
 * - **The person's permissions.** Every change an agent asks for (any
 *   action that is not a read) passes the confirmer first (`setConfirmer`,
 *   the agent presence: the person's permission settings), with the
 *   action's estimate of its work when its owner gives one
 *   (`provideEstimate`: time and bytes from what this page measured, with
 *   those of the actions it names its run requires first, which run under
 *   its go-ahead; an estimate that finds the action refused refuses it
 *   before anyone is asked). The
 *   confirmer allows it, refuses it with its own sentence, or asks the
 *   person, and the agent waits; subscribers hear `asking` when the person
 *   is asked and `answered` when they answered (the relay tells a waiting
 *   agent; the chat bar says it waits). What the history cannot undo (the
 *   definition's `confirm`) is asked about before the action runs, or, for
 *   a definition with `confirmAt: 'handler'`, by its implementation
 *   (`ctx.confirm(detail)`) once it knows what it costs (a download's size,
 *   `detail`); never when nothing costs (a copy already kept). An action
 *   that writes files and finds it writes into the dataset's own folder
 *   instead asks that, of its own kind (`ctx.confirmDatasetWrite(detail)`,
 *   `writes-dataset`). Heavy work
 *   an implementation finds only once it runs (what restoring a saved
 *   state reads, the cells' totals a new matrix needs) is asked about then
 *   (`ctx.heavy(estimate)`), as an estimate given at the start would have
 *   been, unless the start was already judged heavy. An action that may
 *   fetch an address its parameters name (`opensLinks`: a dataset's link)
 *   asks, by its implementation and before anything is requested, about an
 *   address the person has not seen in this tab (`ctx.confirmLink(address)`,
 *   the kind `unseen-link`); a link it keeps (`keepsLinks`) is put into its
 *   public form before anything reads its parameters, so no access key is
 *   recorded (`data/sources/link-read-targets.js`). Any other answer an implementation awaits
 *   of the person (a dialog of the page's own, the browser's file picker
 *   or permission prompt) it awaits through `ctx.waitOnPerson(answer)`, so
 *   its dispatch waits for the person meanwhile, as one the confirmer asks
 *   does (`idle`). While its own code runs (its handler, its plan, what it
 *   requires), a sign-in a read of the page's open dataset meets is its
 *   wait too (`claimDatasetReads`): every action that reads through the
 *   page's reader claims it, by being dispatched. Without a
 *   confirmer an action with `confirm` is refused; a refusal changes
 *   nothing. Only an agent's action is asked about, and what any other
 *   origin that is not a click in the page publishes (`confirm:
 *   'publishes'`: a notebook's vote is asked as an agent's is); the person
 *   acts themselves, and otherwise a notebook, a session and a replay act
 *   for them. An
 *   agent's meta names its connection (`meta.connection`: id, kind, client,
 *   host), which a permission "for this chat" or "for this connection"
 *   keys on.
 * - **Who is acting.** Every dispatch, a read included, is told to
 *   subscribers as it starts and as it ends (`start`, then `done` or
 *   `failed`), with its meta (origin, agent, connection, turn), so the agent
 *   presence (`app/agent/presence/`) can say which agent acts now.
 *   `stop(match)` stops the dispatches whose meta matches (the person's
 *   Stop), from the moment they are dispatched: one waiting for its
 *   estimate, for the person's answer or at the gate never runs; one
 *   running ends as a cancellation, and a change is rolled back; one
 *   preparing ends at once (its implementation hears the signal and gives
 *   back what it took). The
 *   confirmer is given the dispatch's own `signal`, which aborts with either
 *   (its question goes).
 * - **Observed changes.** Settings controls and camera gestures change their
 *   owner first and are recorded after (`recordObserved`), so a control added
 *   to the markup is recorded without code here. One observed while an
 *   action on the same domains runs is part of that action's step. A
 *   gesture recorded only once it settles registers how to end it now
 *   (`addSettler`); the history calls `settle()` before it moves.
 * - **Turns.** An agent's or a notebook's meta names its turn, and what the
 *   history's turn record keeps of it: the model, the conversation, the
 *   message that acted and what was asked (`turnLabel`).
 *
 * @module app/actions/dispatcher
 */

import { withDefaults } from './schema.js';
import { MARKED_QUOTE, plainSentence } from './targets/names.js';
import { isSteplessEffect } from './catalog.js';
import { awaitWithSignal, cancel, cancelled, isAbortSignal, isCancellation, onAbort, throwIfAborted } from '../../utils/abort.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { claimDatasetReads, whileWaitingOnPerson } from '../../utils/person-wait.js';
import { keptLinkOf } from '../../data/sources/link-read-targets.js';

/** What a session's work is asked about beside what it publishes: what it fetches (`confirmIfNeeded`). */
const FETCH_QUESTIONS = new Set(['unseen-link', 'large-download']);

export const ACTION_ORIGINS = Object.freeze([
  'user', 'agent', 'host', 'session', 'replay', 'startup',
]);

/** The notebook hosts an action of origin `host` comes from, by language (a step records it: `By.host`). */
export const ACTION_HOSTS = Object.freeze(['python', 'r']);

/**
 * An action that was not applied, with the reason a person or agent can act
 * on. The sentence marks the names it quotes as data (`targets/names.js`
 * `quoteName`): `marked` is what an agent reads, `message` what a person
 * reads (each marked name written `"name"`). `missing`, when a name it was given resolves to nothing here (a target
 * resolver's refusal): `{kind: 'field'|'category'|'gene', name, field}`
 * (`field`: the field a category was looked for in, else null), what a
 * replay's report keeps so "Use instead" can offer a name in its place.
 */
export class ActionRefused extends Error {
  constructor(message, { code = 'refused', type = null, missing = null } = {}) {
    super(plainSentence(message));
    this.name = 'ActionRefused';
    this.marked = String(message);
    this.code = code;
    this.type = type;
    this.missing = missing;
  }
}

/**
 * The kinds of agent connection: Cellucid's chat bar, Claude or ChatGPT
 * through the relay (`connector`), or an agent app on this computer (Claude
 * Code, Claude Desktop, Cursor) through `cellucid mcp` of the Python or R
 * package and the viewer channel (`local`).
 */
export const AGENT_CONNECTION_KINDS = Object.freeze(['chat', 'connector', 'local']);

/**
 * Which connection an agent's action came through, as the permission
 * settings key it ("allow for this connection") and the history labels it:
 * `{id, kind, client, host, known}` (`client`: the app's own name, `host`:
 * the host that vouches for it, `known`: whether that host vouches for the
 * name, Claude's and ChatGPT's through the relay), or null.
 */
function requireConnection(connection) {
  if (connection === undefined || connection === null) return null;
  if (typeof connection !== 'object' || typeof connection.id !== 'string' || connection.id.length === 0
    || !AGENT_CONNECTION_KINDS.includes(connection.kind)) {
    throw new TypeError(`An agent's connection names its id and kind (${AGENT_CONNECTION_KINDS.join(', ')})`);
  }
  for (const key of ['client', 'host']) {
    const value = connection[key] ?? null;
    if (value !== null && typeof value !== 'string') throw new TypeError(`An agent's connection ${key} is text or null`);
  }
  if (connection.known !== undefined && typeof connection.known !== 'boolean') throw new TypeError('An agent\'s connection known is true or false');
  return Object.freeze({
    id: connection.id, kind: connection.kind, client: connection.client ?? null, host: connection.host ?? null, known: connection.known === true,
  });
}

/**
 * A dispatch's meta, checked. `chained`: set by the dispatcher alone, for an
 * action another one requires (`{record, heavy}`: the chain it is one run
 * of, and the outer action's `ctx.heavy`); whatever `meta.chain` a caller
 * passes is never read.
 */
function requireMeta(meta, chained = null) {
  const origin = meta?.origin ?? 'user';
  if (!ACTION_ORIGINS.includes(origin)) {
    throw new TypeError(`Action origin must be one of ${ACTION_ORIGINS.join(', ')}`);
  }
  const agent = meta?.agent ?? null;
  if (origin === 'agent' && (typeof agent !== 'string' || agent.length === 0)) {
    throw new TypeError('An agent action names its agent (Claude, ChatGPT, …)');
  }
  const host = meta?.host ?? null;
  // Checked here, before anything runs: the history records it (`By.host`), and refuses a step without one.
  if (origin === 'host' && !ACTION_HOSTS.includes(host)) {
    throw new TypeError(`A host action names its language: one of ${ACTION_HOSTS.join(', ')}`);
  }
  const turn = meta?.turn ?? null;
  if (turn !== null && (typeof turn !== 'string' || turn.length === 0)) throw new TypeError('A turn is named by a non-empty text');
  const actsInTurns = origin === 'agent' || origin === 'host';
  return {
    origin,
    agent: origin === 'agent' ? agent : null,
    // The agent's model, its conversation and the message that acted (the
    // history's turn record and the step's `by`).
    model: origin === 'agent' ? optionalText(meta?.model, 'model') : null,
    conversation: actsInTurns ? optionalText(meta?.conversation, 'conversation') : null,
    message: actsInTurns ? optionalText(meta?.message, 'message') : null,
    connection: origin === 'agent' ? requireConnection(meta?.connection) : null,
    host: origin === 'host' ? host : null,
    turn,
    // What the turn was asked to do, in a few words (the turn's label).
    turnLabel: actsInTurns && turn !== null ? optionalText(meta?.turnLabel, 'turnLabel') : null,
    signal: meta?.signal ?? null,
    // The dataset is set to names and summaries only, as the agent's tool call says: an action that says
    // its words for its reader says no number the data guard withholds (`agent/bridge/data-guard.js`
    // `SAID_FOR_THE_READER`).
    summariesOnly: meta?.summariesOnly === true,
    // Set only by the history when it applies a recorded step again: the
    // step it rewrites, the recorded step a replay applies, and a pass
    // through its own gate.
    rewrite: meta?.rewrite ?? null,
    replayOf: meta?.internal === true ? (meta?.replayOf ?? null) : null,
    // Heavy work an internal dispatch finds is its outer action's (a replay, a load that replays):
    // the outer action's `heavy`, which asks its agent or names the work on its load's progress line.
    // A required action's is the action's that requires it, whose go-ahead covered the whole run.
    heavy: chained !== null ? chained.heavy : meta?.internal === true && typeof meta?.heavy === 'function' ? meta.heavy : null,
    internal: meta?.internal === true,
    // The run of required actions this dispatch is part of (`{id, of}`), or null: a required
    // action's from its start, the outer action's once it is known to require one.
    chain: chained?.record ?? null,
  };
}

function optionalText(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length === 0) throw new TypeError(`A dispatch's ${label} is a non-empty text or null`);
  return value;
}

/**
 * @param {{catalog: ReturnType<typeof import('./catalog.js').createActionCatalog>}} options
 */
export function createActionDispatcher({ catalog }) {
  /** type → its implementation (`provide`): {handler, requires, plan, prepare}, the last three null when not given. */
  const implementations = new Map();
  /**
   * In-flight dispatches: {definition, domains:Set, done:Promise, controller,
   * applying}; `applying` once its before-values are kept and its handler
   * runs. An action that prepares is in flight while what it requires is
   * read and while it plans (over the domains it reads or touches), and again
   * while it lands; never while it prepares.
   */
  const inFlight = new Set();
  /**
   * Every dispatch from the moment it is made until it ends, reads included:
   * {definition, meta, controller, asking, preparing, requiring, planned};
   * what `stop` reaches and `idle` waits for. `asking`: how many of the
   * person's answers it waits for now (asked at its start, by its
   * implementation, or about heavy work an internal dispatch it runs finds:
   * `askConfirmer`; or a question of the page's own or the browser's its
   * implementation awaits: `ctx.waitOnPerson`). `preparing`: its long work
   * runs now, holding no state. `requiring`: the dispatch of the action it
   * requires that it waits for now, or null. `planned`: for an action that prepares, from its plan
   * until it lands, the recorder that took its reading (`{recorder}`), else
   * null.
   */
  const running = new Set();
  /** How many chains of required actions this dispatcher has named (`meta.chain.id`). */
  let chains = 0;
  /** Wakes each `idle` and `whenPrepared` waiting now: a dispatch ended, the person was asked or answered, long work began or ended. */
  const idleWaiters = new Set();
  /**
   * Whether a dispatch is under way with work that holds or may hold state:
   * not one waiting for the person, nor one whose long work runs
   * (`preparing`), nor one waiting for a required action that is in either
   * (`idle`).
   */
  function busy(work) {
    if (work.asking > 0 || work.preparing) return false;
    return work.requiring === null || busy(work.requiring);
  }
  function runningChanged() {
    const waiters = [...idleWaiters];
    idleWaiters.clear();
    for (const wake of waiters) wake();
  }
  /**
   * Ask the confirmer `request` on behalf of the dispatches `works`, and tell
   * whoever waits on them when the person is asked and when they answered:
   * each of `works` waits for the person from the moment the confirmer says
   * it asks (its `asking()`, never for a change its settings allow at once)
   * until the answer. Resolves the confirmer's answer.
   */
  async function askConfirmer(works, request) {
    const { definition, params, meta, detail } = request;
    /** @type {(() => void)|null} Ends the wait on the person once they answered: set when the confirmer asks them. */
    let answered = null;
    let yes = false;
    const asking = () => {
      if (answered !== null) return;
      answered = waitingOnPerson(works);
      emit({ kind: 'asking', type: definition.type, params, meta, detail });
    };
    try {
      yes = await confirmer({ ...request, asking });
      return yes;
    } finally {
      if (answered !== null) {
        answered();
        emit({ kind: 'answered', type: definition.type, params, meta, allowed: yes === true });
      }
    }
  }
  /**
   * Count each of `works` as waiting for the person from now until the
   * returned function is called (`busy`): what every wait of a dispatch on
   * the person's answer goes through, the confirmer's question and
   * `ctx.waitOnPerson` alike.
   */
  function waitingOnPerson(works) {
    for (const work of works) work.asking++;
    runningChanged();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      for (const work of works) work.asking--;
      runningChanged();
    };
  }
  /**
   * The `ctx.waitOnPerson(answer)` a handler awaits the person's answer
   * through when the confirmer does not ask it: a dialog of the page's own
   * (where a save goes, what it writes into a folder), the browser's file
   * picker, its permission prompt. Its dispatch waits for the person until
   * `answer` settles, as one the confirmer asks does (`idle` passes it, and
   * so does every caller of `idle`: a host, a test, the State panel's step
   * revealer), and the page counts it as a wait on the person
   * (`utils/person-wait.js`). Settles as `answer` does.
   */
  function personWaitFor(work) {
    return answer => {
      if (typeof answer?.then !== 'function') return Promise.reject(new TypeError('What a handler waits on the person for is a promise'));
      const answered = waitingOnPerson([work]);
      return whileWaitingOnPerson(Promise.resolve(answer).finally(answered));
    };
  }
  /**
   * Run `call` as a dispatch's own code: from its start until what it
   * answers settles, a read of the page's open dataset that meets a sign-in
   * waits as the dispatch's (`waitOnPerson`, its `ctx.waitOnPerson`), so
   * every action reading through the page's reader claims it with nothing
   * written in its implementation. Not its long work (`prepare`): that waits
   * behind other runs, holds no state, and claims the reads it makes from
   * its turn itself (`app/compute/run.js`). Answers what `call` answers, as
   * a promise; a call that throws at once throws.
   *
   * @template T
   * @param {<U>(answer: Promise<U>) => Promise<U>} waitOnPerson
   * @param {() => T} call
   * @returns {Promise<Awaited<T>>}
   */
  function asOwnCode(waitOnPerson, call) {
    const unclaim = claimDatasetReads(() => waitOnPerson);
    let answer;
    try {
      answer = call();
    } catch (error) {
      unclaim();
      throw error;
    }
    return Promise.resolve(answer).finally(unclaim);
  }
  /** Each `ctx.heavy` this dispatcher made → its asker given the dispatches that wait on it too (`heavyAskerFor`). */
  const heavyAskers = new WeakMap();
  /**
   * Work an action started that goes on after it answers (`ctx.ongoing(stop)`:
   * a looping camera path), {meta, stop}, until the work ends or is stopped.
   * It belongs to the turn that started it: `stop` reaches it as it reaches
   * the dispatches of that turn, so a film an agent set looping never
   * outlives the turn the person stopped.
   */
  const ongoingWork = new Set();
  const listeners = createListenerSet('the actions');
  let recorder = null;
  let confirmer = null;
  /** type → the owner's estimate of an action's work (`provideEstimate`). */
  const estimators = new Map();
  /** Resolves when a new action may start (the history holds it during a jump). */
  let gate = () => undefined;
  /** Owners of gestures recorded when they settle (a camera drag): each ends its gesture now (`settle`). */
  const settlers = new Set();
  /**
   * The page's application retired (`retire`): the cancellation every
   * dispatch under way ended with, and every later one is refused with; null
   * while the application runs.
   */
  let retired = null;

  function emit(event) {
    listeners.notify(event);
  }

  function overlapping(domains) {
    const waits = [];
    for (const entry of inFlight) {
      for (const domain of domains) {
        if (entry.domains.has(domain)) { waits.push(entry.done); break; }
      }
    }
    return waits;
  }

  /**
   * The work an action would do, as its owner estimates it (null when it
   * gives none or fails to); one that names the actions its run requires
   * first (`requires`) with theirs added (`withRequired`).
   */
  async function estimateOf(definition, params, signal, meta) {
    const estimator = estimators.get(definition.type);
    if (estimator === undefined) return null;
    try {
      const estimate = await estimator(params, { signal, meta });
      if (estimate === null || estimate === undefined) return null;
      return estimate.requires === undefined ? estimate : await withRequired(estimate, signal, meta);
    } catch (error) {
      // An estimate that finds the action refused refuses it before the person is asked:
      // never a card approved for a squash of someone else's steps that is then refused.
      if (signal?.aborted || error instanceof ActionRefused) throw error;
      console.error(`[actions] the estimate of ${definition.type} failed`, error);
      return null;
    }
  }

  /**
   * An estimate whose run requires actions first (`requires`, as its
   * implementation's `requires` will name them: an analysis's run scores its
   * gene sets first), with each one's estimate added, since they run under
   * its go-ahead: the time and the bytes summed (null where none is known),
   * and each said after its own words, by its title, with its own.
   *
   * @param {{ms: number|null, bytes: number|null, what: string, requires: Array<{type: string, params?: object}>}} estimate
   * @param {AbortSignal|null} signal
   * @param {object} meta
   * @returns {Promise<{ms: number|null, bytes: number|null, what: string}>}
   */
  async function withRequired({ requires, ...own }, signal, meta) {
    const parts = [own];
    const said = [];
    for (const { type, params = {} } of requires) {
      const definition = catalog.get(type);
      const estimate = await estimateOf(definition, params, signal, meta);
      parts.push(estimate);
      said.push(typeof estimate?.what === 'string' && estimate.what !== '' ? `${definition.title} (${estimate.what})` : definition.title);
    }
    const total = key => {
      const known = parts.map(part => part?.[key]).filter(Number.isFinite);
      return known.length === 0 ? null : known.reduce((sum, value) => sum + value, 0);
    };
    const ownWords = typeof own.what === 'string' && own.what !== '' ? own.what : null;
    const firstWords = said.length === 0 ? null : `${ownWords === null ? 'First' : 'first'} ${said.join('; ')}`;
    return { ms: total('ms'), bytes: total('bytes'), what: [ownWords, firstWords].filter(part => part !== null).join('; ') };
  }

  /**
   * Pass an agent's change to the confirmer (resolves at once for a read and
   * for any other origin). At the start (`atHandler` false): every change,
   * with its estimate, and its `confirm` when it is asked before it runs.
   * From its implementation (`atHandler`, `ctx.confirm(detail)`): its
   * `confirm`, with `detail`, one sentence on what makes it cost. Resolves
   * the estimate it was asked with at the start (null when none was made):
   * heavy work its implementation finds later is judged against it
   * (`heavyAskerFor`).
   */
  async function confirmIfNeeded(definition, params, meta, { signal, work, atHandler = false, detail = null, kind = null }) {
    if (meta.origin === 'user' || definition.effect === 'read') return null;
    const askedNow = definition.confirm !== null && (definition.confirmAt === 'handler') === atHandler;
    // `kind`: a question the implementation asks of its own (an unseen link), not the definition's `confirm`.
    const confirm = kind ?? (askedNow ? definition.confirm : null);
    // Only an agent is asked about every change. A session's work (a result
    // made from a recipe written elsewhere) is no choice of the person's of
    // what this tab fetches: it is asked what it fetches (an address not
    // seen in this tab, a download) and what it publishes. Any other origin
    // that is not a click in the page (a notebook, a replay or the start,
    // which never publish) is asked before it publishes.
    if (meta.origin !== 'agent' && confirm !== 'publishes' && !(meta.origin === 'session' && FETCH_QUESTIONS.has(confirm))) return null;
    if (confirmer === null) {
      if (confirm === null) return null;
      throw new ActionRefused(
        `${definition.title} needs the person's go-ahead, and this page cannot ask for it`,
        { code: 'needs-confirmation', type: definition.type },
      );
    }
    const estimate = atHandler ? null : await estimateOf(definition, params, signal, meta);
    // Whoever waits on the agent's call (the relay, the chat bar) hears when
    // the person is asked, and when they answered.
    const yes = await askConfirmer([work], { definition, params, meta, signal, estimate, confirm, detail, stage: atHandler ? 'handler' : 'start' });
    if (yes !== true) {
      throw new ActionRefused(`The person declined, so this was not done: ${definition.title} (${definition.describe(params, null, MARKED_QUOTE)}).`, {
        code: 'declined', type: definition.type,
      });
    }
    return estimate;
  }

  /**
   * The `ctx.heavy(estimate)` a handler asks with when it finds work only
   * once it runs (what restoring a saved state reads, the cells' totals a
   * new matrix needs): `estimate` as `provideEstimate` gives one (`{ms,
   * bytes, what}`, and `doing`: the work as a progress line says it while it
   * runs). An internal dispatch hands it to its outer action's `heavy`
   * (`meta.heavy`). An agent's action is judged as at its start, by the
   * person's heavy-work permission, unless its start already was (its own
   * estimate heavy: asked, or allowed, then); any other origin acts for the
   * person and is not asked. Rejects with the refusal when declined.
   * `started()`: the estimate the start was asked with. `work`: its
   * dispatch, which waits for the person while they are asked, as does
   * each internal dispatch whose heavy work it is asked about.
   */
  function heavyAskerFor(definition, params, meta, signal, started, work) {
    const ask = async (estimate, waiting) => {
      if (estimate === null || estimate === undefined) return;
      if (typeof estimate !== 'object' || typeof estimate.what !== 'string' || estimate.what.length === 0
        || (estimate.doing !== undefined && (typeof estimate.doing !== 'string' || estimate.doing.length === 0))) {
        throw new TypeError('Heavy work found by a handler is an estimate {ms, bytes, what, doing?}');
      }
      if (meta.heavy !== null) {
        const outer = heavyAskers.get(meta.heavy);
        return outer === undefined ? meta.heavy(estimate) : outer(estimate, waiting);
      }
      if (meta.origin !== 'agent' || definition.effect === 'read' || confirmer === null) return;
      throwIfAborted(signal);
      const detail = estimate.what;
      const yes = await askConfirmer(waiting, { definition, params, meta, signal, estimate, confirm: null, detail, stage: 'handler', started: started() });
      if (yes !== true) {
        throw new ActionRefused(`The person declined, so this was not done: ${definition.title} (${definition.describe(params, null, MARKED_QUOTE)}). ${plainSentence(detail)}.`, {
          code: 'declined', type: definition.type,
        });
      }
    };
    const heavy = estimate => ask(estimate, [work]);
    heavyAskers.set(heavy, (estimate, waiting) => ask(estimate, [work, ...waiting]));
    return heavy;
  }

  /** The `ctx.confirm(detail)` a handler asks with (a `confirmAt: 'handler'` action); `signal`: its dispatch's. */
  function askerFor(definition, params, meta, signal, work) {
    return detail => {
      if (definition.confirm === null || definition.confirmAt !== 'handler') {
        return Promise.reject(new TypeError(`"${definition.type}" asks the person only as its definition says (confirm, confirmAt: 'handler')`));
      }
      if (detail !== null && (typeof detail !== 'string' || detail.length === 0)) {
        return Promise.reject(new TypeError('What a confirmation is about is one sentence, or null'));
      }
      return confirmIfNeeded(definition, params, meta, { signal, work, atHandler: true, detail });
    };
  }

  /**
   * The `ctx.confirmDatasetWrite(detail)` a handler of an action that writes
   * files (`confirm: 'writes-file'`, asked at the handler) asks with instead
   * when it writes into the folder the dataset was opened from: of the kind
   * `writes-dataset` (a setting of its own: allowing files to be written
   * never allows the person's data to be written into), with what it adds,
   * replaces and removes in the sentence the card shows. Only an agent is
   * asked; any other origin is the person's own choice, asked in the page.
   * Rejects with the refusal when declined.
   */
  function datasetWriteAskerFor(definition, params, meta, signal, work) {
    return detail => {
      if (definition.confirm !== 'writes-file' || definition.confirmAt !== 'handler') {
        return Promise.reject(new TypeError(`"${definition.type}" writes no file it asks about at its handler (confirm 'writes-file', confirmAt: 'handler')`));
      }
      if (typeof detail !== 'string' || detail.length === 0) {
        return Promise.reject(new TypeError('What a write into the dataset does is one sentence'));
      }
      return confirmIfNeeded(definition, params, meta, { signal, work, atHandler: true, detail, kind: 'writes-dataset' });
    };
  }

  /**
   * The `ctx.confirmReplacing(detail)` a handler of an action that replaces
   * the dataset shown (`effect: 'dataset'`) asks with when the work on it is
   * not kept in this browser (`app/unkept-work-guard.js`): of the kind
   * `replaces-unkept`, with what would be lost in the sentence the card
   * shows. Only an agent is asked; any other origin is the person's own
   * choice, asked in the page. Rejects with the refusal when declined.
   */
  function replaceAskerFor(definition, params, meta, signal, work) {
    return detail => {
      if (definition.effect !== 'dataset') {
        return Promise.reject(new TypeError(`"${definition.type}" does not replace the dataset shown (effect 'dataset')`));
      }
      if (typeof detail !== 'string' || detail.length === 0) {
        return Promise.reject(new TypeError('What would be lost is one sentence'));
      }
      return confirmIfNeeded(definition, params, meta, { signal, work, atHandler: true, detail, kind: 'replaces-unkept' });
    };
  }

  /**
   * The `ctx.confirmLink(address)` a handler of an `opensLinks` action asks
   * with before it requests an address the person has not seen in this tab
   * (the handler tells: `ui/modules/seen-addresses.js`): of the kind
   * `unseen-link`, with the address, marked as data, in the sentence the
   * card shows and the waiting agent reads. Only an agent is asked; a
   * notebook, a session or a replay acts for the person. Rejects with the
   * refusal when declined.
   */
  function linkAskerFor(definition, params, meta, signal, work) {
    return address => {
      if (definition.opensLinks !== true) {
        return Promise.reject(new TypeError(`"${definition.type}" fetches no address its parameters name (opensLinks)`));
      }
      if (typeof address !== 'string' || address.length === 0) {
        return Promise.reject(new TypeError('The address asked about is its text'));
      }
      const detail = `It opens ${MARKED_QUOTE(address)}, an address not typed, pasted or opened in this tab before.`;
      return confirmIfNeeded(definition, params, meta, { signal, work, atHandler: true, detail, kind: 'unseen-link' });
    };
  }

  /**
   * The parameters with each link the action keeps in its public form
   * (`keepsLinks`): what its step, recipe, label and code line are made of.
   */
  function linksKept(definition, params) {
    if (definition.keepsLinks.length === 0) return params;
    const kept = { ...params };
    for (const key of definition.keepsLinks) if (typeof kept[key] === 'string') kept[key] = keptLinkOf(kept[key]);
    return kept;
  }

  /**
   * Apply one action.
   * @param {string} type
   * @param {object} params
   * @param {{origin?: string, agent?: string, model?: string, conversation?: string, message?: string, host?: string,
   *   turn?: string, turnLabel?: string, signal?: AbortSignal}} [meta]
   * @returns {Promise<{outcome: unknown, step: object|null, unrecorded: string|null}>} `unrecorded`:
   *   why a change made no step (a key of `data/viewer-protocol.js` `VIEWER_ACTION_UNRECORDED`, the closed set a host hears and
   *   `agent/bridge/mcp-content.js` `UNRECORDED_NOTES` tells an agent), null when it made one or is no change (a read, a
   *   move of the history, a dataset opened, an act outside the state)
   */
  function dispatch(type, params = {}, meta = {}) {
    return run(type, params, meta, null);
  }

  /**
   * One dispatch: a caller's (`chained` null), or that of an action another
   * one requires (`requireFirst`: `{record, heavy, work}`, the chain it is
   * one run of, the outer action's `ctx.heavy` and its dispatch).
   */
  async function run(type, params, meta, chained) {
    if (retired !== null) throw retired;
    const definition = catalog.check(type, params);
    const exactMeta = requireMeta(meta, chained);
    const exactParams = linksKept(definition, withDefaults(definition.params, params));
    const implementation = implementations.get(type);
    if (implementation === undefined) {
      throw new ActionRefused(`"${definition.title}" is not available on this page yet`, {
        code: 'unavailable', type,
      });
    }
    // Its work, from now on: `stop` (the person's Stop of an agent) reaches
    // it while its estimate is made, while the person is asked and while it
    // waits at the gate, as while it runs; so does its caller's signal.
    const controller = new AbortController();
    const { signal } = controller;
    const work = { definition, meta: exactMeta, controller, asking: 0, preparing: false, requiring: null, planned: null };
    running.add(work);
    if (chained !== null) chained.work.requiring = work;
    const removeOuter = onAbort(exactMeta.signal, () => controller.abort(exactMeta.signal.reason));
    const confirm = askerFor(definition, exactParams, exactMeta, signal, work);
    const confirmLink = linkAskerFor(definition, exactParams, exactMeta, signal, work);
    const confirmReplacing = replaceAskerFor(definition, exactParams, exactMeta, signal, work);
    const confirmDatasetWrite = datasetWriteAskerFor(definition, exactParams, exactMeta, signal, work);
    let started = null;
    const heavy = heavyAskerFor(definition, exactParams, exactMeta, signal, () => started, work);
    const ctx = {
      signal, meta: exactMeta, confirm, confirmLink, confirmReplacing, confirmDatasetWrite, heavy, waitOnPerson: personWaitFor(work), ongoing: ongoingFor(exactMeta),
    };
    try {
      // An action another one requires runs under that one's go-ahead, which was asked with the whole run's estimate.
      if (chained === null) started = await awaitWithSignal(confirmIfNeeded(definition, exactParams, exactMeta, { signal, work }), signal);
      if (isSteplessEffect(definition.effect)) {
        // A read, a move of the history (undo, redo, a jump), another
        // dataset opened or an act outside the state (a file written, a
        // publication, what this browser keeps removed): no step, so no
        // recorder, and no gate -- the history runs its move exclusively
        // itself (waiting for the actions in flight); waiting at its gate
        // here would wait for that move. All but a read are changes the
        // person's permissions govern, as every other change of an agent's.
        emit({ kind: 'start', type, params: exactParams, meta: exactMeta });
        try {
          // A read stopped ends at once, wherever its implementation is (it
          // changes nothing, so nothing waits for it); a move of the history,
          // an opening, an act outside the state and a control end when their
          // implementation does, with what they did.
          const answering = asOwnCode(ctx.waitOnPerson, () => implementation.handler(exactParams, ctx));
          const outcome = await (definition.effect === 'read' ? awaitWithSignal(answering, signal) : answering);
          emit({ kind: 'done', type, params: exactParams, meta: exactMeta, step: null, outcome });
          return { outcome: outcome ?? null, step: null, unrecorded: null };
        } catch (error) {
          emit({ kind: 'failed', type, params: exactParams, meta: exactMeta, error });
          throw error;
        }
      }
      if (implementation.requires !== null) await requireFirst(definition, exactParams, exactMeta, implementation, controller, work, heavy);
      if (definition.prepares) return await applyPrepared(definition, exactParams, exactMeta, implementation, controller, work, ctx);
      if (!exactMeta.internal) await awaitWithSignal(gate(), signal);
      throwIfAborted(signal);
      return await apply(definition, exactParams, exactMeta, implementation.handler, controller, ctx);
    } finally {
      removeOuter();
      if (chained !== null && chained.work.requiring === work) chained.work.requiring = null;
      running.delete(work);
      runningChanged();
    }
  }

  /**
   * Run `task` in order with the actions on the domains `definition` reads
   * or touches, behind the gate (an internal dispatch runs inside the
   * history's own operation, which holds it): what an action reads of the
   * state before its long work, taken from one state. A move of the history
   * waits for it as for any action in flight, and it for a move. `announce`
   * is called once it is in flight.
   */
  async function ordered(definition, exactMeta, controller, task, announce = null) {
    const { signal } = controller;
    if (!exactMeta.internal) await awaitWithSignal(gate(), signal);
    throwIfAborted(signal);
    const domains = new Set([...definition.touches, ...definition.reads.filter(input => input !== 'history')]);
    const waits = overlapping(domains);
    const { promise: done, resolve: settle } = promiseWithResolvers();
    const entry = { definition, domains, controller, applying: false, done };
    inFlight.add(entry);
    try {
      announce?.();
      await Promise.all(waits);
      throwIfAborted(signal);
      const result = await task();
      // Stopped while it read, by a task that went on to its end: it ends as its cancellation all the same.
      throwIfAborted(signal);
      return result;
    } finally {
      inFlight.delete(entry);
      settle();
    }
  }

  /**
   * Do first what `definition` requires (its implementation's `requires`,
   * read in order): each action as a dispatch of its own, one after the
   * other, for the same origin, agent and turn and under this dispatch's
   * signal, never asked about again and never a replayed step (a replay that
   * meets a requirement its source did not have records a step of its own).
   * This dispatch and theirs name the chain from here on (`meta.chain`). A
   * requirement is a change the history can undo (it records a step and asks
   * about nothing), or the go-ahead given for the outer action would cover
   * what it cannot take back.
   */
  async function requireFirst(definition, exactParams, exactMeta, implementation, controller, work, heavy) {
    const { signal } = controller;
    const needed = await ordered(definition, exactMeta, controller, () => asOwnCode(personWaitFor(work), () => implementation.requires(exactParams, { signal, meta: exactMeta })));
    if (!Array.isArray(needed)) throw new TypeError(`What "${definition.type}" requires is a list of actions, each {type, params}`);
    if (needed.length === 0) return;
    const requirements = needed.map(each => {
      if (each === null || typeof each !== 'object' || typeof each.type !== 'string' || !catalog.has(each.type)) {
        throw new TypeError(`"${definition.type}" requires ${JSON.stringify(each?.type ?? each)}, which is no action`);
      }
      const required = catalog.get(each.type);
      if (isSteplessEffect(required.effect) || required.confirm !== null) {
        throw new TypeError(`"${definition.type}" requires "${required.type}", which is not a change the history can undo: a required action records a step and asks about nothing`);
      }
      return { required, params: each.params ?? {} };
    });
    // A step applied again in place (a deleted step's dependant) is written into its own record:
    // an action it would need first has no place before it, so it no longer applies there.
    if (exactMeta.rewrite !== null) {
      throw new ActionRefused(`${definition.title} needs ${requirements[0].required.title} first, and a step applied again in its place cannot add a step before it`, {
        code: 'requirement-missing', type: definition.type,
      });
    }
    const record = exactMeta.chain ?? Object.freeze({ id: `chain-${++chains}`, of: definition.type });
    exactMeta.chain = record;
    // From its first required action on it is planned work of this recorder's history, between two of them too:
    // a dataset or a history replaced then ends the whole of it (`setRecorder`, `closePlanned`).
    work.planned = { recorder };
    for (const { required, params } of requirements) {
      throwIfAborted(signal);
      try {
        await run(required.type, params, { ...exactMeta, signal, replayOf: null }, { record, heavy, work });
      } catch (error) {
        if (isCancellation(error)) throw error;
        const reason = error instanceof ActionRefused ? error.marked : (error?.message || String(error));
        const refusal = new ActionRefused(`${definition.title} needs ${required.title} first, which was not done: ${reason}`, {
          code: 'requirement-failed', type: definition.type, missing: error instanceof ActionRefused ? error.missing : null,
        });
        refusal.cause = error;
        throw refusal;
      }
    }
    // What it required is done: its own stages say from here whether it is planned work (an action that
    // prepares is, from its plan, which follows at once; one that applies at once never is).
    work.planned = null;
  }

  /**
   * Apply an action that prepares (after its go-ahead and what it
   * requires): plan in order, prepare outside every order, then land as any
   * change is applied. The recorder that took the reading is the one the
   * landing is recorded by: when another dataset's history takes its place
   * meanwhile, the result belongs to a dataset no longer shown, and the
   * action ends as a cancellation there and then (`setRecorder`), its work
   * stopped, having changed nothing.
   */
  async function applyPrepared(definition, exactParams, exactMeta, implementation, controller, work, ctx) {
    const { type } = definition;
    const { signal } = controller;
    const recording = recorder;
    let reading = null;
    let announced = false;
    work.planned = { recorder: recording };
    try {
      let planned;
      let prepared;
      try {
        planned = await ordered(definition, exactMeta, controller, async () => {
          reading = recording === null ? null : await recording.reading({ definition, params: exactParams, meta: exactMeta, signal });
          const answer = await asOwnCode(ctx.waitOnPerson, () => implementation.plan(exactParams, ctx));
          if (reading !== null && answer?.reads !== undefined) reading.narrow(answer.reads);
          return answer;
        }, () => {
          announced = true;
          emit({ kind: 'start', type, params: exactParams, meta: exactMeta });
        });
        work.preparing = true;
        runningChanged();
        try {
          // Stopped, it ends at once wherever its implementation is: it holds no state, so nothing waits for it.
          prepared = await awaitWithSignal(Promise.resolve().then(() => implementation.prepare(planned, { signal, meta: exactMeta, heavy: ctx.heavy, waitOnPerson: ctx.waitOnPerson })), signal);
        } finally {
          work.preparing = false;
          runningChanged();
        }
        if (!exactMeta.internal) await awaitWithSignal(gate(), signal);
        throwIfAborted(signal);
        if (retired !== null) throw retired;
        if (recorder !== recording) throw cancelled('closed', 'The dataset this was started on is no longer the one shown.');
      } catch (error) {
        const reason = retired ?? error;
        if (announced) emit({ kind: 'failed', type, params: exactParams, meta: exactMeta, error: reason });
        throw reason;
      }
      // From here it is a change being applied: the recorder that began recording it is told how it ended.
      work.planned = null;
      return await apply(definition, exactParams, exactMeta, implementation.handler, controller, { ...ctx, planned, prepared }, { reading, recording, announced: true });
    } finally {
      work.planned = null;
      // Recorded in its step, or never used: either way the history no longer holds its inputs for it.
      if (reading !== null) recording.release(reading);
    }
  }

  /**
   * Apply a change (after its go-ahead and the gate): in order with the
   * others on its domains, recorded as a step. `landing`, for an action that
   * prepared: the reading its plan took (its step's inputs), the recorder
   * that took it, and that its start was told already.
   */
  async function apply(definition, exactParams, exactMeta, handler, controller, ctx, { reading = null, recording: readingRecorder = null, announced = false } = {}) {
    const { type } = definition;
    if (definition.supersede) {
      for (const entry of inFlight) {
        if (entry.definition.type === type) entry.controller.abort(new ActionRefused('A newer choice replaced it', { code: 'superseded', type }));
      }
    }
    const domains = new Set(definition.touches);
    const waits = overlapping(domains);
    const { promise: done, resolve: settle } = promiseWithResolvers();
    const entry = { definition, domains, controller, applying: false, done };
    inFlight.add(entry);
    if (!announced) emit({ kind: 'start', type, params: exactParams, meta: exactMeta });
    try {
      await Promise.all(waits);
      throwIfAborted(controller.signal);
      // The history that began recording it is the one told how it ended: another dataset opened
      // meanwhile has a history of its own, which never puts back or records the replaced one's
      // change (that history, retired, keeps nothing to put back: its dataset is gone).
      const recording = reading === null ? recorder : readingRecorder;
      const token = recording === null ? null : await recording.before({ definition, params: exactParams, meta: exactMeta, reading, signal: controller.signal });
      entry.applying = true;
      let outcome;
      try {
        outcome = await asOwnCode(ctx.waitOnPerson, () => handler(exactParams, ctx));
        // Stopped (the person's Stop, the page closing) while it ran, by a
        // handler that went on to its end: it ends as a cancellation all the
        // same and what it changed is put back, so "stopped" never leaves a
        // change or a step, whether or not its implementation watched the
        // signal. One a newer choice of its type replaced and
        // that still finished keeps its step: the newer one runs right after
        // it on the same state, and putting back a domain it is about to
        // replace (the open cells: a read of the dataset) is work for nothing.
        // One that keeps what it did when stopped (`keepsWhenStopped`: a
        // camera path stays where the film stopped) answers and keeps
        // its step.
        if (
          controller.signal.aborted
          && controller.signal.reason?.code !== 'superseded'
          && !definition.keepsWhenStopped
        ) throwIfAborted(controller.signal);
      } catch (error) {
        // A retired page has no state left to put back.
        if (token !== null && retired === null) await recording.failed(token, error);
        throw error;
      }
      // Nor a step to record: its owners are being withdrawn.
      if (retired !== null) throw retired;
      const step = token === null ? null : await recording.after(token, outcome ?? null);
      emit({ kind: 'done', type, params: exactParams, meta: exactMeta, step, outcome });
      // No history records here yet (its dataset's history not started), or the recorder said why it recorded none.
      const unrecorded = step !== null ? null : token === null ? 'no-history' : (token.unrecorded ?? null);
      return { outcome: outcome ?? null, step, unrecorded };
    } catch (error) {
      // Retired meanwhile: the owners of its state may be withdrawn under its
      // recording, so whatever failed after is the page closing, not a failure.
      const reason = retired ?? error;
      emit({ kind: 'failed', type, params: exactParams, meta: exactMeta, error: reason });
      throw reason;
    } finally {
      inFlight.delete(entry);
      settle();
    }
  }

  /**
   * Stop the dispatches whose meta `match` names (every key given must
   * equal: `origin`, `agent`, `turn`): the person's Stop of an agent. Each is
   * aborted with `reason` (a cancellation, `utils/abort.js`) wherever it is:
   * its estimate, a question to the person, the gate (it never runs),
   * what it requires (the required action under way ends with it), its plan
   * or its long work (it ends at once, nothing changed), or
   * running (a read ends and a change is rolled back, but for one that
   * keeps what it did when stopped, `keepsWhenStopped`). Returns how many
   * were stopped.
   *
   * @param {{origin?: string, agent?: string, turn?: string}} match
   * @param {Error} reason
   */
  function stop(match, reason) {
    const keys = Object.keys(match ?? {});
    if (keys.length === 0) throw new TypeError('Stopping names whose work to stop (origin, agent or turn)');
    let stopped = 0;
    for (const work of [...running]) {
      if (work.controller.signal.aborted || !keys.every(key => work.meta[key] === match[key])) continue;
      work.controller.abort(reason);
      stopped += 1;
    }
    for (const work of [...ongoingWork]) {
      if (!keys.every(key => work.meta[key] === match[key])) continue;
      ongoingWork.delete(work);
      try {
        work.stop(reason);
      } catch (error) {
        console.error('[actions] stopping work an action left going failed', error);
      }
      stopped += 1;
    }
    return stopped;
  }

  /**
   * `ctx.ongoing(stop)` of an action of `meta`: register work that goes on
   * after the action answers; `stop(reason)` ends it when its turn is
   * stopped. Returns the release its owner calls once the work ends by
   * itself (stopped another way, finished), so a later Stop of that turn
   * reaches nothing.
   */
  function ongoingFor(meta) {
    return stopWork => {
      if (typeof stopWork !== 'function') throw new TypeError('Ongoing work is stopped by a function');
      const work = { meta, stop: stopWork };
      ongoingWork.add(work);
      return () => { ongoingWork.delete(work); };
    };
  }

  /**
   * Record a change its owner already made (a settings control, a camera
   * gesture). Call it synchronously from the owner's change event: a change
   * the history itself made while showing another step is not a step.
   * `outcome` is what a handler would have returned (the setting's label,
   * for one), so the step reads the same as a dispatched one. `after`, when
   * the change set off work that changes state too (an analysis's redraw,
   * its run after a delay), resolves once that work has settled: the step is
   * recorded then and holds all of it (`recorder.observed`), unless it
   * resolves `false` (the change never came to be). `person`: the
   * change is the person's own act by construction (a press, a drag, a
   * control's event that a restore never fires), never work an action set
   * off.
   */
  function recordObserved(type, params, meta = {}, outcome = null, { after = null, person = false } = {}) {
    const definition = catalog.check(type, params);
    const exactMeta = requireMeta(meta);
    if (recorder === null) return Promise.resolve(null);
    // A change made while an action on the same state runs (a camera the
    // cells read again put back) is that action's: its step holds it. A
    // person's own act never is (a window closed while its run ran would
    // be the run's, and the stopped run's rollback would open it again): it is
    // its own step, and a rollback of that action leaves what it changed.
    if (!person) {
      for (const entry of inFlight) {
        if (entry.applying && definition.touches.some(domain => entry.domains.has(domain))) return Promise.resolve(null);
      }
    }
    return recorder.observed({ definition, params: withDefaults(definition.params, params), meta: exactMeta, outcome, after, person })
      .then(step => {
        if (step !== null) emit({ kind: 'done', type, params, meta: exactMeta, step, outcome });
        return step;
      });
  }
  return Object.freeze({
    dispatch,
    recordObserved,
    stop,
    /**
     * @param {string} type
     * @param {(params: object, ctx: {signal: AbortSignal, meta: object, confirm: (detail: string|null) => Promise<void>,
     *   confirmDatasetWrite: (detail: string) => Promise<void>,
     *   confirmLink: (address: string) => Promise<void>,
     *   heavy: (estimate: {ms: number|null, bytes: number|null, what: string}|null) => Promise<void>,
     *   waitOnPerson: <T>(answer: Promise<T>) => Promise<T>,
     *   planned?: unknown, prepared?: unknown}) => unknown} handler
     *   `ctx.confirm`: for a `confirmAt: 'handler'` action, ask the person now
     *   (an agent's action only; refused: `ActionRefused` code `declined`);
     *   `ctx.confirmLink`: for an `opensLinks` action, ask before requesting
     *   an address the person has not seen in this tab (an agent's only);
     *   `ctx.heavy`: work found once it runs, asked as heavy work is (an
     *   agent's action only, unless its start was judged heavy already);
     *   `ctx.waitOnPerson`: every other wait on the person's answer (a dialog
     *   of the page's, the browser's file picker or permission prompt), so the
     *   dispatch waits for the person meanwhile, not for work (`idle`);
     *   `ctx.planned`, `ctx.prepared`: for an action that prepares, what its
     *   `plan` and its `prepare` answered
     * @param {{
     *   requires?: ((params: object, ctx: {signal: AbortSignal, meta: object}) => (Array<{type: string, params?: object}>|Promise<Array<{type: string, params?: object}>>))|null,
     *   plan?: ((params: object, ctx: object) => unknown)|null,
     *   prepare?: ((planned: unknown, ctx: {signal: AbortSignal, meta: object, heavy: Function,
     *     waitOnPerson: <T>(answer: Promise<T>) => Promise<T>}) => unknown)|null,
     * }} [stages] `requires`: the actions to apply first, in order, none when the state has what it
     *   needs (only for an action that records a step). `plan` and `prepare`: exactly for a
     *   definition with `prepares`. `plan` takes the handler's `ctx` and reads the state, changing
     *   nothing; what it answers is handed to `prepare` and the handler as it is, and its `reads`,
     *   when it has one, names the declared inputs it read (the step records those alone).
     *   `prepare` does the long work with no state held, and stops when its signal aborts; what it
     *   asks the person, or a read of it meets, waits through its `ctx.waitOnPerson`, the dispatch's
     *   (its reads claimed by itself from its turn; the handler's, the plan's and `requires`' are
     *   claimed by the dispatch, `asOwnCode`).
     */
    provide(type, handler, { requires = null, plan = null, prepare = null } = {}) {
      const definition = catalog.get(type);
      if (typeof handler !== 'function') throw new TypeError(`Action "${type}" handler must be a function`);
      for (const [name, stage] of Object.entries({ requires, plan, prepare })) {
        if (stage !== null && typeof stage !== 'function') throw new TypeError(`Action "${type}" ${name} must be a function`);
      }
      if (!definition.prepares && (plan !== null || prepare !== null)) {
        throw new TypeError(`Action "${type}" does not prepare its result (its definition has no prepares), so it has no plan or prepare`);
      }
      if (definition.prepares && (plan === null || prepare === null)) {
        throw new TypeError(`Action "${type}" prepares its result, so its implementation gives both plan and prepare`);
      }
      if (requires !== null && isSteplessEffect(definition.effect)) {
        throw new TypeError(`Action "${type}" records no step, so no action is required first (requires)`);
      }
      if (implementations.has(type)) throw new Error(`Action "${type}" already has an implementation`);
      const implementation = Object.freeze({ handler, requires, plan, prepare });
      implementations.set(type, implementation);
      return () => { if (implementations.get(type) === implementation) implementations.delete(type); };
    },
    provided: type => implementations.has(type),
    /**
     * The questions an action of `type` asks at its handler (`ctx.confirm`,
     * `ctx.confirmLink`), for its work that runs outside any dispatch of it
     * (a result made because a read asked for its values: `compute.make`'s
     * work as a session's): asked, or not, by the same rule as a dispatch
     * of `type` with `params` and `meta` (`confirmIfNeeded`), so who is
     * asked is decided by its origin alone. Each question is asked under the
     * signal of the work that asks it (`{signal}`, given with each: that
     * work stopped, the question ends), there being no dispatch whose signal
     * it could take. Each rejects with the refusal when declined.
     * @param {string} type
     * @param {object} params
     * @param {{origin?: string}} meta
     * @returns {{confirm: (detail: string|null, asking: {signal: AbortSignal}) => Promise<unknown>, confirmLink: (address: string, asking: {signal: AbortSignal}) => Promise<unknown>}}
     */
    askersOf(type, params, meta) {
      const definition = catalog.check(type, params);
      const exactMeta = requireMeta(meta);
      const exactParams = linksKept(definition, withDefaults(definition.params, params));
      // Its own work record: the person's answer is awaited by whoever awaits the question, no dispatch.
      const work = { definition, meta: exactMeta, controller: null, asking: 0, preparing: false, requiring: null, planned: null };
      const asked = asker => (question, asking) => {
        if (!isAbortSignal(asking?.signal)) {
          return Promise.reject(new TypeError('A question asked outside a dispatch is asked under the signal of the work that asks it ({signal})'));
        }
        return asker(definition, exactParams, exactMeta, asking.signal, work)(question);
      };
      return Object.freeze({ confirm: asked(askerFor), confirmLink: asked(linkAskerFor) });
    },
    /**
     * What an action of `type` would do, estimated by the owner of its
     * state from what this page measured (`{ms, bytes, what}`: the time it
     * would take, the bytes it would download, one short phrase; each null
     * when not known). An action whose implementation requires others
     * first, which its own estimate does not cover, names them
     * (`requires: [{type, params}]`, as its `requires` stage will): their
     * estimates are added to its own, since they run under its go-ahead.
     * The agent presence judges heavy work by it. An
     * estimator that throws `ActionRefused` refuses the action there, before
     * the person is asked about it (it checks what the implementation would
     * refuse: a squash of steps not the agent's own, a locked branch).
     * @param {string} type
     * @param {(params: object, ctx: {signal: AbortSignal|null, meta: object}) => (object|null|Promise<object|null>)} estimator
     */
    provideEstimate(type, estimator) {
      catalog.get(type);
      if (typeof estimator !== 'function') throw new TypeError(`Action "${type}" estimate must be a function`);
      if (estimators.has(type)) throw new Error(`Action "${type}" already has an estimate`);
      estimators.set(type, estimator);
      return () => { if (estimators.get(type) === estimator) estimators.delete(type); };
    },
    unprovided: () => catalog.list().map(d => d.type).filter(type => !implementations.has(type)),
    /**
     * Register how a gesture recorded only once it settles (a camera drag,
     * recorded at its settle) is ended now: `settle()` records its change at
     * once through `recordObserved`, so the history never moves before the
     * gesture is a step. Returns the remover.
     * @param {() => (void|Promise<void>)} settle
     */
    addSettler(settle) {
      if (typeof settle !== 'function') throw new TypeError('A settler is a function');
      settlers.add(settle);
      return () => settlers.delete(settle);
    },
    /** End every gesture still settling now (`addSettler`): what the history does before a move. */
    async settle() {
      for (const settle of [...settlers]) {
        try { await settle(); } catch (error) { console.error('[actions] a gesture could not be settled', error); }
      }
    },
    /** The changes running now, oldest first (what a move waits for: "Waiting for …"). */
    running: () => [...inFlight].map(entry => ({ type: entry.definition.type, title: entry.definition.title, applying: entry.applying })),
    /** The actions whose long work runs now, holding no state (their `prepare`), oldest first. */
    preparing: () => [...running].filter(work => work.preparing).map(work => ({ type: work.definition.type, title: work.definition.title })),
    /**
     * The history that records from now on (null: none). Work planned under
     * another recorder and not yet landed belongs to a dataset no longer
     * shown: it is stopped now (a cancellation of kind `closed`), not left to
     * run to an end that lands nothing.
     */
    setRecorder(next) {
      recorder = next;
      for (const work of [...running]) {
        if (work.planned !== null && work.planned.recorder !== next) cancel(work.controller, 'closed', 'The dataset this was started on is no longer the one shown.');
      }
    },
    /**
     * End the work planned and not yet landing (an action that prepares,
     * from its plan, or from the first action it required, until its
     * result begins to land): what it was planned in is gone. A history
     * replaced whole calls it (`history.js` `load`): a result planned in
     * the history before must not land as a step of the one loaded, on a
     * state it never read. A cancellation of kind `closed`, said by nobody.
     *
     * @param {string} words - what went away, as the cancellation says it
     */
    closePlanned(words) {
      for (const work of [...running]) {
        if (work.planned !== null) cancel(work.controller, 'closed', words);
      }
    },
    setConfirmer(next) { confirmer = next; },
    /** @param {() => (Promise<void>|void)} next */
    setGate(next) { gate = next; },
    /** @param {(event: object) => void} listener */
    subscribe: listener => listeners.add(listener),
    /**
     * The page's application retires (its teardown, before the owners of
     * the state are withdrawn): every dispatch under way is stopped with one
     * cancellation (kind `closed`), and ends with it wherever it is, its
     * recording included, so none records a step or puts state back into
     * owners withdrawn under it; every later dispatch is refused with it. A
     * cancellation is never said as a failure (`control-dispatch.js`).
     * Synchronous: the teardown runs its operations in order without
     * waiting. Final for the page.
     */
    retire() {
      if (retired !== null) return;
      retired = cancelled('closed', 'The page is closing.');
      for (const work of [...running]) cancel(work.controller, 'closed', 'The page is closing.');
      // Its owners are withdrawn with the page and end their own work.
      ongoingWork.clear();
    },
    /**
     * Resolves once every dispatch has ended, those made meanwhile included,
     * but for those waiting for the person's go-ahead: from the moment it is
     * made a dispatch is under way, so one waiting at the gate (behind a
     * history operation, a dataset's history starting) or for its estimate
     * is too. One waiting for the person's go-ahead (at its start, from its
     * implementation, for heavy work a dispatch it runs finds) is not, from
     * the moment it waits until the person answers: it waits for a person,
     * not for work. Nor is one whose implementation awaits an answer the
     * confirmer does not ask (`ctx.waitOnPerson`: a dialog of the page's, the
     * browser's file picker or permission prompt), while it awaits it. Nor
     * is one whose long work runs (`prepare`), or that waits for such a
     * required action: that work holds no state, and what awaits `idle` in the page (the history's `idle`, a step revealed)
     * would wait minutes for it; `whenPrepared` waits for it. Judged again
     * whenever a dispatch ends, or begins or stops waiting for the person or
     * preparing. What a control's caller waits for (a test, a host); never
     * awaited inside a dispatch, which would wait for itself (that waits for
     * `whenApplied`).
     */
    async idle() {
      while ([...running].some(busy)) {
        await new Promise(resolve => idleWaiters.add(resolve));
      }
    },
    /**
     * Resolves once no dispatch of an action that prepares, and none that
     * waits for an action it requires, is under way, those made meanwhile
     * included: every such result has landed or its action has ended. What
     * a test or a host waits for where `idle` passes long work.
     */
    async whenPrepared() {
      while ([...running].some(work => work.definition.prepares || work.requiring !== null)) {
        await new Promise(resolve => idleWaiters.add(resolve));
      }
    },
    /**
     * Resolves once no change is applying: the changes past the gate, those
     * started meanwhile included. What a history move and a saved file wait
     * for from inside their own turn, where a change waiting at the gate
     * waits for them.
     */
    async whenApplied() {
      while (inFlight.size > 0) await Promise.all([...inFlight].map(entry => entry.done));
    },
    catalog,
  });
}
