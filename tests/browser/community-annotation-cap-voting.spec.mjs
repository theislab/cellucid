import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { whenNotified } from './helpers/what-pages-said.mjs';

const PREPARED_DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=cap-voting-ci`;

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => {
    errors.push(`page: ${error.stack || error.message}`);
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`);
    }
  });
  return errors;
}

/**
 * Whether a person can reach this dialog now: focus can enter it. A modal
 * `<dialog>` makes everything outside the topmost one inert (a dialog under
 * another included), and an inert control does not take focus. Focus goes
 * back where it was.
 */
function reachable(dialog) {
  return dialog.evaluate(element => {
    const probe = element.querySelector('.app-dialog-close, button');
    const before = document.activeElement;
    probe.focus();
    const reached = document.activeElement === probe;
    if (before instanceof HTMLElement) before.focus();
    return reached;
  });
}

async function prepareVotingHarness(page, { suggestionCount = 27 } = {}) {
  await page.evaluate(async count => {
    const { getCommunityAnnotationSession } = await import(
      '/assets/js/app/community-annotations/session.js'
    );
    const { openCommunityAnnotationVotingModal } = await import(
      '/assets/js/app/ui/modules/community-annotation/voting-modal.js'
    );
    const session = getCommunityAnnotationSession();
    session.setProfile({
      username: 'ghid_42',
      githubUserId: 42,
      login: 'cap-voting-tester',
      displayName: 'CAP voting tester',
      title: '',
      orcid: '',
      linkedin: '',
    });
    const fieldKey = 'cap_contract_field';
    session.setFieldCategories(fieldKey, ['Cluster']);
    const existing = session.getSuggestions(fieldKey, 0);
    if (!existing.length) {
      for (let index = 0; index < count; index += 1) {
        session.addSuggestion(fieldKey, 0, {
          label: `Contract label ${String(index).padStart(3, '0')}`,
          evidence:
            index === 0
              ? 'Long evidence '.repeat(30).trim()
              : null,
          markers:
            index === 0
              ? [{ gene: 'STAT1', logFC: 2.5, pval: 0.001 }]
              : null,
        });
      }
    }
    const firstSuggestion = session.getSuggestions(fieldKey, 0)[0];
    if (
      firstSuggestion &&
      session.getComments(fieldKey, 0, firstSuggestion.id).length === 0
    ) {
      for (let index = 0; index < 31; index += 1) {
        session.addComment(
          fieldKey,
          0,
          firstSuggestion.id,
          `Contract comment ${String(index).padStart(2, '0')}`
        );
      }
    }
    const field = {
      _isDeleted: false,
      categories: ['Cluster'],
      key: fieldKey,
      kind: 'category',
      loaded: true,
    };
    const state = {
      async ensureFieldLoaded() {},
      getFields() {
        return [field];
      },
      // No field here was predicted by a model.
      predictionOf: () => null,
    };
    const openingContext = {
      datasetId: session.getDatasetId(),
      repoRef: session.getRepoRef(),
      userId: session.getCacheUserId(),
    };
    const open = () => {
      const modal = openCommunityAnnotationVotingModal({
        defaultCatIdx: 0,
        defaultFieldKey: fieldKey,
        state,
      });
      window.__capVotingModal = modal;
      return modal !== null;
    };
    window.__capVotingHarness = {
      fieldKey,
      open,
      openingContext,
    };
    window.__capVotingBackgroundSnapshot = [...document.body.children].map(
      element => ({
        element,
        hadAriaHidden: element.hasAttribute('aria-hidden'),
        ariaHidden: element.getAttribute('aria-hidden'),
        hadInert: element.hasAttribute('inert'),
        inert: element.getAttribute('inert'),
      })
    );
    if (!open()) throw new Error('CAP voting harness did not open');
  }, suggestionCount);
  await expect(
    page.locator('.community-annotation-voting-detail')
  ).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  // The signed-in session seeded below talks to the compiled-in Worker
  // origin; no request may reach the real Worker. Sign-out's revoke is
  // answered here as the Worker answers it (CAP lookups are routed per test).
  await page.route('**/auth/revoke', route => route.fulfill(
    route.request().method() === 'OPTIONS'
      ? {
        status: 204,
        headers: {
          'access-control-allow-headers': 'authorization',
          'access-control-allow-methods': 'POST, OPTIONS',
          'access-control-allow-origin': '*',
        },
        body: '',
      }
      : { status: 204, headers: { 'access-control-allow-origin': '*' }, body: '' }
  ));
  await page.addInitScript(() => {
    window._simulate_repo_connected = true;
    window._author_mode = true;
    sessionStorage.setItem(
      'cellucid:github-app-auth:session',
      JSON.stringify({
        expiresAt: 4102444800000,
        token: 'browser-contract-token',
        user: { id: 42, login: 'cap-voting-tester' },
      })
    );
  });
  await page.goto(PREPARED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Current UI fixture'
  );
});

test('CAP voting exposes every bounded item and applies current results atomically', async ({
  page,
}) => {
  // This is one stateful interaction contract: splitting it would stop
  // proving that secondary dialogs, CAP requests, edits, and merge ownership
  // remain coherent across the same session. Give that full lifecycle its own
  // budget on software-rendered CI browsers.
  test.setTimeout(180_000);
  const productErrors = observeProductErrors(page);
  let releaseSlow;
  const lookupBodies = [];
  const slowGate = new Promise(resolve => {
    releaseSlow = resolve;
  });
  await page.route('**/cap/lookup-cells', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-headers': 'content-type',
          'access-control-allow-methods': 'POST, OPTIONS',
          'access-control-allow-origin': '*',
        },
        body: '',
      });
      return;
    }
    const body = route.request().postDataJSON();
    lookupBodies.push(body);
    if (body.term === 'Slow cell') {
      await slowGate;
    }
    const isQuick = body.term === 'Quick cell';
    const isUnicodeBoundary = body.term === 'Unicode boundary';
    const fullName = isQuick
      ? 'Quick cell'
      : isUnicodeBoundary
        ? '😀'.repeat(120)
        : 'X'.repeat(121);
    try {
      await route.fulfill({
        status: 200,
        headers: {
          'access-control-allow-methods': 'POST, OPTIONS',
          'access-control-allow-origin': '*',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          contractVersion: 3,
          results: [{
            id: isQuick
              ? 'quick'
              : isUnicodeBoundary
                ? 'unicode-boundary'
                : 'fallback',
            name: isQuick
              ? 'Quick cell'
              : isUnicodeBoundary
                ? 'Unicode boundary'
                : 'Fallback short name',
            fullName,
            ontologyTerm: isQuick
              ? 'Quick cell'
              : isUnicodeBoundary
                ? 'Unicode ontology'
                : 'Fallback ontology term',
            ontologyTermId: isUnicodeBoundary
              ? '𐐀'.repeat(64)
              : 'CL:0000084',
            synonyms: [],
            canonicalMarkerGenes: ['LOCAL0', 'CANONICAL-A', 'CANONICAL-B'],
            markerGenes: ['GENERAL-A', 'GENERAL-B'],
            count: 10,
            scores: { agree: 7, disagree: 2, idk: 1 },
          }],
          omittedInvalidCount: 1,
        }),
      });
    } catch {
      // A superseded client request may already have closed its route.
    }
  });

  await prepareVotingHarness(page);
  const primary = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)');
  // A modal <dialog>: the page behind it is inert (the browser's), and the
  // notification cards live inside it, where they are not.
  // An app dialog: a modal <dialog> named by its own title.
  expect(await primary.evaluate(dialog => [dialog.localName, dialog.open && dialog.matches(':modal'), document.getElementById(dialog.getAttribute('aria-labelledby'))?.closest('dialog') === dialog])).toEqual(['dialog', true, true]);
  await expect(primary.locator('#notification-center')).toHaveCount(1);
  await expect.poll(() => reachable(primary)).toBe(true);
  // A control added to the page while the dialog is open is out of reach too.
  const dynamicBackground = page.locator('#modal-dynamic-background-contract');
  expect(await page.evaluate(() => {
    const sentinel = document.createElement('button');
    sentinel.id = 'modal-dynamic-background-contract';
    document.body.appendChild(sentinel);
    const before = document.activeElement;
    sentinel.focus();
    const reached = document.activeElement === sentinel;
    if (before instanceof HTMLElement) before.focus();
    return reached;
  })).toBe(false);
  await page.evaluate(async () => {
    const { getNotificationCenter } = await import(
      '/assets/js/app/notification-center.js'
    );
    getNotificationCenter().error('Modal-owned feedback contract', {
      category: 'annotation',
      duration: 30_000,
      id: 'modal-owned-feedback-contract',
    });
  });
  const modalNotification = primary.locator(
    '#modal-owned-feedback-contract'
  );
  await expect(modalNotification).toBeVisible();
  const modalNotificationDismiss = modalNotification.getByRole('button', {
    name: 'Dismiss',
  });
  await modalNotificationDismiss.focus();
  await expect(modalNotificationDismiss).toBeFocused();
  await modalNotificationDismiss.press('Enter');
  await expect(modalNotification).toHaveCount(0);
  const initialPrimaryClose = primary.getByRole('button', {
    name: 'Close',
    exact: true,
  });
  await initialPrimaryClose.focus();
  await page.evaluate(async () => {
    const { showConfirmDialog } = await import(
      '/assets/js/app/ui/components/confirm-dialog.js'
    );
    showConfirmDialog({
      title: 'Accessible note contract',
      message: 'Confirm textarea labels remain exact.',
      inputLabel: 'Optional merge note',
      inputPlaceholder: 'Why are these equivalent? (optional)',
      onConfirm() {},
      onCancel() {},
    });
  });
  await expect(page.locator('.confirm-dialog-textarea')).toHaveAccessibleName(
    'Optional merge note'
  );
  await expect(
    page.locator('.confirm-dialog #notification-center')
  ).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
  await expect(primary.locator('#notification-center')).toHaveCount(1);
  await expect(initialPrimaryClose).toBeFocused();
  const cards = primary.locator('.community-annotation-suggestion-card');
  await expect(cards).toHaveCount(25);
  await expect(primary.getByText(/Page 1 of 2 · 27 suggestions/)).toBeVisible();
  await primary.getByRole('button', { name: 'Next suggestions' }).click();
  await expect(cards).toHaveCount(2);
  await expect(primary.getByRole('button', {
    name: 'Previous suggestions',
  })).toBeFocused();
  await primary.getByRole('button', { name: 'Previous suggestions' }).click();
  await expect(cards).toHaveCount(25);
  await expect(primary.getByRole('button', {
    name: 'Next suggestions',
  })).toBeFocused();
  await expect(cards.first().locator('.community-annotation-vote-btn').first())
    .toHaveAttribute('aria-pressed', 'true');
  await expect(cards.first().getByRole('button', { name: 'Merge…' }))
    .toBeVisible();
  await expect(
    cards.first().locator('.community-annotation-comment-preview-item')
  ).toHaveCount(5);
  await cards.first().getByRole('button', {
    name: 'View all 31 comments',
  }).click();
  let secondary = page.locator('.community-annotation-details-dialog');
  await expect(secondary.locator('.community-annotation-comment'))
    .toHaveCount(25);
  await expect(
    secondary.locator('#notification-center')
  ).toHaveCount(1);
  await expect(secondary.getByText(/Page 1 of 2 · 31 comments/)).toBeVisible();
  await secondary.getByRole('button', { name: 'Next' }).click();
  await expect(secondary.locator('.community-annotation-comment'))
    .toHaveCount(6);
  await expect(secondary.getByRole('button', {
    name: 'Previous',
  })).toBeFocused();
  await secondary.getByRole('button', { name: 'Previous' }).click();
  await expect(secondary.getByRole('button', { name: 'Next' })).toBeFocused();
  const firstExpandedComment = secondary.locator(
    '.community-annotation-comment'
  ).first();
  await firstExpandedComment.getByRole('button', {
    name: 'Edit',
    exact: true,
  }).click();
  await firstExpandedComment.getByPlaceholder('Edit comment…')
    .fill('Edited expanded contract comment');
  await firstExpandedComment.getByRole('button', {
    name: 'Save',
    exact: true,
  }).click();
  await expect(secondary.locator('.community-annotation-comment').first()
    .getByRole('button', { name: 'Edit', exact: true })).toBeFocused();
  await secondary.getByRole('button', { name: 'Next' }).click();
  await expect(secondary.getByRole('button', {
    name: 'Previous',
  })).toBeFocused();
  await page.evaluate(async () => {
    const { getCommunityAnnotationSession } = await import(
      '/assets/js/app/community-annotations/session.js'
    );
    const session = getCommunityAnnotationSession();
    const suggestion = session.getSuggestions(
      window.__capVotingHarness.fieldKey,
      0
    )[0];
    session.addComment(
      window.__capVotingHarness.fieldKey,
      0,
      suggestion.id,
      'Contract comment added while the secondary modal is open'
    );
  });
  await expect(secondary.getByText(/Page 2 of 2 · 32 comments/)).toBeVisible();
  const rebuiltCommentsOpener = primary.getByRole('button', {
    name: /View all 32 comments/,
    includeHidden: true
  });
  await expect(rebuiltCommentsOpener).toBeVisible();
  await secondary.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => reachable(primary)).toBe(true);
  await expect(rebuiltCommentsOpener).toBeFocused();

  let firstCard = cards.first();
  await firstCard.locator('.community-annotation-suggestion-actions').first()
    .getByRole('button', { name: 'Edit', exact: true }).click();
  let editBox = firstCard.locator('.control-box')
    .filter({ hasText: 'Edit suggestion' });
  await editBox.getByRole('button', { name: 'Save' }).click();
  await expect(cards.first().locator(
    '.community-annotation-suggestion-actions'
  ).first().getByRole('button', {
    name: 'Edit',
    exact: true,
  })).toBeFocused();
  const unchangedMarkers = await page.evaluate(async () => {
    const { getCommunityAnnotationSession } = await import(
      '/assets/js/app/community-annotations/session.js'
    );
    return getCommunityAnnotationSession()
      .getSuggestions(window.__capVotingHarness.fieldKey, 0)[0].markers;
  });
  expect(unchangedMarkers).toEqual([
    { gene: 'STAT1', logFC: 2.5, pval: 0.001 },
  ]);

  firstCard = cards.first();
  await firstCard.locator('.community-annotation-suggestion-actions').first()
    .getByRole('button', { name: 'Edit', exact: true }).click();
  editBox = firstCard.locator('.control-box')
    .filter({ hasText: 'Edit suggestion' });
  await editBox.getByRole('textbox', { name: 'Marker genes', exact: true })
    .fill('STAT2');
  await editBox.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.confirm-dialog h2')).toHaveText(
    'Remove marker statistics?'
  );
  await page.locator('.confirm-dialog-confirm').click();
  await expect.poll(() => page.evaluate(async () => {
    const { getCommunityAnnotationSession } = await import(
      '/assets/js/app/community-annotations/session.js'
    );
    return getCommunityAnnotationSession()
      .getSuggestions(window.__capVotingHarness.fieldKey, 0)[0].markers;
  })).toEqual(['STAT2']);

  const label = primary.getByPlaceholder('Label (required)').last();
  const ontology = primary.getByRole('textbox', { name: 'Ontology id', exact: true })
    .last();
  const markers = primary.getByRole('textbox', { name: 'Marker genes', exact: true })
    .last();
  await label.fill('Slow cell');
  await primary.getByRole('button', { name: 'Search CAP' }).click();
  // The slow search is under way at the lookup before the quick one replaces
  // it: a search replaced sooner is canceled before it is sent (its CORS
  // preflight still out), and no late answer of it is left to ignore.
  await expect.poll(() => lookupBodies.some(body => body.term === 'Slow cell')).toBe(true);
  await label.fill('Quick cell');
  await primary.getByRole('button', { name: 'Search CAP' }).click();
  const quickResult = primary.getByRole('button', {
    name: 'Use CAP result Quick cell',
  });
  await expect(quickResult).toBeVisible();
  releaseSlow();
  await expect(quickResult).toBeVisible();
  await expect(primary.locator('.cap-search-results')).toHaveCount(1);
  await primary.locator('.cap-search-close').click();
  await expect(primary.locator('.cap-search-results')).toHaveCount(0);
  await expect(primary.getByRole('button', { name: 'Search CAP' }))
    .toBeFocused();
  expect(lookupBodies).toContainEqual({
    kind: 'name',
    limit: 25,
    term: 'Slow cell',
  });
  expect(lookupBodies).toContainEqual({
    kind: 'name',
    limit: 25,
    term: 'Quick cell',
  });

  await label.fill('Unicode boundary');
  await primary.getByRole('button', { name: 'Search CAP' }).click();
  const unicodeResult = primary.locator('.cap-search-item');
  try {
    await expect(unicodeResult).toBeVisible();
  } catch (error) {
    const messages = await page.locator(
      '#notification-center .notification-content'
    ).allTextContents();
    throw new Error(
      `Unicode CAP search produced no usable result; requests=` +
      `${JSON.stringify(lookupBodies)}; notifications=${messages.join(' | ')}; ` +
      `panel=${await primary.locator('.cap-search-results').allTextContents()}`,
      { cause: error }
    );
  }
  await unicodeResult.click();
  await expect(label).toHaveValue('😀'.repeat(120));
  await expect(ontology).toHaveValue('𐐀'.repeat(64));
  expect(lookupBodies).toContainEqual({
    kind: 'name',
    limit: 25,
    term: 'Unicode boundary',
  });

  await ontology.fill('CL:0000084');
  await primary.getByRole('button', { name: 'Search ontology' }).click();
  await expect(primary.locator('.cap-search-results')).toBeVisible();
  expect(lookupBodies).toContainEqual({
    kind: 'ontology',
    limit: 25,
    term: 'CL:0000084',
  });
  await primary.locator('.cap-search-close').click();
  await expect(primary.getByRole('button', {
    name: 'Search ontology',
  })).toBeFocused();

  await markers.fill('MS4A1, CD3D, LST1');
  await primary.getByRole('button', { name: 'Search markers' }).click();
  await expect(primary.locator('.cap-search-results')).toBeVisible();
  expect(lookupBodies).toContainEqual({
    kind: 'marker',
    limit: 25,
    term: 'CD3D,LST1,MS4A1',
  });
  await primary.locator('.cap-search-close').click();
  await expect(primary.getByRole('button', {
    name: 'Search markers',
  })).toBeFocused();

  const localMarkers = Array.from(
    { length: 49 },
    (_, index) => `LOCAL${index}`
  );
  await markers.fill(localMarkers.join(', '));
  await label.fill('Fallback');
  await primary.getByRole('button', { name: 'Search CAP' }).click();
  await expect(primary.locator('.cap-search-warning')).toHaveText(
    'CAP omitted 1 invalid upstream result.'
  );
  const result = primary.getByRole('button', {
    name: 'Use CAP result ' + 'X'.repeat(121),
  });
  await result.press('Enter');
  await expect(primary.getByRole('button', { name: 'Search CAP' }))
    .toBeFocused();
  await expect(label).toHaveValue('Fallback ontology term');
  await expect(markers).toHaveValue(/LOCAL48, CANONICAL-A$/);
  await expect(primary.locator('.cap-import-status')).toContainText(
    'Used the ontology term'
  );
  await expect(primary.locator('.cap-import-status')).toContainText(
    '1 duplicate CAP marker: LOCAL0'
  );
  await expect(primary.locator('.cap-import-status')).toContainText(
    '3 CAP markers omitted at the 50-marker limit: CANONICAL-B, GENERAL-A, GENERAL-B'
  );

  firstCard = cards.first();
  await firstCard.getByRole('button', { name: 'Merge…' }).click();
  await firstCard.locator('.community-annotation-merge-form select')
    .selectOption({ index: 1 });
  await firstCard.getByRole('button', {
    name: 'Merge suggestion',
  }).click();
  await expect.poll(() => reachable(primary)).toBe(false);
  await expect(
    page.locator('.confirm-dialog #notification-center')
  ).toHaveCount(1);
  await page.locator('.confirm-dialog-confirm').click();
  await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
  await expect.poll(() => reachable(primary)).toBe(true);
  await expect(primary.locator('#notification-center')).toHaveCount(1);
  const viewMerged = primary.getByRole('button', {
    name: 'View merged (1)',
  });
  await expect(viewMerged).toBeVisible();
  await viewMerged.click();
  await expect.poll(() => reachable(primary)).toBe(false);
  secondary = page.locator('.community-annotation-details-dialog');
  await expect(secondary).toBeVisible();
  let detachButton = secondary.getByRole('button', { name: 'Detach' });
  await detachButton.click();
  await expect.poll(() => reachable(secondary)).toBe(false);
  await expect.poll(() => reachable(primary)).toBe(false);
  await expect(
    page.locator('.confirm-dialog #notification-center')
  ).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
  await expect(secondary).toBeVisible();
  await expect.poll(() => reachable(secondary)).toBe(true);
  await expect.poll(() => reachable(primary)).toBe(false);
  await expect(
    secondary.locator('#notification-center')
  ).toHaveCount(1);
  await expect(detachButton).toBeFocused();
  await secondary.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => reachable(primary)).toBe(true);
  await expect(primary.locator('#notification-center')).toHaveCount(1);
  await expect(viewMerged).toBeFocused();

  await viewMerged.click();
  secondary = page.locator('.community-annotation-details-dialog');
  detachButton = secondary.getByRole('button', { name: 'Detach' });
  await detachButton.click();
  await page.locator('.confirm-dialog-confirm').click();
  await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
  await expect(primary.getByRole('button', {
    name: 'View merged (1)'
  })).toHaveCount(0);
  const primaryClose = primary.getByRole('button', {
    name: 'Close',
    exact: true
  });
  await secondary.getByRole('button', { name: 'Close' }).click();
  await expect(primaryClose).toBeFocused();
  expect(await page.evaluate(() => document.activeElement !== document.body))
    .toBe(true);
  await primaryClose.click();
  await expect(primary).toHaveCount(0);
  // The page behind is given back as it was: every element in the order it
  // had (the notification cards back in their own place, whatever was added
  // to the page while the dialog was open), and no attribute left behind.
  const background = await page.evaluate(() => {
    const snapshot = window.__capVotingBackgroundSnapshot;
    const before = new Set(snapshot.map(state => state.element));
    const describe = element => element.id || element.className || element.nodeName;
    return {
      order: [...document.body.children].filter(element => before.has(element)).map(describe),
      expectedOrder: snapshot.map(state => describe(state.element)),
      attributeMismatches: snapshot.flatMap(state => (
        state.element.hasAttribute('aria-hidden') === state.hadAriaHidden &&
        state.element.getAttribute('aria-hidden') === state.ariaHidden &&
        state.element.hasAttribute('inert') === state.hadInert &&
        state.element.getAttribute('inert') === state.inert
          ? []
          : [{
            element: describe(state.element),
            ariaHidden: state.element.getAttribute('aria-hidden'),
            expectedAriaHidden: state.ariaHidden,
            inert: state.element.getAttribute('inert'),
            expectedInert: state.inert,
          }]
      )),
    };
  });
  expect(background.order).toEqual(background.expectedOrder);
  expect(background.attributeMismatches).toEqual([]);
  await dynamicBackground.evaluate(element => element.remove());
  expect(productErrors).toEqual([]);
});

test('owned confirms cannot survive destroy, replacement, sign-out, or dataset switch', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  let releasePendingCap;
  let markPendingCapStarted;
  const pendingCapGate = new Promise(resolve => {
    releasePendingCap = resolve;
  });
  const pendingCapStarted = new Promise(resolve => {
    markPendingCapStarted = resolve;
  });
  await page.route('**/cap/lookup-cells', async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-headers': 'content-type',
          'access-control-allow-methods': 'POST, OPTIONS',
          'access-control-allow-origin': '*',
        },
        body: '',
      });
      return;
    }
    markPendingCapStarted();
    await pendingCapGate;
    try {
      await route.fulfill({
        status: 200,
        headers: {
          'access-control-allow-origin': '*',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          contractVersion: 3,
          results: [],
          omittedInvalidCount: 0,
        }),
      });
    } catch {
      // Context retirement owns and aborts this request.
    }
  });
  await prepareVotingHarness(page, { suggestionCount: 1 });

  const openDeleteConfirm = async () => {
    const primary = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)');
    await expect(primary).toBeVisible();
    await primary.locator('.community-annotation-suggestion-card').first()
      .locator('.community-annotation-suggestion-actions').first()
      .getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('dialog.confirm-dialog')).toBeVisible();
    await expect.poll(() => reachable(primary)).toBe(false);
  };
  const expectNoTransientDialogs = async () => {
    await expect(page.locator('dialog.confirm-dialog')).toHaveCount(0);
    await expect(
      page.locator('.community-annotation-details-dialog')
    ).toHaveCount(0);
  };
  const reopen = async () => {
    const opened = await page.evaluate(() => (
      window.__capVotingHarness.open()
    ));
    expect(opened).toBe(true);
    await expect(
      page.locator('.community-annotation-voting-detail')
    ).toBeVisible();
  };

  await openDeleteConfirm();
  await page.evaluate(() => window.__capVotingModal.close());
  await expectNoTransientDialogs();
  await expect(page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)'))
    .toHaveCount(0);

  await reopen();
  await openDeleteConfirm();
  await reopen();
  await expectNoTransientDialogs();
  await expect(page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)'))
    .toHaveCount(1);

  await openDeleteConfirm();
  await page.evaluate(async () => {
    const { ANNOTATION_CONNECTION_CHANGED_EVENT } = await import(
      '/assets/js/app/community-annotations/connection-events.js'
    );
    window._simulate_repo_connected = false;
    window.dispatchEvent(new CustomEvent(
      ANNOTATION_CONNECTION_CHANGED_EVENT
    ));
  });
  await expectNoTransientDialogs();
  await expect(page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)'))
    .toHaveCount(0);

  await page.evaluate(async () => {
    const { ANNOTATION_CONNECTION_CHANGED_EVENT } = await import(
      '/assets/js/app/community-annotations/connection-events.js'
    );
    window._simulate_repo_connected = true;
    window.dispatchEvent(new CustomEvent(
      ANNOTATION_CONNECTION_CHANGED_EVENT
    ));
  });
  await reopen();
  const finalPrimary = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)');
  await finalPrimary.getByPlaceholder('Label (required)').last()
    .fill('Pending context CAP');
  await finalPrimary.getByRole('button', { name: 'Search CAP' }).click();
  await pendingCapStarted;
  await openDeleteConfirm();
  await page.evaluate(async () => {
    const { getCommunityAnnotationSession } = await import(
      '/assets/js/app/community-annotations/session.js'
    );
    getCommunityAnnotationSession().setCacheContext({
      datasetId: 'cap-voting-retired-dataset',
      repoRef: null,
      userId: null,
    });
  });
  releasePendingCap();
  await expectNoTransientDialogs();
  await expect(page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)'))
    .toHaveCount(0);
  await expect(page.locator('.cap-search-results')).toHaveCount(0);

  await page.evaluate(async () => {
    const { getCommunityAnnotationSession } = await import(
      '/assets/js/app/community-annotations/session.js'
    );
    const session = getCommunityAnnotationSession();
    session.setCacheContext(window.__capVotingHarness.openingContext);
    session.setProfile({
      username: 'ghid_42',
      githubUserId: 42,
      login: 'cap-voting-tester',
      displayName: 'CAP voting tester',
      title: '',
      orcid: '',
      linkedin: '',
    });
  });
  await reopen();
  await openDeleteConfirm();
  await page.evaluate(async () => {
    const { getGitHubAuthSession } = await import(
      '/assets/js/app/community-annotations/github-auth.js'
    );
    getGitHubAuthSession().signOut();
  });
  await expectNoTransientDialogs();
  await expect(page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)'))
    .toHaveCount(0);
  expect(productErrors).toEqual([]);
});

async function addBackgroundSuggestion(page, label) {
  await page.evaluate(async suggestionLabel => {
    const { getCommunityAnnotationSession } = await import(
      '/assets/js/app/community-annotations/session.js'
    );
    getCommunityAnnotationSession().addSuggestion(
      window.__capVotingHarness.fieldKey,
      0,
      { label: suggestionLabel }
    );
  }, label);
}

async function focusedTextState(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    return {
      key: active?.getAttribute('data-community-modal-focus-key') ?? null,
      value: active?.value ?? null,
      selectionStart: active?.selectionStart ?? null,
      selectionEnd: active?.selectionEnd ?? null,
    };
  });
}

test('editors and drafts in the voting dialog survive a re-render, and the dialog closed and opened again', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  await prepareVotingHarness(page, { suggestionCount: 2 });
  const primary = page.locator('.community-annotation-dialog:not(.community-annotation-details-dialog)');
  const cards = primary.locator('.community-annotation-suggestion-card');

  await test.step('inline comment Escape cancels only the editor and drafts survive session re-renders', async () => {
    await expect(cards).toHaveCount(2);
    const preview = cards
      .first()
      .locator('.community-annotation-comment-preview-item')
      .first();
    await preview.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = preview.getByPlaceholder('Edit comment…');
    await expect(editor).toBeFocused();
    await editor.press('Escape');
    await expect(primary).toHaveCount(1);
    await expect(editor).toHaveCount(0);
    await expect(
      preview.getByRole('button', { name: 'Edit', exact: true })
    ).toBeFocused();

    const newSuggestion = primary.locator('.community-annotation-new');
    const label = newSuggestion.getByRole('textbox', { name: 'Label', exact: true });
    const evidence = newSuggestion.getByRole('textbox', { name: 'Evidence', exact: true });
    const firstSuggestionId = await page.evaluate(async () => {
      const { getCommunityAnnotationSession } = await import(
        '/assets/js/app/community-annotations/session.js'
      );
      return getCommunityAnnotationSession().getSuggestions(
        window.__capVotingHarness.fieldKey,
        0
      )[0].id;
    });
    const compose = primary.locator(
      `textarea[data-community-modal-focus-key*=${JSON.stringify(firstSuggestionId)}]` +
      '[data-community-modal-focus-key$=":comment-compose"]'
    );
    // Enter adds what the label says, and the label keeps the keyboard for the next one; in the evidence it is a new line.
    const shown = await cards.count();
    await label.press('Enter');
    await expect(cards).toHaveCount(shown);
    await label.fill('Added by Enter');
    await evidence.fill('First line');
    await evidence.press('Enter');
    await expect(evidence).toHaveValue('First line\n');
    await expect(cards).toHaveCount(shown);
    await label.press('Enter');
    await expect(cards).toHaveCount(shown + 1);
    await expect(cards.getByRole('button', { name: 'Upvote Added by Enter; 1 upvote', exact: true })).toHaveCount(1);
    await expect(label).toHaveValue('');
    await expect(label).toBeFocused();

    await label.fill('Draft label survives');
    await evidence.fill('Draft evidence survives');
    await compose.fill('Draft comment survives');

    await page.evaluate(() => {
      return import('/assets/js/app/community-annotations/session.js').then(
        ({ getCommunityAnnotationSession }) => {
          getCommunityAnnotationSession().addSuggestion(
            window.__capVotingHarness.fieldKey,
            0,
            { label: 'Background re-render' }
          );
        }
      );
    });
    await expect(cards).toHaveCount(shown + 2);
    await expect(label).toHaveValue('Draft label survives');
    await expect(evidence).toHaveValue('Draft evidence survives');
    await expect(compose).toHaveValue('Draft comment survives');
    await expect(compose).toBeFocused();

    await newSuggestion.getByRole('button', { name: 'Clear', exact: true }).click();
    await page.evaluate(() => {
      return import('/assets/js/app/community-annotations/session.js').then(
        ({ getCommunityAnnotationSession }) => {
          getCommunityAnnotationSession().addSuggestion(
            window.__capVotingHarness.fieldKey,
            0,
            { label: 'Second background re-render' }
          );
        }
      );
    });
    await expect(cards).toHaveCount(shown + 3);
    await expect(label).toHaveValue('');
    await expect(evidence).toHaveValue('');
    await expect(compose).toHaveValue('Draft comment survives');
    expect(productErrors).toEqual([]);
  });

  await test.step('open inline edits of existing items survive session re-renders', async () => {
    const shown = await cards.count();
    expect(shown).toBe(5);
    const ids = await page.evaluate(async () => {
      const { getCommunityAnnotationSession } = await import(
        '/assets/js/app/community-annotations/session.js'
      );
      const session = getCommunityAnnotationSession();
      const fieldKey = window.__capVotingHarness.fieldKey;
      // The suggestion that carries the comments, and any other one: the
      // step before added suggestions, so the list's order is not the opening's.
      const all = session.getSuggestions(fieldKey, 0);
      const first = all.find(entry => session.getComments(fieldKey, 0, entry.id).length > 0);
      const second = all.find(entry => entry !== first);
      return { first: first.id, second: second.id };
    });
    const cardFor = id => cards.filter({
      has: page.locator(
        `[data-community-modal-focus-key*=${JSON.stringify(id)}]` +
        '[data-community-modal-focus-key$=":vote-up"]'
      ),
    });

    // An open edit of an existing comment keeps its text, focus and caret when
    // another user's change rebuilds the content.
    const previewItem = cardFor(ids.first)
      .locator('.community-annotation-comment-preview-item')
      .first();
    await previewItem.getByRole('button', { name: 'Edit', exact: true }).click();
    const previewEditor = primary.getByPlaceholder('Edit comment…');
    await expect(previewEditor).toBeFocused();
    await previewEditor.fill('Half-typed comment edit');
    await previewEditor.evaluate(input => input.setSelectionRange(5, 10));
    const editorKey = await previewEditor.getAttribute(
      'data-community-modal-focus-key'
    );
    await addBackgroundSuggestion(page, 'Arrived during edit');
    await expect(cards).toHaveCount(shown + 1);
    await expect(previewEditor).toHaveValue('Half-typed comment edit');
    await expect(previewEditor).toBeFocused();
    expect(await focusedTextState(page)).toEqual({
      key: editorKey,
      value: 'Half-typed comment edit',
      selectionStart: 5,
      selectionEnd: 10,
    });

    // The viewer's own vote on another card rebuilds the content too.
    const secondUpvote = cardFor(ids.second)
      .getByRole('button', { name: /^Upvote / });
    const pressedBefore = await secondUpvote.getAttribute('aria-pressed');
    await secondUpvote.click();
    await expect(secondUpvote).toHaveAttribute(
      'aria-pressed',
      pressedBefore === 'true' ? 'false' : 'true'
    );
    await expect(secondUpvote).toBeFocused();
    await expect(previewEditor).toHaveValue('Half-typed comment edit');
    await previewEditor.focus();
    await previewEditor.press('Escape');
    await expect(previewEditor).toHaveCount(0);

    // An open edit of an existing suggestion keeps every field.
    const firstCard = cardFor(ids.first);
    await firstCard.locator('.community-annotation-suggestion-actions').first()
      .getByRole('button', { name: 'Edit', exact: true }).click();
    const editBox = firstCard.locator('.control-box')
      .filter({ hasText: 'Edit suggestion' });
    const editLabel = editBox.getByPlaceholder('Label (required)');
    const editEvidence = editBox.getByPlaceholder('Evidence (optional)');
    await editLabel.fill('Renamed while others vote');
    await editEvidence.fill('Evidence typed before the Pull');
    await addBackgroundSuggestion(page, 'Second arrival');
    await expect(cards).toHaveCount(shown + 2);
    await expect(editBox).toBeVisible();
    await expect(editLabel).toHaveValue('Renamed while others vote');
    await expect(editEvidence).toHaveValue('Evidence typed before the Pull');
    await expect(editEvidence).toBeFocused();
    await expect(
      firstCard.locator('.community-annotation-suggestion-actions').first()
        .getByRole('button', { name: 'Edit', exact: true })
    ).toHaveAttribute('aria-expanded', 'true');
    // Closed with the edit open, and opened again: the edit is there as it was left. Canceled, it stays so.
    const reopen = async () => {
      await primary.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(primary).toHaveCount(0);
      expect(await page.evaluate(() => window.__capVotingHarness.open())).toBe(true);
      await expect(cards).toHaveCount(shown + 2);
    };
    await reopen();
    await expect(editLabel).toHaveValue('Renamed while others vote');
    await expect(editEvidence).toHaveValue('Evidence typed before the Pull');
    await editBox.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(editBox).toBeHidden();
    await reopen();
    await expect(editBox).toBeHidden();
    // Enter saves an edit, as Save does.
    const edit = firstCard.locator('.community-annotation-suggestion-actions').first()
      .getByRole('button', { name: 'Edit', exact: true });
    await edit.click();
    await editLabel.fill('Renamed by Enter');
    await editLabel.press('Enter');
    await expect(editBox).toBeHidden();
    await expect(firstCard).toContainText('Renamed by Enter');
    await expect(edit).toBeFocused();

    // A comment deleted while it is being edited closes the editor and says
    // that the text was not saved.
    await previewItem.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(previewEditor).toBeFocused();
    await previewEditor.fill('Text for a comment that disappears');
    const deletedCommentId = await page.evaluate(async suggestionId => {
      const { getCommunityAnnotationSession } = await import(
        '/assets/js/app/community-annotations/session.js'
      );
      const session = getCommunityAnnotationSession();
      const fieldKey = window.__capVotingHarness.fieldKey;
      const editorKey = document.activeElement.getAttribute(
        'data-community-modal-focus-key'
      );
      const commentId = session.getComments(fieldKey, 0, suggestionId)
        .find(c => editorKey.includes(JSON.stringify(c.id))).id;
      session.deleteComment(fieldKey, 0, suggestionId, commentId);
      return commentId;
    }, ids.first);
    expect(typeof deletedCommentId).toBe('string');
    await expect(previewEditor).toHaveCount(0);
    await whenNotified(
      page,
      /Edit not saved: the comment you were editing is no longer shown here/,
    );

    // The expanded comment list keeps its editor too, and follows it onto the
    // next page when a new comment shifts it there.
    await cardFor(ids.first)
      .getByRole('button', { name: /View all \d+ comments/ })
      .click();
    const secondary = page.locator('.community-annotation-details-dialog');
    const expanded = secondary.locator('.community-annotation-comment');
    await expect(expanded).toHaveCount(25);
    await expanded.nth(24).getByRole('button', { name: 'Edit', exact: true })
      .click();
    const expandedEditor = secondary.getByPlaceholder('Edit comment…');
    await expect(expandedEditor).toBeFocused();
    await expandedEditor.fill('Expanded edit survives');
    await page.evaluate(async suggestionId => {
      const { getCommunityAnnotationSession } = await import(
        '/assets/js/app/community-annotations/session.js'
      );
      getCommunityAnnotationSession().addComment(
        window.__capVotingHarness.fieldKey,
        0,
        suggestionId,
        'Newest comment'
      );
    }, ids.first);
    await expect(secondary.getByText(/Page 2 of 2 · 31 comments/))
      .toBeVisible();
    await expect(expandedEditor).toHaveValue('Expanded edit survives');
    await expect(expandedEditor).toBeFocused();
    // The list closed and opened again shows the page of the open edit.
    await secondary.getByRole('button', { name: 'Close' }).click();
    await expect(secondary).toHaveCount(0);
    await cardFor(ids.first).getByRole('button', { name: /View all \d+ comments/ }).click();
    await expect(secondary.getByText(/Page 2 of 2 · 31 comments/)).toBeVisible();
    await expect(expandedEditor).toHaveValue('Expanded edit survives');
    await secondary.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(expandedEditor).toHaveCount(0);
    await expect(secondary.getByText('Expanded edit survives')).toBeVisible();
    // The comment list is closed again, as the person closes it.
    await secondary.getByRole('button', { name: 'Close' }).click();
    await expect(secondary).toHaveCount(0);
    expect(productErrors).toEqual([]);
  });

  await test.step('an open merge note edit survives merged-suggestion re-renders', async () => {
    const shown = await cards.count();
    await page.evaluate(async () => {
      const { getCommunityAnnotationSession } = await import(
        '/assets/js/app/community-annotations/session.js'
      );
      const session = getCommunityAnnotationSession();
      const fieldKey = window.__capVotingHarness.fieldKey;
      const [into, from] = session.getSuggestions(fieldKey, 0);
      session.addModerationMerge({
        fieldKey,
        catIdx: 0,
        fromSuggestionId: from.id,
        intoSuggestionId: into.id,
        note: 'Original note',
      });
    });
    await primary.getByRole('button', { name: 'View merged (1)' }).click();
    const secondary = page.locator('.community-annotation-details-dialog');
    const mergeRow = secondary.locator('.community-annotation-merge-row');
    await expect(mergeRow).toHaveCount(1);
    await mergeRow.getByRole('button', { name: 'Edit', exact: true }).click();
    const noteEditor = mergeRow.getByPlaceholder('Merge note (optional)…');
    await expect(noteEditor).toBeFocused();
    await noteEditor.fill('Note typed during a Pull');
    await noteEditor.evaluate(input => input.setSelectionRange(5, 10));

    await addBackgroundSuggestion(page, 'Arrived during note edit');
    // One suggestion merged away, one arrived.
    await expect(cards).toHaveCount(shown);
    await expect(noteEditor).toHaveValue('Note typed during a Pull');
    await expect(noteEditor).toBeFocused();
    expect(await focusedTextState(page)).toMatchObject({
      value: 'Note typed during a Pull',
      selectionStart: 5,
      selectionEnd: 10,
    });

    await secondary.getByRole('button', { name: 'Close' }).click();
    await expect(secondary).toHaveCount(0);
    await primary.getByRole('button', { name: 'View merged (1)' }).click();
    await expect(noteEditor).toHaveValue('Note typed during a Pull');

    await noteEditor.press('Escape');
    await expect(noteEditor).toHaveCount(0);
    await expect(secondary).toHaveCount(1);
    await expect(
      mergeRow.getByRole('button', { name: 'Edit', exact: true })
    ).toBeFocused();
    await expect(mergeRow).toContainText('Original note');
    expect(productErrors).toEqual([]);
  });
});
