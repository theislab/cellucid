/**
 * What genes mean together, asked of a real model in the chat bar: four
 * questions a person asks of a sample, each in a chat of its own, answered
 * with the enrichment analysis or the activity of every cell and the
 * library's own files (the library beside the checkout, or at
 * `CELLUCID_LIBRARY_ROOT`).
 *
 * Judged on behaviour only, never on the model's words: the analysis the
 * question asks for ran on the file it names, the picture asked for is shown,
 * and every step is the agent's. Every check is soft, and the run prints what
 * the model did and said before them, and its model calls, tokens and cost
 * after: what a model stumbles over is a finding to read, not a run to repeat.
 *
 * Local only, with the owner's key (`live-harness.mjs`); skipped otherwise.
 * One model a run: `-g "haiku"`; one question: `-g "TGF"`.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '../helpers/test.mjs';
import { SAMPLES, serveDatasets, skipWithoutSample, stopServing } from '../helpers/datasets-host.mjs';
import { whenActionsDone } from '../helpers/dataset-ready.mjs';
import { LIVE_USE, createLedger, liveSkipReason, liveTurn, openLiveChat, stepsOfTurn } from './live-harness.mjs';

const LINES = ['haiku', 'sonnet', 'opus'];
const LIBRARY = path.join(process.env.CELLUCID_LIBRARY_ROOT ?? fileURLToPath(new URL('../../../../cellucid-library', import.meta.url)), 'library');

/**
 * Each question, the sample it is asked of, and what answers it: `answered`
 * takes what the page holds after the turn (`answerOf`).
 */
const QUESTIONS = [
  {
    ask: 'Which Hallmark pathways are up in fibroblasts vs cardiomyocytes?', sample: 'kanemaru',
    answered: ({ enrichment }) => /^hallmark-/.test(enrichment?.file),
  },
  {
    ask: 'Score PROGENy pathway activity in every cell and show TGF-β on the UMAP.', sample: 'kanemaru',
    answered: ({ results, coloredBy }) => results.some(row => row.method === 'ulm' && row.state === 'ready') && /\[TGFb\]$/.test(coloredBy),
  },
  {
    ask: 'Which transcription factors (CollecTRI) drive the Beta branch?', sample: 'pancreas',
    answered: ({ enrichment, networks }) => [enrichment?.file, ...networks].some(file => /^collectri-/.test(file)),
  },
  {
    ask: 'GO terms of each cluster\'s markers.', sample: 'pbmc10k-umap',
    answered: ({ enrichment }) => /^go-/.test(enrichment?.file) && enrichment.of === 'markers' && enrichment.groups > 1,
  },
];

// No trace, screenshot or video: nothing that could keep a request.
test.use(LIVE_USE);

/** What the page holds: the enrichment result and the file it took, the computed results and their networks, and the field colored by. */
const answerOf = page => page.evaluate(async () => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  const raw = window._comparisonModule.getUI('enrichment')?._lastResult?.raw ?? null;
  const { results } = (await getActions().dispatch('compute.list', {})).outcome;
  const networks = [];
  for (const row of results.filter(each => each.method === 'ulm')) {
    const { outcome } = await getActions().dispatch('compute.result', { result: row.result });
    networks.push(outcome.recipe.find(entry => entry.name === 'Network')?.value ?? '');
  }
  return {
    enrichment: raw === null ? null : {
      of: raw.source.analysis, groups: raw.columns.length, method: raw.parameters.method,
      file: (raw.parameters.method === 'ulm' ? raw.parameters.network : raw.parameters.geneSets)?.entry ?? '',
    },
    results: results.map(({ method, result, state }) => ({ method, result, state })), networks,
    coloredBy: window._cellucidState.getActiveField()?.key ?? '',
  };
});

/** The words of the turn's replies, in order. */
const replyOf = (page, turn) => page.evaluate(id => window._cellucidUi.agents.chat.conversation.messages
  .filter(message => message.turn === id && message.role === 'assistant')
  .flatMap(message => message.parts.filter(part => part.type === 'text').map(part => part.text)).join('\n\n'), turn);

/** The library beside the checkout, in the place of the suite's own small one. */
async function serveLibrary(page) {
  await page.route('**/tests/fixtures/library/**', route => {
    const file = path.join(LIBRARY, new URL(route.request().url()).pathname.split('/fixtures/library/')[1]);
    return existsSync(file)
      ? route.fulfill({ body: readFileSync(file), contentType: file.endsWith('.json') ? 'application/json' : 'application/octet-stream' })
      : route.fulfill({ status: 404 });
  });
}

for (const line of LINES) {
  test.describe(`live enrichment: ${line}`, () => {
    test.skip(() => liveSkipReason('anthropic') !== null, liveSkipReason('anthropic') ?? '');
    test.skip(() => !existsSync(LIBRARY), `no library at ${LIBRARY}`);
    const ledger = createLedger();
    test.afterAll(() => {
      console.log(ledger.report(`Live enrichment, ${line}`));
    });

    for (const { ask, sample, answered } of QUESTIONS) {
      test(`${line}: ${ask}`, async ({ page }) => {
        skipWithoutSample(test, sample);
        test.setTimeout(30 * 60_000);
        const server = await serveDatasets({ held: [SAMPLES[sample]] });
        try {
          await serveLibrary(page);
          await openLiveChat(page, {
            provider: 'anthropic', line,
            url: `/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=${sample}&acceptance=live-enrichment`,
          });
          await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 120_000 }).toBeGreaterThan(0);
          await whenActionsDone(page);
          const turn = await liveTurn(page, ask, { timeout: 25 * 60_000 });
          for (const usage of turn.usage) ledger.add(usage.model, usage);
          ledger.addProgress(ask, turn.progress, turn.usage);
          const answer = await answerOf(page);
          console.log(`[live enrichment] ${line}: ${ask}`);
          for (const call of turn.calls) console.log(`  ${call.name} ${JSON.stringify(call.args).slice(0, 300)}${call.isError ? ` REFUSED ${call.code ?? ''}: ${(call.text ?? '').slice(0, 400)}` : ''}`);
          console.log(`  holds ${JSON.stringify(answer)}; questions answered ${turn.answered}\n${await replyOf(page, turn.turn)}`);

          expect(turn.notes.filter(note => ['error', 'refusal', 'empty', 'limit'].includes(note.kind)), 'the turn ended with no error').toEqual([]);
          expect(turn.replied, 'the agent replied').toBe(true);
          const steps = await stepsOfTurn(page, turn.turn);
          expect.soft(steps.length, 'the turn recorded steps').toBeGreaterThan(0);
          expect.soft(steps.every(step => step.origin === 'agent'), 'every step of the turn is the agent\'s').toBe(true);
          expect.soft(answered(answer), `what answers the question: ${JSON.stringify(answer)}`).toBe(true);
        } finally {
          await stopServing(server);
        }
      });
    }
  });
}
