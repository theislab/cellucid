/**
 * The golden history the web app, cellucid-python and cellucid-r all read.
 *
 * `scripts/generate-history-golden.mjs` writes one session file of format 4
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
  HISTORY_GOLDEN_EXPECTED_PATH,
  HISTORY_GOLDEN_MUDATA_SESSION_PATH,
  HISTORY_GOLDEN_SESSION_PATH,
  HISTORY_GOLDEN_STATE_PATH,
  buildHistoryGolden,
  buildHistoryGoldenState,
  historyGoldenContent,
  historyGoldenExpectedOf,
} from '../scripts/generate-history-golden.mjs';
import { openHistoryFile } from '../assets/js/app/session/history-file.js';
import { METHODS, citeText, methodOf } from '../assets/js/app/compute/methods/index.js';
import { actionTypeOf, citesOf, resolvedParams } from '../assets/js/app/compute/methods/define-method.js';
import { transformLineWords, transformOfOutcome } from '../assets/js/app/state/domains/expression.js';
import { goldenAnalysisProblems } from './helpers/golden-analysis-results.mjs';

const REGENERATE = 'Run node scripts/generate-history-golden.mjs (it writes the three copies).';

test('the golden reading names the session file it goes with', () => {
  const session = createHash('sha256').update(readFileSync(HISTORY_GOLDEN_SESSION_PATH)).digest('hex');
  const reading = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));
  assert.equal(reading.sha256, session, `history-golden.expected.json. ${REGENERATE}`);
  assert.equal(reading.apply.provenance.session_sha256, session, `history-golden.expected.json. ${REGENERATE}`);
});

test('every analysis result of every golden passes the rules a page restores it by', async () => {
  const goldens = [HISTORY_GOLDEN_SESSION_PATH, HISTORY_GOLDEN_STATE_PATH, HISTORY_GOLDEN_MUDATA_SESSION_PATH];
  const problems = [];
  let results = 0;
  for (const golden of goldens) {
    const read = await goldenAnalysisProblems(new Uint8Array(readFileSync(golden)));
    results += read.results;
    problems.push(...read.problems.map(problem => `${path.basename(golden)}: ${problem}`));
  }
  assert.deepEqual(problems, [],
    `Make each result as its analysis exports it (\`_exportResult\`) in scripts/generate-history-golden.mjs. ${REGENERATE}`);
  assert.ok(results > 0, 'the goldens hold analysis results to check');
});

test('the generator makes the same files again', async () => {
  const { file, expectedText } = await buildHistoryGolden();
  assert.equal(historyGoldenContent(file.bytes), historyGoldenContent(new Uint8Array(readFileSync(HISTORY_GOLDEN_SESSION_PATH))),
    `The golden session no longer matches what the history model makes. ${REGENERATE}`);
  assert.equal(historyGoldenExpectedOf(expectedText, readFileSync(HISTORY_GOLDEN_SESSION_PATH)), readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'),
    `The golden reading no longer matches. ${REGENERATE}`);
  assert.equal(historyGoldenContent(await buildHistoryGoldenState()), historyGoldenContent(new Uint8Array(readFileSync(HISTORY_GOLDEN_STATE_PATH))),
    `The golden's current state only no longer matches what Share writes. ${REGENERATE}`);
});

test('the golden\'s steps say what their recipes did: the methods text names the median the values were normalized to, and each computation cites its own recipe\'s references, apart', async () => {
  const file = await openHistoryFile(new Blob([readFileSync(HISTORY_GOLDEN_SESSION_PATH)]), { signal: null, onProgress: null });
  const { history } = await file.readEager();
  const reading = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));
  const steps = history.trackers.flatMap(tracker => tracker.steps.map(step => ({ tracker, step })));
  const methodOfStep = step => {
    const id = typeof step.type === 'string' && step.type.startsWith('compute.') ? step.type.slice('compute.'.length) : null;
    return id !== null && METHODS.some(method => method.id === id) && actionTypeOf(id) === step.type ? methodOf(id) : null;
  };
  const computed = steps.filter(({ step }) => methodOfStep(step) !== null);
  assert.ok(computed.length > 0);
  for (const { tracker, step } of computed) {
    const method = methodOfStep(step);
    const params = resolvedParams(method, step.params, step.outcome.resolved);
    assert.equal(step.outcome.cite, citeText(method, params), `${step.id}: its cite is its recipe's`);
    // Said in the methods text of every branch it is on, with its cite in brackets after it.
    const texts = reading.methods.filter(entry => entry.tracker === tracker.id).map(entry => entry.text).filter(text => text.includes(`[${step.outcome.cite}]`));
    assert.ok(texts.length > 0, `${step.id}: no methods text cites ${step.outcome.cite}`);
  }
  // Gene selection by seurat cites seurat's paper alone, not every flavour's.
  const hvg = computed.map(({ step }) => step).find(step => step.type === actionTypeOf('highly-variable-genes') && step.outcome.resolved.flavor === 'seurat');
  const selection = methodOf('highly-variable-genes');
  assert.ok(hvg !== undefined, 'the golden selects genes by seurat');
  assert.ok(citesOf(selection, resolvedParams(selection, hvg.params, hvg.outcome.resolved)).length < selection.cite.length);
  assert.equal(hvg.outcome.cite.split('; ').length, citesOf(selection, resolvedParams(selection, hvg.params, hvg.outcome.resolved)).length, 'its references are apart by "; "');
  // The median the Expression values froze is said in the methods text, in the words of its history line.
  const median = steps.map(({ step }) => step).find(step => step.type === 'expression.transform.set' && step.outcome?.target === 'median');
  assert.ok(median !== undefined, 'the golden normalizes to the median');
  assert.equal(typeof median.outcome.target_sum, 'number');
  assert.ok(reading.methods.some(entry => entry.text.includes(transformLineWords(transformOfOutcome(median.outcome)))), 'the methods text names the median total');
});
