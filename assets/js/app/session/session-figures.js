/**
 * @fileoverview The pictures of the chat's figures as session files carry
 * them (`history-file.js`, chunk kind `figure`): one channel between the
 * session's files and the chat, which holds the pictures and knows how to
 * draw them (`agent/chat/`, a layer above).
 *
 * - **Written.** A file that holds conversations carries the pictures of
 *   their figures that the page can give: the chat provides them
 *   (`provideFigurePictures`), and the share asks for those of the
 *   conversations it holds (`figurePicturesOf`). A page with no chat gives
 *   none: each figure then travels as its recipe alone.
 * - **Received.** The pictures a file brings are held in memory for the
 *   history they were opened into (`keepReceivedFigures`), by conversation
 *   and figure, so a card of a figure the recipient cannot draw again shows
 *   what the author saw (`receivedFigure`). They are never stored: a reload
 *   keeps the conversations, as the autosave does, and not their pictures;
 *   and they go when another dataset's history is shown. They are counted
 *   in the memory budget (part `received figures`).
 *
 * @module session/session-figures
 */

import { getCurrentHistory, subscribeCurrentHistory } from '../history/current.js';
import { setWorkingSet } from '../../data/memory-budget.js';

/** The memory part the received pictures are counted under (`setWorkingSet`). */
const RECEIVED_MEMORY_PART = 'received figures';

/**
 * A figure's picture as a file carries it: the figure, the conversation and
 * tracker it belongs to, and the encoded image (in an `ArrayBuffer`, as a
 * `Blob` takes it).
 * @typedef {{tracker: string, conversation: string, figure: string, mimeType: string,
 *   bytes: Uint8Array<ArrayBuffer>}} FigurePicture
 */

/**
 * A conversation a file holds, as the share asks for its pictures.
 * @typedef {{tracker: string, conversation: string, transcript: unknown}} HeldConversation
 */

/** @type {((conversations: HeldConversation[], options: {signal: AbortSignal|null}) => Promise<FigurePicture[]>)|null} */
let provider = null;

/**
 * The chat gives the pictures of its figures to the files the page writes.
 * Replaces the one given before; the remover takes this one back.
 *
 * @param {(conversations: HeldConversation[], options: {signal: AbortSignal|null}) => Promise<FigurePicture[]>} source
 * @returns {() => void}
 */
export function provideFigurePictures(source) {
  if (typeof source !== 'function') throw new TypeError('The figures\' pictures are given by a function of the conversations.');
  provider = source;
  return () => {
    if (provider === source) provider = null;
  };
}

/**
 * The pictures the page can give of the figures of `conversations` (none
 * when no chat provides them).
 *
 * @param {HeldConversation[]} conversations
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<FigurePicture[]>}
 */
export async function figurePicturesOf(conversations, { signal = null } = {}) {
  if (provider === null || conversations.length === 0) return [];
  return provider(conversations, { signal });
}

/** The pictures received, for the history they were opened into. */
let received = null;

function receivedKey(conversation, figure) {
  return `${conversation}\u0000${figure}`;
}

function dropReceived() {
  if (received === null) return;
  for (const entry of received.pictures.values()) if (entry.url !== null) URL.revokeObjectURL(entry.url);
  received.unsubscribe();
  received = null;
  setWorkingSet(RECEIVED_MEMORY_PART, 0);
}

/**
 * Hold the pictures a file brought into `history` (the history shown), in
 * memory, until another history is shown.
 *
 * @param {object} history - the history the file was opened into (`history/current.js`)
 * @param {FigurePicture[]} pictures
 */
export function keepReceivedFigures(history, pictures) {
  if (pictures.length === 0) return;
  if (received !== null && received.history !== history) dropReceived();
  if (received === null) {
    const held = { history, pictures: new Map(), bytes: 0, unsubscribe: () => {} };
    received = held;
    // Another dataset's history shown: this one's pictures go with it.
    held.unsubscribe = subscribeCurrentHistory(() => {
      if (received === held && getCurrentHistory() !== held.history) dropReceived();
    });
  }
  for (const { conversation, figure, mimeType, bytes } of pictures) {
    const key = receivedKey(conversation, figure);
    const kept = received.pictures.get(key);
    if (kept !== undefined) {
      if (kept.url !== null) URL.revokeObjectURL(kept.url);
      received.bytes -= kept.blob.size;
    }
    const blob = new Blob([bytes], { type: mimeType });
    received.pictures.set(key, { blob, url: null });
    received.bytes += blob.size;
  }
  setWorkingSet(RECEIVED_MEMORY_PART, received.bytes);
}

/**
 * The picture a file brought of a figure, `{blob, url}` (its object URL made
 * when first asked), or null.
 *
 * @param {string} conversation
 * @param {string} figure
 * @returns {{blob: Blob, url: string}|null}
 */
export function receivedFigure(conversation, figure) {
  const entry = received?.pictures.get(receivedKey(conversation, figure));
  if (entry === undefined) return null;
  entry.url ??= URL.createObjectURL(entry.blob);
  return { blob: entry.blob, url: entry.url };
}
