/**
 * @fileoverview A history as a methods paragraph: the history's abstract, the
 * software and its version, the dataset with its size, its citation and the
 * cells opened, and the steps of one branch that changed the data or what
 * was computed, in order, with who took each when it was not the person.
 * Pure (importable in Node). Python (`cellucid.history.methods_paragraph`)
 * and R (`.history_methods_paragraph`) write the same text, pinned by the
 * golden history's `expected.methods`.
 *
 * Written the way a methods section is: past tense, factual, no step left
 * unaccounted for.
 * - The history's first note (its abstract) opens it, as a paragraph of its own.
 * - Steps that only show the data are counted, not listed: an action says so
 *   of itself (its `effect` in the catalog is `view` or `layout`: the camera,
 *   colors, an analysis opened, a kept view), and a change made outside an
 *   action, or a squashed step, is one when it touched only what presents the
 *   data.
 * - A run of steps that left everything it changed as it found it (a category
 *   hidden and shown again) is left out, and of two in a row that set the
 *   same thing the later one stands for both: they are counted too
 *   (`whatCameOf`).
 * - A step whose result names what to cite (a computation: its method's
 *   paper, `citationOf`) is followed by it in square brackets.
 * - A step that no longer applies is counted and left out.
 * - A change made outside an action is listed as what it was ("filters
 *   changed outside the recorded steps").
 * - A squashed step is listed as what it stands for, with the parts of the
 *   state it changed ("changes made with recording paused (colors,
 *   filters)", "3 steps merged into one (highlights)", "a fresh start from
 *   …", "a shared state, …"), and a sentence says that only its resulting
 *   state was kept.
 * - Groups are sections. When a listed step is in a group, the first
 *   paragraph holds the software, the dataset, "The 7 steps applied are
 *   listed below, in order." and the counts; then each run of listed steps
 *   follows under its heading on a line of its own: its group's name, or
 *   "Before <group>" / "After <group>" for steps in no group
 *   (`runHeadings`). Steps are numbered through the whole text.
 *
 * @module app/history/exports/methods
 */

import {
  actorsOf, branchPath, citationOf, groupRuns, originOf, originPhrase, runHeadings, squashPhrase,
} from './step-text.js';
import { METHOD_DOMAINS, domainName } from '../../actions/domains.js';
import { countNoun, formatCount, formatCountOf, formatShare } from '../../../utils/format-units.js';
import { lowerFirst, upperFirst } from '../../../utils/text-case.js';
import { ContractError } from '../../../utils/errors.js';

const SUBSAMPLE_METHODS = Object.freeze({
  blocks: 'in blocks of neighboring cells',
  uniform: 'uniformly at random',
  stratified: 'stratified by a field',
  spatial: 'spatially',
});

function trimEnd(text) {
  return String(text).trim().replace(/[.;,\s]+$/, '');
}

/** `[1, 2, 3, 5]` → "1–3 and 5". */
export function numberRanges(numbers) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const runs = [];
  for (const n of sorted) {
    const last = runs[runs.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  const parts = runs.map(([a, b]) => (a === b ? String(a) : `${a}–${b}`));
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function datasetSentence(dataset) {
  const name = dataset?.name ? `“${trimEnd(dataset.name)}”` : null;
  const size = [
    Number.isFinite(dataset?.cells) ? formatCountOf(dataset.cells, 'cell') : null,
    Number.isFinite(dataset?.genes) ? formatCountOf(dataset.genes, 'gene') : null,
  ].filter(Boolean).join(' and ');
  const citation = dataset?.citation ? trimEnd(dataset.citation) : null;
  const facts = [size || null, citation].filter(Boolean).join('; ');
  const subject = name === null ? 'The dataset' : `The dataset ${name}`;
  const open = dataset?.openCells ?? null;
  let how = 'was opened in full';
  if (open !== null && Number.isFinite(open.open) && Number.isFinite(open.of) && open.open < open.of) {
    const share = formatShare(open.open, open.of);
    const method = SUBSAMPLE_METHODS[open.method] ?? null;
    const seed = Number.isSafeInteger(open.seed) ? ` with seed ${open.seed}` : '';
    how = `was opened on ${formatCount(open.open)} of its ${formatCountOf(open.of, 'cell')} (${share})`
      + `${method ? `, chosen ${method}${seed}` : seed}`;
  }
  return `${subject}${facts ? ` (${facts})` : ''} ${how}.`;
}

const methodTouches = step => (step.touches ?? []).filter(id => METHOD_DOMAINS.has(id));

/** The effects of an action that only shows (`actions/catalog.js` `effect`). */
const SHOWING_EFFECTS = new Set(['view', 'layout']);

/** Whether a step only showed the data: it touched nothing a methods section reports, or its action says it only shows. */
function onlyShows(step, catalog) {
  if (methodTouches(step).length === 0) return true;
  return step.kind === 'action' && catalog.has(step.type) && SHOWING_EFFECTS.has(catalog.get(step.type).effect);
}

/** What a step that keeps a copy of the state touches: the copy tells of the filters of then, so nothing before it is taken back after it. */
const KEEPING_DOMAINS = Object.freeze(['views', 'figure']);

/**
 * The steps to list, as what they came to. From one step that keeps a copy
 * of the state (a kept view, a panel of a figure), or that stands for others,
 * to the next: a run of steps after which everything it changed is as it was
 * before it came to nothing, and of two in a row that set the same thing
 * (`coalesceKey`, on the same views) the later one tells it.
 *
 * @param {object[]} steps - Applied, in order
 * @param {(step: object) => boolean} shows - `onlyShows`
 * @returns {object[]}
 */
function whatCameOf(steps, shows) {
  /** @type {Array<{step: object, ids: string[], before: Record<string, string>, after: Record<string, string>}>} */
  const kept = [];
  let since = 0;
  for (const step of steps) {
    if (shows(step)) {
      if (KEEPING_DOMAINS.some(id => step.touches.includes(id))) since = kept.length;
      continue;
    }
    const last = kept.length > since ? kept.at(-1) : null;
    const again = last !== null && (step.coalesceKey ?? null) !== null && last.step.coalesceKey === step.coalesceKey
      && JSON.stringify(last.step.views ?? []) === JSON.stringify(step.views ?? []);
    if (again) kept.pop();
    kept.push({
      step, ids: [...new Set([...(again ? last.ids : []), ...methodTouches(step)])],
      before: again ? { ...step.before, ...last.before } : step.before, after: again ? { ...last.after, ...step.after } : step.after,
    });
    if (step.kind !== 'action') {
      since = kept.length;
      continue;
    }
    const left = new Map();
    const found = new Map();
    let back = kept.length;
    for (let index = kept.length - 1; index >= since; index -= 1) {
      for (const id of kept[index].ids) {
        if (!left.has(id)) left.set(id, kept[index].after[id]);
        found.set(id, kept[index].before[id]);
      }
      if ([...left].every(([id, value]) => found.get(id) === value)) back = index;
    }
    kept.length = back;
  }
  return kept.map(({ step }) => step);
}

function lowerDomains(ids) {
  return ids.map(id => domainName(id).toLowerCase()).join(', ');
}

/**
 * A step as an item of a list: its sentence as it goes on in one, with what its result is cited by.
 *
 * @param {object} step
 * @param {{cited?: boolean}} [how]
 * @returns {string}
 */
export function stepItem(step, { cited = true } = {}) {
  if (step.kind === 'outside') {
    return `${lowerDomains(step.touches.filter(id => METHOD_DOMAINS.has(id)))} changed outside the recorded steps`;
  }
  if (step.kind === 'squashed') {
    return `${lowerFirst(squashPhrase(step.squashed))}${step.touches.length > 0 ? ` (${lowerDomains(step.touches)})` : ''}`;
  }
  const cite = cited ? citationOf(step) : null;
  return `${lowerFirst(trimEnd(step.sentence))}${cite === null ? '' : ` [${trimEnd(cite)}]`}`;
}

/** "Step 2 was taken by …, and steps 4–6 by …", or null when the person took them all. */
function originSentence(numbered) {
  const byOrigin = new Map();
  for (const { step, number } of numbered) {
    for (const by of actorsOf(step)) {
      const phrase = originOf(by).key === 'person' ? null : originPhrase(by);
      if (phrase === null) continue;
      if (!byOrigin.has(phrase)) byOrigin.set(phrase, []);
      const numbers = byOrigin.get(phrase);
      if (!numbers.includes(number)) numbers.push(number);
    }
  }
  const clauses = [...byOrigin].map(([phrase, numbers], index) => {
    const noun = countNoun(numbers.length, 'step');
    if (index > 0) return `${noun} ${numberRanges(numbers)} by ${phrase}`;
    return `${upperFirst(noun)} ${numberRanges(numbers)} ${numbers.length === 1 ? 'was' : 'were'} taken by ${phrase}`;
  });
  if (clauses.length === 0) return null;
  if (clauses.length === 1) return `${clauses[0]}.`;
  return `${clauses.slice(0, -1).join(', ')}, and ${clauses[clauses.length - 1]}.`;
}

/** The seed a step's random draws used (a computation's, the cells kept of a category), or null for a step that names none. */
function seedOf(step) {
  if (step.kind !== 'action') return null;
  const seed = step.params.random_state ?? step.params.seed;
  return Number.isInteger(seed) ? seed : null;
}

/**
 * "The random draws of steps 2–4 used the seed 0, those of step 6 the seed
 * 1337.", or null when no step drew: a reader asks for it, and the session
 * file is not beside the text.
 */
function seedSentence(numbered) {
  const bySeed = new Map();
  for (const { step, number } of numbered) {
    const seed = seedOf(step);
    if (seed !== null) bySeed.set(seed, [...(bySeed.get(seed) ?? []), number]);
  }
  if (bySeed.size === 0) return null;
  const clauses = [...bySeed].map(([seed, numbers], index) => (
    `${index === 0 ? 'The random draws' : 'those'} of ${countNoun(numbers.length, 'step')} ${numberRanges(numbers)} ${index === 0 ? 'used ' : ''}the seed ${seed}`
  ));
  return `${clauses.join(', ')}.`;
}

function listSentences(numbered) {
  const items = numbered.map(({ step, number }) => `(${number}) ${stepItem(step)}`);
  const n = numbered.length;
  const sentences = [`The following ${formatCountOf(n, 'step')} ${n === 1 ? 'was' : 'were'} applied${n === 1 ? '' : ', in this order'}: ${items.join('; ')}.`];
  const origins = originSentence(numbered);
  if (origins !== null) sentences.push(origins);
  return sentences;
}

/**
 * The steps of a branch a text tells, each with its number: those that
 * changed the data, its annotation or what was computed, as what they came
 * to (`whatCameOf`). The methods and the script (`script/index.js`) tell the
 * same ones, so a step has one number in both.
 *
 * @param {object} options
 * @param {object} options.history - A `History` record
 * @param {string|null} [options.branch]
 * @param {string|null} [options.to]
 * @param {{has: (type: string) => boolean, get: (type: string) => {effect: string}}} options.catalog
 * @returns {{path: object[], told: Array<{step: object, number: number}>, presentation: number, settled: number, flagged: object[]}}
 *   `path`: every step from the root on; `presentation`: the steps that only show; `settled`: those undone or set
 *   again; `flagged`: those that no longer apply
 */
export function stepsTold({ history, branch = null, to = null, catalog }) {
  const { steps } = branchPath(history, { branch, to });
  const taken = steps.filter(step => step.kind !== 'root');
  const flagged = taken.filter(step => step.kind === 'action' && step.status === 'unapplicable');
  const applied = taken.filter(step => !flagged.includes(step) && (step.touches ?? []).length > 0);
  const shows = step => onlyShows(step, catalog);
  const presentation = applied.filter(shows).length;
  const listed = whatCameOf(applied, shows);
  return {
    path: steps, told: listed.map((step, index) => ({ step, number: index + 1 })), presentation,
    settled: applied.length - presentation - listed.length, flagged,
  };
}

/**
 * The methods text of a branch, in its parts: the abstract (the history's
 * first note, or null) and the paragraphs after it, each with its heading
 * (a group's name) or none. `methodsParagraph` joins them; the report shows
 * the abstract on its own.
 *
 * @param {object} options
 * @param {object} options.history - A `History` record (`model.js`)
 * @param {string|null} [options.branch] - The branch (id or name), to its tip; what the history shows when null (`branchPath`)
 * @param {string|null} [options.to] - The last step covered, on the branch's path
 * @param {{name?: string|null, cells?: number, genes?: number, citation?: string|null,
 *   openCells?: {open: number, of: number, method?: string|null, seed?: number|null}|null}} [options.dataset]
 * @param {string|null} [options.version] - The Cellucid version
 * @param {string|null} [options.cellucidCitation] - How Cellucid is cited (APA)
 * @param {{has: (type: string) => boolean, get: (type: string) => {effect: string}}} options.catalog - Which actions only show
 * @returns {{abstract: string|null, paragraphs: Array<{heading: string|null, text: string}>}}
 */
export function methodsParts({ history, branch = null, to = null, dataset = {}, version = null, cellucidCitation = null, catalog }) {
  if (history === null || typeof history !== 'object' || !Array.isArray(history.notes)) {
    throw new ContractError('export-history', 'A methods paragraph needs the history');
  }
  const { told: numbered, presentation, settled, flagged } = stepsTold({ history, branch, to, catalog });
  const listed = numbered.map(({ step }) => step);

  const opening = [];
  const software = `Cellucid${version ? ` (version ${version})` : ''}`;
  opening.push(`Single-cell data were explored interactively in ${software}${cellucidCitation ? ` [${trimEnd(cellucidCitation)}]` : ''}.`);
  opening.push(datasetSentence(dataset));
  if (listed.length === 0) opening.push('No recorded step changed the data, its annotation or what was computed.');

  const closing = [];
  const seeds = seedSentence(numbered);
  if (seeds !== null) closing.push(seeds);
  const squashed = numbered.filter(({ step }) => step.kind === 'squashed').map(({ number }) => number);
  if (squashed.length > 0) {
    closing.push(squashed.length === 1
      ? `For step ${squashed[0]}, only the state it reached was kept, not the operations that led to it.`
      : `For steps ${numberRanges(squashed)}, only the states they reached were kept, not the operations that led to them.`);
  }
  if (presentation > 0) {
    closing.push(
      `${formatCountOf(presentation, 'further step')} only changed what is shown (the camera, colors, panels, display settings)`
      + ` and ${presentation === 1 ? 'is' : 'are'} not listed.`,
    );
  }
  if (settled > 0) {
    closing.push(
      `${formatCountOf(settled, 'further step')} ${settled === 1 ? 'was' : 'were'} undone or set again by a later one`
      + ` and ${settled === 1 ? 'is' : 'are'} not listed.`,
    );
  }
  if (flagged.length > 0) {
    closing.push(
      `${formatCountOf(flagged.length, 'recorded step')} no longer applied after an earlier step was removed`
      + ` and ${flagged.length === 1 ? 'is' : 'are'} not included.`,
    );
  }
  closing.push('The complete history, with every parameter, can be reopened from the accompanying Cellucid session file.');

  const abstract = history.notes.length > 0 ? history.notes[0].text : null;
  const numberOf = new Map(numbered.map(({ step, number }) => [step, number]));
  const runs = groupRuns(listed, history);
  const headings = runHeadings(runs);
  const sentencesOf = run => listSentences(run.steps.map(step => ({ step, number: numberOf.get(step) })));
  if (headings.every(heading => heading === null)) {
    const list = runs.flatMap(sentencesOf);
    return { abstract, paragraphs: [{ heading: null, text: [...opening, ...list, ...closing].join(' ') }] };
  }
  const summary = listed.length === 1 ? 'The step applied is listed below.' : `The ${formatCountOf(listed.length, 'step')} applied are listed below, in order.`;
  return {
    abstract,
    paragraphs: [
      { heading: null, text: [...opening, summary, ...closing].join(' ') },
      ...runs.map((run, index) => ({ heading: headings[index], text: sentencesOf(run).join(' ') })),
    ],
  };
}

/**
 * The methods text of a branch, ready to paste: the abstract, then each
 * paragraph (a group's name on the line above its own), blank lines between.
 * @param {Parameters<typeof methodsParts>[0]} options
 * @returns {string}
 */
export function methodsParagraph(options) {
  const { abstract, paragraphs } = methodsParts(options);
  const blocks = paragraphs.map(({ heading, text }) => (heading === null ? text : `${heading}\n${text}`));
  return (abstract === null ? blocks : [abstract, ...blocks]).join('\n\n');
}
