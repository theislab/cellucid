/**
 * Exact current auto-pull preference contract.
 */

import { toCacheScopeKey } from './cache-scope.js';
import { parseExactJson } from './wire-contract.js';

export const AUTO_PULL_INTERVALS_MS = Object.freeze([
  600_000,
  900_000,
  3_600_000,
]);
export const DEFAULT_AUTO_PULL_INTERVAL_MS = AUTO_PULL_INTERVALS_MS[0];

export function assertAutoPullIntervalMs(value) {
  if (!AUTO_PULL_INTERVALS_MS.includes(value)) {
    throw Object.assign(new Error(
      'Auto-pull interval must equal 600000, 900000, or 3600000 milliseconds'
    ), { code: 'auto-pull-interval' });
  }
  return value;
}

export function autoPullIntervalFromSelectValue(value) {
  if (typeof value !== 'string') {
    throw Object.assign(new Error('Auto-pull interval selection must be a string'), { code: 'auto-pull-selection' });
  }
  const interval = AUTO_PULL_INTERVALS_MS.find(
    (candidate) => `${candidate}` === value
  );
  if (interval === undefined) {
    throw Object.assign(new Error('Auto-pull interval selection is invalid'), { code: 'auto-pull-selection' });
  }
  return interval;
}

function assertCanonicalScopeKey(scopeKey) {
  if (typeof scopeKey !== 'string' || !scopeKey || /^\s|\s$/.test(scopeKey)) {
    throw Object.assign(new Error('Auto-pull preference scope must be an exact cache scope key'), { code: 'auto-pull-scope' });
  }
  const parts = scopeKey.split('|');
  if (parts.length !== 4) {
    throw Object.assign(new Error('Auto-pull preference scope must contain four segments'), { code: 'auto-pull-scope-segments' });
  }
  let datasetId;
  let ownerRepo;
  let branch;
  let userIdText;
  try {
    [datasetId, ownerRepo, branch, userIdText] = parts.map((part) =>
      decodeURIComponent(part)
    );
  } catch (cause) {
    const error = Object.assign(new Error('Auto-pull preference scope contains invalid URL encoding'), { code: 'auto-pull-scope-encoding' });
    error.cause = cause;
    throw error;
  }
  if (!/^[1-9][0-9]*$/.test(userIdText)) {
    throw Object.assign(new Error('Auto-pull preference scope user id must be canonical'), { code: 'auto-pull-scope-user' });
  }
  const userId = Number(userIdText);
  if (!Number.isSafeInteger(userId) || `${userId}` !== userIdText) {
    throw Object.assign(new Error('Auto-pull preference scope user id must be a safe integer'), { code: 'auto-pull-scope-user' });
  }
  const canonical = toCacheScopeKey({
    datasetId,
    repoRef: `${ownerRepo}@${branch}`,
    userId,
  });
  if (canonical !== scopeKey) {
    throw Object.assign(new Error('Auto-pull preference scope is not canonical'), { code: 'auto-pull-scope-canonical' });
  }
  return scopeKey;
}

function assertPreferenceEntry(value, scopeKey) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    !Object.hasOwn(value, 'enabled') ||
    !Object.hasOwn(value, 'intervalMs')
  ) {
    throw Object.assign(new Error(
      `Auto-pull preference ${JSON.stringify(scopeKey)} must contain exactly enabled and intervalMs`
    ), { code: 'auto-pull-preference-keys' });
  }
  if (typeof value.enabled !== 'boolean') {
    throw Object.assign(new Error(
      `Auto-pull preference ${JSON.stringify(scopeKey)}.enabled must be boolean`
    ), { code: 'auto-pull-preference-enabled' });
  }
  assertAutoPullIntervalMs(value.intervalMs);
  return {
    enabled: value.enabled,
    intervalMs: value.intervalMs,
  };
}

function assertAutoPullPreferences(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw Object.assign(new Error('Auto-pull preferences must be a JSON object'), { code: 'auto-pull-preferences-object' });
  }
  const entries = Object.entries(value);
  if (entries.length > 1000) {
    throw Object.assign(new Error('Auto-pull preferences must contain at most 1000 scopes'), { code: 'auto-pull-preferences-too-many' });
  }
  const output = {};
  for (const [scopeKey, entry] of entries) {
    assertCanonicalScopeKey(scopeKey);
    output[scopeKey] = assertPreferenceEntry(entry, scopeKey);
  }
  return output;
}

export function parseAutoPullPreferences(raw) {
  if (raw === null) return {};
  return assertAutoPullPreferences(
    parseExactJson(raw, { path: 'auto-pull preferences' })
  );
}

export function serializeAutoPullPreferences(value) {
  return JSON.stringify(assertAutoPullPreferences(value));
}
