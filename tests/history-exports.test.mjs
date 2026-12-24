/**
 * A history in words (`assets/js/app/history/exports/`): the pseudocode, the
 * methods paragraph and the printable report of history records made with
 * the model's own constructors (`app/history/model.js`) and validated whole:
 * a person's, an agent's and a notebook's steps, two groups, a bookmark,
 * notes on steps, a group, a branch and the history (its abstract), a camera
 * step, a change made outside an action, a step that no longer applies, a
 * squashed step of each cause (recording paused, steps merged, history
 * cleared, a state shared), the note and bookmark a merge kept (carried), and a second branch exported without being shown.
 * The golden history (`history-golden-fixture.test.mjs`) holds the same
 * exports byte for byte for Python and R. The script (`exports/script/`) is
 * made of the states the steps left, so its history here holds those.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createActionCatalog, defineAction, sentenceOf } from '../assets/js/app/actions/catalog.js';
import { DOMAIN_IDS, domainName } from '../assets/js/app/actions/domains.js';
import {
  createBranch, createBy, createGroup, createNote, createStep, createHistory, createTurn, squashedLabel, validateHistory,
} from '../assets/js/app/history/model.js';
import { historyPseudocode } from '../assets/js/app/history/exports/pseudocode.js';
import { methodsParagraph, methodsParts, numberRanges } from '../assets/js/app/history/exports/methods.js';
import {
  reportDocument, reportPictureDefaults, reportEntries,
} from '../assets/js/app/history/exports/report.js';
import {
  branchPath, groupRuns, originOf, originPhrase, parameterFacts, parameterValue, runHeadings, squashPhrase,
} from '../assets/js/app/history/exports/step-text.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { lowerFirst } from '../assets/js/utils/text-case.js';
import { historyScript } from '../assets/js/app/history/exports/script/index.js';
import { OTHER_NUMBERS } from '../assets/js/app/history/exports/script/computed.js';
import { ANALYSES } from '../assets/js/app/history/exports/script/analyses.js';
import { PACKAGES } from '../assets/js/app/history/exports/script/python.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { REFERENCE_PACKAGES } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';

const OBJECT = (properties, required = Object.keys(properties)) => ({
  type: 'object', additionalProperties: false, required, properties,
});
const FIELD = OBJECT({ source: { type: 'string', enum: ['obs', 'var'] }, key: { type: 'string', minLength: 1 } });

const definitions = [
  defineAction({
    type: 'color.by', title: 'Color by a field', summary: 'Color the cells by a field or a gene.', group: 'Coloring',
    params: OBJECT({ field: FIELD }), touches: ['active-field'], reads: [], effect: 'view',
    describe: p => `Colored by ${p.field.key}`, code: p => `color_by(${JSON.stringify(p.field.key)})`,
  }),
  defineAction({
    type: 'category.rename', title: 'Rename a category', summary: 'Give a category a new label.', group: 'Fields',
    params: OBJECT({ field: FIELD, from: { type: 'string', minLength: 1 }, to: { type: 'string', minLength: 1 } }),
    touches: ['field-overlays'], reads: [], effect: 'state',
    describe: p => `Renamed ${p.from} to ${p.to} in ${p.field.key}`,
    code: p => `rename_category(${JSON.stringify(p.field.key)}, ${JSON.stringify(p.from)}, ${JSON.stringify(p.to)})`,
  }),
  defineAction({
    type: 'filter.hide', title: 'Hide categories', summary: 'Hide categories of a field.', group: 'Filters',
    params: OBJECT({ field: FIELD, categories: { type: 'array', items: { type: 'string' }, minItems: 1 } }),
    touches: ['filters'], reads: [], effect: 'state',
    // Its label without the field (one line of a history row); its sentence, what the methods text says, with it.
    describe: p => `Hid ${p.categories.join(' and ')}`,
    sentence: p => `Hid ${p.categories.join(' and ')} in ${p.field.key}`,
    code: p => `hide_categories(${JSON.stringify(p.field.key)}, ${JSON.stringify(p.categories)})`,
  }),
  defineAction({
    type: 'highlight.cells', title: 'Highlight cells', summary: 'Highlight cells as a group.', group: 'Highlights',
    params: OBJECT({ name: { type: 'string', minLength: 1 }, cells: { type: 'array', items: { type: 'integer', minimum: 0 }, 'x-cells': true, minItems: 1 } }),
    touches: ['highlights'], reads: [], effect: 'state',
    describe: p => `Highlighted ${p.cells.length} cells as ${p.name}`, code: p => `highlight(${JSON.stringify(p.name)}, cells=[…${p.cells.length}])`,
  }),
  defineAction({
    type: 'camera.set', title: 'Move the camera', summary: 'Place the camera.', group: 'Camera',
    params: OBJECT({ at: { type: 'number' } }), touches: ['camera'], reads: [], effect: 'view', coalesce: () => 'camera',
    describe: () => 'Moved the camera', code: p => `camera(${p.at})`,
  }),
];
const catalog = createActionCatalog(definitions);

const T = 't-0b7c6f0e-3c1a-4a52-9d1e-5f2b8c4a7e10';
const START = Date.UTC(2026, 10, 3, 9, 0, 0);
const user = createBy({ origin: 'user' });
const claude = createBy({ origin: 'agent', agent: 'Claude', model: 'claude-sonnet-4-6', turn: 'turn-1' });
const python = createBy({ origin: 'host', host: 'python', turn: 'py-1' });
const outside = createBy({ origin: 'outside' });
const DATASET = { name: 'Suo fetal immune', cells: 841_922, genes: 33_538 };

let hashes = 0;
const hash = () => (++hashes).toString(16).padStart(64, '0');
const values = touches => [Object.fromEntries(touches.map(d => [d, hash()])), Object.fromEntries(touches.map(d => [d, hash()]))];

/**
 * The fixture history. Main: s1 color (person); QC group: s2 rename (person),
 * s3 hide (Claude; bookmarked, with a note); s4 camera; s5 a change made
 * outside an action (filters); s6 recording paused (colors, filters; by the
 * person and Python); s7 a notebook highlight that no longer applies; Figure
 * 2 group: s8 three steps merged (highlights), s9 color (bookmarked). Branch
 * "Fresh start" from s0: s10 the history cleared (fields and labels, filters).
 */
function fixtureHistory() {
  hashes = 0;
  let minute = 0;
  const tick = () => START + 60_000 * minute++;
  const roots = Object.fromEntries(DOMAIN_IDS.map(d => [d, hash()]));
  const history = createHistory({ id: T, name: 'Annotation', dataset: { id: 'suo', name: DATASET.name, cellOrder: null }, createdAt: tick(), by: user, rootValues: roots });
  const add = (fields) => {
    const definition = (fields.kind ?? 'action') === 'action' ? catalog.get(fields.type) : null;
    const [before, after] = values(fields.touches);
    const step = createStep({
      kind: 'action', v: definition ? definition.version : null, code: definition ? definition.code(fields.params) : null,
      label: definition ? definition.describe(fields.params) : fields.label,
      ...(definition ? { sentence: sentenceOf(definition, fields.params, null) } : {}), at: tick(), before, after, ...fields,
    });
    history.steps.find(s => s.id === fields.parent).children.push(step.id);
    history.steps.push(step);
    return step;
  };
  const field = key => ({ source: 'obs', key });
  add({ id: 's1', parent: 's0', branch: 'b0', type: 'color.by', params: { field: field('cell_type') }, by: user, touches: ['active-field'] });
  add({ id: 's2', parent: 's1', branch: 'b0', type: 'category.rename', params: { field: field('cell_type'), from: 'T', to: 'T cells' }, by: user, touches: ['field-overlays'], group: 'g0' });
  add({ id: 's3', parent: 's2', branch: 'b0', type: 'filter.hide', params: { field: field('cell_type'), categories: ['NK', 'B'] }, by: claude, touches: ['filters'], group: 'g0' });
  add({ id: 's4', parent: 's3', branch: 'b0', type: 'camera.set', params: { at: 3 }, by: user, touches: ['camera'] });
  add({ id: 's5', parent: 's4', branch: 'b0', kind: 'outside', type: 'history.outside-change', params: { domains: ['filters'] }, label: 'Changed outside the history', by: outside, touches: ['filters'] });
  const paused = { cause: 'paused', count: null, by: [user, createBy({ origin: 'host', host: 'python' })], carried: { notes: [], bookmarks: [] } };
  add({ id: 's6', parent: 's5', branch: 'b0', kind: 'squashed', label: squashedLabel({ ...paused, domains: ['Filters', 'Colors'] }), squashed: paused, by: user, touches: ['filters', 'colors'] });
  const flagged = add({ id: 's7', parent: 's6', branch: 'b0', type: 'highlight.cells', params: { name: 'Doublets', cells: [4, 8, 15] }, by: python, touches: ['highlights'] });
  flagged.status = 'unapplicable';
  flagged.reason = 'There is no category "T" in cell_type.';
  const merged = { cause: 'steps', count: 3, by: [user], carried: { notes: [], bookmarks: ['Raw highlights'] } };
  add({ id: 's8', parent: 's7', branch: 'b0', kind: 'squashed', label: squashedLabel({ ...merged, domains: ['Highlights'] }), squashed: merged, by: user, touches: ['highlights'], group: 'g1' });
  add({ id: 's9', parent: 's8', branch: 'b0', type: 'color.by', params: { field: field('leiden') }, by: user, touches: ['active-field'], group: 'g1' });
  const cleared = { cause: 'clear', count: 3, by: [user, claude], carried: { notes: [], bookmarks: [] } };
  add({ id: 's10', parent: 's0', branch: 'b1', kind: 'squashed', label: squashedLabel({ ...cleared, domains: ['Fields and labels', 'Filters'] }), squashed: cleared, by: user, touches: ['field-overlays', 'filters'] });
  history.nextStep = 11;

  history.branches = [
    { ...history.branches[0], tip: 's9' },
    createBranch({ id: 'b1', name: 'Fresh start', base: 's0', tip: 's10', createdAt: START, by: user }),
  ];
  history.nextBranch = 2;
  history.groups = [
    createGroup({ id: 'g0', name: 'QC', createdAt: START, by: user }),
    createGroup({ id: 'g1', name: 'Figure 2', createdAt: START, by: user }),
  ];
  history.nextGroup = 2;
  history.turns = [
    createTurn({ id: 'turn-1', by: claude, label: 'Hide NK and B', startedAt: START, branch: 'b0' }),
    createTurn({ id: 'py-1', by: python, label: 'Doublets', startedAt: START, branch: 'b0' }),
  ];
  let notes = 0;
  const note = (text, by) => createNote({ id: `n${notes++}`, text, by, at: START + 3_600_000 });
  history.notes = [note('Annotation of the fetal immune atlas: *T cells* first.', user), note('Second history note.', user)];
  history.steps.find(s => s.id === 's3').notes.push(note('NK and B are <not> of interest here.', claude));
  history.steps.find(s => s.id === 's3').bookmark = 'Filtered';
  history.steps.find(s => s.id === 's9').bookmark = 'Figure 2 done';
  history.groups[0].notes.push(note('Quality control first.', user));
  // The note of a step merged into s8, which s8 keeps (carried).
  const kept = note('Three lassos, one highlight.', user);
  const s8 = history.steps.find(s => s.id === 's8');
  s8.notes.push(kept);
  s8.squashed.carried.notes.push(kept.id);
  history.branches[0].notes.push(note('The main line.', user));
  history.nextNote = notes;
  history.headId = 's9';
  return validateHistory(history);
}

/** A "Current state" share: the dataset as opened and one squashed step. */
function sharedHistory() {
  hashes = 100;
  const roots = Object.fromEntries(DOMAIN_IDS.map(d => [d, hash()]));
  const history = createHistory({ id: T, name: 'Shared', dataset: { id: 'suo', name: DATASET.name, cellOrder: null }, createdAt: null, by: user, rootValues: roots });
  const [before, after] = values(['field-overlays', 'highlights']);
  const squashed = { cause: 'share', count: null, by: [], carried: { notes: [], bookmarks: [] } };
  const step = createStep({
    id: 's1', parent: 's0', branch: 'b0', kind: 'squashed', label: squashedLabel({ ...squashed, domains: [] }), by: user,
    at: null, touches: ['field-overlays', 'highlights'], before, after, squashed,
  });
  history.steps[0].children.push('s1');
  history.steps.push(step);
  history.branches = [{ ...history.branches[0], tip: 's1' }];
  history.headId = 's1';
  history.nextStep = 2;
  return validateHistory(history);
}

test('step text: who acted, parameter facts, domain names, squash phrases', () => {
  assert.deepEqual(originOf(user), { key: 'person', name: 'Person' });
  assert.deepEqual(originOf(claude), { key: 'claude', name: 'Claude' });
  assert.deepEqual(originOf(createBy({ origin: 'agent', agent: 'ChatGPT', turn: 't' })), { key: 'chatgpt', name: 'ChatGPT' });
  assert.deepEqual(originOf(createBy({ origin: 'agent', agent: 'Gemini', turn: 't' })), { key: 'agent', name: 'Gemini' });
  assert.deepEqual(originOf(createBy({ origin: 'host', host: 'r' })), { key: 'r', name: 'R' });
  assert.deepEqual(originOf(python), { key: 'python', name: 'Python' });
  assert.deepEqual(originOf(createBy({ origin: 'session' })), { key: 'session', name: 'Session' });
  assert.deepEqual(originOf(createBy({ origin: 'replay' })), { key: 'replay', name: 'Replay' });
  assert.deepEqual(originOf(createBy({ origin: 'startup' })), { key: 'start', name: 'Start' });
  assert.deepEqual(originOf(outside), { key: 'outside', name: 'Not recorded' });
  assert.equal(originPhrase(claude), 'an AI assistant (Claude, claude-sonnet-4-6) at the user\'s request');
  assert.equal(originPhrase(createBy({ origin: 'agent', agent: 'Claude', turn: 't' })), 'an AI assistant (Claude) at the user\'s request');
  assert.equal(originPhrase(python), 'a Python notebook through the Cellucid viewer API');
  assert.equal(originPhrase(outside), null);
  for (const id of DOMAIN_IDS) assert.ok(domainName(id).length > 0, id);
  assert.equal(new Set(DOMAIN_IDS.map(domainName)).size, DOMAIN_IDS.length, 'each domain has its own name');
  assert.throws(() => domainName('chat'), { code: 'state-domain-unknown' });

  assert.equal(squashPhrase({ cause: 'paused', count: null }), 'Changes made with recording paused');
  assert.equal(squashPhrase({ cause: 'steps', count: 3 }), '3 steps merged into one');
  assert.equal(squashPhrase({ cause: 'clear', count: 9 }), 'A fresh start from the state reached before the history was cleared');
  assert.equal(squashPhrase({ cause: 'share', count: null }), 'A shared state, received without its history');
  assert.throws(() => squashPhrase({ cause: 'later', count: null }), { code: 'step-squash-cause' });

  const schema = definitions[3].params;
  assert.deepEqual(parameterFacts({ cells: new Uint32Array(1234), name: 'Doublets' }, schema), [
    { label: 'Name', value: 'Doublets' },
    { label: 'Cells', value: '1,234 cells' },
  ]);
  assert.deepEqual(parameterFacts({ field: { source: 'var', key: 'CD3E' }, all_branches: true }), [
    { label: 'All branches', value: 'Yes' },
    { label: 'Field', value: 'CD3E (gene)' },
  ]);
  assert.deepEqual(parameterValue(['a', 'b', 'c', 'd', 'e', 'f', 'g']), {
    value: 'a, b, c, d, e and 2 more', title: 'a, b, c, d, e, f, g',
  });
  assert.equal(parameterValue(0.123456789).value, '0.123457');
  assert.equal(parameterValue(1500).value, '1,500');
  assert.equal(lowerFirst('Colored by cell_type'), 'colored by cell_type');
  assert.equal(lowerFirst('PCA computed on 2,000 genes'), 'PCA computed on 2,000 genes');
  assert.equal(numberRanges([5, 1, 2, 3, 8, 9]), '1–3, 5 and 8–9');
  assert.equal(numberRanges([4]), '4');
});

test('the path an export covers: what is shown, or any branch by id or name, up to any of its steps; runs of grouped steps', () => {
  const history = fixtureHistory();
  assert.deepEqual(branchPath(history).steps.map(s => s.id), ['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9']);
  assert.equal(branchPath(history).to, null);
  // With none named, what the history shows: no undone step, and the branch shown, whichever is main.
  const undone = branchPath({ ...history, headId: 's4' });
  assert.deepEqual([undone.branch.id, undone.to, undone.steps.map(s => s.id)], ['b0', 's4', ['s0', 's1', 's2', 's3', 's4']]);
  assert.equal(branchPath({ ...history, headId: 's4' }, { branch: 'Main' }).to, null, 'a branch named is covered to its tip');
  const other = branchPath({ ...history, activeBranch: 'b1', headId: 's10' });
  assert.deepEqual([other.branch.id, other.to, other.steps.map(s => s.id)], ['b1', null, ['s0', 's10']]);
  const fresh = branchPath(history, { branch: 'fresh START' });
  assert.equal(fresh.branch.id, 'b1');
  assert.deepEqual(fresh.steps.map(s => s.id), ['s0', 's10']);
  assert.deepEqual(branchPath(history, { branch: 'b0', to: 's4' }).steps.map(s => s.id), ['s0', 's1', 's2', 's3', 's4']);
  assert.equal(branchPath(history, { branch: 'b0', to: 's9' }).to, null, 'the tip is the whole branch');
  assert.throws(() => branchPath(history, { branch: 'Nope' }), error => error.code === 'step-branch-unknown'
    && ['Nope', 'Main', 'Fresh start'].every(name => error.message.includes(`"${name}"`)));
  assert.throws(() => branchPath(history, { branch: 'b1', to: 's4' }), { code: 'step-not-on-branch' });

  const runs = groupRuns(branchPath(history).steps.slice(1), history);
  assert.deepEqual(runs.map(run => [run.group?.name ?? null, run.steps.map(s => s.id)]), [
    [null, ['s1']], ['QC', ['s2', 's3']], [null, ['s4', 's5', 's6', 's7']], ['Figure 2', ['s8', 's9']],
  ]);
  assert.deepEqual(runHeadings(runs), ['Before QC', 'QC', 'After QC', 'Figure 2']);
  assert.deepEqual(runHeadings([{ group: null }]), [null], 'no group, no heading');

  // Two steps of one press between which another was made while the first ran: each stands where it read, its group told in two parts.
  const apart = { ...history, steps: history.steps.map(step => (step.id === 's9' ? { ...step, readAt: 's6' } : step)) };
  const parts = groupRuns(branchPath(apart).steps.slice(1), apart);
  assert.deepEqual(parts.slice(2).map(run => [run.group?.name ?? null, run.steps.map(s => s.id)]), [[null, ['s4', 's5', 's6']], ['Figure 2', ['s9']], [null, ['s7']], ['Figure 2', ['s8']]]);
  assert.deepEqual(runHeadings(parts).slice(2), ['After QC', 'Figure 2', 'After Figure 2', 'Figure 2']);
  assert.deepEqual(historyPseudocode({ history: apart }).match(/(?<=^# --- ).*(?= ---$)/gm), ['QC', 'end of QC', 'Figure 2', 'end of Figure 2', 'Figure 2', 'end of Figure 2']);
});

test('pseudocode: stored lines, group markers, bookmarks, each squash cause, outside and flagged steps as comments', () => {
  const history = fixtureHistory();
  assert.equal(historyPseudocode({ history, dataset: DATASET, version: '0.9.7' }), [
    '# Cellucid 0.9.7 · Suo fetal immune',
    '# History "Annotation", branch "Main": 9 steps',
    'color_by("cell_type")',
    '# --- QC ---',
    'rename_category("cell_type", "T", "T cells")',
    'hide_categories("cell_type", ["NK","B"])  # Claude',
    '# Bookmark: Filtered',
    '# --- end of QC ---',
    'camera(3)',
    '# Changed outside the history: Filters',
    '# Changes made with recording paused: Filters, Colors (values only)',
    '# No longer applies (There is no category "T" in cell_type.): highlight("Doublets", cells=[…3])',
    '# --- Figure 2 ---',
    '# 3 steps merged into one: Highlights (values only)',
    '# Bookmark: Raw highlights (on a step merged into this one)',
    'color_by("leiden")',
    '# Bookmark: Figure 2 done',
    '# --- end of Figure 2 ---',
    '',
  ].join('\n'));
  // Another branch, without showing it; and a branch up to a step.
  assert.equal(historyPseudocode({ history, branch: 'Fresh start', dataset: DATASET, version: '0.9.7' }), [
    '# Cellucid 0.9.7 · Suo fetal immune',
    '# History "Annotation", branch "Fresh start": 1 step',
    '# A fresh start from the state reached before the history was cleared: Fields and labels, Filters (values only)',
    '',
  ].join('\n'));
  assert.equal(historyPseudocode({ history, to: 's2' }), [
    '# Cellucid',
    '# History "Annotation", branch "Main" up to step 2: 2 steps',
    'color_by("cell_type")',
    '# --- QC ---',
    'rename_category("cell_type", "T", "T cells")',
    '# --- end of QC ---',
    '',
  ].join('\n'));
  assert.equal(historyPseudocode({ history: sharedHistory() }), [
    '# Cellucid',
    '# History "Shared", branch "Main": 1 step',
    '# A shared state, received without its history: Fields and labels, Highlights (values only)',
    '',
  ].join('\n'));
  assert.throws(() => historyPseudocode({ history: null }), { code: 'export-history' });
});

test('methods: the abstract opens it, groups are sections, squashed steps said plainly, counts close it', () => {
  const history = fixtureHistory();
  const text = methodsParagraph({
    history, catalog, version: '0.9.7', cellucidCitation: 'Inecik K. et al. (2026). Cellucid.',
    dataset: { ...DATASET, citation: 'Suo et al. 2022, Science', openCells: { open: 84_192, of: 841_922, method: 'blocks', seed: 0 } },
  });
  assert.equal(text, [
    'Annotation of the fetal immune atlas: *T cells* first.',
    'Single-cell data were explored interactively in Cellucid (version 0.9.7) [Inecik K. et al. (2026). Cellucid].'
      + ' The dataset “Suo fetal immune” (841,922 cells and 33,538 genes; Suo et al. 2022, Science) was opened on 84,192 of'
      + ' its 841,922 cells (10%), chosen in blocks of neighboring cells with seed 0. The 5 steps applied are listed below, in order.'
      + ' For steps 4–5, only the states they reached were kept, not the operations that led to them.'
      + ' 3 further steps only changed what is shown (the camera, colors, panels, display settings) and are not listed.'
      + ' 1 recorded step no longer applied after an earlier step was removed and is not included.'
      + ' The complete history, with every parameter, can be reopened from the accompanying Cellucid session file.',
    'QC\nThe following 2 steps were applied, in this order: (1) renamed T to T cells in cell_type; (2) hid NK and B in cell_type.'
      + ' Step 2 was taken by an AI assistant (Claude, claude-sonnet-4-6) at the user\'s request.',
    'After QC\nThe following 2 steps were applied, in this order: (3) filters changed outside the recorded steps;'
      + ' (4) changes made with recording paused (filters, colors). Step 4 was taken by a Python notebook through the Cellucid viewer API.',
    'Figure 2\nThe following 1 step was applied: (5) 3 steps merged into one (highlights).',
  ].join('\n\n'));
  const parts = methodsParts({ history, catalog, dataset: DATASET });
  assert.equal(parts.abstract, 'Annotation of the fetal immune atlas: *T cells* first.');
  assert.deepEqual(parts.paragraphs.map(p => p.heading), [null, 'QC', 'After QC', 'Figure 2']);
});

test('methods: an action that only shows is counted, a change undone is left out, and of two that set the same thing the later one is told', () => {
  /** A history of `did`: each step its action, its sentence, and the value of each domain it touched before and after it. */
  const textOf = did => {
    const history = { ...fixtureHistory(), notes: [], groups: [] };
    const from = history.steps.find(step => step.id === 's2');
    const steps = did.map(([type, sentence, changed, more = {}], at) => ({
      ...from, id: `s${at + 1}`, parent: `s${at}`, children: at === did.length - 1 ? [] : [`s${at + 2}`], group: null, type, params: {}, label: sentence, sentence,
      touches: Object.keys(changed), before: Object.fromEntries(Object.entries(changed).map(([id, [before]]) => [id, before])), after: Object.fromEntries(Object.entries(changed).map(([id, [, after]]) => [id, after])), ...more,
    }));
    history.steps = [{ ...history.steps[0], children: ['s1'] }, ...steps];
    history.branches = [{ ...history.branches[0], tip: `s${did.length}` }];
    return methodsParagraph({ history, catalog: getActionCatalog(), to: `s${did.length}` });
  };
  const listed = text => text.match(/\(\d+\) [^;.]+/g) ?? [];
  const hide = (what, from, to, more) => ['filter.category.visibility', `Hid ${what}`, { filters: [from, to] }, more];
  const show = (what, from, to) => ['filter.category.visibility', `Showed ${what}`, { filters: [from, to] }];
  // Ticked, unticked and ticked again: hidden once. What only opened, showed or colored is counted.
  const ticked = textOf([
    hide('true of outlier', 'all', 'outlier'), ['color.by', 'Colored by outlier', { 'active-field': ['a', 'b'] }], show('true of outlier', 'outlier', 'all'),
    ['analysis.open', 'Opened Marker genes', { analysis: ['x', 'y'] }], hide('true of outlier', 'all', 'outlier'),
    ['analysis.view.set', 'Opened More options of Marker genes', { analysis: ['y', 'z'] }], ['analysis.run', 'Ran Marker genes', { analysis: ['z', 'ran'] }],
  ]);
  assert.deepEqual(listed(ticked), ['(1) hid true of outlier', '(2) ran Marker genes']);
  assert.match(ticked, / 3 further steps only changed what is shown \(the camera, colors, panels, display settings\) and are not listed\. 2 further steps were undone or set again by a later one and are not listed\. /);
  // Two that came back together, one inside the other.
  assert.deepEqual(listed(textOf([
    hide('A', '0', 'A'), hide('B', 'A', 'AB'), show('B', 'AB', 'A'), show('A', 'A', '0'), hide('C', '0', 'C'),
  ])), ['(1) hid C']);
  // A result computed in between was computed of what was hidden then: every step is told.
  assert.equal(listed(textOf([
    hide('A', '0', 'A'), ['compute.pca', 'Computed PCA', { computed: ['c0', 'c1'] }], show('A', 'A', '0'),
  ])).length, 3);
  // So is a view kept in between, which holds the filters of then.
  assert.equal(listed(textOf([
    hide('A', '0', 'A'), ['view.keep', 'Kept the view', { views: ['v0', 'v1'] }], show('A', 'A', '0'),
  ])).length, 2);
  // The same setting twice is told as it was left, on the same views.
  const range = (text, from, to, more = {}) => ['filter.continuous.range', text, { filters: [from, to] }, { coalesceKey: 'filter.continuous.range:obs:n_genes', ...more }];
  assert.deepEqual(listed(textOf([
    range('Showed n_genes from 1 to 9', '0', '1'), ['color.by', 'Colored', { 'active-field': ['a', 'b'] }], range('Showed n_genes from 2 to 9', '1', '2'),
  ])), ['(1) showed n_genes from 2 to 9']);
  assert.equal(listed(textOf([
    range('Showed n_genes from 1 to 9', '0', '1', { views: ['View 1'] }), range('Showed n_genes from 2 to 9', '1', '2', { views: ['View 2'] }),
  ])).length, 2);
  // An action this version does not know is told: nothing says it only shows.
  assert.equal(listed(textOf([['shape.draw', 'Drew a shape', { highlights: ['0', '1'] }]])).length, 1);
});

test('methods: the seeds of the steps that drew random numbers are named, by seed', () => {
  const history = { ...fixtureHistory(), notes: [], groups: [] };
  const from = history.steps.find(step => step.id === 's2');
  const computed = [['compute.pca', { random_state: 0 }], ['compute.qc-metrics', { percent_top: [50] }], ['compute.leiden', { random_state: 0 }], ['filter.keep', { seed: 0 }], ['compute.liana', { seed: 1337 }]]
    .map(([type, params], at) => ({ ...from, id: `s${at + 1}`, parent: `s${at}`, children: at === 4 ? [] : [`s${at + 2}`], group: null, type, params, label: type, sentence: `Ran ${type}` }));
  history.steps = [{ ...history.steps[0], children: ['s1'] }, ...computed];
  history.branches = [{ ...history.branches[0], tip: 's5' }];
  const methods = steps => methodsParagraph({ history: steps, catalog, to: 's5' });
  assert.match(methods(history), /\(5\) ran compute\.liana\. The random draws of steps 1 and 3–4 used the seed 0, those of step 5 the seed 1337\. The complete history/);
  history.steps = history.steps.map(step => ({ ...step, params: step.params === null ? null : {} }));
  assert.doesNotMatch(methods(history), /seed/, 'and nothing is said where no step drew');
});

test('methods: another branch, a clear, a share, a path with no group, and none at all', () => {
  const history = fixtureHistory();
  assert.equal(methodsParagraph({ history, catalog, branch: 'b1', dataset: { name: 'Pancreas', cells: 3696 } }), [
    'Annotation of the fetal immune atlas: *T cells* first.',
    'Single-cell data were explored interactively in Cellucid. The dataset “Pancreas” (3,696 cells) was opened in full.'
      + ' The following 1 step was applied: (1) a fresh start from the state reached before the history was cleared'
      + ' (fields and labels, filters). Step 1 was taken by an AI assistant (Claude, claude-sonnet-4-6) at the user\'s request.'
      + ' For step 1, only the state it reached was kept, not the operations that led to it.'
      + ' The complete history, with every parameter, can be reopened from the accompanying Cellucid session file.',
  ].join('\n\n'));
  assert.equal(methodsParagraph({ history: sharedHistory(), catalog, dataset: { name: 'Pancreas' } }),
    'Single-cell data were explored interactively in Cellucid. The dataset “Pancreas” was opened in full.'
    + ' The following 1 step was applied: (1) a shared state, received without its history (fields and labels, highlights).'
    + ' For step 1, only the state it reached was kept, not the operations that led to it.'
    + ' The complete history, with every parameter, can be reopened from the accompanying Cellucid session file.');
  const bare = { ...fixtureHistory(), notes: [] };
  assert.match(methodsParagraph({ history: bare, catalog, to: 's2' }),
    /^Single-cell data were explored interactively in Cellucid\. The dataset was opened in full\. The step applied is listed below\. 1 further step only changed what is shown \(the camera, colors, panels, display settings\) and is not listed\. The complete/);
  assert.match(methodsParagraph({ history: bare, catalog, to: 's0' }),
    /The dataset was opened in full\. No recorded step changed the data, its annotation or what was computed\. The complete/);
  assert.throws(() => methodsParagraph({ history: null }), { code: 'export-history' });
});

test('report: abstract, notes, groups as headings, bookmarks, flags, picked pictures only, every text escaped', () => {
  const history = fixtureHistory();
  assert.deepEqual(reportPictureDefaults(history), ['s3', 's8', 's9'], 'the bookmarks (carried ones too) and the last step of each group');
  assert.deepEqual(reportPictureDefaults(history, { to: 's6' }), ['s3']);

  const sections = reportEntries({ history, catalog });
  assert.deepEqual(sections.map(s => [s.heading, s.entries.map(e => e.number)]), [
    ['Before QC', [1]], ['QC', [2, 3]], ['After QC', [4, 5, 6, 7]], ['Figure 2', [8, 9]],
  ]);
  const [s3] = sections[1].entries.slice(1);
  assert.deepEqual(s3, {
    id: 's3', number: 3, label: 'Hid NK and B', sentence: 'Hid NK and B in cell_type', kind: 'action', by: ['Claude'], at: s3.at,
    bookmarks: [{ name: 'Filtered', carried: false }],
    facts: [{ label: 'Action', value: 'Hide categories' }, { label: 'Field', value: 'cell_type' }, { label: 'Categories', value: 'NK, B' }],
    changed: ['Filters'], flag: null,
    notes: [{ text: 'NK and B are <not> of interest here.', by: 'Claude', at: START + 3_600_000, carried: false }],
  });
  const [, s5, s6, s7] = sections[2].entries;
  assert.equal(s5.flag, 'Changed outside the recorded steps. Only the state it reached is kept.');
  assert.deepEqual(s5.facts, [], 'an outside change has no action and no parameters');
  assert.deepEqual(s6.by, ['Person', 'Python'], 'everyone who acted while paused');
  assert.equal(s6.flag, 'Changes made with recording paused. Only the state it reached is kept, not the operations.');
  assert.deepEqual(s6.changed, ['Filters', 'Colors']);
  assert.equal(s7.flag, 'No longer applies: There is no category "T" in cell_type.');
  const s8 = sections[3].entries[0];
  assert.equal(s8.flag, '3 steps merged into one. Only the state it reached is kept, not the operations.');
  assert.deepEqual(s8.bookmarks, [{ name: 'Raw highlights', carried: true }]);
  assert.deepEqual(s8.notes.map(n => [n.text, n.carried]), [['Three lassos, one highlight.', true]]);

  const html = reportDocument({
    history, catalog, generatedAt: Date.UTC(2026, 10, 3, 12), version: '0.9.7', locale: 'en-GB',
    dataset: { name: 'Suo <fetal> immune', id: 'suo', cells: 841_922, genes: 33_538 },
    pictures: new Map([['s9', { src: 'data:image/png;base64,AAAA', alt: 'Views after step 9' }]]),
  });
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<title>History report · Suo &lt;fetal&gt; immune<\/title>/);
  assert.match(html, /<section><h2>Abstract<\/h2><p>Annotation of the fetal immune atlas: \*T cells\* first\.<\/p><\/section>/);
  assert.match(html, /<h2>Notes<\/h2><ul class="notes"><li>Second history note\. <span class="meta">· Person, [^<]+<\/span><\/li><li>The main line\./);
  assert.equal(html.match(/<li>\n<div class="step-head">/g).length, 9);
  assert.match(html, /<h3>QC <span class="meta">· 2 steps<\/span><\/h3><ul class="notes"><li>Quality control first\./);
  assert.match(html, /<h3>After QC <span class="meta">· 4 steps<\/span><\/h3>\n<ol/);
  assert.match(html, /<h3>Figure 2<\/h3><p>The following 1 step was applied/, 'the methods use the same headings');
  assert.doesNotMatch(html, /<p>Annotation of the fetal immune atlas[^<]*<\/p>[\s\S]*<h2>Methods<\/h2><p>Annotation/, 'the abstract is not repeated in the methods');
  assert.match(html, /<span class="step-bookmark">★ Filtered<\/span>/);
  // A step whose sentence says more than its label says it under its label.
  assert.match(html, /<span class="step-label">Hid NK and B<\/span>[\s\S]*?<p class="step-sentence">Hid NK and B in cell_type<\/p>/);
  assert.match(html, /<span class="step-bookmark" title="On a step merged into this one">★ Raw highlights \(merged\)<\/span>/);
  assert.match(html, /Three lassos, one highlight\. <span class="meta">· Person, on a merged step, /);
  assert.match(html, /NK and B are &lt;not&gt; of interest here\./);
  assert.match(html, /No longer applies: There is no category &quot;T&quot; in cell_type\./);
  assert.match(html, /Changes made with recording paused\. Only the state it reached is kept, not the operations\./);
  assert.match(html, /<span class="step-by">Person, Python<\/span>/);
  assert.match(html, /<dt>Cells<\/dt><dd>841,922<\/dd>/);
  assert.match(html, /<dt>Branch<\/dt><dd>Main<\/dd>/);
  assert.match(html, /<img src="data:image\/png;base64,AAAA" alt="Views after step 9"><figcaption>After step 9<\/figcaption>/);
  assert.equal(html.match(/<img /g).length, 1, 'only the pictures passed in');
  assert.match(html, /<pre># Cellucid 0\.9\.7 · Suo &lt;fetal&gt; immune\n/);
  assert.doesNotMatch(html, /<script/i, 'the report runs no code');

  const fresh = reportDocument({ history, branch: 'Fresh start', catalog, generatedAt: 0, picturesNote: 'No pictures.' });
  assert.match(fresh, /<dt>Branch<\/dt><dd>Fresh start<\/dd>/);
  assert.match(fresh, /<p class="note">No pictures\.<\/p>/);
  assert.doesNotMatch(fresh, /<h3>/, 'a path with no group has no headings');
  assert.match(fresh, /<span class="step-by">Person, Claude<\/span>/);
  const upTo = reportDocument({ history: { ...history, notes: [] }, to: 's0', catalog, generatedAt: 0 });
  assert.match(upTo, /No steps were taken\./);
  assert.match(upTo, /<dt>Branch<\/dt><dd>Main, up to step 0<\/dd>/);
  assert.doesNotMatch(upTo, /<h2>Abstract<\/h2>/);
  assert.throws(() => reportEntries({ history, catalog: null }), { code: 'export-catalog' });
});

// ------------------------------------------------------------- the script

const obs = key => ({ source: 'obs', key });
const NO_EDITS = { renamedFields: [], renamedCategories: [], deletedFields: [], userFields: [], categoryOrders: [] };
const element = (slot, key) => ({ slot, key, modality: null, about: {} });
const result = (id, method, params, elements, inputs) => ({
  id, method, asked: { params: { cells: 'visible', key_added: null, ...params } }, elements, summary: {},
  recipe: { method, params, inputs, keys: {}, scope: { cells: id, n: 90 } },
});
const file = (role, slot, key) => ({ role, slot, key, modality: null, from: { file: 'demo' }, columns: null });
const LEIDEN = result('r1', 'leiden', { resolution: 1, resolutions: null, restrict_to: null, n_iterations: 2, random_state: 0 },
  [element('obs', 'leiden_2'), element('uns', 'leiden_2')], [file('graph', 'obsp', 'connectivities')]);
const DOUBLETS = result('r2', 'scrublet', {
  batch_key: 'sample', expected_doublet_rate: 0.05, threshold: null, sim_doublet_ratio: 2, n_neighbors: null, n_prin_comps: 30, mean_center: true, normalize_variance: true, random_state: 0,
}, [element('obs', 'doublet_score_2'), element('obs', 'predicted_doublet_2'), element('uns', 'scrublet_2')], [file('matrix', 'X', null), file('samples', 'obs', 'sample')]);
const PUSHED = { id: 'r3', method: 'pushed', asked: { params: {} }, recipe: { method: 'pushed', params: {}, inputs: [], scope: { n: 100 } }, elements: [element('obsm', 'X_mine')], summary: {} };

/** The script of steps that each leave a state: `[action, what of the state is another value after it, the step it read its inputs at]`. */
function scriptOf(steps, options = {}) {
  hashes = 0;
  const states = new Map([['s0', { filters: { views: [[]] }, visibility: { views: [null] }, views: { focus: 0 }, 'field-overlays': NO_EDITS, computed: { results: [] }, highlights: { pages: [] } }]]);
  const roots = Object.fromEntries(DOMAIN_IDS.map(d => [d, hash()]));
  const history = createHistory({ id: T, name: 'Study', dataset: { id: 'demo', name: 'demo', cellOrder: null }, createdAt: START, by: user, rootValues: roots });
  steps.forEach(([type, change, readAt = null], index) => {
    const [parent, id] = [`s${index}`, `s${index + 1}`];
    const touches = DOMAIN_IDS.filter(domain => Object.hasOwn(change, domain));
    const [before, after] = values(touches);
    const step = createStep({ kind: 'action', id, parent, branch: 'b0', type, v: 1, code: `${type}()`, params: {}, label: `Step ${index + 1}`, sentence: `Step ${index + 1}`, by: user, at: START, touches, before, after, readAt });
    history.steps.at(-1).children.push(id);
    history.steps.push(step);
    states.set(id, { ...states.get(parent), ...change });
  });
  history.branches = [{ ...history.branches[0], tip: `s${steps.length}` }];
  history.headId = `s${steps.length}`;
  return historyScript({
    history, stateAt: (step, domain) => states.get(step)[domain] ?? null, catalog: getActionCatalog(), dataset: { name: 'demo', cells: 100, genes: 5 }, ...options,
  });
}
/** The lines under a step's heading. */
const blockOf = (text, step) => new RegExp(`^# ${step}\\. [^]*?(?=^# (?:\\d+\\. |The object))`, 'm').exec(text)[0];

test('script: each method runs on the cells shown then, writes the names Cellucid gave, and hands its results on', () => {
  const hidden = [{ field: obs('cell_type'), hidden: ['B'] }];
  const steps = [
    ['filter.hide-categories', { filters: { views: [hidden] } }],
    ['compute.leiden', { computed: { results: [LEIDEN] } }],
    ['category.rename', { 'field-overlays': { ...NO_EDITS, renamedCategories: [{ source: 'obs', field: 'leiden_2', category: '0', name: 'T cells' }] } }],
    ['filter.range', { filters: { views: [[...hidden, { field: obs('pct_mt'), range: { min: 1.25, max: 7.5 } }, { field: obs('leiden_2'), limits: [{ category: '1', count: 20, seed: 1 }] }]] } }],
    ['compute.scrublet', { computed: { results: [LEIDEN, DOUBLETS] } }],
  ];
  const { text, left, packages } = scriptOf(steps);
  const alone = scriptOf(steps.slice(0, 2));
  assert.match(blockOf(alone.text, 2), /adata = whole\[~whole\.obs\["cell_type"\]\.isin\(\["B"\]\)\]\.copy\(\)[^]*\nsc\.tl\.leiden\(adata,.*key_added="leiden_2"\)/);
  assert.ok(!alone.text.includes('of_session') && alone.packages.includes('igraph'));
  // A later step renames one of the clusters: another run numbers them otherwise, so Leiden is not
  // called, one line says why, and Cellucid's own clusters go on.
  assert.match(blockOf(text, 2), /^# 2\.[^\n]*\n#    Not here: [^\n]*leiden_2[^\n]*\n# sc\.tl\.leiden\(adata,.*\nknown = of_session\("s2"\)\nwhole\.obs\["leiden_2"\] = known\.obs\["leiden_2"\]\n/);
  assert.ok(!packages.includes('igraph'));
  assert.match(blockOf(text, 3), /^# 3.*\nwhole\.obs\["leiden_2"\] = renamed\(whole\.obs\["leiden_2"\], \{"0": "T cells"\}\)/);
  const last = blockOf(text, 5);
  assert.match(last, /whole\.obs\["pct_mt"\]\.between\(1\.25, 7\.5\)/);
  // scanpy writes fixed names, which here belong to the file: what stood there comes back.
  assert.match(last, /names = \{\("obs", "doublet_score"\): "doublet_score_2",[^]*kept = set_aside\(adata, names\)[^]*sc\.pp\.scrublet\([^]*name_apart\(adata, names, kept\)/);
  // The sample of a category's cells is Cellucid's own draw: named at its step and where the script opens.
  assert.deepEqual(left.map(({ step }) => step), [2, 5]);
  assert.ok(text.slice(0, text.indexOf('"""', 3)).includes('step 5') && last.includes('Not here'));
  assert.equal(text.match(/^def give_back/gm).length, 1);
  // Under names and summaries only, a range's bound may be one cell's value: left out, and said.
  const withheld = scriptOf(steps, { withheld: true });
  assert.ok(!withheld.text.includes('1.25') && !withheld.text.includes('7.5'));
  assert.equal(withheld.left.length, 3);
  // So may a cut's: the column is read from the session, whatever its parts are called.
  const cut = { userFields: [{ id: 'u1', key: 'score_parts', kind: 'category', categories: ['low', 'high'], codes: [0, 1], sourceField: { sourceKey: 'score', kind: 'obs' }, operation: { type: 'cut', edges: [16.125] } }], renamedFields: [], renamedCategories: [] };
  const cutSteps = [['field.cut', { 'field-overlays': cut }]];
  assert.match(scriptOf(cutSteps).text, /^adata\.obs\["score_parts"\] = pd\.cut\(adata\.obs\["score"\], \[-np\.inf, 16\.125, np\.inf\], labels=\["low", "high"\]\)$/m);
  const cutUntold = scriptOf(cutSteps, { withheld: true });
  assert.ok(!cutUntold.text.includes('16.125'));
  assert.match(cutUntold.text, /#    Not here: the bounds score_parts was cut at[^\n]*\nknown = of_session\("s1"\)\nadata\.obs\["score_parts"\] = known\.obs\["score_parts"\]/);
  // The cells shown at the end are taken where no computation read them, and a file is called by its own name.
  const shownOnly = scriptOf(steps.slice(0, 1), { dataset: { name: 'demo.h5ad' } });
  assert.match(shownOnly.text, /^FILE = "demo\.h5ad"[^]*^# The cells shown at the end\nadata = whole\[~whole\.obs\["cell_type"\]\.isin\(\["B"\]\)\]\.copy\(\)/m);
  // What the file is, is told by its name; what no line reads is named as the .h5ad to make of it.
  const opened = name => scriptOf([], { source: { kind: 'file', name } }).text;
  assert.match(opened('counts.H5'), /^FILE = "counts\.H5"[^]*sc\.read_10x_h5\(FILE\)\n\w+\.var_names_make_unique\(\)/m);
  assert.match(opened('atlas.zarr'), /^import anndata as ad$[^]*ad\.read_zarr\(FILE\)/m);
  for (const [name, made] of [['seurat.rds', 'seurat.h5ad'], ['big.h5ad.gz', 'big.h5ad']]) assert.match(opened(name), new RegExp(`^FILE = "${made}" +# .*${name}$`, 'm'));
  // Every step on every cell: one object, and nothing to give back.
  const every = scriptOf([['compute.leiden', { computed: { results: [{ ...LEIDEN, asked: { params: { ...LEIDEN.asked.params, cells: 'all' } } }] } }]]);
  assert.ok(!/\bwhole\b/.test(every.text.slice(every.text.indexOf('FILE ='))));
});

test('script: a group is named by its text, and the columns whose groups the steps name are called so: the file\'s as it is opened, one a step wrote before the first line that names it', () => {
  const flagged = { ...DOUBLETS, elements: DOUBLETS.elements.map(each => (each.key === 'predicted_doublet_2' ? { ...each, structure: 'obs.flags' } : each)) };
  // The file holds batch as the numbers 1, 2, 10, treated as yes and no, and dose under a name the person changed.
  const named = { ...NO_EDITS, renamedFields: [{ source: 'obs', key: 'dose', name: 'Dose' }], renamedCategories: [{ source: 'obs', field: 'batch', category: '10', name: 'Last' }] };
  const hidden = [{ field: obs('treated'), hidden: [false] }, { field: obs('score'), range: { min: 1, max: 2 } }];
  const within = result('r9', 'leiden', { resolution: 1, resolutions: null, restrict_to: { field: 'batch', categories: [1, 10] }, n_iterations: 2, random_state: 0 },
    [element('obs', 'leiden_R')], [file('graph', 'obsp', 'connectivities'), file('restricted', 'obs', 'batch')]);
  within.asked.params = { ...within.asked.params, restrict_to: { field: 'batch', categories: ['1', 'Last'] }, cells: { field: 'Dose', categories: ['0.5'] } };
  const { text } = scriptOf([
    ['category.rename', { 'field-overlays': named }],
    ['filter.hide-categories', { filters: { views: [hidden] } }],
    ['compute.scrublet', { computed: { results: [flagged] } }],
    ['compute.leiden', { computed: { results: [flagged, within] } }],
    ['filter.hide-categories', { filters: { views: [[...hidden, { field: obs('predicted_doublet_2'), hidden: [true] }]] } }],
  ]);
  const opened = text.slice(text.indexOf('\nwhole = '), text.indexOf('\n# 1. '));
  assert.match(opened, /\nfor name in \["batch", "sample", "treated", "dose"\]:\n    whole\.obs\[name\] = as_shown\(whole\.obs\[name\]\)/);
  assert.match(blockOf(text, 1), /renamed\(whole\.obs\["batch"\], \{"10": "Last"\}\)/);
  assert.match(blockOf(text, 3), /~whole\.obs\["treated"\]\.isin\(\["false"\]\)/);
  assert.match(blockOf(text, 4), /whole\[whole\.obs\["Dose"\]\.isin\(\["0\.5"\]\)\][^]*restrict_to=\("batch", \["1", "Last"\]\)/);
  // What a step wrote is given back to every cell first, and called so once.
  assert.match(text, /give_back\(adata, whole\)\n[^]*\nwhole\.obs\["predicted_doublet_2"\] = as_shown\(whole\.obs\["predicted_doublet_2"\]\)\n[^]*~whole\.obs\["predicted_doublet_2"\]\.isin\(\["true"\]\)/);
  assert.equal(text.match(/as_shown\(/g).length, 3, 'its own line, the two calls');
  // No step names a group, and a run is of no labeling: the file's columns stay as they are.
  const alone = { ...DOUBLETS, recipe: { ...DOUBLETS.recipe, params: { ...DOUBLETS.recipe.params, batch_key: null }, inputs: [DOUBLETS.recipe.inputs[0], file('samples', 'obs', null)] } };
  assert.ok(!scriptOf([['filter.range', { filters: { views: [[hidden[1]]] } }], ['compute.scrublet', { computed: { results: [alone] } }]]).text.includes('as_shown'));
});

test('script: a run reads the cells there were when it began, whatever was hidden or put on its page while it ran', () => {
  const page = labels => ({ pages: [{ id: 'p1', name: 'Odd', groups: labels.map((label, at) => ({ id: `g${at}`, label, enabled: true })) }] });
  const [first, more] = [{ field: obs('cell_type'), hidden: ['B'] }, { field: obs('sample'), hidden: ['s1'] }];
  const onPage = { ...DOUBLETS, asked: { params: { ...DOUBLETS.asked.params, cells: 'page:p1' } } };
  const { text } = scriptOf([
    ['filter.hide-categories', { filters: { views: [[first]] }, highlights: page(['Group 1']) }],
    ['filter.hide-categories', { filters: { views: [[first, more]] }, highlights: page(['Group 1', 'Group 2']) }],
    ['compute.leiden', { computed: { results: [LEIDEN] } }, 's1'],
    ['compute.scrublet', { computed: { results: [LEIDEN, onPage] } }, 's1'],
  ]);
  const titles = [...text.matchAll(/^# (\d+)\. Step (\d)/gm)].map(([, number, step]) => [number, step]);
  assert.deepEqual(titles, [['1', '1'], ['2', '3'], ['3', '4'], ['4', '2']]);
  assert.match(blockOf(text, 2), /adata = whole\[~whole\.obs\["cell_type"\]\.isin\(\["B"\]\)\]\.copy\(\)/);
  const third = blockOf(text, 3);
  assert.ok(third.includes('of_session("s1")') && third.includes('cellucid_highlight__Odd__Group_1') && !third.includes('Group_2'), third);
  assert.match(text, /# The cells shown at the end\n[^]*isin\(\["s1"\]\)/);
});

test('script: what only the session holds is read from it, once while it stays the same', () => {
  const pages = { pages: [{ id: 'p1', name: 'Odd', groups: [{ id: 'g1', label: 'Group 1', enabled: true }] }] };
  const onPage = { ...LEIDEN, asked: { params: { ...LEIDEN.asked.params, cells: 'page:p1' } } };
  const { text, left } = scriptOf([
    ['embedding.push', { computed: { results: [PUSHED] } }],
    ['highlight.add', { highlights: pages }],
    ['compute.leiden', { computed: { results: [PUSHED, onPage] } }],
    ['compute.scrublet', { computed: { results: [PUSHED, onPage, { ...DOUBLETS, asked: { params: { ...DOUBLETS.asked.params, cells: 'page:p1' } } }] } }],
  ]);
  assert.match(blockOf(text, 1), /known = of_session\("s1"\)\nadata\.obsm\["X_mine"\] = known\.obsm|known = of_session\("s1"\)\nwhole\.obsm\["X_mine"\] = known\.obsm/);
  // A session file opens on the history it was saved with: another of its histories is named, by its id.
  assert.match(text, /^SESSION = [^]*apply_cellucid_session_to_anndata\(known, SESSION, step=step/m);
  assert.match(scriptOf([['embedding.push', { computed: { results: [PUSHED] } }]], { inFile: T }).text, new RegExp(`\\(known, SESSION, history="${T}", step=step`));
  assert.match(blockOf(text, 3), /known = of_session\("s2"\)\nwhole\.obs\["cellucid_highlight__Odd__Group_1"\]/);
  assert.equal(text.match(/= of_session\(/g).length, 2);
  assert.deepEqual(left.map(({ step }) => step), [1]);
});

test('script: values are normalized by the total the run used: the file\'s own column, or the genes summed where the script made that column', () => {
  const scored = result('r4', 'score-genes', {
    gene_list: ['g0'], ctrl_size: 50, n_bins: 25, flavor: 'module', random_state: 0, values: 'normalized_log1p', target_sum: 10000, totals: { source: 'stored', key: 'total_counts' },
  }, [element('obs', 'score')], [file('matrix', 'X', null)]);
  const byColumn = scriptOf([['compute.score-genes', { computed: { results: [scored] } }]]).text;
  assert.match(byColumn, /^adata\.layers\["log1p_norm"\] = scipy\.sparse\.diags\(10000 \/ adata\.obs\["total_counts"\]\.to_numpy\(dtype=float\), dtype=np\.float32\) @ adata\.layers\["log1p_norm"\].*\nsc\.pp\.log1p\(adata, layer="log1p_norm"\)/m);
  assert.match(byColumn, /^import scipy$/m);
  assert.match(byColumn, /^sc\.tl\.score_genes\(adata, .*layer="log1p_norm"\)/m);
  const metrics = result('r5', 'qc-metrics', { matrix: null }, [element('obs', 'total_counts')], [file('matrix', 'X', null)]);
  const bySum = scriptOf([['compute.qc-metrics', { computed: { results: [metrics] } }], ['compute.score-genes', { computed: { results: [metrics, scored] } }]]).text;
  assert.match(bySum, /^sc\.pp\.normalize_total\(adata, target_sum=10000, layer="log1p_norm"\)$/m);
  assert.ok(!bySum.includes('scipy.sparse'));
});

test('script: a second selection by deviance is written beside the first, and what reads it finds it', () => {
  const selected = (id, end) => result(id, 'highly-variable-genes', { flavor: 'deviance', n_top_genes: 2, batch_key: null, min_cells: 0 },
    [element('var', `highly_variable${end}`), element('var', `binomial_deviance${end}`), element('uns', `hvg${end}`)], [file('matrix', 'X', null)]);
  const [first, second] = [selected('r6', ''), selected('r7', '_2')];
  const { text } = scriptOf([['compute.highly-variable-genes', { computed: { results: [first] } }], ['compute.highly-variable-genes', { computed: { results: [first, second] } }]]);
  assert.match(blockOf(text, 1), /adata\.var\["highly_variable"\] = .*adata\.var\["binomial_deviance"\]/);
  assert.match(blockOf(text, 2), /adata\.var\["highly_variable_2"\] = .*adata\.var\["binomial_deviance_2"\]/);
});

test('script: a MuData is held as one object, its fields by the names the page shows; what another modality gave is read from the session', () => {
  const mapped = modality => ({ modality, expression: 'X' });
  const own = (made, modality) => ({ ...made, elements: made.elements.map(each => ({ ...each, modality })), recipe: { ...made.recipe, inputs: made.recipe.inputs.map(each => ({ ...each, modality })) } });
  const sized = own(result('r8', 'normalize-total', { matrix: null, target_sum: 10000 }, [element('obs', 'size_factor')], [file('matrix', 'X', null)]), 'rna');
  const proteins = own({ ...sized, id: 'r9' }, 'prot');
  const range = { field: obs('rna:size_factor'), range: { min: 1, max: 9 } };
  const { text, left } = scriptOf([
    ['compute.normalize-total', { computed: { results: [sized] }, mapping: mapped('rna') }],
    ['filter.continuous.range', { filters: { views: [[range]] } }],
    ['compute.normalize-total', { computed: { results: [sized, proteins] } }],
    ['filter.continuous.range', { filters: { views: [[range, { field: { source: 'var', key: 'CD3' }, range: { min: 1, max: 2 } }]] }, mapping: mapped('prot') }],
  ], { source: { kind: 'file', name: 'cite.h5mu' } });
  assert.match(text, /^mdata = .*mudata\.read_h5mu\(FILE\).*\n(?:adata|whole) = cells_of\(mdata, "rna"\)/m);
  assert.match(blockOf(text, 1), /\("obs", "size_factor"\): "rna:size_factor"/);
  assert.match(blockOf(text, 3), /known = of_session\("s3"\)\nwhole\.obs\["prot:size_factor"\] = known\.obs\["prot:size_factor"\]\n#    Not here: [^\n]*modality prot/);
  assert.match(text, /# The cells shown at the end\nadata = whole\[whole\.obs\["rna:size_factor"\]\.between\(1, 9\)\]\.copy\(\)/);
  assert.ok(left.some(({ what }) => /range of CD3/.test(what)));
  assert.match(text, /return cells_of\(known, "rna"\)/);
});

test('script: proteins are read as their centered log ratio, made once in a layer of its own', () => {
  const scored = result('r8', 'score-genes', { gene_list: ['CD3', 'CD4'], ctrl_size: 50, n_bins: 25, flavor: 'module', random_state: 0, values: 'normalized_log1p', totals: { source: 'clr' } },
    [element('obs', 'score')], [{ ...file('matrix', 'X', null), modality: 'prot' }]);
  const { text } = scriptOf([
    ['compute.score-genes', { computed: { results: [scored] }, mapping: { modality: 'prot', expression: 'X' }, expression: { normalize: true, log1p: true, target: { rule: 'fixed', sum: 10000, cells: null }, proteins: 'clr' } }],
    ['filter.range', { filters: { views: [[{ field: { source: 'var', key: 'CD3' }, range: { min: 1, max: 2 } }]] } }],
  ], { source: { kind: 'file', name: 'cite.h5mu' } });
  assert.match(text, /^whole\.layers\["clr"\] = whole\.X\.copy\(\)\nwhole\.layers\["clr"\] = mu\.prot\.pp\.clr\(ad\.AnnData\(whole\.layers\["clr"\]\), axis=1, inplace=False\)\.X$/m);
  assert.match(blockOf(text, 1), /^sc\.tl\.score_genes\(adata, .*layer="clr"\)$/m);
  assert.match(text, /sc\.get\.obs_df\(whole, \["CD3"\], layer="clr"\)\["CD3"\]\.between\(1, 2\)/);
  assert.equal(text.match(/\.clr\(/g).length, 1, 'the counts stay for the steps after it');
  assert.ok(!/normalize_total|log1p/.test(text));
  for (const line of ['import anndata as ad', 'import muon as mu']) assert.ok(text.includes(`\n${line}\n`), line);
});

test('script: a table is read from the library, or from the session file where it is the person\'s own', () => {
  const digest = 'ab'.repeat(32);
  const LIBRARY = 'https://library.example/';
  const mine = file => ({ file, sha256: digest });
  const listed = entry => ({ entry, version: '7', sha256: digest });
  const reads = (method, params, options) => {
    const made = result('r1', method, params, methodOf(method).outputs.filter(({ structure }) => structure.startsWith('uns')).slice(0, 1).map(() => element('uns', 'made')), [file('matrix', 'X', null)]);
    const script = scriptOf([[`compute.${method}`, { computed: { results: [made] } }]], { library: LIBRARY, ...options });
    const block = blockOf(script.text, 1);
    return { ...script, block, read: block.match(/^\w+ = pd\.read_csv\(.*$/m)[0] };
  };
  for (const [method, option, entry, params] of [
    ['copy-number', 'positions', 'gene-positions-mouse', { reference: { field: 'cell_type', categories: ['B'] }, groupby: null, values: 'stored' }],
    ['liana', 'resource', 'cellphonedb-human', { groupby: 'cell_type', values: 'stored' }],
    ['ulm', 'network', 'bts-developing-brain', { values: 'stored' }],
  ]) {
    const kept = reads(method, { ...params, [option]: listed(entry) });
    assert.ok(kept.read.includes(`"${LIBRARY}${entry}/7/${entry}.tsv.gz"`), kept.read);
    assert.ok(!kept.text.includes('SESSION'), method);
    // The session file carries the table in the library's columns, whatever the file's name says of it.
    for (const name of ['my "own" list.csv', 'mine']) {
      const own = reads(method, { ...params, [option]: mine(name) });
      assert.ok(own.read.includes(`pd.read_csv(own_file(${JSON.stringify(name)}, "${digest}"), sep="\\t"`), own.read);
      for (const line of ['import io', 'import cellucid', 'SESSION = ', 'def own_file(name, sha256):']) assert.ok(own.text.includes(`\n${line}`), line);
      assert.ok(own.packages.includes('cellucid') && !own.text.includes('restore_original_order'));
    }
    // LIANA finds a pair's genes by its own names; the others by any name the data have for them.
    assert.equal(/= names_here\(|=names_here\(/.test(kept.block), method !== 'liana');
  }
});

test('script: an enrichment reads gene programs by their scores, and its sets or network from where they are', () => {
  const digest = 'cd'.repeat(32);
  const programs = result('r1', 'gene-programs', { n_programs: 6, restarts: 5, values: 'stored' }, [element('obsm', 'X_cnmf_k6'), element('varm', 'cnmf_k6_scores'), element('uns', 'cnmf_k6')], [file('matrix', 'X', null)]);
  const mode = ANALYSIS_MODES.find(each => each.name === 'enrichment');
  const block = (options, results = [programs]) => {
    const all = { source: 'programs', programs: 'obsm/X_cnmf_k6', method: 'gsea', minCells: 10, minSize: 15, maxSize: 500, weight: 1, draws: 1000, seed: 0, minTargets: 5, topGenes: 80, geneSets: { file: 'sets.gmt', sha256: digest }, ...options };
    const script = scriptOf([
      ['compute.gene-programs', { computed: { results } }],
      ['analysis.run', { analysis: { docked: { modes: { [mode.id]: { result: { provenance: { options: all } }, settings: { options: {} } } } } } }],
    ]);
    return { ...script, block: blockOf(script.text, 2) };
  };
  const ranked = block({}).block;
  assert.match(ranked, /^tables = \{name: values\.dropna\(\)\.to_frame\("score"\) for name, values in adata\.varm\["cnmf_k6_scores"\]\.items\(\)\}$/m);
  assert.match(ranked, new RegExp(`^sets = gene_sets_of\\(own_file\\("sets\\.gmt", "${digest}"\\), adata, None\\)$`, 'm'));
  assert.ok(!ranked.includes('expressed'), 'no gene is left out of a program for its cells');
  assert.match(block({ groups: { mode: 'subset', ids: ['Program 2'] } }).block, /\.items\(\) if name in \["Program 2"\]\}$/m);
  assert.match(block({ method: 'ora' }).block, /found = table\.loc\[table\["score"\] > 0, "score"\]\.nlargest\(80\)\.index$/m);
  assert.match(block({ method: 'ora', direction: 'down' }).block, /found = table\.loc\[table\["score"\] < 0, "score"\]\.nsmallest\(80\)\.index$/m);
  assert.match(block({ method: 'ulm', network: { file: 'edges.csv', sha256: digest } }).block, new RegExp(`^network = pd\\.read_csv\\(own_file\\("edges\\.csv", "${digest}"\\), sep="\\\\t"\\)`, 'm'));
  // Programs whose result the state no longer holds have no scores to read.
  assert.equal(block({ programs: 'obsm/X_gone' }).left.length, 1);
});

test('script: values of a layer a step writes are made once it is there, and anew once it is written again', () => {
  const cleaned = (id, batch) => result(id, 'decontx', { batch_key: batch }, [element('layers', 'decontXcounts'), element('obs', 'decontX_contamination')], [file('matrix', 'X', null)]);
  const scored = (id, key, from) => result(id, 'score-genes', { gene_list: ['G1', 'G2'], ctrl_size: 50, n_bins: 25, flavor: 'module', random_state: 0, values: 'normalized_log1p', totals: { source: 'summed' } },
    [element('obs', key)], [{ ...file('matrix', 'layers', 'decontXcounts'), from: { result: from } }]);
  const [first, second] = [cleaned('d1', 'donor'), cleaned('d2', 'batch')];
  const before = [first, scored('r1', 'a', 'd1'), scored('r2', 'b', 'd1')];
  const { text } = scriptOf([
    ['compute.decontx', { computed: { results: before.slice(0, 1) } }], ['compute.score-genes', { computed: { results: before.slice(0, 2) } }], ['compute.score-genes', { computed: { results: before } }],
    ['compute.decontx', { computed: { results: [second] } }], ['compute.score-genes', { computed: { results: [second, scored('r3', 'c', 'd2')] } }],
  ]);
  const made = name => `adata.layers["${name}"] = adata.layers["decontXcounts"].copy()`;
  const [one, two, three, four, five] = [1, 2, 3, 4, 5].map(step => blockOf(text, step));
  for (const block of [one, four]) assert.ok(block.includes('adata.layers["decontXcounts"] = known.layers["decontXcounts"]'), block);
  assert.ok(two.indexOf(made('log1p_norm')) >= 0 && two.indexOf(made('log1p_norm')) < two.indexOf('sc.tl.score_genes('), two);
  assert.ok(!three.includes('.copy()') && three.includes('layer="log1p_norm"'), three);
  assert.ok(five.includes(made('log1p_norm_2')) && /score_genes\(.*layer="log1p_norm_2"\)/.test(five), five);
  assert.equal(text.split('adata.layers["decontXcounts"].copy()').length, 3, 'once of each');
});

test('script: what a method writes and its lines do not is read from the session file where a later step reads it', () => {
  const mixed = result('r1', 'batch-mixing', { batch_key: 'donor', label_key: null, compare_to: null, use_rep: 'X_pca', n_pcs: null, perplexity: 30 }, [element('obs', 'donor_lisi')], [file('rep', 'obsm', 'X_pca'), file('batch', 'obs', 'donor')]);
  const run = ['compute.batch-mixing', { computed: { results: [mixed] } }];
  assert.ok(!scriptOf([run]).text.includes('SESSION'), 'no later step reads it');
  const { text } = scriptOf([run, ['filter.range', { filters: { views: [[{ field: obs('donor_lisi'), range: { min: 1.5, max: 2 } }]] } }]]);
  assert.match(blockOf(text, 1), /ilisi_graph\([^]*\nwhole\.obs\["donor_lisi"\] = known\.obs\["donor_lisi"\]\n/);
  assert.match(text, /whole\.obs\["donor_lisi"\]\.between\(1\.5, 2\)/);
  // A column called by a number: of an array its place, of a table its name.
  const arm = scriptOf([['filter.range', { filters: { views: [[{ field: obs('cnv_arms[1]'), range: { min: 0, max: 2 } }]] } }]]).text;
  assert.ok(arm.includes('pd.DataFrame(whole.obsm["cnv_arms"], index=whole.obs_names).rename(columns=str)["1"].between(0, 2)'), arm);
});

test('script: copy number asks for no more components than there are windows; cNMF reads no gene without a count; scVelo every gene chosen; the strength of perturbations is kept', () => {
  const lines = (method, params, summary = {}) => methodOf(method).code({ ...params, cells: 'all' }, {}, summary);
  const number = { reference: { field: 'cell_type', categories: ['B'] }, n_comps: 30, values: 'stored' };
  assert.match(lines('copy-number', number, { windows: 186 }), /cnv\.tl\.pca\(adata, n_comps=30, use_rep/);
  assert.match(lines('copy-number', number, { windows: 25 }), /cnv\.tl\.pca\(adata, n_comps=25, svd_solver="randomized", use_rep/);
  assert.ok(!lines('copy-number', { ...number, n_comps: null }, { windows: 25 }).includes('tl.pca'));
  // One gene without a count makes every usage of cNMF a missing value: a selection made on more cells can hold some.
  assert.match(lines('gene-programs', { n_programs: 6, use_mask: false, values: 'normalized' }), /^counted = [^]*\.write\("\\n"\.join\(adata\.var_names\[counted\]\)\)$/m);
  // scVelo leaves out the genes a column highly_variable does not mark, whichever were chosen.
  for (const [genes, asks] of [['highly_variable', false], ['highly_variable_2', true]]) assert.equal(lines('velocity', { genes, mode: 'stochastic', min_r2: 0.01, basis: 'X_umap' }).includes('use_highly_variable=None'), asks);
  const strength = key => lines('edistance', { control: { field: 'guide', categories: ['NT'] }, permutations: 100, key_added: key }).split('\n').at(-1);
  assert.ok(strength(null).startsWith('adata.uns["edistance"] = test(') && strength('second').startsWith('adata.uns["second"] = test('));
});

test('script: every package a method stands for is one the script installs', () => {
  // scanpy and NumPy stand in every script; a method can stand for no package that is not on the list.
  const calls = Object.values(REFERENCE_PACKAGES).filter(({ language, prefix }) => language === 'python' && !['sc.', 'np.'].includes(prefix)).map(({ prefix }) => `${prefix}of(adata)`);
  assert.deepEqual(calls.filter(line => !PACKAGES.some(({ calls: called }) => called.test(line))), []);
});

test('script: a method said to give other numbers and an analysis with lines are ones Cellucid has', () => {
  assert.deepEqual(Object.keys(OTHER_NUMBERS).filter(id => methodOf(id) === undefined), []);
  assert.deepEqual(Object.keys(ANALYSES).filter(name => !ANALYSIS_MODES.some(mode => mode.name === name)), []);
});
