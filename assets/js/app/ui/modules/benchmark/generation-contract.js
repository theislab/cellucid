/**
 * @fileoverview Exact message contract for off-thread synthetic generation.
 *
 * Shared by the benchmark harness and its generation worker so neither side
 * can invent a field the other does not publish.
 *
 * It also owns the point-count bounds, because the control and the validators
 * would otherwise state different rules (`#benchmark-count` advertising
 * 1,000–50,000,000, `assertSyntheticCount` accepting one point and no
 * ceiling): `dev/benchmark.js` imports the bounds, `index.html` declares
 * them, and `benchmark-generation-contract.test.mjs` fails when the markup drifts.
 *
 * Each refusal is a `ContractError` whose code names the rule broken.
 *
 * @module app/ui/modules/benchmark/generation-contract
 */

import { ContractError } from '../../../../utils/errors.js';

/** Patterns the generation worker can produce. */
export const SYNTHETIC_PATTERNS = Object.freeze([
  'atlas',
  'batches',
  'clusters',
  'flatumap',
  'glb',
  'octopus',
  'spirals',
  'uniform'
]);

/** Patterns whose source data is fetched rather than computed. */
export const FETCHED_PATTERNS = Object.freeze(['glb']);

/**
 * Smallest synthetic dataset the benchmark builds.
 *
 * One point is a complete dataset: the renderer publishes it and the
 * determinism tests generate a few dozen. Anything above one would reject
 * counts the rest of the system accepts.
 */
export const MIN_SYNTHETIC_COUNT = 1;

/**
 * Largest synthetic dataset the benchmark builds.
 *
 * This is the point-count control's own advertised ceiling, made binding.
 *
 * It is a declared limit of the generator, not of the renderer: per-point
 * textures are layered, so the renderer addresses at least 2^34 points.
 *
 * Memory, not the texture, is what a request near this ceiling actually meets
 * first. The two source arrays scale as at most 16 bytes per point — Float32
 * positions (4 bytes per embedding axis, 12 for a 3-D pattern) plus Uint8
 * RGBA — so 50,000,000 3-D points is 800 MB, and 250,000,000 is 4 GB, before
 * the state's per-point arrays or any GPU copy. A request that cannot be
 * allocated therefore fails as an allocation error, which is the honest outcome:
 * the ceiling that binds on a given machine is its memory, and clamping the
 * control to one machine's memory would misreport it as the product's limit.
 *
 * Raising this constant raises it everywhere — the control, both validators and
 * the worker boundary all read this one value — so `index.html` and
 * `benchmark-generation-contract.test.mjs` are kept in step with it.
 */
export const MAX_SYNTHETIC_COUNT = 250_000_000;

/**
 * @param {unknown} pattern - Candidate pattern name.
 * @returns {string} The exact pattern name.
 */
export function assertSyntheticPattern(pattern) {
  if (!SYNTHETIC_PATTERNS.includes(pattern)) {
    throw new ContractError('synthetic-pattern',
      `Synthetic pattern must be one of ${SYNTHETIC_PATTERNS.join(', ')}; ` +
      `received ${String(pattern)}.`
    );
  }
  return pattern;
}

/**
 * @param {unknown} count - Candidate point count.
 * @returns {number} The exact point count.
 */
export function assertSyntheticCount(count) {
  if (
    !Number.isSafeInteger(count) ||
    count < MIN_SYNTHETIC_COUNT ||
    count > MAX_SYNTHETIC_COUNT
  ) {
    throw new ContractError('synthetic-count',
      `Synthetic point count must be one integer between ` +
      `${MIN_SYNTHETIC_COUNT} and ${MAX_SYNTHETIC_COUNT}; ` +
      `received ${String(count)}.`
    );
  }
  return count;
}

/**
 * Whether `value` is a URL that stands alone: parsed with no base, so a
 * document-relative one (which a worker would resolve against its own
 * script) is refused.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function isAbsoluteUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validate a request before it crosses the worker boundary.
 *
 * @param {unknown} request - Candidate request.
 * @returns {Object} Frozen request record.
 */
export function assertGenerationRequest(request) {
  if (
    request === null ||
    typeof request !== 'object' ||
    Array.isArray(request)
  ) {
    throw new ContractError('generation-request-record', 'Generation request must be one plain object.');
  }
  if (!Number.isSafeInteger(request.requestId) || request.requestId < 0) {
    throw new ContractError('generation-request-id',
      'Generation request id must be one non-negative safe integer.'
    );
  }
  const pattern = assertSyntheticPattern(request.pattern);
  const count = assertSyntheticCount(request.count);
  const sourceUrl = request.sourceUrl ?? null;
  if (FETCHED_PATTERNS.includes(pattern)) {
    if (!isAbsoluteUrl(sourceUrl)) {
      throw new ContractError('generation-source-url',
        `Generation pattern "${pattern}" requires one absolute sourceUrl; ` +
        'a worker cannot resolve a document-relative one.'
      );
    }
  } else if (sourceUrl !== null) {
    throw new ContractError('generation-computed-source-url',
      `Generation pattern "${pattern}" is computed and takes no sourceUrl.`
    );
  }
  return Object.freeze({ requestId: request.requestId, pattern, count, sourceUrl });
}

/**
 * Validate a worker response, including the exact array lengths the viewer's
 * publication path demands. Catching a length mismatch here means the failure
 * is reported against generation rather than against the renderer.
 *
 * @param {unknown} response - Candidate response.
 * @param {number} expectedCount - Points the request asked for.
 * @returns {Object} The response, when exact.
 */
export function assertGenerationResponse(response, expectedCount) {
  if (
    response === null ||
    typeof response !== 'object' ||
    Array.isArray(response)
  ) {
    throw new ContractError('generation-response-record', 'Generation response must be one plain object.');
  }
  if (!Number.isSafeInteger(response.requestId) || response.requestId < 0) {
    throw new ContractError('generation-response-id',
      'Generation response id must be one non-negative safe integer.'
    );
  }
  if (response.ok !== true) {
    throw new ContractError('generation-response-ok', 'Generation response must publish ok === true.');
  }
  assertSyntheticCount(expectedCount);
  if (![1, 2, 3].includes(response.dimensionLevel)) {
    throw new ContractError('generation-response-dimension',
      'Generation response dimension level must be exactly 1, 2, or 3.'
    );
  }
  // Positions carry exactly dimensionLevel components per point.
  if (
    !(response.positions instanceof Float32Array) ||
    response.positions.length !== expectedCount * response.dimensionLevel
  ) {
    throw new ContractError('generation-response-positions',
      `Generation response must carry ${expectedCount * response.dimensionLevel} Float32 position ` +
      'components.'
    );
  }
  if (
    !(response.colors instanceof Uint8Array) ||
    response.colors.length !== expectedCount * 4
  ) {
    throw new ContractError('generation-response-colors',
      `Generation response must carry ${expectedCount * 4} Uint8 color ` +
      'components.'
    );
  }
  // The three axes' least and greatest value (`publishPositionBounds` holds them to be finite and in order).
  if (![response.bounds?.min, response.bounds?.max].every(corner => Array.isArray(corner) && corner.length === 3)) {
    throw new ContractError('generation-response-bounds',
      'Generation response must carry the bounds of its positions, three values a corner.'
    );
  }
  if (
    typeof response.elapsedMs !== 'number' ||
    !Number.isFinite(response.elapsedMs) ||
    response.elapsedMs < 0
  ) {
    throw new ContractError('generation-response-elapsed',
      'Generation response must publish a finite non-negative elapsedMs.'
    );
  }
  return response;
}
