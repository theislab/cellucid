/**
 * @fileoverview A figure's picture as it leaves the page: the chat's
 * Markdown export, a shared session file and the history's report carry it
 * as one kind of image, made by one encoder.
 *
 * - **One encoder** (`encodeFigure`): JPEG at quality 0.85, drawn first onto
 *   an opaque background (the colour the picture stood on: `figures.js`
 *   `figureBackground`), since a plot's paper is transparent and JPEG has no
 *   transparency. Every engine encodes it, with both `canvas.toBlob` and
 *   `OffscreenCanvas.convertToBlob`; WebKit encodes no WebP. Its bytes
 *   differ by engine, as every format's do: a picture is not a result. A
 *   picture that is a JPEG already (one a file brought) is carried as it is.
 * - **Which picture** (`createFigurePictures`): the one this page holds
 *   (`figures.js` store: the picture the tool returned, one drawn again, one
 *   a file brought); else, while the figure is live (every state domain it
 *   depends on as when it was drawn), drawn again by its read; for an
 *   export, a figure of a step still in this history and no longer shown is
 *   drawn at its step (the history shows it, then the step shown before, as
 *   the report draws its pictures). Any other is written as its recipe, with
 *   why it was not drawn.
 *
 * @module app/agent/chat/figure-image
 */

import { drawFigure, figureBackground, figureStanding, isFigureRecipe } from './figures.js';
import { joinFailure, sayFailure } from '../../../utils/errors.js';
import { isCancellation, throwIfAborted } from '../../../utils/abort.js';

/** What a carried picture is: its type, the encoder's quality, its file's extension. */
export const FIGURE_IMAGE = Object.freeze({ mimeType: 'image/jpeg', quality: 0.85, extension: 'jpg' });

/** The refusal code of a diagnostic read whose result's values are not in this browser (`analysis.picture`). */
const NOT_MADE_CODE = 'not-made';

/**
 * A picture as a carried image (`FIGURE_IMAGE`): drawn onto `background`
 * and encoded, or as it is when it is one already.
 *
 * @param {Blob} image - the picture as drawn (a PNG), or a carried one
 * @param {{background: string|null}} options - the CSS colour it stood on (null only for a carried picture)
 * @returns {Promise<{bytes: Uint8Array, mimeType: string}>}
 */
export async function encodeFigure(image, { background }) {
  if (image.type === FIGURE_IMAGE.mimeType) return { bytes: new Uint8Array(await image.arrayBuffer()), mimeType: image.type };
  if (typeof background !== 'string' || background === '') throw new TypeError('A picture is carried on the colour it stood on.');
  const bitmap = await createImageBitmap(image);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    context.fillStyle = background;
    context.fillRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: FIGURE_IMAGE.mimeType, quality: FIGURE_IMAGE.quality });
    if (blob.type !== FIGURE_IMAGE.mimeType) throw new Error(`This browser encoded the picture as ${blob.type || 'nothing'}, not ${FIGURE_IMAGE.mimeType}.`);
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: blob.type };
  } finally {
    bitmap.close();
  }
}

/** Why a figure is not drawn, by where it stands (`figureStanding`), in the words its recipe line says. */
const NOT_DRAWN = Object.freeze({
  gone: 'its step is no longer in this history',
  elsewhere: 'it is of another dataset or tracker',
  unsettled: 'it was drawn while the view changed',
  changed: 'the view changed since its step',
});

/**
 * The pictures of a conversation's figures, as a file carries them.
 *
 * @param {{
 *   store: ReturnType<typeof import('./figures.js').createFigureStore>,
 *   actions: {dispatch: Function},
 *   history: () => object|null,
 *   shown: () => string|null,
 * }} options - `history`: the dataset's history shown; `shown`: the id of the conversation the chat
 *   shows, whose pictures drawn here are kept in `store` for its cards
 */
export function createFigurePictures({ store, actions, history, shown }) {
  /**
   * A figure's picture as this page holds it or draws it now while it is
   * live, `{blob, background}`; else why it is not drawn, and where it
   * stands (`figureStanding`; null when its read refused or failed).
   * @returns {Promise<{blob: Blob, background: string|null}|{reason: string, standing: string|null}>}
   */
  async function imageOf(conversationId, figure, signal) {
    const held = store.get(conversationId, figure.id);
    if (held !== null) return held;
    // A kept transcript is read here as the history holds it: a recipe naming no picture read is never drawn.
    if (!isFigureRecipe(figure.recipe)) return { reason: 'its recipe names no picture read', standing: null };
    const standing = await figureStanding(history(), figure.recipe);
    if (standing !== 'live') return { reason: NOT_DRAWN[standing], standing };
    throwIfAborted(signal);
    const background = figureBackground();
    let blob;
    try {
      blob = await drawFigure(actions, figure.recipe);
    } catch (error) {
      if (isCancellation(error)) throw error;
      const reason = error?.code === NOT_MADE_CODE ? 'its result\'s values are not in this browser' : joinFailure('it could not be drawn', sayFailure(error));
      return { reason, standing: null };
    }
    // Kept only if the state it shows is still the recipe's once drawn.
    const now = await figureStanding(history(), figure.recipe);
    if (now !== 'live') return { reason: NOT_DRAWN[now], standing: now };
    if (conversationId === shown()) store.put(conversationId, figure.id, blob, background);
    return { blob, background };
  }

  /**
   * One figure's carried picture `{bytes, mimeType}`, or why it is not
   * drawn and where it stands `{reason, standing}`.
   * @param {string} conversationId
   * @param {{id: string, recipe: object}} figure
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async function pictureOf(conversationId, figure, { signal = null } = {}) {
    const image = await imageOf(conversationId, figure, signal);
    if ('reason' in image) return image;
    return encodeFigure(image.blob, { background: image.background });
  }

  /**
   * The pictures this page can give of the figures of `conversations`,
   * without showing another step (a share is written of the history as it
   * is): the session's `figurePicturesOf` (`session-figures.js`).
   * @param {Array<{tracker: string, conversation: string, transcript: any}>} conversations
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async function picturesOf(conversations, { signal = null } = {}) {
    const out = [];
    for (const { tracker, conversation, transcript } of conversations) {
      for (const figure of Array.isArray(transcript?.figures) ? transcript.figures : []) {
        throwIfAborted(signal);
        const picture = await pictureOf(conversation, figure, { signal });
        if ('bytes' in picture) out.push({ tracker, conversation, figure: figure.id, ...picture });
      }
    }
    return out;
  }

  /**
   * The pictures of `figures` of the conversation shown, for its export:
   * as `pictureOf` gives them, and, with `showSteps`, those of a step still
   * in this history and no longer shown drawn at their step. The history
   * shows each such step in turn (`history.jump`) and then the step it
   * showed before, also when stopped. `onProgress(done, total)` after each
   * figure. The map is in the order of `figures`.
   *
   * @param {string} conversationId
   * @param {Array<{id: string, recipe: object}>} figures
   * @param {{showSteps: boolean, signal?: AbortSignal|null, onProgress?: (done: number, total: number) => void}} options -
   *   `showSteps`: whether the history may show other steps meanwhile (not while an agent acts on it)
   * @returns {Promise<Map<string, {bytes: Uint8Array, mimeType: string}|{reason: string, standing: string|null}>>}
   */
  async function exportPictures(conversationId, figures, { showSteps, signal = null, onProgress = () => {} }) {
    const out = new Map();
    /** step id → the figures drawn at it */
    const atSteps = new Map();
    let done = 0;
    for (const figure of figures) {
      throwIfAborted(signal);
      const picture = await pictureOf(conversationId, figure, { signal });
      if (showSteps && 'reason' in picture && picture.standing === 'changed') {
        const step = figure.recipe.step.id;
        if (!atSteps.has(step)) atSteps.set(step, []);
        atSteps.get(step).push(figure);
        continue;
      }
      out.set(figure.id, picture);
      onProgress(++done, figures.length);
    }
    if (atSteps.size === 0) return out;
    // The step shown, of the tracker shown: put back unless another history or tracker is shown meanwhile.
    const shownHistory = history();
    const tracker = shownHistory.active.id;
    const returnTo = shownHistory.active.headId;
    // In the figures' order, whichever were drawn at their step.
    const inOrder = () => new Map(figures.filter(figure => out.has(figure.id)).map(figure => [figure.id, out.get(figure.id)]));
    try {
      for (const [step, those] of atSteps) {
        throwIfAborted(signal);
        await actions.dispatch('history.jump', { step });
        for (const figure of those) {
          throwIfAborted(signal);
          out.set(figure.id, await pictureOf(conversationId, figure, { signal }));
          onProgress(++done, figures.length);
        }
      }
    } finally {
      const now = history();
      if (now === shownHistory && now.active?.id === tracker && now.active.headId !== returnTo) {
        await actions.dispatch('history.jump', { step: returnTo });
      }
    }
    return inOrder();
  }

  return Object.freeze({ picturesOf, exportPictures });
}
