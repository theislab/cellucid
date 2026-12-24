/**
 * @fileoverview Share this dataset: a link, an "Open in Cellucid" badge and an
 * embed snippet.
 *
 * Offered only for a dataset that a URL can reopen for someone else: a sample
 * dataset, a GitHub-hosted export, or a server that is not this computer. A
 * file opened from disk, a notebook session and a server on localhost have no
 * such URL, so the Share button stays hidden for them.
 *
 * Every snippet points at the public site, whatever origin this copy of the
 * app is served from, and carries only the data-source parameters
 * (`url-state.js` owns that list), a data link in its public form: what the
 * link carries to grant access (a share key, a signature, a token) stays in
 * this page's address and is never shared; the dialog says so when it left
 * something out.
 *
 * With a session: a link may also name the address of a session file, which
 * then opens on the dataset as it was saved. It is filled in when the page
 * was opened from such a link and shows it as it came; an address typed here
 * is read once, so a link is made only of a file that is there, that this
 * version reads and that was saved on this dataset. The session says which
 * cells are open, so the link names no subsample beside it.
 *
 * An agent, a notebook and a replay get the same link and snippets with
 * `dataset.share-link` (asked of an agent as `publishes`: the link goes to
 * the agent, and from there wherever it is sent).
 *
 * @module ui/modules/share-dialog
 */

import { dataLinkLeavesOutAccess, readDataSourceUrlParameters, SESSION_URL_PARAMETER, sharedSessionOf } from '../../url-state.js';
import { SUBSAMPLE_URL_PARAMETERS } from '../../subsample-url.js';
import { readLinkedSession, savedOn } from '../../session/linked-session.js';
import { describeOpeningFailure, LINK_SESSION_UNREAD } from './dataset-connections.js';
import { cancelled, isCancellation } from '../../../utils/abort.js';
import { isSeenAddress, noteSeenAddress } from './seen-addresses.js';
import { wireAppDialog } from '../components/app-dialog.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { isLoopbackHostname } from '../../../utils/loopback.js';
import { escapeHtml } from '../../utils/dom-utils.js';
import { copyText } from '../../utils/clipboard.js';

export const PUBLIC_APP_URL = 'https://www.cellucid.com/';
export const BADGE_IMAGE_URL = `${PUBLIC_APP_URL}assets/img/open-in-cellucid.svg`;
const SHAREABLE_SOURCE_TYPES = new Set(['local-demo', 'remote', 'link']);

function isLoopbackServer(serverUrl) {
  try {
    const { hostname } = new URL(serverUrl);
    return isLoopbackHostname(hostname);
  } catch {
    return true;
  }
}

/**
 * The public link that reopens the current dataset, or null when there is none.
 *
 * @param {string|null} sourceType - The active data source's type.
 * @param {string} href - The page URL.
 * @param {string|null} [session] - A session file's address in public form, to open on it
 * @returns {string|null}
 */
export function buildShareUrl(sourceType, href, session = null) {
  if (!SHAREABLE_SOURCE_TYPES.has(sourceType)) return null;
  const params = readDataSourceUrlParameters(href);
  if (session !== null) {
    for (const name of SUBSAMPLE_URL_PARAMETERS) params.delete(name);
    params.set(SESSION_URL_PARAMETER, session);
  }
  if (sourceType === 'link') {
    // A link names its own dataset when it holds one; a loopback web address
    // reopens only on this computer.
    const locator = params.get('data');
    if (locator === null) return null;
    if (/^https?:\/\//i.test(locator) && isLoopbackServer(locator)) return null;
    return `${PUBLIC_APP_URL}?${params.toString()}`;
  }
  if (!params.has('dataset')) return null;
  if (sourceType === 'remote') {
    const server = params.get('remote');
    if (server === null || isLoopbackServer(server)) return null;
  }
  if (sourceType === 'local-demo' && params.get('source') !== 'local-demo') {
    params.set('source', 'local-demo');
  }
  return `${PUBLIC_APP_URL}?${params.toString()}`;
}

export function badgeMarkdown(shareUrl) {
  return `[![Open in Cellucid](${BADGE_IMAGE_URL})](${shareUrl})`;
}

export function embedHtml(shareUrl, datasetName) {
  const title = datasetName ? `Cellucid: ${datasetName}` : 'Cellucid';
  return `<iframe src="${escapeHtml(shareUrl)}" title="${escapeHtml(title)}" `
    + 'width="100%" height="640" style="border: 0;" allow="fullscreen" loading="lazy"></iframe>';
}

/**
 * A session a link may name: its address in public form, whether that leaves
 * out what grants access, and its name.
 * @typedef {{address: string, accessLeftOut: boolean, name: string}} SharedSession
 */

/**
 * @param {{ownerDocument?: Document, dataSourceManager: object,
 *   isDatasetShown?: (header: object) => Promise<boolean>, readSession?: typeof readLinkedSession,
 *   actions?: {provide: (type: string, handler: Function) => () => void}|null}} options -
 *   `isDatasetShown`: whether a session of this header was saved on the dataset shown;
 *   `actions`: the page's dispatcher, on which the dialog's link is provided as `dataset.share-link`
 */
export function initShareDialog({ ownerDocument = document, dataSourceManager, isDatasetShown = async () => false, readSession = readLinkedSession, actions = null }) {
  if (dataSourceManager === null || typeof dataSourceManager?.getCurrentSourceType !== 'function') {
    throw new TypeError('Share needs the data source manager.');
  }
  const byId = id => {
    const element = ownerDocument.getElementById(id);
    if (element === null) throw new TypeError(`Share dialog requires #${id}.`);
    return element;
  };
  const button = byId('share-dataset-btn');
  const dialog = byId('share-dialog');
  const link = byId('share-link');
  const badge = byId('share-badge');
  const embed = byId('share-embed');
  const accessNote = byId('share-access-note');
  const sessionField = byId('share-session');
  const sessionStatus = byId('share-session-status');
  const owner = wireAppDialog(dialog, { ofDataset: true });
  const controller = new AbortController();
  let shareUrl = null;
  /** The session the link in the dialog names. @type {SharedSession|null} */
  let session = null;
  /** The address in the dialog being read; a newer one, or its closing, ends it. @type {AbortController|null} */
  let reading = null;

  const pageAddress = () => ownerDocument.defaultView.location.href;

  /** Whether a session's address is on this computer, where nobody else can open it. */
  const isHere = address => /^https?:\/\//i.test(address) && isLoopbackServer(address);

  /** The session this page was opened with and shows as it came, or null: none, or one nobody else can open. @returns {SharedSession|null} */
  function sessionShown() {
    const address = sharedSessionOf(pageAddress());
    return address === null || isHere(address) ? null : { address, accessLeftOut: dataLinkLeavesOutAccess(pageAddress(), 'session'), name: '' };
  }

  /**
   * Read the start of the session file at `address`: it is there, this
   * version reads it, and it was saved on the dataset shown.
   *
   * @param {string} address
   * @param {AbortSignal|null} signal
   * @returns {Promise<SharedSession>} Rejects with a sentence for the person
   */
  async function sessionAt(address, signal) {
    if (isHere(address)) {
      throw Object.assign(new Error('This session is on this computer, where nobody else can open it.'), { code: 'share-session-here' });
    }
    let read;
    try {
      read = await readSession(address, { signal });
    } catch (error) {
      if (isCancellation(error)) throw error;
      throw Object.assign(new Error(describeOpeningFailure(LINK_SESSION_UNREAD, error, { withoutLink: false }).summary, { cause: error }), { code: 'share-session-unread' });
    }
    read.close();
    if (!await isDatasetShown(read.described.header)) {
      throw Object.assign(new Error(`This session was saved on ${savedOn(read.described)}, not on the cells and genes shown here.`), { code: 'share-session-other-dataset' });
    }
    return { address: read.publicLocator, accessLeftOut: read.locator !== read.publicLocator, name: read.name };
  }

  function currentShareUrl(withSession = null) {
    let sourceType = null;
    try {
      sourceType = dataSourceManager.getCurrentSourceType();
    } catch {
      return null;
    }
    return buildShareUrl(sourceType, pageAddress(), withSession?.address ?? null);
  }

  function sayOfSession(text, tone = 'muted') {
    sessionStatus.textContent = text;
    sessionStatus.dataset.tone = tone;
    sessionStatus.hidden = text === '';
  }

  /** The fields for the link with the dialog's session, or without one. */
  function write() {
    shareUrl = currentShareUrl(session);
    if (shareUrl === null) return;
    const made = snippets(shareUrl, session);
    link.value = made.link;
    accessNote.hidden = !made.accessLeftOut;
    badge.value = made.badge;
    embed.value = made.embed;
  }

  /** Take the address in the field: read once, then the link names it. */
  async function takeSession() {
    reading?.abort(cancelled('superseded', 'Another address was given.'));
    reading = null;
    session = null;
    const address = sessionField.value.trim();
    if (address === '') {
      sayOfSession('');
      write();
      return;
    }
    noteSeenAddress(address);
    const own = reading = new AbortController();
    write();
    sayOfSession('Reading its start…');
    try {
      const read = await sessionAt(address, own.signal);
      if (reading !== own) return;
      session = read;
      sessionField.value = read.address;
      sayOfSession(`The link opens "${read.name}" on this dataset.`);
      write();
    } catch (error) {
      if (reading !== own) return;
      sayOfSession(`${error.message} The link opens the dataset alone.`, 'warning');
    } finally {
      if (reading === own) reading = null;
    }
  }

  function refresh() {
    shareUrl = currentShareUrl();
    button.hidden = shareUrl === null;
    if (shareUrl === null && dialog.open) owner.close();
  }

  button.addEventListener('click', () => {
    refresh();
    if (shareUrl === null) return;
    session = sessionShown();
    sessionField.value = session?.address ?? '';
    sayOfSession(session === null ? '' : 'The link opens the session shown here, as it came.');
    write();
    owner.open(button);
  }, { signal: controller.signal });
  sessionField.addEventListener('change', () => void takeSession(), { signal: controller.signal });
  dialog.addEventListener('close', () => {
    reading?.abort(cancelled('user', 'The dialog was closed.'));
    reading = null;
  }, { signal: controller.signal });

  for (const copy of dialog.querySelectorAll('[data-copy-from]')) {
    copy.addEventListener('click', () => {
      const source = byId(copy.dataset.copyFrom);
      const what = { 'share-link': 'the link', 'share-badge': 'the badge', 'share-embed': 'the embed code' }[copy.dataset.copyFrom] ?? 'the text';
      void copyText(source.value, { what, button: copy });
    }, { signal: controller.signal });
  }
  // Selecting a field selects all of it, so a manual copy takes the whole snippet.
  for (const field of [link, badge, embed]) {
    field.addEventListener('focus', () => field.select(), { signal: controller.signal });
  }

  /** What the dialog shows for the dataset shown: the link, the badge, the embed snippet, and whether access was left out. */
  function snippets(url, withSession) {
    const name = dataSourceManager.getCurrentMetadata?.()?.name ?? '';
    return {
      link: url,
      badge: badgeMarkdown(url),
      embed: embedHtml(url, name),
      accessLeftOut: dataLinkLeavesOutAccess(pageAddress()) || withSession?.accessLeftOut === true,
    };
  }

  // An agent's, a notebook's or a replay's Share (`dataset.share-link`): the dialog's link and snippets.
  const unprovide = actions === null ? () => {} : actions.provide('dataset.share-link', async (params, { signal, confirmLink }) => {
    const refusedFor = error => { throw new ActionRefused(error.message, { code: error.code, type: 'dataset.share-link' }); };
    // An address the person has not seen here is asked about before anything of it is requested.
    if (params.session !== undefined && !isSeenAddress(params.session, [sharedSessionOf(pageAddress())])) await confirmLink(params.session);
    const withSession = params.session === undefined ? sessionShown()
      : await sessionAt(params.session, signal).catch(error => (isCancellation(error) ? Promise.reject(error) : refusedFor(error)));
    const url = currentShareUrl(withSession);
    if (url === null) {
      throw new ActionRefused(
        'The dataset shown has no link that opens it for someone else (a file of this computer, a notebook\'s dataset or a server on this computer): the person shares the file itself.',
        { code: 'share-no-link', type: 'dataset.share-link' },
      );
    }
    const made = snippets(url, withSession);
    return { link: made.link, badge: made.badge, embed: made.embed, session: withSession !== null, access_left_out: made.accessLeftOut };
  });

  refresh();
  return {
    refresh,
    destroy() {
      unprovide();
      reading?.abort(cancelled('superseded', 'The dialog is gone.'));
      controller.abort();
      owner.destroy();
    },
  };
}
