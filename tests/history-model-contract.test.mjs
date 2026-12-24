/**
 * The history's records (`assets/js/app/history/model.js`): the exact fields
 * of a history, a branch, a group, a step (of each kind: root, action,
 * outside, squashed), a note, a turn and a journal entry, the rules a whole
 * history keeps (groups, the recording switch), what a session's scope says
 * it holds, the name rule, the constructors, the sentences, and the JSON
 * Schema document Python and R build their reading model from, which must
 * say what the validators check. No step holds a picture.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BY_ORIGINS, FIRST_BRANCH_ID, HISTORY_LANE_COUNT, HISTORY_SENTENCES, HistoryModelError,
  JOURNAL_OPS, OUTSIDE_CHANGE_TYPE, ROOT_STEP_ID, STEP_KINDS, STEP_STATUSES, createBranch, createBy,
  createGroup, createJournalEntry, createNote, createStep, createHistory, createTurn, defaultName, emptyPatch,
  historyModelDocument, idOf, laneOf, nameKey, nameProblem, normalizeName, recordFields, squashedLabel, suffixedName,
  validateHistories, validateRecord, validateSession, validateHistory,
} from '../assets/js/app/history/model.js';
import { ACTION_ORIGINS } from '../assets/js/app/actions/dispatcher.js';
import { ACTION_READ_INPUTS } from '../assets/js/app/actions/catalog.js';
import { DOMAIN_IDS, METHOD_DOMAINS } from '../assets/js/app/actions/domains.js';
import { OUTSIDE_CHANGE_TYPE as STEP_TEXT_OUTSIDE } from '../assets/js/app/history/model.js';

const HISTORY_ID = 't-00000000-0000-4000-8000-000000000001';
const OTHER_ID = 't-00000000-0000-4000-8000-000000000002';
const hash = letter => letter.repeat(64);
// One hash a domain, whatever their number: its position as two hex digits, repeated.
const ROOT_VALUES = Object.fromEntries(DOMAIN_IDS.map((domain, index) => [domain, index.toString(16).padStart(2, '0').repeat(32)]));
const DATASET = { id: 'pbmc', name: 'PBMC 3k', cellOrder: null };
const START = createBy({ origin: 'startup' });
const PERSON = createBy({ origin: 'user' });
const CLAUDE = createBy({ origin: 'agent', agent: 'Claude', model: 'claude-sonnet-4-6', turn: 'turn-1' });

const NOTHING_CARRIED = Object.freeze({ notes: Object.freeze([]), bookmarks: Object.freeze([]) });
const step = (history, id) => history.steps.find(s => s.id === id);
const branch = (history, id) => history.branches.find(b => b.id === id);

/** Add a step below `parent` on `branch`, as the history appends one. */
function add(history, { parent, branch, type = 'color.by', label = 'Colored by cell_type', by = PERSON, touches = ['active-field'], at = 10 }) {
  const id = idOf('step', history.nextStep++);
  const outside = type === OUTSIDE_CHANGE_TYPE;
  const step = createStep({
    id, parent, branch, kind: outside ? 'outside' : 'action', type, params: { field: { source: 'obs', key: 'cell_type' } },
    v: outside ? null : 1, code: outside ? null : 'color_by("cell_type")', label, by, at,
    touches, before: Object.fromEntries(touches.map(d => [d, hash('a')])), after: Object.fromEntries(touches.map(d => [d, hash('b')])),
    reads: { cells: hash('c') },
  });
  history.steps.find(s => s.id === parent).children.push(id);
  history.steps.push(step);
  const owner = history.branches.find(b => b.id === branch);
  if (owner !== undefined) owner.tip = id;
  return step;
}

/**
 * A history with every kind of record: three branches (one nested), an agent
 * turn with a summary, notes by a person and an agent, a bookmark, an outside
 * change, a journal entry and a purged one.
 */
function sample() {
  const history = createHistory({ id: HISTORY_ID, name: 'History 1', dataset: DATASET, createdAt: 1, by: START, rootValues: ROOT_VALUES });
  add(history, { parent: 's0', branch: 'b0' });                                                         // s1
  add(history, { parent: 's1', branch: 'b0', type: 'filter.category.visibility', label: 'Hid alpha', by: CLAUDE, touches: ['filters'] }); // s2
  add(history, { parent: 's2', branch: 'b0', by: CLAUDE });                                             // s3
  const b1 = createBranch({ id: idOf('branch', history.nextBranch++), name: 'Without alpha', base: 's1', tip: 's1', createdAt: 20, by: PERSON });
  history.branches.push(b1);
  add(history, { parent: 's1', branch: 'b1', at: 20 });                                                 // s4
  add(history, { parent: 's4', branch: 'b1', at: 21 });                                                 // s5
  history.branches.push(createBranch({ id: idOf('branch', history.nextBranch++), name: 'Nested', base: 's4', tip: 's4', createdAt: 22, by: PERSON }));
  add(history, { parent: 's4', branch: 'b2', at: 22 });                                                 // s6
  add(history, {
    parent: 's3', branch: 'b0', type: OUTSIDE_CHANGE_TYPE, label: 'Changed outside the history',
    by: createBy({ origin: 'outside' }), touches: ['camera'],
  });                                                                                                   // s7
  history.headId = 's3';
  history.steps.find(s => s.id === 's3').bookmark = 'Before reclustering';
  history.turns.push(createTurn({ id: 'turn-1', by: CLAUDE, label: 'Hide alpha', startedAt: 11, branch: 'b0' }));
  history.notes.push(createNote({ id: idOf('note', history.nextNote++), text: 'T cell analysis', by: PERSON, at: 2 }));
  history.steps.find(s => s.id === 's2').notes.push(createNote({ id: idOf('note', history.nextNote++), text: 'Alpha are doublets.', by: CLAUDE, at: 12 }));
  b1.notes.push(createNote({ id: idOf('note', history.nextNote++), text: 'Try *without* alpha.', by: PERSON, at: 23 }));
  history.turns[0].notes.push(createNote({ id: idOf('note', history.nextNote++), text: 'Hid alpha.', by: CLAUDE, at: 13, fromReply: true }));
  // A group over the agent's whole turn (s2, s3), with a note.
  const group = createGroup({ id: idOf('group', history.nextGroup++), name: 'Alpha', createdAt: 14, by: PERSON });
  group.notes.push(createNote({ id: idOf('note', history.nextNote++), text: 'Alpha removed.', by: PERSON, at: 14 }));
  history.groups.push(group);
  for (const id of ['s2', 's3']) step(history, id).group = group.id;
  // A squashed step on the nested branch: what changed while recording was paused.
  const squashed = createStep({
    id: idOf('step', history.nextStep++), parent: 's6', branch: 'b2', kind: 'squashed',
    label: squashedLabel({ cause: 'paused', count: null, domains: ['Colors'] }), by: PERSON, at: 30, touches: ['colors'],
    before: { colors: hash('a') }, after: { colors: hash('b') },
    squashed: { cause: 'paused', count: null, by: [PERSON, createBy({ origin: 'host', host: 'python' })], carried: NOTHING_CARRIED },
  });
  step(history, 's6').children.push(squashed.id);
  history.steps.push(squashed);
  branch(history, 'b2').tip = squashed.id;
  const renamedBefore = { ...structuredClone(b1), name: 'Branch 1' };
  history.journal.push(createJournalEntry({
    id: idOf('journal', history.nextJournal++), op: 'branch.rename', at: 24, by: PERSON, label: 'Renamed branch "Branch 1" to "Without alpha"',
    before: { ...emptyPatch(), branches: [renamedBefore] }, after: { ...emptyPatch(), branches: [structuredClone(b1)] },
  }));
  history.journal.push({
    id: idOf('journal', history.nextJournal++), op: 'note.remove', at: 25, by: PERSON, label: 'Removed a note', before: null, after: null, purged: true,
  });
  return history;
}

function rejects(mutate, code) {
  const history = sample();
  mutate(history);
  assert.throws(() => validateHistory(history), { name: 'HistoryModelError', code });
}


import { plainSentence } from '../assets/js/app/actions/targets/names.js';

/** The history's sentences as a person reads them (an agent reads their names marked: `targets/names.js`). */
const SENTENCES = Object.fromEntries(Object.entries(HISTORY_SENTENCES).map(([key, say]) => [key, (...args) => plainSentence(say(...args))]));
const plainNameProblem = (...args) => {
  const problem = nameProblem(...args);
  return problem === null ? null : plainSentence(problem);
};

test('a history with every kind of record is valid, and stays valid through JSON', () => {
  const history = sample();
  assert.equal(validateHistory(history), history);
  assert.doesNotThrow(() => validateHistory(JSON.parse(JSON.stringify(history))));
  assert.doesNotThrow(() => validateHistories({ dataset: DATASET, activeHistory: HISTORY_ID, histories: [history] }));
  assert.deepEqual(history.steps.map(s => s.id), ['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'], 'steps in id order');
  assert.deepEqual(history.steps.map(s => s.kind), ['root', 'action', 'action', 'action', 'action', 'action', 'action', 'outside', 'squashed']);
  assert.ok(STEP_KINDS.every(kind => history.steps.some(s => s.kind === kind)), 'every kind of step');
  assert.ok(!recordFields('Step').includes('picture'), 'no step holds a picture (§3.15.7)');
});

test('a new history: root s0 on branch b0 "Main", shown, active and main, counters at the start', () => {
  const history = createHistory({ id: HISTORY_ID, name: 'History 1', dataset: DATASET, createdAt: 5, by: START, rootValues: ROOT_VALUES });
  assert.deepEqual(Object.keys(history), recordFields('History'));
  assert.equal(history.rootId, ROOT_STEP_ID);
  assert.equal(history.headId, ROOT_STEP_ID);
  assert.equal(history.activeBranch, FIRST_BRANCH_ID);
  assert.equal(history.mainBranch, FIRST_BRANCH_ID);
  assert.deepEqual(history.branches, [{
    id: 'b0', name: 'Main', base: null, tip: 's0', createdAt: 5, by: START, lane: 0, locked: false, archived: false, notes: [],
  }]);
  const [root] = history.steps;
  // The root records no action: it holds every field of a step but an action's sentence and views.
  assert.deepEqual(Object.keys(root), recordFields('Step').filter(key => key !== 'sentence' && key !== 'views'));
  assert.equal(root.label, 'Opened');
  assert.deepEqual(root.after, ROOT_VALUES);
  assert.deepEqual([history.nextStep, history.nextBranch, history.nextGroup, history.nextNote, history.nextJournal], [1, 1, 0, 0, 0]);
  assert.equal(root.kind, 'root');
  assert.equal(root.v, null);
  assert.deepEqual([history.paused, history.groups], [null, []]);
  const paused = createHistory({ id: OTHER_ID, name: 'History 2', dataset: DATASET, createdAt: 7, by: START, rootValues: ROOT_VALUES, recording: false });
  assert.deepEqual(paused.paused, { at: 7, by: [START], draft: null }, 'a history started with recording off is paused since it started, by whoever started it');
  assert.deepEqual(history.start, { kind: 'opened', from: null, report: null, mapping: null });
  const shown = createHistory({
    id: OTHER_ID, name: 'History 2', dataset: DATASET, createdAt: 5, by: PERSON, rootValues: ROOT_VALUES,
    start: { kind: 'shown', from: null, report: null, mapping: null },
  });
  assert.equal(shown.steps[0].label, 'Started from the state shown');
  assert.equal(shown.steps[0].by, PERSON);
});

test('the tree rules, each refused by its own code', () => {
  rejects(t => { step(t, 's1').children = ['s2']; }, 'history-step-parent-link');
  rejects(t => { step(t, 's6').branch = 'b1'; }, 'history-branch-line');
  rejects(t => { branch(t, 'b1').tip = 's4'; }, 'history-branch-tip');
  rejects(t => { step(t, 's4').branch = 'b2'; }, 'history-branch-line');
  rejects(t => { branch(t, 'b2').base = 's5'; }, 'history-branch-line');
  rejects(t => { branch(t, 'b2').base = 's6'; }, 'history-branch-fork-own');
  rejects(t => { branch(t, 'b1').base = null; }, 'history-branch-root');
  rejects(t => { t.branches.push(createBranch({ id: 'b3', name: 'Empty', base: 's3', tip: 's3', createdAt: 1, by: PERSON })); t.nextBranch = 4; },
    'history-branch-empty');
  rejects(t => { branch(t, 'b2').name = 'without  ALPHA'; }, 'history-value');
  rejects(t => { branch(t, 'b2').name = 'without ALPHA'; },
    'history-name-shared');
  rejects(t => { branch(t, 'b2').name = 'B7'; },
    'history-name-form');
  rejects(t => { step(t, 's5').bookmark = 'before Reclustering'; },
    'history-name-shared');
  rejects(t => { t.headId = 's5'; }, 'history-head-path');
  rejects(t => { t.activeBranch = 'b1'; branch(t, 'b1').archived = true; t.headId = 's1'; },
    'history-active-archived');
  rejects(t => { branch(t, 'b0').archived = true; }, 'history-main-archived');
  rejects(t => { t.mainBranch = 'b9'; }, 'history-main-branch');
  rejects(t => { t.nextStep = 6; }, 'history-id-past-next');
  rejects(t => { t.steps.reverse(); }, 'history-id-order');
  rejects(t => { t.steps[0].by = PERSON; }, 'history-root-by');
  rejects(t => { step(t, 's3').by = { ...CLAUDE, turn: 'turn-2' }; },
    'history-step-turn');
  rejects(t => { t.turns.push(createTurn({ id: 'turn-9', by: { ...CLAUDE, turn: 'turn-9' }, label: 'Nothing', startedAt: 1, branch: 'b0' })); },
    'history-turn-empty');
  rejects(t => { t.turns[0].branch = 'b7'; }, 'history-turn-branch');
  rejects(t => { step(t, 's5').notes.push({ ...t.notes[0] }); }, 'history-id-twice');
  rejects(t => { t.removed = { at: 30, by: PERSON }; },
    'history-removed-journal');
  rejects(t => { t.journal.reverse(); }, 'history-id-order');
});

test('groups: consecutive steps of one branch, whole turns, one level, unique names', () => {
  rejects(t => { step(t, 's3').group = null; }, 'history-group-turn');
  rejects(t => { step(t, 's2').group = null; }, 'history-group-turn');
  // The turn acting again after someone else's step (s7, outside) starts a new run: the group need not take it.
  const resumed = sample();
  add(resumed, { parent: 's7', branch: 'b0', by: CLAUDE });
  assert.doesNotThrow(() => validateHistory(resumed));
  rejects(t => { step(t, 's4').group = 'g0'; }, 'history-group-run');
  rejects(t => {
    for (const id of ['s2', 's3']) step(t, id).group = null;
    for (const id of ['s4', 's6']) step(t, id).group = 'g0';
  }, 'history-group-run');
  rejects(t => { for (const id of ['s2', 's3']) step(t, id).group = null; }, 'history-group-empty');
  rejects(t => { step(t, 's5').group = 'g7'; }, 'history-step-group');
  rejects(t => { t.steps[0].group = 'g0'; }, 'history-step-root-action');
  rejects(t => { t.nextGroup = 0; }, 'history-id-past-next');
  rejects(t => {
    t.groups.push(createGroup({ id: 'g1', name: 'alpha', createdAt: 1, by: PERSON }));
    t.nextGroup = 2;
    step(t, 's5').group = 'g1';
  }, 'history-name-shared');
  rejects(t => { t.groups[0].name = 'G3'; }, 'history-name-form');
  rejects(t => { t.groups[0].notes.push({ ...t.notes[0] }); }, 'history-id-twice');
  // A group over steps 4 and 5 of "Without alpha" holds them, whatever forks inside.
  const history = sample();
  history.groups.push(createGroup({ id: 'g1', name: 'Without', createdAt: 1, by: PERSON }));
  history.nextGroup = 2;
  for (const id of ['s4', 's5']) step(history, id).group = 'g1';
  assert.doesNotThrow(() => validateHistory(history));
  // A group may hold a person's steps around a whole turn.
  step(history, 's1').group = 'g0';
  assert.doesNotThrow(() => validateHistory(history));
});

test('steps of each kind; the squashed step and the recording switch', () => {
  rejects(t => { step(t, 's1').kind = 'squashed'; }, 'history-step-squashed');
  rejects(t => { step(t, 's1').v = null; }, 'history-step-action-version');
  rejects(t => { step(t, 's1').v = 0; }, 'history-value');
  rejects(t => { step(t, 's7').v = 1; }, 'history-step-version-kind');
  // An action's step says it twice: its label (its history row) and its sentence (the methods text's); only it.
  rejects(t => { delete step(t, 's1').sentence; }, 'history-step-action-fields');
  rejects(t => { delete step(t, 's1').views; }, 'history-step-action-fields');
  rejects(t => { step(t, 's1').sentence = null; }, 'history-value');
  rejects(t => { step(t, 's7').sentence = 'Changed outside the history'; }, 'history-step-action-fields');
  rejects(t => { step(t, 's7').views = ['View 2']; }, 'history-step-action-fields');
  rejects(t => { step(t, 's0').sentence = 'Opened'; }, 'history-step-root-action');
  rejects(t => { step(t, 's7').kind = 'action'; },
    'history-step-outside-kind');
  rejects(t => { step(t, 's1').kind = 'root'; }, 'history-step-root-kind');
  rejects(t => { t.steps[0].kind = 'action'; }, 'history-step-root-kind');
  rejects(t => { step(t, 's8').type = 'color.by'; },
    'history-step-squashed-action');
  rejects(t => { step(t, 's8').squashed.count = 3; },
    'history-squash-count');
  rejects(t => { step(t, 's8').squashed.by = []; }, 'history-squash-by');
  rejects(t => { step(t, 's8').squashed.by = [PERSON, PERSON]; }, 'history-by-twice');
  rejects(t => { step(t, 's8').squashed.cause = 'merged'; },
    'history-value');
  rejects(t => { step(t, 's8').squashed = null; }, 'history-step-squashed');
  rejects(t => { t.paused = { at: 40, by: [], draft: null }; }, 'history-pause-by');
  rejects(t => { t.paused = { at: 40, by: [PERSON, PERSON], draft: null }; }, 'history-by-twice');
  rejects(t => { t.paused = { at: 40, by: [PERSON], draft: { nowhere: hash('a') } }; }, 'history-unknown-field');
  rejects(t => { t.recording = false; }, 'history-unknown-field');
  const paused = sample();
  paused.paused = { at: 40, by: [PERSON, createBy({ origin: 'host', host: 'r' })], draft: { colors: hash('d'), camera: hash('e') } };
  assert.doesNotThrow(() => validateHistory(paused), 'a paused history keeps the draft of what differs, as values');
  paused.paused = { at: null, by: [PERSON], draft: null };
  assert.doesNotThrow(() => validateHistory(paused), 'a file shared without times keeps no time of the pause');
  rejects(t => { step(t, 's8').squashed.carried = { notes: [], bookmarks: ['Kept'] }; },
    'history-squash-carried');
  const squashedSteps = { cause: 'steps', count: 6, by: [CLAUDE], carried: NOTHING_CARRIED };
  assert.deepEqual(validateRecord('Squash', squashedSteps), squashedSteps);
  assert.throws(() => validateRecord('Squash', { cause: 'share', count: null, by: [PERSON], carried: NOTHING_CARRIED }),
    { code: 'history-squash-by' });
  assert.equal(squashedLabel({ cause: 'paused', count: null, domains: ['Colors', 'Filters', 'Camera'] }), 'While paused: Colors, Filters, Camera');
  assert.equal(squashedLabel({ cause: 'steps', count: 6, domains: ['Camera'] }), 'Merged 6 steps: Camera');
  assert.equal(squashedLabel({ cause: 'clear', count: 14, domains: ['Highlights'] }), 'Fresh start: Highlights');
  assert.equal(squashedLabel({ cause: 'share', count: null, domains: ['Highlights'] }), 'Shared state');
  assert.throws(() => squashedLabel({ cause: 'other', count: null, domains: [] }), HistoryModelError);
});

test('the record rules, each refused with its path', () => {
  rejects(t => { step(t, 's1').extra = 1; }, 'history-unknown-field');
  rejects(t => { delete step(t, 's1').reads; }, 'history-missing-field');
  rejects(t => { step(t, 's2').by = { ...CLAUDE, agent: null }; }, 'history-by-agent');
  rejects(t => { step(t, 's1').by = { ...PERSON, model: 'gpt' }; }, 'history-by-model');
  rejects(t => { step(t, 's1').by = { ...PERSON, origin: 'host' }; }, 'history-by-host');
  rejects(t => { step(t, 's1').by = { ...PERSON, turn: 'turn-1' }; }, 'history-by-turn');
  rejects(t => { step(t, 's1').by = { ...PERSON, origin: 'robot' }; },
    'history-value');
  rejects(t => { step(t, 's7').by = PERSON; },
    'history-step-outside-by');
  rejects(t => { step(t, 's1').touches = ['active-field', 'cells']; },
    'history-step-touches-order');
  rejects(t => { step(t, 's1').after = { filters: hash('b') }; },
    'history-step-touches-values');
  rejects(t => { step(t, 's1').after = { 'active-field': 'b' }; }, 'history-value');
  rejects(t => { step(t, 's1').reads = { nowhere: hash('c') }; }, 'history-unknown-field');
  rejects(t => { step(t, 's1').status = 'unapplicable'; }, 'history-step-reason');
  rejects(t => { step(t, 's1').until = 1; }, 'history-step-time-order');
  rejects(t => { step(t, 's1').merged = 0; }, 'history-value');
  rejects(t => { step(t, 's1').bookmark = ' Padded'; }, 'history-value');
  rejects(t => { step(t, 's1').type = null; }, 'history-step-action-type');
  rejects(t => { t.steps[0].type = 'color.by'; }, 'history-step-root-action');
  rejects(t => { branch(t, 'b1').lane = HISTORY_LANE_COUNT; }, 'history-value');
  rejects(t => { t.turns[0].by = { ...CLAUDE, turn: 'turn-3' }; }, 'history-turn-id');
  rejects(t => { t.notes[0].fromReply = true; }, 'history-note-from-reply');
  rejects(t => { t.journal[1].before = emptyPatch(); },
    'history-journal-purge');
  rejects(t => { t.journal[0].after.history = { name: 'History 1' }; },
    'history-journal-history-fields');
  rejects(t => { t.journal[0].op = 'branch.merge'; }, 'history-value');
  rejects(t => { t.start = { kind: 'replay', from: null, report: null, mapping: null }; },
    'history-start-from');
  rejects(t => { t.id = 't-1'; }, 'history-value');
  rejects(t => { t.createdAt = Number.NaN; }, 'history-value');
});

/**
 * A squash in the middle of a branch with a fork at its last step: s1 → s2 →
 * s3 → s4 on Main, "Other" forking at s3 (s5). Squashing s2..s3 makes one
 * step with s3's id (the documented exception to ids never being reused):
 * s4 and s5 keep their parent, s2's note and both bookmarks are carried, and
 * the journal keeps the exact records it replaced.
 */
function squashedHistory({ squashAgain = false } = {}) {
  const history = createHistory({ id: HISTORY_ID, name: 'History 1', dataset: DATASET, createdAt: 1, by: START, rootValues: ROOT_VALUES });
  for (const parent of ['s0', 's1', 's2', 's3']) add(history, { parent, branch: 'b0' });
  history.branches.push(createBranch({ id: idOf('branch', history.nextBranch++), name: 'Other', base: 's3', tip: 's3', createdAt: 2, by: PERSON }));
  add(history, { parent: 's3', branch: 'b1' });
  step(history, 's2').notes.push(createNote({ id: idOf('note', history.nextNote++), text: 'Kept.', by: PERSON, at: 3 }));
  step(history, 's2').bookmark = 'Two';
  step(history, 's3').bookmark = 'Three';
  const replaced = ['s1', 's2', 's3'].map(id => structuredClone(step(history, id)));
  const squashed = createStep({
    id: 's3', parent: 's1', branch: 'b0', kind: 'squashed', label: squashedLabel({ cause: 'steps', count: 2, domains: ['Active field'] }),
    by: PERSON, at: 4, touches: ['active-field'], before: { 'active-field': hash('a') }, after: { 'active-field': hash('b') },
    squashed: { cause: 'steps', count: 2, by: [PERSON], carried: { notes: ['n0'], bookmarks: ['Two', 'Three'] } },
    notes: step(history, 's2').notes,
  });
  squashed.children = ['s4', 's5'];
  step(history, 's1').children = ['s3'];
  history.steps = history.steps.filter(s => s.id !== 's2' && s.id !== 's3');
  history.steps.splice(2, 0, squashed);
  history.journal.push(createJournalEntry({
    id: idOf('journal', history.nextJournal++), op: 'squash', at: 4, by: PERSON, label: 'Merged 2 steps: Active field',
    before: { ...emptyPatch(), steps: replaced }, after: { ...emptyPatch(), steps: [structuredClone(step(history, 's1')), structuredClone(squashed)] },
  }));
  if (squashAgain) {
    // Squashed again with the step after it: the count adds up (2 + 1).
    const again = ['s1', 's3', 's4'].map(id => structuredClone(step(history, id)));
    const merged = structuredClone(squashed);
    Object.assign(merged, { id: 's4', children: [] });
    merged.squashed.count = 3;
    step(history, 's1').children = ['s4'];
    step(history, 's4').parent = 's1';
    history.steps = history.steps.filter(s => s.id !== 's3' && s.id !== 's4');
    history.steps.splice(2, 0, merged);
    // s5 forked at s3, which this squash would leave without its parent: it is moved off for this case.
    history.steps = history.steps.filter(s => s.id !== 's5');
    history.branches = history.branches.filter(b => b.id !== 'b1');
    history.branches[0].tip = 's4';
    history.journal.push(createJournalEntry({
      id: idOf('journal', history.nextJournal++), op: 'squash', at: 5, by: PERSON, label: 'Merged 3 steps: Active field',
      before: { ...emptyPatch(), steps: again }, after: { ...emptyPatch(), steps: [structuredClone(step(history, 's1')), structuredClone(merged)] },
    }));
  }
  return history;
}

test('a squash in mid-branch: the last step\'s id, the fork after it untouched, notes and bookmarks carried, counts adding up', () => {
  const history = squashedHistory();
  assert.equal(validateHistory(history), history);
  assert.deepEqual(history.steps.map(s => s.id), ['s0', 's1', 's3', 's4', 's5'], 's2 is gone; s3 now names the squashed step');
  assert.deepEqual([step(history, 's4').parent, step(history, 's5').parent, branch(history, 'b1').base], ['s3', 's3', 's3'], 'the fork at the range\'s end keeps its parent');
  assert.doesNotThrow(() => validateHistory(squashedHistory({ squashAgain: true })));
  const refused = (mutate, code) => {
    const broken = squashedHistory();
    mutate(broken.journal[0]);
    assert.throws(() => validateHistory(broken), { name: 'HistoryModelError', code });
  };
  refused(e => { e.after.steps[1].squashed.count = 3; }, 'history-squash-count-sum');
  refused(e => { e.after.steps[1].id = 's2'; }, 'history-squash-id');
  refused(e => { e.after.steps[1].squashed.carried.bookmarks = ['Three']; }, 'history-squash-bookmarks');
  refused(e => { e.after.steps[1].children = ['s4']; }, 'history-squash-links');
  refused(e => { e.before.steps[2].branch = 'b1'; }, 'history-squash-run');
  refused(e => { e.after.steps[1].group = 'g0'; }, 'history-squash-groups');
  // Carried bookmarks are bookmarks of the history: unique with every other.
  const clash = squashedHistory();
  step(clash, 's4').bookmark = 'two';
  assert.throws(() => validateHistory(clash), { code: 'history-name-shared' });
  const lost = squashedHistory();
  step(lost, 's3').notes = [];
  assert.throws(() => validateHistory(lost), { code: 'history-squash-note-held' });
});

test('a squash whose range\'s parent is itself a squashed step: the step it made is the one with a new squash', () => {
  // s0 → s1 → s2 → s3 → s4; squash s1..s1 (s1 squashed, count 1), then s2..s4 (into s4, count 3), whose parent is s1.
  const history = createHistory({ id: HISTORY_ID, name: 'History 1', dataset: DATASET, createdAt: 1, by: START, rootValues: ROOT_VALUES });
  for (const parent of ['s0', 's1', 's2', 's3']) add(history, { parent, branch: 'b0' });
  const squash = (from, to, count) => {
    const ids = history.steps.map(s => s.id);
    const range = ids.slice(ids.indexOf(from), ids.indexOf(to) + 1);
    const first = step(history, from);
    const last = step(history, to);
    const parent = step(history, first.parent);
    const before = [parent, ...range.map(id => step(history, id))].map(record => structuredClone(record));
    const made = createStep({
      id: to, parent: first.parent, branch: 'b0', kind: 'squashed', label: squashedLabel({ cause: 'steps', count, domains: ['Active field'] }),
      by: PERSON, at: first.at, touches: ['active-field'], before: { 'active-field': hash('a') }, after: { 'active-field': hash('b') },
      squashed: { cause: 'steps', count, by: [PERSON], carried: NOTHING_CARRIED },
    });
    made.children = [...last.children];
    parent.children = parent.children.map(child => (child === from ? to : child));
    history.steps = history.steps.filter(s => !range.includes(s.id) || s.id === to).map(s => (s.id === to ? made : s));
    history.journal.push(createJournalEntry({
      id: idOf('journal', history.nextJournal++), op: 'squash', at: 9, by: PERSON, label: made.label,
      before: { ...emptyPatch(), steps: before }, after: { ...emptyPatch(), steps: [structuredClone(parent), structuredClone(made)] },
    }));
  };
  squash('s1', 's1', 1);
  squash('s2', 's4', 3);
  history.branches[0].tip = 's4';
  assert.doesNotThrow(() => validateHistory(history));
  assert.deepEqual(history.steps.map(s => [s.id, s.kind]), [['s0', 'root'], ['s1', 'squashed'], ['s4', 'squashed']]);
  assert.equal(step(history, 's4').parent, 's1');
});

test('a group edit is journaled as which steps the group held (memberships), never its steps', () => {
  const history = sample();
  history.journal.push(createJournalEntry({
    id: idOf('journal', history.nextJournal++), op: 'group.extend', at: 30, by: PERSON, label: 'Extended the group "Alpha" to step 3',
    before: { ...emptyPatch(), memberships: [{ group: 'g0', from: 's2', to: 's2' }] },
    after: { ...emptyPatch(), memberships: [{ group: 'g0', from: 's2', to: 's3' }] },
  }));
  assert.doesNotThrow(() => validateHistory(history));
  rejects(t => { t.journal.push({ ...structuredClone(history.journal[2]), after: { ...emptyPatch(), memberships: [{ group: 'g0', from: 's3', to: 's2' }] } }); t.nextJournal = 3; },
    'history-membership-order');
  rejects(t => { t.journal.push({ ...structuredClone(history.journal[2]), after: { ...emptyPatch(), steps: [structuredClone(step(t, 's2'))] } }); t.nextJournal = 3; },
    'history-journal-group-steps');
  rejects(t => { t.journal.push({ ...structuredClone(history.journal[2]), after: { ...emptyPatch(), memberships: [{ group: 'g0', from: 's2', to: 's3' }, { group: 'g0', from: 's2', to: 's2' }] } }); t.nextJournal = 3; },
    'history-membership-twice');
});

test('a history and a session file keep their histories\' rules', () => {
  const one = sample();
  const two = { ...sample(), id: OTHER_ID, name: 'history  1' };
  assert.throws(() => validateHistories({ dataset: DATASET, activeHistory: HISTORY_ID, histories: [one, two] }),
    { code: 'history-value' });
  two.name = 'HISTORY 1';
  assert.throws(() => validateHistories({ dataset: DATASET, activeHistory: HISTORY_ID, histories: [one, two] }), { code: 'history-name-shared' });
  // A removed history keeps its name aside: a new one may take it.
  two.removed = { at: 30, by: PERSON };
  two.journal.push(createJournalEntry({
    id: idOf('journal', two.nextJournal++), op: 'remove', at: 30, by: PERSON, label: 'Removed the history "HISTORY 1"',
    before: { ...emptyPatch(), history: { removed: null } }, after: { ...emptyPatch(), history: { removed: { at: 30, by: PERSON } } },
  }));
  assert.doesNotThrow(() => validateHistories({ dataset: DATASET, activeHistory: HISTORY_ID, histories: [one, two] }));
  assert.throws(() => validateHistories({ dataset: DATASET, activeHistory: OTHER_ID, histories: [one, two] }), { code: 'history-active-removed' });
  assert.throws(() => validateHistories({ dataset: DATASET, activeHistory: HISTORY_ID, histories: [one, sample()] }), { code: 'history-id-twice' });

  const session = {
    createdAt: '2026-11-04T10:00:00.000Z',
    app: { version: '0.9.7', catalog: hash('d') },
    actions: [{ type: 'color.by', version: 1, params: hash('e') }, { type: 'filter.category.visibility', version: 1, params: hash('f') }],
    scope: {
      histories: [HISTORY_ID], branches: [{ history: HISTORY_ID, branches: ['b0', 'b1', 'b2'] }], content: 'history', results: 'include',
      intermediates: 'recompute', notes: true, chats: false, journal: true, times: 'exact', source: 'full', library: 'include',
    },
    datasetFingerprint: { datasetId: 'pbmc' }, source: null, requires: { obs: ['cell_type'], var: [] }, cells: null, genes: null,
    fieldValues: [{ key: 'cell_type', kind: 'category', digest: '0123456789abcdef' }], citation: null, computed: { results: [], scopes: {}, genes: {} }, library: [],
    activeHistory: HISTORY_ID, histories: [sample()], stale: [],
  };
  assert.equal(validateSession(session), session);
  // The steps stale at a head, as the history that wrote the file read them: each on the head's path, each input
  // one it read with its own cause, the step's cause the earliest of them.
  const reading = sample();
  step(reading, 's1').reads = { filters: hash('a') };
  const reason = 'Filters changed at step 2 ("Hid alpha").';
  const stale = { history: HISTORY_ID, step: 's1', cause: 's2', inputs: [{ input: 'filters', cause: 's2', during: false, reason }] };
  const naming = (...entries) => ({ ...session, histories: [reading], stale: entries });
  assert.ok(validateSession(naming(stale)));
  const refusedStale = [
    [{ ...stale, history: OTHER_ID }, 'history-stale-owner'],
    [{ ...stale, step: 's4' }, 'history-stale-step-path'],
    [{ ...stale, inputs: [] }, 'history-stale-inputs'],
    [{ ...stale, inputs: [stale.inputs[0], { ...stale.inputs[0], input: 'cells' }] }, 'history-stale-inputs-order'],
    [{ ...stale, inputs: [{ ...stale.inputs[0], input: 'camera' }] }, 'history-stale-input-read'],
    [{ ...stale, inputs: [{ ...stale.inputs[0], during: true }] }, 'history-stale-cause-order'],
    [{ ...stale, inputs: [{ ...stale.inputs[0], cause: 's1' }] }, 'history-stale-cause-path'],
    [{ ...stale, inputs: [{ ...stale.inputs[0], cause: null, during: true }] }, 'history-stale-input-during'],
    [{ ...stale, cause: 's3' }, 'history-stale-cause'],
  ];
  for (const [entry, code] of refusedStale) assert.throws(() => validateSession(naming(entry)), { code });
  assert.throws(() => validateSession(naming(stale, stale)), { code: 'history-stale-order' });
  step(reading, 's1').status = 'unapplicable';
  step(reading, 's1').reason = 'It could not be applied again.';
  assert.throws(() => validateSession(naming(stale)), { code: 'history-stale-step-applied' });
  // The computed results it names: by id and code, each element once, its values for every element or none, on a scope it holds.
  const element = (key, withValues) => ({
    slot: 'obs', key, modality: null, role: 'final',
    literals: withValues ? { form: 'column', kind: 'categorical', categories: ['0'], ordered: false } : null,
    arrays: withValues ? { codes: `Int8Array:3:${hash('1')}` } : null,
  });
  const result = (id, scope, elements, code = '') => ({ id: hash(id), code, scope, elements });
  const carrying = computed => ({ ...session, computed: { genes: {}, ...computed } });
  const scopes = { '0123456789abcdef': `Uint32Array:3:${hash('2')}` };
  assert.ok(validateSession(carrying({ results: [result('a', '0123456789abcdef', [element('leiden', true)]), result('b', null, [element('louvain', false)])], scopes })));
  assert.ok(validateSession(carrying({ results: [result('a', 'fedcba9876543210', [element('leiden', false)])], scopes: {} })), 'a recipe may name a scope the file does not hold');
  const [earlier, later] = ['0', '1'].map(digit => `leiden:${digit.repeat(16)}`);
  const coded = (...results) => validateSession(carrying({ results: results.map(([id, code]) => result(id, null, [element('leiden', false)], code)), scopes: {} }));
  assert.ok(coded(['a', ''], ['a', earlier], ['a', `${later} neighbors:${'2'.repeat(16)}`], ['b', earlier]), 'the values of one result by several codes are entries of their own');
  for (const entries of [[['b', ''], ['a', '']], [['a', later], ['a', earlier]], [['a', earlier], ['a', earlier]]]) {
    assert.throws(() => coded(...entries), { code: 'history-computed-order' });
  }
  for (const code of ['leiden', 'leiden:0', `${earlier}  ${later}`, null]) assert.throws(() => coded(['a', code]), { code: 'history-value' });
  assert.throws(() => validateSession(carrying({ results: [result('a', 'fedcba9876543210', [element('leiden', true)])], scopes })), { code: 'history-computed-scope-held' });
  assert.throws(() => validateSession(carrying({ results: [result('a', null, [element('leiden', true), element('louvain', false)])], scopes: {} })), { code: 'history-computed-values' });
  assert.throws(() => validateSession(carrying({ results: [result('a', null, [element('leiden', false), element('leiden', false)])], scopes: {} })), { code: 'history-computed-element-twice' });
  assert.throws(() => validateSession(carrying({ results: [result('a', null, [])], scopes: {} })), { code: 'history-computed-elements' });
  // Values stored by gene come with which genes they are, axis by axis, and nothing else does.
  const onGenes = (slot, modality, withValues) => ({ ...element('mt', withValues), slot, modality });
  const genesOf = (genes, ...elements) => validateSession(carrying({ results: [result('a', null, elements)], scopes: {}, genes }));
  const order = '0123456789abcdef';
  assert.ok(genesOf({ X: order, 'mod/rna/raw': order }, onGenes('varm', null, true), onGenes('raw.var', 'rna', true)));
  assert.ok(genesOf({}, onGenes('var', null, false)), 'a recipe carries no value a gene');
  for (const [genes, slot] of [[{}, 'var'], [{ raw: order }, 'var'], [{ X: order }, 'obs'], [{ X: 'genes' }, 'var']]) {
    assert.throws(() => genesOf(genes, onGenes(slot, null, true)), { code: 'history-computed-genes' });
  }
  assert.throws(() => validateSession({ ...session, scope: { ...session.scope, histories: [] } }), { code: 'history-scope-histories' });
  assert.throws(() => validateSession({ ...session, scope: { ...session.scope, branches: [{ history: HISTORY_ID, branches: ['b5'] }] } }), { code: 'history-scope-branch' });
  assert.throws(() => validateSession({ ...session, actions: [...session.actions].reverse() }), { code: 'history-session-actions-order' });
  assert.throws(() => validateSession({ ...session, actions: session.actions.slice(1) }), { code: 'history-session-actions' });
  assert.throws(() => validateSession({ ...session, actions: [...session.actions, { type: 'zoom.set', version: 1, params: null }] }), { code: 'history-session-actions' });
  // One stamp per version present: a step kept from another version of an action is stamped beside the current one.
  const mixed = sample();
  step(mixed, 's4').v = 2;
  assert.doesNotThrow(() => validateSession({
    ...session, histories: [mixed],
    actions: [{ type: 'color.by', version: 1, params: null }, { type: 'color.by', version: 2, params: hash('e') }, { type: 'filter.category.visibility', version: 1, params: hash('f') }],
  }));
  const drafted = sample();
  drafted.paused = { at: 40, by: [PERSON], draft: { colors: hash('d') } };
  assert.throws(() => validateSession({ ...session, histories: [drafted] }), { code: 'history-session-paused-draft' });
  assert.throws(() => validateSession({ ...session, scope: { ...session.scope, times: 'hours' } }), { code: 'history-value' });
  // What the scope leaves out, the file does not hold.
  assert.throws(() => validateSession({ ...session, scope: { ...session.scope, journal: false } }), { code: 'history-scope-journal' });
  assert.throws(() => validateSession({ ...session, scope: { ...session.scope, notes: false } }), { code: 'history-scope-notes' });
  const chatty = { ...sample(), chats: [['conv-1', { messages: [] }]] };
  assert.throws(() => validateSession({ ...session, histories: [chatty] }), { code: 'history-scope-chats' });
  assert.throws(() => validateSession({ ...session, scope: { ...session.scope, content: 'steps' } }), { code: 'history-scope-steps-results' });
  assert.throws(() => validateSession({ ...session, scope: { ...session.scope, content: 'steps', results: 'recompute', intermediates: 'include' } }), { code: 'history-scope-steps-results' });
  assert.throws(() => validateSession({
    ...carrying({ results: [result('a', null, [element('leiden', false)])], scopes: {} }),
    scope: { ...session.scope, content: 'steps', results: 'recompute' },
  }), { code: 'history-computed-scope' });
  assert.throws(() => validateSession({ ...session, scope: { ...session.scope, content: 'state' } }), { code: 'history-state-shape' });

  // Current state: one history of one branch, the root and the shared state, nothing else.
  const state = createHistory({ id: HISTORY_ID, name: 'History 1', dataset: DATASET, createdAt: null, by: PERSON, rootValues: ROOT_VALUES });
  const shared = createStep({
    id: idOf('step', state.nextStep++), parent: 's0', branch: 'b0', kind: 'squashed', label: 'Shared state', by: PERSON, at: null,
    touches: ['filters'], before: { filters: ROOT_VALUES.filters }, after: { filters: hash('f') },
    squashed: { cause: 'share', count: null, by: [], carried: NOTHING_CARRIED },
  });
  state.steps[0].children.push(shared.id);
  state.steps.push(shared);
  state.branches[0].tip = shared.id;
  state.headId = shared.id;
  const stateSession = {
    ...session, actions: [], histories: [state],
    scope: {
      histories: [HISTORY_ID], branches: [{ history: HISTORY_ID, branches: ['b0'] }], content: 'state', results: 'include',
      intermediates: 'recompute', notes: false, chats: false, journal: false, times: 'none', source: 'name',
    },
  };
  assert.equal(validateSession(stateSession), stateSession);
  state.headId = 's0';
  assert.throws(() => validateSession(stateSession), { code: 'history-state-steps' });
  state.headId = shared.id;
  // Privacy: a state names nobody.
  state.steps[1].by = createBy({ origin: 'agent', agent: 'Claude' });
  assert.throws(() => validateSession(stateSession), { code: 'history-state-by' });
  state.steps[1].by = PERSON;
  state.groups.push(createGroup({ id: 'g0', name: 'G', createdAt: null, by: PERSON }));
  state.nextGroup = 1;
  shared.group = 'g0';
  assert.throws(() => validateSession(stateSession), { code: 'history-state-records' });
});

test('names: stored form, key, what is refused, defaults and suffixes', () => {
  assert.equal(normalizeName('  Without  alpha\t'), 'Without alpha');
  assert.equal(normalizeName('Café\nnoir'), 'Café noir');
  assert.equal(normalizeName('﻿ 　'), '');
  assert.equal(nameKey('Without  ALPHA'), nameKey('without alpha'));
  assert.notEqual(nameKey('Without alpha'), nameKey('Without-alpha'));
  assert.equal(plainNameProblem('branch', ' \t '), 'A branch needs a name.');
  assert.equal(plainNameProblem('history', 'a\u0001b'), 'A history name cannot hold control characters.');
  assert.equal(plainNameProblem('branch', 'b2'), 'A branch cannot be called "b2": that is the form of a branch id. Choose another name.');
  assert.equal(plainNameProblem('branch', 'B12'), 'A branch cannot be called "B12": that is the form of a branch id. Choose another name.');
  assert.equal(plainNameProblem('branch', 'B2 cells'), null);
  assert.equal(plainNameProblem('branch', 'b02'), null, 'not an id: ids have no leading zero');
  assert.equal(plainNameProblem('bookmark', 'b2'), null, 'a bookmark is never named in place of an id');
  assert.equal(plainNameProblem('group', 'g2'), 'A group cannot be called "g2": that is the form of a group id. Choose another name.');
  assert.equal(plainNameProblem('group', 'QC'), null);
  assert.equal(plainNameProblem('history', 'T-cells'), null);
  assert.equal(plainNameProblem('history', HISTORY_ID.toUpperCase()),
    `A history cannot be called "${HISTORY_ID.toUpperCase()}": that is the form of a history id. Choose another name.`);
  assert.throws(() => plainNameProblem('step', 'x'), { code: 'history-name-kind' });
  assert.equal(defaultName('Branch', 3, ['Branch 3', 'branch  4']), 'Branch 5');
  assert.equal(defaultName('History', 2, []), 'History 2');
  assert.equal(suffixedName('History 1', 'shared', ['History 2']), 'History 1');
  assert.equal(suffixedName('History 1', 'shared', ['history 1']), 'History 1 (shared)');
  assert.equal(suffixedName('X', 'restored', ['X', 'x (restored)', 'X (restored 2)']), 'X (restored 3)');
});

test('the sentences the history\'s refusals say', () => {
  assert.equal(SENTENCES.nameTaken({ kind: 'branch', name: 'Without alpha', where: 'from step 2' }),
    'A branch is already called "Without alpha" (from step 2); choose another name.');
  assert.equal(SENTENCES.nameTaken({ kind: 'history', name: 'History 1' }), 'A history is already called "History 1"; choose another name.');
  assert.equal(SENTENCES.bookmarkTaken({ name: 'Before', step: 's12' }), 'Step 12 is already bookmarked "Before"; choose another name.');
  assert.equal(SENTENCES.mainBranch(), 'Make another branch main first.');
  assert.equal(SENTENCES.locked({ name: 'Main' }), '"Main" is locked; unlock it first.');
  assert.equal(SENTENCES.lockedStarted({ name: 'Main', started: 'Branch 5' }), '"Main" is locked; your change started "Branch 5".');
  assert.equal(SENTENCES.pending({ name: 'Without alpha', from: 'step 12' }), 'Next change starts "Without alpha" from step 12.');
  assert.equal(SENTENCES.moved({ name: 'X' }), 'The person is now on branch "X". Ask before continuing there, or call history_branch_switch.');
  assert.equal(SENTENCES.notAuthor(), 'Notes are edited by their author; add a reply note instead.');
  assert.equal(SENTENCES.notRevertible({ domains: ['Filters'] }), 'Later steps also change Filters; use Branch without this step.');
  assert.equal(SENTENCES.noBranch({ ref: 'Q', names: ['Main', 'Without alpha', 'Nested'] }),
    'There is no branch "Q"; the branches are "Main", "Without alpha" and "Nested".');
  assert.equal(SENTENCES.noStep({ step: 's9', history: 'History 1' }),
    'There is no step "s9" in the history "History 1"; history_get lists its steps.');
  assert.equal(SENTENCES.noTurn({ turn: 'turn-2', history: 'History 1', then: 'nothing to undo' }),
    'The history "History 1" has no record of the turn "turn-2": a turn is recorded with its first step, so one that only read or changed nothing has nothing to undo; history_summary lists the turns it has.');
  assert.equal(SENTENCES.noGroup({ ref: 'QC', names: [] }), 'There is no group "QC"; the history has no group.');
  assert.equal(SENTENCES.noGroup({ ref: 'Q', names: ['QC', 'Clustering'] }), 'There is no group "Q"; the groups are "QC" and "Clustering".');
  assert.equal(SENTENCES.notConsecutive({ from: 's4', to: 's9' }),
    'Steps 4 to 9 are not consecutive steps of one branch; group or squash a run of one branch\'s own steps.');
  assert.equal(SENTENCES.splitsTurn({ label: 'Find markers', from: 's3', to: 's7' }),
    'That would split the turn "Find markers"; a group holds whole turns: steps 3 to 7.');
  assert.equal(SENTENCES.inGroup({ step: 's5', name: 'QC' }), 'Step 5 is in the group "QC" already; extend it, or ungroup it first.');
  assert.equal(SENTENCES.forksInside({ names: ['Without alpha'], upTo: 's14' }),
    'The branch "Without alpha" starts inside: group instead, or squash up to step 14.');
  assert.equal(SENTENCES.forksInside({ names: ['A', 'B'], upTo: null }), '2 branches start inside ("A" and "B"): group instead.');
  assert.equal(SENTENCES.notOwnSteps(), 'An agent squashes only its own turn\'s steps; ask the person to squash the others.');
});

test('constructors refuse what the rules refuse', () => {
  assert.throws(() => createBy({ origin: 'agent' }), { code: 'history-by-agent' });
  assert.throws(() => createBy({ origin: 'host', host: 'julia' }), { code: 'history-value' });
  assert.deepEqual(createBy({ origin: 'host', host: 'r', turn: 'qc' }), { origin: 'host', agent: null, model: null, host: 'r', person: null, turn: 'qc' });
  assert.throws(() => createNote({ id: 'n0', text: 'x', by: PERSON, at: 1, fromReply: true }), { code: 'history-note-from-reply' });
  assert.throws(() => createNote({ id: 'n0', text: '', by: PERSON, at: 1 }), { code: 'history-value' });
  assert.throws(() => createStep({ id: 's1', parent: null }), { code: 'history-step-parent' });
  assert.throws(() => createBranch({ id: 'b1', name: 'Main ', base: 's0', tip: 's1', createdAt: 1, by: PERSON }), { code: 'history-value' });
  assert.equal(createBranch({ id: 'b9', name: 'x', base: 's0', tip: 's1', createdAt: 1, by: PERSON }).lane, 1);
  assert.equal(laneOf('b16'), 0);
  assert.throws(() => createTurn({ id: 'turn-2', by: PERSON, label: 'x', startedAt: 1, branch: 'b0' }), { code: 'history-turn-origin' });
  assert.throws(() => createJournalEntry({ id: 'j0', op: 'branch.rename', at: 1, by: PERSON, label: 'x', before: null, after: null }),
    { code: 'history-journal-purge' });
  assert.throws(() => idOf('turn', 1), { code: 'history-id-form' });
  assert.equal(idOf('group', 3), 'g3');
  assert.deepEqual(createGroup({ id: 'g0', name: 'QC', createdAt: 1, by: PERSON }), { id: 'g0', name: 'QC', createdAt: 1, by: PERSON, notes: [] });
  assert.throws(() => createGroup({ id: 'g0', name: ' QC', createdAt: 1, by: PERSON }), { code: 'history-value' });
  assert.throws(() => createStep({ id: 's1', parent: 's0', branch: 'b0', type: 'color.by', params: {}, label: 'x', by: PERSON, at: 1, touches: [], before: {}, after: {} }),
    { code: 'history-step-action-version' });
  assert.throws(() => createHistory({
    id: HISTORY_ID, name: 'R', dataset: DATASET, createdAt: 1, by: createBy({ origin: 'replay' }), rootValues: ROOT_VALUES,
    start: { kind: 'import', from: { dataset: { id: null, name: null }, history: { id: OTHER_ID, name: 'T' }, branch: null, step: null, file: null, saved: null }, report: null, mapping: null },
  }), { code: 'history-start-import-file' });
  const replayed = createHistory({
    id: HISTORY_ID, name: 'Replay of PBMC', dataset: DATASET, createdAt: 1, by: createBy({ origin: 'replay' }), rootValues: ROOT_VALUES,
    start: {
      kind: 'replay',
      from: { dataset: { id: 'other', name: 'Other' }, history: { id: OTHER_ID, name: 'History 1' }, branch: { id: 'b0', name: 'Main' }, step: 's4', file: null, saved: 'state-1' },
      report: [{ source: 's1', label: 'Hid alpha', outcome: 'unmatched', step: null, reason: 'There is no category "alpha".', missing: { kind: 'category', name: 'alpha', field: 'leiden' }, note: null }],
      mapping: { fields: [], categories: [{ field: 'cell_type', from: 'T cells', to: 'CD4 T' }], genes: [] },
    },
  });
  assert.equal(replayed.steps[0].label, 'Started a replay');
});

test('the shared vocabulary has one source', () => {
  assert.deepEqual(BY_ORIGINS, [...ACTION_ORIGINS, 'outside']);
  assert.deepEqual(STEP_STATUSES, ['applied', 'unapplicable']);
  assert.equal(STEP_TEXT_OUTSIDE, OUTSIDE_CHANGE_TYPE, 'step-text says the model\'s outside-change type');
  assert.deepEqual(recordFields('Reads'), ACTION_READ_INPUTS, 'a step records exactly what an action may declare it reads');
  assert.deepEqual(recordFields('DomainValues'), DOMAIN_IDS);
});

/**
 * A checker of the JSON Schema subset the document uses, so the document and
 * the validators are held to say the same.
 */
function schemaAccepts(document, schema, value) {
  if (schema.$ref !== undefined) return schemaAccepts(document, document.$defs[schema.$ref.slice('#/$defs/'.length)], value);
  if (schema.anyOf !== undefined) return schema.anyOf.some(sub => schemaAccepts(document, sub, value));
  if (schema.enum !== undefined) return schema.enum.includes(value);
  const types = schema.type === undefined ? null : [schema.type].flat();
  if (types === null) return true;
  const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) && types.includes('integer') ? 'integer' : typeof v);
  if (!types.includes(typeOf(value))) return false;
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) return false;
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) return false;
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return false;
    if (schema.maximum !== undefined && value > schema.maximum) return false;
  }
  if (Array.isArray(value)) {
    if (schema.prefixItems !== undefined) {
      return value.length === schema.prefixItems.length && schema.prefixItems.every((sub, i) => schemaAccepts(document, sub, value[i]));
    }
    return value.every(item => schemaAccepts(document, schema.items, item));
  }
  if (value !== null && typeof value === 'object' && schema.properties !== undefined) {
    if (schema.additionalProperties === false && Object.keys(value).some(key => !Object.hasOwn(schema.properties, key))) return false;
    if ((schema.required ?? []).some(key => !Object.hasOwn(value, key))) return false;
    return Object.entries(value).every(([key, item]) => schemaAccepts(document, schema.properties[key], item));
  }
  return true;
}

test('the document describes every record the validators check, field for field', () => {
  const document = historyModelDocument();
  assert.equal(document.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.ok(Object.keys(document.$defs).length > 0);
  for (const name of Object.keys(document.$defs)) {
    const def = document.$defs[name];
    assert.deepEqual(Object.keys(def.properties), recordFields(name), name);
    assert.equal(def.additionalProperties, false, name);
    assert.ok(def.required.every(key => recordFields(name).includes(key)), name);
    assert.equal(typeof def.description, 'string', name);
    for (const [key, property] of Object.entries(def.properties)) assert.equal(typeof property.description, 'string', `${name}.${key}`);
  }
  assert.deepEqual(document.$defs.Reads.required, [], 'every read input is optional');
  assert.deepEqual(document['x-journalOps'], JOURNAL_OPS);
  assert.deepEqual(document['x-domains'], DOMAIN_IDS);
  assert.deepEqual(document['x-methodDomains'], DOMAIN_IDS.filter(domain => METHOD_DOMAINS.has(domain)), 'the methods text\'s domains, in domain order');
  for (const pattern of Object.values(document['x-ids'])) {
    assert.doesNotMatch(pattern, /\\d|\\s|\(\?<|\(\?=/, 'patterns read the same in JavaScript, Python and R');
  }
  assert.deepEqual(JSON.parse(JSON.stringify(document)), document, 'plain JSON');

  const tree = JSON.parse(JSON.stringify(sample()));
  assert.ok(schemaAccepts(document, { $ref: '#/$defs/History' }, tree), 'the schema accepts what the validators accept');
  const history = { dataset: DATASET, activeHistory: HISTORY_ID, histories: [tree] };
  assert.ok(schemaAccepts(document, { $ref: '#/$defs/Histories' }, history));
  for (const [mutate, what] of [
    [t => { t.steps[1].by.origin = 'robot'; }, 'an unknown origin'],
    [t => { t.steps[1].extra = 1; }, 'an unknown field'],
    [t => { delete t.steps[1].reads; }, 'a missing field'],
    [t => { t.branches[1].lane = 8; }, 'a lane out of range'],
    [t => { t.id = 't-1'; }, 'a malformed history id'],
    [t => { t.steps[1].before = { nowhere: hash('a') }; }, 'an unknown domain'],
    [t => { t.steps[1].kind = 'merged'; }, 'an unknown step kind'],
    [t => { t.steps[1].picture = null; }, 'a picture'],
    [t => { t.groups[0].id = 'group 0'; }, 'a malformed group id'],
  ]) {
    const broken = JSON.parse(JSON.stringify(tree));
    mutate(broken);
    assert.equal(schemaAccepts(document, { $ref: '#/$defs/History' }, broken), false, `the schema refuses ${what}`);
    assert.throws(() => validateHistory(broken), HistoryModelError, `the validators refuse ${what}`);
  }
  assert.throws(() => validateRecord('Nothing', {}), { code: 'history-record-name' });
});
