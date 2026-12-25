/**
 * The access of remote files behind a sign-in or an expiring link, owned by
 * the page.
 *
 * A provider that reads a file with a bearer token (Google Drive) or through
 * a pre-authenticated URL that expires (OneDrive) registers the file's
 * access here: `target({refresh})` answers the URL and headers the next
 * request goes to, `{url, headers?, expiresAt?}`. The file's resource then
 * names only `{provider, ref, stale, changed, unreadable, limited, versioned, signedIn, copy}`
 * (`stale`: statuses beyond 401 that mean the target went stale; `changed`:
 * statuses that mean the version the target names is gone, a file replaced
 * since it was opened; `unreadable`: what an answer the page is not let read
 * means at this provider, or null; `limited`: what a rate limit means at
 * this provider -- whose quota it is --, or null; `versioned`: whether the
 * provider can tell that the version the file was opened as still holds,
 * `confirmVersion`; `signedIn`: whether it is read with the person's
 * sign-in, `../link-copy.js`; `copy`: whether it is opened from this
 * browser's copy, there too), which crosses to the
 * AnnData reader worker like any plain record. The worker asks for a target
 * when it needs one (`{event: 'source-access'}`, answered by the reader
 * client from `resolveSourceAccess`), holds it in memory only, and shares it
 * across its parallel reads (`httpByteSource`'s `access`).
 *
 * A provider that names `unreadable` also says, from its own evidence,
 * whether the file is unreadable now (`unreadable.confirm()`: Google Drive
 * asks for the file's details, which answer, and one byte of it, which
 * fails): a read that gets no answer asks it (`{event: 'source-unreadable'}`,
 * answered from `confirmSourceUnreadable`) and, confirmed, fails at once in
 * the provider's words instead of after the generic repeats.
 *
 * A provider whose reads cannot name the version they read (Google Drive's
 * public reads: its API key may not read a revision, and its
 * answers carry no validator) says, from its own evidence, whether the
 * version the file was opened as still holds (`version.confirm()`: Drive
 * asks for the file's checksum again): what a reader keeps of the file
 * (`data/kept/kept-parts.js`) is filed under that version only once it is
 * confirmed (`{event: 'source-version'}`, answered from
 * `confirmSourceVersion`). False is the provider naming another version, and
 * makes every kept copy of the file stale; a provider that could not be
 * asked, or answered something other than the file's details, names none: its
 * check fails, and nothing kept is touched.
 *
 * Tokens and pre-authenticated URLs stay in memory here and in the worker:
 * never in a resource, a session, a URL, the Transfers log, the console or an
 * error.
 *
 * An access lives as long as the source that reads its file, which lets it
 * go (`releaseSourceAccessesOf`): a provider registers it only once the file
 * is described (a refusal registers none); the reading source
 * (`AnnDataFileSource`) releases it when the source is replaced or closed, or
 * its opening is not adopted; whoever took an opening releases it when the
 * opening fails before a reader took it (the link source, a catalog entry).
 * Nothing else keeps a registration, so a day of opening linked files keeps
 * only the ones open.
 *
 * @module data/sources/access
 */

import { createOpaqueId } from '../../utils/opaque-id.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { ContractError } from '../../utils/errors.js';

/** @type {Map<string, {provider: string, target: Function, confirm: Function|null, checking: Promise<boolean>|null, version: Function|null, released: Function|null}>} */
const registrations = new Map();
const revokeListeners = createListenerSet('a source access revoked');

/**
 * Register one file's access; the descriptor goes into its resource.
 *
 * @param {{provider: string, target: (request: {refresh: boolean, claims: Array<Function>, patient: boolean}) => Promise<{url: string,
 *   headers?: Object<string, string>, expiresAt?: number}>, stale?: number[], changed?: number[],
 *   unreadable?: {text: string, confirm: () => Promise<boolean>}|null, limited?: string|null,
 *   version?: {confirm: () => Promise<boolean>}|null, signedIn?: boolean, copy?: boolean, released?: (() => void)|null}} options
 *   `unreadable.text`: what an answer the page is not let read means at this
 *   provider; `unreadable.confirm()`: whether the provider's own evidence says
 *   the file is unreadable now; `limited`: a sentence saying what a rate
 *   limit means here; `version.confirm()`: whether the version the file was
 *   opened as still holds, rejecting where nothing says; `signedIn`: it is read with the person's sign-in; `copy`: the
 *   file is opened from this browser's copy (`data/link-copy.js`), and `target` fails until its host confirmed the version,
 *   and waits for that where the asker is `patient`;
 *   `released`: told once the access was let go; `target`'s `claims`: the asking reader's claims of a
 *   wait on the person its sign-in asks (`utils/person-wait.js` `awaitPerson`)
 * @returns {Readonly<{provider: string, ref: string, stale: number[], changed: number[], unreadable: string|null,
 *   limited: string|null, versioned: boolean, signedIn: boolean, copy: boolean}>}
 */
export function registerSourceAccess({ provider, target, stale = [], changed = [], unreadable = null, limited = null, version = null, signedIn = false, copy = false, released = null }) {
  if (typeof provider !== 'string' || provider === '') {
    throw new ContractError('source-access-provider', 'A source access names its provider.');
  }
  if (typeof target !== 'function') throw new ContractError('source-access-target', 'A source access needs target({refresh}).');
  for (const [name, list] of [['stale', stale], ['changed', changed]]) {
    if (!Array.isArray(list) || list.some(status => !Number.isInteger(status))) {
      throw new ContractError('source-access-statuses', `A source access ${name} list holds HTTP statuses.`);
    }
  }
  if (limited !== null && (typeof limited !== 'string' || limited.trim() === '')) {
    throw new ContractError('source-access-limited-text', 'A source access limited text is a sentence.');
  }
  if (version !== null && typeof version?.confirm !== 'function') {
    throw new ContractError('source-access-version', 'A source access version confirms itself: version.confirm().');
  }
  if (unreadable !== null) {
    if (typeof unreadable?.text !== 'string' || unreadable.text.trim() === '') {
      throw new ContractError('source-access-unreadable-text', 'A source access unreadable text is a sentence.');
    }
    if (typeof unreadable.confirm !== 'function') {
      throw new ContractError('source-access-unreadable-confirm', 'A source access that names an unreadable text confirms it: unreadable.confirm().');
    }
  }
  const ref = createOpaqueId();
  registrations.set(ref, { provider, target, confirm: unreadable?.confirm ?? null, checking: null, version: version?.confirm ?? null, released });
  return Object.freeze({
    provider,
    ref,
    stale: Object.freeze([...stale]),
    changed: Object.freeze([...changed]),
    unreadable: unreadable?.text ?? null,
    limited,
    versioned: version !== null,
    signedIn,
    copy,
  });
}

/**
 * The target one registered access answers now. `claims`: the claims of
 * the waits on the person of the reader asking (`utils/person-wait.js`
 * `createPersonWaitClaims`), so a sign-in its target asks for is the wait
 * of the action reading through that reader. `patient`: the asker waits for
 * something else beside it, so a target that may not be had yet is answered
 * once it may, not refused (`../link-copy.js`).
 *
 * @param {string} ref
 * @param {{refresh?: boolean, claims?: Array<Function>, patient?: boolean}} [options]
 * @returns {Promise<{url: string, headers?: Object<string, string>, expiresAt?: number}>}
 */
export async function resolveSourceAccess(ref, { refresh = false, claims = [], patient = false } = {}) {
  const registration = registrations.get(ref);
  if (registration === undefined) throw accessReleased();
  return registration.target({ refresh: refresh === true, claims, patient: patient === true });
}

function accessReleased() {
  return Object.assign(new Error('This file\'s access is no longer held by the page; open it again.'), { code: 'source-access-released' });
}

/**
 * Whether one registered access's provider says its file is unreadable now
 * (`unreadable.confirm()`): one check at a time, shared by every read that
 * asks while it runs. A check that fails, or an access that names none,
 * confirms nothing.
 *
 * @param {string} ref
 * @returns {Promise<boolean>}
 */
export function confirmSourceUnreadable(ref) {
  const registration = registrations.get(ref);
  if (registration === undefined || registration.confirm === null) return Promise.resolve(false);
  registration.checking ??= Promise.resolve()
    .then(() => registration.confirm())
    .then(unreadable => unreadable === true, () => false)
    .finally(() => {
      registration.checking = null;
    });
  return registration.checking;
}

/**
 * Whether the version one registered access's file was opened as still
 * holds (`version.confirm()`): false only where the provider names another.
 * Rejects where nothing says: the provider's check failed, or the page no
 * longer holds the access.
 *
 * @param {string} ref
 * @returns {Promise<boolean>}
 */
export async function confirmSourceVersion(ref) {
  const registration = registrations.get(ref);
  if (registration === undefined || registration.version === null) throw accessReleased();
  return await registration.version() === true;
}

/**
 * Let one file's access go: its target and the provider closure it holds
 * (the item, the token getter). A read still asking for it after this is told
 * to open the file again (`resolveSourceAccess`); letting go twice is nothing.
 *
 * @param {{ref: string}} descriptor - What `registerSourceAccess` returned
 */
export function releaseSourceAccess(descriptor) {
  if (typeof descriptor?.ref !== 'string') throw new ContractError('source-access-descriptor', 'A source access is released by its descriptor.');
  const registration = registrations.get(descriptor.ref);
  registrations.delete(descriptor.ref);
  registration?.released?.();
}

/**
 * Let go of every access a reader's source names: its remote file
 * (`{file}`), the files of a remote file set (`{files}`) and a store
 * folder's own (`{access}`); a source of files on this computer names none.
 *
 * @param {{file?: Object|null, files?: Map<string, Object>, access?: Object|null}|null} source
 */
export function releaseSourceAccessesOf(source) {
  for (const access of accessesOf(source)) releaseSourceAccess(access);
}

/**
 * The accesses a reader's source names.
 *
 * @param {{file?: Object|null, files?: Map<string, Object>, access?: Object|null}|null} source
 * @returns {Array<{ref: string}>}
 */
export function accessesOf(source) {
  if (source === null || typeof source !== 'object') return [];
  return [
    source.access,
    source.file?.access,
    ...(source.files instanceof Map ? [...source.files.values()].map(file => file?.access) : []),
  ].filter(access => access != null);
}

/**
 * Drop every target a reader holds for `provider` (a sign-out): the next
 * read asks the page again.
 *
 * @param {string} provider
 */
export function revokeSourceAccess(provider) {
  for (const [ref, registration] of registrations) {
    if (registration.provider !== provider) continue;
    revokeListeners.notify(ref);
  }
}

/**
 * Be told of each access revoked, by its ref.
 *
 * @param {(ref: string) => void} listener
 * @returns {() => void}
 */
export function onSourceAccessRevoked(listener) {
  return revokeListeners.add(listener);
}
