/**
 * The calls of agents from outside the tab (`app/agent/bridge/agent-calls.js`),
 * as a local agent connection (`cellucid mcp` over the viewer channel) makes
 * them: dispatched as the agent through a `local` connection, with turns; one
 * tool list, and the person's settings told after results; the person asked about a call
 * heard with the card's question, and answered; a call stopped; an unknown
 * tool and a refusal answered as tool errors; a connection that sees names
 * and summaries only held to it; a connection told which dataset answers it,
 * and that another tab does; and the activity line's label of a local agent.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { ActionRefused, AGENT_CONNECTION_KINDS, createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { quoteName } from '../assets/js/app/actions/targets/names.js';
import { AGENT_TURN_IDLE_MS, OUTSIDE_CONNECTION_KINDS, createAgentCalls } from '../assets/js/app/agent/bridge/agent-calls.js';
import { createLastAnswers } from '../assets/js/app/agent/bridge/last-answers.js';
import { agentLabel } from '../assets/js/app/agent/presence/activity.js';
import { agentDataStore, dataScopeNow } from '../assets/js/app/agent/data-scope.js';
import { setCurrentHistory } from '../assets/js/app/history/current.js';

const NO_PARAMS = { type: 'object', additionalProperties: false, properties: {} };

const DEFINITIONS = [
  defineAction({
    type: 'fields.list', title: 'List fields', summary: 'The fields of the open dataset.', group: 'Reads',
    params: NO_PARAMS, reads: [], effect: 'read', describe: () => 'Listed fields', code: () => 'fields()',
  }),
  defineAction({
    type: 'cells.values', title: 'Read values of cells', summary: 'Values of single cells.', group: 'Reads',
    params: NO_PARAMS, reads: [], effect: 'read', describe: () => 'Read values', code: () => 'values()',
  }),
  defineAction({
    type: 'color.by', title: 'Color by a field', summary: 'Color the cells by a field.', group: 'Coloring',
    params: { type: 'object', additionalProperties: false, required: ['field'], properties: { field: { type: 'string' } } },
    touches: ['active-field'], reads: [], effect: 'view', describe: params => `Colored by ${params.field}`, code: params => `color_by("${params.field}")`,
  }),
  defineAction({
    type: 'analysis.run', title: 'Run an analysis', summary: 'Run one analysis.', group: 'Analysis',
    params: NO_PARAMS, touches: ['analysis'], reads: [], effect: 'state', describe: () => 'Ran', code: () => 'run()',
  }),
  defineAction({
    type: 'session.save', title: 'Save the session', summary: 'Write the session file.', group: 'Session',
    params: NO_PARAMS, touches: ['layout'], reads: [], effect: 'state', confirm: 'writes-file', describe: () => 'Saved', code: () => 'save()',
  }),
];

function setup({ permissionFor, questionFor, opens = () => {} } = {}) {
  const catalog = createActionCatalog(DEFINITIONS);
  const actions = createActionDispatcher({ catalog });
  let stepNumber = 0;
  actions.setRecorder({
    before: async ({ definition, params, meta }) => ({ definition, params, meta }),
    after: async token => ({ id: `s${++stepNumber}`, label: token.definition.describe(token.params, null) }),
    failed: async () => {},
    observed: async ({ definition, params }) => ({ id: `s${++stepNumber}`, label: definition.describe(params, null) }),
  });
  const seen = [];
  actions.provide('fields.list', () => ({ fields: ['cell_type'] }));
  actions.provide('session.save', () => ({ written: true }));
  // What it reads may be of another dataset than the one shown when it was asked.
  actions.provide('cells.values', () => { opens(); return { values: [7.25] }; });
  actions.provide('color.by', (params, { meta }) => {
    seen.push({ params, meta });
    if (params.field === 'nope') throw new ActionRefused(`There is no field ${quoteName('nope')}; the fields are cell_type`, { code: 'no-such-field' });
    return { field: params.field };
  });
  actions.provide('analysis.run', (params, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  let now = 1_000;
  const sent = { results: new Map(), asking: [], answered: [] };
  const calls = createAgentCalls({
    actions,
    kind: 'local',
    ...(permissionFor === undefined ? {} : { permissionFor }),
    ...(questionFor === undefined ? {} : { questionFor }),
    now: () => now,
    onResult: (id, result) => sent.results.set(id, result),
    onAsking: (id, question) => sent.asking.push({ id, ...question }),
    onAnswered: (id, allowed) => sent.answered.push({ id, allowed }),
  });
  return { actions, calls, seen, sent, advance: ms => { now += ms; } };
}

const CONNECTION = Object.freeze({ id: 'local-1', client: 'claude-code' });

test('a local connection is one of the dispatcher\'s kinds, and its agent is labelled "(local)"', () => {
  assert.ok(AGENT_CONNECTION_KINDS.includes('local'));
  assert.deepEqual(OUTSIDE_CONNECTION_KINDS, ['connector', 'local']);
  assert.equal(agentLabel('Claude Code', { id: 'local-1', kind: 'local', client: 'claude-code', host: null }), 'Claude Code (local)');
  assert.throws(() => createAgentCalls({ actions: setup().actions, kind: 'chat', onResult: () => {} }), TypeError);
});

test('a call runs its action as the agent through the local connection, and answers with its step', async () => {
  const { calls, seen, sent } = setup();
  await calls.run({ id: 'a1', tool: 'color_by', args: { field: 'cell_type' }, agent: 'Claude Code', connection: CONNECTION });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].meta.origin, 'agent');
  assert.equal(seen[0].meta.agent, 'Claude Code');
  assert.deepEqual(seen[0].meta.connection, { id: 'local-1', kind: 'local', client: 'claude-code', host: null, known: false });
  const result = sent.results.get('a1');
  assert.equal(result.isError, false);
  assert.match(JSON.stringify(result.content), /Colored by cell_type/);
});

test('turns: one connection\'s calls are one turn until someone else acts or time passes', async () => {
  const { actions, calls, seen, advance } = setup();
  const run = (id, field, connection = CONNECTION) => calls.run({ id, tool: 'color_by', args: { field }, agent: 'Claude Code', connection });
  await run('a1', 'x');
  await run('a2', 'y');
  assert.equal(seen[0].meta.turn, seen[1].meta.turn);
  await actions.dispatch('color.by', { field: 'person' }, { origin: 'user' });
  await run('a3', 'z');
  assert.notEqual(seen[3].meta.turn, seen[1].meta.turn, 'the person acted: a new turn');
  advance(AGENT_TURN_IDLE_MS + 1);
  await run('a4', 'w');
  assert.notEqual(seen[4].meta.turn, seen[3].meta.turn, 'a long pause: a new turn');
  await run('a5', 'v', { id: 'local-2', client: null });
  assert.notEqual(seen[5].meta.turn, seen[4].meta.turn, 'another connection: its own turn');
});

test('an unknown tool and a refusal are tool errors of one sentence; nothing runs', async () => {
  const { calls, sent } = setup();
  await calls.run({ id: 'a1', tool: 'no_such_tool', args: {}, agent: 'Cursor', connection: CONNECTION });
  // The sentence; the person's settings follow it, as after a connection's first result.
  assert.equal(sent.results.get('a1').isError, true);
  assert.equal(sent.results.get('a1').content[0].text.split('\n')[0], 'Cellucid has no tool <cellucid-data>"no_such_tool"</cellucid-data>.');
  await calls.run({ id: 'a2', tool: 'color_by', args: { field: 'nope' }, agent: 'Cursor', connection: CONNECTION });
  assert.equal(sent.results.get('a2').isError, true);
  assert.match(sent.results.get('a2').content[0].text, /There is no field <cellucid-data>"nope"<\/cellucid-data>/);
  assert.equal(calls.has('color_by'), true);
  assert.equal(calls.has('no_such_tool'), false);
});

test('the person asked about a call is heard with the card\'s question; answering from the app settles it', async () => {
  const { actions, calls, sent } = setup({ questionFor: signal => (signal ? 'Claude Code (local) asks to save the session. It writes a file.' : null) });
  let answer = null;
  actions.setConfirmer(({ confirm, asking }) => {
    if (confirm === null) return true;
    asking();
    return new Promise(resolve => { answer = resolve; });
  });
  const running = calls.run({ id: 'a1', tool: 'session_save', args: {}, agent: 'Claude Code', connection: CONNECTION });
  while (sent.asking.length === 0) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent.asking, [{ id: 'a1', detail: null, message: 'Claude Code (local) asks to save the session. It writes a file.' }]);
  assert.ok(calls.signalOf('a1') instanceof AbortSignal);
  answer(false);
  await running;
  assert.deepEqual(sent.answered, [{ id: 'a1', allowed: false }]);
  assert.equal(sent.results.get('a1').isError, true);
  assert.match(sent.results.get('a1').content[0].text, /The person declined/);
  assert.equal(calls.signalOf('a1'), null, 'a call that ended has no signal');
});

test('a call the app gave up on is stopped in the tab, and a stop answers it', async () => {
  const { calls, sent } = setup();
  const running = calls.run({ id: 'a1', tool: 'analysis_run', args: {}, agent: 'Claude Code', connection: CONNECTION });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.running(), ['a1']);
  calls.cancel('a1');
  await running;
  assert.equal(sent.results.get('a1').isError, true);
  assert.match(sent.results.get('a1').content[0].text, /Stopped before it finished/);
  assert.deepEqual(calls.running(), []);
});

test('one tool list whatever the settings; the settings are told after a connection\'s first result and after any result once they changed', async () => {
  let writes = 'ask';
  const asked = [];
  const { calls, sent } = setup({
    permissionFor: question => {
      asked.push(question);
      if (question.kind === 'writes-file') return question.connection.id === 'local-2' ? 'allow' : writes;
      return question.kind === 'change' ? 'allow' : 'ask';
    },
  });
  // The list: the same for every connection and every setting, saying none of them.
  const before = calls.list();
  writes = 'deny';
  assert.equal(calls.list(), before);
  assert.doesNotMatch(JSON.stringify(before), /person's settings|Cellucid asks the person before/);
  writes = 'ask';
  const note = id => sent.results.get(id).content[0].text.split('\n').slice(1).join('\n');
  // The first result of a connection tells the settings, as they hold for it.
  await calls.run({ id: 'a1', tool: 'fields_list', args: {}, agent: 'Claude Code', connection: CONNECTION });
  assert.match(note('a1'), /^\[Cellucid: the person's settings for you now\. Permissions: .*writing files[^.]*: are asked of the person first/);
  assert.match(note('a1'), /Reads of this dataset are not limited/);
  // Unchanged: not told again.
  await calls.run({ id: 'a2', tool: 'fields_list', args: {}, agent: 'Claude Code', connection: CONNECTION });
  assert.equal(note('a2'), '');
  // Changed: told after the next result (an error's too).
  writes = 'deny';
  await calls.run({ id: 'a3', tool: 'nope', args: {}, agent: 'Claude Code', connection: CONNECTION });
  assert.equal(sent.results.get('a3').isError, true);
  assert.match(note('a3'), /writing files: are refused/);
  // Another connection is told its own (what the person allowed for it).
  await calls.run({ id: 'a4', tool: 'fields_list', args: {}, agent: 'Cursor', connection: { id: 'local-2', client: 'cursor' } });
  assert.match(note('a4'), /writing files[^.]*: run without asking|run without asking[^.]*writing files/);
  assert.ok(asked.every(question => question.connection.kind === 'local'));
});

test('a connection whose person started its server with names and summaries only: the dataset\'s own switch is on before its first call runs, on every dataset it comes to; the person\'s to turn off; no other connection turns it on', async () => {
  let opens = () => {};
  const { calls, sent } = setup({ permissionFor: () => 'allow', opens: () => opens() });
  const summaries = { id: 'local-9', client: 'claude-code', summariesOnly: true };
  let n = 0;
  const read = async (connection, tool = 'cells_values') => {
    const id = `r${++n}`;
    await calls.run({ id, tool, args: {}, agent: 'Claude Code', connection });
    const { isError, content } = sent.results.get(id);
    return { isError, text: content.map(item => item.text).join('\n') };
  };
  const show = id => setCurrentHistory({ dataset: { id, name: id }, subscribe: () => () => {}, undo: () => {} });
  try {
    show('first');
    assert.equal((await read({ ...CONNECTION, summariesOnly: false })).isError, false);
    assert.equal(dataScopeNow().summariesOnly, false, 'a connection that says nothing leaves the switch');
    const first = await read(summaries);
    assert.ok(first.isError && !first.text.includes('7.25'), first.text);
    assert.match(first.text, /names and summaries only/);
    assert.equal(agentDataStore().get('first').summariesOnly, true, 'the switch the person sees');
    assert.equal((await read(CONNECTION)).isError, true, 'one switch: it holds for every agent');
    // A dataset that opened while a call ran: what the call read is not sent, and the switch is on there too.
    setCurrentHistory(null);
    opens = () => show('second');
    const opened = await read(summaries);
    opens = () => {};
    assert.ok(opened.isError && !opened.text.includes('7.25'), opened.text);
    assert.equal(dataScopeNow().summariesOnly, true);
    // Turned off by the person in the viewer: theirs, and no later call turns it on again.
    show('first');
    agentDataStore().setSummariesOnly('first', false);
    assert.ok((await read(summaries)).text.includes('7.25'));
    assert.equal(dataScopeNow().summariesOnly, false);
  } finally {
    for (const id of ['first', 'second']) agentDataStore().setSummariesOnly(id, false);
    setCurrentHistory(null);
  }
});

test('what a long call is doing is told to its caller in the words of the page\'s cards; one let go or not followed says nothing', async () => {
  const { actions, sent } = setup();
  const timers = { due: new Set(), setTimeout(run) { const timer = { run }; this.due.add(timer); return timer; }, clearTimeout(timer) { this.due.delete(timer); } };
  const look = () => { for (const timer of [...timers.due]) { timers.due.delete(timer); timer.run(); } };
  let jobs = [];
  const told = [];
  const calls = createAgentCalls({
    actions, kind: 'local', timers, work: () => jobs,
    onResult: (id, result) => sent.results.set(id, result), onProgress: (id, message) => told.push([id, message]),
  });
  const run = (id, more = {}) => calls.run({ id, tool: 'analysis_run', args: {}, agent: 'Claude Code', connection: CONNECTION, ...more });
  const long = run('a1');
  jobs = [{ id: 'job', words: `${quoteName('T cells')}: 96% · <1 s left` }];
  look();
  assert.deepEqual(told, [['a1', '"T cells": 96% · <1 s left']], 'as a person reads it');
  calls.detach('a1');
  jobs = [{ id: 'job', words: 'Marker genes: 60%' }];
  look();
  assert.equal(told.length, 1, 'nobody waits for it');
  const quiet = run('a2', { progress: false });
  jobs = [{ id: 'other', words: 'Clustering: 5%' }];
  look();
  assert.equal(told.length, 1);
  calls.cancel('a2');
  await quiet;
  calls.destroy();
  assert.equal(sent.results.has('a2'), true);
  void long;
});

test('destroyed: a call is answered at once and nothing runs', async () => {
  const { calls, seen, sent } = setup();
  calls.destroy();
  await calls.run({ id: 'a1', tool: 'color_by', args: { field: 'x' }, agent: 'Claude Code', connection: CONNECTION });
  assert.equal(seen.length, 0);
  assert.equal(sent.results.get('a1').isError, true);
});

test('what the person did since a connection\'s last call is told with its next result, once; kept for the tab across a reload; another history shown is said', async () => {
  const { makePage } = await import('./history-fake-page.mjs');
  const { plainSentence } = await import('../assets/js/app/actions/targets/names.js');
  const { dispatcher, history, step } = await makePage();
  const stored = new Map();
  const seenStore = { get: key => stored.get(key) ?? null, set: (key, value) => stored.set(key, value) };
  // One engine per page life: a reload makes a new one, which reads what the tab kept.
  const engine = () => {
    const results = new Map();
    const calls = createAgentCalls({
      actions: dispatcher, kind: 'local', history: { current: () => history }, seenStore,
      onResult: (id, result) => results.set(id, result),
    });
    const call = async (id, tool, args = {}) => {
      await calls.run({ id, tool, args, agent: 'Claude Code', connection: CONNECTION });
      return results.get(id).content.map(item => plainSentence(item.text)).join('\n');
    };
    return { calls, call };
  };
  const SINCE = /\[Cellucid: Since your last turn/;
  let page = engine();
  assert.doesNotMatch(await page.call('c1', 'a_set', { v: 2 }), SINCE, 'a first call has nothing to be told');
  assert.doesNotMatch(await page.call('c2', 'b_inc'), SINCE, 'its own steps are no news');
  // The person acts between calls: told once, with the next result.
  await step('cam.set', { v: 4 });
  const told = await page.call('c3', 'b_inc');
  assert.match(told, /\[Cellucid: Since your last turn the history changed: The person's step "cam 4" is now in effect\./);
  assert.doesNotMatch(await page.call('c4', 'b_inc'), SINCE, 'said once');
  // The person undoes the connection's last step; the tab reloads (a new engine): still told.
  await history.undo();
  page.calls.destroy();
  page = engine();
  assert.match(await page.call('c5', 'cam_set', { v: 1 }), /Your step "b \+ 1" was undone \(kept for redo, no longer in effect\)/);
  // Another history shown (a history started by the person): which one, and what is in effect there.
  await history.startHistory({ start: 'shown', name: 'Second look' });
  assert.match(await page.call('c6', 'b_inc'), /\[Cellucid: Since your last turn the person changed what is shown: the history shown is now "Second look" \(it was "[^"]+"\); no step is in effect there yet\./);
  // A record the tab kept that is not one is ignored (nothing told, no failure).
  for (const key of stored.keys()) stored.set(key, '{"seen": {"history": 3}, "turns": []}');
  page.calls.destroy();
  page = engine();
  assert.doesNotMatch(await page.call('c7', 'b_inc'), SINCE);
  page.calls.destroy();
});

test('each call goes to the tab the person used last: the first answer names its dataset, and the first from another tab says it is another, there and back, across a reload; the tab\'s own news stays told', async () => {
  const { makePage } = await import('./history-fake-page.mjs');
  const { plainSentence } = await import('../assets/js/app/actions/targets/names.js');
  const { CONNECTION_SECONDS } = await import('../relay/pairing.js');
  const mapStore = () => {
    const kept = new Map();
    return { kept, getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  };
  // What every tab of the browser shares, and the time.
  const shared = mapStore();
  let now = 1_000;
  /** A tab showing `name`; `reload` makes its engine anew, over what the tab and the browser kept. */
  const tab = async name => {
    const { dispatcher, history, step } = await makePage({ dataset: { id: name, name } });
    const own = mapStore();
    const results = new Map();
    const engine = () => createAgentCalls({
      actions: dispatcher, kind: 'connector', history: { current: () => history }, now: () => now,
      seenStore: { get: own.getItem, set: own.setItem }, lastAnswers: createLastAnswers({ storage: shared, now: () => now }),
      onResult: (id, result) => results.set(id, result),
    });
    let calls = engine();
    let calling = 0;
    return {
      step,
      reload() { calls.destroy(); calls = engine(); },
      async call(connection = 'grant-1') {
        const id = `c${++calling}`;
        await calls.run({ id, tool: 'b_inc', args: {}, agent: 'Claude', connection: { id: connection, client: 'Claude', host: 'claude.ai', known: true } });
        // What is said of the tab and of the history; not the person's settings.
        return results.get(id).content.flatMap(item => plainSentence(item.text).split('\n')).filter(line => /^\[Cellucid: (?:The Cellucid tab|This answer|Since)/.test(line)).join('\n');
      },
      destroy: () => calls.destroy(),
    };
  };
  const [a, b] = [await tab('Blood'), await tab('Lung')];
  assert.match(await a.call(), /^\[Cellucid: The Cellucid tab that answers you shows the history "[^"]+" of the dataset "Blood"\.\]$/);
  assert.equal(await a.call(), '', 'said once');
  assert.match(await b.call(), /^\[Cellucid: This answer is from another tab than your last one: this tab shows the history "[^"]+" of the dataset "Lung"\./);
  assert.equal(await b.call(), '', 'said once');
  // Back in the first tab, where the person took a step meanwhile: both are told.
  await a.step('cam.set', { v: 4 });
  const back = await a.call();
  assert.match(back, /This answer is from another tab than your last one: this tab shows the history "[^"]+" of the dataset "Blood"\./);
  assert.match(back, /Since your last turn the history changed: The person's step "cam 4" is now in effect\./);
  // A reload of the tab that answered last is no other tab; one of the other tab still is.
  a.reload();
  assert.equal(await a.call(), '');
  b.reload();
  assert.match(await b.call(), /another tab than your last one/);
  // Another connection has its own last answer.
  assert.match(await a.call('grant-2'), /^\[Cellucid: The Cellucid tab that answers you/);
  // What the browser shares is which history answered, and no name; a connection as old as the relay ends it is let go.
  const written = () => [...shared.kept.values()].join();
  assert.doesNotMatch(written(), /Blood|Lung/);
  assert.match(written(), /grant-1/);
  now += CONNECTION_SECONDS * 1000 + 1;
  await a.call('grant-2');
  assert.doesNotMatch(written(), /grant-1/);
  a.destroy();
  b.destroy();
});
