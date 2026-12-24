/**
 * Page Derivation Utilities (Wildcards)
 *
 * Centralizes derived/"wildcard" page ID formats and helpers so:
 * - UI components can render derived options consistently
 * - DataLayer can resolve derived page IDs to cell indices
 * - Cache keys remain stable (derived IDs must avoid ':' and ',')
 *
 * @module shared/page-derivation-utils
 */

// NOTE: Cache keys in DataLayer use ':' and ',' as separators.
// Derived page IDs MUST NOT include these characters.

/**
 * Prefix for derived "rest of" pages (complement of a base page).
 * @type {string}
 */
const REST_OF_PAGE_PREFIX = 'restof__';

/**
 * Create a derived "rest of" page ID from a base page ID.
 * @param {string} basePageId
 * @returns {string}
 */
export function createRestOfPageId(basePageId) {
  return `${REST_OF_PAGE_PREFIX}${String(basePageId || '')}`;
}

/**
 * Check if a page ID is a derived "rest of" page ID.
 * @param {string} pageId
 * @returns {boolean}
 */
export function isRestOfPageId(pageId) {
  return typeof pageId === 'string' && pageId.startsWith(REST_OF_PAGE_PREFIX) && pageId.length > REST_OF_PAGE_PREFIX.length;
}

/**
 * Get base page ID for a "rest of" derived page ID.
 * @param {string} restOfPageId
 * @returns {string|null}
 */
export function getBasePageIdFromRestOf(restOfPageId) {
  if (!isRestOfPageId(restOfPageId)) return null;
  return restOfPageId.slice(REST_OF_PAGE_PREFIX.length);
}

/**
 * Human-readable label for a rest-of page given a base page name.
 * @param {string} basePageName
 * @returns {string}
 */
export function getRestOfPageName(basePageName) {
  const base = String(basePageName || '').trim();
  return base ? `Rest of ${base}` : 'Rest of page';
}

/**
 * Expand a list of base pages into a list including derived wildcard pages.
 *
 * The returned objects are safe for UI usage:
 * - base pages are returned as-is
 * - derived pages are new objects with:
 *   - id: derived ID
 *   - name: derived display name
 *   - _derived: metadata for internal logic
 *
 * @param {Array<{id: string, name: string}>} pages
 * @param {Object} [options]
 * @param {boolean} [options.includeRestOf=true]
 * @returns {Array<{id: string, name: string, _derived?: {kind: 'rest_of', baseId: string}}>}
 */
export function expandPagesWithDerived(pages, options = {}) {
  const { includeRestOf = true } = options;
  const basePages = Array.isArray(pages) ? pages : [];
  if (!includeRestOf || basePages.length === 0) return basePages.slice();

  const expanded = [];
  for (const page of basePages) {
    if (!page || !page.id) continue;
    expanded.push(page);

    const restId = createRestOfPageId(page.id);
    expanded.push({
      id: restId,
      name: getRestOfPageName(page.name || page.id),
      _derived: { kind: 'rest_of', baseId: page.id }
    });
  }

  return expanded;
}

/**
 * The page IDs an analysis can name: each highlight page, and the rest of it.
 *
 * @param {Array<{id: string, name: string}>} pages - The base page inventory.
 * @returns {Set<string>}
 */
export function selectablePageIdSet(pages) {
  return new Set(
    expandPagesWithDerived(pages, { includeRestOf: true }).map(page => page.id)
  );
}

/**
 * The pages compared until some are chosen: every page with cells, or, where
 * none has any, the first "Rest of" page offered that has some. What a page
 * selector shows then (and its Select all) and what an analysis holds are
 * this one rule.
 *
 * @param {Array<{id: string, _derived?: object}>} offered - The pages offered, expanded with the derived ones where those are
 * @param {(pageId: string) => number} cellCountOf
 * @returns {string[]}
 */
export function defaultPageIds(offered, cellCountOf) {
  const withCells = offered.filter(page => page._derived === undefined && cellCountOf(page.id) > 0);
  if (withCells.length > 0) return withCells.map(page => page.id);
  const rest = offered.find(page => page._derived !== undefined && cellCountOf(page.id) > 0);
  return rest === undefined ? [] : [rest.id];
}
