/**
 * @fileoverview Save (the Session's Save…): the history to a session file,
 * with what the file holds chosen, never total, or under a name in this
 * browser, where Open… lists it (`saved-states-dialog.js`).
 *
 * - **Save to:** a file, or this browser (`history.save`: the history with
 *   every history and branch, the current state or the steps, under the name
 *   typed, else the dataset's name and the time); the choices below Keep are
 *   the file's, so this browser shows none of them.
 * - **Keep:** the History (the histories and branches ticked; by default
 *   every history with its main branch and the branch it shows, archived
 *   ones not), the Current state (one
 *   step, "Shared state": no notes, conversations, agents or times), the
 *   Steps only (a replay plan for any dataset: no cells, no values), or the
 *   Starting view (a file only: what is shown now as the view the person's
 *   own catalog opens the dataset in, `session/published-default.js`). That
 *   one asks for nothing but the id the catalog lists the dataset under, and
 *   once saved the dialog stays and shows the entry to paste into the
 *   catalog's `datasets.json`.
 * - **Include:** notes and bookmarks (on), conversations (off; how many there
 *   are; with them go the pictures of their figures the page can give,
 *   `session/session-figures.js`: drawn while the dialog is open, so the
 *   summary says their count and size), Recently deleted (off).
 * - **Results** (analysis results and the values of computed results kept,
 *   or computed again on open), **Intermediates** (the values of what was
 *   computed on the way to a result, a neighbor graph: computed again when
 *   first needed, or kept; shown when the branches chosen hold one),
 *   **Your files** (the person's own library files the steps
 *   name, whole or left out; shown when there is one),
 *   **Times** (exact, dates, none) and **Dataset** (its name and where it
 *   opens, or its name only).
 *
 * The summary line counts what the file will hold, and What's inside lists
 * each kind of content with its count: the privacy statement made concrete.
 * Save file is `history.share` with these choices (the core writes the file).
 *
 * One save runs at a time, to either place. While it runs the summary line
 * says so, and that it waits when it waits for a change still loading (the
 * card beside the dialog names the changes, `app/actions/wait-cards.js`).
 * Closing the dialog, by its Cancel too, stops a save not written yet.
 *
 * It lists the histories there are, also when they become others while it is
 * open (`refresh`): a session still being put back brings its own, beside the
 * person's or in place of them. A file asked for meanwhile waits for that
 * session, and is then of the histories listed.
 *
 * @module ui/modules/state/share-dialog
 */

import { authorOf } from './model.js';
import { wireAppDialog } from '../../components/app-dialog.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { createFactList, createSegmented } from '../../components/controls.js';
import { createShape } from '../../components/shape.js';
import { PUSHED_METHOD, resultMethodOf } from '../../../compute/methods/index.js';
import { formatBytes, formatCountOf } from '../../../../utils/format-units.js';
import { analysisResultsNamed } from '../../../session/share-scope.js';
import { figurePicturesOf } from '../../../session/session-figures.js';
import { ownFilesOfStep, ownFilesOfValues, shapesOf } from '../../../session/own-files.js';
import { listLibraryFiles } from '../../../../data/kept/library-files.js';
import { isPortableDatasetId } from '../../../../data/anndata-cellucid-metadata.js';
import { cancel, isCancellation } from '../../../../utils/abort.js';
import { createPressHold } from '../../core/press-hold.js';
import { copyText } from '../../../utils/clipboard.js';
import { writeText } from '../../../utils/dom-utils.js';
import { STARTING_VIEW } from '../../../history/model.js';

/** The dialog's choices: where it saves, then the name the core reads, its label, its options (value, words), the first the default. */
const CHOICES = Object.freeze({
  where: { label: 'Save to', options: [['file', 'A file'], ['browser', 'This browser']] },
  content: { label: 'Keep', options: [['history', 'History'], ['state', 'Current state'], ['steps', 'Steps only'], [STARTING_VIEW, 'Starting view']] },
  results: { label: 'Results', options: [['include', 'Include'], ['recompute', 'Compute on open']] },
  intermediates: { label: 'Intermediates', options: [['recompute', 'Compute on open'], ['include', 'Include']] },
  library: { label: 'Your files', options: [['include', 'Include'], ['leave-out', 'Leave out']] },
  times: { label: 'Times', options: [['exact', 'Exact'], ['dates', 'Dates'], ['none', 'None']] },
  source: { label: 'Dataset', options: [['full', 'Name and where'], ['name', 'Name only']] },
});

/** What each choice of Keep holds, in one line of the dialog on a phone. */
const CONTENT_NOTES = Object.freeze({
  history: 'With every value: it opens as it is on this dataset.',
  state: 'Only what is shown now, without how you got there.',
  steps: 'No cells or values: a replay plan for any dataset.',
  [STARTING_VIEW]: 'What your own catalog opens this dataset on.',
});

/** The same of a save in this browser (`history.save`), which holds every history and branch. */
const BROWSER_NOTES = Object.freeze({
  ...CONTENT_NOTES,
  history: 'Every history and branch, as it is on this dataset.',
});

/**
 * @param {object} options
 * @param {HTMLDialogElement} options.dialog
 * @param {(type: string, params: object, how: {signal: AbortSignal}) => Promise<unknown>} options.act
 * @param {() => object|null} options.history - the history shown
 * @param {(view: object) => import('./history-source.js').HistoryView} options.viewOf
 * @param {() => boolean} options.everyCellOpen - whether every cell of the dataset is open
 * @param {(text: string, tone?: string) => void} options.notify
 * @param {(listener: (event: {kind: string, meta: {signal: AbortSignal|null}, labels?: string[]}) => void) => () => void} options.actionEvents -
 *   the dispatcher's events (`getActions().subscribe`): what the save under way waits for
 */
export function createShareDialog({ dialog, act, history, viewOf, everyCellOpen, notify, actionEvents }) {
  const doc = dialog.ownerDocument;
  /** The save under way, which closing the dialog stops. @type {AbortController|null} */
  let saving = null;
  /** Asks for the save under way again, of the histories listed then; null for one that names none. @type {(() => void)|null} */
  let askAgain = null;
  /** How many changes still loading that save waits for before it begins. */
  let waitingFor = 0;
  const app = wireAppDialog(dialog, { ofDataset: true, onClose: stopSaving });
  const controller = new AbortController();
  const { signal } = controller;
  // What it shows changes by itself too: a session put back, the person's own files listed late, a change that loads.
  const holdBranches = createPressHold(dialog, signal);
  const holdWriting = createPressHold(dialog, signal);
  const part = id => doc.getElementById(id);
  const branchesBox = part('history-share-branches');
  const include = part('history-share-include');
  const notes = part('history-share-notes');
  const chats = part('history-share-chats');
  const chatsRow = part('history-share-chats-row');
  const chatsLabel = part('history-share-chats-label');
  const intermediatesRow = part('history-share-intermediates-row');
  const libraryRow = part('history-share-library-row');
  const journal = part('history-share-journal');
  const note = part('history-share-content-note');
  const summary = part('history-share-summary');
  const inside = part('history-share-inside');
  const insideButton = part('history-share-inside-btn');
  const save = part('history-share-save');
  const cancelButton = part('history-share-cancel');
  const nameRow = part('history-share-name-row');
  const nameInput = part('history-share-name');
  const datasetRow = part('history-share-dataset-row');
  const datasetInput = part('history-share-dataset');
  const entryRow = part('history-share-entry-row');
  const entryText = part('history-share-entry');
  const entryCopy = part('history-share-entry-copy');
  const details = dialog.querySelector('.history-share-options-details');
  let histories = [];
  /** history id → Set of branch ids ticked, of every history listed since the dialog opened */
  let ticked = new Map();
  /**
   * The pictures the file would carry of the chosen conversations' figures:
   * the histories they are of (`key`), and once given, how many and their bytes.
   * @type {{key: string, controller: AbortController, pictures: number|null, bytes: number}|null}
   */
  let pictured = null;
  /** The person's own library files in this browser, by digest; null until they are listed. @type {Map<string, {name: string, size: number}>|null} */
  let ownFiles = null;

  /**
   * The starting view just saved, while its entry is shown; null again once a choice changes.
   * @type {{file: string, catalog_entry: {id: string, session: object}}|null}
   */
  let published = null;

  /** name → {root, setValue} of each choice's segmented control. */
  const choices = {};
  /** name → what the person chose; a choice they did not touch is not here. */
  let picked = {};
  for (const [name, { label, options }] of Object.entries(CHOICES)) {
    const control = createSegmented({
      label,
      options: options.map(([value, words]) => ({ value, label: words })),
      value: options[0][0],
      onChange: value => {
        picked[name] = value;
        published = null;
        write();
      },
    });
    dialog.querySelector(`[data-share-choice="${name}"]`).replaceChildren(control.root);
    choices[name] = control;
  }
  /**
   * What each choice is now. A kind of save has its own word on some: Steps
   * only holds no value, whatever was picked, and Current state leaves the
   * times out until they are picked; a Starting view is a file, so this
   * browser keeps the History instead. It is asked each time and never written
   * over what the person picked, so leaving that kind brings it back.
   */
  function choice(name) {
    const kind = picked.content === STARTING_VIEW && picked.where === 'browser' ? 'history' : picked.content ?? 'history';
    if (name === 'content') return kind;
    if (kind === 'steps' && (name === 'results' || name === 'intermediates')) return 'recompute';
    return picked[name] ?? (name === 'times' && kind === 'state' ? 'none' : CHOICES[name].options[0][0]);
  }

  /** Draw the history and branch boxes again, keeping focus on the box it was on. */
  function drawBranches() {
    const focused = branchesBox.contains(doc.activeElement) ? doc.activeElement.dataset.key : undefined;
    const nodes = [];
    for (const { view } of histories) {
      const box = doc.createElement('div');
      const head = doc.createElement('label');
      head.className = 'checkbox-inline';
      const all = doc.createElement('input');
      all.type = 'checkbox';
      all.dataset.key = view.id;
      const chosen = ticked.get(view.id) ?? new Set();
      const own = view.branches().filter(branch => !branch.archived || chosen.has(branch.id));
      all.checked = chosen.size > 0;
      all.indeterminate = chosen.size > 0 && chosen.size < own.length;
      all.addEventListener('change', () => {
        ticked.set(view.id, all.checked ? new Set([view.mainBranch, view.activeBranch]) : new Set());
        drawBranches();
        write();
      });
      head.append(all, ` ${view.name}${view.history.start?.kind === 'replay' ? ' (a replay)' : ''}`);
      const list = doc.createElement('div');
      list.className = 'history-share-branch-list';
      for (const branch of own) {
        const label = doc.createElement('label');
        label.className = 'checkbox-inline';
        const box2 = doc.createElement('input');
        box2.type = 'checkbox';
        box2.dataset.key = `${view.id} ${branch.id}`;
        box2.checked = chosen.has(branch.id);
        box2.addEventListener('change', () => {
          const set = new Set(ticked.get(view.id) ?? []);
          if (box2.checked) set.add(branch.id);
          else set.delete(branch.id);
          ticked.set(view.id, set);
          drawBranches();
          write();
        });
        label.append(box2, ` ${branch.name}`, ...(branch.id === view.mainBranch ? [' ', createShape('star', doc)] : []));
        list.append(label);
      }
      box.append(head, list);
      nodes.push(box);
    }
    branchesBox.replaceChildren(...nodes);
    if (focused !== undefined) [...branchesBox.querySelectorAll('input')].find(input => input.dataset.key === focused)?.focus({ preventScroll: true });
  }

  /**
   * The computed results a `computed` value mounts, each once by its id:
   * into `pushed` (an array a notebook pushed, which travels with its
   * values whatever is chosen), `finals` (one a person asked for: an
   * element of it is final) or `intermediates` (what was computed on the
   * way; by id, its method's id, in the order the values mount them).
   */
  function countComputed(hash, { finals, intermediates, pushed }) {
    const value = typeof hash === 'string' ? history()?.pool?.get(hash) : undefined;
    for (const result of value?.results ?? []) {
      if (result.method === PUSHED_METHOD.id) pushed.add(result.id);
      else if (result.elements.some(element => element.role === 'final')) finals.add(result.id);
      else if (!intermediates.has(result.id)) intermediates.set(result.id, result.method);
    }
  }

  /** The person's own library files among those named (`own-files.js`): each by its name, with its size. */
  function ownAmong(named) {
    return [...named].flatMap(([sha256, name]) => {
      const file = ownFiles?.get(sha256);
      return file === undefined ? [] : [{ name: name ?? file.name, size: file.size }];
    });
  }

  /** What the file would hold, counted from the records chosen. */
  function counts() {
    const content = choice('content');
    const library = new Map();
    const named = files => { for (const [sha256, name] of files) library.set(sha256, library.get(sha256) ?? name); };
    const valueOf = shapesOf(history()?.pool ?? { has: () => false });
    const out = {
      steps: 0, branches: 0, notes: 0, bookmarks: 0, chats: 0, figures: 0, agents: new Set(), people: new Set(), histories: 0,
    };
    const sets = { finals: new Set(), intermediates: new Map(), pushed: new Set() };
    const analyses = [];
    for (const { view } of histories) {
      const chosen = content === 'state' ? (view.id === histories[0].view.id ? new Set([view.activeBranch]) : new Set()) : ticked.get(view.id) ?? new Set();
      if (chosen.size === 0) continue;
      out.histories += 1;
      out.branches += chosen.size;
      out.chats += view.chatCount;
      out.figures += conversationsOf(view).reduce((sum, { transcript }) => sum + (transcript?.figures?.length ?? 0), 0);
      const seen = new Set();
      for (const id of chosen) {
        for (const step of [...pathSteps(view, view.branch(id)?.tip)]) {
          if (seen.has(step.id)) continue;
          seen.add(step.id);
          if (step.parent !== null) out.steps += 1;
          if (content !== 'state') {
            analyses.push(step.after?.analysis);
            countComputed(step.after?.computed, sets);
            named(ownFilesOfStep(step, content === 'steps' ? () => undefined : valueOf));
          }
          out.notes += step.notes?.length ?? 0;
          if (step.bookmark) out.bookmarks += 1;
          if (step.by?.origin === 'agent') out.agents.add(authorOf(step.by, null).badge);
          if (step.by?.person) out.people.add(step.by.person);
        }
      }
    }
    // A state holds what is shown now, and nothing of how it came to be.
    if (content === 'state') {
      const shownNow = history()?.shownHashes?.();
      analyses.push(shownNow?.analysis);
      countComputed(shownNow?.computed, sets);
      named(ownFilesOfValues(shownNow, valueOf));
    }
    const of = set => (content === 'steps' ? 0 : set.size);
    // The intermediates are named by their methods' titles, each once: what is computed again when first needed.
    const made = content === 'steps' ? [] : [...new Set([...sets.intermediates.values()].map(method => resultMethodOf(method).title))];
    const computed = { results: of(analysisResultsNamed(analyses, valueOf)), computed: of(sets.finals), intermediates: of(sets.intermediates), intermediateMethods: made, pushed: of(sets.pushed), library: ownAmong(library) };
    if (content === 'state') {
      return { ...out, ...computed, steps: 1, branches: 1, histories: 1, notes: 0, bookmarks: 0, chats: 0, figures: 0, agents: new Set(), people: new Set() };
    }
    return { ...out, ...computed };
  }

  /** A history's conversations, as a file holds them. */
  function conversationsOf(view) {
    return (history()?.chatsOf?.(view.id) ?? []).map(([conversation, transcript]) => ({ history: view.id, conversation, transcript }));
  }

  /**
   * Ask for the pictures the file would carry of the chosen conversations'
   * figures (the same the share writes), once for each choice of histories,
   * and say their size when given.
   */
  function preparePictures(n) {
    const chosen = choice('content') === 'state' || !chats.checked || n.figures === 0 ? []
      : histories.filter(({ view }) => (ticked.get(view.id)?.size ?? 0) > 0).map(({ view }) => view);
    const key = chosen.map(view => view.id).join(' ');
    if (pictured?.key === key) return;
    pictured?.controller.abort();
    pictured = null;
    if (chosen.length === 0) return;
    const asked = { key, controller: new AbortController(), pictures: null, bytes: 0 };
    pictured = asked;
    figurePicturesOf(chosen.flatMap(conversationsOf), { signal: asked.controller.signal }).then(pictures => {
      if (pictured !== asked) return;
      asked.pictures = pictures.length;
      asked.bytes = pictures.reduce((sum, picture) => sum + picture.bytes.byteLength, 0);
      write();
    }, error => {
      if (!isCancellation(error)) console.warn('[share] the figures\' pictures could not be drawn', error);
    });
  }

  /** The figures the file holds, and once known the size of the pictures it carries of them (null: none to say). */
  function figuresWords(n) {
    if (choice('content') === 'state' || !chats.checked || n.figures === 0) return null;
    const size = pictured?.pictures ? `, ${formatBytes(pictured.bytes)}` : '';
    return `${formatCountOf(n.figures, 'figure')}${size}`;
  }

  function* pathSteps(view, tipId) {
    for (let at = view.step(tipId); at !== undefined; at = at.parent === null ? undefined : view.step(at.parent)) yield at;
  }

  /** Show what is chosen and what the file would hold, rows that come and go with it included: never under a press in the dialog. */
  function write() {
    holdWriting(writeNow);
  }

  function writeNow() {
    const content = choice('content');
    const state = content === 'state';
    const steps = content === 'steps';
    const here = choice('where') === 'browser';
    const view = content === STARTING_VIEW;
    note.textContent = (here ? BROWSER_NOTES : CONTENT_NOTES)[content];
    nameRow.hidden = !here;
    datasetRow.hidden = !view;
    details.hidden = here || view;
    insideButton.hidden = here || view;
    if (here || view) showInside(false);
    writeText(save, here ? 'Save' : 'Save file');
    include.hidden = state || here || view;
    choices.content.root.querySelector(`[data-value="${STARTING_VIEW}"]`).disabled = here;
    entryRow.hidden = published === null;
    writeText(cancelButton, published === null ? 'Cancel' : 'Close');
    for (const input of [notes, chats, journal]) {
      setControlAvailability(input, state ? 'Current state holds what is shown now, without its steps; choose History to include them' : null);
    }
    for (const name of ['results', 'intermediates']) {
      for (const button of choices[name].root.querySelectorAll('.segmented-btn')) button.disabled = steps;
    }
    for (const [name, control] of Object.entries(choices)) control.setValue(choice(name));
    if (view) {
      writeStartingView();
      return;
    }
    const n = counts();
    preparePictures(n);
    // Asked only where there is one to carry: a neighbor graph, or another array computed on the way to a result.
    intermediatesRow.hidden = n.intermediates === 0;
    libraryRow.hidden = n.library.length === 0;
    chatsRow.hidden = n.chats === 0 && !state;
    writeText(chatsLabel, n.chats === 0 ? 'Conversations' : `Conversations (${n.chats})`);
    if (!inside.hidden) writeInside(n);
    if (saving !== null) {
      writeSaving();
      return;
    }
    const nothing = !here && !state && n.branches === 0;
    save.disabled = nothing;
    summary.textContent = here ? 'Open… lists it with every history this browser keeps.'
      : nothing ? 'Choose a branch to save.'
      : [formatCountOf(n.steps, 'step'), formatCountOf(n.branches, 'branch', 'branches'),
        n.results + n.computed > 0 && choice('results') === 'include' ? formatCountOf(n.results + n.computed, 'result') : null,
        n.intermediates > 0 && choice('intermediates') === 'include' ? formatCountOf(n.intermediates, 'intermediate') : null,
        n.pushed > 0 ? formatCountOf(n.pushed, 'pushed array') : null,
        n.library.length > 0 && choice('library') === 'include' ? formatCountOf(n.library.length, 'file of yours', 'files of yours') : null,
        figuresWords(n),
        n.histories > 1 ? formatCountOf(n.histories, 'history', 'histories') : null].filter(Boolean).join(' · ');
    summary.dataset.tone = nothing ? 'warning' : 'muted';
  }

  /** The summary line, Save and the entry of a starting view, before it is saved and after. */
  function writeStartingView() {
    if (saving !== null) {
      writeSaving();
      return;
    }
    const missing = !everyCellOpen() ? 'It needs every cell open: set Cells to open to 100%.'
      : isPortableDatasetId(datasetInput.value.trim()) ? null
      : datasetInput.value.trim() === '' ? 'Write the id datasets.json lists it under.'
      : 'An id has letters, digits, ".", "_" or "-" only.';
    save.disabled = missing !== null;
    summary.dataset.tone = missing === null ? 'muted' : 'warning';
    summary.textContent = missing
      ?? (published === null ? 'Without steps, panels or theme.' : 'The file goes beside datasets.json, this in its entry:');
    if (published !== null) entryText.value = `"session": ${JSON.stringify(published.catalog_entry.session, null, 2)}`;
  }

  /** The summary line and Save while a save runs. */
  function writeSaving() {
    save.disabled = true;
    summary.textContent = waitingFor === 0 ? 'Saving…' : `Waiting for ${formatCountOf(waitingFor, 'change')} still loading, then it saves.`;
    summary.dataset.tone = 'muted';
  }

  /** The conversations a file holds, with their figures: how many go as pictures (and their size), the rest as their recipes. */
  function conversationWords(n) {
    if (n.figures === 0) return String(n.chats);
    const words = `${n.chats}, with ${formatCountOf(n.figures, 'figure')}`;
    if (pictured?.pictures == null) return words;
    const recipes = n.figures - pictured.pictures;
    const pictures = `${formatCountOf(pictured.pictures, 'picture')} (${formatBytes(pictured.bytes)})`;
    return `${words}: ${pictures}${recipes > 0 ? `, ${formatCountOf(recipes, 'recipe')}` : ''}`;
  }

  function writeInside(n = counts()) {
    const content = choice('content');
    const yes = (on, what) => (on ? what : 'Not included');
    const rows = [
      ['Steps', content === 'steps' ? `${n.steps}, without cells or values` : String(n.steps)],
      ['Branches', String(n.branches)],
      ['Cell sets and values', content === 'steps' ? 'Not included' : 'The cells of every filter, label and highlight'],
      ['Analysis results', content === 'steps' || choice('results') === 'recompute' ? 'Computed again on open' : String(n.results)],
      ['Computed results', n.computed === 0 ? 'None' : choice('results') === 'recompute' ? `${n.computed}, computed again when first needed` : `${n.computed}, with their values`],
      ['Intermediates', n.intermediates === 0 ? 'None' : `${n.intermediates} (${n.intermediateMethods.join(', ')}), ${choice('intermediates') === 'recompute' ? 'computed again when first needed' : 'with their values'}`],
      ['Pushed embeddings and graphs', n.pushed === 0 ? 'None' : `${n.pushed}, with their values`],
      ['Your gene-set files', n.library.length === 0 ? 'None'
        : `${n.library.map(({ name, size }) => `${name} (${formatBytes(size)})`).join(', ')}${choice('library') === 'include' ? '' : ': left out, named only'}`],
      ['Notes and bookmarks', content === 'state' ? 'Not included' : yes(notes.checked, `${formatCountOf(n.notes, 'note')}, ${formatCountOf(n.bookmarks, 'bookmark')}`)],
      ['Conversations', content === 'state' ? 'Not included' : yes(chats.checked, conversationWords(n))],
      ['Agents and models', content === 'state' || n.agents.size === 0 ? 'None' : [...n.agents].join(', ')],
      ['Names of people', n.people.size === 0 ? 'None' : [...n.people].join(', ')],
      ['Recently deleted', content === 'state' ? 'Not included' : yes(journal.checked, 'Included')],
      ['Times', { exact: 'Exact', dates: 'Dates only', none: 'None' }[choice('times')]],
      ['The dataset', choice('source') === 'full' ? 'Its name, its citation if it has one, and where it opens (file name, link or server)' : 'Its name only'],
    ];
    inside.replaceChildren(createFactList(rows.map(([label, value]) => ({ label, value })), doc));
  }

  /** Show or hide What's inside, its button saying which. */
  function showInside(shown) {
    inside.hidden = !shown;
    insideButton.setAttribute('aria-expanded', String(shown));
  }

  for (const input of [notes, chats, journal]) input.addEventListener('change', write, { signal });
  insideButton.addEventListener('click', () => {
    showInside(inside.hidden);
    if (!inside.hidden) writeInside();
  }, { signal });

  /**
   * Save as `type` with `params`, unless a save runs already. Once it is kept
   * the dialog closes and `keptWords` says it. A failure was told once by the
   * panel (no outcome), and a file not written (the person closed the save
   * picker) names none: the dialog then stays, with the choices made.
   *
   * @param {'history.save'|'history.share'} type
   * @param {object} params
   * @param {(outcome: any) => string|null} keptWords - null when the outcome names nothing kept, or
   *   when the dialog itself says it and stays
   * @param {(() => void)|null} [again] - asks for it again, when `params` name histories
   */
  async function saveAs(type, params, keptWords, again = null) {
    if (saving !== null) return;
    const own = new AbortController();
    saving = own;
    askAgain = again;
    waitingFor = 0;
    writeSaving();
    let said = null;
    try {
      said = keptWords(await act(type, params, { signal: own.signal }));
    } finally {
      // Closed meanwhile, the dialog is no longer this save's: it may be open again for another.
      if (saving === own) {
        saving = null;
        if (said === null) write();
        else app.close();
      }
    }
    if (said !== null) notify(said, 'success');
  }

  /** The dialog closed: a save not written yet ends. */
  function stopSaving() {
    if (saving === null) return;
    const own = saving;
    saving = null;
    cancel(own, 'user', 'The Save dialog was closed.');
    write();
  }

  const stopActionEvents = actionEvents(event => {
    if (event.kind !== 'waiting' && event.kind !== 'waited') return;
    if (saving === null || event.meta.signal !== saving.signal) return;
    waitingFor = event.kind === 'waiting' ? event.labels.length : 0;
    write();
  });

  /** Under the name typed (else the dataset's name and the time) in this browser. */
  function saveHere() {
    const name = nameInput.value.trim();
    return saveAs('history.save', { content: choice('content'), ...(name === '' ? {} : { name }) },
      outcome => (typeof outcome?.name === 'string' ? `Saved ${outcome.name} in this browser.` : null));
  }
  /** The starting view of the dataset, under the id typed: the dialog stays, with the entry to paste. */
  function saveStartingView() {
    if (save.disabled) return undefined;
    published = null;
    return saveAs('history.share', { content: STARTING_VIEW, dataset_id: datasetInput.value.trim() }, outcome => {
      if (dialog.open && outcome?.catalog_entry !== undefined) published = outcome;
      return null;
    });
  }

  for (const [input, saveIt] of /** @type {const} */ ([[nameInput, saveHere], [datasetInput, saveStartingView]])) {
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      void saveIt();
    }, { signal });
  }
  datasetInput.addEventListener('input', () => {
    published = null;
    write();
  }, { signal });
  entryText.addEventListener('focus', () => entryText.select(), { signal });
  entryCopy.addEventListener('click', () => void copyText(entryText.value, { what: 'the entry', button: entryCopy }), { signal });

  save.addEventListener('click', async () => {
    if (choice('where') === 'browser') {
      await saveHere();
      return;
    }
    const content = choice('content');
    if (content === STARTING_VIEW) {
      await saveStartingView();
      return;
    }
    const params = {
      content,
      results: choice('results'),
      intermediates: choice('intermediates'),
      library: choice('library'),
      times: choice('times'),
      source: choice('source'),
    };
    if (content !== 'state') {
      params.include = included();
      params.notes = notes.checked;
      params.chats = chats.checked;
      params.journal = journal.checked;
    }
    await saveFile(params);
  }, { signal });

  /** The histories ticked, each with its branches. */
  function included() {
    return histories.filter(({ view }) => (ticked.get(view.id)?.size ?? 0) > 0)
      .map(({ view }) => ({ history: view.id, branches: [...ticked.get(view.id)] }));
  }

  /** A file of `params`; asked for again (`refresh`), of the histories ticked then. */
  function saveFile(params) {
    return saveAs('history.share', params,
      outcome => (typeof outcome?.file === 'string' && outcome.file.length > 0 ? `Saved ${outcome.file}.` : null),
      params.include === undefined ? null : () => {
        const include = included();
        if (include.length > 0) void saveFile({ ...params, include });
      });
  }

  /** The histories there are now, the one shown first. */
  function historiesNow() {
    const current = history();
    const { active } = current;
    return [active, ...(current.histories?.() ?? []).filter(each => each.id !== active.id && (each.removed ?? null) === null)];
  }

  /** List `now`, each history with its main branch and the branch it shows ticked, but for one listed before, which keeps its ticks. */
  function list(now) {
    histories = now.map((each, at) => ({ view: viewOf(at === 0 ? history() : { active: each }) }));
    for (const { view } of histories) if (!ticked.has(view.id)) ticked.set(view.id, new Set([view.mainBranch, view.activeBranch]));
  }

  return {
    /** @param {HTMLElement|null} [opener] */
    open(opener = null) {
      const current = history();
      if (current?.active == null) return;
      ticked = new Map();
      list(historiesNow());
      picked = {};
      // The pictures are of the history as it is now: asked again.
      pictured?.controller.abort();
      pictured = null;
      nameInput.value = '';
      published = null;
      // The id the dataset states, or its catalog's: a link's or a file's own key is no id a catalog can list.
      const id = current.active.dataset?.id ?? '';
      datasetInput.value = isPortableDatasetId(id) ? id : '';
      notes.checked = true;
      chats.checked = false;
      journal.checked = false;
      showInside(false);
      drawBranches();
      write();
      // The files it can carry are those in this browser now, listed also where its storage answers late.
      ownFiles = null;
      const listed = files => {
        ownFiles = new Map(files.filter(file => file.own !== null).map(file => [file.sha256, { name: file.own, size: file.size }]));
        if (dialog.open) write();
      };
      void listLibraryFiles(globalThis, listed).then(({ files }) => listed(files));
      app.open(opener);
    },
    /**
     * The history changed: when its histories are others than those listed, or
     * another is shown, they are listed again. A file under way that names the
     * ones before is asked for again, since a save holds the history shown.
     */
    refresh() {
      if (!dialog.open || history()?.active == null) return;
      const now = historiesNow();
      if (now.length === histories.length && now.every(({ id }, at) => id === histories[at].view.id)) return;
      list(now);
      holdBranches(drawBranches);
      const [stale, again] = [saving, askAgain];
      if (stale === null || again === null) {
        write();
        return;
      }
      saving = null;
      cancel(stale, 'user', 'The histories it names are others now.');
      write();
      again();
    },
    close: () => app.close(),
    destroy() {
      stopActionEvents();
      pictured?.controller.abort();
      controller.abort();
      app.destroy();
    },
  };
}
