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
 *   `supersede` action, a choice, ends the unfinished one of its type first,
 *   when it is a newer choice of the person or of the same caller
 *   (`replaces`). One stopped or replaced while it waits its turn ends there;
 *   the one before it goes on.
 * - **What an action is asked for** (`provide(type, handler, {aim})`: the
 *   view a coloring is for). `aim(params)` answers it, `{id, name}`, read
 *   once, before anything is read or the person is asked: however long the
 *   action's data takes, it is applied to that (`ctx.aim`), not to what is in
 *   its place by then, and refused when it is gone. A choice for one replaces
 *   none for another, and one refused here, for a name that is not there,
 *   replaces nothing.
 * - **A notebook's or an agent's commands** act as if each had ended before
 *   the next began: one waits for the caller's own earlier ones that touch
 *   what it touches or reads, those still reading their data included
 *   (`earlierOfCaller`). The person's clicks pass a load: they see it wait.
 *   Long work (`prepares`) is not waited for: a name it has yet to make is
 *   refused with that said (`saysWhatComes`).
 * - **The view in focus** is the one an action finds once the views are set.
 *   A kept view takes the focus when it is made, which may take a while; from
 *   the press of Keep view on, what is asked for of the view in focus is of
 *   that one. So an action asked for after one that sets the views (a
 *   definition's `setsViews`: a view kept, split, removed, selected) begins
 *   once that is done (`viewsSetBefore`), and only then are its parameters
 *   read, when its caller gives them as a function (a control that names the
 *   view in focus), and what it is asked for (`aim`). One that names its view,
 *   or works on nothing a view holds, waits for none. The person's waits in
 *   its place among the changes (`standInLine`), so they apply in the order
 *   they were asked for, each a step, and an undo asked for after them takes
 *   back the last; while the views' own action waits for a load, all of them
 *   do, holding nothing. A view a notebook or an agent asks for counts once
 *   it is being made (`settingViews`): until then the person means the view
 *   they see.
 * - **What needs every cell** (a definition's `awaitsOpening`: a computation, an
 *   analysis, a file) waits, asked for by a notebook or an agent, until an
 *   opening under way has come to rest (`openedInFull`, `data/opening-rest.js`),
 *   before it is estimated or asked about: begun on the first view of a
 *   dataset that still grows, its result would be of a part of the cells and
 *   out of date at once. It holds nothing meanwhile. Subscribers hear it wait
 *   (`waiting`, with `opening`).
 * - **Required actions.** An implementation may say what must be done first
 *   (`provide(type, handler, {requires})`: `requires(params, ctx)` answers
 *   `[{type, params}]`, read from one state as a plan is). Each is dispatched
 *   in order as an action of its own, with its own step, for the same origin,
 *   agent and turn, under the go-ahead the outer action was given (it is not
 *   asked about again). Their meta and the outer action's name the chain
 *   they are one run of (`meta.chain`: `{id, of}`, `of` the outer action's
 *   type), which only this dispatcher sets. One that fails or is refused
 *   ends the outer action (`ActionRefused`, code `requirement-failed`); the
 *   required steps already recorded stay, each a valid step of its own, and
 *   so they do when the outer action itself fails or is stopped after them:
 *   what it ended with names them (`stepsMadeFirst`), so whoever asked can be
 *   told what is there. A cancellation passes as itself.
 * - **Genes by their common names** (`setNamer`, `genes-named.js`). A
 *   notebook's or an agent's action that names a gene the data call
 *   otherwise (`PD-1`) runs in its place with the data's names (`PDCD1`):
 *   asked about, run, recorded and replayed with those, its answer says what
 *   was understood (`said`), and so does its refusal, after its own words. The
 *   person's own controls name their genes as they are typed.
 * - **An action recorded as another** (a definition's `recordedAs`: a box
 *   drawn on a picture, recorded as the cells it holds). Its handler answers
 *   the parameters of the action it stands for, read in order with the
 *   actions on what that one touches; that action is then dispatched in its
 *   place with the same meta, asked about, ordered and recorded as itself,
 *   and its answer is the dispatch's. It asks nothing and records no step of
 *   its own.
 * - **Data read before its turn** (`provide(type, handler, {load})`: the
 *   values of a field or gene a coloring, a copy, a filter or a category
 *   edit works on). After its go-ahead, what it requires and the gate,
 *   `load(params, {signal, meta, waitOnPerson})` reads what the handler
 *   needs, outside every order: it holds no domain, so the person's other
 *   actions, every move of the history and `whenApplied` pass it while a
 *   gene is read (a minute on a slow link, for ever offline). `idle` waits
 *   for it: the action lands when its data is in. It records nothing: no
 *   reading is taken, and the step its landing records takes its inputs as
 *   they are then. The dispatch's `start` is told as it begins; a newer
 *   choice ends it (`replaces`). Then the action is applied as any other,
 *   its handler given what the load answered (`ctx.loaded`); it finds its
 *   data read, and reads it again in order only if it was let go meanwhile.
 *   The open cells do not change between the two, and a turn the history
 *   takes meanwhile has the load run again after it (`applyLoaded`). A refusal, a failure or
 *   a Stop while it loads ends it having changed nothing; a dataset or a
 *   history replaced meanwhile ends it as planned work.
 * - **An action that takes the state whole** (a definition's `awaitsLoads`:
 *   a session file, a saved state, a copy of the dataset, a kept view) holds
 *   what was last chosen, so it begins once the changes asked for before it
 *   have landed or ended, those still reading their data included
 *   (`landedBefore`). It holds nothing while it waits: every other action
 *   and every move of the history pass it. Subscribers hear what it waits
 *   for (`waiting`, then `waited`), with what stops it (`wait-cards.js`).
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
 *   `prepare(planned, {signal, meta, heavy, onEnd})` holds no domain, so the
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

import { ContractError } from '../../utils/errors.js';
import { ACTION_REFUSAL_CODES, CELL_VALUE_REFUSALS } from './refusal-codes.js';
import { VIEW } from './definitions/params.js';
import { withDefaults } from './schema.js';
import { MARKED_QUOTE, plainSentence } from './targets/names.js';
import { isSteplessEffect } from './catalog.js';
import { awaitWithSignal, cancel, cancelled, isAbortSignal, isCancellation, onAbort, throwIfAborted } from '../../utils/abort.js';
import { downloadBlob } from '../utils/download.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { claimDatasetReads, whileWaitingOnPerson } from '../../utils/person-wait.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { leaseOpenCells } from '../../data/open-cells-work.js';
import { openingAtRest } from '../../data/opening-rest.js';
import { keptLinkOf } from '../../data/sources/link-read-targets.js';
import { graphicsBack } from '../../rendering/graphics-return.js';

/** What work written elsewhere is asked about, by its origin, beside what it publishes: what it fetches (`confirmIfNeeded`). */
const WRITTEN_ELSEWHERE = Object.freeze({
  session: new Set(['unseen-link', 'large-download']),
  replay: new Set(['unseen-link']),
});

export const ACTION_ORIGINS = Object.freeze([
  'user', 'agent', 'host', 'session', 'replay', 'startup',
]);

/**
 * Whose sequence of commands a dispatch is part of: a notebook's, by its
 * language, or one agent's, by its connection. Null for the person and for
 * the page's own work (a session, the start, a replay): their dispatches are
 * no script, so none waits for the one before it to end.
 */
function callerOf(meta) {
  if (meta.origin === 'host') return `host ${meta.host}`;
  return meta.origin === 'agent' ? `agent ${meta.connection?.id ?? meta.agent}` : null;
}

/** Whether an action changes, by its definition, a domain the other changes, reads or takes as its context. */
function meets(one, other) {
  const needs = definition => [...definition.reads, ...definition.context];
  return one.touches.some(domain => other.touches.includes(domain) || needs(other).includes(domain))
    || other.touches.some(domain => needs(one).includes(domain));
}

/** Whether taking its turn an action may change which cells are open, under one that reads its data first. */
function changesCellsUnder(definition, loading) {
  return definition.touches.includes('cells') && definition.touches.some(domain => loading.touches.includes(domain));
}

/** The effects that never wait for the views to be set: a move of the history and another dataset replace them, a control ends work. */
const NOT_OF_A_VIEW = new Set(['history', 'dataset', 'control']);

/** An error a dispatch ended with → the steps its required actions had recorded by then (`stepsMadeFirst`). */
const MADE_FIRST = new WeakMap();

/**
 * The steps that stay of a dispatch that failed, was refused or was stopped:
 * those of the actions it required, recorded before it ended with `error`, in
 * order; none for any other error.
 *
 * @param {unknown} error
 * @returns {readonly {id: string, type: string}[]}
 */
export function stepsMadeFirst(error) {
  return (error instanceof Error ? MADE_FIRST.get(error) : undefined) ?? [];
}

/**
 * The refusal `error` with `also` said after its own words, all else as it is.
 *
 * @param {ActionRefused} error
 * @param {string} also - Whole sentences, the names in them marked
 */
function refusedSaying(error, also) {
  const { code, type, missing, marked, withheld } = error;
  const saying = words => `${words}${/[.!?]$/.test(words) ? '' : '.'} ${also}`;
  const refused = new ActionRefused(saying(marked), { code, type, missing, withheld: withheld === null ? null : saying(withheld), cause: error });
  const first = stepsMadeFirst(error);
  if (first.length > 0) MADE_FIRST.set(refused, first);
  return refused;
}

/** The notebook hosts an action of origin `host` comes from, by language (a step records it: `By.host`). */
export const ACTION_HOSTS = Object.freeze(['python', 'r']);

/**
 * An action that was not applied, with the reason a person or agent can act
 * on. The sentence marks the names it quotes as data (`targets/names.js`
 * `quoteName`): `marked` is what an agent reads, `message` what a person
 * reads (each marked name written `"name"`). `code` names the rule it was
 * refused by and `kind` the category of that rule, both from
 * `refusal-codes.js` (`ACTION_REFUSAL_CODES`): a reader acts on `kind`, a test
 * tells refusals apart by `code`. `missing`, when a name it was given resolves to nothing here (a target
 * resolver's refusal): `{kind: 'field'|'category'|'gene', name, field}`
 * (`field`: the field a category was looked for in, else null), what a
 * replay's report keeps so "Use instead" can offer a name in its place.
 * `withheld`: the sentence for a reader who is sent names and summaries only
 * (names marked), where `message` says a value that is one cell's own (a rule
 * of `CELL_VALUE_REFUSALS`); null where it says none.
 */
export class ActionRefused extends Error {
  /**
   * @param {string} message - The sentence, the names it quotes marked
   * @param {{code: string, type?: string|null, missing?: {kind: string, name: string, field: string|null}|null, withheld?: string|null, cause?: unknown}} options -
   *   `code`: a key of `ACTION_REFUSAL_CODES`; `type`: the action refused; `cause`: what refused it, whose own
   *   `code` names the finer rule (a control's value check, a kernel's rule)
   */
  constructor(message, options) {
    const { code, type = null, missing = null, withheld = null, cause } = options ?? {};
    if (!Object.hasOwn(ACTION_REFUSAL_CODES, code)) {
      throw new ContractError('action-refusal-code', `An action's refusal names its rule by a code of ACTION_REFUSAL_CODES, not ${JSON.stringify(code)}`);
    }
    if (withheld !== null && !CELL_VALUE_REFUSALS.has(code)) {
      throw new ContractError('action-refusal-withheld', `A refusal that says a cell's own value is of a rule of CELL_VALUE_REFUSALS, not ${JSON.stringify(code)}`);
    }
    super(plainSentence(message), cause === undefined ? undefined : { cause });
    this.name = 'ActionRefused';
    this.marked = String(message);
    this.code = code;
    this.kind = ACTION_REFUSAL_CODES[code];
    this.type = type;
    this.missing = missing;
    this.withheld = withheld;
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
    throw new ContractError('dispatch-agent-connection', `An agent's connection names its id and kind (${AGENT_CONNECTION_KINDS.join(', ')})`);
  }
  for (const key of ['client', 'host']) {
    const value = connection[key] ?? null;
    if (value !== null && typeof value !== 'string') throw new ContractError('dispatch-agent-connection-field', `An agent's connection ${key} is text or null`);
  }
  if (connection.known !== undefined && typeof connection.known !== 'boolean') throw new ContractError('dispatch-agent-connection-known', 'An agent\'s connection known is true or false');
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
    throw new ContractError('dispatch-origin', `Action origin must be one of ${ACTION_ORIGINS.join(', ')}`);
  }
  const agent = meta?.agent ?? null;
  if (origin === 'agent' && (typeof agent !== 'string' || agent.length === 0)) {
    throw new ContractError('dispatch-agent-name', 'An agent action names its agent (Claude, ChatGPT, …)');
  }
  const host = meta?.host ?? null;
  // Checked here, before anything runs: the history records it (`By.host`), and refuses a step without one.
  if (origin === 'host' && !ACTION_HOSTS.includes(host)) {
    throw new ContractError('dispatch-host-language', `A host action names its language: one of ${ACTION_HOSTS.join(', ')}`);
  }
  const turn = meta?.turn ?? null;
  if (turn !== null && (typeof turn !== 'string' || turn.length === 0)) throw new ContractError('dispatch-turn', 'A turn is named by a non-empty text');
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
    // Takes the files it writes, for the host that asked for them (`viewer-host/command-handler.js`); null: they are
    // the browser's downloads, as a person's.
    saveFile: origin === 'host' && typeof meta?.saveFile === 'function' ? meta.saveFile : null,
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
  if (typeof value !== 'string' || value.length === 0) throw new ContractError('dispatch-text', `A dispatch's ${label} is a non-empty text or null`);
  return value;
}

/**
 * @param {{catalog: ReturnType<typeof import('./catalog.js').createActionCatalog>,
 *   download?: (blob: Blob, name: string) => void}} options - `download`: where a file goes that no host asked for
 */
export function createActionDispatcher({ catalog, download = downloadBlob }) {
  /** type → its implementation (`provide`): {handler, requires, load, aim, plan, prepare}, all but the first null when not given. */
  const implementations = new Map();
  /** Actions whose code the page loads later (`provideLater`): `{of, arrives}` each. */
  const later = [];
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
   * its record (`workOf`); what `stop` reaches and `idle` waits for.
   * `caller`: whose sequence of commands it is part of (`callerOf`), or null;
   * `number` its place among them all and `follows` that of its caller's
   * command before it (0 for none). `within`: the dispatch it is a part of
   * (the action that requires it, or the one recorded as it), or null.
   * `loads`: it reads its data before its turn. `aim`: what it is asked
   * for (`aimOf`), or null. `begun`: it passed the gate
   * and what it waits for there (`itsTurn`), to load or to be applied: from
   * then until it ends a newer choice of its type may replace it
   * (`replaces`). `holding`: it takes the state whole and waits for changes
   * to land (`landedBefore`). `opening`: it waits for an opening under way
   * to come to rest (`openedInFull`). `asking`: how many of the
   * person's answers it waits for now (asked at its start, by its
   * implementation, or about heavy work an internal dispatch it runs finds:
   * `askConfirmer`; or a question of the page's own or the browser's its
   * implementation awaits: `ctx.waitOnPerson`). `preparing`: its long work
   * runs now, holding no state. `requiring`: the dispatch it waits for now
   * that is a part of it (`within`), or null. `planned`: for an action that prepares, from its plan
   * until it lands, the recorder that took its reading (`{recorder}`); for
   * one that loads first, from its load until it is applied, the recorder
   * installed then; else null. `madeFirst`: the steps its required actions
   * recorded so far. `behindViews`: it waits for the views to be set, or in
   * its place behind that (`afterViewsSet`). `place`: its place among the
   * changes in flight (`standInLine`), taken early behind the views or as it
   * is applied, until it leaves it (`leaveLine`); else null.
   */
  const running = new Set();
  /** How many commands of notebooks and agents were dispatched, and the number of each caller's last one. */
  let commands = 0;
  const lastCommand = new Map();
  function workOf(definition, params, meta, { controller = null, loads = false, within = null } = {}) {
    return {
      definition, params, meta, controller, loads, within,
      caller: callerOf(meta), number: 0, follows: 0, aim: null, begun: false, holding: false, opening: false,
      asking: 0, preparing: false, requiring: null, planned: null, madeFirst: [], behindViews: false, place: null,
    };
  }
  /** How many chains of required actions this dispatcher has named (`meta.chain.id`). */
  let chains = 0;
  /** Wakes each `idle`, `whenPrepared`, `whenLanded` and `landedBefore` waiting now: a dispatch ended, the person was asked or answered, long work began or ended. */
  const idleWaiters = new Set();
  /**
   * Whether a dispatch is under way with work that holds or may hold state:
   * not one waiting for the person, nor one whose long work runs
   * (`preparing`), nor one waiting for an opening to come to rest
   * (`opening`), nor one waiting for a part of it that is in either
   * (`idle`).
   */
  function busy(work) {
    if (work.asking > 0 || work.preparing || work.opening) return false;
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
      if (typeof answer?.then !== 'function') return Promise.reject(new ContractError('action-wait-promise', 'What a handler waits on the person for is a promise'));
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
  /** Names the genes of a notebook's or an agent's action as the data do (`setNamer`). */
  let namer = null;
  /** type → the owner's estimate of an action's work (`provideEstimate`). */
  const estimators = new Map();
  /** Refuses text that names no view, saying the views open (`provideViewNames`); null while there are none. */
  let refuseViewName = null;
  /** Resolves when a new action may start (the history holds it during a jump): one promise for each turn the history takes. */
  let gate = () => undefined;
  /** The last turn of the history seen to end: while `gate()` still answers it, the history holds none. */
  let turnEnded = null;
  /** The turn the history holds or was asked for now, or null: an action may start. */
  function heldTurn() {
    const turn = gate() ?? null;
    return turn === turnEnded ? null : turn;
  }
  /** Wait until the history holds no turn, one asked for meanwhile included. */
  async function behindGate(signal) {
    for (let turn = heldTurn(); turn !== null; turn = heldTurn()) {
      await awaitWithSignal(turn, signal);
      turnEnded = turn;
    }
  }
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
   * Take a place among the changes in flight over `domains`: behind those
   * there that hold one of them (`waits`), before every later one, until
   * `leave`. What a move of the history waits for (`whenApplied`).
   */
  function standInLine({ definition, controller }, domains) {
    const waits = overlapping(domains);
    const { promise: done, resolve: settle } = promiseWithResolvers();
    const entry = { definition, domains, controller, applying: false, done };
    inFlight.add(entry);
    return {
      entry,
      waits,
      leave() {
        inFlight.delete(entry);
        settle();
      },
    };
  }

  /** Leave the place `work` has in line, if any: it has ended, or goes on holding nothing. */
  function leaveLine(work) {
    work.place?.leave();
    work.place = null;
    if (!work.behindViews) return;
    work.behindViews = false;
    runningChanged();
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
    // seen in this tab, a download) and what it publishes. Steps replayed may
    // be somebody else's too: an address one names that was not seen in this
    // tab is asked about. Any other origin that is not a click in the page (a
    // notebook or the start, which never publish) is asked before it publishes.
    if (meta.origin !== 'agent' && confirm !== 'publishes' && !WRITTEN_ELSEWHERE[meta.origin]?.has(confirm)) return null;
    if (confirmer === null) {
      if (confirm === null) return null;
      throw new ActionRefused(
        `${definition.title} needs the person's go-ahead, and this page cannot ask for it.`,
        { code: 'needs-confirmation', type: definition.type },
      );
    }
    const estimate = atHandler ? null : await estimateOf(definition, params, signal, meta);
    // Whoever waits on the agent's call (the relay, the chat bar) hears when
    // the person is asked, and when they answered.
    const yes = await askConfirmer([work], { definition, params, meta, signal, estimate, confirm, detail, stage: atHandler ? 'handler' : 'start' });
    if (yes !== true) {
      throw new ActionRefused(`The person declined, so this was not done: ${definition.title} (${definition.describe(params, null, MARKED_QUOTE)}).`, {
        code: 'action-declined', type: definition.type,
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
        throw new ContractError('dispatch-heavy-estimate', 'Heavy work found by a handler is an estimate {ms, bytes, what, doing?}');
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
          code: 'action-declined', type: definition.type,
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
        return Promise.reject(new ContractError('action-confirm-undeclared', `"${definition.type}" asks the person only as its definition says (confirm, confirmAt: 'handler')`));
      }
      if (detail !== null && (typeof detail !== 'string' || detail.length === 0)) {
        return Promise.reject(new ContractError('action-confirm-subject', 'What a confirmation is about is one sentence, or null'));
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
        return Promise.reject(new ContractError('action-writes-undeclared', `"${definition.type}" writes no file it asks about at its handler (confirm 'writes-file', confirmAt: 'handler')`));
      }
      if (typeof detail !== 'string' || detail.length === 0) {
        return Promise.reject(new ContractError('action-write-sentence', 'What a write into the dataset does is one sentence'));
      }
      return confirmIfNeeded(definition, params, meta, { signal, work, atHandler: true, detail, kind: 'writes-dataset' });
    };
  }

  /**
   * The `ctx.confirmReplacing(detail, takeBack)` a handler of an action that replaces
   * the dataset shown (`effect: 'dataset'`) asks with when the work on it is
   * not kept in this browser (`app/unkept-work-guard.js`): of the kind
   * `replaces-unkept`, with what would be lost in the sentence the card
   * shows. Only an agent is asked; any other origin is the person's own
   * choice, asked in the page. Rejects with the refusal when declined, and
   * once `takeBack` takes the question back.
   */
  function replaceAskerFor(definition, params, meta, signal, work) {
    return (detail, takeBack) => {
      if (definition.effect !== 'dataset') {
        return Promise.reject(new ContractError('action-dataset-effect-undeclared', `"${definition.type}" does not replace the dataset shown (effect 'dataset')`));
      }
      if (typeof detail !== 'string' || detail.length === 0) {
        return Promise.reject(new ContractError('action-lost-sentence', 'What would be lost is one sentence'));
      }
      return confirmIfNeeded(definition, params, meta, { signal: AbortSignal.any([signal, takeBack]), work, atHandler: true, detail, kind: 'replaces-unkept' });
    };
  }

  /**
   * The `ctx.confirmLink(address)` a handler of an `opensLinks` action asks
   * with before it requests an address the person has not seen in this tab
   * (the handler tells: `ui/modules/seen-addresses.js`): of the kind
   * `unseen-link`, with the address, marked as data, in the sentence the
   * card shows and the waiting agent reads. An agent is asked, and what may
   * be written elsewhere (`confirmIfNeeded`: a session's work, a replayed
   * step); a notebook acts for the person. Rejects with the refusal when
   * declined.
   */
  function linkAskerFor(definition, params, meta, signal, work) {
    return address => {
      if (definition.opensLinks !== true) {
        return Promise.reject(new ContractError('action-links-undeclared', `"${definition.type}" fetches no address its parameters name (opensLinks)`));
      }
      if (typeof address !== 'string' || address.length === 0) {
        return Promise.reject(new ContractError('action-address-text', 'The address asked about is its text'));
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
   * @param {object|(() => object)} params - Its parameters; as a function for one of the view in focus that names it: read
   *   now, and again once the views are set when they are being set now (`afterViewsSet`)
   * @param {{origin?: string, agent?: string, model?: string, conversation?: string, message?: string, host?: string,
   *   turn?: string, turnLabel?: string, signal?: AbortSignal}} [meta]
   * @returns {Promise<{outcome: unknown, step: object|null, unrecorded: string|null, said?: string[]}>} `said`: what was
   *   understood of the names a notebook or an agent gave (`setNamer`), a sentence each, its names marked (`quoteName`); `unrecorded`:
   *   why a change made no step (a key of `data/viewer-protocol.js` `VIEWER_ACTION_UNRECORDED`, the closed set a host hears and
   *   `agent/bridge/mcp-content.js` `UNRECORDED_NOTES` tells an agent), null when it made one or is no change (a read, a
   *   move of the history, a dataset opened, an act outside the state)
   */
  function dispatch(type, params = {}, meta = {}) {
    return run(type, params, meta);
  }

  /** The refusal of an action this page has no implementation of. */
  const notProvided = ({ type, title }) => new ActionRefused(`"${title}" is not available on this page yet.`, { code: 'action-not-provided', type });

  /**
   * One dispatch: a caller's (`within` null), or a part of the dispatch
   * `within`, which waits for it and whose end ends it: the action that one
   * is recorded as, or, with `chained`, one it requires (`requireFirst`:
   * `{record, heavy}`, the chain it is one run of and the outer action's
   * `ctx.heavy`).
   */
  async function run(type, params, meta, { within = null, chained = null } = {}) {
    if (retired !== null) throw retired;
    const ofFocus = typeof params === 'function';
    const readParams = () => {
      const given = ofFocus ? params() : params;
      // A step applied again, by the history or by a person's Run again (`ofStep`), brings what it alone holds (`schema.js` `x-step`).
      const checked = catalog.check(type, given, {
        ofStep: meta?.internal === true || meta?.ofStep === true,
        refused: ({ pattern, value }) => { if (pattern === VIEW.pattern) refuseViewName?.(value); },
      });
      return linksKept(checked, withDefaults(checked.params, given));
    };
    let exactParams = readParams();
    const definition = catalog.get(type);
    const exactMeta = requireMeta(meta, chained);
    let implementation = implementations.get(type) ?? null;
    const arrival = implementation === null ? later.find(({ of }) => of(type)) ?? null : null;
    if (implementation === null && arrival === null) throw notProvided(definition);
    // Its work, from now on: `stop` (the person's Stop of an agent) reaches
    // it while its estimate is made, while the person is asked and while it
    // waits at the gate, as while it runs; so does its caller's signal.
    const controller = new AbortController();
    const { signal } = controller;
    const work = workOf(definition, exactParams, exactMeta, { controller, loads: implementation !== null && implementation.load !== null, within });
    running.add(work);
    if (within !== null) {
      within.requiring = work;
    } else if (work.caller !== null) {
      work.number = ++commands;
      work.follows = lastCommand.get(work.caller) ?? 0;
      lastCommand.set(work.caller, work.number);
    }
    const unlinks = [exactMeta.signal, within?.controller.signal ?? null].map(outer => onAbort(outer, () => controller.abort(outer.reason)));
    try {
      if (arrival !== null) {
        await awaitWithSignal(Promise.resolve(arrival.arrives()), signal);
        implementation = implementations.get(type) ?? null;
        // Its code could not load.
        if (implementation === null) throw notProvided(definition);
        work.loads = implementation.load !== null;
      }
      // A notebook's or an agent's command finds what its earlier ones did, its estimate and its question too.
      if (work.caller !== null && within === null) await letEnd(work, () => earlierOfCaller(work), { quiet: true });
      // With no view being set it is asked for in this same turn of the page.
      if (viewsSetBefore(work, ofFocus).length > 0) {
        await afterViewsSet(work, ofFocus);
        exactParams = readParams();
        work.params = exactParams;
      }
      if (work.caller !== null && within === null && definition.awaitsOpening(exactParams)) await openedInFull(work);
      if (work.caller !== null && within === null && namer !== null) {
        // Named as the data name them, its genes are what is asked about, run and recorded.
        const named = await awaitWithSignal(namer(definition, exactParams, { signal }), signal);
        if (named !== null) {
          try {
            return { ...await run(type, named.params, meta, { within: work, chained }), said: named.said };
          } catch (error) {
            throw error instanceof ActionRefused && !signal.aborted ? refusedSaying(error, named.said.join(' ')) : error;
          }
        }
      }
      const confirm = askerFor(definition, exactParams, exactMeta, signal, work);
      const confirmLink = linkAskerFor(definition, exactParams, exactMeta, signal, work);
      const confirmReplacing = replaceAskerFor(definition, exactParams, exactMeta, signal, work);
      const confirmDatasetWrite = datasetWriteAskerFor(definition, exactParams, exactMeta, signal, work);
      let started = null;
      const heavy = heavyAskerFor(definition, exactParams, exactMeta, signal, () => started, work);
      const ctx = {
        signal, meta: exactMeta, confirm, confirmLink, confirmReplacing, confirmDatasetWrite, heavy, waitOnPerson: personWaitFor(work), ongoing: ongoingFor(exactMeta),
        aim: null,
        // The one way an action hands a file over: to the host that asked for it (`requireMeta`), else to the browser.
        // Ended by then, wherever its work stood, it hands over none.
        saveFile: (blob, name) => {
          throwIfAborted(signal);
          (exactMeta.saveFile ?? download)(blob, name);
        },
      };
      if (implementation.aim !== null) {
        work.aim = implementation.aim(exactParams);
        ctx.aim = work.aim;
      }
      // What it names resolved, the action it is recorded as runs in its place, asked about as itself.
      if (definition.recordedAs !== null) {
        const resolved = await ordered(work, () => asOwnCode(ctx.waitOnPerson, () => implementation.handler(exactParams, ctx)));
        return await run(definition.recordedAs, resolved, meta, { within: work, chained });
      }
      // An action another one requires runs under that one's go-ahead, which was asked with the whole run's estimate.
      if (chained === null) started = await awaitWithSignal(confirmIfNeeded(definition, exactParams, exactMeta, { signal, work }), signal);
      // A step the history applies again finds the state it applies to; a required action runs in its outer action's place.
      if (definition.awaitsLoads && !exactMeta.internal && chained === null) await landedBefore(work);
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
      if (implementation.requires !== null) await requireFirst(work, implementation, heavy);
      if (definition.prepares) return await applyPrepared(work, implementation, ctx);
      if (work.loads) return await applyLoaded(work, implementation, ctx);
      await itsTurn(work);
      return await apply(work, implementation.handler, ctx);
    } catch (thrown) {
      const error = saysWhatComes(work, thrown);
      if (work.madeFirst.length > 0 && error instanceof Error) MADE_FIRST.set(error, Object.freeze([...work.madeFirst]));
      throw error;
    } finally {
      for (const unlink of unlinks) unlink();
      if (within !== null && within.requiring === work) within.requiring = null;
      leaveLine(work);
      running.delete(work);
      runningChanged();
    }
  }

  /**
   * What refused `work`, saying too that long work its caller asked for
   * before is still under way, when a name was not there (`missing`): no
   * command waits for long work, and it may be what makes the name
   * (`compute_leiden(); color_by("leiden")` in one cell).
   */
  function saysWhatComes(work, error) {
    if (!(error instanceof ActionRefused) || error.missing === null || work.caller === null || work.within !== null) return error;
    const coming = [];
    for (const other of running) {
      if (other === work) break;
      if (other.caller === work.caller && other.within === null && other.definition.prepares) coming.push(other.definition.title);
    }
    if (coming.length === 0) return error;
    return refusedSaying(error, `${coming.join(', ')} ${coming.length === 1 ? 'is' : 'are'} still under way, and may make it: collect the result first.`);
  }

  /**
   * The changes still to land that what takes the state whole waits for:
   * every one under way (`busy`) when `work` is null (a caller outside any
   * dispatch) or the person's and records no step (a save); those asked for
   * before it when it is a change itself (a kept view: two that waited for
   * each other would never end) or a command of a notebook or an agent (what
   * it asks for after a save is not in it).
   */
  function toLand(work) {
    const asOfNow = work !== null && (work.caller !== null || !isSteplessEffect(work.definition.effect));
    const out = [];
    for (const other of running) {
      if (other === work) {
        if (asOfNow) break;
        continue;
      }
      if (other.within === null && !isSteplessEffect(other.definition.effect) && busy(other)) out.push(other);
    }
    return out;
  }

  /**
   * What a command of a notebook or an agent lets end before it begins: each
   * earlier one of the same caller still under way (`busy`) that changes what
   * this one changes, reads or takes as its context (any change, for one that
   * declares nothing of the state: a read, a move of the history, a file
   * written), and one that waits to take the state whole. So a script does
   * what its lines say, however long the data of one takes to read: a color
   * range set after a coloring is that coloring's. An earlier choice this one
   * replaces is not waited for (`replaces`). A control (a stop, a cancel)
   * waits for nothing: what it ends may be what it would wait for.
   */
  function earlierOfCaller(work) {
    const { definition } = work;
    if (definition.effect === 'control') return [];
    const out = [];
    for (const other of running) {
      if (other === work) break;
      if (other.caller !== work.caller || other.within !== null || replaces(work, other)) continue;
      const changes = !isSteplessEffect(other.definition.effect) && (busy(other) || other.opening)
        && (isSteplessEffect(definition.effect) || meets(other.definition, definition));
      if (changes || other.holding) out.push(other);
    }
    return out;
  }

  /**
   * Whether `work` is setting the views (`setsViews`): one of the person's
   * from their press on, one of a notebook or an agent once it is in line
   * (while it still waits, the person sees, and means, the view shown). One
   * that waits for the person's go-ahead has set nothing and may never
   * (`busy`). The history's own set them inside its turn, where nothing else
   * is.
   */
  function settingViews(work) {
    return work.definition.setsViews && work.within === null && !work.meta.internal && (work.caller === null || work.place !== null) && busy(work);
  }

  /**
   * The actions setting the views (`settingViews`) `work` begins after: those
   * asked for before it, when it is of the view in focus (`ofFocus`: its
   * caller reads its parameters from it), sets the views itself, or changes,
   * reads or takes as its context what a view holds and names no view.
   */
  function viewsSetBefore(work, ofFocus) {
    const { definition, params, meta, within } = work;
    if (within !== null || meta.internal || NOT_OF_A_VIEW.has(definition.effect)) return [];
    const out = [];
    for (const other of running) {
      if (other === work) break;
      if (!settingViews(other)) continue;
      if (ofFocus || definition.setsViews || (params.view === undefined && meets(other.definition, definition))) out.push(other);
    }
    return out;
  }

  /**
   * Wait until the views are set as asked for before `work` (`viewsSetBefore`).
   *
   * The person's change waits in its place in line (`standInLine`) as soon as
   * those have theirs, and keeps it until it is applied, or begins to load or
   * to prepare: what they ask for next comes after it, and an undo asked for
   * meanwhile takes it back, not the view it was for. While one of those
   * waits for a load it has no place, and this one takes none: a move of the
   * history passes both. Any other (a command of a notebook or an agent,
   * which may wait for its go-ahead next; one that takes the state whole, or
   * records no step) takes no place, and begins once they have ended.
   */
  async function afterViewsSet(work, ofFocus) {
    const { definition, controller: { signal } } = work;
    const stands = work.caller === null && !isSteplessEffect(definition.effect) && !definition.awaitsLoads;
    work.behindViews = true;
    await letEnd(work, () => viewsSetBefore(work, ofFocus).filter(other => !stands || other.place === null), { quiet: work.caller !== null });
    if (stands) {
      // The history's turn first, if it has one: what it shows is what this one is for.
      while (heldTurn() !== null) {
        await behindGate(signal);
        await letEnd(work, () => viewsSetBefore(work, ofFocus).filter(other => other.place === null));
      }
      // Behind each other too, whatever they touch: their steps are in the order they were asked for.
      const ahead = [...running].filter(other => other !== work && other.place !== null && (other.behindViews || other.definition.setsViews)).map(other => other.place.entry.done);
      work.place = standInLine(work, new Set([...definition.touches, ...definition.reads.filter(input => input !== 'history')]));
      await awaitWithSignal(Promise.all([...work.place.waits, ...ahead]), signal);
    } else {
      work.behindViews = false;
    }
    throwIfAborted(signal);
  }

  /**
   * What an action past the gate lets end before it loads or is applied:
   * - for a notebook's or an agent's choice (a `supersede` type), one of its
   *   type still loading that it does not replace (`replaces`): the person's,
   *   or another caller's. The page has one choice under way at a time;
   * - for an action that changes which cells are open, every one that reads
   *   its data first and has not landed (`changesCellsUnder`), and the other
   *   way round: data read for the cells open is landed on them.
   */
  function begunBefore(work) {
    const { definition } = work;
    return [...running].filter(other => other !== work && other.begun && !replaces(work, other) && (
      (other.loads && definition.supersede && other.definition.type === definition.type)
      || (other.loads && changesCellsUnder(definition, other.definition))
      || (work.loads && changesCellsUnder(other.definition, definition))
    ));
  }

  /**
   * Wait until `waitsOf()` answers no dispatch: each lands, or ends (refused,
   * failed, stopped) and leaves what is shown. The wait may be long (a gene
   * read offline, until the connection is back), so it is told: `waiting`
   * with the labels of what `work` waits for, again when they change, and
   * `stop`, which ends the action having done nothing; then `waited`.
   * `quiet`: a command behind its caller's own earlier ones, which the caller
   * knows of and the person sees each by its own card.
   */
  async function letEnd(work, waitsOf, { quiet = false } = {}) {
    const { definition, params, meta, controller } = work;
    const { type } = definition;
    let told = null;
    try {
      for (let waits = waitsOf(); waits.length > 0; waits = waitsOf()) {
        const labels = waits.map(other => other.definition.describe(other.params, null));
        if (JSON.stringify(labels) !== told) {
          told = JSON.stringify(labels);
          emit({ kind: 'waiting', type, params, meta, labels, quiet, stop: () => cancel(controller, 'user', `${definition.title} was canceled.`) });
        }
        await awaitWithSignal(new Promise(resolve => idleWaiters.add(resolve)), controller.signal);
      }
    } finally {
      if (told !== null) emit({ kind: 'waited', type, params, meta });
    }
  }

  /**
   * Wait until no opening is under way: its first view is drawn and the cells
   * asked for are all read (`data/opening-rest.js`). Told as every wait is
   * (`waiting`, `waited`), quiet, since the page shows the opening itself.
   */
  async function openedInFull(work) {
    const { definition, params, meta, controller } = work;
    const { type } = definition;
    const stop = () => cancel(controller, 'user', `${definition.title} was canceled.`);
    try {
      await openingAtRest(controller.signal, words => {
        work.opening = true;
        emit({ kind: 'waiting', type, params, meta, labels: [words], quiet: true, opening: true, stop });
        runningChanged();
      });
    } finally {
      if (work.opening) {
        work.opening = false;
        emit({ kind: 'waited', type, params, meta });
        runningChanged();
      }
    }
  }

  /** Wait until what `work` takes whole holds every change asked for (`toLand`). */
  async function landedBefore(work) {
    work.holding = true;
    try {
      await letEnd(work, () => toLand(work));
    } finally {
      work.holding = false;
    }
  }

  /**
   * Wait for a change's turn to load or to be applied: the history holds no
   * turn, and nothing of `begunBefore` is under way. In the same turn as it
   * sees both it has begun (`work.begun`), and ends the older choices it
   * replaces. An internal dispatch runs inside the history's own turn, which
   * waited for the changes in flight and which nothing else enters.
   *
   * It begins with the plot's graphics here (`rendering/graphics-return.js`),
   * and is refused once they are known not to come back. It waits before it
   * is in flight: the session captured at the loss waits for what is
   * (`whenApplied`).
   */
  async function itsTurn(work) {
    const { signal } = work.controller;
    if (!work.meta.internal) {
      // In its place already, it was asked for before the turn the history waits for (`afterViewsSet`).
      if (work.place === null) await behindGate(signal);
      for (let back = graphicsBack(); back !== null || begunBefore(work).length > 0; back = graphicsBack()) {
        leaveLine(work);
        if (back !== null) await awaitWithSignal(back, signal);
        await letEnd(work, () => begunBefore(work));
        await behindGate(signal);
      }
    }
    throwIfAborted(signal);
    work.begun = true;
    for (const other of running) {
      if (other.begun && replaces(work, other)) other.controller.abort(new ActionRefused('A newer choice replaced it.', { code: 'action-superseded', type: other.definition.type }));
    }
  }

  /**
   * What `work` is asked for (`aim`): as it was read when its dispatch had its
   * turn among its caller's commands, else as the page stands now. Null for a
   * type that has none, and for one that names nothing shown yet (an earlier
   * command of its caller may be what makes it).
   */
  function aimOf(work) {
    const aim = implementations.get(work.definition.type)?.aim ?? null;
    if (work.aim !== null || aim === null) return work.aim;
    try {
      return aim(work.params);
    } catch (error) {
      if (error instanceof ActionRefused) return null;
      throw error;
    }
  }

  /**
   * Whether `work`, a choice (`supersede`), ends the unfinished `other` of its
   * type (`ActionRefused`, kind `superseded`). The person's newest choice ends
   * an older one, whoever asked for it, as the page's own does. A notebook's
   * or an agent's ends only its own, and only when no other command of it
   * stands between the two: that command was asked for on the older choice (a
   * view kept with it). One asked for something else (`aimOf`: another view)
   * ends nothing, but for the person's choice of a type that loads: the page
   * reads one at a time, and the person never waits for the one before. The
   * history's own (`internal`) end nothing: it applies recorded steps again
   * while the person's choice is under way.
   */
  function replaces(work, other) {
    if (!work.definition.supersede || other === work || other.definition.type !== work.definition.type || work.meta.internal) return false;
    if (work.caller === null && work.loads) return true;
    if (work.caller !== null && (other.caller !== work.caller || other.number !== work.follows)) return false;
    return aimOf(work)?.id === aimOf(other)?.id;
  }

  /**
   * Run `task` in order with the actions on the domains `work`'s action reads
   * or touches, behind the gate (an internal dispatch runs inside the
   * history's own operation, which holds it): what an action reads of the
   * state before its long work, taken from one state. A move of the history
   * waits for it as for any action in flight, and it for a move. `announce`
   * is called once it is in flight.
   */
  async function ordered(work, task, announce = null) {
    const { definition, meta, controller } = work;
    const { signal } = controller;
    if (work.place === null && !meta.internal) await behindGate(signal);
    throwIfAborted(signal);
    work.place ??= standInLine(work, new Set([...definition.touches, ...definition.reads.filter(input => input !== 'history')]));
    try {
      announce?.();
      // Stopped while it waits its turn, it ends there: it has read and changed nothing.
      await awaitWithSignal(Promise.all(work.place.waits), signal);
      throwIfAborted(signal);
      const result = await task();
      // Stopped while it read, by a task that went on to its end: it ends as its cancellation all the same.
      throwIfAborted(signal);
      return result;
    } finally {
      leaveLine(work);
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
  async function requireFirst(work, implementation, heavy) {
    const { definition, params: exactParams, meta: exactMeta } = work;
    const { signal } = work.controller;
    const needed = await ordered(work, () => asOwnCode(personWaitFor(work), () => implementation.requires(exactParams, { signal, meta: exactMeta })));
    if (!Array.isArray(needed)) throw new ContractError('action-requires-list', `What "${definition.type}" requires is a list of actions, each {type, params}`);
    if (needed.length === 0) return;
    const requirements = needed.map(each => {
      if (each === null || typeof each !== 'object' || typeof each.type !== 'string' || !catalog.has(each.type)) {
        throw new ContractError('action-requires-unknown', `"${definition.type}" requires ${JSON.stringify(each?.type ?? each)}, which is no action`);
      }
      const required = catalog.get(each.type);
      if (isSteplessEffect(required.effect) || required.confirm !== null) {
        throw new ContractError('action-requires-undoable', `"${definition.type}" requires "${required.type}", which is not a change the history can undo: a required action records a step and asks about nothing`);
      }
      return { required, params: each.params ?? {} };
    });
    // A step applied again in place (a deleted step's dependant) is written into its own record:
    // an action it would need first has no place before it, so it no longer applies there.
    if (exactMeta.rewrite !== null) {
      throw new ActionRefused(`${definition.title} needs ${requirements[0].required.title} first, and a step applied again in its place cannot add a step before it.`, {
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
        const { step } = await run(required.type, params, { ...exactMeta, signal, replayOf: null }, { within: work, chained: { record, heavy } });
        if (step !== null) work.madeFirst.push(step);
      } catch (error) {
        work.madeFirst.push(...stepsMadeFirst(error));
        if (isCancellation(error)) throw error;
        const reason = error instanceof ActionRefused ? error.marked : (error?.message || String(error));
        throw new ActionRefused(`${definition.title} needs ${required.title} first, which was not done: ${reason}`, {
          code: 'requirement-failed', type: definition.type, missing: error instanceof ActionRefused ? error.missing : null,
          cause: error,
        });
      }
    }
    // What it required is done: its own stages say from here whether it is planned work (an action that
    // prepares is, from its plan, which follows at once; one that loads first is, from its load; one that
    // applies at once never is).
    work.planned = null;
  }

  /**
   * Apply an action that reads what its handler needs before it takes its
   * turn (its implementation's `load`). The load runs behind the gate and
   * outside every order: it holds no domain, so other actions and the
   * history's moves pass it, and it is not among the changes in flight
   * (`running()`, `whenApplied`); `idle` waits for it. No reading is taken:
   * the step its landing records takes its inputs as they are then. The
   * dispatch's start is told as the load begins. From then until it is applied
   * it is planned work of the recorder installed then: another dataset or
   * another history shown meanwhile ends it (`setRecorder`, `closePlanned`).
   *
   * What the load answers is for the state it was read on, so nothing comes
   * between the two:
   * - it is applied in the same turn of the page as its load is seen to end:
   *   a move asked for since would run beside it;
   * - the open cells are held (`data/open-cells-work.js`) from the load until
   *   the landing has ended, however it ends: a progressive opening's step
   *   waits for both, as an action on the cells does (`begunBefore`);
   * - the history taking a turn while it loads (a move, a replay, a delete's
   *   re-apply) may read the cells again, and may show another field through
   *   the owner this load reads through, which ends it there. So the load's
   *   answer, its refusal included, is dropped, the cells are let go, and it
   *   is loaded again after that turn: at once, for what was read already.
   *
   * One that waited in its place in line for the views (`afterViewsSet`)
   * keeps the place while its load needs no more than this turn of the page
   * (`readAtOnce`): a filter of a field shown is a step where it was asked
   * for, not after what was asked for next.
   */
  async function applyLoaded(work, implementation, ctx) {
    const { definition, params, meta, controller } = work;
    const { type } = definition;
    const { signal } = controller;
    await itsTurn(work);
    work.planned = { recorder };
    emit({ kind: 'start', type, params, meta });
    /** What ends with the load, or with the landing it is for: the hold on the cells, then what its owner asked for (`onEnd`). */
    let ends = [];
    const end = () => {
      const each = ends;
      ends = [];
      for (const run of each) run();
    };
    let landing = null;
    try {
      while (landing === null) {
        const turn = gate() ?? null;
        ends.push(leaseOpenCells());
        let loaded = null;
        let failure = null;
        try {
          // Stopped, it ends at once wherever its implementation is: it holds no state, so nothing waits for it.
          const loading = awaitWithSignal(asOwnCode(ctx.waitOnPerson, () => implementation.load(params, {
            signal, meta, aim: work.aim, waitOnPerson: ctx.waitOnPerson, onEnd: run => { ends.push(run); },
          })), signal);
          if (work.place !== null && !await readAtOnce(loading)) leaveLine(work);
          loaded = await loading;
        } catch (error) {
          failure = { error };
        }
        throwIfAborted(signal);
        if (retired !== null) throw retired;
        // In its place, a turn the history was asked for since waits for it.
        if (!meta.internal && work.place === null && (heldTurn() !== null || (gate() ?? null) !== turn)) {
          end();
          await behindGate(signal);
          throwIfAborted(signal);
        } else if (failure !== null) {
          throw failure.error;
        } else {
          work.planned = null;
          landing = apply(work, implementation.handler, { ...ctx, loaded: loaded ?? null }, { announced: true });
        }
      }
    } catch (error) {
      const reason = retired ?? error;
      end();
      emit({ kind: 'failed', type, params, meta, error: reason });
      throw reason;
    } finally {
      work.planned = null;
    }
    try {
      return await landing;
    } finally {
      end();
    }
  }

  /** Whether `loading` ends within this turn of the page: what it reads is there. */
  function readAtOnce(loading) {
    return Promise.race([loading.then(() => true, () => true), yieldToMacrotask().then(() => false)]);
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
  async function applyPrepared(work, implementation, ctx) {
    const { definition, params: exactParams, meta: exactMeta } = work;
    const { type } = definition;
    const { signal } = work.controller;
    const recording = recorder;
    let reading = null;
    let announced = false;
    /** What its owner asked for once it has ended, however it ends (`onEnd`): what its work held until it landed. */
    const ends = [];
    work.planned = { recorder: recording };
    try {
      let planned;
      let prepared;
      try {
        planned = await ordered(work, async () => {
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
          prepared = await awaitWithSignal(Promise.resolve().then(() => implementation.prepare(planned, {
            signal, meta: exactMeta, heavy: ctx.heavy, waitOnPerson: ctx.waitOnPerson, onEnd: run => { ends.push(run); },
          })), signal);
        } finally {
          work.preparing = false;
          runningChanged();
        }
        await itsTurn(work);
        if (retired !== null) throw retired;
        if (recorder !== recording) throw cancelled('closed', 'The dataset this was started on is no longer the one shown.');
      } catch (error) {
        const reason = retired ?? error;
        if (announced) emit({ kind: 'failed', type, params: exactParams, meta: exactMeta, error: reason });
        throw reason;
      }
      // From here it is a change being applied: the recorder that began recording it is told how it ended.
      work.planned = null;
      return await apply(work, implementation.handler, { ...ctx, planned, prepared }, { reading, recording, announced: true });
    } finally {
      work.planned = null;
      // Recorded in its step, or never used: either way the history no longer holds its inputs for it.
      if (reading !== null) recording.release(reading);
      for (const run of ends) run();
    }
  }

  /**
   * Apply a change (in its turn: `itsTurn`): in order with the
   * others on its domains, recorded as a step. `landing`, for an action that
   * prepared: the reading its plan took (its step's inputs), the recorder
   * that took it, and that its start was told already.
   */
  async function apply(work, handler, ctx, { reading = null, recording: readingRecorder = null, announced = false } = {}) {
    const { definition, params: exactParams, meta: exactMeta, controller } = work;
    const { type } = definition;
    const domains = new Set(definition.touches);
    work.place ??= standInLine(work, domains);
    const { entry, waits } = work.place;
    // What it read as it waited in its place is read: from here it holds what it changes.
    entry.domains = domains;
    // What was asked for after it takes its place behind it.
    if (definition.setsViews) runningChanged();
    if (!announced) emit({ kind: 'start', type, params: exactParams, meta: exactMeta });
    try {
      // Stopped or replaced while it waits its turn, it ends there: it has changed nothing.
      await awaitWithSignal(Promise.all(waits), controller.signal);
      throwIfAborted(controller.signal);
      // The history that began recording it is the one told how it ended: another dataset opened
      // meanwhile has a history of its own, which never puts back or records the replaced one's
      // change (that history, retired, keeps nothing to put back: its dataset is gone).
      const recording = reading === null ? recorder : readingRecorder;
      const token = recording === null ? null : await recording.before({ definition, params: exactParams, meta: exactMeta, reading, signal: controller.signal });
      entry.applying = true;
      let outcome;
      // What its step holds: the parameters as given, or as its handler completed them.
      let stepParams = exactParams;
      const stepWith = params => {
        catalog.check(type, params, { ofStep: true });
        stepParams = params;
      };
      try {
        outcome = await asOwnCode(ctx.waitOnPerson, () => handler(exactParams, { ...ctx, stepWith }));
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
          && !(controller.signal.reason instanceof ActionRefused && controller.signal.reason.kind === 'superseded')
          && !definition.keepsWhenStopped
        ) throwIfAborted(controller.signal);
      } catch (error) {
        // A retired page has no state left to put back.
        if (token !== null && retired === null) await recording.failed(token, error);
        throw error;
      }
      // Nor a step to record: its owners are being withdrawn.
      if (retired !== null) throw retired;
      const step = token === null ? null : await recording.after(token, outcome ?? null, stepParams);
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
      leaveLine(work);
    }
  }

  /**
   * Stop the dispatches whose meta `match` names (every key given must
   * equal: `origin`, `agent`, `turn`): the person's Stop of an agent. Each is
   * aborted with `reason` (a cancellation, `utils/abort.js`) wherever it is:
   * its estimate, a question to the person, the gate (it never runs), its
   * turn behind another action on its domains (it ends at once, nothing
   * changed; the one before it goes on), what it requires (the required
   * action under way ends with it), its load, its plan or its long work (it
   * ends at once, nothing changed), or
   * running (a read ends and a change is rolled back, but for one that
   * keeps what it did when stopped, `keepsWhenStopped`). Returns how many
   * were stopped.
   *
   * @param {{origin?: string, agent?: string, turn?: string}} match
   * @param {Error} reason
   */
  function stop(match, reason) {
    const keys = Object.keys(match ?? {});
    if (keys.length === 0) throw new ContractError('stop-work-keys', 'Stopping names whose work to stop (origin, agent or turn)');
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
      if (typeof stopWork !== 'function') throw new ContractError('stop-work-function', 'Ongoing work is stopped by a function');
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
     *   saveFile: (blob: Blob, name: string) => void,
     *   loaded?: unknown, planned?: unknown, prepared?: unknown}) => unknown} handler
     *   `ctx.confirm`: for a `confirmAt: 'handler'` action, ask the person now
     *   (an agent's action only; refused: `ActionRefused` kind `declined`);
     *   `ctx.confirmLink`: for an `opensLinks` action, ask before requesting
     *   an address the person has not seen in this tab (an agent's only);
     *   `ctx.heavy`: work found once it runs, asked as heavy work is (an
     *   agent's action only, unless its start was judged heavy already);
     *   `ctx.waitOnPerson`: every other wait on the person's answer (a dialog
     *   of the page's, the browser's file picker or permission prompt), so the
     *   dispatch waits for the person meanwhile, not for work (`idle`);
     *   `ctx.loaded`: for an implementation that loads first, what its `load`
     *   answered (null for nothing); `ctx.planned`, `ctx.prepared`: for an
     *   action that prepares, what its `plan` and its `prepare` answered;
     *   `ctx.aim`: what its `aim` answered (null without one);
     *   `ctx.stepWith(params)`: the parameters its step holds in place of
     *   those given, when what it did depends on one its caller left out (the
     *   view a coloring landed in, another being in focus by then)
     * @param {{
     *   requires?: ((params: object, ctx: {signal: AbortSignal, meta: object}) => (Array<{type: string, params?: object}>|Promise<Array<{type: string, params?: object}>>))|null,
     *   load?: ((params: object, ctx: {signal: AbortSignal, meta: object,
     *     aim: {id: string, name: string}|null,
     *     waitOnPerson: <T>(answer: Promise<T>) => Promise<T>, onEnd: (run: () => void) => void}) => unknown)|null,
     *   aim?: ((params: object) => {id: string, name: string})|null,
     *   plan?: ((params: object, ctx: object) => unknown)|null,
     *   prepare?: ((planned: unknown, ctx: {signal: AbortSignal, meta: object, heavy: Function,
     *     waitOnPerson: <T>(answer: Promise<T>) => Promise<T>}) => unknown)|null,
     * }} [stages] `requires`: the actions to apply first, in order, none when the state has what it
     *   needs (only for an action that records a step). `load`: reads the data the handler needs
     *   (a field's codes, a gene's values) before the action takes its turn, holding no domain, and
     *   answers what the handler is given as `ctx.loaded`; it changes no state, and refuses as the
     *   handler would (a name that resolves to nothing). It may run more than once, each time for
     *   the state as it is then (`applyLoaded`); what it gives to `onEnd` is called once, when the
     *   dispatch has ended or that load is dropped to run again. Only for an action that records a step and
     *   does not prepare (that one reads in its `prepare`). `aim`: what
     *   it is asked for, read at once from what is shown (`id` tells one from another, `name` is how
     *   a sentence says it), refusing a name that resolves to nothing; only for an action that
     *   records a step. `plan` and `prepare`: exactly for a
     *   definition with `prepares`. `plan` takes the handler's `ctx` and reads the state, changing
     *   nothing; what it answers is handed to `prepare` and the handler as it is, and its `reads`,
     *   when it has one, names the declared inputs it read (the step records those alone).
     *   `prepare` does the long work with no state held, and stops when its signal aborts; what it
     *   asks the person, or a read of it meets, waits through its `ctx.waitOnPerson`, the dispatch's
     *   (its reads claimed by itself from its turn; the handler's, the plan's and `requires`' are
     *   claimed by the dispatch, `asOwnCode`).
     */
    provide(type, handler, { requires = null, load = null, aim = null, plan = null, prepare = null } = {}) {
      const definition = catalog.get(type);
      if (typeof handler !== 'function') throw new ContractError('action-handler', `Action "${type}" handler must be a function`);
      for (const [name, stage] of Object.entries({ requires, load, aim, plan, prepare })) {
        if (stage !== null && typeof stage !== 'function') throw new ContractError('action-handler-stage', `Action "${type}" ${name} must be a function`);
      }
      if (!definition.prepares && (plan !== null || prepare !== null)) {
        throw new ContractError('action-handler-prepare', `Action "${type}" does not prepare its result (its definition has no prepares), so it has no plan or prepare`);
      }
      if (definition.prepares && (plan === null || prepare === null)) {
        throw new ContractError('action-handler-plan', `Action "${type}" prepares its result, so its implementation gives both plan and prepare`);
      }
      if (requires !== null && isSteplessEffect(definition.effect)) {
        throw new ContractError('action-handler-requires', `Action "${type}" records no step, so no action is required first (requires)`);
      }
      if (definition.recordedAs !== null && (requires !== null || load !== null)) {
        throw new ContractError('action-handler-recorded-as', `Action "${type}" is recorded as "${definition.recordedAs}": its handler answers that action's parameters, and it has no stage of its own`);
      }
      if (load !== null && (isSteplessEffect(definition.effect) || definition.prepares)) {
        throw new ContractError('action-handler-load', `Action "${type}" ${definition.prepares ? 'prepares its result, so what its work reads is read in its prepare' : 'records no step and runs at once, so it reads in its handler'}: it has no load`);
      }
      if (aim !== null && isSteplessEffect(definition.effect)) {
        throw new ContractError('action-handler-aim', `Action "${type}" records no step and runs at once, so nothing can take the place of what it is asked for (aim)`);
      }
      if (implementations.has(type)) throw new ContractError('action-implementation-twice', `Action "${type}" already has an implementation`);
      const implementation = Object.freeze({ handler, requires, load, aim, plan, prepare });
      implementations.set(type, implementation);
      return () => { if (implementations.get(type) === implementation) implementations.delete(type); };
    },
    provided: type => implementations.has(type),
    /**
     * Name actions whose implementations come with code the page loads by
     * itself, later than it takes its first command: one dispatched before
     * waits for that code in place of being refused.
     * @param {(type: string) => boolean} of - Whether the action is one of them
     * @param {() => PromiseLike<unknown>} arrives - Asks for the code; settles once it has run, or could not load
     * @returns {() => void} Ends it
     */
    provideLater(of, arrives) {
      if (typeof of !== 'function' || typeof arrives !== 'function') throw new ContractError('action-later', 'Actions provided later are named by a function, and asked for by another');
      const entry = { of, arrives };
      later.push(entry);
      return () => { later.splice(later.indexOf(entry), 1); };
    },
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
      const work = workOf(definition, exactParams, exactMeta);
      const asked = asker => (question, asking) => {
        if (!isAbortSignal(asking?.signal)) {
          return Promise.reject(new ContractError('action-ask-signal', 'A question asked outside a dispatch is asked under the signal of the work that asks it ({signal})'));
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
      if (typeof estimator !== 'function') throw new ContractError('action-estimate', `Action "${type}" estimate must be a function`);
      if (estimators.has(type)) throw new ContractError('action-estimate-twice', `Action "${type}" already has an estimate`);
      estimators.set(type, estimator);
      return () => { if (estimators.get(type) === estimator) estimators.delete(type); };
    },
    /**
     * What an action of `type` would do here and now, as its owner estimates
     * it (`provideEstimate`): for a line that offers it with its time. Null
     * when it is not known, or the action would be refused.
     * @param {string} type
     * @param {object} params
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<{ms: number|null, bytes: number|null, what: string}|null>}
     */
    async estimate(type, params, { signal = null } = {}) {
      try {
        return await estimateOf(catalog.get(type), params, signal, { origin: 'user' });
      } catch (error) {
        if (error instanceof ActionRefused) return null;
        throw error;
      }
    },
    /**
     * Register what says which views are open to a call whose text is no
     * view's name, as a call that names a view that is not open is told
     * (`resolveViewName`): the schema knows the form alone. Returns the remover.
     * @param {(name: string) => never} refuse
     */
    provideViewNames(refuse) {
      if (typeof refuse !== 'function') throw new ContractError('action-view-names', 'What refuses a view name must be a function');
      refuseViewName = refuse;
      return () => { if (refuseViewName === refuse) refuseViewName = null; };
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
      if (typeof settle !== 'function') throw new ContractError('action-settler', 'A settler is a function');
      settlers.add(settle);
      return () => settlers.delete(settle);
    },
    /** End every gesture still settling now (`addSettler`): what the history does before a move. */
    async settle() {
      for (const settle of [...settlers]) {
        try { await settle(); } catch (error) { console.error('[actions] a gesture could not be settled', error); }
      }
    },
    /**
     * The changes running now, oldest first (what a move waits for: "Waiting
     * for …"); never one while it loads first (`load`), which holds no domain.
     */
    running: () => [...inFlight].map(entry => ({ type: entry.definition.type, title: entry.definition.title, applying: entry.applying })),
    /**
     * What was asked for last of what an action of `type` changes, while it is
     * under way, or null: what the page comes to, where it still shows what
     * was before. A move of the history changes everything, and is changed by
     * another move alone. `ended` resolves once it has, however it does.
     * @param {string} type
     * @returns {{type: string, params: object, ended: () => Promise<void>}|null}
     */
    askedLast(type) {
      const { touches, effect } = catalog.get(type);
      const work = [...running].findLast(({ definition, within }) => within === null && (
        definition.effect === 'history' || (effect !== 'history' && definition.touches.some(domain => touches.includes(domain)))));
      if (work === undefined) return null;
      return {
        type: work.definition.type,
        params: work.params,
        ended: async () => { while (running.has(work)) await new Promise(resolve => idleWaiters.add(resolve)); },
      };
    },
    /** Whether any dispatch is under way, one that waits (for its data, its turn, the person) included. */
    atWork: () => running.size > 0 || inFlight.size > 0,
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
     * result begins to land; one that loads first, from its load until it
     * is applied): what it was planned in is gone. A history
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
    /**
     * What names the genes of a notebook's or an agent's action as the data do (`genes-named.js`); null for nobody.
     * @param {((definition: object, params: object, asked: {signal: AbortSignal}) => Promise<{params: object, said: string[]}|null>)|null} next
     */
    setNamer(next) { namer = next; },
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
     * would wait minutes for it; `whenPrepared` waits for it. Nor is one that
     * waits for an opening to come to rest, which has not begun. One that
     * reads its data before its turn (`load`) counts, though it holds no
     * domain either: the action lands as soon as its data is in, so what
     * waits for the page to settle waits for the coloring or the filter
     * asked, as it did when that read was part of its handler. Judged again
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
     * Resolves once no change asked for is still to land, one that reads its
     * data first included: what takes the state whole outside any dispatch
     * waits for (a session the viewer's host asks for), as an action that
     * takes it does (`awaitsLoads`).
     */
    async whenLanded() {
      while (toLand(null).length > 0) await new Promise(resolve => idleWaiters.add(resolve));
    },
    /** Whether an action that sets the views is under way: the view in focus is not yet the one asked for. */
    viewsChanging: () => [...running].some(settingViews),
    /**
     * Resolves once the views are set as asked for by now, and what was asked
     * for of them since has been applied or reads its data: what an act of
     * the person on the view in focus waits for that is no dispatch (a figure
     * written). Rejects when `signal` stops the wait.
     *
     * @param {AbortSignal|null} [signal]
     */
    async whenViewsSet(signal = null) {
      const asked = [...running].filter(work => work.behindViews || settingViews(work));
      while (asked.some(work => running.has(work) && (settingViews(work) || (work.behindViews && busy(work))))) {
        await awaitWithSignal(new Promise(resolve => idleWaiters.add(resolve)), signal);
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
     * waits for them. One that reads its data first is not applying while it
     * reads: a move passes it, and a save waited for it before its turn
     * (`awaitsLoads`).
     */
    async whenApplied() {
      while (inFlight.size > 0) await Promise.all([...inFlight].map(entry => entry.done));
    },
    catalog,
  });
}
