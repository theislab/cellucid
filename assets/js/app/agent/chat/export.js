/**
 * @fileoverview A conversation in words: the whole chat as Markdown (Export,
 * to keep or share it), one reply as text (Copy), and a turn in one short
 * note: what the agent did and why, as the history shows it beside the
 * turn's steps.
 *
 * A conversation whose replies show figures (`figures.js`) exports as a
 * ZIP (`conversationArchive`): `conversation.md` and each picture under
 * `figures/` (`figure-image.js`), each figure written where its reply shows
 * it as the image file and its recipe line; one whose figures could not be
 * drawn says why on that line. A conversation with no picture to carry is
 * one `.md`. The words are made purely (`conversationMarkdown`).
 *
 * @module app/agent/chat/export
 */

import { costOf, progressNotes, replyText, usageOf } from './conversation.js';
import { ASK_TOOL, askOf } from './ask.js';
import { isOwnTool, toolTitle } from './tools.js';
import { selectionTitle } from './selection.js';
import { plainText } from '../bridge/mcp-content.js';
import { parseInline, parseMarkdown } from './markdown.js';
import { namedCall, saysUnchanged, toolRowText } from './work.js';
import { FIGURE_IMAGE } from './figure-image.js';
import { costText } from './transcript-view.js';
import { pricesDay } from '../providers/prices.js';
import { toolNameOf } from '../../actions/catalog.js';
import { ROOT_STEP_ID, stepName } from '../../history/model.js';
import { createZipWriter } from '../../../formats/zip/writer.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { firstSentence } from '../../../utils/sentences.js';

/** The Markdown file of an archive, and the folder its pictures are in. */
const ARCHIVE_MARKDOWN = 'conversation.md';
const ARCHIVE_FIGURES = 'figures';

function quote(text) {
  return text.split('\n').map(line => `> ${line}`).join('\n');
}

/** A fence as the chat draws one (`markdown.js` `parseMarkdown`): its marker and what follows it. */
const FENCE = /^(\s*)(```|~~~)[`~]*(.*)$/;
/** A fence's language, kept only when it is a plain name. */
const FENCE_INFO = /^[\w+#.-]{1,40}$/;
/**
 * Every character of text that can start Markdown other than emphasis,
 * headings, lists, quotes and tables: an escape, a code span or fence
 * (backtick, tilde), raw HTML or an autolink (`<`), a link, a reference
 * definition or a footnote (`[`), an image (`!`, before a link the chat
 * draws). Each is written escaped, which every CommonMark renderer shows as
 * the character itself.
 */
const ACTIVE = /[\\`~<[!]/g;

function escapeText(text) {
  return text.replace(ACTIVE, '\\$&');
}

/** A link target as CommonMark reads it back unchanged: the characters it treats specially percent-encoded. */
function linkTarget(href) {
  return href.replace(/[()<>\\`\s]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

/** Inline runs (`parseInline`) written back: code as `codeSpan`, http(s) links as links, every other text escaped. */
function inlineRuns(runs) {
  const merged = [];
  // Two code runs side by side would make one backtick run of their fences: one span.
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (run.code !== undefined && last?.code !== undefined) merged[merged.length - 1] = { code: `${last.code}${run.code}` };
    else merged.push(run);
  }
  return merged.map(run => {
    if (run.code !== undefined) return codeSpan(run.code);
    if (run.strong !== undefined) return `**${inlineRuns(run.strong)}**`;
    if (run.em !== undefined) return `*${inlineRuns(run.em)}*`;
    if (run.link !== undefined) return `[${escapeText(run.link)}](${linkTarget(run.href)})`;
    return escapeText(run.text);
  }).join('');
}

/**
 * One line of text as Markdown that no renderer runs (for a name, a title,
 * a question: text set inside a line of the export). Its newlines become
 * spaces.
 * @param {string} text
 */
export function markdownInlineSafe(text) {
  return inlineRuns(parseInline(String(text).replace(/[\r\n]+/g, ' ')));
}

/**
 * Text as Markdown that no renderer runs, drawn as the chat draws it
 * (`markdown.js`): the inline Markdown the chat understands (code, bold,
 * italic, http(s) links) is written back as such and every other character
 * that could start Markdown is escaped (`ACTIVE`), so no raw HTML, autolink,
 * script link, image, reference definition or code span of the reply's own
 * is left for a renderer to read; a fenced block the chat draws is written
 * at the margin with a fence longer than any run in its code, always
 * closed, so no line of the code can end it and nothing after it is read as
 * code (or code as text). Code is kept as it is: no renderer reads HTML
 * there.
 *
 * The structure is the chat's own, written in a form every CommonMark
 * renderer reads one way; guessing a renderer's structure from the text
 * (where a code span or a fence ends) is what lets raw HTML through. A
 * line the chat draws as a figure (`markdown.js`, a figure block) is written
 * as `figure` writes it, or as its text when that answers null.
 * @param {string} text
 * @param {{figure?: ((id: string, caption: string) => string|null)|null}} [options]
 */
export function markdownSafe(text, { figure = null } = {}) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const figures = figure === null ? new Map()
    : new Map(parseMarkdown(text).filter(block => block.type === 'figure').map(block => [block.line, block]));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const fence = lines[i].match(FENCE);
    if (fence === null) {
      const shown = figures.has(i) ? figure(figures.get(i).id, figures.get(i).caption) : null;
      out.push(shown ?? inlineRuns(parseInline(lines[i])));
      continue;
    }
    const indent = fence[1].length;
    const info = fence[3].trim();
    const code = [];
    for (i++; i < lines.length && !lines[i].trim().startsWith(fence[2]); i++) {
      code.push(lines[i].replace(new RegExp(`^ {0,${indent}}`), ''));
    }
    const longest = Math.max(2, ...code.flatMap(line => [...line.matchAll(/`+/g)].map(run => run[0].length)));
    const marker = '`'.repeat(longest + 1);
    out.push(`${marker}${FENCE_INFO.test(info) ? info : ''}`, ...code, marker);
  }
  return out.join('\n');
}

/** Text as one code span, whatever backticks it holds (with some, fenced by a longer run and a space a renderer strips). */
function codeSpan(text) {
  const longest = Math.max(0, ...[...String(text).matchAll(/`+/g)].map(run => run[0].length));
  if (longest === 0) return `\`${text}\``;
  const fence = '`'.repeat(longest + 1);
  return `${fence} ${text} ${fence}`;
}

/** A figure's step as its recipe line names it ("step 12 (Leiden)", the root "the opening"). */
function figureStepWords(step) {
  return step.id === ROOT_STEP_ID ? stepName(step.id) : `${stepName(step.id)} (${step.label})`;
}

/**
 * A figure where a reply shows it, as the export writes it: its picture
 * (the one image a renderer loads, a file of the archive) and its recipe
 * line, the read that drew it and the step it was of; or, not drawn, the
 * recipe line with why.
 *
 * @param {{id: string, recipe: {tool: string, params: object, step: {id: string, label: string}|null}}} figure
 * @param {string} caption
 * @param {{file: string}|{reason: string}} picture
 */
function figureLines(figure, caption, picture) {
  const { recipe } = figure;
  const call = codeSpan(`${toolNameOf(recipe.tool)} ${JSON.stringify(recipe.params)}`);
  const step = recipe.step === null ? 'drawn while the view changed' : `${'file' in picture ? 'after' : 'of'} ${figureStepWords(recipe.step)}`;
  const line = `*Figure ${figure.id}${'reason' in picture ? `, not drawn: ${picture.reason}` : ''} · ${call} · ${markdownInlineSafe(step)}*`;
  // The image's text is the caption, escaped as any text is; its address a file of the archive, nothing else.
  // Blank lines around it: a block of its own whatever the reply puts beside it.
  return 'file' in picture ? `\n![${escapeText(caption.trim() === '' ? `Figure ${figure.id}` : caption)}](${picture.file})\n\n${line}\n` : `\n${line}\n`;
}

/** The file of a figure's picture in the archive. */
function figureFile(id) {
  return `${ARCHIVE_FIGURES}/${id}.${FIGURE_IMAGE.extension}`;
}

/**
 * The figures the replies of a conversation show, each once, in the order
 * they are first shown (an id the conversation did not number stays its
 * text, as in the chat).
 *
 * @param {{messages: object[], figures: Array<{id: string, recipe: object}>}} conversation
 * @returns {Array<{id: string, recipe: object}>}
 */
export function shownFigures(conversation) {
  const byId = new Map(conversation.figures.map(figure => [figure.id, figure]));
  const shown = new Map();
  for (const message of conversation.messages) {
    if (message.role !== 'assistant') continue;
    for (const block of parseMarkdown(replyText(message))) {
      if (block.type === 'figure' && byId.has(block.id) && !shown.has(block.id)) shown.set(block.id, byId.get(block.id));
    }
  }
  return [...shown.values()];
}

/**
 * The chat as Markdown: who said what (an agent's notes between its calls in
 * italics), every call the agent made (a step by
 * the history's label, a read by what it read, as the chat's rows name them:
 * `work.js`; a refusal with its reason), notes, the figures its replies show
 * (`figureLines`: with `pictures`, each as its picture's file and its
 * recipe line, or its recipe line and why it was not drawn), and the tokens
 * used. Tool results are summarized, not copied (they are in the session's
 * history). Every call is listed, folded or not in the chat. Every text in
 * it is `markdownSafe`: a renderer that does not sanitize runs nothing of
 * it, and the one image it writes is a figure's file.
 *
 * @param {object} conversation
 * @param {{dataset?: string|null, version?: string|null, now?: number, toolIndex?: Map<string, object>,
 *   pictures?: Map<string, {bytes: Uint8Array}|{reason: string}>}} [about]
 *   toolIndex: the tools' actions (`toolIndexOf`), which name what a call read; pictures: by figure id, each
 *   shown figure's picture or why it is not drawn (`figure-image.js` `exportPictures`); a figure it does not
 *   name stays its text
 */
export function conversationMarkdown(conversation, {
  dataset = null, version = null, now = Date.now(), toolIndex = new Map(), pictures = new Map(),
} = {}) {
  const byId = new Map(conversation.figures.map(figure => [figure.id, figure]));
  const figure = (id, caption) => {
    const picture = pictures.get(id);
    if (picture === undefined || !byId.has(id)) return null;
    return figureLines(byId.get(id), caption, 'bytes' in picture ? { file: figureFile(id) } : picture);
  };
  const lines = [`# Cellucid chat${dataset ? `: ${markdownInlineSafe(dataset)}` : ''}`, ''];
  const usage = usageOf(conversation);
  const dollars = costOf(conversation);
  lines.push(`Exported ${new Date(now).toISOString()}${version ? ` from Cellucid ${version}` : ''}. ${formatCountOf(usage.calls, 'model call')}, ${formatCount(usage.input)} prompt tokens, ${formatCount(usage.output)} written${dollars === null || usage.calls === 0 ? '' : `, ${costText(dollars)} at the list prices of ${pricesDay()}`}.`, '');
  if (conversation.summary !== null) lines.push(`*The model read a summary of the messages before message ${conversation.summary.before + 1}.*`, '');
  /** call id → the call as asked (its arguments name what it read) */
  const calls = new Map();
  for (const message of conversation.messages) {
    if (message.role === 'user') {
      lines.push('**You**', '', quote(markdownSafe(message.text)), '');
      if (message.attached?.selection) lines.push(`*Attached: ${markdownInlineSafe(selectionTitle(message.attached.selection))}.*`, '');
    } else if (message.role === 'assistant') {
      const text = replyText(message).trim();
      const questions = message.parts.filter(part => part.type === 'tool-call' && part.name === ASK_TOOL.name)
        .map(part => askOf(part.args)).filter(question => !('problem' in question));
      for (const part of message.parts) if (part.type === 'tool-call') calls.set(part.id, part);
      const notes = progressNotes(message);
      if (text !== '' || questions.length > 0 || notes.length > 0) lines.push(`**${markdownInlineSafe(message.agent)}** (${markdownInlineSafe(message.model)})`, '');
      if (text !== '') lines.push(markdownSafe(text, { figure }), '');
      // The notes it showed between its calls, as the chat showed them: quiet lines.
      for (const note of notes) lines.push(`*${markdownInlineSafe(note)}*`, '');
      for (const question of questions) lines.push(`${markdownInlineSafe(question.question)} *(${question.choices.map(markdownInlineSafe).join(' · ')})*`, '');
    } else if (message.role === 'tool') {
      for (const result of message.results) {
        // A question asked is written with the reply that asked it.
        if (result.name === ASK_TOOL.name && !result.isError) continue;
        lines.push(`- ${codeSpan(result.name)} — ${markdownInlineSafe(exportedCall(calls.get(result.id), toolIndex.get(result.name), result))}`);
      }
      if (message.results.some(result => result.name !== ASK_TOOL.name || result.isError)) lines.push('');
    } else if (message.role === 'note') {
      lines.push(`*${markdownInlineSafe(message.text)}*`, '');
    }
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/**
 * A conversation as its export file: one `.md` when no figure's picture is
 * carried, else a ZIP (stored entries) of `conversation.md` and each
 * picture under `figures/`.
 *
 * @param {string} markdown - `conversationMarkdown` with the same `pictures`
 * @param {Map<string, {bytes: Uint8Array, mimeType: string}|{reason: string}>} pictures
 * @param {string} name - the file's name without its extension
 * @returns {Promise<{blob: Blob, fileName: string}>}
 */
export async function conversationArchive(markdown, pictures, name) {
  const carried = [...pictures].filter(([, picture]) => 'bytes' in picture);
  if (carried.length === 0) return { blob: new Blob([markdown], { type: 'text/markdown' }), fileName: `${name}.md` };
  const parts = [];
  const zip = createZipWriter({ write: part => { parts.push(part); } });
  await zip.add(ARCHIVE_MARKDOWN, new TextEncoder().encode(markdown));
  for (const [id, { bytes }] of carried) await zip.add(figureFile(id), bytes);
  await zip.finish();
  return { blob: new Blob(parts, { type: 'application/zip' }), fileName: `${name}.zip` };
}

/**
 * What became of one call, as the export lists it: the step it made; a
 * refusal or a stop with its reason (a stop is not a refusal: the person
 * stopped it, `work.js` tells them apart as the chat's rows do); a change
 * asked for what was so already; a read by what it read; and any other call
 * that made no step (a file written, a note, a stop of a playing path, a move
 * of the history) as done, never as a read.
 * @param {object|undefined} call the call as asked
 * @param {object|undefined} action its action (the tools' index), when known
 * @param {object} result
 */
function exportedCall(call, action, result) {
  if (result.step) return `step "${result.step.sentence}"`;
  const named = call === undefined || (action === undefined && !isOwnTool(result.name)) ? null : namedCall(call, action, toolTitle(result.name, action));
  const row = toolRowText(named ?? { title: result.name }, result, { running: false });
  if (row.state === 'refused' || row.state === 'stopped') return `${row.state}: ${plainText(result.content[0]?.text ?? '')}`;
  if (row.state === 'interrupted') return 'interrupted: the page closed before it finished';
  if (named === null) return 'read';
  if (saysUnchanged(result)) return `no change: ${row.label}`;
  // A tool looked for is no action: nothing was done.
  return `${action === undefined || action.effect === 'read' ? 'read' : 'done'}: ${row.label}`;
}

/** The first sentence of a chat's `text`, without its Markdown. */
const firstSentenceSaid = text => firstSentence(text.replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim());

/**
 * One turn as a short note: what the person asked, the steps it made, and
 * the agent's own first sentence of explanation. Null for a turn not in
 * the conversation.
 *
 * @param {object} conversation
 * @param {string} turn
 * @returns {string|null}
 */
export function turnNoteOf(conversation, turn) {
  const own = conversation.messages.filter(message => message.turn === turn);
  const asked = own.find(message => message.role === 'user');
  if (asked === undefined) return null;
  const steps = own.filter(message => message.role === 'tool').flatMap(message => message.results).filter(result => result.step).map(result => result.step.sentence);
  const replies = own.filter(message => message.role === 'assistant');
  const said = replies.length === 0 ? '' : firstSentenceSaid(replyText(replies[replies.length - 1]));
  const parts = [`Asked: "${firstSentenceSaid(asked.text)}"`];
  if (steps.length > 0) parts.push(`${steps.length === 1 ? 'Step' : 'Steps'}: ${steps.join('; ')}`);
  if (said !== '') parts.push(`Why: ${said}`);
  // Each part one sentence: ended by its own mark (inside the quote too), else a full stop.
  return parts.map(part => (/[.!?]["”]?$/.test(part) ? part : `${part}.`)).join(' ');
}
