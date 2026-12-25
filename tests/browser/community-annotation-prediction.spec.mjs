/**
 * A cell type model's labels as suggestions of a community annotation
 * (`ui/modules/community-annotation/predicted-suggestions.js`), as a person
 * meets them: a dataset opened from a file, its cell types predicted in the
 * Cell types row, a repository connected in the wizard, and a
 * category of another field opened to vote on.
 *
 * - The new suggestion's form offers the prediction by its model; every
 *   label it would suggest is read, with the cells and the confidence behind
 *   it, before one is written.
 * - They are the person's suggestions without anybody's vote: the category
 *   stays pending, one not believed is deleted, and nothing leaves the
 *   browser before Publish, which writes the rest without a vote.
 * - Asked again, only what is not suggested is offered.
 * - A repository may ask labels for a column computed here, which no data file
 *   holds: a person without it is refused by its name, and connects once the
 *   page has it.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { installAnnotationRepository, configDocument, REPO, remoteUserFile, signedIn, suggestion, userDocument } from './helpers/community-annotation-github.mjs';
import { CLUSTERING_CELLS } from './helpers/compute-first-class.mjs';
import { act, openRows } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';
import { expect, test } from './helpers/test.mjs';
import { lookAt } from './helpers/walk.mjs';
import { whenNotified } from './helpers/what-pages-said.mjs';

/** 60 genes named as human ones, the five the library's model names among them, and the field voted on, `cell_type`. */
const MARKED = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'compute-clustering-first-class.h5ad');

/** The labels the prediction adds: the file holds a `majority_voting`, so the set is numbered. */
const COMPUTED = 'predicted_labels_2';

const VOTING = '.community-annotation-dialog:not(.community-annotation-details-dialog)';

/** The label most cells of each category of `cell_type` were given, from the cells the page holds. */
const mostGiven = page => page.evaluate(async () => {
  const state = window._cellucidState;
  const read = async is => {
    const at = state.getFields().findIndex(is);
    await state.ensureFieldLoaded(at, { silent: true });
    return state.getFields()[at];
  };
  const field = await read(each => each.key === 'cell_type');
  const labels = await read(each => state.predictionOf(each)?.own === each.key);
  return field.categories.map((_, category) => {
    const counts = labels.categories.map((__, label) => Array.from(field.codes).filter((code, cell) => code === category && labels.codes[cell] === label).length);
    const most = Math.max(...counts);
    return { label: labels.categories[counts.indexOf(most)], cells: most, of: counts.reduce((sum, count) => sum + count, 0) };
  });
});

test('what a model predicted is suggested for every category of a field open to voting, read before it is written, without a vote, and published by the person', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await signedIn(page);
  await openRows(page, 'annotation-prediction', { file: MARKED, cells: CLUSTERING_CELLS });
  const datasetId = await page.evaluate(async () => {
    const { getCommunityAnnotationSession } = await import('/assets/js/app/community-annotations/session.js');
    return getCommunityAnnotationSession().getDatasetId();
  });
  const categories = await page.evaluate(async () => {
    const state = window._cellucidState;
    const at = state.getFields().findIndex(field => field.key === 'cell_type');
    await state.ensureFieldLoaded(at, { silent: true });
    return state.getFields()[at].categories;
  });
  const [first, second, ...others] = categories;
  const config = configDocument([{ id: datasetId, name: 'Marked cells', field: 'cell_type', minAnnotators: 1, threshold: 0 }]);
  const [asks] = config.supportedDatasets;
  asks.fieldsToAnnotate.push(COMPUTED);
  asks.annotatableSettings[COMPUTED] = { minAnnotators: 1, threshold: 0 };
  // Somebody proposed the first category's label already, and voted it down.
  const repository = await installAnnotationRepository(page, {
    config,
    users: { ghid_51: userDocument(51, 'l-marchetti', datasetId, { [`cell_type:${second}`]: [suggestion('ghid_51_other-1', 'Some other cell', 51)] }, { 'ghid_51_other-1': 'down' }) },
    author: false,
  });

  const section = page.locator('#community-annotation-section');
  if (!(await section.evaluate(element => element.open))) await section.locator(':scope > summary').click();
  const wizard = page.locator(VOTING).last();
  const connect = async () => {
    await section.getByRole('button', { name: 'Connect repo', exact: true }).click();
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();
    await wizard.getByRole('button', { name: new RegExp(`^${REPO}`) }).click();
    await wizard.getByRole('button', { name: 'Connect', exact: true }).click();
  };

  await test.step('a column nobody computed here is named, and what to do, before anything is connected', async () => {
    await connect();
    await expect(wizard).toContainText(`"${COMPUTED}"`);
    await expect(wizard).not.toContainText('"cell_type"');
    await lookAt(page, testInfo, 'column-missing', { subject: VOTING, box: VOTING, widths: 'as-is' });
    await page.keyboard.press('Escape');
    await expect(section).not.toContainText(REPO);
  });

  await act(page, 'compute.celltypist', { model: 'cells-human', majority_voting: false });
  await idle(page);
  await connect();
  await expect(section).toContainText(REPO);

  await act(page, 'color.by', { field: { source: 'obs', key: 'cell_type' } });
  const vote = category => page.locator(`[aria-label="Vote on category ${category}"]`);
  const dialog = page.locator(VOTING).last();
  const offered = dialog.getByRole('button', { name: 'From cells-human…' });
  const asked = page.locator('.confirm-dialog');
  const predicted = await mostGiven(page);
  const says = ({ label, cells, of }) => `${label} (${cells} of ${of} cells, median confidence `;

  await test.step('every label is read before one is written', async () => {
    await vote(first).click();
    await expect(offered).toBeVisible();
    await offered.scrollIntoViewIfNeeded();
    await lookAt(page, testInfo, 'offered', { subject: `${VOTING} .community-annotation-new`, box: VOTING, widths: 'as-is' });
    await offered.click();
    await expect(asked).toContainText('Suggest what cells-human predicts?');
    const lines = await asked.locator('li').allInnerTexts();
    expect(lines.map(line => line.slice(0, line.indexOf('confidence ') + 11))).toEqual(categories.map((category, at) => `${category}: ${says(predicted[at])}`));
    await lookAt(page, testInfo, 'read', { subject: '.confirm-dialog', box: '.confirm-dialog', widths: 'as-is' });
    await asked.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog.locator('.community-annotation-suggestion-card')).toHaveCount(0);
  });

  await test.step('they are suggestions without a vote: nothing is a consensus, and one is deleted', async () => {
    await offered.click();
    await asked.getByRole('button', { name: `Suggest ${categories.length} labels` }).click();
    const card = dialog.locator('.community-annotation-suggestion-card');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText('net 0');
    await expect(card).toContainText(`Evidence: Predicted · cells-human v1: ${predicted[0].cells} of ${predicted[0].of} cells, median confidence `);
    await expect(dialog.locator('.community-annotation-consensus')).toHaveText('Pending (0 voters)');
    expect(repository.mutations, 'nothing leaves the browser').toEqual([]);
    await lookAt(page, testInfo, 'suggested', { subject: VOTING, box: VOTING, widths: 'as-is' });
    // Asked again, there is nothing left to suggest.
    await offered.click();
    await whenNotified(page, /suggested already/);
    await expect(asked).toHaveCount(0);
    await card.getByRole('button', { name: 'Delete' }).click();
    await asked.getByRole('button', { name: 'Delete' }).click();
    await expect(card).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Ahead of a label voted down, and still nobody's choice.
    await vote(second).click();
    await expect(dialog.locator('.community-annotation-consensus')).toContainText('Disputed');
    await page.keyboard.press('Escape');
  });

  await test.step('Publish writes them in the person\'s name, without a vote', async () => {
    const pending = section.locator('.community-annotation-pending');
    await pending.getByRole('button', { name: 'Publish' }).click();
    // The first Publish asks who the person is; every answer is optional.
    await dialog.filter({ hasText: 'Your identity' }).getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => repository.mutations.length).toBe(1);
    await expect(pending).toHaveCount(0);
    const { suggestions, votes } = remoteUserFile(repository).datasets[datasetId];
    const written = Object.fromEntries(Object.entries(suggestions).filter(([, list]) => list.length > 0).map(([bucket, list]) => [bucket, list.map(each => each.label)]));
    expect(written).toEqual(Object.fromEntries([second, ...others].map(category => [`cell_type:${category}`, [predicted[categories.indexOf(category)].label]])));
    expect(votes ?? {}).toEqual({});
  });
});
