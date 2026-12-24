/**
 * @fileoverview One agent tool call, run in this tab: the one way both ways
 * in (the chat bar and the relay of Claude's and ChatGPT's connector) turn a
 * call into an action.
 *
 * The tool is found in the catalog by its name (`mcp-tools.js`), its
 * arguments are read as its schema takes them (`tool-arguments.js`), the action
 * is dispatched as the agent (`origin: 'agent'`, its name, its turn, the
 * connection it came through, the call's signal), and the outcome becomes MCP
 * content (`mcp-content.js`); a refusal or a failure becomes a tool error
 * with one sentence the model can act on, and the steps it needed first,
 * which stay. So a call is checked, recorded, labeled and undone the same
 * way whoever made it. A change may answer with a read of what it made
 * (`answersWith`, `actions/catalog.js`: a run with the head of its result):
 * that read is made with it, as the same agent, and held to the same rules;
 * where it cannot be sent, the change's answer stands and says why.
 *
 * It is also the one place what an agent is sent of the data is decided:
 * while the dataset shown is set to names and summaries only
 * (`../data-scope.js`), a read of single cells' values or a picture, and a
 * value summary over groups an agent shaped by naming cells, are refused
 * before they run and again once they ran (the person may have turned the
 * switch on meanwhile), and what runs is sent without its single-cell
 * statistics and pictures (`data-guard.js`): its step's label is said from
 * its outcome without them (`stepAsSent`), and an action that says its
 * words for its reader is told the switch (`meta.summariesOnly`).
 *
 * @module app/agent/bridge/tool-call
 */

import { errorSentenceOf, madeFirstNotes, refusalText, toolErrorOf, toolResultOf } from './mcp-content.js';
import { readArguments } from './tool-arguments.js';
import { quoteName } from '../../actions/targets/names.js';
import {
  SAID_FOR_THE_READER, saidBeforeRefusal, stepAsSent, shapedInputReads, shapedRefusal, summariesOnlyRefusal, unknownGroupsRefusal,
} from './data-guard.js';
import { outcomeAsJson } from '../../actions/outcome.js';
import { dataScopeNow } from '../data-scope.js';
import { unseenNotes } from '../unseen-steps.js';
import { openingNotes } from '../while-opening.js';
import { ActionRefused, stepsMadeFirst } from '../../actions/dispatcher.js';

/**
 * Run `definition` as the agent, and hold what it answers to what may be sent
 * of the dataset now. `meta` says whose call it is; an action that says its
 * words for its reader withholds what the switch withholds (`data-guard.js`
 * `SAID_FOR_THE_READER`).
 *
 * @param {{actions: {dispatch: Function}, definition: object, params: object, meta: object, scopeOf: () => {summariesOnly: boolean}}} call
 * @returns {Promise<{refused: string|null, outcome: unknown, step: object|null, unrecorded: string|null, said: string[], summariesOnly: boolean}>}
 *   `refused`: why what it answered is not sent (before it ran, `step` null; after, with the step it made);
 *   `said`: how names it was given were understood (`dispatcher.js`);
 *   `summariesOnly`: the switch was on before it ran or once it had
 */
async function runHeld({ actions, definition, params, meta, scopeOf }) {
  const before = scopeOf();
  const told = before.summariesOnly === true || meta.summariesOnly === true;
  const reader = { ...meta, summariesOnly: told };
  const first = { ...before, summariesOnly: told };
  const refused = summariesOnlyRefusal(definition, first) ?? shapedRefusal(definition, params, first);
  if (refused !== null) return { refused, outcome: null, step: null, unrecorded: null, said: [], summariesOnly: true };
  const { outcome, step = null, unrecorded = null, said = [] } = await actions.dispatch(definition.type, params, reader);
  // Switched on while it ran (or the dataset it ran on was): what it read is not sent.
  const after = scopeOf();
  const scope = { ...after, summariesOnly: told || after.summariesOnly === true };
  const held = late => ({ refused: late, outcome, step, unrecorded, said, summariesOnly: scope.summariesOnly });
  const late = summariesOnlyRefusal(definition, scope) ?? shapedRefusal(definition, params, scope, [], outcome)
    ?? (scope.summariesOnly && !told && SAID_FOR_THE_READER.has(definition.type) ? saidBeforeRefusal(definition) : null);
  if (late !== null || !scope.summariesOnly) return held(late);
  // The groups a summary is of, named by the reads that say them (an analysis's settings and pages).
  const inputs = [];
  for (const read of shapedInputReads(definition, params)) {
    try {
      inputs.push(outcomeAsJson((await actions.dispatch(read.type, read.params, reader)).outcome));
    } catch {
      // Not known what it was computed on: not sent.
      return held(unknownGroupsRefusal(definition));
    }
  }
  return held(shapedRefusal(definition, params, scope, inputs, outcome));
}

/**
 * What a change that answers with a read (`answersWith`) is sent with it: the
 * read's answer, or why it is not here, a note. The change is made whatever
 * the read says, so nothing here fails the call.
 *
 * @param {Parameters<typeof runHeld>[0] & {actions: {catalog: {get: (type: string) => object}}}} call
 * @returns {Promise<{beside: {as: string, definition: object, outcome: unknown}|null, notes: string[], summariesOnly: boolean}>}
 *   `summariesOnly`: the switch is on by now
 */
async function readBeside({ actions, definition, params, meta, scopeOf }) {
  if ((definition.answersWith ?? null) === null) return { beside: null, notes: [], summariesOnly: meta.summariesOnly };
  const { as, read, params: paramsOf } = definition.answersWith;
  const reads = actions.catalog.get(read);
  const without = (why, summariesOnly) => ({
    beside: null, notes: [`[Cellucid: the change is made, but its answer has no "${as}": ${refusalText(why)}]`], summariesOnly,
  });
  try {
    const { refused, outcome, summariesOnly } = await runHeld({ actions, definition: reads, params: paramsOf(params), meta, scopeOf });
    return refused === null ? { beside: { as, definition: reads, outcome }, notes: [], summariesOnly } : without(refused, summariesOnly);
  } catch (error) {
    const summariesOnly = meta.summariesOnly || scopeOf().summariesOnly === true;
    return without(errorSentenceOf(error, reads, { summariesOnly }), summariesOnly);
  }
}

/**
 * @param {{
 *   actions: {dispatch: Function, catalog: {get: (type: string) => {title: string}}},
 *   tools: Map<string, object>,
 *   name: string,
 *   args: unknown,
 *   agent: string,
 *   turn: string,
 *   connection: {id: string, kind: 'chat'|'connector'|'local', client?: string|null, host?: string|null}|null,
 *   signal: AbortSignal|null,
 *   turnMeta?: {model?: string|null, conversation?: string|null, message?: string|null, turnLabel?: string|null},
 *   scopeOf?: () => {summariesOnly: boolean},
 * }} call - `tools` is `toolIndexOf(catalog)`; `connection`: the chat, connector
 *   or local connection the agent acts through (`meta.connection`: a
 *   permission granted for it holds there); `turnMeta`: what the history's
 *   turn record keeps of the turn (the model, the conversation, the message
 *   that acted, what was asked in a few words); `scopeOf`: what agents may be
 *   sent of the dataset now (left out: the dataset shown, `dataScopeNow`),
 *   asked before the call runs and again once it ran (the person may have
 *   turned the switch on meanwhile); `told`: Cellucid's notes said after the result, within its bound
 *   (an outside agent's connection told the person's settings: `agent-calls.js`)
 * @returns {Promise<{result: {content: object[], isError: boolean}, definition: object|null,
 *   step: {id: string, label: string, sentence: string}|null, summariesOnly?: boolean, code?: string}>} `step`: the
 *   step it made, its row's label and what it did in full (`Step.sentence`), as the call's reader is sent them;
 *   `summariesOnly`: the
 *   result was made under the dataset's switch (what the chat keeps with it, `data-guard.js`
 *   `earlierResultContent`); `code`: the rule the action was refused by (`ActionRefused`,
 *   `refusal-codes.js`), what the chat keeps of why beside the sentence the model reads
 */
export async function runToolCall({ actions, tools, name, args, agent, turn, connection = null, signal, turnMeta = {}, scopeOf = dataScopeNow, told = [] }) {
  const definition = tools.get(name) ?? null;
  if (definition === null) {
    return { result: toolErrorOf(`Cellucid has no tool ${quoteName(name)}.`, told), definition: null, step: null };
  }
  const params = /** @type {any} */ (readArguments(definition.params, args ?? {}));
  const meta = {
    origin: 'agent', agent, turn, connection, signal,
    model: turnMeta.model ?? null, conversation: turnMeta.conversation ?? null,
    message: turnMeta.message ?? null, turnLabel: turnMeta.turnLabel ?? null,
    summariesOnly: scopeOf().summariesOnly === true,
  };
  // A read that waits for the opening (`dataset_summary` with when_open) is of what it opened to.
  const openingBefore = definition.awaitsOpening?.(params) === true ? [] : openingNotes(definition);
  try {
    const ran = await runHeld({ actions, definition, params, meta, scopeOf });
    // Its step's label and sentence as the switch lets them out: said from its outcome without what is withheld.
    const sentAs = summariesOnly => (ran.step === null ? null : summariesOnly ? stepAsSent(definition, ran.step) : ran.step);
    const named = step => (step === null ? null : { id: step.id, label: step.label, sentence: step.sentence });
    if (ran.refused !== null) return { result: toolErrorOf(ran.refused, told), definition, step: named(sentAs(true)), summariesOnly: true };
    const { beside, notes, summariesOnly } = await readBeside({ actions, definition, params, meta: { ...meta, summariesOnly: ran.summariesOnly }, scopeOf });
    const step = sentAs(summariesOnly);
    return {
      result: await toolResultOf({
        definition, outcome: ran.outcome, step, unrecorded: ran.unrecorded, summariesOnly, beside,
        told: [...ran.said, ...notes, ...unseenNotes(ran.step), ...new Set([...openingBefore, ...openingNotes(definition)]), ...told],
      }),
      definition,
      step: named(step),
      summariesOnly,
    };
  } catch (error) {
    // Its sentence is made for its reader, whether the switch was on when it began or was turned on meanwhile.
    const summariesOnly = meta.summariesOnly || scopeOf().summariesOnly === true;
    const stays = madeFirstNotes(stepsMadeFirst(error), type => actions.catalog.get(type).title);
    return {
      result: toolErrorOf(errorSentenceOf(error, definition, { summariesOnly }), [...stays, ...told]), definition, step: null, summariesOnly,
      ...(error instanceof ActionRefused ? { code: error.code } : {}),
    };
  }
}
