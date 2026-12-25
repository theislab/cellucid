/**
 * What a person does that an agent does too, driven through the chat bar
 * with the scripted model on a real page: the guided tour, Print report,
 * My datasets' Forget and sizes, the Stored dialog's list and removal, the
 * figure export's Download, the highlighted cells and a field as files,
 * community annotation and Share's link (`tests/action-catalog-contract.test.mjs`
 * `PERSON_FEATURES`). Each call is asked of the person where its kind says
 * (`writes-file`, `deletes-saved`, `publishes`; a move of the history and a
 * read never), answers as its schema promises, and, with the dataset set to
 * names and summaries only, an export still runs and tells the agent no
 * value of a cell.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { expectDownloadNamed } from './helpers/downloads.mjs';
import { addImportedDataset } from './helpers/my-datasets.mjs';
import {
  CELL_TYPE, SCORE, agentRequests, installScriptedModel, observeProductErrors, openAgentDataset, openChat, queueReplies,
  resultJson, waitForTurnEnd,
} from './helpers/agent-chat.mjs';

const card = page => page.locator('#agent-presence .agent-confirm');

/** Send a message; the turn goes on while the person answers cards. */
async function send(page, text) {
  await page.locator('#agent-chat-input').fill(text);
  await page.locator('#agent-chat-input').press('Enter');
}

/** The result the model was sent for its last call of tool `name`. */
async function lastResult(page, name) {
  const requests = await agentRequests(page);
  for (let index = requests.length - 1; index >= 0; index--) {
    const results = requests[index].messages.at(-1)?.results ?? [];
    const found = results.findLast(result => result.name === name);
    if (found !== undefined) return { isError: found.isError === true, text: found.content.find(item => item.type === 'text')?.text ?? '' };
  }
  throw new Error(`No result of ${name} was sent`);
}

/** One call of the scripted model, then its closing words; the card it asks (or none) answered with `answer`. */
async function callTool(page, name, args, { asks = null, answer = 'allow' } = {}) {
  await queueReplies(page, [{ calls: [{ name, args }] }, { text: `Done with ${name}.` }]);
  await send(page, `Please ${name}`);
  if (asks !== null) {
    await expect(card(page)).toHaveAttribute('data-asking', asks);
    await card(page).locator(answer === 'allow' ? '.agent-confirm-allow' : '.agent-confirm-deny').click();
  }
  await waitForTurnEnd(page);
  await expect(card(page)).toHaveCount(0);
  return lastResult(page, name);
}

/**
 * The person's own steps, so the tour and the report have something to show
 * (the dataset opens colored by cell_type, its first coloring: score is a step).
 */
async function makeSteps(page) {
  await page.evaluate(async field => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const actions = getActions();
    await actions.dispatch('color.by', { field });
    await actions.dispatch('highlight.cells', { cells: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] });
  }, SCORE);
}

async function setSummariesOnly(page, on) {
  await page.evaluate(value => {
    const id = window._cellucidHistories.current().dataset.id;
    window._cellucidUi.agents.dataStore.setSummariesOnly(id, value);
  }, on);
}

test.describe('agent: what a person does', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(installScriptedModel);
  });

  test('through the chat: the tour and the report', async ({ page }) => {
    const errors = observeProductErrors(page);
    await openAgentDataset(page);
    await makeSteps(page);
    await openChat(page);

    await test.step("the guided tour starts and stops as the panel's does; the report as text is not asked, as a file it is", async () => {
      const head = await page.evaluate(() => window._cellucidHistories.current().active.headId);

      const started = await callTool(page, 'history_tour_start', {});
      expect(started.isError, started.text).toBe(false);
      const tour = resultJson(started.text);
      expect(tour).toMatchObject({ returns_to: head, branch: { name: 'Main' } });
      expect(tour.steps).toBeGreaterThanOrEqual(2);
      await expect(page.locator('.history-tour-bar')).toBeVisible();

      const stopped = await callTool(page, 'history_tour_stop', {});
      expect(resultJson(stopped.text)).toEqual({ stopped: true, head });
      await expect(page.locator('.history-tour-bar')).toHaveCount(0);
      expect(resultJson((await callTool(page, 'history_tour_stop', {})).text)).toEqual({ stopped: false, head });

      // Recording paused with a change: the tour first asks the paused card, as the panel's Tour does. While the
      // person reads it the agent's call waits on them, not on work: the page is idle.
      await page.evaluate(async field => {
        const { getActions } = await import('/assets/js/app/actions/index.js');
        await window._cellucidHistories.current().setRecording(false);
        await getActions().dispatch('color.by', { field });
      }, CELL_TYPE);
      await queueReplies(page, [{ calls: [{ name: 'history_tour_start', args: {} }] }, { text: 'Done with history_tour_start.' }]);
      await send(page, 'Please history_tour_start');
      // The paused card: the app's question dialog, open.
      const pausedCard = page.locator('dialog.confirm-dialog[open]');
      await expect(pausedCard).toBeVisible();
      // The page settles with the card still asking: a call that waited on work would hold idle() until it closes.
      await page.evaluate(async () => {
        const { getActions } = await import('/assets/js/app/actions/index.js');
        await getActions().idle();
      });
      await expect(pausedCard, 'the call waits on the person while the card asks').toBeVisible();
      await page.getByRole('button', { name: 'Discard and go' }).click();
      await waitForTurnEnd(page);
      const paused = await lastResult(page, 'history_tour_start');
      expect(paused.isError, paused.text).toBe(false);
      expect(resultJson(paused.text)).toMatchObject({ returns_to: head });
      expect(resultJson((await callTool(page, 'history_tour_stop', {})).text)).toEqual({ stopped: true, head });
      await page.evaluate(() => window._cellucidHistories.current().setRecording(true));

      const text = await callTool(page, 'history_report', { as: 'text' });
      const asText = resultJson(text.text);
      expect(asText).toMatchObject({ as: 'text', file: null, steps: tour.steps, pictures: 0 });
      expect(asText.html.startsWith('<!doctype html>')).toBe(true);
      expect(asText.html).toContain('History report');

      const refusedPictures = await callTool(page, 'history_report', { as: 'text', pictures: 'default' });
      expect(refusedPictures.isError).toBe(true);
      expect(refusedPictures.text).toContain('A report as text has no pictures');

      const download = page.waitForEvent('download');
      const asFile = await callTool(page, 'history_report', { file: 'My report' }, { asks: 'writes-file' });
      await expectDownloadNamed(await download, 'My report.html');
      expect(resultJson(asFile.text)).toMatchObject({ as: 'file', file: 'My report.html', html: null, steps: tour.steps });

      const written = page.waitForEvent('download');
      const asMethods = await callTool(page, 'history_report', { as: 'methods' }, { asks: 'writes-file' });
      const methodsFile = await written;
      const { file: methodsName } = resultJson(asMethods.text);
      expect(methodsName).toMatch(/ methods\.txt$/);
      await expectDownloadNamed(methodsFile, methodsName);
      expect(await readFile(await methodsFile.path(), 'utf8'))
        .toBe(`${resultJson((await callTool(page, 'history_methods', {})).text).text}\n`);
      const asked = page.waitForEvent('download');
      await callTool(page, 'history_report', { as: 'methods', file: 'methods.md' }, { asks: 'writes-file' });
      await expectDownloadNamed(await asked, 'methods.md');

      // Stopped while it shows a step for a picture, a report ends at once: the step under way is stopped with it, no
      // later step is shown, and the step shown before comes back.
      const stoppedReport = await page.evaluate(async () => {
        const { getActions } = await import('/assets/js/app/actions/index.js');
        const { cancelled } = await import('/assets/js/utils/abort.js');
        const actions = getActions();
        const history = window._cellucidHistories.current().active;
        const head = history.headId;
        const path = [];
        for (let id = head; history.steps.get(id).parent !== null; id = history.steps.get(id).parent) path.unshift(id);
        const stop = new AbortController();
        const jumps = [];
        const off = actions.subscribe(event => {
          if (event.type !== 'history.jump') return;
          jumps.push([event.kind, event.params.step]);
          if (event.kind === 'start' && jumps.length === 1) stop.abort(cancelled('user', 'The person stopped Claude.'));
        });
        try {
          const ended = await actions.dispatch('history.report', { pictures: path }, { signal: stop.signal }).then(() => 'made', error => error.name);
          return { ended, jumps, path, head, shown: history.headId };
        } finally {
          off();
        }
      });
      expect(stoppedReport.path.length, 'a picture of a step before the one shown').toBeGreaterThan(1);
      expect(stoppedReport).toMatchObject({ ended: 'AbortError', shown: stoppedReport.head });
      expect(stoppedReport.jumps, 'the step under way stopped, no later one begun').toEqual([['start', stoppedReport.path[0]], ['failed', stoppedReport.path[0]]]);

      const declined = await callTool(page, 'history_report', {}, { asks: 'writes-file', answer: 'deny' });
      expect(declined.isError).toBe(true);
      expect(declined.text).toContain('The person declined');
      expect(errors).toEqual([]);
    });
  });

  // One opening and one chat. The exports come last: they switch names and summaries only on.
  test('through the chat: what this browser keeps, publishing, and exports', async ({ page }) => {
    const errors = observeProductErrors(page);
    await openAgentDataset(page);
    await makeSteps(page);
    await openChat(page);

    await test.step('what this browser keeps: listed with sizes, removed only once the person allows it; My datasets forgets by name', async () => {
      const stored = resultJson((await callTool(page, 'stored_list', {})).text);
      expect(stored).toMatchObject({ saved_states: { count: expect.any(Number) }, my_datasets: { count: expect.any(Number) } });
      expect(Array.isArray(stored.datasets)).toBe(true);

      const nothing = await callTool(page, 'stored_remove', {}, { asks: 'deletes-saved' });
      expect(nothing.isError).toBe(true);
      expect(nothing.text).toContain('Name what to remove');
      const declined = await callTool(page, 'stored_remove', { connection_speeds: true }, { asks: 'deletes-saved', answer: 'deny' });
      expect(declined.isError).toBe(true);
      const removed = resultJson((await callTool(page, 'stored_remove', { connection_speeds: true }, { asks: 'deletes-saved' })).text);
      expect(removed).toMatchObject({ removed: 0, saved_states: 0, my_datasets: 0, decoder_choices: 0, said: expect.any(String) });

      // The sample open is one of My datasets, with the history kept of it; so is a link the person imported from a library file.
      await addImportedDataset(page);
      const listed = resultJson((await callTool(page, 'datasets_list', {})).text);
      const open = expect.objectContaining({ name: 'Current UI fixture', kind: 'sample', agent_can_open: true });
      expect(listed.my_datasets).toHaveLength(2);
      expect(listed.my_datasets).toContainEqual(open);
      expect(listed.my_datasets).toContainEqual(expect.objectContaining({
        name: 'Imported atlas', kind: 'link', size: null, saved_states: 0, saved_states_bytes: 0, kept_bytes: 0, agent_can_open: true,
      }));
      const unknown = await callTool(page, 'my_datasets_forget', { name: 'No such dataset' }, { asks: 'deletes-saved' });
      expect(unknown.isError).toBe(true);
      expect(unknown.text).toContain('No dataset in My datasets is called');
      const forgotten = resultJson((await callTool(page, 'my_datasets_forget', { name: 'imported atlas' }, { asks: 'deletes-saved' })).text);
      expect(forgotten).toMatchObject({ name: 'Imported atlas', saved_states: 0 });
      const after = resultJson((await callTool(page, 'datasets_list', {})).text);
      expect(after.my_datasets).toEqual([open]);
      expect(errors).toEqual([]);
    });

    await test.step('the share link is made without a question (it sends nothing); a vote, which publishes, refused in one sentence, before any question, until the person connects a repository', async () => {
      const link = await callTool(page, 'dataset_share_link', {});
      const made = resultJson(link.text);
      expect(made.link).toMatch(/^https:\/\/app\.cellucid\.com\/\?/);
      expect(made.badge).toContain(made.link);
      expect(made.embed).toContain('<iframe');
      expect(made.access_left_out).toBe(false);

      const suggestions = await callTool(page, 'annotation_suggestions', { field: CELL_TYPE });
      expect(suggestions.isError).toBe(true);
      expect(suggestions.text).toContain('Community annotation is not connected for the dataset shown');
      // A vote is asked about once it is known to publish something (`confirmAt: 'handler'`): refused first, nothing asked.
      const vote = await callTool(page, 'annotation_publish', { votes: [{ field: CELL_TYPE, category: 'T cells', suggestion: 'CD4+ T cell', vote: 'up' }] });
      expect(vote.isError).toBe(true);
      expect(vote.text).toContain('Community annotation is not connected for the dataset shown');
      expect(errors).toEqual([]);
    });

    await test.step('exports write files the person receives, asked first; with names and summaries only they still run and tell no value of a cell', async () => {
      let download = page.waitForEvent('download');
      const cells = await callTool(page, 'cells_export', {}, { asks: 'writes-file' });
      await expectDownloadNamed(await download, 'Page_1_cells.csv');
      expect(resultJson(cells.text)).toMatchObject({ file: 'Page_1_cells.csv', format: 'csv', page: 'Page 1', cells: 10, renamed: [] });

      await setSummariesOnly(page, true);
      download = page.waitForEvent('download');
      const field = await callTool(page, 'field_export', { field: CELL_TYPE }, { asks: 'writes-file' });
      await expectDownloadNamed(await download, 'cell_type.csv');
      const fieldResult = resultJson(field.text);
      expect(Object.keys(fieldResult).sort()).toEqual(['bytes', 'field', 'file', 'kind']);
      expect(fieldResult).toMatchObject({ field: 'cell_type', kind: 'categorical' });

      download = page.waitForEvent('download');
      const figure = await callTool(page, 'figure_export', {}, { asks: 'writes-file' });
      expect(figure.isError, figure.text).toBe(false);
      const written = resultJson(figure.text);
      await expectDownloadNamed(await download, written.zip ? /\.zip$/ : written.files[0].file);
      expect(written.files.length).toBeGreaterThan(0);

      const noPage = await callTool(page, 'cells_export', { page: 'Nowhere' }, { asks: 'writes-file' });
      expect(noPage.isError).toBe(true);
      expect(noPage.text).toContain('There is no highlight page');
      expect(errors).toEqual([]);
    });
  });

});
