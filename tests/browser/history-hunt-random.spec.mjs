/**
 * History hunt: random work. Runs of valid actions in random order, with undo,
 * redo, jumps, save and open, and reload and Continue among them
 * (`helpers/history-hunt.mjs` `randomRun`): whenever a step is shown again, the
 * state and what every view draws are as they were when it was made. A run that
 * fails is shrunk, and the test names the shortest one.
 *
 * Longer hunts of one's own: `CELLUCID_HUNT_SEEDS=41,42`,
 * `CELLUCID_HUNT_ACTIONS=300` and `CELLUCID_HUNT_PAGE=/?sampleCatalog=…&dataset=…`.
 */
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { savedStatesOnceSaid, waitForHistory } from './helpers/state-history.mjs';
import { givenRun, observeProductErrors, playRun, randomRun, shrinkRun } from './helpers/history-hunt.mjs';

const PAGE = process.env.CELLUCID_HUNT_PAGE ?? `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=history-hunt-random`;
const SEEDS = (process.env.CELLUCID_HUNT_SEEDS ?? '1,2,3').split(',').map(Number);
const ACTIONS = Number(process.env.CELLUCID_HUNT_ACTIONS ?? 40);

/** The dataset opened with no history kept of a run before. */
async function open(page) {
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await waitForHistory(page);
  const before = (await savedStatesOnceSaid(page)).filter(({ current }) => current !== true).map(({ id }) => id);
  await page.evaluate(async ids => { for (const id of ids) await window._cellucidHistories.savedStates.remove(id); }, before);
}

for (const seed of SEEDS) {
  test(`${ACTIONS} random actions, moved about in, saved, opened and continued, each step shown as it was made (seed ${seed})`, async ({ page }) => {
    test.setTimeout(Math.max(300_000, ACTIONS * 20_000));
    const errors = observeProductErrors(page);
    await open(page);
    const run = await playRun(page, randomRun({ seed, count: ACTIONS }), { untilWrong: true });
    if (run.wrong.length > 0) {
      const again = async entries => { await open(page); return playRun(page, givenRun(entries), { untilWrong: true }); };
      const [{ type, refused }] = run.wrong;
      const shortest = await shrinkRun(run.entries, async entries => (await again(entries)).wrong.some(found => found.type === type && (found.refused === null) === (refused === null)));
      expect({ shortest, wrong: (await again(shortest)).wrong }, 'the shortest run that fails').toEqual({ shortest: [], wrong: [] });
    }
    expect(errors).toEqual([]);
  });
}
