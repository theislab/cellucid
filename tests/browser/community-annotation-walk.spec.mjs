/**
 * Community annotation as a person and an agent meet it, against a stateful
 * stand-in for the GitHub Worker and repository
 * (`helpers/community-annotation-github.mjs`: every write recorded with its
 * content). The walks:
 *
 * - a vote in the dialog shows as not published, and Publish writes it;
 * - a repository connected in the wizard is there to vote on at once, and
 *   after a reload everybody's votes and the consensus read as before;
 * - a press opens GitHub sync, and counts a vote, though the panel or the
 *   dialog redraws under it;
 * - without write access and without a fork, Publish links to forking on
 *   GitHub (Cellucid never creates a fork); forked, it opens the pull request;
 * - an agent's votes and suggestions publish only themselves (never the
 *   person's drafts or an author's staged settings), all of a call as one
 *   commit asked once (one agent turn, one commit), with what they are
 *   and where they go; one refused, none is published and nothing is asked;
 *   nothing is published when nothing changes, and no dialog opens;
 * - Stop while a vote is written says honestly what happened, and the next
 *   Publish works;
 * - a category or field renamed here is a display name: votes and
 *   suggestions stay under the dataset's names, for the person, the agent and
 *   across a history jump, and the field stays locked;
 * - a second tab on the same dataset pauses annotation ("Use here"), and the
 *   dataset controls go on working;
 * - another dataset shown while connected, and back: everybody's votes with it;
 * - a sign-in on the page comes back to the address the page left, which the
 *   sign-in service is never told, and to the dialog it was started in, whether
 *   GitHub grants or refuses it, and Back is the page as it was;
 * - a sign-in on the page, and a page opened signed in, take in the person's
 *   own file as GitHub holds it before any Pull: its votes are theirs here,
 *   beside everybody's as last pulled, a Publish before the first Pull keeps
 *   those on suggestions not read here yet, and nothing is unpublished;
 * - two authors merge and undo merges: each keeps what they have not
 *   published and takes what the other published, and an author's Publish
 *   before the first Pull leaves the repository's settings and merges;
 * - a dropped connection while publishing, and a sign-in GitHub refuses
 *   (expired): signed out, the repository and the unpublished vote kept.
 */
import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { whenStartupCodeLoaded } from './helpers/dataset-ready.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { nextFrames, pressAcross, spaceAcross } from './helpers/press-across.mjs';
import { whenNotified } from './helpers/what-pages-said.mjs';
import {
  installScriptedModel, observeProductErrors, openChat, queueReplies, resultJson, waitForTurnEnd,
} from './helpers/agent-chat.mjs';
import {
  AT, AUTH_USER, AUTH_USER_KEY, REPO, WORKER_ORIGIN, configDocument, hourlyLimit, installAnnotationRepository, remoteUserFile, signedIn, signedOut,
  suggestion, userDocument,
} from './helpers/community-annotation-github.mjs';

const DATASET = 'current-ui';
const FIELD = Object.freeze({ source: 'obs', key: 'cell_type' });
const OWN_FILE = `annotations/users/${AUTH_USER_KEY}.json`;

function deepLink({ repo = true, dataset = DATASET } = {}) {
  return `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=${dataset}`
    + (repo ? `&annotations=${encodeURIComponent(`${REPO}@main`)}` : '') + '&acceptance=community-annotation-walk';
}

function config({ minAnnotators = 2 } = {}) {
  return configDocument([{ id: DATASET, name: 'Current UI fixture', field: 'cell_type', minAnnotators, threshold: 0.5 }]);
}

function communityUsers() {
  return {
    ghid_51: userDocument(51, 'l-marchetti', DATASET, {
      'cell_type:alpha': [suggestion('ghid_51_alpha-1', 'Alpha cell', 51, { ontologyId: 'CL:0000171', evidence: 'Gcg high.' })],
      'cell_type:beta': [suggestion('ghid_51_beta-1', 'Beta cell', 51)],
    }, { 'ghid_51_alpha-1': 'up', 'ghid_51_beta-1': 'up' }),
    ghid_77: userDocument(77, 's-abadi', DATASET, { 'cell_type:alpha': [suggestion('ghid_77_alpha-2', 'Alpha (immature)', 77)] }, { 'ghid_77_alpha-2': 'up', 'ghid_51_alpha-1': 'down' }),
    ghid_88: userDocument(88, 'm-haddad', DATASET, {}, { 'ghid_51_alpha-1': 'up', 'ghid_51_beta-1': 'up' }),
  };
}

const section = page => page.locator('#community-annotation-section');

async function openSection(page) {
  const root = section(page);
  if (!(await root.evaluate(element => element.open))) await root.locator(':scope > summary').click();
  return root;
}

/** Open the dataset connected to the repository, the panel open on it. */
async function openConnected(page, { url = deepLink() } = {}) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  const root = await openSection(page);
  await expect(root).toContainText(REPO);
  return root;
}

async function syncModal(page) {
  await section(page).getByRole('button', { name: 'GitHub sync…', exact: true }).click();
  return page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)').last();
}

/** Back from signing in at GitHub: the dialog the person left is open again; closed here. */
async function syncDialogAgain(page) {
  const modal = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)').last();
  await expect(modal).toContainText('GitHub sync');
  await modal.getByRole('button', { name: 'Close' }).first().click();
  await expect(modal).toBeHidden();
}

async function pull(page) {
  const modal = await syncModal(page);
  await modal.getByRole('button', { name: /Pull/ }).first().click();
  await expect(modal).toContainText('Pulled latest annotations.');
  await modal.getByRole('button', { name: 'Close' }).first().click();
  await expect(modal).toBeHidden();
}

async function colorBy(page, key) {
  const option = page.locator('#categorical-field option').filter({ hasText: key }).first();
  await page.locator('#categorical-field').selectOption({ label: await option.innerText() });
  await expect(page.locator('[aria-label^="Vote on category"]').first()).toBeVisible();
}

const voteButton = (page, label, direction) => page.locator(
  `.community-annotation-vote-btn.vote-${direction}[aria-label^="${direction === 'up' ? 'Upvote' : 'Downvote'} ${label};"]`,
);

/** What the agent's last tool call answered: its text. */
async function lastToolText(page) {
  return page.evaluate(() => window.__agentRequests.at(-1).messages.at(-1).results?.[0]?.content?.[0]?.text ?? null);
}

async function dispatchAsAgent(page, type, params, turn) {
  return page.evaluate(async ({ type: actionType, params: actionParams, turn: turnId }) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    try {
      const { outcome } = await getActions().dispatch(actionType, actionParams, { origin: 'agent', agent: 'Claude', turn: turnId });
      return { outcome };
    } catch (error) {
      return { code: error.code ?? null, message: error.message };
    }
  }, { type, params, turn });
}

/** The person's profile filled in, so their own Publish does not ask for it ("Your identity"). */
async function fillProfile(page, displayName = 'Tess Tester') {
  await page.evaluate(async name => {
    const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
    const session = getCommunityAnnotationSession();
    session.setProfile({ ...session.getProfile(), displayName: name });
  }, displayName);
}

/** Product errors, without the 404 a browser logs for a file the repository does not hold yet (the person's own, before their first Publish). */
function productErrors(errors) {
  return errors.filter(line => !/Failed to load resource: the server responded with a status of 404/.test(line));
}

async function allowPublishing(page) {
  await page.evaluate(() => window._cellucidUi.agents.presence.permissions.set({ kinds: { publishes: 'allow' } }));
}

test.describe('community annotation walk', () => {
  test.describe.configure({ timeout: 120_000 });

  test('a vote in the dialog shows as not published, and Publish writes only the person\'s file', async ({ page }) => {
    const errors = observeProductErrors(page);
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers(), author: false });
    const root = await openConnected(page);
    // Connected by the link, never pulled: the panel says so, with the press it needs.
    const unpulled = root.getByRole('group', { name: 'Not pulled' });
    await expect(unpulled).toContainText('Votes not pulled yet');
    await unpulled.getByRole('button', { name: 'Pull latest' }).press('Enter');
    await expect(unpulled).toHaveCount(0);
    // The row went with its press: the keyboard goes on to what follows it.
    await expect(root.getByRole('button', { name: 'GitHub sync…', exact: true })).toBeFocused();
    await fillProfile(page);
    await expect(root.locator('.community-annotation-pending')).toContainText('1 change not published');
    await root.locator('.community-annotation-pending').getByRole('button', { name: 'Publish' }).click();
    await expect(root.locator('.community-annotation-pending')).toHaveCount(0);
    await colorBy(page, 'cell_type');
    await page.locator('[aria-label="Vote on category alpha"]').click();
    await voteButton(page, 'Alpha cell', 'up').click();
    await expect(voteButton(page, 'Alpha cell', 'up')).toHaveAttribute('aria-pressed', 'true');
    // A suggestion half written when the dialog is closed is there when the category is opened again, and in no other.
    const label = page.getByPlaceholder('Label (required)');
    const evidence = page.getByPlaceholder('Evidence (optional)');
    await label.fill('Alpha, stressed');
    await evidence.fill('GCG low, DDIT3 high.');
    await page.keyboard.press('Escape');
    await page.locator('[aria-label="Vote on category beta"]').click();
    await expect(label).toBeVisible();
    await expect(label).toHaveValue('');
    await page.keyboard.press('Escape');
    await page.locator('[aria-label="Vote on category alpha"]').click();
    await expect(label).toHaveValue('Alpha, stressed');
    await expect(evidence).toHaveValue('GCG low, DDIT3 high.');
    const voting = page.locator('dialog[open]').last();
    await voting.getByRole('button', { name: 'Clear', exact: true }).last().click();
    await expect(label).toHaveValue('');
    await page.keyboard.press('Escape');
    const pending = root.locator('.community-annotation-pending');
    await expect(pending).toContainText('1 change not published');
    const before = repository.mutations.length;
    await pending.getByRole('button', { name: 'Publish' }).click();
    await expect(pending).toHaveCount(0);
    const writes = repository.mutations.slice(before);
    expect(writes.map(write => write.contentPath)).toEqual([OWN_FILE]);
    expect(remoteUserFile(repository).datasets[DATASET].votes).toEqual({ 'ghid_51_alpha-1': 'up' });
    expect(productErrors(errors)).toEqual([]);
  });

  test('a repository connected in the wizard is there to vote on at once, and after a reload everybody\'s votes and the consensus read as before', async ({ page }) => {
    const errors = observeProductErrors(page);
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers(), author: false });
    await page.goto(deepLink({ repo: false }), { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    // A category is shown while the repository is connected: its legend is drawn again during the Pull.
    await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
    const rows = page.locator('.legend-item .legend-label');
    await expect(rows.first()).toContainText('alpha');

    const root = await openSection(page);
    await root.getByRole('button', { name: 'Connect repo', exact: true }).click();
    const modal = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)').last();
    await modal.getByRole('button', { name: 'Next', exact: true }).click();
    await modal.getByRole('button', { name: new RegExp(`^${REPO}`) }).click();
    await modal.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(root).toContainText(REPO);

    await page.locator('[aria-label="Vote on category alpha"]').click();
    await voteButton(page, 'Alpha cell', 'up').click();
    await page.keyboard.press('Escape');
    const pending = root.locator('.community-annotation-pending');
    await expect(pending).toContainText('1 change not published');
    // The first Publish asks for the profile, over the dialog it was pressed in; closed, nothing is published.
    const sync = await syncModal(page);
    const profile = page.getByRole('dialog', { name: 'Your identity' });
    await sync.getByRole('button', { name: 'Publish', exact: true }).click();
    await profile.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(profile).toHaveCount(0);
    await expect(sync).toContainText('Canceled.');
    expect(repository.mutations).toEqual([]);
    // Left blank it is an answer: published from that dialog, and never asked again.
    await sync.getByRole('button', { name: 'Publish', exact: true }).click();
    await profile.getByRole('button', { name: 'Save and publish', exact: true }).click();
    await expect(sync).toContainText('Published.');
    await expect(pending).toHaveCount(0);
    expect(remoteUserFile(repository).datasets[DATASET].votes).toEqual({ 'ghid_51_alpha-1': 'up' });
    await sync.getByRole('button', { name: 'Close' }).first().click();
    await page.locator('[aria-label="Vote on category alpha"]').click();
    await voteButton(page, 'Alpha (immature)', 'down').click();
    await page.keyboard.press('Escape');
    await pending.getByRole('button', { name: 'Publish' }).click();
    await expect(pending).toHaveCount(0);
    expect(remoteUserFile(repository).datasets[DATASET].votes).toEqual({ 'ghid_51_alpha-1': 'up', 'ghid_77_alpha-2': 'down' });

    /** What the legend says of each category, and the labels of the consensus column built from it. */
    const readTogether = async () => {
      const votes = await rows.allInnerTexts();
      const part = root.getByRole('button', { name: 'Consensus column', exact: true });
      if (await part.getAttribute('aria-expanded') !== 'true') await part.click();
      await root.getByRole('button', { name: 'Build derived column' }).click();
      const column = page.locator('#categorical-field option', { hasText: 'community_cell_type' });
      await expect(column).toHaveCount(1);
      await page.locator('#categorical-field').selectOption(await column.getAttribute('value'));
      await expect(rows.last()).toContainText('Pending');
      return { votes, consensus: await rows.allInnerTexts() };
    };
    await expect(rows.first()).toContainText('3 upvotes, 1 downvote');
    const before = await readTogether();
    expect(before.votes[0]).toContain('3 upvotes, 1 downvote');
    expect(before.votes[1]).toContain('2 upvotes, 0 downvotes');
    expect(before.consensus).toContain('Beta cell');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await openSection(page);
    await colorBy(page, 'cell_type');
    await expect(rows.first()).toContainText('3 upvotes, 1 downvote');
    expect(await readTogether()).toEqual(before);
    expect(productErrors(errors)).toEqual([]);
  });

  test('a press opens GitHub sync and counts a vote though the panel or the dialog redraws under it', async ({ page }) => {
    await signedIn(page);
    await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    const root = await openConnected(page);
    const sync = root.getByRole('button', { name: 'GitHub sync…', exact: true });
    const modal = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)').last();
    // Each is asked to redraw while the button is held, as when a background
    // check of the repository or an automatic Pull lands.
    await pressAcross(page, sync, () => fillProfile(page));
    await modal.getByRole('button', { name: /Pull/ }).first().click();
    await expect(modal).toContainText('Pulled latest annotations.');
    await modal.getByRole('button', { name: 'Close' }).first().click();
    // The redraw asked for during the press is drawn once it has ended.
    await expect(root).toContainText('Tess Tester');

    // Space held on the button is a press too: it acts on Space's release.
    await spaceAcross(page, sync, () => fillProfile(page, 'Tess Key'));
    await expect(modal.getByRole('button', { name: /Pull/ }).first()).toBeVisible();
    await modal.getByRole('button', { name: 'Close' }).first().click();
    await expect(root).toContainText('Tess Key');

    // A secondary press opens a context menu, which may take its release:
    // the panel is not held by it, so a redraw lands at once.
    await sync.hover();
    await page.mouse.down({ button: 'right' });
    await fillProfile(page, 'Tess Menu');
    await expect(root).toContainText('Tess Menu');
    await page.mouse.up({ button: 'right' });
    await page.keyboard.press('Escape');

    // Two fingers down: the second one's release leaves the first's press
    // under way, and the panel's redraw waits for the first.
    const touch = { isPrimary: true, button: 0, buttons: 1, pointerType: 'touch', bubbles: true, cancelable: true, composed: true };
    const elsewhere = page.locator('#dataset-name');
    await sync.dispatchEvent('pointerdown', { ...touch, pointerId: 31 });
    await elsewhere.dispatchEvent('pointerdown', { ...touch, pointerId: 32, isPrimary: false });
    await elsewhere.dispatchEvent('pointerup', { ...touch, pointerId: 32, isPrimary: false, buttons: 0 });
    await fillProfile(page, 'Tess Two');
    await nextFrames(page);
    await nextFrames(page);
    await expect(root).not.toContainText('Tess Two');
    await sync.dispatchEvent('pointerup', { ...touch, pointerId: 31, buttons: 0 });
    await expect(root).toContainText('Tess Two');

    // The legend's rows are built again when the annotation changes: a press
    // on a row's checkbox still acts.
    await colorBy(page, 'cell_type');
    const alphaBox = page.locator('.legend-item', { has: page.locator('.legend-label-main', { hasText: /^alpha$/ }) }).locator('.legend-checkbox');
    await pressAcross(page, alphaBox, () => fillProfile(page, 'Tess Legend'));
    await expect(alphaBox).not.toBeChecked();
    await alphaBox.check();

    await page.locator('[aria-label="Vote on category alpha"]').click();
    await pressAcross(page, voteButton(page, 'Alpha cell', 'up'), () => fillProfile(page, 'Tess T.'));
    await expect(voteButton(page, 'Alpha cell', 'up')).toHaveAttribute('aria-pressed', 'true');
  });

  test('without write access and without a fork, Publish links to forking on GitHub; once forked, it opens the pull request', async ({ page }) => {
    const errors = observeProductErrors(page);
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers(), author: false, push: false });
    const root = await openConnected(page);
    await pull(page);
    await fillProfile(page);
    const pending = root.locator('.community-annotation-pending');
    await expect(pending).toContainText('1 change not published');
    await pending.getByRole('button', { name: 'Publish' }).click();
    await expect(root).toContainText(`You have no fork of ${REPO} yet: fork it on GitHub, then Publish again.`);
    const link = root.getByRole('link', { name: 'Fork on GitHub' });
    await expect(link).toHaveAttribute('href', `https://github.com/${REPO}/fork`);
    await expect(link).toHaveAttribute('target', '_blank');
    // Cellucid never creates the fork, nor writes anything.
    expect(repository.github.log.filter(line => /^(PUT|PATCH|POST) \/api\//.test(line))).toEqual([]);
    expect(repository.github.pulls).toEqual([]);

    // The person forks on GitHub, then publishes again.
    repository.github.forkOnGitHub();
    await pending.getByRole('button', { name: 'Publish' }).click();
    await expect(link).toHaveCount(0);
    // A pull request from the fork (the change counts as published once it is merged).
    await expect.poll(() => repository.github.pulls.map(pr => pr.headRepo)).toEqual([`${AUTH_USER.login}/${REPO.split('/')[1]}`]);
    await expect(root).not.toContainText('You have no fork');
    expect(productErrors(errors)).toEqual([]);
  });

  test('an agent\'s vote publishes only itself, asks with what it is, and nothing when nothing changes', async ({ page }) => {
    await page.addInitScript(installScriptedModel);
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    await openConnected(page);
    await pull(page);
    // Unpublished work of the person: a draft suggestion, and (an author) staged settings.
    await page.evaluate(async () => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      const session = getCommunityAnnotationSession();
      session.setFieldCategories('cell_type', ['alpha', 'beta', 'gamma']);
      session.addSuggestion('cell_type', 'gamma', { label: 'UNPUBLISHED DRAFT label' });
      session.setAnnotatableConsensusSettings('cell_type', { minAnnotators: 5, threshold: 0.9 });
    });
    await expect(section(page).locator('.community-annotation-pending')).toContainText('not published');
    await openChat(page);
    await queueReplies(page, [
      { text: 'Voting.', calls: [{ name: 'annotation_publish', args: { votes: [{ field: FIELD, category: 'alpha', suggestion: 'Alpha cell', vote: 'up' }] } }] },
      { text: 'Done.' },
    ]);
    const before = repository.mutations.length;
    await page.locator('#agent-chat-input').fill('upvote Alpha cell for alpha');
    await page.locator('#agent-chat-input').press('Enter');
    const card = page.locator('#agent-presence .agent-confirm');
    await expect(card).toHaveCount(1);
    // The question names the vote and where it goes, and that nothing else is published.
    await expect(card).toContainText('Alpha cell');
    await expect(card).toContainText(`publishes 1 vote to ${REPO}@main as one commit`);
    await expect(card).toContainText('Nothing else is published');
    await card.locator('.agent-confirm-allow').click();
    await waitForTurnEnd(page);
    const writes = repository.mutations.slice(before);
    expect(writes.map(write => write.contentPath)).toEqual([OWN_FILE]);
    expect(writes[0].decoded).not.toContain('UNPUBLISHED DRAFT');
    expect(remoteUserFile(repository).datasets[DATASET].votes).toEqual({ 'ghid_51_alpha-1': 'up' });
    const result = resultJson(await lastToolText(page));
    expect(result).toMatchObject({ published: 'repository', pull_request: null, votes: [{ category: 'alpha', suggestion: 'Alpha cell', vote: 'up' }], suggestions: [] });
    expect(result.not_published).toBeGreaterThanOrEqual(2);
    // The draft and the settings are still the person's, not published.
    await expect(section(page).locator('.community-annotation-pending')).toContainText('not published');

    // The same vote again: nothing is asked, nothing is written.
    const settled = repository.mutations.length;
    await queueReplies(page, [{ calls: [{ name: 'annotation_publish', args: { votes: [{ field: FIELD, category: 'alpha', suggestion: 'Alpha cell', vote: 'up' }] } }] }, { text: 'ok' }]);
    await page.locator('#agent-chat-input').fill('upvote it again');
    await page.locator('#agent-chat-input').press('Enter');
    await waitForTurnEnd(page);
    expect(repository.mutations.length).toBe(settled);
    expect(resultJson(await lastToolText(page))).toMatchObject({ published: 'unchanged', votes: [{ suggestion: 'Alpha cell', vote: 'up' }] });
  });

  test('an agent reads the consensus, the people and its own vote, in pages; a label two people proposed is one suggestion', async ({ page }) => {
    await signedIn(page);
    const users = communityUsers();
    users.ghid_88.datasets[DATASET].suggestions = { 'cell_type:alpha': [suggestion('ghid_88_alpha-dup', 'Alpha cell', 88)] };
    const repository = await installAnnotationRepository(page, { config: config({ minAnnotators: 2 }), users });
    await openConnected(page);
    await pull(page);
    const read = await dispatchAsAgent(page, 'annotation.suggestions', { field: FIELD, category: 'alpha' }, 'read');
    const alpha = read.outcome.categories[0];
    expect(read.outcome.pulled_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(read.outcome.next).toBeNull();
    expect(alpha.consensus).toMatchObject({ status: expect.stringMatching(/^(consensus|disputed|pending)$/), voters: 3 });
    // The same label proposed twice is one suggestion, shown as the earliest proposal.
    expect(alpha.suggestions.filter(entry => entry.label === 'Alpha cell').map(entry => entry.id)).toEqual(['ghid_51_alpha-1']);
    const first = alpha.suggestions.find(entry => entry.id === 'ghid_51_alpha-1');
    expect(first.by).toContain('@l-marchetti');
    expect(first.by).not.toMatch(/ghid_/);
    expect(first).toMatchObject({ mine: null, mine_delegated: false });
    // Named by its label, the vote goes to that one suggestion.
    await allowPublishing(page);
    const voted = await dispatchAsAgent(page, 'annotation.publish', { votes: [{ field: FIELD, category: 'alpha', suggestion: 'Alpha cell', vote: 'up' }] }, 'vote');
    expect(voted, JSON.stringify(voted)).toHaveProperty('outcome');
    expect(voted.outcome).toMatchObject({ published: 'repository', votes: [{ suggestion: 'Alpha cell', vote: 'up' }] });
    expect(remoteUserFile(repository).datasets[DATASET].votes).toEqual({ 'ghid_51_alpha-1': 'up' });
  });

  test('an agent reading a repository this browser never pulled reads it pulled, not empty; pull: false reads what is kept', async ({ page }) => {
    // Connected, never pulled: the read does not say "no suggestions" of a repository full of them.
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config({ minAnnotators: 2 }), users: communityUsers() });
    await openConnected(page);
    const read = await dispatchAsAgent(page, 'annotation.suggestions', { field: FIELD, category: 'alpha' }, 'read');
    expect(read, JSON.stringify(read)).toHaveProperty('outcome');
    expect(read.outcome.pulled_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(read.outcome.categories[0].suggestions.map(entry => entry.label)).toEqual(expect.arrayContaining(['Alpha cell', 'Alpha (immature)']));
    // The rule each consensus follows, as the repository sets it for the field.
    expect(read.outcome.consensus_rule).toEqual({ voters_needed: 2, threshold: 0.5 });
    // Another contributor's suggestion lands on GitHub: kept as read until a pull is asked for.
    const users = communityUsers();
    users.ghid_88.datasets[DATASET].suggestions = { 'cell_type:alpha': [suggestion('ghid_88_alpha-3', 'Glucagon+ cell', 88)] };
    repository.put('annotations/users/ghid_88.json', users.ghid_88);
    const kept = await dispatchAsAgent(page, 'annotation.suggestions', { field: FIELD, category: 'alpha' }, 'kept');
    expect(kept.outcome.categories[0].suggestions.map(entry => entry.label)).not.toContain('Glucagon+ cell');
    const pulled = await dispatchAsAgent(page, 'annotation.suggestions', { field: FIELD, category: 'alpha', pull: true }, 'pulled');
    expect(pulled.outcome.categories[0].suggestions.map(entry => entry.label)).toContain('Glucagon+ cell');
    // A read publishes nothing.
    expect(repository.mutations).toEqual([]);
  });

  test('an agent\'s vote never opens the identity dialog', async ({ page }) => {
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    await openConnected(page);
    await pull(page);
    await allowPublishing(page);
    const voted = await dispatchAsAgent(page, 'annotation.publish', { votes: [{ field: FIELD, category: 'beta', suggestion: 'ghid_51_beta-1', vote: 'down' }] }, 'no-profile');
    expect(voted, JSON.stringify(voted)).toHaveProperty('outcome');
    expect(voted.outcome).toMatchObject({ published: 'repository', votes: [{ vote: 'down' }] });
    await expect(page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)')).toHaveCount(0);
    const file = remoteUserFile(repository);
    expect(file.login).toBe(AUTH_USER.login);
    expect(file.datasets[DATASET].votes).toEqual({ 'ghid_51_beta-1': 'down' });
  });

  test('an agent\'s suggestion publishes only itself, with the person\'s upvote; a label already there is refused', async ({ page }) => {
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    await openConnected(page);
    await pull(page);
    await allowPublishing(page);
    await page.evaluate(async () => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      const session = getCommunityAnnotationSession();
      session.setFieldCategories('cell_type', ['alpha', 'beta', 'gamma']);
      session.vote('cell_type', 'beta', 'ghid_51_beta-1', 'down');
    });
    const suggested = await dispatchAsAgent(page, 'annotation.publish', { suggestions: [{ field: FIELD, category: 'gamma', label: 'Gamma cell', ontology_id: 'CL:0000173' }] }, 'suggest');
    expect(suggested, JSON.stringify(suggested)).toHaveProperty('outcome');
    expect(suggested.outcome).toMatchObject({ published: 'repository', suggestions: [{ category: 'gamma', label: 'Gamma cell' }], not_published: 1 });
    const own = remoteUserFile(repository).datasets[DATASET];
    expect(own.suggestions['cell_type:gamma'].map(entry => entry.label)).toEqual(['Gamma cell']);
    expect(own.votes).toEqual({ [suggested.outcome.suggestions[0].id]: 'up' }, 'the unpublished vote on beta stays unpublished');
    const again = await dispatchAsAgent(page, 'annotation.publish', { suggestions: [{ field: FIELD, category: 'alpha', label: 'Alpha cell' }] }, 'suggest');
    expect(again.code).toBe('community-suggestion-exists');
    expect(again.message).toContain('ghid_51_alpha-1');
  });

  test('one agent turn is one commit: its votes and suggestions in one call, asked once; one refused, none published', async ({ page }) => {
    await page.addInitScript(installScriptedModel);
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    await openConnected(page);
    await pull(page);
    await openChat(page);
    const before = repository.mutations.length;
    // One refused change (a label already suggested) refuses the whole call: nothing asked, nothing written.
    await queueReplies(page, [
      { text: 'Publishing.', calls: [{ name: 'annotation_publish', args: {
        votes: [{ field: FIELD, category: 'alpha', suggestion: 'Alpha cell', vote: 'up' }],
        suggestions: [{ field: FIELD, category: 'alpha', label: 'Alpha cell' }],
      } }] },
      { text: 'Refused.' },
    ]);
    await page.locator('#agent-chat-input').fill('vote and suggest');
    await page.locator('#agent-chat-input').press('Enter');
    await waitForTurnEnd(page);
    expect(await lastToolText(page)).toContain('Nothing of this call was published');
    expect(await lastToolText(page)).toContain('ghid_51_alpha-1');
    expect(repository.mutations.length).toBe(before);
    await expect(page.locator('#agent-presence .agent-confirm')).toHaveCount(0);

    // Three votes (one taking a vote back) and two suggestions, one with a Unicode label: one question, one write.
    await queueReplies(page, [
      { text: 'Publishing.', calls: [{ name: 'annotation_publish', args: {
        votes: [
          { field: FIELD, category: 'alpha', suggestion: 'Alpha cell', vote: 'up' },
          { field: FIELD, category: 'alpha', suggestion: 'Alpha (immature)', vote: 'down' },
          { field: FIELD, category: 'beta', suggestion: 'ghid_51_beta-1', vote: 'up' },
        ],
        suggestions: [
          { field: FIELD, category: 'gamma', label: 'Gamma cell', ontology_id: 'CL:0000173', evidence: 'Sst+' },
          { field: FIELD, category: 'beta', label: 'β-Zelle (insulin⁺) 胰岛β细胞' },
        ],
      } }] },
      { text: 'Done.' },
    ]);
    await page.locator('#agent-chat-input').fill('vote and suggest, all at once');
    await page.locator('#agent-chat-input').press('Enter');
    const card = page.locator('#agent-presence .agent-confirm');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(`publishes 3 votes and 2 suggestions (each with your upvote) to ${REPO}@main as one commit`);
    await card.locator('.agent-confirm-allow').click();
    await waitForTurnEnd(page);
    const writes = repository.mutations.slice(before);
    expect(writes.map(write => write.contentPath)).toEqual([OWN_FILE]);
    const result = resultJson(await lastToolText(page));
    expect(result).toMatchObject({
      published: 'repository',
      votes: [
        { category: 'alpha', suggestion: 'Alpha cell', vote: 'up' },
        { category: 'alpha', suggestion: 'Alpha (immature)', vote: 'down' },
        { category: 'beta', suggestion: 'Beta cell', vote: 'up' },
      ],
      suggestions: [{ category: 'gamma', label: 'Gamma cell' }, { category: 'beta', label: 'β-Zelle (insulin⁺) 胰岛β细胞' }],
    });
    const own = remoteUserFile(repository).datasets[DATASET];
    const [gamma, beta] = result.suggestions.map(entry => entry.id);
    expect(own.votes).toEqual({ 'ghid_51_alpha-1': 'up', 'ghid_77_alpha-2': 'down', 'ghid_51_beta-1': 'up', [gamma]: 'up', [beta]: 'up' });
    expect(own.suggestions['cell_type:gamma'].map(entry => [entry.label, entry.ontologyId, entry.evidence])).toEqual([['Gamma cell', 'CL:0000173', 'Sst+']]);
    expect(own.suggestions['cell_type:beta'].map(entry => entry.label)).toEqual(['β-Zelle (insulin⁺) 胰岛β细胞']);
    // The turn's record counts one publication (what the activity line and Undo turn say).
    const outside = await page.evaluate(() => [...window._cellucidHistories.current().active.turns.values()].flatMap(turn => turn.outside.map(act => act.type)));
    expect(outside).toEqual(['annotation.publish']);
  });

  test('Stop while a vote is written says what happened, and the next Publish works', async ({ page }) => {
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    const root = await openConnected(page);
    await pull(page);
    await fillProfile(page);
    await allowPublishing(page);
    const held = repository.hold();
    const voting = dispatchAsAgent(page, 'annotation.publish', { votes: [{ field: FIELD, category: 'alpha', suggestion: 'ghid_51_alpha-1', vote: 'down' }] }, 'turn-stop');
    await held.waiting;
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      const { cancelled } = await import('/assets/js/utils/abort.js');
      getActions().stop({ turn: 'turn-stop' }, cancelled('user', 'The person stopped Claude.'));
    });
    held.release();
    const told = await voting;
    const remote = remoteUserFile(repository)?.datasets?.[DATASET]?.votes ?? {};
    if (remote['ghid_51_alpha-1'] === 'down') {
      // GitHub has it: never said as not published.
      expect(told.outcome?.published ?? told.code).toMatch(/repository|may-be-published/);
    } else {
      expect(told.code).toMatch(/^community-(not-published|may-be-published)$/);
    }
    // What this browser knows of the file is GitHub's again: the next Publish is not refused.
    await expect.poll(async () => page.evaluate(async () => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      return getCommunityAnnotationSession().getRemoteFileShas()['annotations/users/ghid_4242.json'] ?? null;
    })).toBe(repository.files.get(OWN_FILE)?.sha ?? null);
    const modal = await syncModal(page);
    await modal.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(modal).toContainText(/Published\.|Nothing new to publish/);
    await expect(modal).not.toContainText('Pull first');
    await modal.getByRole('button', { name: 'Close' }).first().click();
    await expect(root).not.toContainText('Annotation sync aborted');
  });

  test('a category renamed here is a display name: votes and suggestions stay under the dataset\'s names', async ({ page }) => {
    await page.addInitScript(installScriptedModel);
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    // Renamed before the repository is connected, when nothing locks it.
    await page.goto(deepLink({ repo: false }), { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await waitForHistory(page);
    const renamed = await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('category.rename', { field: { source: 'obs', key: 'cell_type' }, category: 'alpha', name: 'Alpha renamed' });
      return window._cellucidState.getFields().find(field => field._originalKey === 'cell_type' || field.key === 'cell_type').categories;
    });
    expect(renamed).toContain('Alpha renamed');
    await page.evaluate(async repo => {
      const { setAnnotationRepoForDataset } = await import('/assets/js/app/community-annotations/repo-store.js');
      setAnnotationRepoForDataset('current-ui', repo, 'ghid_4242', { branchMode: 'explicit' });
    }, `${REPO}@main`);
    const root = await openSection(page);
    await expect(root).toContainText(REPO);
    await pull(page);
    await colorBy(page, 'cell_type');
    await page.locator('[aria-label="Vote on category Alpha renamed"]').click();
    const dialog = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)').last();
    // The other people's suggestions for alpha are there, under the local name.
    await expect(dialog).toContainText('Alpha cell');
    await expect(dialog).toContainText('Alpha (immature)');
    await expect(dialog).toContainText('in the repository: cell_type • alpha');
    // The leader first, as the consensus line names it, and no "0 characters" under empty boxes.
    await expect(dialog.locator('.community-annotation-vote-btn.vote-up').first()).toHaveAttribute('aria-label', /^Upvote Alpha cell;/);
    await expect(dialog).not.toContainText('0 characters');
    const comment = dialog.getByRole('textbox', { name: 'Comment' }).first();
    await comment.fill('Gcg');
    await expect(dialog).toContainText('3 characters');
    await comment.fill('');
    await page.keyboard.press('Escape');

    // The agent names the category as shown; the vote goes to alpha's suggestion.
    await allowPublishing(page);
    const read = await dispatchAsAgent(page, 'annotation.suggestions', { field: FIELD, category: 'Alpha renamed' }, 'r1');
    expect(read.outcome.categories[0]).toMatchObject({ category: 'Alpha renamed', repository_category: 'alpha' });
    expect(read.outcome.categories[0].suggestions.map(entry => entry.id).sort()).toEqual(['ghid_51_alpha-1', 'ghid_77_alpha-2']);
    const voted = await dispatchAsAgent(page, 'annotation.publish', { votes: [{ field: FIELD, category: 'Alpha renamed', suggestion: 'Alpha cell', vote: 'up' }] }, 'r1');
    expect(voted.outcome).toMatchObject({ published: 'repository', votes: [{ category: 'Alpha renamed', vote: 'up' }] });
    const own = remoteUserFile(repository).datasets[DATASET];
    expect(own.votes).toEqual({ 'ghid_51_alpha-1': 'up' });
    expect(Object.keys(own.suggestions ?? {})).not.toContain('cell_type:Alpha renamed');

    // A jump back over the rename: the field is still the annotated one, still locked.
    const jumped = await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      const history = window._cellucidHistories.current();
      const rename = [...history.active.steps.values()].find(step => step.type === 'category.rename');
      await history.jump(rename.parent);
      const field = window._cellucidState.getFields().find(entry => entry.key === 'cell_type' || entry._originalKey === 'cell_type');
      let locked;
      try {
        await getActions().dispatch('category.rename', { field: { source: 'obs', key: field.key }, category: 'beta', name: 'Beta X' });
        locked = false;
      } catch (error) {
        locked = error.code === 'field-voting-enabled';
      }
      return { categories: field.categories, locked };
    });
    expect(jumped.categories).toContain('alpha');
    expect(jumped.locked).toBe(true);
    await colorBy(page, 'cell_type');
    await page.locator('[aria-label="Vote on category alpha"]').click();
    await expect(voteButton(page, 'Alpha cell', 'up')).toHaveAttribute('aria-pressed', 'true');
  });

  test('a field renamed here is a display name: the vote goes under the dataset\'s field', async ({ page }) => {
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    await page.goto(deepLink({ repo: false }), { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await waitForHistory(page);
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('field.rename', { field: { source: 'obs', key: 'cell_type' }, name: 'Cell type (mine)' });
    });
    await page.evaluate(async repo => {
      const { setAnnotationRepoForDataset } = await import('/assets/js/app/community-annotations/repo-store.js');
      setAnnotationRepoForDataset('current-ui', repo, 'ghid_4242', { branchMode: 'explicit' });
    }, `${REPO}@main`);
    const root = await openSection(page);
    await expect(root).toContainText(REPO);
    await pull(page);
    // The pull did not refuse the renamed field as missing, and the field is open to voting under its local name.
    await expect(page.locator('#categorical-field optgroup[label="Voting"] option')).toHaveText(['Cell type (mine)']);
    await allowPublishing(page);
    const read = await dispatchAsAgent(page, 'annotation.suggestions', { field: { source: 'obs', key: 'Cell type (mine)' }, category: 'beta' }, 'f1');
    expect(read.outcome).toMatchObject({ annotated: true, repository_field: 'cell_type' });
    const voted = await dispatchAsAgent(page, 'annotation.publish', { votes: [{ field: { source: 'obs', key: 'Cell type (mine)' }, category: 'beta', suggestion: 'Beta cell', vote: 'down' }] }, 'f1');
    expect(voted.outcome).toMatchObject({ published: 'repository', votes: [{ vote: 'down' }] });
    expect(remoteUserFile(repository).datasets[DATASET].votes).toEqual({ 'ghid_51_beta-1': 'down' });
    // Locked under its local name too.
    const lock = await dispatchAsAgent(page, 'field.rename', { field: { source: 'obs', key: 'Cell type (mine)' }, name: 'Other' }, 'f1');
    expect(lock.code).toBe('field-voting-enabled');
  });

  test('a second tab pauses annotation, keeps its dataset controls, and Use here takes it over', async ({ page, context }) => {
    await signedIn(context);
    await installAnnotationRepository(context, { config: config(), users: communityUsers() });
    const first = await openConnected(page);
    await pull(page);
    const other = await context.newPage();
    const errors = observeProductErrors(other);
    await other.goto(deepLink(), { waitUntil: 'domcontentloaded' });
    await expectStarted(other);
    await expect(other.locator('#dataset-name')).toHaveText('Current UI fixture');
    const second = await openSection(other);
    await expect(second).toContainText('Open in another tab — annotation paused here');
    await expect(other.getByText('Dataset controls unavailable')).toHaveCount(0);
    // The dataset controls work here.
    await other.locator('#categorical-field').selectOption({ label: await other.locator('#categorical-field option').filter({ hasText: 'cell_type' }).first().innerText() });
    await expect(other.locator('#legend')).toContainText('alpha');
    // The first tab is untouched and still connected.
    await expect(first).toContainText(REPO);
    await expect(first).not.toContainText('paused here');

    await second.getByRole('button', { name: 'Use here' }).click();
    await expect(second).not.toContainText('paused here');
    await expect(second).toContainText(REPO);
    await expect(first).toContainText('Open in another tab — annotation paused here');
    expect(productErrors(errors)).toEqual([]);
    await closePageWithApplicationRetirement(other);
  });

  test('another dataset shown while connected, and back: each with its own connection, nothing lost', async ({ page }) => {
    const errors = observeProductErrors(page);
    await signedIn(page);
    await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    await page.route('**/tests/browser/fixtures/catalog/datasets.json', route => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ schema: 2, default: DATASET, datasets: [{ id: DATASET, path: 'current-ui.h5ad' }, { id: 'current-ui-vector', path: 'current-ui-vector.h5ad' }] }),
    }));
    const root = await openConnected(page);
    await pull(page);
    await colorBy(page, 'cell_type');
    await page.locator('[aria-label="Vote on category beta"]').click();
    await voteButton(page, 'Beta cell', 'down').click();
    await expect(voteButton(page, 'Beta cell', 'down')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(root.locator('.community-annotation-pending')).toContainText('1 change not published');

    await page.locator('#dataset-select').selectOption('dataset:local-demo:current-ui-vector');
    await expect(page.locator('#dataset-name')).toHaveText('Current UI vector fixture');
    await expect(root).toContainText('Not connected.');
    await expect(page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)')).toHaveCount(0);

    await page.locator('#dataset-select').selectOption('dataset:local-demo:current-ui');
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await expect(root).toContainText(REPO);
    await expect(root.locator('.community-annotation-pending')).toContainText('1 change not published');
    // Everybody's votes too, with no Pull, and a Pull that finds nothing new keeps them.
    const beta = page.locator('.legend-item .legend-label', { hasText: 'beta' });
    await colorBy(page, 'cell_type');
    await expect(beta).toContainText('2 upvotes, 1 downvote');
    await pull(page);
    await expect(beta).toContainText('2 upvotes, 1 downvote');
    expect(productErrors(errors)).toEqual([]);
  });

  test('signing in tells the sign-in service only the site and path, and brings the page back to its whole address, granted or refused', async ({ page }) => {
    const errors = observeProductErrors(page);
    const told = [];
    page.on('request', request => {
      if (new URL(request.url()).origin === WORKER_ORIGIN) told.push({ url: request.url(), referrer: request.headers().referer ?? '' });
    });
    await signedOut(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    // The analysis tools' code is still on its way when the page is left for GitHub: WebKit stops that load and tells
    // the page of no leaving, for GitHub is another site (`utils/page-leave.js` `beginPageLeave`).
    let codeAskedFor;
    const stillLoading = new Promise(resolve => { codeAskedFor = resolve; });
    await page.route('**/assets/js/app/analysis/comparison-module.js?v=*', () => codeAskedFor(), { times: 1 });
    await page.goto(`${deepLink()}&X-Amz-Signature=SECRET%2fkey#view=2`, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    const left = page.url();
    const { origin, pathname } = new URL(left);
    expect(left).toContain('SECRET');
    /** "Continue with GitHub", and the page it comes back to, its dataset open again. */
    const throughGitHub = async () => {
      const entries = await page.evaluate(() => history.length);
      await (await openSection(page)).getByRole('button', { name: 'Connect repo', exact: true }).click();
      const modal = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)').last();
      const back = page.waitForEvent('framenavigated', frame => frame === page.mainFrame() && frame.url().includes('cellucid_github_auth'));
      await modal.getByRole('button', { name: 'Continue with GitHub' }).click();
      await back;
      await syncDialogAgain(page);
      await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
      expect(page.url()).toBe(left);
      return await page.evaluate(() => history.length) - entries;
    };

    await stillLoading;
    repository.signInRefusal = 'GitHub error: The user has denied your application access.';
    // The one entry GitHub's own page adds: the return adds none.
    expect(await throughGitHub()).toBe(1);
    await expect(page.locator('.notification-error', { hasText: 'The user has denied your application access.' })).toHaveCount(1);
    await expect(await openSection(page)).toContainText('Not connected.');

    // Back: the page at the address it was left at, and the sign-in works from there. WebKit loads nothing for it:
    // to it, two entries of one address with a fragment are one document.
    // Its Back stops for good what the page that stays still loads, so the page has all its code first.
    await whenStartupCodeLoaded(page);
    await page.evaluate(() => { window.sameDocument = true; });
    await page.goBack({ waitUntil: 'domcontentloaded' });
    if (!await page.evaluate(() => window.sameDocument === true)) await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    expect(page.url()).toBe(left);
    repository.signInRefusal = null;
    await throughGitHub();
    await expect(await openSection(page)).toContainText(`@${AUTH_USER.login}`);

    const logins = told.map(({ url }) => new URL(url)).filter(url => url.pathname === '/auth/login');
    expect(logins).toHaveLength(2);
    for (const login of logins) {
      expect([...login.searchParams.keys()]).toEqual(['return_to']);
      const [site, state] = login.searchParams.get('return_to').split('#');
      expect(site).toBe(`${origin}${pathname}`);
      expect(state).toMatch(/^cellucid_github_state=[0-9a-f]{32}$/);
    }
    expect(told.filter(({ url, referrer }) => /SECRET|sampleCatalog/.test(decodeURIComponent(url)) || !['', `${origin}/`].includes(referrer))).toEqual([]);
    // The console holds the refusal, and nothing else went wrong: nothing of the load the page left behind.
    const said = productErrors(errors);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('The user has denied your application access.');
  });

  test('signing in on the page of another computer, and opening it signed in, take in your own file as GitHub holds it before any Pull: its votes are yours, a Publish keeps every one, and nothing is unpublished', async ({ page }) => {
    const errors = observeProductErrors(page);
    await signedOut(page);
    // Published from another device: a suggestion of your own, voted up, and a vote and a comment on somebody else's.
    const own = userDocument(AUTH_USER.id, AUTH_USER.login, DATASET, {
      'cell_type:alpha': [suggestion(`${AUTH_USER_KEY}_alpha-1`, 'Alpha (mine)', AUTH_USER.id)],
    }, { [`${AUTH_USER_KEY}_alpha-1`]: 'up', 'ghid_51_beta-1': 'down' });
    own.datasets[DATASET].comments = {
      'ghid_51_beta-1': [{ id: 'reason-1', text: 'Ins is absent here.', authorUsername: AUTH_USER_KEY, createdAt: AT, editedAt: null }],
    };
    const repository = await installAnnotationRepository(page, { author: false, config: config(), users: { ...communityUsers(), [AUTH_USER_KEY]: own } });
    await page.goto(deepLink(), { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    // Signed out, the repository the link names is connected once the person signs in.
    await (await openSection(page)).getByRole('button', { name: 'Connect repo', exact: true }).click();
    const modal = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)').last();
    // Back from GitHub: this page's origin with the sign-in in its address (not the stand-in Worker's page on the
    // way), then the address the page keeps once it has taken the sign-in.
    const appOrigin = new URL(page.url()).origin;
    const back = page.waitForURL(url => url.origin === appOrigin && url.href.includes('cellucid_github'));
    await modal.getByRole('button', { name: 'Continue with GitHub' }).click();
    await back;
    await page.waitForURL(url => !url.href.includes('cellucid_github'));
    await syncDialogAgain(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    const root = await openSection(page);
    await expect(root).toContainText(REPO);
    // The file as GitHub holds it is the one this page has taken in, and its vote is the person's here.
    const takenIn = () => page.evaluate(async path => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      return getCommunityAnnotationSession().getRemoteFileShas()[path] ?? null;
    }, OWN_FILE);
    await expect.poll(takenIn).toBe(repository.files.get(OWN_FILE).sha);
    const myVote = () => page.evaluate(async id => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      const session = getCommunityAnnotationSession();
      session.setFieldCategories('cell_type', ['alpha', 'beta', 'gamma']);
      return session.getMyVote('cell_type', 'alpha', id);
    }, `${AUTH_USER_KEY}_alpha-1`);
    expect(await myVote()).toBe('up');
    await expect(root.locator('.community-annotation-pending')).toHaveCount(0);

    // Published from here before the first Pull, the file on GitHub still holds what it says of a suggestion not read here yet.
    const published = () => {
      const { votes, comments } = remoteUserFile(repository).datasets[DATASET];
      return { votes, comments };
    };
    const { votes, comments } = own.datasets[DATASET];
    const sync = await syncModal(page);
    await sync.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(sync).toContainText(/Published\.|Nothing new to publish/);
    expect(published()).toEqual({ votes, comments });
    await sync.getByRole('button', { name: 'Close' }).first().click();
    await expect(sync).toBeHidden();

    // The first Pull reads that suggestion, and the vote and the comment stand on it.
    await pull(page);
    await colorBy(page, 'cell_type');
    await page.locator('[aria-label="Vote on category beta"]').click();
    await expect(voteButton(page, 'Beta cell', 'down')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(root.locator('.community-annotation-pending')).toHaveCount(0);

    // The field voted on here, the person suggests another name on another device, votes it up
    // and publishes there.
    const there = remoteUserFile(repository);
    there.datasets[DATASET].suggestions['cell_type:alpha'].push(suggestion(`${AUTH_USER_KEY}_alpha-2`, 'Alpha (second look)', AUTH_USER.id));
    there.datasets[DATASET].votes[`${AUTH_USER_KEY}_alpha-2`] = 'up';
    there.datasets[DATASET].votes['ghid_51_alpha-1'] = 'up';
    there.updatedAt = '2026-11-11T10:00:00.000Z';
    repository.put(OWN_FILE, there);
    // Opened again, still signed in (a restored sign-in says nothing): before any Pull, what was published there is theirs here.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await expect.poll(takenIn).toBe(repository.files.get(OWN_FILE).sha);
    await colorBy(page, 'cell_type');
    // Beside what the others voted, as the last Pull read it.
    await expect(page.locator('.legend-item .legend-label').first()).toContainText('3 upvotes, 1 downvote');
    await page.locator('[aria-label="Vote on category alpha"]').click();
    await expect(voteButton(page, 'Alpha (second look)', 'up')).toHaveAttribute('aria-pressed', 'true');
    await expect(voteButton(page, 'Alpha (mine)', 'up')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect((await openSection(page)).locator('.community-annotation-pending')).toHaveCount(0);
    expect(productErrors(errors)).toEqual([]);
  });

  test('your file changed on GitHub since the last Pull (another device): Publish pulls, merges and publishes both, never "Pull first"', async ({ page }) => {
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    const root = await openConnected(page);
    await pull(page);
    await fillProfile(page);
    const voteHere = (category, id, direction) => page.evaluate(async ([c, i, d]) => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      const session = getCommunityAnnotationSession();
      session.setFieldCategories('cell_type', ['alpha', 'beta', 'gamma']);
      session.vote('cell_type', c, i, d);
    }, [category, id, direction]);
    await voteHere('alpha', 'ghid_51_alpha-1', 'up');
    const pending = root.locator('.community-annotation-pending');
    await pending.getByRole('button', { name: 'Publish' }).click();
    await expect(pending).toHaveCount(0);
    // The same person on another device votes beta down and publishes there.
    const there = remoteUserFile(repository);
    there.datasets[DATASET].votes['ghid_51_beta-1'] = 'down';
    there.updatedAt = '2026-11-11T10:00:00.000Z';
    repository.put(OWN_FILE, there);
    // Here, without a Pull: another vote, then Publish.
    await voteHere('alpha', 'ghid_77_alpha-2', 'down');
    await pending.getByRole('button', { name: 'Publish' }).click();
    await expect(pending).toHaveCount(0);
    await expect.poll(() => remoteUserFile(repository).datasets[DATASET].votes).toEqual({
      'ghid_51_alpha-1': 'up', 'ghid_51_beta-1': 'down', 'ghid_77_alpha-2': 'down',
    });
    await expect(root).not.toContainText('changed since your last Pull');
    await expect(page.locator('.notification-center .notification', { hasText: /Pull first|changed since your last Pull/ })).toHaveCount(0);
  });

  test('two authors merge and undo: each keeps what they have not published, and takes what the other published', async ({ page }) => {
    await signedIn(page);
    const users = communityUsers();
    users.ghid_88.datasets[DATASET].suggestions['cell_type:alpha'] = [suggestion('ghid_88_alpha-3', 'A cell', 88)];
    const byOther = id => ({
      datasetId: DATASET, bucket: 'cell_type:alpha', fromSuggestionId: id, intoSuggestionId: 'ghid_51_alpha-1', by: 'ghid_77', at: AT,
    });
    const mergesFile = (...ids) => ({ version: 3, updatedAt: AT, merges: ids.map(byOther) });
    const repository = await installAnnotationRepository(page, { config: config(), users, mergesDoc: mergesFile('ghid_77_alpha-2') });
    let root = await openConnected(page);
    await fillProfile(page);
    // Published before the first Pull: the repository's settings and merges are read before anything is written, and stay.
    const settings = () => ['annotations/config.json', 'annotations/moderation/merges.json'].map(path => repository.files.get(path).text);
    const before = settings();
    const sync = await syncModal(page);
    await sync.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(sync).toContainText('Published.');
    expect(settings()).toEqual(before);
    await sync.getByRole('button', { name: 'Close' }).first().click();
    await expect(sync).toBeHidden();
    /** The labels of the category alpha as its voting dialog lists them. */
    const expectLabels = async labels => {
      if (await page.locator('[aria-label^="Vote on category"]').count() === 0) await colorBy(page, 'cell_type');
      await page.locator('[aria-label="Vote on category alpha"]').click();
      const dialog = page.locator('dialog[open]').last();
      for (const label of ['Alpha cell', 'Alpha (immature)', 'A cell']) {
        await expect(dialog.locator(`.community-annotation-vote-btn.vote-up[aria-label^="Upvote ${label};"]`)).toHaveCount(labels.includes(label) ? 1 : 0);
      }
    };

    // The other author's merge is undone here, which waits to be published, the page opened again too.
    await expectLabels(['Alpha cell', 'A cell']);
    await page.getByRole('button', { name: /View merged/ }).click();
    await page.locator('dialog[open]', { hasText: 'Merged suggestions' }).last().getByRole('button', { name: 'Detach' }).click();
    await page.getByRole('button', { name: 'Detach', exact: true }).last().click();
    await expect(page.locator('dialog[open]')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    const waiting = () => root.locator('.community-annotation-pending').getByRole('status');
    await expect(waiting()).toHaveAccessibleName(/\b1 merge\b/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    root = await openConnected(page);
    await expect(waiting()).toHaveAccessibleName(/\b1 merge\b/);

    // Meanwhile the other author published another merge: a Pull takes it in beside the undo.
    repository.put('annotations/moderation/merges.json', mergesFile('ghid_77_alpha-2', 'ghid_88_alpha-3'));
    await pull(page);
    await expect(waiting()).toHaveAccessibleName(/\b1 merge\b/);
    await expectLabels(['Alpha cell', 'Alpha (immature)']);
    await page.keyboard.press('Escape');
    // The person's own file is written first: every redraw until the merges are too says they are not published.
    await page.evaluate(() => {
      window.redrawsWithoutRow = 0;
      new MutationObserver(() => {
        if (document.querySelector('.community-annotation-pending') === null) window.redrawsWithoutRow += 1;
      }).observe(document.body, { childList: true, subtree: true });
    });
    const ownFile = repository.hold();
    await root.locator('.community-annotation-pending').getByRole('button', { name: 'Publish' }).click();
    expect((await ownFile.waiting).contentPath).toBe(OWN_FILE);
    ownFile.release();
    const merges = repository.hold();
    expect((await merges.waiting).contentPath).toBe('annotations/moderation/merges.json');
    await expect(waiting()).toHaveAccessibleName('Not published yet: 1 merge.');
    expect(await page.evaluate(() => window.redrawsWithoutRow)).toBe(0);
    merges.release();
    await expect(root.locator('.community-annotation-pending')).toHaveCount(0);
    expect(JSON.parse(repository.files.get('annotations/moderation/merges.json').text).merges.map(merge => merge.fromSuggestionId)).toEqual(['ghid_88_alpha-3']);

    // And what the other author undoes is undone here.
    repository.put('annotations/moderation/merges.json', mergesFile());
    await pull(page);
    await expectLabels(['Alpha cell', 'Alpha (immature)', 'A cell']);
    await expect(root.locator('.community-annotation-pending')).toHaveCount(0);
  });

  test('GitHub\'s hourly limit reached: the wizard and a Publish say what they wait for and go on by themselves; Cancel keeps the vote', async ({ page }) => {
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers(), author: false });
    await page.goto(deepLink({ repo: false }), { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    const root = await openSection(page);
    const reached = /limits how many requests it answers \(5,000 requests a window\): the next go in/;

    repository.onGet = pathname => pathname === '/' ? undefined : hourlyLimit(6);
    await root.getByRole('button', { name: 'Connect repo', exact: true }).click();
    const modal = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)').last();
    await expect(modal).toContainText(reached);
    repository.onGet = null;
    await expect(modal).toContainText('1 repo available.');
    await modal.getByRole('button', { name: 'Next', exact: true }).click();
    await modal.getByRole('button', { name: new RegExp(`^${REPO}`) }).click();
    await modal.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(root).toContainText(REPO);
    await fillProfile(page);
    await colorBy(page, 'cell_type');
    await page.locator('[aria-label="Vote on category alpha"]').click();
    await voteButton(page, 'Alpha cell', 'up').click();
    await page.keyboard.press('Escape');

    repository.onMutation = () => hourlyLimit(8);
    const pending = root.locator('.community-annotation-pending');
    const card = page.locator('.notification-center .notification', { hasText: 'Publish your annotations' });
    await pending.getByRole('button', { name: 'Publish' }).click();
    await expect(card).toContainText('Waiting');
    await card.getByRole('button', { name: /^About this job/ }).click();
    await expect(page.locator('.info-tooltip', { hasText: reached })).toBeVisible();
    await page.keyboard.press('Escape');
    await card.getByRole('button', { name: 'Cancel', exact: true }).click();
    await whenNotified(page, /Publish canceled; your changes stay in this browser\./);
    await expect(pending).toContainText('2 changes not published');
    expect(remoteUserFile(repository)).toBeNull();

    repository.onMutation = null;
    await pending.getByRole('button', { name: 'Publish' }).click();
    await expect(pending).toHaveCount(0);
    expect(remoteUserFile(repository).datasets[DATASET].votes).toEqual({ 'ghid_51_alpha-1': 'up' });
  });

  test('a dropped connection while publishing is never said as not published; GitHub out of reach is said on one card, which the Pull that works takes back; a refused sign-in signs out and keeps the work', async ({ page }) => {
    await signedIn(page);
    const repository = await installAnnotationRepository(page, { config: config(), users: communityUsers() });
    const root = await openConnected(page);
    await pull(page);
    await fillProfile(page);
    await page.evaluate(async () => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      const session = getCommunityAnnotationSession();
      session.setFieldCategories('cell_type', ['alpha', 'beta', 'gamma']);
      session.vote('cell_type', 'beta', 'ghid_51_beta-1', 'down');
    });
    // The write leaves and the connection drops: GitHub may have it.
    repository.onMutation = () => 'abort';
    let modal = await syncModal(page);
    await modal.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(modal).toContainText('GitHub may already have applied this change');
    await modal.getByRole('button', { name: 'Close' }).first().click();
    await expect(root).toContainText(REPO);

    // GitHub out of reach, for one Pull and the next.
    repository.onMutation = null;
    const errorCards = page.locator('.notification-error:not(.notification-exit)');
    const before = await errorCards.count();
    let refused = 0;
    const unreached = route => { refused += 1; return route.abort(); };
    await page.route(`${WORKER_ORIGIN}/**`, unreached);
    modal = await syncModal(page);
    for (let asked = 0; asked < 2; asked += 1) {
      const until = refused;
      await modal.getByRole('button', { name: /Pull/ }).first().click();
      await expect.poll(() => refused).toBeGreaterThan(until);
      await expect(modal).not.toContainText('Pulling latest annotations…');
      await expect(errorCards).toHaveCount(before + 1);
    }
    await page.unroute(`${WORKER_ORIGIN}/**`, unreached);
    await modal.getByRole('button', { name: 'Close' }).first().click();
    await pull(page);
    await expect(errorCards).toHaveCount(before);

    // GitHub refuses the sign-in (it expired), the operation id echoed as the Worker does.
    repository.onMutation = () => ({ status: 401, body: { error: 'Bad credentials' } });
    modal = await syncModal(page);
    await modal.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(root).toContainText('Your GitHub sign-in expired or was revoked');
    // Said once, in its own words: no raw "GitHub PUT … failed with HTTP 401" card beside it.
    const messages = page.locator('.notification-center .notification');
    await expect(messages.filter({ hasText: 'Your GitHub sign-in expired or was revoked' })).toHaveCount(1);
    await expect(messages.filter({ hasText: /HTTP 401/ })).toHaveCount(0);
    // Signed out here; the repository stays connected for this GitHub user and the vote stays.
    const kept = await page.evaluate(async () => {
      const { getAnnotationRepoForDataset } = await import('/assets/js/app/community-annotations/repo-store.js');
      const { getGitHubAuthSession } = await import('/assets/js/app/community-annotations/github-auth.js');
      return { repo: getAnnotationRepoForDataset('current-ui', 'ghid_4242'), signedIn: getGitHubAuthSession().isAuthenticated() };
    });
    expect(kept).toEqual({ repo: `${REPO}@main`, signedIn: false });
    // Signed in again (a reload restores the sign-in): connected, and the vote still waits to be published.
    repository.onMutation = null;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    const again = await openSection(page);
    await expect(again).toContainText(REPO);
    const vote = await page.evaluate(async () => {
      const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
      const session = getCommunityAnnotationSession();
      session.setFieldCategories('cell_type', ['alpha', 'beta', 'gamma']);
      return session.getMyVoteDirect('cell_type', 'beta', 'ghid_51_beta-1');
    });
    expect(vote).toBe('down');
  });
});
