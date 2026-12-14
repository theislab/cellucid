/**
 * The published sample presets (`anndata/<id>.cellucid-session`, session
 * format 4 starting views: one tracker of one root, `published-default.js`)
 * record the *complete* settings control inventory in their root's `settings`
 * value (`app/state/domains/settings.js`). A stale preset applies what fits
 * and says what it skipped (`readSavedControls`): a control added to the
 * sidebar since the preset was saved keeps the page's value, so the sample no
 * longer sets it; a control removed since, a value the control no longer
 * offers and a type the control no longer has are skipped, and every visitor
 * who opens the sample is told "N saved settings could not be used". Neither
 * is what a published sample should do, so the presets we ship are held to
 * the inventory here.
 *
 * The advertised-default browser spec builds its session bundle at runtime
 * from the page it just loaded, so its bundle and its markup can never
 * disagree — it cannot see a stale *checked-in* file. The failure would only
 * surface when someone opened a sample; this file is the guard.
 *
 * ## What this file compares
 *
 * The current control inventory is derived from `index.html` by running the
 * application's own `collectUIControls()` against a parsed copy of that
 * markup, over the part of the inventory the `settings` domain holds
 * (`createUiControlSerializer({sidebar, domains: ['settings']})`: the
 * accordion sections and the theme are the `layout` domain's, which a
 * starting view does not hold, and the centroid toggles the `views`
 * domain's). Nothing here restates which controls are serialized. The filters
 * that define the inventory — `data-state-serializer-skip` ancestors,
 * `DOMAIN_OWNED_IDS`, `SERIALIZABLE_INPUT_TYPES` and the one map that splits it
 * between domains (`controlDomainOf`) — all live in the control serializer
 * (`createUiControlSerializer`) and are applied by that module here exactly as
 * they are in the browser. A further *filter* added there is honored by this
 * file the day it lands, with no edit. That is the whole point: a restated
 * list would be the same defect one level up.
 *
 * The markup is parsed as the page's reader builds it
 * (`helpers/parsed-page.mjs`), and a query that reader cannot answer throws
 * rather than returning an empty list, because an unanswered selector
 * answered with `[]` would silently shrink the inventory and make every stale
 * preset look current.
 *
 * The comparison is the **inventory**: the set of keys and the control type
 * each key declares. Both are decided by the markup alone, and both are what
 * a stale preset breaks.
 *
 * The inventory is read out of `index.html`, which is where every serialized
 * control lives today: the modules that build panels bind to markup that is
 * already there, and the ones that create their own controls mark the subtree
 * `data-state-serializer-skip`. `#floating-panels-root` *moves* accordion
 * sections rather than creating them, so floating a panel does not change the
 * union either. A module that one day creates a serialized control inside the
 * sidebar without a skip marker would be invisible here and would read as a
 * preset carrying a key the markup lacks — so the failure below names that
 * cause alongside the ordinary one.
 *
 * The comparison deliberately stops short of control *values*. A value is not
 * statically decidable: `#velocity-field` ships with no options at all and is
 * populated from the loaded dataset, and a color input with no `value`
 * attribute reports a value the browser supplies rather than the markup. A
 * guard that judged values from static markup would fail on correct presets,
 * which is the failure mode that would make it worse than nothing. Values are
 * covered where they can be: by the browser specs, against a live page.
 *
 * ## Recovering when this fails
 *
 * The presets are not regenerated from markup — they are real saves. When a
 * control is added or removed, each published preset has to be captured again
 * and republished in `cellucid-datasets`:
 *
 *  1. run `node scripts/capture_session_preset.mjs --dataset <id> --out <save>`
 *     there: it opens the sample with its current starting view applied and
 *     saves it with the viewer's own Save;
 *  2. run `node scripts/publish_session_preset.mjs --dataset <id> --from <save>`:
 *     it makes the save's head the starting view's one root
 *     (`trimToPublishedDefault`), rebinds it to the store's identity, writes
 *     `anndata/<id>.cellucid-session`, and repins that entry's
 *     `session.bytes` and `session.sha256` in `anndata/datasets.json`;
 *  3. review and repin what that repository's own preset tests pin
 *     (`tests/session-presets-contract.test.mjs`).
 *
 * The presets are read from the `cellucid-datasets` checkout beside this
 * repository, or from the one `CELLUCID_DATASETS_ROOT` names.
 *
 * Every preset carries the same inventory, so a control change always
 * invalidates all of them, never one.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import { skipAbsentSibling } from '../scripts/shared-files.mjs';
import { openHistoryFile } from '../assets/js/app/session/history-file.js';
import {
  assertPublishedDefaultProfile,
  assertPublishedDefaultRoot,
} from '../assets/js/app/session/published-default.js';
import { createUiControlSerializer } from '../assets/js/app/state-serializer/ui-controls.js';
import { createDomId } from '../assets/js/app/utils/dom-id.js';
import { parsePage } from './helpers/parsed-page.mjs';

const INDEX_URL = new URL('../index.html', import.meta.url);
/**
 * The `cellucid-datasets` checkout the presets are read from: the one
 * `CELLUCID_DATASETS_ROOT` names, else the one beside this repository.
 */
const NAMED_PRESET_REPOSITORY = process.env.CELLUCID_DATASETS_ROOT ?? null;
const PRESET_REPOSITORY_URL = NAMED_PRESET_REPOSITORY === null
  ? new URL('../../cellucid-datasets/', import.meta.url)
  : pathToFileURL(`${path.resolve(NAMED_PRESET_REPOSITORY)}${path.sep}`);
const PRESET_CATALOG_URL = new URL('anndata/datasets.json', PRESET_REPOSITORY_URL);
/** The part of the control inventory a starting view holds. */
const PRESET_CONTROL_DOMAINS = Object.freeze(['settings']);

const indexHtml = await readFile(INDEX_URL, 'utf8');

/*
 * The markup is read as the page's reader builds it (`helpers/parsed-page.mjs`).
 * A query it cannot answer throws rather than returning an empty list, and the
 * tree walk is checked against an independent scan of the same file in
 * `the parsed markup accounts for every control element in the file` below; a
 * walk that lost a subtree would otherwise read as "no controls were added".
 */

/* ------------------------------------------------------------------ *
 * Deriving the inventory with the application's own collector.
 * ------------------------------------------------------------------ */

/**
 * `getUiRoots()` reads `#floating-panels-root` off the global document.
 *
 * That root does not exist in `index.html`: `app/dockable-accordions.js`
 * creates it on demand and *moves* accordion sections into it, so floating a
 * panel relocates a control without adding or removing one. The static union is
 * therefore exactly the sidebar subtree, and reporting the root as absent is
 * faithful to the markup rather than a simplification of it.
 */
function withParsedDocument(documentRoot, run) {
  const hadDocument = Object.hasOwn(globalThis, 'document');
  const previousDocument = globalThis.document;
  globalThis.document = {
    getElementById(id) {
      if (id === 'floating-panels-root') return null;
      return documentRoot.getElementById(id);
    },
  };
  try {
    return run();
  } finally {
    if (hadDocument) globalThis.document = previousDocument;
    else delete globalThis.document;
  }
}

/**
 * The settings control inventory the given markup would produce, as the
 * application itself computes it.
 *
 * @param {string} html
 * @returns {{
 *   documentRoot: import('./helpers/parsed-page.mjs').ParsedElement,
 *   sidebar: import('./helpers/parsed-page.mjs').ParsedElement,
 *   controls: Record<string, { type: string }>,
 * }}
 */
function deriveInventory(html) {
  const documentRoot = parsePage(html);
  const sidebar = documentRoot.getElementById('sidebar');
  assert.ok(
    sidebar !== null,
    'index.html must carry #sidebar: it is the root the session serializer is '
      + 'handed, and without it this file would compare an empty inventory '
      + 'against every preset and pass',
  );
  const controls = withParsedDocument(
    documentRoot,
    () => createUiControlSerializer({ sidebar, domains: PRESET_CONTROL_DOMAINS }).collectUIControls(),
  );
  return { documentRoot, sidebar, controls };
}

const currentMarkup = deriveInventory(indexHtml);
const currentInventory = currentMarkup.controls;
const currentInventoryKeys = Object.keys(currentInventory).sort();

test('every sidebar section\'s open state is the layout\'s, a section whose controls stay out included', () => {
  // `data-state-serializer-skip` on a section keeps its controls out of the
  // settings, never the section itself: opening the State, Camera path,
  // Figure export, Community annotation or Benchmark section is a layout
  // step like any other.
  const sections = currentMarkup.documentRoot.querySelectorAll('details.accordion-section').map(section => section.id);
  assert.ok(sections.includes('state-section') && sections.includes('cinematic-camera-section'), 'the markup names its sections');
  const layout = withParsedDocument(
    currentMarkup.documentRoot,
    () => createUiControlSerializer({ sidebar: currentMarkup.sidebar, domains: ['layout'] }).collectUIControls(),
  );
  const accordions = Object.keys(layout).filter(key => key.startsWith('accordion:')).map(key => key.slice('accordion:'.length));
  assert.deepEqual(accordions.sort(), [...sections].sort());
});

/**
 * How the settings domain's restore reads this candidate against this markup
 * (`readSavedControls`): the complete record it restores, and each saved
 * control it skips (`unread`), which the person is told.
 */
function restoreReadingOf(markup, candidateControls) {
  return withParsedDocument(
    markup.documentRoot,
    () => createUiControlSerializer({ sidebar: markup.sidebar, domains: PRESET_CONTROL_DOMAINS })
      .readSavedControls(candidateControls),
  );
}

/**
 * The ids the restore skips when today's markup reads its own inventory back:
 * none but the values only a browser supplies (a color input with no `value`
 * attribute reads as empty in parsed markup). A stale preset is judged by what
 * it skips beyond these.
 */
const skippedByMarkupAlone = () => restoreReadingOf(currentMarkup, currentInventory).unread.map(({ id }) => id);

/** The ids a reading skips, each with its reason, one per line. */
function skippedLines(reading) {
  return reading.unread.map(({ id, reason }) => `${id}: ${reason}`).join('; ') || '(none)';
}

/* ------------------------------------------------------------------ *
 * Reading the published presets out of the cellucid-datasets repository.
 * ------------------------------------------------------------------ */

/**
 * The settings controls a published starting view puts back: its root's
 * `settings` value, read as the application reads a starting view (the
 * format-4 reader, the starting-view profile and its one root).
 */
async function readPresetControls(bytes, label) {
  const file = await openHistoryFile(new Blob([bytes]), { signal: null, onProgress: null });
  let eager;
  try {
    assertPublishedDefaultProfile(file.manifest);
    eager = await file.readEager();
    await file.readRest();
  } catch (error) {
    await file.cancel(error);
    throw new Error(`${label} is not a starting view this version of Cellucid reads: ${error.message}`, { cause: error });
  }
  const [root] = eager.history.trackers[0].steps;
  assertPublishedDefaultRoot(root);
  assert.ok(
    Object.hasOwn(root.after, 'settings'),
    `${label} must hold a settings value: it is the value that records the control inventory`,
  );
  const settings = eager.values.get(root.after.settings);
  assert.ok(
    settings?.controls !== null && typeof settings?.controls === 'object',
    `${label} settings must carry a controls record`,
  );
  return settings.controls;
}

/**
 * The presets the catalog advertises, or `null` when the `cellucid-datasets`
 * repository is not checked out beside this one (and none is named by
 * `CELLUCID_DATASETS_ROOT`): then test `t` is skipped, saying so
 * (`skipAbsentSibling`; a failure where siblings are required).
 *
 * Read the way the viewer reads them: through `anndata/datasets.json`, each
 * `session` at its catalog path, held to the declared byte length and SHA-256.
 * Only an absent *repository* is a reason to skip; a present repository whose
 * catalog is missing, or advertises no session, is a defect and fails.
 */
async function readPublishedPresets(t) {
  let repositoryRoot;
  try {
    repositoryRoot = await stat(PRESET_REPOSITORY_URL);
  } catch {
    repositoryRoot = null;
  }
  const present = repositoryRoot?.isDirectory() === true;
  // A repository named on purpose that is not there is a mistake, not a skip.
  if (!present) {
    assert.equal(
      NAMED_PRESET_REPOSITORY,
      null,
      `CELLUCID_DATASETS_ROOT names ${NAMED_PRESET_REPOSITORY}, which is not a cellucid-datasets checkout`,
    );
  }
  if (skipAbsentSibling(t, present, 'the cellucid-datasets repository is not checked out beside this one, so the published presets cannot be read here')) return null;

  const catalog = JSON.parse(await readFile(PRESET_CATALOG_URL, 'utf8'));
  assert.equal(catalog.schema, 2, 'the sample catalog must be schema 2');
  const presets = [];
  for (const entry of catalog.datasets) {
    if (entry.session === undefined) continue;
    const label = `anndata/${entry.session.path}`;
    const bytes = await readFile(new URL(entry.session.path, PRESET_CATALOG_URL));
    assert.equal(bytes.byteLength, entry.session.bytes, `${label} must be the byte length the catalog declares`);
    assert.equal(
      createHash('sha256').update(bytes).digest('hex'),
      entry.session.sha256,
      `${label} must have the SHA-256 the catalog declares`,
    );
    presets.push({
      datasetId: entry.id,
      label,
      controls: await readPresetControls(bytes, label),
    });
  }
  return presets.sort((left, right) =>
    left.datasetId.localeCompare(right.datasetId));
}

/* ------------------------------------------------------------------ *
 * Markup edits used to prove the guard discriminates.
 *
 * Every edit is applied to the real `index.html` text and re-parsed, so the
 * same derivation runs on it that runs on the shipped file.
 * ------------------------------------------------------------------ */

function tagRange(html, id) {
  const tagged = parsePage(html).querySelectorAll(`[id="${id}"]`);
  assert.equal(tagged.length, 1, `index.html must carry id="${id}" once, or these edits would target an ambiguous tag`);
  return { start: tagged[0].start, end: tagged[0].startTagEnd };
}

function insertAfterTagOf(html, anchorId, snippet) {
  const { end } = tagRange(html, anchorId);
  return `${html.slice(0, end)}\n${snippet}${html.slice(end)}`;
}

function tagTextOf(html, id) {
  const { start, end } = tagRange(html, id);
  return html.slice(start, end);
}

function removeTagOf(html, id) {
  const { start, end } = tagRange(html, id);
  return html.slice(0, start) + html.slice(end);
}

function insertInsideFirstSkippedBlock(html, snippet) {
  const skipped = parsePage(html).querySelector('[data-state-serializer-skip]');
  assert.ok(skipped !== null, 'index.html must carry at least one data-state-serializer-skip subtree');
  const end = skipped.startTagEnd;
  return `${html.slice(0, end)}\n${snippet}${html.slice(end)}`;
}

/**
 * An inventoried `<input>` to anchor insertions on and to remove.
 *
 * Derived rather than named, so the edits keep working when the panel is
 * rearranged. A `<select>` would be a poor anchor for removal because deleting
 * its opening tag orphans its options.
 */
const anchorInput = (() => {
  const inventoried = currentMarkup.sidebar
    .querySelectorAll('input[id]')
    .filter(element => Object.hasOwn(currentInventory, element.id));
  assert.ok(
    inventoried.length > 0,
    'the sidebar must inventory at least one input, or these edits have '
      + 'nothing to anchor on',
  );
  return inventoried[0];
})();

const PROBE_ID = 'cel-probe-control';

test('the parsed markup accounts for every control element in the file', () => {
  // The tree walk is the part of this file that could fail open: a lost
  // subtree looks exactly like "nothing was added". This compares it against a
  // scan that shares none of its logic.
  const scanTags = (tagName) => [...indexHtml.matchAll(new RegExp(`<${tagName}\\b`, 'gi'))]
    .map(match => /^<(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(indexHtml.slice(match.index))[0]);
  const identifierOf = (tag) => {
    const match = /\bid\s*=\s*"([^"]*)"/.exec(tag);
    return match === null ? '' : match[1];
  };

  for (const tagName of ['input', 'select', 'details']) {
    const accordionsOnly = tagName === 'details';
    const walked = currentMarkup.documentRoot
      .querySelectorAll(accordionsOnly ? 'details.accordion-section' : `${tagName}[id]`)
      .map(element => element.id)
      .filter(id => id.length > 0)
      .sort();
    const scanned = scanTags(tagName)
      .filter(tag => !accordionsOnly
        || (/\bclass\s*=\s*"([^"]*)"/.exec(tag)?.[1] ?? '')
          .split(/\s+/)
          .includes('accordion-section'))
      .map(identifierOf)
      .filter(id => id.length > 0)
      .sort();
    assert.deepEqual(
      walked,
      scanned,
      `the parsed <${tagName}> elements must be exactly the ones an `
        + 'independent scan of index.html finds; a difference means the tree '
        + 'walk lost or invented markup and every inventory below is suspect',
    );
  }

  assert.ok(
    currentInventoryKeys.length > 0,
    'the derived inventory must not be empty, or every comparison below is '
      + 'vacuous',
  );
});

test('a group of pressed buttons is never a control: the selection tool is an input mode, not state', () => {
  // A toolbelt (one pressed button of several) decides what the next gesture
  // does, as a held key does: page chrome, no setting and no step. The real
  // one, and one added beside it, stay out.
  const probeGroupId = `${PROBE_ID}-group`;
  assert.equal(Object.hasOwn(currentInventory, 'highlight-mode'), false);
  const added = deriveInventory(insertAfterTagOf(
    indexHtml,
    anchorInput.id,
    `<div id="${probeGroupId}" role="group">`
      + `<button id="${probeGroupId}-on" aria-pressed="true">On</button>`
      + `<button id="${probeGroupId}-off" aria-pressed="false">Off</button>`
      + '</div>',
  ));
  assert.deepEqual(Object.keys(added.controls).sort(), currentInventoryKeys);
});

test('every published preset records the current control inventory', async (t) => {
  const presets = await readPublishedPresets(t);
  if (presets === null) return;
  assert.ok(
    presets.length > 0,
    `${PRESET_CATALOG_URL.pathname} advertises no session; a catalog without `
      + 'presets must not read as agreement',
  );

  for (const preset of presets) {
    const presetKeys = Object.keys(preset.controls).sort();
    const missingFromPreset = currentInventoryKeys.filter(
      key => !Object.hasOwn(preset.controls, key),
    );
    const absentFromMarkup = presetKeys.filter(
      key => !Object.hasOwn(currentInventory, key),
    );

    if (missingFromPreset.length > 0 || absentFromMarkup.length > 0) {
      assert.fail(
        `${preset.label} no longer records the control inventory index.html `
          + 'produces: the sample leaves each control it lacks as the page shows it, '
          + 'and tells every visitor it skipped each control it holds that the page lacks.\n'
          + `  controls the markup has and the preset lacks: `
          + `${missingFromPreset.join(', ') || '(none)'}\n`
          + `  controls the preset has and the markup lacks: `
          + `${absentFromMarkup.join(', ') || '(none)'}\n`
          + `  the restore skips: ${skippedLines(restoreReadingOf(currentMarkup, preset.controls))}\n`
          + '  re-save and repin every published preset; see the header of this file.\n'
          + '  a control the preset has and the markup lacks has one other '
          + 'possible cause: a module that creates it inside the sidebar at '
          + 'runtime without a data-state-serializer-skip marker, which this '
          + 'file cannot see and which is its own defect.',
      );
    }

    const typeDisagreements = currentInventoryKeys
      .filter(key => preset.controls[key].type !== currentInventory[key].type)
      .map(key => `${key} (markup ${currentInventory[key].type}, preset `
        + `${preset.controls[key].type})`);
    assert.deepEqual(
      typeDisagreements,
      [],
      `${preset.label} declares a control type the markup no longer has; the `
        + 'restore skips each of these and says so, and the preset has to be '
        + 're-saved and repinned',
    );
  }
});

/**
 * A control marked `data-session-preference` records a preference its owner
 * keeps rather than the value it shows (`holdsPreference` in `ui-controls.js`),
 * and the restore checks that record in full whatever the control's range is
 * now — so, unlike other values, it is decidable from the markup. A save taken
 * before the preference was recorded holds the value the slider showed, `0`
 * while no graph is read; restored, it would switch edges on with none shown,
 * and the restore skips it instead. This reads each preset's preference
 * records as the restore does, against a sidebar of exactly those controls, as
 * `index.html` declares them, so no other control's runtime value is judged.
 */
test('every published preset records each preference the restore uses', async (t) => {
  const presets = await readPublishedPresets(t);
  if (presets === null) return;
  // Every key of the settings inventory is a control's id (accordion
  // sections, keyed `accordion:<id>`, are the layout's).
  const preferenceElements = currentInventoryKeys
    .map(id => currentMarkup.documentRoot.getElementById(id))
    .filter(element => element?.dataset.sessionPreference !== undefined);
  assert.ok(
    preferenceElements.length > 0,
    'index.html marks no control data-session-preference; this guard then has '
      + 'nothing to check and must go with the last such control',
  );
  const preferenceMarkup = deriveInventory(
    `<div id="sidebar">${preferenceElements.map(element => {
      const attributes = Object.entries(element.attributes)
        .map(([name, value]) => `${name}="${value.replaceAll('"', '&quot;')}"`)
        .join(' ');
      return `<${element.tagName} ${attributes}>`;
    }).join('')}</div>`,
  );
  assert.deepEqual(
    Object.keys(preferenceMarkup.controls).sort(),
    preferenceElements.map(element => element.id).sort(),
    'the sidebar of preference controls must inventory exactly those controls',
  );
  for (const preset of presets) {
    const candidate = Object.fromEntries(
      preferenceElements.map(element => [element.id, preset.controls[element.id]]),
    );
    assert.deepEqual(
      restoreReadingOf(preferenceMarkup, candidate).unread,
      [],
      `${preset.label} records a preference the restore skips; re-save and `
        + 'repin every published preset (see the header of this file)',
    );
  }
});

test('a control added to the markup: a preset saved before it keeps the page\'s value for it and skips nothing', () => {
  assert.ok(
    currentMarkup.documentRoot.getElementById(PROBE_ID) === null,
    `index.html must not already carry #${PROBE_ID}`,
  );
  const added = deriveInventory(insertAfterTagOf(
    indexHtml,
    anchorInput.id,
    `<input type="checkbox" id="${PROBE_ID}" />`,
  ));

  assert.ok(
    Object.hasOwn(added.controls, PROBE_ID),
    'the added control must enter the inventory, or this edit proves nothing',
  );
  const newKeys = Object.keys(added.controls).filter(
    key => !Object.hasOwn(currentInventory, key),
  );
  assert.deepEqual(
    newKeys,
    [PROBE_ID],
    'exactly the added control must be new; anything else means the edit '
      + 'disturbed the surrounding markup',
  );

  // A preset saved before the control existed is exactly today's inventory.
  const reading = restoreReadingOf(added, currentInventory);
  assert.deepEqual(
    reading.unread.map(({ id }) => id),
    skippedByMarkupAlone(),
    'every control the stale preset holds still fits',
  );
  assert.deepEqual(Object.keys(reading.controls).sort(), Object.keys(added.controls).sort());
  assert.deepEqual(
    reading.controls[PROBE_ID],
    added.controls[PROBE_ID],
    'the control the stale preset lacks keeps the page\'s value',
  );
});

test('a control removed from the markup: a preset saved before applies the rest and names the one it skips', () => {
  const removedId = anchorInput.id;
  const reduced = deriveInventory(removeTagOf(indexHtml, removedId));

  assert.ok(
    !Object.hasOwn(reduced.controls, removedId),
    `#${removedId} must leave the inventory when its tag is removed`,
  );
  const lostKeys = currentInventoryKeys.filter(
    key => !Object.hasOwn(reduced.controls, key),
  );
  assert.deepEqual(
    lostKeys,
    [removedId],
    'exactly the removed control must disappear; anything else means the edit '
      + 'disturbed the surrounding markup',
  );

  // A preset saved while the control still existed carries a key the
  // interface no longer has: every other control applies, and that one is
  // skipped and said.
  const reading = restoreReadingOf(reduced, currentInventory);
  assert.deepEqual(
    reading.unread.map(({ id }) => id).sort(),
    [...skippedByMarkupAlone(), removedId].sort(),
  );
  assert.deepEqual(Object.keys(reading.controls).sort(), Object.keys(reduced.controls).sort());
  for (const [id, record] of Object.entries(reading.controls)) {
    if (!skippedByMarkupAlone().includes(id)) assert.deepEqual(record, currentInventory[id], `${id} applies from the stale preset`);
  }
});

test('a control inside a skip-marked subtree does not trip the guard', () => {
  const snippet = `<input type="checkbox" id="${PROBE_ID}" />`;
  const skipped = deriveInventory(
    insertInsideFirstSkippedBlock(indexHtml, snippet),
  );

  const probe = skipped.documentRoot.getElementById(PROBE_ID);
  assert.ok(probe !== null, 'the probe must land in the parsed markup');
  assert.ok(
    probe.closest('[data-state-serializer-skip]') !== null,
    'the probe must land inside a skip-marked subtree, or this test is '
      + 'measuring the wrong thing',
  );
  assert.ok(
    skipped.sidebar.querySelectorAll('input[id]').some(
      element => element.id === PROBE_ID,
    ),
    'the probe must land inside the sidebar the serializer is handed',
  );

  assert.deepEqual(
    Object.keys(skipped.controls).sort(),
    currentInventoryKeys,
    'a control under data-state-serializer-skip is not serialized, so adding '
      + 'one must not invalidate a single published preset',
  );

  // The same control outside the skip subtree does enter the inventory. Without
  // this the test above would also pass if the probe had simply been dropped.
  const notSkipped = deriveInventory(
    insertAfterTagOf(indexHtml, anchorInput.id, snippet),
  );
  assert.ok(
    Object.hasOwn(notSkipped.controls, PROBE_ID),
    'the identical control outside the skip subtree must be inventoried, '
      + 'which is what proves the exclusion above is the skip marker',
  );
});

test('a control whose input type is not serialized does not trip the guard', () => {
  const serializedType = currentInventory[anchorInput.id].type;
  const radio = deriveInventory(insertAfterTagOf(
    indexHtml,
    anchorInput.id,
    `<input type="radio" id="${PROBE_ID}" />`,
  ));

  assert.ok(
    radio.sidebar.querySelectorAll('input[id]').some(
      element => element.id === PROBE_ID,
    ),
    'the probe must land in the sidebar as an identified input',
  );
  assert.deepEqual(
    Object.keys(radio.controls).sort(),
    currentInventoryKeys,
    'a radio is not one of the serialized input types, so adding one must not '
      + 'invalidate a published preset. If this fails because the serialized '
      + 'types changed, every preset does need re-saving',
  );

  // Only the type differs between the two edits, so the inventory reacting to
  // that difference is what proves the exclusion is keyed on the type.
  const serialized = deriveInventory(insertAfterTagOf(
    indexHtml,
    anchorInput.id,
    `<input type="${serializedType}" id="${PROBE_ID}" />`,
  ));
  assert.ok(
    Object.hasOwn(serialized.controls, PROBE_ID),
    `the same control declared type="${serializedType}" must be inventoried, `
      + 'which is what proves the exclusion above is the input type',
  );
});

test('a domain-owned control does not trip the guard wherever it sits', () => {
  // Found rather than named: an identified input in the sidebar, outside every
  // skip-marked subtree, that the inventory does not carry, and that *would* be
  // carried under a different identifier. Only an identifier-keyed filter can
  // produce that, which today is DOMAIN_OWNED_IDS.
  const excluded = currentMarkup.sidebar
    .querySelectorAll('input[id]')
    .filter(element => element.closest('[data-state-serializer-skip]') === null)
    .filter(element => !Object.hasOwn(currentInventory, element.id))
    .filter((element) => {
      const renamed = deriveInventory(
        indexHtml.replace(`id="${element.id}"`, `id="${PROBE_ID}"`),
      );
      return Object.hasOwn(renamed.controls, PROBE_ID);
    });

  assert.ok(
    excluded.length > 0,
    'the sidebar must hold at least one identifier-excluded input, or this '
      + 'mechanism is no longer exercised anywhere and the assertion below '
      + 'would be vacuous',
  );
  const domainOwned = excluded[0];

  // Moving it does not change what is serialized: the exclusion follows the
  // identifier, not the position. Rearranging a panel must not invalidate a
  // published preset.
  const relocated = deriveInventory(insertAfterTagOf(
    removeTagOf(indexHtml, domainOwned.id),
    anchorInput.id,
    tagTextOf(indexHtml, domainOwned.id),
  ));
  assert.ok(
    relocated.sidebar.querySelectorAll('input[id]').some(
      element => element.id === domainOwned.id,
    ),
    `#${domainOwned.id} must still be present after being relocated`,
  );
  assert.deepEqual(
    Object.keys(relocated.controls).sort(),
    currentInventoryKeys,
    `#${domainOwned.id} is restored by its own feature rather than by the `
      + 'generic contributor, so moving it must not invalidate a published '
      + 'preset',
  );
});

test('a control whose id was minted on the page never enters the inventory', () => {
  // A continuous legend rebuilds its range sliders with `createDomId` ids
  // (`minimum--1b`) on every render. A session that recorded one named a
  // control no other page has, and loading it was refused. Any minted id is
  // page-local by construction, so the serializer leaves such controls out;
  // a stable id beside it still enters.
  const mintedId = createDomId('minimum');
  const stableId = `${PROBE_ID}-stable`;
  const added = deriveInventory(insertAfterTagOf(
    indexHtml,
    anchorInput.id,
    `<input id="${mintedId}" type="range" min="0" max="1" step="0.1" value="0.5">`
      + `<input id="${stableId}" type="checkbox">`,
  ));
  assert.equal(Object.hasOwn(added.controls, mintedId), false);
  assert.equal(Object.hasOwn(added.controls, stableId), true);
  // An id made from a minted one (`<minted>-trigger`) is the page's own too.
  const derivedId = `${createDomId('maximum')}-input`;
  const derived = deriveInventory(insertAfterTagOf(
    indexHtml,
    anchorInput.id,
    `<input id="${derivedId}" type="checkbox">`,
  ));
  assert.equal(Object.hasOwn(derived.controls, derivedId), false);
});
