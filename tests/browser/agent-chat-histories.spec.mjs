/**
 * An agent's history actions that show another history go on in its turn.
 * Verifying a branch replays it on a scratch history of its own and comes
 * back; starting, using or replaying a history shows that one. The chat does not
 * take a change of the history shown for the person's: the turn is not
 * stopped, and the call that is running is not answered "The page closed
 * before this call finished; nothing was applied" with the turn ended "The
 * page closed during this turn". Starting a history works for every agent:
 * the new history's opening names no turn it does not hold. With the
 * scripted model (`helpers/agent-chat.mjs`). A message sent while the history
 * the person continues is still being read waits for it.
 */
import { expect, test } from './helpers/test.mjs';
import {
  AGENT_DATASET_URL, CELL_TYPE, COLOR_BY_SCORE, agentRequests, installScriptedModel, observeProductErrors, openAgentDataset, openChat, queueReplies,
  resultJson, say, waitForTurnEnd,
} from './helpers/agent-chat.mjs';
import { continueOffer, continueWhereLeftOff, dismissWelcome } from './helpers/welcome.mjs';
import { savedStatesOnceSaid, whenHistoryKept } from './helpers/state-history.mjs';

test.describe('agent chat: history actions that show another history', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(installScriptedModel);
  });

  // One opening and one chat: the second step goes on in the history the first one started.
  test('history actions that show another history go on in their turn: a branch verified and a history started, then a saved state opened', async ({ page }) => {
    const errors = observeProductErrors(page);
    await openAgentDataset(page);
    await openChat(page);
    const log = page.locator('#agent-chat-log');

    await test.step('verifying a branch and starting a history go on in the turn: no stop, no call said lost, the conversation kept where it ends', async () => {
      await queueReplies(page, [
        { calls: [COLOR_BY_SCORE] },
        { calls: [{ name: 'history_verify', args: { branch: 'Main' } }] },
        { calls: [{ name: 'history_start', args: { name: 'Second look' } }] },
        { text: 'Main replays exactly, and a second history is started.' },
      ]);
      await say(page, 'Color by score, verify Main, then start a second history');
      await waitForTurnEnd(page);
      await expect(log.locator('.agent-msg-agent').last()).toContainText('Main replays exactly, and a second history is started.');
      await expect(log.locator('.agent-msg-note')).toHaveCount(0);

      const kept = await page.evaluate(() => {
        const history = window._cellucidHistories.current();
        const messages = window._cellucidUi.agents.chat.conversation.messages;
        const results = messages.filter(message => message.role === 'tool').flatMap(message => message.results);
        return {
          history: history.active.name,
          chats: history.chatsOf(history.active.id).map(([, transcript]) => transcript.messages.map(message => message.role)),
          results: results.map(result => ({ name: result.name, isError: result.isError, interrupted: result.interrupted === true })),
          verified: results.find(result => result.name === 'history_verify')?.content?.[0]?.text ?? '',
        };
      });
      expect(kept.results).toEqual([
        { name: 'color_by', isError: false, interrupted: false },
        { name: 'history_verify', isError: false, interrupted: false },
        { name: 'history_start', isError: false, interrupted: false },
      ]);
      expect(kept.verified).toContain('"reproduced":true');
      expect(kept.history).toBe('Second look');
      expect(kept.chats).toEqual([['user', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'tool', 'assistant']]);
      expect(errors).toEqual([]);
    });

    await test.step('opening a saved state to continue it goes on in the turn that opened it', async () => {
      // `history_saved_open` is the Session's Open…: an agent asked to "continue my saved
      // work" opens the state instead of only replaying it. The load it makes is
      // the turn's own: the chat stops a turn at any other load.
      await queueReplies(page, [
        { calls: [COLOR_BY_SCORE] },
        { calls: [{ name: 'history_save', args: { name: 'Scored' } }] },
        { text: 'Saved as Scored.' },
      ]);
      await say(page, 'Color by score and save it as Scored');
      const saved = (await savedStatesOnceSaid(page)).find(state => state.name === 'Scored').id;
      await queueReplies(page, [
        { calls: [{ name: 'color_by', args: { field: CELL_TYPE } }] },
        { calls: [{ name: 'history_saved_open', args: { saved } }] },
        { text: 'Scored is open again.' },
      ]);
      await say(page, 'Color by cell type, then continue my saved work Scored');
      await waitForTurnEnd(page);
      await expect(log.locator('.agent-msg-agent').last()).toContainText('Scored is open again.');
      await expect(log.locator('.agent-msg-note')).toHaveCount(0);
      const after = await page.evaluate(() => {
        const results = window._cellucidUi.agents.chat.conversation.messages
          .filter(message => message.role === 'tool').flatMap(message => message.results);
        const opened = results.find(result => result.name === 'history_saved_open');
        return { isError: opened.isError, text: opened.content[0].text, field: window._cellucidState.getActiveField()?.key ?? null };
      });
      expect(after.isError, after.text).toBe(false);
      expect(resultJson(after.text)).toMatchObject({ saved, name: 'Scored', dataset_opened: false, already_shown: false });
      // The saved state's own coloring is shown again.
      expect(after.field).toBe('score');

      // Its Stop reaches the history's restore through the page's opening of it: stopped there, it ends at once.
      const stopped = await page.evaluate(async saved => {
        const { getActions } = await import('/assets/js/app/actions/index.js');
        const { cancelled } = await import('/assets/js/utils/abort.js');
        const histories = window._cellucidHistories;
        const load = histories.loadSaved;
        let given;
        histories.loadSaved = (_source, options) => {
          given = options?.signal ?? null;
          if (given === null) return Promise.reject(new Error('the restore is given no signal'));
          return new Promise((_resolve, reject) => given.addEventListener('abort', () => reject(given.reason), { once: true }));
        };
        try {
          const stop = new AbortController();
          const opening = getActions().dispatch('history.saved.open', { saved }, { signal: stop.signal }).then(() => 'opened', error => error.name);
          let ended = false;
          void opening.then(() => { ended = true; });
          while (given === undefined && !ended) await new Promise(resolve => setTimeout(resolve, 0));
          stop.abort(cancelled('user', 'The person stopped Claude.'));
          return { given: given instanceof AbortSignal, ended: await opening };
        } finally {
          histories.loadSaved = load;
        }
      }, saved);
      expect(stopped).toEqual({ given: true, ended: 'AbortError' });
      expect(errors).toEqual([]);
    });
  });

  test('what the person did between turns is told with the next message: after a reload, and when another history is shown', async ({ page }) => {
    const errors = observeProductErrors(page);
    await openAgentDataset(page);
    await openChat(page);
    await queueReplies(page, [{ calls: [COLOR_BY_SCORE] }, { text: 'Colored by score.' }]);
    await say(page, 'Color by score');
    // The person recolors by hand between turns, then the page reloads and they continue.
    await page.evaluate(async field => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('color.by', { field });
    }, CELL_TYPE);
    await whenHistoryKept(page);
    await page.goto(AGENT_DATASET_URL, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
    await continueWhereLeftOff(page);
    // The chat was open and the scripted model chosen: this browser remembers both; the conversation is back.
    await expect(page.locator('#agent-chat-panel')).toBeVisible();
    await expect(page.locator('#agent-chat-log .agent-msg-user .agent-msg-text')).toHaveText('Color by score');
    await queueReplies(page, [{ text: 'You colored by cell type since.' }]);
    await say(page, 'What did I change?');
    const lastUserText = requests => {
      const messages = requests.at(-1).messages;
      const user = messages.findLast(message => message.role === 'user');
      return typeof user.text === 'string' ? user.text : JSON.stringify(user);
    };
    expect(lastUserText(await agentRequests(page))).toMatch(/\[Cellucid: Since your last turn the history changed: The person's step <cellucid-data>"Colored by cell_type"<\/cellucid-data> is now in effect\./);
    // The person starts another history: the chat shows a new conversation, whose first message says which history is shown.
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('history.start', { name: 'Second look' });
    });
    await expect.poll(() => page.evaluate(() => window._cellucidUi.agents.chat.conversation.messages.length)).toBe(0);
    await queueReplies(page, [{ text: 'This is a new history.' }]);
    await say(page, 'Same questions please');
    const told = lastUserText(await agentRequests(page));
    expect(told).toMatch(/\[Cellucid: Since your last turn the person changed what is shown: the history shown is now <cellucid-data>"Second look"<\/cellucid-data> \(it was <cellucid-data>"[^"]+"<\/cellucid-data>\); no step is in effect there yet; this conversation is not the one of your last turn/);
    expect(errors).toEqual([]);
  });

  test('a message sent while the kept history opens waits for it; what was said before Continue is an earlier chat', async ({ page }) => {
    const errors = observeProductErrors(page);
    await openAgentDataset(page);
    await openChat(page);
    await queueReplies(page, [{ calls: [COLOR_BY_SCORE] }, { text: 'Colored by score.' }]);
    await say(page, 'Color by score');
    await page.evaluate(() => window._cellucidHistories.flush());
    await page.goto(AGENT_DATASET_URL, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
    await expect(continueOffer(page)).toBeVisible({ timeout: 60_000 });
    await queueReplies(page, [{ text: 'You are welcome.' }]);
    await say(page, 'Hello before I continue');
    // Continue, and the next message in the same breath: the history is still being read.
    await queueReplies(page, [{ text: 'By score.' }]);
    const held = await page.evaluate(() => {
      const offer = [...document.querySelectorAll('.notification')].find(notice => notice.textContent.includes('Continue where you left off?'));
      [...offer.querySelectorAll('button')].find(button => button.textContent.trim() === 'Continue').click();
      const input = document.querySelector('#agent-chat-input');
      input.value = 'How is it colored?';
      input.form.requestSubmit();
      const chip = document.querySelector('#agent-chat-tray .agent-chat-waiting');
      return { shown: !chip.hidden, text: chip.textContent.trim(), field: input.value };
    });
    expect(held).toEqual({ shown: true, text: 'Next: How is it colored?', field: '' });
    // It goes on the kept conversation, and is answered there.
    await expect(page.locator('#agent-chat-log .agent-msg-user .agent-msg-text')).toHaveText(['Color by score', 'How is it colored?'], { timeout: 60_000 });
    await expect(page.locator('#agent-chat-log .agent-msg-agent').last()).toContainText('By score.');
    await expect(page.locator('#agent-chat-tray .agent-chat-waiting')).toBeHidden();
    // What was said in the history that Continue replaced is a click away.
    await page.locator('#agent-chat-earlier').click();
    await page.locator('.agent-chat-earlier-menu').getByText('Hello before I continue').click();
    await expect(page.locator('#agent-chat-log .agent-msg-user .agent-msg-text')).toHaveText('Hello before I continue');
    expect(errors).toEqual([]);
  });
});
