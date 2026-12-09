/**
 * Workflow 4 with a real model in the chat bar, once each on Haiku, Sonnet
 * and Opus 5.5 (never Fable): on the He sample, from its stored scVI latent,
 * the person asks the agent to cluster the atlas, find each cluster's
 * markers and how the clusters connect, and to show them. The scripted
 * walk of the same workflow is `tests/browser/agent-workflow4.spec.mjs`.
 *
 * Judged on behaviour only, never on the model's words: the chain asked for
 * exists (a neighbor graph of `scvi`, a clustering, marker genes, PAGA; the
 * embedding is the atlas's own unless the model makes one), each step the
 * agent's; the reply shows at least one picture
 * of a view and one of a computed result's diagnostic as cards; and every
 * figure the reply names is one the chat gave. A model that does not reach
 * the cards fails here: that is a finding to write down, not a run to
 * repeat, so every check is soft and the run prints what the model did (its
 * calls, the results and the graph each followed, the figures) before them,
 * and its model calls, tokens and cost after.
 *
 * Local only, with the owner's key (`live-harness.mjs`); skipped otherwise.
 * One model a run: `-g "claude-haiku-5-5"`.
 */
import { expect, test } from '../helpers/test.mjs';
import { SAMPLES, serveDatasets, skipWithoutSample } from '../helpers/datasets-host.mjs';
import { whenActionsDone } from '../helpers/dataset-ready.mjs';
import { LIVE_USE, createLedger, liveSkipReason, liveTurn, openLiveChat, stepsOfTurn } from './live-harness.mjs';

const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];
const HE_CELLS = 71_650;
/** The person's message, as the scripted walk sends it. */
const ASK = 'Cluster this atlas from its scVI latent, find each cluster\'s markers and how the clusters connect; show me.';

// No trace, screenshot or video: nothing that could keep a request.
test.use(LIVE_USE);

/** The results the page computed: each one's method, name and state. */
const madeHere = page => page.evaluate(async () => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  const { outcome } = await getActions().dispatch('compute.list', {});
  return outcome.results.map(row => ({ method: row.method, result: row.result, state: row.state }));
});

/** The graph each computed result was computed from, as its recipe says (`compute.result`), by method. */
const graphsFollowed = (page, made) => page.evaluate(async rows => {
  const { getActions } = await import('/assets/js/app/actions/index.js');
  const followed = {};
  for (const row of rows) {
    const { outcome } = await getActions().dispatch('compute.result', { result: row.result });
    const graph = (outcome?.recipe ?? []).find(entry => entry.name === 'Neighbor graph');
    if (graph !== undefined) followed[row.method] = graph.value;
  }
  return followed;
}, made);

/** The figures of the conversation shown (kind and recipe's tool) and every figure id its replies name. */
const figuresOfChat = page => page.evaluate(() => {
  const { conversation } = window._cellucidUi.agents.chat;
  const named = conversation.messages.filter(message => message.role === 'assistant')
    .flatMap(message => message.parts.filter(part => part.type === 'text').flatMap(part => [...part.text.matchAll(/\]\(figure:(f\d+)\)/g)].map(match => match[1])));
  return {
    given: conversation.figures.map(figure => ({ id: figure.id, kind: figure.recipe.kind, tool: figure.recipe.tool })),
    named: [...new Set(named)],
  };
});

for (const model of MODELS) {
  test.describe(`live workflow 4: ${model}`, () => {
    skipWithoutSample(test, 'he');
    test.skip(() => liveSkipReason('anthropic') !== null, liveSkipReason('anthropic') ?? '');
    const ledger = createLedger();
    test.afterAll(() => {
      console.log(ledger.report(`Live workflow 4, ${model}`));
    });

    test(`${model}: clusters He from scVI, finds markers and PAGA, and shows a view and a diagnostic as cards`, async ({ page }) => {
      test.setTimeout(30 * 60_000);
      const server = await serveDatasets({ held: [SAMPLES.he] });
      try {
        await openLiveChat(page, {
          provider: 'anthropic', model,
          url: `/?sampleCatalog=${encodeURIComponent(`http://127.0.0.1:${server.address().port}/`)}&dataset=he&acceptance=live-workflow4`,
        });
        await expect.poll(() => page.evaluate(() => window._cellucidState?.pointCount ?? 0), { timeout: 120_000 }).toBe(HE_CELLS);
        await whenActionsDone(page);
        const turn = await liveTurn(page, ASK, { timeout: 25 * 60_000 });
        for (const usage of turn.usage) ledger.add(usage.model, usage);
        ledger.addProgress('workflow 4', turn.progress, turn.usage);
        console.log(`[live workflow 4] ${model}: calls ${turn.calls.map(call => `${call.name}${call.isError ? ` (refused${call.code ? ` ${call.code}` : ''})` : ''}`).join(', ')}; questions answered ${turn.answered}`);
        expect(turn.notes.filter(note => ['error', 'refusal', 'empty', 'limit'].includes(note.kind)), 'the turn ended with no error').toEqual([]);
        expect(turn.replied, 'the agent replied').toBe(true);

        // Every finding of the one run is recorded: each check is soft, and what the model did is printed first.
        const steps = await stepsOfTurn(page, turn.turn);
        const made = await madeHere(page);
        const graphs = await graphsFollowed(page, made);
        const figures = await figuresOfChat(page);
        console.log(`[live workflow 4] ${model}: results ${JSON.stringify(made.map(row => [row.method, row.state]))}; graphs followed ${JSON.stringify(graphs)}`);
        console.log(`[live workflow 4] ${model}: figures given ${JSON.stringify(figures.given)}; named ${figures.named.join(', ')}`);

        // The chain asked for: a graph of the scVI latent, clusters, their markers and PAGA, each step the agent's.
        // (An embedding is the atlas's own: He stores UMAPs, and the person did not ask for another.)
        expect.soft(steps.length, 'the turn recorded steps').toBeGreaterThan(0);
        expect.soft(steps.every(step => step.origin === 'agent'), 'every step of the turn is the agent\'s').toBe(true);
        expect.soft(turn.calls.some(call => call.name === 'compute_neighbors' && call.isError === false && call.args?.use_rep === 'scvi'), 'a neighbor graph of the scVI latent').toBe(true);
        const ready = new Set(made.filter(row => row.state === 'ready').map(row => row.method));
        expect.soft(['neighbors', 'leiden', 'paga'].filter(method => !ready.has(method)), 'a neighbor graph, a clustering and PAGA, each ready').toEqual([]);
        expect.soft(turn.calls.some(call => call.name === 'analysis_run' && call.args?.analysis === 'markers' && call.isError === false), 'marker genes ran').toBe(true);

        // The cards: a view and a diagnostic, and every figure the reply names is one the chat gave.
        const given = new Map(figures.given.map(figure => [figure.id, figure]));
        expect.soft(figures.named.filter(id => !given.has(id)), 'every figure the reply names is one the chat gave').toEqual([]);
        const shown = figures.named.filter(id => given.has(id)).map(id => given.get(id));
        expect.soft(shown.some(figure => figure.kind === 'view'), 'a picture of a view shown as a card').toBe(true);
        expect.soft(shown.some(figure => figure.kind === 'diagnostic'), 'a diagnostic shown as a card').toBe(true);
        for (const id of figures.named.filter(each => given.has(each))) await expect.soft(page.locator(`#agent-chat-log figure.chat-figure[data-figure="${id}"]`).first()).toBeVisible();
      } finally {
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
      }
    });
  });
}
