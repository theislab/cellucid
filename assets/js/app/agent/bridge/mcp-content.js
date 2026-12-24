/**
 * @fileoverview What an action's outcome looks like to an agent: MCP tool
 * result content.
 *
 * - A read, and a move of the history (undo, redo, a jump), answers with
 *   its result; a change answers with the step it made
 *   (`{step: {id, label, turn}, result}`: `turn` for an agent's step). A change that made no step
 *   (`step: null`) says why in a sentence after the data
 *   (`UNRECORDED_NOTES`): nothing changed (it was so already: the agent
 *   must not tell the person it did it), or the change is not recorded
 *   (recording paused, a kind the person does not record, …). A change that
 *   answers with a read (`answersWith`: a run with the head of its result)
 *   has that read's answer beside its own, held to the read's rules. All as JSON in one text item, between the data tags
 *   (`relay-protocol.js` `RESULT_DATA_TAGS`: `<cellucid-data>…</cellucid-data>`):
 *   every MCP client passes text to its model, the JSON keeps names and
 *   counts exact, and the tags mark everything in it (names, labels,
 *   notes, a dataset's own text, written by others) as data the agent never
 *   takes for instructions; nothing in it can close them. Cellucid's own
 *   sentences (a picture left out, a result cut) follow the data.
 * - A list of like objects (fields, groups, steps) is sent as its columns and
 *   rows, whatever the tool (`result-tables.js`); `resultValueOf` reads a
 *   result's text back with its lists as they were.
 * - Values JSON cannot carry are converted, never dropped silently
 *   (`app/actions/outcome.js`, as a host's answer is).
 * - A number the action's result schema marks `x-rounded` (a mean, a
 *   p-value, a table's cells) keeps six significant digits (`roundedNumber`):
 *   the digits past them say nothing and are a third of a table's length.
 * - A picture becomes an `image` content item, and the JSON says where it
 *   was (`{"image": 1, "mimeType": "image/png", "bytes": …}`): a `Blob` of
 *   an image type anywhere in the result, and a string the action's result
 *   schema marks as an image's bytes (`contentEncoding: 'base64'`,
 *   `contentMediaType: 'image/…'`, as `view.picture`'s PNG: what a notebook
 *   receives as text, an agent sees). A picture larger than a chat takes
 *   (`RESULT_IMAGE_MAX_SIDE` pixels a side, `RESULT_IMAGE_MAX_BYTES`) is
 *   left out with a sentence that says so, never sent to be refused.
 * - While the dataset is set to names and summaries only (`summariesOnly`,
 *   `data-guard.js`), no picture is sent but a plot's whose marks are groups
 *   (`picturesSent`), and the statistics that are one cell's own value (a
 *   minimum, a maximum, a median) are left out, each said after the data.
 * - Text longer than a chat accepts (`RESULT_TEXT_CHARS`) is cut with a
 *   sentence that states both counts and how to read the rest, never
 *   silently.
 * - A failure is a tool error (`isError: true`) with one sentence the model
 *   can act on (the action's own refusal names what did not match). The
 *   names a sentence quotes (a field, a category, a page, a branch: written
 *   by others) are marked as data the same way where the sentence is built
 *   (`targets/names.js` `quoteName`), and no other `<` in it can open or
 *   close the marks (`refusalText`).
 *
 * @module app/agent/bridge/mcp-content
 */

import { isSteplessEffect } from '../../actions/catalog.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { MARKED_NAME, plainSentence } from '../../actions/targets/names.js';
import { outcomeAsJson } from '../../actions/outcome.js';
import { cancellationWords, isCancellation } from '../../../utils/abort.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { fileWrittenNote, outcomeAsSent, pictureLeftOutNote, picturesSent, statisticsLeftOutNote } from './data-guard.js';
import {
  RESULT_DATA_TAGS, RESULT_IMAGE_MAX_BYTES, RESULT_IMAGE_MAX_SIDE, RESULT_TEXT_CHARS, resultDataText,
} from './relay-protocol.js';
import { asLists, asTables } from './result-tables.js';
import { base64OfBytes, bytesOfBase64 } from '../../../utils/byte-text.js';
import { pngSidesOf } from '../../exports/figure/png-metadata.js';
import { lowerFirst } from '../../../utils/text-case.js';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function cutNote(total, shown) {
  return `[Cellucid: this result is ${formatCountOf(total, 'character')}; `
    + `the first ${formatCount(shown)} are shown. Ask for fewer rows or a narrower read to see the rest; a whole table is a file (analysis_export).]`;
}

/** Where `text` may be cut to keep at most `room` characters: never between the halves of a surrogate pair. */
function cutAt(text, room) {
  let shown = Math.max(0, room);
  const last = text.charCodeAt(shown - 1);
  if (last >= 0xd800 && last <= 0xdbff) shown -= 1;
  return shown;
}

/**
 * `text` cut to `limit` characters with a sentence that says so.
 * @param {string} text
 * @param {number} [limit]
 */
export function limitText(text, limit = RESULT_TEXT_CHARS) {
  if (text.length <= limit) return text;
  const shown = cutAt(text, limit - cutNote(text.length, limit).length - 1);
  return `${text.slice(0, shown)}\n${cutNote(text.length, shown)}`;
}

/**
 * A result's JSON as its data (`RESULT_DATA_TAGS`) followed by Cellucid's
 * `notes`, all within `limit` characters: JSON too long is cut, the tags
 * kept whole, and a sentence after them says so.
 * @param {string} json
 * @param {string[]} notes
 * @param {number} [limit]
 */
export function resultText(json, notes = [], limit = RESULT_TEXT_CHARS) {
  const data = resultDataText(json);
  const after = notes.map(note => `\n${note}`).join('');
  if (data.length + after.length <= limit) return `${data}${after}`;
  const tags = RESULT_DATA_TAGS.open.length + RESULT_DATA_TAGS.close.length;
  // The escaped text (each `<` six characters) is what is cut, so the count stated is the data's own.
  const escaped = data.slice(RESULT_DATA_TAGS.open.length, -RESULT_DATA_TAGS.close.length);
  const shown = cutAt(escaped, limit - tags - after.length - cutNote(escaped.length, limit).length - 1);
  return `${RESULT_DATA_TAGS.open}${escaped.slice(0, shown)}${RESULT_DATA_TAGS.close}${after}\n${cutNote(escaped.length, shown)}`;
}

/**
 * The data of a result's text (`resultText`): the text between the data
 * tags, which is the result's JSON (cut, when the result was), or null when
 * the text holds none.
 * @param {string} text
 * @returns {string|null}
 */
export function resultDataOf(text) {
  const start = text.indexOf(RESULT_DATA_TAGS.open);
  const end = text.indexOf(RESULT_DATA_TAGS.close);
  if (start !== 0 || end === -1) return null;
  return text.slice(RESULT_DATA_TAGS.open.length, end);
}

/**
 * What a result's text holds as the action answered it, its tables as the
 * lists they were (`result-tables.js`), or null when the text holds no data
 * or data cut short.
 * @param {string} text
 * @returns {any}
 */
export function resultValueOf(text) {
  const data = resultDataOf(text);
  if (data === null) return null;
  try {
    return asLists(JSON.parse(data));
  } catch {
    return null;
  }
}

/** The bytes a base64 text holds. */
function base64Bytes(text) {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return Math.floor((text.length * 3) / 4) - padding;
}

/** A PNG's width and height from its header (IHDR), or null when the bytes are not a PNG's. */
export function pngSides(base64) {
  let head;
  try {
    head = bytesOfBase64(base64.slice(0, 32));
  } catch {
    return null;
  }
  return pngSidesOf(head);
}

/** Why a chat would refuse this picture (its bytes or its size), or null. */
function imageProblem(image) {
  if (image.data.length > RESULT_IMAGE_MAX_BYTES) {
    return `${formatCountOf(base64Bytes(image.data), 'byte')}, more than a chat takes (${formatCount(RESULT_IMAGE_MAX_BYTES)} encoded)`;
  }
  const sides = image.mimeType === 'image/png' ? pngSides(image.data) : null;
  if (sides !== null && (sides.width > RESULT_IMAGE_MAX_SIDE || sides.height > RESULT_IMAGE_MAX_SIDE)) {
    return `${formatCount(sides.width)} × ${formatCount(sides.height)} pixels, more than a chat takes (${formatCount(RESULT_IMAGE_MAX_SIDE)} a side)`;
  }
  return null;
}

/** The significant digits of a number an agent is given of a result's statistics (`x-rounded`). */
const ROUNDED_DIGITS = 6;

/** `value` to six significant digits, a whole number and the whole part of any other as they are. */
function roundedNumber(value) {
  if (Number.isInteger(value)) return value;
  const whole = Math.trunc(Math.abs(value));
  return Number(value.toPrecision(Math.max(ROUNDED_DIGITS, whole === 0 ? 0 : String(whole).length)));
}

/**
 * `json` as an agent is given it: every string `schema` marks as an image's
 * bytes moved to `images` (`{data, mimeType}`) and named where it was, every
 * number it marks `x-rounded` rounded.
 */
function asAgentsRead(json, schema, images) {
  if (schema === null || typeof schema !== 'object' || json === null) return json;
  if (typeof json === 'number') return schema['x-rounded'] === true ? roundedNumber(json) : json;
  if (typeof json !== 'object') return json;
  if (Array.isArray(json)) {
    return schema.items === undefined ? json : json.map(item => asAgentsRead(item, schema.items, images));
  }
  const properties = schema.properties ?? {};
  let out = json;
  for (const [key, sub] of Object.entries(properties)) {
    const value = json[key];
    let lifted = value;
    if (typeof value === 'string' && sub.contentEncoding === 'base64' && IMAGE_TYPES.has(sub.contentMediaType)) {
      images.push({ data: value, mimeType: sub.contentMediaType });
      lifted = { image: images.length, mimeType: sub.contentMediaType, bytes: base64Bytes(value) };
    } else if (typeof value === 'number' || (value !== null && typeof value === 'object')) {
      lifted = asAgentsRead(value, sub, images);
    }
    if (lifted !== value) {
      if (out === json) out = { ...json };
      out[key] = lifted;
    }
  }
  return out;
}

/**
 * Why a change made no step, as the agent is told it after the result (the
 * dispatcher's `unrecorded`): a change asked for what was so already must
 * not be reported to the person as done ("Color by cell_type" on a
 * dataset that opens colored by it). One note per reason of
 * the closed set (`data/viewer-protocol.js` `VIEWER_ACTION_UNRECORDED`, what a
 * notebook hears; a test keeps the two the same).
 */
export const UNRECORDED_NOTES = Object.freeze({
  unchanged: '[Cellucid: this changed nothing: it was so already, so no step was recorded. Tell the person it was already so; do not say you changed it.]',
  retracted: '[Cellucid: this put back what the step just before it changed, so that step is taken out and the history is as before it.]',
  off: '[Cellucid: done, but the person\'s History settings do not record this kind of change, so no step was recorded and Undo turn does not take it back.]',
  paused: '[Cellucid: done, but the history\'s recording is paused, so no step was recorded and Undo turn does not take it back.]',
  elsewhere: '[Cellucid: done, but another history was shown meanwhile, so no step was recorded.]',
  'no-history': '[Cellucid: done, but the dataset\'s history has not started yet, so no step was recorded.]',
});

/**
 * The step a change made, as its result names it: its id, its label (the
 * history row's words), what it did in full (`Step.sentence`: on which cells
 * and fields, with which inputs and results), and the turn it belongs to (an
 * agent's step: the id a note on the turn, or Undo turn, names; nothing else
 * tells an agent outside the chat bar its turn).
 */
function stepOf(step) {
  if (step === null || step === undefined) return null;
  const turn = step.by?.turn ?? null;
  const named = { id: step.id, label: step.label, sentence: step.sentence };
  return turn === null ? named : { ...named, turn };
}

/**
 * The MCP result of an action that ran.
 * @param {{definition: object, outcome: unknown, step: object|null, unrecorded?: string|null, summariesOnly?: boolean, told?: string[],
 *   beside?: {as: string, definition: object, outcome: unknown}|null}} ran - `beside`: what the read a change answers with
 *   answered (`answersWith`), and the name it has;
 *   `unrecorded`: why a change made no step (`UNRECORDED_NOTES`); `summariesOnly`: the dataset is set
 *   to names and summaries only (no single-cell statistic, and no picture but a plot's of groups, `picturesSent`); `told`: Cellucid's notes said
 *   last (the person's settings, `agent-calls.js`), kept within the text's bound
 * @returns {Promise<{content: object[], isError: false}>}
 */
export async function toolResultOf({ definition, outcome, step, unrecorded = null, summariesOnly = false, told = [], beside = null }) {
  // Blob pictures are numbered by outcomeAsJson (1, 2, …); the result
  // schema's pictures follow them.
  const blobs = [];
  const answers = [{ definition, json: outcomeAsJson(outcome, blobs) }, ...(beside === null ? [] : [{ definition: beside.definition, json: outcomeAsJson(beside.outcome, blobs) }])];
  const images = [];
  for (const blob of blobs) images.push({ data: base64OfBytes(new Uint8Array(await blob.arrayBuffer())), mimeType: blob.type });
  const [answer, besideIt] = answers.map(each => {
    const lifted = asAgentsRead(each.json, each.definition.result ?? null, images);
    return summariesOnly ? outcomeAsSent(each.definition, lifted) : { json: lifted, leftOut: [] };
  });
  const result = answer.json;
  const leftOut = [...new Set([...answer.leftOut, ...(besideIt?.leftOut ?? [])])];
  // A read, a history move and a dataset opened record no step: their result is the answer.
  const stepless = isSteplessEffect(definition.effect);
  const body = stepless
    ? result
    : { step: stepOf(step), result, ...(beside === null ? {} : { [beside.as]: besideIt.json }) };
  const notes = leftOut.length === 0 ? [] : [statisticsLeftOutNote(leftOut)];
  const written = summariesOnly ? fileWrittenNote(definition, answers[0].json) : null;
  if (written !== null) notes.push(written);
  if (!stepless && (step === null || step === undefined) && unrecorded !== null) {
    const note = UNRECORDED_NOTES[unrecorded];
    if (note === undefined) throw new RangeError(`No step was recorded for a reason Cellucid does not know: ${unrecorded}`);
    notes.push(note);
  }
  const sent = [];
  const withheld = summariesOnly && !answers.every(each => picturesSent(each.definition, each.json));
  for (const [index, image] of images.entries()) {
    const problem = withheld ? null : imageProblem(image);
    if (withheld) notes.push(pictureLeftOutNote(index + 1));
    else if (problem === null) sent.push({ type: 'image', data: image.data, mimeType: image.mimeType });
    else notes.push(`[Cellucid: picture ${index + 1} is ${problem}, so it is left out. Ask for a smaller one.]`);
  }
  notes.push(...told);
  return { content: [{ type: 'text', text: resultText(JSON.stringify(asTables(body)), notes) }, ...sent], isError: false };
}

/**
 * Text split around the names marked where the sentence was built
 * (`targets/names.js` `quoteName`): `[outside, marked, outside, …]`.
 * @param {string} text
 */
function splitMarked(text) {
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(MARKED_NAME)) {
    parts.push(text.slice(last, match.index), match[0]);
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return parts;
}

/**
 * A sentence of Cellucid's as an agent reads it: the names in it were
 * marked as data where it was built (`quoteName`); outside them every `<`
 * is escaped, so nothing else in it can open or close a mark. Nothing is
 * marked here: a name the sentence did not mark stays unmarked text.
 * @param {string} text
 */
export function refusalText(text) {
  return splitMarked(String(text)).map((part, index) => (index % 2 === 1 ? part : part.replaceAll('<', '\\u003c'))).join('');
}

/**
 * A sentence as a person reads it (the chat's tool row, an exported chat, what a long call is doing):
 * each marked name written `"name"` (`plainSentence`), each `<` as it was.
 * @param {string} text
 */
export function plainText(text) {
  return splitMarked(String(text)).map((part, index) => (index % 2 === 1 ? plainSentence(part) : part.replaceAll('\\u003c', '<'))).join('');
}

/** A tool error with one sentence, its names marked as data where it was built (`refusalText`), and Cellucid's notes `told` after it. */
export function toolErrorOf(text, told = []) {
  return { content: [{ type: 'text', text: limitText(`${refusalText(text)}${told.map(note => `\n${note}`).join('')}`) }], isError: true };
}

/**
 * What stays of a call that failed or was stopped after actions it needed
 * first (`stepsMadeFirst`), as a note after its sentence: without it an agent
 * tells the person nothing was changed. Their titles and step ids, words of
 * Cellucid's own.
 * @param {readonly {id: string, type: string}[]} steps
 * @param {(type: string) => string} titleOf - An action's title by its type
 * @returns {string[]}
 */
export function madeFirstNotes(steps, titleOf) {
  if (steps.length === 0) return [];
  return [`[Cellucid: what it needed first was done and stays: ${steps.map(step => `${titleOf(step.type)} (step ${step.id})`).join(', ')}. Say so; history_undo takes it back.]`];
}

/**
 * The sentence an agent reads when an action did not run or failed; under
 * names and summaries only, the refusal's own for that reader where it has
 * one (`ActionRefused` `withheld`).
 * @param {unknown} error
 * @param {{title: string}|null} definition
 * @param {{summariesOnly?: boolean}} [reader]
 */
export function errorSentenceOf(error, definition, { summariesOnly = false } = {}) {
  // An error whose sentence marks names keeps that sentence for an agent (`marked`; `message` is the person's).
  const marked = typeof error?.marked === 'string' ? error.marked : null;
  if (error instanceof ActionRefused) return (summariesOnly ? error.withheld : null) ?? marked ?? error.message;
  if (isCancellation(error)) return `Stopped before it finished: ${cancellationWords(error)}`;
  if (error instanceof TypeError || error instanceof RangeError) return marked ?? error.message;
  const what = definition === null ? 'do that' : lowerFirst(definition.title);
  const detail = error instanceof Error && error.message ? `: ${error.message}` : '';
  return `Cellucid could not ${what}${detail}`;
}
