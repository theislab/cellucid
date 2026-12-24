/**
 * The golden history the web app, cellucid-python and cellucid-r all read.
 *
 * `scripts/generate-history-golden.mjs` writes one session file of format 5
 * in the history model's shape (every record `app/history/model.js`'s, validated
 * whole by `validateSession` as it is made) and what reading and applying it
 * must give (`history-golden.expected.json`: the reading, the values at three
 * steps, diffs, the methods paragraph and pseudocode, and the shared apply
 * plans). The three repositories hold the same bytes
 * (`tests/shared-files-contract.test.mjs` compares the packages' copies with
 * these). Here the reading is held to the session file it goes with, and the
 * files are made again by the generator (the same content every run, gzip's
 * bytes aside).
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  HISTORY_GOLDEN_CATEGORICALS_EXPECTED_PATH,
  HISTORY_GOLDEN_CATEGORICALS_SESSION_PATH,
  HISTORY_GOLDEN_NAMES_EXPECTED_PATH,
  HISTORY_GOLDEN_NAMES_SESSION_PATH,
  HISTORY_GOLDEN_EXPECTED_PATH,
  HISTORY_GOLDEN_MUDATA_EXPECTED_PATH,
  HISTORY_GOLDEN_MUDATA_SESSION_PATH,
  HISTORY_GOLDEN_SESSION_PATH,
  HISTORY_GOLDEN_STATE_PATH,
  buildHistoryGolden,
  buildHistoryGoldenCategoricals,
  buildHistoryGoldenNames,
  buildHistoryGoldenMudata,
  buildHistoryGoldenState,
  historyGoldenContent,
  historyGoldenExpectedOf,
} from '../scripts/generate-history-golden.mjs';
import { KIND_ORDER, openHistoryFile, readHistoryFileManifest } from '../assets/js/app/session/history-file.js';
import { METHODS, citeText, methodOf } from '../assets/js/app/compute/methods/index.js';
import { actionTypeOf, citesOf, resolvedParams } from '../assets/js/app/compute/methods/define-method.js';
import { UNRESTORED_MODES, goldenAnalysisProblems } from './helpers/golden-analysis-results.mjs';

const REGENERATE = 'Run node scripts/generate-history-golden.mjs (it writes the three copies).';

test('the golden reading names the session file it goes with', () => {
  const session = createHash('sha256').update(readFileSync(HISTORY_GOLDEN_SESSION_PATH)).digest('hex');
  const reading = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));
  assert.equal(reading.sha256, session, `history-golden.expected.json. ${REGENERATE}`);
  assert.equal(reading.apply.provenance.session_sha256, session, `history-golden.expected.json. ${REGENERATE}`);
});

test('the golden holds a chunk of every kind, each priority\'s in the writer\'s order, so the packages read the whole order from it', async () => {
  const manifest = await readHistoryFileManifest(new Blob([readFileSync(HISTORY_GOLDEN_SESSION_PATH)]));
  const held = priority => [...new Set(manifest.chunks.filter(entry => entry.priority === priority).map(entry => entry.kind))];
  const eager = held('eager');
  const lazy = held('lazy');
  assert.deepEqual([...new Set([...eager, ...lazy])].sort(), [...KIND_ORDER].sort(), `The golden holds a chunk of every kind. ${REGENERATE}`);
  // Every two kinds next in the order are side by side in one priority: the file settles the whole order.
  const besides = new Set([eager, lazy].flatMap(kinds => kinds.slice(1).map((kind, at) => `${kinds[at]} ${kind}`)));
  assert.deepEqual(KIND_ORDER.slice(1).filter((kind, at) => !besides.has(`${KIND_ORDER[at]} ${kind}`)), [],
    `Each kind follows the one before it in one of the golden's priorities. ${REGENERATE}`);
});

test('every analysis of every golden restores through the page\'s own analysis classes, its settings held as the page exports them', async () => {
  assert.deepEqual(UNRESTORED_MODES, [], 'each analysis of the page has its class in tests/helpers/golden-analysis-results.mjs');
  const reading = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));
  const mudata = JSON.parse(readFileSync(HISTORY_GOLDEN_MUDATA_EXPECTED_PATH, 'utf8'));
  const categoricalOf = obs => new Map(Object.entries(obs).map(([key, column]) => [key, [...column.categories]]));
  const golden = { genes: [...reading.dataset.var_names], categorical: categoricalOf(reading.dataset.obs) };
  const goldens = [
    [HISTORY_GOLDEN_SESSION_PATH, golden],
    [HISTORY_GOLDEN_STATE_PATH, golden],
    [HISTORY_GOLDEN_MUDATA_SESSION_PATH, { genes: [...mudata.dataset.mod.rna.var_names], categorical: categoricalOf(mudata.dataset.obs) }],
  ];
  const problems = [];
  let analyses = 0;
  let results = 0;
  for (const [file, dataset] of goldens) {
    const read = await goldenAnalysisProblems(new Uint8Array(readFileSync(file)), dataset);
    analyses += read.analyses;
    results += read.results;
    problems.push(...read.problems.map(problem => `${path.basename(file)}: ${problem}`));
  }
  assert.deepEqual(problems, [],
    `Make each analysis as its page exports it (\`exportSettings\`, \`exportResult\`) in scripts/generate-history-golden.mjs. ${REGENERATE}`);
  assert.ok(results > 0 && analyses >= results, 'the goldens hold analyses to restore');
});

test('the generator makes the same files again', async () => {
  const state = { bytes: await buildHistoryGoldenState(), expectedText: null };
  const main = await buildHistoryGolden();
  for (const [name, made, session, expected] of [
    ['golden', { bytes: main.file.bytes, expectedText: main.expectedText }, HISTORY_GOLDEN_SESSION_PATH, HISTORY_GOLDEN_EXPECTED_PATH],
    ['golden\'s current state only', state, HISTORY_GOLDEN_STATE_PATH, null],
    ['MuData golden', await buildHistoryGoldenMudata(), HISTORY_GOLDEN_MUDATA_SESSION_PATH, HISTORY_GOLDEN_MUDATA_EXPECTED_PATH],
    ['golden of category types', await buildHistoryGoldenCategoricals(), HISTORY_GOLDEN_CATEGORICALS_SESSION_PATH, HISTORY_GOLDEN_CATEGORICALS_EXPECTED_PATH],
    ['golden of names', await buildHistoryGoldenNames(), HISTORY_GOLDEN_NAMES_SESSION_PATH, HISTORY_GOLDEN_NAMES_EXPECTED_PATH],
  ]) {
    const held = readFileSync(session);
    assert.equal(historyGoldenContent(made.bytes), historyGoldenContent(new Uint8Array(held)), `The ${name} no longer matches what the web app writes. ${REGENERATE}`);
    if (expected !== null) {
      assert.equal(historyGoldenExpectedOf(made.expectedText, made.bytes, held), readFileSync(expected, 'utf8'), `The reading of the ${name} no longer matches. ${REGENERATE}`);
    }
  }
});

test('the golden\'s steps say what their recipes did: each computation cites its own recipe\'s references, apart, and the median the values were normalized to is its step\'s', async () => {
  const file = await openHistoryFile(new Blob([readFileSync(HISTORY_GOLDEN_SESSION_PATH)]), { signal: null, onProgress: null });
  const { history } = await file.readEager();
  const reading = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));
  const steps = history.histories.flatMap(history => history.steps.map(step => ({ history, step })));
  const methodOfStep = step => {
    const id = typeof step.type === 'string' && step.type.startsWith('compute.') ? step.type.slice('compute.'.length) : null;
    return id !== null && METHODS.some(method => method.id === id) && actionTypeOf(id) === step.type ? methodOf(id) : null;
  };
  const computed = steps.filter(({ step }) => methodOfStep(step) !== null);
  assert.ok(computed.length > 0);
  for (const { history, step } of computed) {
    const method = methodOfStep(step);
    const params = resolvedParams(method, step.params, step.outcome.resolved);
    const files = Object.values(step.outcome.libraries ?? {});
    const own = citeText(method, params);
    if (files.length === 0) assert.equal(step.outcome.cite, own, `${step.id}: its cite is its recipe's`);
    else assert.ok(step.outcome.cite.startsWith(`${own}; `), `${step.id}: its recipe's references come first`);
    for (const title of files) assert.ok(step.outcome.cite.includes(`; ${title}`), `${step.id}: then ${title}, the library file it read`);
    const said = reading.methods.filter(entry => entry.history === history.id).map(entry => entry.text);
    // A recipe that rests on no paper cites none, and no brackets stand empty.
    if (step.outcome.cite === '') {
      assert.ok(said.every(text => !text.includes('[]')), `${step.id}: empty brackets`);
      continue;
    }
    // Said in the methods text of every branch it is on, with its cite in brackets after it.
    const texts = said.filter(text => text.includes(`[${step.outcome.cite}]`));
    assert.ok(texts.length > 0, `${step.id}: no methods text cites ${step.outcome.cite}`);
  }
  // Gene selection by seurat cites seurat's paper alone, not every flavour's.
  const hvg = computed.map(({ step }) => step).find(step => step.type === actionTypeOf('highly-variable-genes') && step.outcome.resolved.flavor === 'seurat');
  const selection = methodOf('highly-variable-genes');
  assert.ok(hvg !== undefined, 'the golden selects genes by seurat');
  assert.ok(citesOf(selection, resolvedParams(selection, hvg.params, hvg.outcome.resolved)).length < selection.cite.length);
  assert.equal(hvg.outcome.cite.split('; ').length, citesOf(selection, resolvedParams(selection, hvg.params, hvg.outcome.resolved)).length, 'its references are apart by "; "');
  // The median the Expression values froze is the step's outcome (its label is one line of the history's narrowest row).
  const median = steps.map(({ step }) => step).find(step => step.type === 'expression.transform.set' && step.outcome?.target === 'median');
  assert.ok(median !== undefined, 'the golden normalizes to the median');
  assert.equal(typeof median.outcome.target_sum, 'number');
});
