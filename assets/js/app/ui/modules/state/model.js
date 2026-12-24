/**
 * @fileoverview What the State panel says of a history, as plain data: how
 * long ago, who acted (with the agent's model), a flagged step's flag, a
 * graph row's words and accessible name, the status line, and the plan of a
 * guided tour. Pure (importable in Node); the panel's modules draw from it.
 * The rows themselves are `graph-layout.js`'s.
 *
 * Steps are history records (`app/history/model.js`): who took one is its
 * `by` (`{origin, agent, model, host, person, turn}`).
 *
 * @module ui/modules/state/model
 */

import { OUTSIDE_CHANGE_TYPE } from '../../../history/model.js';
import { originOf } from '../../../history/exports/step-text.js';
import { formatAgo, formatCount, formatCountOf, formatStepTime } from '../../../../utils/format-units.js';
import { idNumber, stepInWords } from '../../../history/model.js';
import { upperFirst } from '../../../../utils/text-case.js';

/**
 * What a saved state is, in the words every list of them uses (Open…,
 * Stored, My datasets): a save by its name, an autosave by its latest step.
 * An autosave is named by its latest step, never "History kept in this
 * browser" or "Autosave" alike, which would make eight of them read the same.
 *
 * @param {{kind: 'autosave'|'named', name: string|null, lastStep?: string|null}} entry
 * @returns {string}
 */
export function savedStateWords(entry) {
  if (entry.kind === 'named') return `"${entry.name}"`;
  return entry.lastStep != null ? `Autosave at “${entry.lastStep}”` : 'Autosave';
}

/**
 * An agent's model as people say it: a Claude id by its line and version
 * (`claude-<line>-<major>-<minor>`, a date after it left out → "Sonnet 4.6");
 * any other model as it is named.
 * @param {string|null} model
 */
export function modelName(model) {
  if (typeof model !== 'string' || model.length === 0) return null;
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/i.exec(model);
  if (claude !== null) {
    const family = upperFirst(claude[1]);
    return `${family} ${claude[2]}${claude[3] === undefined ? '' : `.${claude[3]}`}`;
  }
  return model;
}

/**
 * Who acted (a step's, a turn's, a note's `by`): a key for its look, a
 * short name, the badge a row shows (null for the person and the opening,
 * whose rows need none), and the phrase a screen reader hears.
 *
 * @param {{origin: string, agent?: string|null, model?: string|null, host?: string|null, person?: string|null}|null} by
 * @param {string|null} [type] - the step's action (an outside change has no known author)
 * @returns {{key: string, name: string, badge: string|null, phrase: string|null}}
 */
export function authorOf(by, type = null) {
  const origin = originOf({ type, origin: by?.origin ?? 'startup', agent: by?.agent ?? null, host: by?.host ?? null });
  if (by?.origin === 'outside') return { key: 'outside', name: 'Not recorded', badge: 'Not recorded', phrase: 'changed outside the history' };
  const model = by?.origin === 'agent' ? modelName(by.model ?? null) : null;
  const name = origin.key === 'person' ? (by?.person ?? 'You') : origin.name;
  const full = model === null ? name : `${name} (${model})`;
  const badgeless = origin.key === 'person' || origin.key === 'start';
  return {
    key: origin.key,
    name,
    badge: badgeless ? null : model === null ? name : `${name} · ${model}`,
    phrase: badgeless ? null : `by ${full}`,
  };
}

/**
 * What a flagged step's flag says, or null: a step a replay could not apply
 * here (kept with no change) did not match; any other flagged step no longer
 * applies (a step it needed was deleted).
 *
 * @param {{status: string, by?: {origin: string}, touches?: string[], reason?: string|null}} step
 * @returns {{text: string, phrase: string}|null} `phrase`: what a screen reader hears after the step
 */
export function flagOf(step) {
  if (step.status !== 'unapplicable') return null;
  const unmatched = step.by?.origin === 'replay' && (step.touches ?? []).length === 0;
  const phrase = unmatched ? 'did not match here' : 'no longer applies';
  const reason = step.reason ?? (unmatched ? 'It could not be applied on this dataset.' : 'It could not be applied again.');
  return { text: `${unmatched ? 'Did not match here' : 'No longer applies'}: ${reason}`, phrase };
}

/** The distinct changes a folded run names before it counts the rest. */
const RUN_CHANGES_SHOWN = 2;

/**
 * What a folded run's steps did, as their own rows say it ("Hid T cells ·
 * Showed B cells"; "Moved the camera ×6"): the same change once with how
 * many times, and past the first few, how many more steps. Its details and
 * its accessible name say it whole.
 */
export function runChanges(row) {
  const shown = row.changes.slice(0, RUN_CHANGES_SHOWN);
  const more = row.changes.slice(RUN_CHANGES_SHOWN).reduce((sum, { count }) => sum + count, 0);
  const parts = shown.map(({ label, count }) => (count === 1 ? label : `${label} ×${count}`));
  if (more > 0) parts.push(`${formatCountOf(more, 'more step')}`);
  return parts.join(' · ');
}

/**
 * A folded run's row label, one line of the history's narrowest row like
 * every step's: one change by its label ("Moved the camera ×6"), several
 * counted by what they are ("3 display steps": camera, view or layout,
 * `runChanges` in its details); a filtered run counts its steps.
 */
export function runLabel(row) {
  if (row.filtered) return `${formatCountOf(row.count, 'step')} hidden`;
  if (row.changes.length === 1) return runChanges(row);
  return formatCountOf(row.count, 'display step');
}

/** The mark a row draws at its lane (decorative; its name carries the meaning): a name of `shared.js` `ROW_MARKS`. */
export function rowMark(row) {
  switch (row.kind) {
    case 'fork': return 'fork';
    case 'turn': return 'turn';
    case 'group': return 'group';
    case 'run': return 'run';
    case 'paused': return 'paused';
    default:
      // The changes kept from a pause (one step) are not the paused marker.
      if (row.step.kind === 'squashed') return row.step.squashed?.cause === 'paused' ? 'kept' : 'squashed';
      return row.position === 'head' ? 'head' : row.position === 'undone' ? 'undone' : 'step';
  }
}

/**
 * The words of a graph row: its label, what follows it (a step's views, a
 * count), its accessible name ("Step 12 of Main, Hid alpha of cell_type in
 * View 2, by Claude (Sonnet 4.6), 3 minutes ago, has a note, branch
 * “Without alpha” starts here": a step by its sentence) and its hover hint.
 * A row's line is its label's: when it was is said in its name, its hint
 * and its details, never beside the label; what a step was for is said by
 * the group its chain makes, its sentence and its details.
 *
 * @param {import('./graph-layout.js').GraphRow} row
 * @param {{view: import('./history-source.js').HistoryView, now: number}} context
 * @returns {{label: string, meta: string, badge: string|null, name: string, hint: string}}
 */
export function describeRow(row, { view, now }) {
  const branchName = id => view.branch(id)?.name ?? id;
  switch (row.kind) {
    case 'step': {
      const step = row.step;
      const author = authorOf(step.by, step.type);
      const ago = formatAgo(step.at, now);
      const facts = [];
      if (step.bookmark) facts.push(`bookmarked “${step.bookmark}”`);
      if ((step.notes?.length ?? 0) > 0) facts.push(step.notes.length === 1 ? 'has a note' : `has ${formatCountOf(step.notes.length, 'note')}`);
      const flag = flagOf(step);
      if (flag !== null) facts.push(flag.phrase);
      if (row.stale !== null) facts.push('stale');
      if (row.off) facts.push('not recorded now');
      const starts = view.branchesFrom(step.id).filter(branch => !branch.archived && branch.id !== step.branch);
      for (const branch of starts) facts.push(`branch “${branch.name}” starts here`);
      const where = row.position === 'head' ? 'shown' : row.position === 'undone' ? 'undone' : null;
      const number = step.parent === null ? 'The opening' : `Step ${idNumber(step.id)} of ${branchName(step.branch)}`;
      // Its name says it in full (its sentence: the views it changed, what it was for); its row, by its label.
      const name = [number, step.sentence ?? step.label, author.phrase, ago.long, where, ...facts].filter(Boolean).join(', ');
      // Inside a turn, the turn's row names who acted: its steps need not repeat it.
      const inTurn = row.parent?.startsWith('t:') === true;
      // The views it changed of several, after its label as a count is: one by its name, more counted (the hint names them).
      const views = step.views ?? [];
      return {
        label: step.label,
        meta: views.length === 0 ? '' : views.length === 1 ? views[0] : formatCountOf(views.length, 'view'),
        badge: inTurn ? null : author.badge,
        name,
        hint: [formatStepTime(step.at, now), views.length === 0 ? null : `in ${views.join(', ')}`, author.phrase].filter(Boolean).join(' · '),
      };
    }
    case 'fork': {
      const branch = row.branch;
      const ago = formatAgo(row.last, now);
      const count = formatCountOf(row.count, 'step');
      const flags = [branch.id === view.mainBranch ? 'main' : null, branch.locked ? 'locked' : null].filter(Boolean);
      const what = row.continues ? `the rest of branch “${branch.name}”` : `branch “${branch.name}”`;
      const name = [`${upperFirst(what)}, ${count}, last change ${ago.long}`, ...flags,
        row.forksInside > 0 ? `${formatCountOf(row.forksInside, 'branch', 'branches')} start from it` : null,
        row.expanded ? null : 'collapsed'].filter(Boolean).join(', ');
      return { label: branch.name, meta: count, badge: null, name, hint: `From ${stepInWords(view.step(row.base))} · last change ${formatStepTime(row.last, now)}` };
    }
    case 'turn': {
      const author = authorOf(row.by, null);
      const count = formatCountOf(row.count, 'step');
      const summary = row.turn?.notes?.[0]?.text ?? null;
      const label = author.badge ?? author.name;
      // The head inside the turn, by its place among the turn's steps, as a group says it ("at 2 of 3").
      const at = row.headAt === null ? null : `at ${formatCount(row.headAt.index)} of ${formatCount(row.headAt.count)}`;
      const name = [`${author.name}'s turn${row.turn?.label ? ` “${row.turn.label}”` : ''}`, count, at, summary === null ? null : 'has a summary',
        row.position === 'undone' ? 'undone' : null].filter(Boolean).join(', ');
      return { label, meta: at ?? count, badge: null, name, hint: summary ?? row.turn?.label ?? '' };
    }
    case 'group': {
      const count = formatCountOf(row.count, 'step');
      const span = row.first === null ? '' : `${formatStepTime(row.first, now)}–${formatStepTime(row.last, now)}`;
      // The head inside the group, by its place among the group's steps ("QC · at 4 of 7").
      const at = row.headAt === null ? null : `at ${formatCount(row.headAt.index)} of ${formatCount(row.headAt.count)}`;
      const starts = `${formatCountOf(row.forksInside, 'branch', 'branches')} ${row.forksInside === 1 ? 'starts' : 'start'} inside`;
      const name = [`Group “${row.group.name}”`, count, at, row.forksInside > 0 ? starts : null, row.expanded ? null : 'collapsed'].filter(Boolean).join(', ');
      return {
        label: row.group.name,
        meta: [at ?? count, row.forksInside > 0 ? formatCountOf(row.forksInside, 'branch', 'branches') : null].filter(Boolean).join(' · '),
        badge: null,
        name,
        hint: [span, row.forksInside > 0 ? starts : null].filter(Boolean).join(' · '),
      };
    }
    case 'run': {
      const label = runLabel(row);
      // The head inside the run, by its place among the run's steps, as a group says it ("at 3 of 3").
      const at = row.headAt === null ? null : `at ${formatCount(row.headAt.index)} of ${formatCount(row.headAt.count)}`;
      // A run of a part whose recording is off says so after its label, as a count is.
      const off = row.off && !row.filtered ? 'not recorded now' : null;
      const said = row.filtered ? label : `${runChanges(row)}, ${formatCountOf(row.count, 'display step')}`;
      const name = [said, off, at, row.expanded ? null : 'collapsed'].filter(Boolean).join(', ');
      const span = row.first === null ? null : `${formatStepTime(row.first, now)}–${formatStepTime(row.last, now)}`;
      return { label, meta: [at, off].filter(Boolean).join(' · '), badge: null, name, hint: [span, 'Folded for reading; undo still goes step by step.'].filter(Boolean).join(' · ') };
    }
    case 'paused': {
      const since = row.since === null ? '' : ` since ${formatStepTime(row.since, now)}`;
      return { label: 'Paused', meta: '', badge: null, name: `Recording paused${since}: changes apply but are not steps`, hint: '' };
    }
    default:
      throw Object.assign(new RangeError(`There is no graph row kind "${row.kind}"`), { code: 'graph-row-kind' });
  }
}

/**
 * The status line's words after the recording switch and the branch picker:
 * "14 steps" and "2 stale" (its own button, after a warning mark), "14 steps · 5 undone", "8 of 214 steps" while a
 * search folds the rest, "since 10:42" while paused. Steps are counted
 * without the opening, as everywhere in the panel.
 *
 * @param {{steps: number, undone: number, matches: number|null, stale: number, recording: boolean,
 *   pausedAt: number|null, now: number}} facts - `steps`: on the branch shown; `undone`: after the step shown
 */
export function statusWords({ steps, undone, matches, stale, recording, pausedAt, now }) {
  if (!recording) return { text: `since ${formatStepTime(pausedAt, now)}`, stale: null };
  let text;
  if (matches !== null) text = `${formatCount(matches)} of ${formatCountOf(steps, 'step')}`;
  else if (steps === 0) text = 'No steps yet';
  else if (undone === 0) text = formatCountOf(steps, 'step');
  else text = `${formatCountOf(steps, 'step')} · ${formatCount(undone)} undone`;
  return { text, stale: stale > 0 ? `${formatCount(stale)} stale` : null };
}

/** Whether a step only moved a camera (a tour flies to it). */
export function isCameraStep(step) {
  return step.kind === 'action' && step.type !== OUTSIDE_CHANGE_TYPE && step.status !== 'unapplicable'
    && (step.touches ?? []).length > 0 && step.touches.every(id => id === 'camera');
}

/** Reading a word silently: 238 words a minute (Brysbaert 2019, https://doi.org/10.1016/j.jml.2019.104047). */
const READING_MS_PER_WORD = 60_000 / 238;

/** How long a text takes to read: by its words, an ideograph taking about as long as a word. */
function readingMs(text) {
  return (text.match(/\p{Ideographic}|[^\s\p{Ideographic}]+/gu)?.length ?? 0) * READING_MS_PER_WORD;
}

/**
 * The plan of a guided tour over the steps shown: the opening, then each
 * step with its caption (its first note, in Markdown, as a second line) and
 * how long it is held (`holdMs`, and the time its note takes to read), and
 * the group it opens as a chapter title. A camera step flies to its
 * view first (`flyMs`); under reduced motion nothing flies, every step is
 * shown at once and held.
 *
 * @param {object[]} steps - The steps shown, first first
 * @param {{holdMs?: number, flyMs?: number, reducedMotion?: boolean, groupName?: (id: string) => string|null}} [options]
 * @returns {Array<{stepId: string, number: number, caption: string, note: string|null, chapter: string|null,
 *   by: string|null, fly: boolean, flyMs: number, holdMs: number}>}
 */
export function tourPlan(steps, { holdMs = 2600, flyMs = 1600, reducedMotion = false, groupName = () => null } = {}) {
  if (!Number.isFinite(holdMs) || holdMs < 0 || !Number.isFinite(flyMs) || flyMs < 0) {
    throw Object.assign(new RangeError('A tour holds and flies for a number of milliseconds'), { code: 'tour-time' });
  }
  return steps.map((step, index) => {
    const author = authorOf(step.by, step.type);
    const fly = !reducedMotion && index > 0 && isCameraStep(step);
    const caption = step.status === 'unapplicable' ? `${step.label} (no longer applies)` : step.label;
    const group = step.group ?? null;
    const opens = group !== null && (index === 0 || steps[index - 1].group !== group);
    const note = step.notes?.[0]?.text ?? null;
    return {
      stepId: step.id,
      number: index,
      caption,
      note,
      chapter: opens ? groupName(group) : null,
      by: author.badge === null || author.key === 'outside' ? null : author.badge,
      fly,
      flyMs: fly ? flyMs : 0,
      holdMs: holdMs + (note === null ? 0 : readingMs(note)),
    };
  });
}
