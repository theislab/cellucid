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
 *   what the author saw (`receivedFigure`). They are held from the moment
 *   the history shows the file's histories, before the page computes what
 *   their head needs, and let go if the load then fails. They are never stored: a reload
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
 * history it belongs to, and the encoded image (in an `ArrayBuffer`, as a
 * `Blob` takes it).
 * @typedef {{history: string, conversation: string, figure: string, mimeType: string,
 *   bytes: Uint8Array<ArrayBuffer>}} FigurePicture
 */

/**
 * A conversation a file holds, as the share asks for its pictures.
 * @typedef {{history: string, conversation: string, transcript: unknown}} HeldConversation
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
 * memory, until another history is shown. Called as the history shows the
 * file's histories (`history.importHistories`' `received`), so a card finds
 * its picture as it is made. Answers what lets these pictures go again (the
 * load failed after, and the histories there were are back): each one held
 * before under the same conversation and figure (the same file loaded
 * again) is held again.
 *
 * @param {object} history - the history the file was opened into (`history/current.js`)
 * @param {FigurePicture[]} pictures
 * @returns {() => void}
 */
export function keepReceivedFigures(history, pictures) {
  if (pictures.length === 0) return () => {};
  if (received !== null && received.history !== history) dropReceived();
  if (received === null) {
    const held = { history, pictures: new Map(), bytes: 0, unsubscribe: () => {} };
    received = held;
    // Another dataset's history shown: this one's pictures go with it.
    held.unsubscribe = subscribeCurrentHistory(() => {
      if (received === held && getCurrentHistory() !== held.history) dropReceived();
    });
  }
  const holder = received;
  /** Each picture held now, with the one it replaced. */
  const placed = [];
  for (const { conversation, figure, mimeType, bytes } of pictures) {
    const key = receivedKey(conversation, figure);
    const kept = holder.pictures.get(key);
    if (kept !== undefined) {
      if (kept.url !== null) URL.revokeObjectURL(kept.url);
      kept.url = null;
      holder.bytes -= kept.blob.size;
    }
    const entry = { blob: new Blob([bytes], { type: mimeType }), url: null };
    holder.pictures.set(key, entry);
    holder.bytes += entry.blob.size;
    placed.push({ key, entry, kept });
  }
  setWorkingSet(RECEIVED_MEMORY_PART, holder.bytes);
  return () => {
    if (received !== holder) return;
    for (const { key, entry, kept } of placed.reverse()) {
      if (holder.pictures.get(key) !== entry) continue;
      if (entry.url !== null) URL.revokeObjectURL(entry.url);
      holder.bytes -= entry.blob.size;
      if (kept === undefined) {
        holder.pictures.delete(key);
      } else {
        holder.pictures.set(key, kept);
        holder.bytes += kept.blob.size;
      }
    }
    if (holder.pictures.size === 0) dropReceived();
    else setWorkingSet(RECEIVED_MEMORY_PART, holder.bytes);
  };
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
