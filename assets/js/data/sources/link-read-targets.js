/**
 * The links an action keeps (a reference's, in its step, its recipe, its
 * label and its code line) as their public form, and the link as it was
 * given, with its signature, token or access key, held in this tab's
 * memory only, for whatever in this tab opens that link again. So is a path
 * of the person's computer: what is kept is the name of its file, since the
 * folders before it say who they are and how their disk is laid out.
 *
 * An action names a link (`keepsLinks`, `app/actions/catalog.js`): the
 * dispatcher keeps its public form (`keptLinkOf`) before anything reads
 * its parameters, so the step, the recipe and every session, share,
 * report and notebook line made of them carry no key. The opening reads
 * through the link as given (`readTargetOf`). In another tab, or from a
 * session file, the public form is all there is: a host that needs its key
 * refuses in its own words, and the person names the link again.
 *
 * A link with nothing to leave out (a sample's or a dataset's name, a
 * public address) is kept as given. What is held lives as long as the page
 * and is never stored: a step or a recipe of this tab's names the link
 * until the page ends, and a result made from it again reads through it.
 * A link given again with another signature replaces the one held.
 *
 * @module data/sources/link-read-targets
 */

import { getProviderRegistry } from './registry.js';
import { publicLink } from '../../formats/io/link-credentials.js';

/** The link as given, by the public form it is kept as. */
const readTargets = new Map();

/** A path from the top of a disk or from the home folder, and the name it ends with. */
const WHOLE_PATH = /^(?:[\\/~]|[A-Za-z]:[\\/]).*?([^\\/]+)[\\/]*$/;

/**
 * The form an action keeps a link it names in: its public form when the
 * link holds more (its read target is then held here), a path of this
 * computer's file by the file's name alike, else the text as given.
 * @param {string} text
 * @returns {string}
 */
export function keptLinkOf(text) {
  let kept;
  const file = WHOLE_PATH.exec(text.trim());
  if (file !== null) {
    readTargets.set(file[1], text);
    return file[1];
  }
  try {
    const { locator, publicLocator } = getProviderRegistry().resolve(text);
    kept = locator === publicLocator ? text : publicLocator;
  } catch {
    // No source names it (a sample's name, a link no provider reads): only what a URL carries is left out.
    const plain = text.trim();
    const open = publicLink(plain);
    kept = open === plain ? text : open;
  }
  if (kept !== text) readTargets.set(kept, text);
  return kept;
}

/**
 * What a kept link is read through in this tab: the link as given, when
 * this tab was given it, else the text itself.
 * @param {string} text
 * @returns {string}
 */
export function readTargetOf(text) {
  return readTargets.get(text) ?? text;
}
