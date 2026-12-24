/**
 * @fileoverview What the person has published to the connected repository,
 * as this browser last saw it, and what of their own work is not published
 * yet.
 *
 * - **The published view** of the person's own file (the open dataset's
 *   section and the profile) is kept per cache scope in this browser
 *   (`cache-scope.js` `toPublishedViewKey`) with the SHA it was read at: set
 *   by every Pull (the own file pulled, or none) and every Publish (the view
 *   written). It counts only while that SHA is the one the session knows for
 *   the file (`session.getRemoteFileShas()`), so a cleared cache or a Publish
 *   from another device makes it unknown until the next Pull, never wrong.
 * - **The repository's settings and merges** (`annotations/config.json`, the
 *   open dataset's part of `annotations/moderation/merges.json`) are kept
 *   beside it the same way, each under its own SHA: what an author's changes
 *   here are told from, by the "not published" line and by a Pull
 *   (`community-annotations/author-changes.js`).
 * - **What is not published** (`pendingChangesOf`): the person's own view
 *   now (`session.buildUserFileDocument`) against the published view, item
 *   by item (a vote, a suggestion, a comment, a deletion, the profile), and,
 *   for an author, the repository settings and merges against the
 *   repository's. The panel says it in one line ("3 changes not published ·
 *   Publish"), and an agent's `annotation.publish` says it in its question
 *   (only its votes and suggestions are published; the rest stays here).
 * - **What an agent publishes**: the file as published plus its votes and
 *   suggestions (`withChanges`), the votes set here too (`setMyVote`), or
 *   one refusal for all it may not (`refusedTogether`).
 *
 * @module ui/modules/community-annotation/published-baseline
 */

import { ActionRefused } from '../../../actions/dispatcher.js';
import { toPublishedViewKey } from '../../../community-annotations/cache-scope.js';
import { ANNOTATION_MERGES_PATH } from '../../../community-annotations/file-cache.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { webStorage } from '../../../../utils/web-storage.js';

/** The person's own file path in the repository. */
export function ownUserFilePath(githubUserId) {
  return `annotations/users/ghid_${githubUserId}.json`;
}

const CONFIG_PATH = 'annotations/config.json';

function storage() {
  return webStorage('localStorage');
}

/** The record read last and the text it was read from: every render asks, and a record is parsed once. */
let read = { text: null, record: null };

/** What is kept for one cache scope, or null: read only. */
function kept(scope) {
  const key = toPublishedViewKey(scope);
  if (key === null) return null;
  try {
    const text = storage()?.getItem(key) ?? null;
    if (text === null) return null;
    if (text !== read.text) read = { text, record: JSON.parse(text) };
    return read.record;
  } catch {
    return null;
  }
}

/** Keep `parts` for one cache scope, beside what is kept of the others. */
function keep(scope, parts) {
  const key = toPublishedViewKey(scope);
  if (key === null) return;
  try {
    storage()?.setItem(key, JSON.stringify({ ...kept(scope), ...parts }));
  } catch {
    // A browser that keeps no site data: the line stays unknown after a reload.
  }
}

/**
 * Keep the published view of the person's own file for one cache scope.
 * @param {{datasetId: string, repoRef: string, userId: number}} scope
 * @param {{sha: string|null, view: object|null}} baseline - `sha` null and
 *   `view` null: nothing is published yet
 */
export function setPublishedBaseline(scope, { sha, view }) {
  keep(scope, { sha: sha ?? null, view: view ?? null });
}

/**
 * The published view of the person's own file, or undefined when this
 * browser does not know it (no Pull since its cache was cleared, or the file
 * changed since): `null` when nothing is published yet.
 * @param {{datasetId: string, repoRef: string, userId: number}} scope
 * @param {Record<string, string>} remoteShas - the session's known SHAs
 * @returns {object|null|undefined}
 */
export function publishedBaseline(scope, remoteShas) {
  if (!Number.isSafeInteger(scope?.userId)) return undefined;
  const record = kept(scope);
  const known = remoteShas?.[ownUserFilePath(scope.userId)] ?? null;
  if (record?.view === undefined || record.sha !== known) return undefined;
  return record.view;
}

/** Forget the published view of one cache scope (the person's file could not be read). */
export function clearPublishedBaseline(scope) {
  keep(scope, { sha: undefined, view: undefined });
}

/**
 * Keep the repository's settings, its merges or both for one cache scope, as
 * a Pull read them or a Publish wrote them; one not given stays as kept.
 * @param {{datasetId: string, repoRef: string, userId: number}} scope
 * @param {{config?: {sha: string, document: object}, merges?: {sha: string|null, list: object[]}|null}} parts -
 *   `merges`: the open dataset's (`sha` null: the repository has no merges
 *   file), or null when its file could not be read
 */
export function setRepositoryBaseline(scope, parts) {
  keep(scope, parts);
}

/**
 * The repository's settings and merges as this browser was last in step with
 * them, each undefined when not known.
 * @param {{datasetId: string, repoRef: string, userId: number}} scope
 * @param {Record<string, string>} remoteShas - the session's known SHAs
 * @returns {{config: object|undefined, merges: object[]|undefined}}
 */
export function repositoryBaseline(scope, remoteShas) {
  const { config, merges } = kept(scope) ?? {};
  return {
    config: config && config.sha === remoteShas?.[CONFIG_PATH] ? config.document : undefined,
    merges: merges && merges.sha === (remoteShas?.[ANNOTATION_MERGES_PATH] ?? null) ? merges.list : undefined,
  };
}

/** JSON with every object's keys in code-unit order, so two equal values read the same whatever order built them. */
function canonical(value) {
  return JSON.stringify(value ?? null, (_key, item) => (item !== null && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
    : item));
}

/** Whether two JSON values are equal, whatever order their keys were built in. */
export function sameJson(left, right) {
  return canonical(left) === canonical(right);
}

/** How many keys of two records differ (added, removed or changed). */
function differingKeys(left = {}, right = {}) {
  let count = 0;
  for (const key of new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})])) {
    if (canonical(left?.[key]) !== canonical(right?.[key])) count += 1;
  }
  return count;
}

/** Suggestions by id, from `{bucket: Suggestion[]}`. */
function suggestionsById(record = {}) {
  const out = {};
  for (const list of Object.values(record ?? {})) {
    for (const suggestion of list ?? []) out[suggestion.id] = suggestion;
  }
  return out;
}

/** Comments by suggestion id and comment id. */
function commentsById(record = {}) {
  const out = {};
  for (const [suggestionId, list] of Object.entries(record ?? {})) {
    for (const comment of list ?? []) out[`${suggestionId}\u0000${comment.id}`] = comment;
  }
  return out;
}

function deletedIds(record = {}) {
  const out = {};
  for (const [bucket, ids] of Object.entries(record ?? {})) {
    for (const id of ids ?? []) out[`${bucket}\u0000${id}`] = true;
  }
  return out;
}

const PROFILE_FIELDS = Object.freeze(['displayName', 'title', 'orcid', 'linkedin']);

/**
 * What of the person's own work is not published: each kind counted item by
 * item. `published` undefined (not known) gives null.
 *
 * @param {{local: object, published: object|null|undefined, settingsChanged?: boolean, mergesChanged?: number}} input -
 *   `local` and `published`: user-document views (`assertUserDocument`);
 *   `settingsChanged`: an author's repository settings differ from the
 *   repository's; `mergesChanged`: how many merges an author changed
 * @returns {{votes: number, suggestions: number, comments: number, deletions: number, profile: number,
 *   settings: number, merges: number, total: number}|null}
 */
export function pendingChangesOf({ local, published, settingsChanged = false, mergesChanged = 0 }) {
  if (published === undefined || local === null || local === undefined) return null;
  const base = published ?? {};
  const counts = {
    votes: differingKeys(local.votes, base.votes),
    suggestions: differingKeys(suggestionsById(local.suggestions), suggestionsById(base.suggestions)),
    comments: differingKeys(commentsById(local.comments), commentsById(base.comments)),
    deletions: differingKeys(deletedIds(local.deletedSuggestions), deletedIds(base.deletedSuggestions)),
    profile: PROFILE_FIELDS.some(field => (local[field] ?? '') !== (base[field] ?? '')) ? 1 : 0,
    settings: settingsChanged ? 1 : 0,
    merges: mergesChanged,
  };
  counts.total = counts.votes + counts.suggestions + counts.comments + counts.deletions + counts.profile + counts.settings + counts.merges;
  return counts;
}

/** Two lists of moderation merges compared as sets keyed by bucket and merged suggestion: how many differ. */
export function differingMerges(local = [], published = []) {
  const key = merge => `${merge.datasetId ?? ''}\u0000${merge.bucket}\u0000${merge.fromSuggestionId}`;
  const left = Object.fromEntries((local ?? []).map(merge => [key(merge), merge]));
  const right = Object.fromEntries((published ?? []).map(merge => [key(merge), merge]));
  return differingKeys(left, right);
}

const KIND_WORDS = Object.freeze([
  ['votes', 'vote', 'votes'],
  ['suggestions', 'suggestion', 'suggestions'],
  ['comments', 'comment', 'comments'],
  ['deletions', 'deletion', 'deletions'],
  ['profile', 'profile change', 'profile changes'],
  ['settings', 'repository setting change', 'repository setting changes'],
  ['merges', 'merge', 'merges'],
]);

/** "3 changes not published", or null when none (or not known). */
export function pendingLine(counts) {
  if (counts === null || counts.total === 0) return null;
  return `${formatCountOf(counts.total, 'change')} not published`;
}

/** The pending changes in words, kind by kind: "2 votes, 1 suggestion". */
export function pendingDetail(counts) {
  if (counts === null) return '';
  return KIND_WORDS
    .filter(([kind]) => counts[kind] > 0)
    .map(([kind, one, many]) => formatCountOf(counts[kind], one, many))
    .join(', ');
}

/**
 * What an agent's `annotation.publish` is refused with when any of its
 * changes is: every refusal said, each after the change it is about.
 * Refusals of one kind keep that kind, by the first one's code, so a caller
 * that acts on the kind (`unavailable`: ask again later) still can; kinds
 * that differ are `community-several-refusals`.
 *
 * @param {Array<{what: string|null, error: ActionRefused}>} problems - at
 *   least one; `what`: the change refused, null for a refusal of several
 * @param {{type: string, changes: number}} call - its action, and how many changes it asked for
 * @returns {ActionRefused}
 */
export function refusedTogether(problems, { type, changes }) {
  const kinds = new Set(problems.map(problem => problem.error.kind));
  const said = problems.map(({ what, error }) => (what === null ? error.marked : `${what}: ${error.marked}`));
  return new ActionRefused(
    `${said.join(' ')}${changes > 1 ? ' Nothing of this call was published.' : ''}`,
    { code: kinds.size === 1 ? problems[0].error.code : 'community-several-refusals', type },
  );
}

/**
 * Set the person's vote on one suggestion to `direction` (null takes it
 * back), whatever it is now: `session.vote` toggles, as the voting dialog's
 * ▲ and ▼ do, so the vote is read right before it is given.
 *
 * @param {object} session - the community annotation session
 * @param {{fieldKey: string, category: string, suggestionId: string, direction: 'up'|'down'|null}} vote
 */
export function setMyVote(session, { fieldKey, category, suggestionId, direction }) {
  const standing = session.getMyVoteDirect(fieldKey, category, suggestionId);
  if (standing === direction) return;
  session.vote(fieldKey, category, suggestionId, direction ?? standing);
}

/**
 * The person's view of the open dataset as published now plus the given
 * votes and suggestions of theirs and nothing else: what an agent's
 * `annotation.publish` writes, in one commit (`pushMyUserFile` composes it
 * with the file as published now). Each suggestion comes with the person's
 * upvote, as the voting dialog adds one; then each vote is set (`null`
 * takes it back). The view as published comes back unchanged (the same
 * object) when nothing changes, so nothing is written.
 *
 * @param {object|null} published - the view published now, null when the person has no file
 * @param {{githubUserId: number, login: string,
 *   votes?: Array<{suggestionId: string, direction: 'up'|'down'|null}>,
 *   suggestions?: Array<{bucket: string, suggestion: object}>, now?: string}} changes -
 *   `bucket`: a suggestion's bucket key; `suggestion`: as the user file holds it
 * @returns {object} a user-document view (`assertUserDocument`)
 */
export function withChanges(published, { githubUserId, login, votes = [], suggestions = [], now = new Date().toISOString() }) {
  const base = published ?? {
    version: 1,
    username: `ghid_${githubUserId}`,
    githubUserId,
    ...(login ? { login } : {}),
    updatedAt: now,
    suggestions: {},
    votes: {},
  };
  const nextSuggestions = { ...base.suggestions };
  const nextVotes = { ...base.votes };
  let changed = false;
  for (const { bucket, suggestion } of suggestions) {
    const list = nextSuggestions[bucket] ?? [];
    if (list.some(entry => entry.id === suggestion.id)) continue;
    nextSuggestions[bucket] = [...list, suggestion];
    nextVotes[suggestion.id] = 'up';
    changed = true;
  }
  for (const { suggestionId, direction } of votes) {
    if ((nextVotes[suggestionId] ?? null) === direction) continue;
    if (direction === null) delete nextVotes[suggestionId];
    else nextVotes[suggestionId] = direction;
    changed = true;
  }
  if (!changed) return base;
  return { ...base, updatedAt: now, suggestions: nextSuggestions, votes: nextVotes };
}
