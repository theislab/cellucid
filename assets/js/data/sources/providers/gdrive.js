/**
 * Google Drive files (any single-file input format: an `.h5ad`, a Zarr ZIP,
 * a `.loom`, …), read in place through the Drive API (`files.get?alt=media`
 * with `Range`), the one Google host that lets other sites read a file's
 * bytes. Drive's download pages refuse every
 * cross-site read.
 *
 * - **Shared with anyone who has the link:** read with Cellucid's public API
 *   key, no sign-in. The item and the file's first bytes are asked for
 *   together: it opens one round trip after the paste. A key-only request is
 *   CORS-safelisted, so no read pays a preflight. Google holds back
 *   downloads without a sign-in from a network that made many of them: for a
 *   while it answers them with an HTML "unusual traffic" page (HTTP 403)
 *   without CORS headers, which the page sees only as a failed request,
 *   while the file's details still answer and a request that carries a
 *   sign-in still reaches the API. A file whose first bytes are
 *   held back so opens after "[Sign in to Google]" and the file picker, as
 *   a private one. A read held back after the file opened says so as soon
 *   as Google's answers show it (`heldBackNow`: the details answer, one byte
 *   fails), as opening does.
 * - **Signed in, and the file granted to Cellucid:** read with the sign-in,
 *   public or not.
 * - **Signed in, and the file not granted yet** (a `drive.file` sign-in
 *   reads only the files the person chose for Cellucid, so Google answers
 *   any other file, public or not, "not found"): "Choose this file in
 *   Google's picker. [Open Google's picker]". The click opens Google's
 *   window (`auth/google.js`) with the picker already
 *   showing the file; one click on Select grants it and it is read with the
 *   sign-in, which Google never holds back. Nobody signed in is asked to
 *   sign in. Closed without choosing, a public file is read with the key
 *   unless Google holds it back now.
 * - **Private, shared with the person:** "Private file on Google Drive.
 *   [Sign in to Google]". The click opens Google's window, which signs in
 *   (scope `drive.file`, which grants only the files the person chooses for
 *   Cellucid) and then, in the same window, shows Google's file picker on
 *   the file when it is not granted yet: one click on Select grants it.
 *   Granted once, it opens straight away next time. Reads carry the token,
 *   which the page renews with one click when it expires (`sources/access.js`).
 *
 * Every read goes through the same byte reader whichever way it is let in:
 * the same ranges, concurrency, caches and, for a file read once (an R
 * object), the same kept copy, named by the file's id and checksum.
 *
 * Accepts `drive.google.com/file/d/<id>/…`, `drive.google.com/open?id=<id>`,
 * `drive.google.com/uc?id=<id>` (also under `/u/<n>/`, as gdown links often
 * are), `docs.google.com/uc?id=<id>`,
 * `drive.usercontent.google.com/download?id=<id>` (any of them with
 * `resourcekey=`), and `gdrive:<id>[~<resource key>]`. Folders are refused:
 * a Zarr store is thousands of files, each its own URL and request; the same
 * store as one `.zarr.zip` reads in place at the same speed.
 *
 * @module data/sources/providers/gdrive
 */

import { DataSourceError, explainedFailure } from '../../data-source.js';
import { describeRemoteFile, headBytesFor } from '../remote-file.js';
import { requestJson } from '../api-request.js';
import { registerSourceAccess, revokeSourceAccess } from '../access.js';
import { getGoogleAuth } from '../auth/google.js';
import { HEAD_BYTES, headOfFile, isUnanswered, readFileHead } from '../../../formats/io/byte-source.js';
import { openableNamesText } from '../../input-formats.js';
import { cancel, cancelled } from '../../../utils/abort.js';

const FILES = 'https://www.googleapis.com/drive/v3/files/';
const FIELDS = 'id,name,size,md5Checksum,mimeType,headRevisionId,capabilities/canDownload';
const ID = /^[A-Za-z0-9_-]{10,}$/;
const RESOURCE_KEY = /^[A-Za-z0-9_-]+$/;
const GOOGLE_APPS = 'application/vnd.google-apps.';

/** `<id>[~<resource key>]`, `folder:<id>`, `document:<id>`, or null. */
function parseDrive(input, explicit = true) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (explicit) {
    const plain = /^([A-Za-z0-9_-]+)(?:~([A-Za-z0-9_-]+))?$/.exec(text);
    if (plain !== null) return ID.test(plain[1]) ? text : null;
    if (/^(folder|document):[A-Za-z0-9_-]{10,}$/.test(text)) return text;
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  let id = null;
  if (host === 'drive.google.com') {
    const folder = /^\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)/.exec(path);
    if (folder !== null) return ID.test(folder[1]) ? `folder:${folder[1]}` : null;
    const file = /^\/(?:u\/\d+\/)?file\/d\/([A-Za-z0-9_-]+)/.exec(path);
    if (file !== null) id = file[1];
    else if (/^\/(?:u\/\d+\/)?(open|uc)\/?$/.test(path)) id = url.searchParams.get('id');
  } else if (host === 'docs.google.com') {
    const document = /^\/(?:document|spreadsheets|presentation|forms|drawings)\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]+)/.exec(path);
    if (document !== null) return ID.test(document[1]) ? `document:${document[1]}` : null;
    if (/^\/uc\/?$/.test(path)) id = url.searchParams.get('id');
  } else if (host === 'drive.usercontent.google.com') {
    if (/^\/(download|uc)\/?$/.test(path)) id = url.searchParams.get('id');
  } else {
    return null;
  }
  if (id === null || !ID.test(id)) return null;
  const key = url.searchParams.get('resourcekey');
  return key !== null && RESOURCE_KEY.test(key) ? `${id}~${key}` : id;
}

/** What a provider's `open` answers for one file. */
function opened(file) {
  return { title: file.title, file, attribution: file.attribution };
}

/**
 * A refusal written for the person (what is wrong, what to do): shown as it
 * is wherever it arrives (`explainedFailure`).
 */
function refusal(message, code, details = {}) {
  return explainedFailure(message, code, 'link', details);
}

const FOLDER_REFUSAL =
  'This link is a Google Drive folder. Cellucid opens single files from Google Drive: share the file itself ' +
  `(${openableNamesText({ layouts: ['file', 'zip'] })}) and paste its link.`;

/**
 * What a rate limit means for a public file read with Cellucid's API key
 * (Drive answers it with 403 `rateLimitExceeded`, which the byte layer asks
 * again, `isLimitAnswer`): the key's quota is shared by every visitor who
 * reads a public Drive file without a sign-in.
 */
const KEY_LIMITED =
  'Google is limiting how fast public Drive files are read through this site\'s Google API key, whose quota every ' +
  'visitor reading a public Drive file without a Google sign-in shares; reading goes on as Google allows. Signed in to ' +
  'Google (open the file again after signing in), it is read with your own account\'s quota instead.';

/** What a rate limit means for a file read with the person's Google sign-in. */
const SIGNED_LIMITED =
  'Google is limiting how fast your Google account reads Drive files for now; reading goes on as Google allows.';

/** What a download Google holds back from a page without a sign-in looks like to the page. */
const HELD_BACK =
  'Google Drive is not sending this file to this browser without a Google sign-in for now: Google holds ' +
  'back downloads without a sign-in for a while after many of them from one network (a lost connection ' +
  'looks the same to this page).';

/**
 * Whether Google holds back the file's bytes now (`HELD_BACK`), told by one
 * byte: Google answers a held-back download only after about seven seconds,
 * with a page the browser does not let this one read, so the answer is
 * waited for as long as Google takes (`signal` cancels it). A failed request
 * means held back.
 */
async function oneByteFails(media, headers, signal) {
  try {
    // Raw fetch: waits as long as Google takes (~7 s, past a stall's patience), its failure being the answer.
    const response = await globalThis.fetch(media, { headers: { ...headers, Range: 'bytes=0-0' }, cache: 'no-store', signal });
    await response.body?.cancel().catch(() => {});
    return false;
  } catch (error) {
    if (signal?.aborted) throw error;
    return true;
  }
}

/**
 * Whether the first bytes of a file whose details answered are held back:
 * the head read stalls first, or fails with no answer (`isUnanswered`), and
 * one byte confirms it (`oneByteFails`).
 */
async function heldBack(headRead, media, headers, signal) {
  if (headRead === null) return false;
  try {
    await headRead;
    return false;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (!isUnanswered(error)) return false;
  }
  return oneByteFails(media, headers, signal);
}

/** The reason a Drive API error names (`userRateLimitExceeded`, `notFound`, …), or null. */
function driveErrorReasonOf(body) {
  return body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? null;
}

/**
 * The version a Drive item names: its checksum, else its head revision, with
 * its size; `size:` (no version) when it names neither.
 */
function versionOf(item) {
  const size = Number(item?.size);
  if (typeof item?.md5Checksum === 'string' && item.md5Checksum !== '') return `md5:${item.md5Checksum}:${size}`;
  if (typeof item?.headRevisionId === 'string' && item.headRevisionId !== '') return `revision:${item.headRevisionId}:${size}`;
  return `size:${size}`;
}

/** An answer that only says the file is private, or not granted to Cellucid. */
function isPrivateAnswer(answer) {
  if (answer.status === 404) return true;
  if (answer.status !== 403) return false;
  return !['downloadQuotaExceeded', 'cannotDownloadAbusiveFile', 'dailyLimitExceeded'].includes(driveErrorReasonOf(answer.body));
}

/** The refusal of a Drive answer that is neither the file nor "private". */
function driveFailure(answer, id) {
  const reason = driveErrorReasonOf(answer.body);
  if (reason === 'downloadQuotaExceeded') {
    return refusal(
      'Google has limited downloads of this file for now. Try again later, or ask its owner to share a copy.',
      'gdrive-download-limited',
      { id, reason }
    );
  }
  if (reason === 'dailyLimitExceeded') {
    return refusal(
      'Google\'s daily limit of reads through this site\'s Google API key is spent (every visitor reading a public ' +
      'Drive file without a Google sign-in shares it). Sign in to Google to read the file with your own account, or ' +
      'try again tomorrow.',
      'gdrive-quota-spent',
      { id, reason }
    );
  }
  if (reason === 'cannotDownloadAbusiveFile') {
    return refusal(
      'Google has flagged this file, and only its owner can download it.',
      'gdrive-flagged',
      { id, reason }
    );
  }
  if (answer.status === 400 && /key/i.test(String(reason ?? answer.body?.error?.message ?? ''))) {
    return refusal(
      'Google Drive is not configured correctly on this site: Google refused its API key.',
      'gdrive-key-refused',
      { id, reason }
    );
  }
  return new DataSourceError(
    `Google Drive could not read the file (HTTP ${answer.status}${reason ? `, ${reason}` : ''}).`,
    'gdrive-http-error',
    'link',
    { id, status: answer.status, reason }
  );
}

/**
 * The Drive provider, given its Google sign-in (`auth/google.js`).
 *
 * @param {{google?: ReturnType<import('../auth/google.js').createGoogleAuth>}} [options]
 */
export function createDriveProvider({ google = null } = {}) {
  const auth = () => google ?? getGoogleAuth();

  /** Headers every request of one file carries: its resource key, when its link had one. */
  function keyHeaders(id, resourceKey) {
    return resourceKey === null ? {} : { 'X-Goog-Drive-Resource-Keys': `${id}/${resourceKey}` };
  }

  function urls(id, signedIn) {
    const key = signedIn ? '' : `&key=${encodeURIComponent(auth().apiKey)}`;
    return {
      metadata: `${FILES}${encodeURIComponent(id)}?fields=${encodeURIComponent(FIELDS)}&supportsAllDrives=true${key}`,
      media: `${FILES}${encodeURIComponent(id)}?alt=media&supportsAllDrives=true${key}`,
    };
  }

  function headersOf(id, resourceKey, token) {
    return {
      ...keyHeaders(id, resourceKey),
      ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
    };
  }

  /**
   * The file's first bytes, asked once: a failure is told apart by the
   * caller (`heldBack`), not repeated. `token` null: with the API key.
   */
  function readHead(id, resourceKey, token, signal) {
    const headers = headersOf(id, resourceKey, token);
    // Its whole head, or one byte when this browser keeps the file's parts
    // (`headBytesFor`: a shorter head is no head, `headOfFile`).
    const head = headBytesFor(`gdrive:${id}`).then(length => readFileHead(urls(id, token !== null).media, length, {
      signal,
      once: true,
      fetchImpl: (url, init) => globalThis.fetch(url, { ...init, headers: { ...init.headers, ...headers } }),
    }));
    head.catch(() => {});
    return head;
  }

  /**
   * The item and, beside it, the file's first bytes: `{answer, head}`.
   * `token` null: with the API key (no preflight).
   */
  function ask(id, resourceKey, token, signal, { withHead = true } = {}) {
    const early = new AbortController();
    const earlySignal = signal === null ? early.signal : AbortSignal.any([signal, early.signal]);
    const head = withHead ? readHead(id, resourceKey, token, earlySignal) : null;
    const answer = requestJson(urls(id, token !== null).metadata, {
      label: 'Google Drive',
      headers: headersOf(id, resourceKey, token),
      signal,
    });
    return { answer, head, stop: reason => early.abort(reason) };
  }

  /** The file's entry from a Drive item that answered. */
  async function describe(id, resourceKey, item, headRead, accessOf, signal, onStep) {
    if (item.mimeType === `${GOOGLE_APPS}folder`) {
      throw refusal(FOLDER_REFUSAL, 'gdrive-folder', { id });
    }
    if (typeof item.mimeType === 'string' && item.mimeType.startsWith(GOOGLE_APPS)) {
      throw refusal(
        `${item.name ?? 'This file'} is a Google document, not a file Cellucid opens. Share ` +
        `${openableNamesText({ layouts: ['file', 'zip'] })} and paste its link.`,
        'gdrive-document',
        { id, mimeType: item.mimeType }
      );
    }
    if (item.capabilities?.canDownload === false) {
      throw refusal(
        `The owner of ${item.name ?? 'this file'} has turned off downloading for it, so it cannot be read.`,
        'gdrive-download-off',
        { id }
      );
    }
    const size = Number(item.size);
    let head = null;
    if (headRead !== null && Number.isSafeInteger(size)) {
      try {
        head = headOfFile(await headRead, size, HEAD_BYTES);
      } catch (error) {
        if (signal?.aborted) throw error;
      }
    }
    const file = await describeRemoteFile({
      // The display link: what the Transfers log and messages name. Reads
      // go to the access target (with the key, or the token).
      url: `${FILES}${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`,
      id: `gdrive:${id}`,
      name: String(item.name ?? ''),
      size: Number.isSafeInteger(size) ? size : null,
      head,
      // A validator only where Drive states one (a checksum, a revision):
      // without one the file has no version (`size:`), never a probe of its
      // display link, which only its access reads.
      version: versionOf(item),
      attribution: { title: String(item.name ?? id), url: `https://drive.google.com/file/d/${id}/view` },
      signal,
      onStep,
    });
    // Registered once the file is described: a refused file holds none
    // (`sources/access.js`).
    return { ...file, resource: Object.freeze({ ...file.resource, access: accessOf() }) };
  }

  /**
   * Whether Google holds back a public file's bytes now, from Google's own
   * answers: the file's details answer while one byte of it fails
   * (`oneByteFails`). Details that fail too are a lost connection, not a
   * hold. Either answer that rules the hold out settles it at once.
   */
  function heldBackNow(id, resourceKey) {
    const { metadata, media } = urls(id, false);
    const headers = keyHeaders(id, resourceKey);
    const settled = new AbortController();
    const details = requestJson(metadata, {
      label: 'Google Drive',
      headers,
      signal: settled.signal,
    }).then(answer => answer.ok, () => false);
    const bytes = oneByteFails(media, headers, settled.signal).catch(() => false);
    return new Promise(resolve => {
      let held = 0;
      const told = yes => {
        if (!yes) {
          resolve(false);
          cancel(settled, 'superseded', 'Google answered: not held back.');
        } else if (++held === 2) {
          resolve(true);
        }
      };
      details.then(told);
      bytes.then(told);
    });
  }

  /**
   * Whether the version a file was opened as (`versionOf` its item) is still
   * the file's: its item asked again (with the key, or the sign-in).
   */
  async function versionHolds(id, resourceKey, token, item) {
    const answer = await requestJson(urls(id, token !== null).metadata, {
      label: 'Google Drive',
      headers: headersOf(id, resourceKey, token),
      cache: 'no-cache',
    });
    if (!answer.ok) throw driveFailure(answer, id);
    // An item names its size; a web page in its place names no version.
    if (answer.body?.size === undefined) {
      throw new DataSourceError(
        'Google Drive answered with something other than the file\'s details (a sign-in or error page).',
        'gdrive-no-item',
        'link',
        { id, status: answer.status }
      );
    }
    return versionOf(answer.body) === versionOf(item);
  }

  /**
   * The reads of a public file: the API key, no sign-in. The key may not
   * read a revision (Drive answers 401), and Drive's answers carry
   * no validator, so the version opened is confirmed by its item before
   * anything read of it is kept under it (`version`, `sources/access.js`).
   */
  function publicAccess(id, resourceKey, item) {
    const { media } = urls(id, false);
    return registerSourceAccess({
      provider: 'gdrive',
      target: async () => ({ url: media, headers: keyHeaders(id, resourceKey) }),
      limited: KEY_LIMITED,
      version: { confirm: () => versionHolds(id, resourceKey, null, item) },
      unreadable: {
        // Opened again, the file is read with the person's Google account,
        // which Google lets through: after a sign-in, or straight from the
        // picker when signed in already.
        text: `${HELD_BACK} Open the file again to read it with your Google account, or try again in a few minutes.`,
        confirm: () => heldBackNow(id, resourceKey),
      },
    });
  }

  /**
   * The reads of a file opened signed in: the token, renewed with one click
   * when it expires. They read the revision the item named
   * (`revisions/<headRevisionId>?alt=media`), whose bytes never change: a
   * file replaced since it opened is not read under the version it opened
   * as, and a revision gone (404) fails the read as changed. A read carrying
   * the token is preflighted; each request in flight goes to its own stable
   * URL (`lane`, a query parameter Drive ignores: `byte-source.js`), so the
   * browser keeps every lane's preflight instead of asking one per request.
   * Drive's downloads are never reusable from a cache (`private, max-age=0,
   * must-revalidate`, no validators). An item naming no revision (none of the
   * files Cellucid opens lacks one) is read as it is now, its version
   * confirmed before anything read is kept under it, as a public file's.
   */
  function signedAccess(id, resourceKey, item) {
    const revision = typeof item?.headRevisionId === 'string' && item.headRevisionId !== '' ? item.headRevisionId : null;
    const media = revision === null
      ? urls(id, true).media
      : `${FILES}${encodeURIComponent(id)}/revisions/${encodeURIComponent(revision)}?alt=media`;
    let given = null;
    return registerSourceAccess({
      provider: 'gdrive',
      target: async ({ refresh, claims }) => {
        const google = auth();
        if (refresh && given !== null) google.refused(given);
        given = google.validToken() ?? await google.authorize({
          kind: 'expired',
          text: 'Google sign-in expired. Reading this file goes on once you sign in again.',
          claims,
        });
        return { url: media, headers: { ...keyHeaders(id, resourceKey), Authorization: `Bearer ${given}` }, lane: 'lane' };
      },
      signedIn: true,
      changed: revision === null ? [] : [404],
      limited: SIGNED_LIMITED,
      version: revision === null ? { confirm: () => versionHolds(id, resourceKey, auth().validToken(), item) } : null,
    });
  }

  /**
   * One question of Drive about a file, with a sign-in: `{answer, head}` (its
   * item and its first bytes) when the sign-in reads it; `'expired'` when
   * Google refused the sign-in, which is forgotten here; `'private'` when
   * the sign-in does not read the file (not granted to Cellucid yet, or not
   * shared with the account). Any other answer is the file's failure, thrown.
   */
  async function askSignedIn(id, resourceKey, token, signal) {
    const request = ask(id, resourceKey, token, signal);
    const answer = await request.answer;
    if (answer.ok) return { answer, head: request.head };
    request.stop(cancelled('superseded', 'The file is not readable yet.'));
    if (answer.status === 401) {
      auth().refused(token);
      return 'expired';
    }
    if (!isPrivateAnswer(answer)) throw driveFailure(answer, id);
    return 'private';
  }

  /**
   * Open a file signed in: granted already, or signed in for and granted
   * now, in Google's window (`auth/google.js` `inWindow`): one click opens
   * it, and it signs in, shows Google's file picker, or both, as the file
   * needs.
   *
   * @param {string} id - The file's id
   * @param {string|null} resourceKey - Its resource key, when its link has one
   * @param {AbortSignal|null} signal
   * @param {((text: string) => void)|null} onStep - Told each wait by name
   * @param {{text: string, notGrantedTo?: string|null, readPublic?: (() => Promise<Object|null>)|null}} reasons
   *   `text`: why a sign-in is asked for, when nobody is signed in;
   *   `notGrantedTo`: the token Google just answered "not found" for this
   *   file (not granted to Cellucid yet), so with it the picker is offered
   *   at once; `readPublic()`: the file is public, and read with the key
   *   when the picker is closed without choosing it (null when Google holds
   *   it back now)
   */
  async function openSignedIn(id, resourceKey, signal, onStep, { text, notGrantedTo = null, readPublic = null }) {
    const google = auth();
    const read = granted => describe(
      id, resourceKey, granted.answer.body ?? {}, granted.head,
      () => signedAccess(id, resourceKey, granted.answer.body ?? {}), signal, onStep
    );
    // Signed in, and perhaps granted already: asked with no window.
    const held = google.validToken();
    /** @type {'signed-out'|'expired'|'private'} */
    let needs = held === null ? 'signed-out' : 'private';
    if (held !== null && held !== notGrantedTo) {
      onStep?.('Reading the file\'s details on Google Drive');
      const asked = await askSignedIn(id, resourceKey, held, signal);
      if (typeof asked !== 'string') return read(asked);
      needs = asked;
    }
    // What the window ends with is told apart here, outside the step: only
    // a sign-in that did not finish offers the step's button again.
    const outcome = /** @type {{granted?: Object, failed?: unknown, notPicked?: unknown}} */ (await google.inWindow({
      kind: needs === 'private' ? 'pick' : needs === 'expired' ? 'expired' : 'sign-in',
      text: needs === 'private'
        ? 'Choose this file in Google\'s picker.'
        : needs === 'expired' ? 'Google sign-in expired.' : text,
      subject: id,
      signal,
    }, async googleWindow => {
      let token = google.validToken();
      let notGranted = needs === 'private';
      let picked = false;
      for (;;) {
        if (token === null) {
          onStep?.('Waiting for you to sign in to Google');
          token = await googleWindow.signIn();
        }
        if (!notGranted) {
          onStep?.('Reading the file\'s details on Google Drive');
          let asked;
          try {
            asked = await askSignedIn(id, resourceKey, token, signal);
          } catch (error) {
            return { failed: error };
          }
          if (typeof asked !== 'string') return { granted: asked };
          if (asked === 'expired') {
            token = null;
            continue;
          }
          if (picked) {
            return {
              failed: refusal(
                'Your Google account cannot open this file: it was not shared with you, or the link is wrong. ' +
                'Ask its owner to share it with your Google account.',
                'gdrive-not-shared',
                { id }
              ),
            };
          }
        }
        notGranted = false;
        // Not granted to Cellucid yet: Google's picker, already on this file.
        onStep?.('Choose the file in Google\'s file picker (Select) to let Cellucid read it');
        let chosen;
        try {
          chosen = await googleWindow.pick(id);
        } catch (error) {
          if (error?.code !== 'drive-no-file-picked') throw error;
          return { notPicked: error };
        }
        picked = true;
        if (chosen !== id) {
          return {
            failed: refusal(
              'A different file was chosen in Google\'s file picker. Choose the file the link names.',
              'gdrive-other-file-picked',
              { id }
            ),
          };
        }
      }
    }));
    if (outcome.granted !== undefined) return read(outcome.granted);
    if (outcome.failed !== undefined) throw outcome.failed;
    // The picker was closed without the file: a public one is read with the
    // key, unless Google holds its downloads back now.
    if (readPublic === null) throw outcome.notPicked;
    onStep?.('Reading the file\'s details on Google Drive');
    const file = await readPublic();
    if (file !== null) return file;
    throw refusal(
      `${HELD_BACK} Choose the file in Google's file picker to read it with your Google account, or try ` +
      'again in a few minutes.',
      'gdrive-held-back',
      { id }
    );
  }

  async function signIn() {
    return auth().authorize({ kind: 'sign-in' });
  }

  function signOut() {
    auth().signOut();
    revokeSourceAccess('gdrive');
  }

  return Object.freeze({
    id: 'gdrive',
    label: 'Google Drive',
    capabilities: Object.freeze({
      folders: false,
      private: 'sign-in',
      public: false,
      versions: false,
      write: false,
    }),
    auth: Object.freeze({
      signIn,
      signOut,
      authorize: () => auth().validToken(),
      connection: () => auth().connection(),
    }),
    match(input, { explicit = true } = {}) {
      return parseDrive(input, explicit);
    },
    /** A file without its link-share resource key, which grants access to it. */
    publicValue(value) {
      return value.split('~')[0];
    },
    async open(value, { signal = null, onStep = null } = {}) {
      const parsed = parseDrive(value);
      if (parsed === null) {
        throw refusal(`"${value}" is not a Google Drive file link.`, 'gdrive-link-form', { input: value });
      }
      if (parsed.startsWith('folder:')) throw refusal(FOLDER_REFUSAL, 'gdrive-folder', { input: value });
      if (parsed.startsWith('document:')) {
        throw refusal(
          `This link is a Google document, not a file Cellucid opens. Share ${openableNamesText({ layouts: ['file', 'zip'] })} and paste its link.`,
          'gdrive-document',
          { input: value }
        );
      }
      const [id, resourceKey = null] = parsed.split('~');
      const google = auth();
      const notConfigured = google.whyNoPublicAccess();
      if (notConfigured !== null) throw refusal(notConfigured, 'gdrive-not-configured', { input: value });
      // Shared with anyone: the key alone reads it. When a sign-in is held,
      // the signed-in item is asked for beside it (a granted file then opens
      // in the same round trips); the head is read once, signed in when that
      // is possible, since its bytes are the same either way.
      const token = google.validToken();
      const open = ask(id, resourceKey, null, signal, { withHead: token === null });
      const signed = token === null ? null : ask(id, resourceKey, token, signal);
      signed?.answer.catch(() => {});
      const answer = await open.answer.catch(error => {
        signed?.stop(error);
        throw error;
      });
      if (!answer.ok) {
        open.stop(cancelled('superseded', 'The file is not public.'));
        if (!isPrivateAnswer(answer)) {
          signed?.stop(cancelled('superseded', 'The file cannot be read.'));
          throw driveFailure(answer, id);
        }
      }
      // Granted to Cellucid: read with the sign-in, which Google lets
      // through where it holds back downloads without one.
      let notGrantedTo = null;
      if (signed !== null) {
        // A sign-in that fails here is asked for again below, when it is needed.
        const signedAnswer = await signed.answer.catch(() => null);
        if (signedAnswer?.ok === true) {
          return opened(await describe(id, resourceKey, signedAnswer.body ?? {}, signed.head, () => signedAccess(id, resourceKey, signedAnswer.body ?? {}), signal, onStep));
        }
        signed.stop(cancelled('superseded', 'The file is not granted yet.'));
        if (signedAnswer?.status === 401) google.refused(token);
        else if (signedAnswer !== null && isPrivateAnswer(signedAnswer)) notGrantedTo = token;
      }
      /** A public file read with the key, or null when Google holds its downloads back now. */
      let readPublic = !answer.ok ? null : async () => {
        // Its head was read beside the item only when nobody was signed in.
        const head = open.head ?? readHead(id, resourceKey, null, signal);
        if (await heldBack(head, urls(id, false).media, keyHeaders(id, resourceKey), signal)) return null;
        return describe(id, resourceKey, answer.body ?? {}, head, () => publicAccess(id, resourceKey, answer.body ?? {}), signal, onStep);
      };
      if (readPublic !== null && google.validToken() === null) {
        const file = await readPublic();
        if (file !== null) return opened(file);
        // Held back now: asking again after the picker would only repeat it.
        readPublic = null;
      }
      const noSignIn = google.whyNoSignIn();
      if (noSignIn !== null) {
        throw answer.ok
          ? refusal(
            `${HELD_BACK} Try again in a few minutes, or download the file from Google Drive and open it with ` +
            `Open… › File…. ${noSignIn}`,
            'gdrive-held-back',
            { input: value }
          )
          : refusal(
            `This file is private on Google Drive, or the link is wrong. ${noSignIn}`,
            'gdrive-private',
            { input: value }
          );
      }
      return opened(await openSignedIn(id, resourceKey, signal, onStep, {
        text: answer.ok ? 'Google Drive sends this file only with a Google sign-in for now.' : 'Private file on Google Drive.',
        notGrantedTo,
        readPublic,
      }));
    },
  });
}

export default createDriveProvider();
