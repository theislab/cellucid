/**
 * Google Analytics delivery for Cellucid.
 *
 * Every event is built from coarse descriptors, validated against
 * `analytics/schema.js`, and only then handed to `gtag`. Validation runs on
 * every host, so a malformed event is caught in development and tests even
 * though nothing is sent there; on the public site an invalid event is
 * dropped whole, never trimmed into something half-true.
 *
 * Application code reaches this module only through `app/optional-analytics.js`,
 * which loads it with a dynamic import and keeps the application independent
 * of whether a privacy blocker lets it load.
 *
 * @module analytics/tracker
 */

import {
  SOURCE_TYPES,
  countBucket,
  describeError,
  dimensionsDescriptor,
  embeddingCandidateBucket,
  durationBucket,
  metricRating,
  validateEvent,
  validateUserProperties,
} from './schema.js';
import {
  ANNOTATION_ACTIONS,
  CHANGE_CONTROLS,
  CLICK_CONTROLS,
  DECLARED_CHANGE_CONTROLS,
  DECLARED_CONTROLS,
} from './controls.js';
import { DATA_CONFIG } from '../data/sample-catalog-config.js';
import { classifyRasterizer } from '../rendering/renderer-identity.js';
import { detectSmokeSupport } from '../rendering/smoke-cloud/smoke-capabilities.js';
import { mediaMatches } from '../utils/media-query.js';

const SAMPLE_CATALOG_META_SELECTOR = 'meta[name="cellucid-sample-catalog"]';

let initialized = false;
let publicSampleCatalog = false;
let smokeSupported = null;
let appReadyReported = false;
let startupFailureReported = false;
const reportedFeatures = new Set();

function analyticsEnabled() {
  return (
    typeof window !== 'undefined' &&
    window.cellucidAnalyticsEnabled === true
  );
}

/**
 * A schema violation is a defect in Cellucid, not in the user's data. In
 * production the event is dropped; everywhere else the violation is raised as
 * an uncaught error so tests and development see it, without throwing into
 * the application code that asked for the event.
 */
function reportViolation(error) {
  if (analyticsEnabled()) {
    console.warn('[Cellucid] Dropped an invalid analytics event:', error.message);
    return;
  }
  if (typeof globalThis.reportError === 'function') {
    globalThis.reportError(error);
    return;
  }
  queueMicrotask(() => {
    throw error;
  });
}

function deliver(command, name, payload) {
  if (!analyticsEnabled()) return;
  if (typeof window.gtag !== 'function') {
    console.error('[Cellucid] Analytics is enabled but gtag is missing.');
    return;
  }
  if (command === 'event') window.gtag('event', name, payload);
  else window.gtag('set', 'user_properties', payload);
}

function send(name, params) {
  let payload;
  try {
    payload = validateEvent(name, params);
  } catch (error) {
    reportViolation(error);
    return;
  }
  deliver('event', name, payload);
}

function setUserProperties(properties) {
  let payload;
  try {
    payload = validateUserProperties(properties);
  } catch (error) {
    reportViolation(error);
    return;
  }
  deliver('set', null, payload);
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

// --------------------------------------------------------------------------
// Environment
// --------------------------------------------------------------------------

function inputClass() {
  const media = query => typeof window.matchMedia === 'function' && mediaMatches(window, query);
  const fine = media('(any-pointer: fine)');
  const coarse = media('(any-pointer: coarse)');
  if (fine && coarse) return 'hybrid';
  if (coarse) return 'touch';
  return 'mouse';
}

function viewportClass() {
  const width = window.innerWidth;
  if (width < 600) return 'phone';
  if (width < 1024) return 'tablet';
  if (width < 1920) return 'desktop';
  return 'wide';
}

/**
 * Only whether WebGL runs on a CPU rasterizer (`classifyRasterizer`). The
 * renderer string is a fingerprinting surface: it is classified here and
 * never leaves this function. Chromium and WebKit mask `RENDERER` as "WebKit
 * WebGL", so the debug extension is consulted only then; Firefox already
 * reports a sanitized renderer and is never asked for the extension, which it
 * is retiring.
 */
function rendererClass(gl) {
  if (gl === null || typeof gl?.getParameter !== 'function') return 'unknown';
  try {
    let unmaskedRenderer = gl.getParameter(gl.RENDERER);
    let unmaskedVendor = gl.getParameter(gl.VENDOR);
    if (/^webkit webgl\b/i.test(unmaskedRenderer)) {
      const debugInfo = gl.getExtension?.('WEBGL_debug_renderer_info') ?? null;
      if (debugInfo === null) return 'unknown';
      unmaskedRenderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
      unmaskedVendor = gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL);
    }
    return classifyRasterizer({ unmaskedRenderer, unmaskedVendor, platform: navigator.platform }).kind;
  } catch {
    return 'unknown';
  }
}

/**
 * Whether a dataset id is public: only the sample catalog the deployment
 * itself declares. A catalog chosen with `?sampleCatalog=` can be anyone's.
 */
function readPublicSampleCatalog() {
  const metas = document.querySelectorAll(SAMPLE_CATALOG_META_SELECTOR);
  return (
    metas.length === 1 &&
    typeof DATA_CONFIG.SAMPLE_CATALOG_URL === 'string' &&
    DATA_CONFIG.SAMPLE_CATALOG_URL === metas[0].getAttribute('content')
  );
}

// --------------------------------------------------------------------------
// Feature adoption: the controls counted are `controls.js`'s.
// --------------------------------------------------------------------------

const MAX_ANCESTOR_DEPTH = 8;

function resolveClick(target) {
  let element = target;
  for (let depth = 0; element && depth < MAX_ANCESTOR_DEPTH; depth++) {
    const declared = element.dataset?.analyticsId;
    if (declared !== undefined) {
      return Object.hasOwn(DECLARED_CONTROLS, declared)
        ? DECLARED_CONTROLS[declared]
        : null;
    }
    const action = element.dataset?.communityAnnotationAction;
    if (action !== undefined) {
      return Object.hasOwn(ANNOTATION_ACTIONS, action)
        ? ANNOTATION_ACTIONS[action]
        : null;
    }
    if (element.id && Object.hasOwn(CLICK_CONTROLS, element.id)) {
      return CLICK_CONTROLS[element.id];
    }
    element = element.parentElement;
  }
  return null;
}

function recordFeature(resolved) {
  if (resolved === null) return;
  const [feature, variant] = resolved;
  const key = `${feature}:${variant ?? ''}`;
  if (reportedFeatures.has(key)) return;
  reportedFeatures.add(key);
  send('feature_used', { feature, variant });
}

function attachFeatureListeners() {
  // Only user-initiated events count: the application dispatches synthetic
  // `change` events while it restores state, and those are not adoption.
  document.addEventListener('click', event => {
    if (!event.isTrusted) return;
    recordFeature(resolveClick(event.target));
  }, { capture: true, passive: true });
  document.addEventListener('change', event => {
    if (!event.isTrusted) return;
    const target = event.target;
    const declared = target?.dataset?.analyticsId;
    if (declared !== undefined && Object.hasOwn(DECLARED_CHANGE_CONTROLS, declared)) {
      recordFeature(DECLARED_CHANGE_CONTROLS[declared]);
      return;
    }
    if (!target?.id || !Object.hasOwn(CHANGE_CONTROLS, target.id)) return;
    recordFeature(CHANGE_CONTROLS[target.id](target, { smokeSupported }));
  }, { capture: true, passive: true });
}

// --------------------------------------------------------------------------
// Entry points
// --------------------------------------------------------------------------

/**
 * Start analytics for this page: environment user properties and feature
 * listeners. Called once.
 */
export function initAnalytics() {
  if (initialized) {
    throw Object.assign(new Error('Cellucid analytics was initialized twice.'), { code: 'analytics-twice' });
  }
  initialized = true;
  publicSampleCatalog = readPublicSampleCatalog();
  setUserProperties({
    input_class: inputClass(),
    viewport_class: viewportClass(),
  });
  attachFeatureListeners();
}

function probeSmokeSupport(gl) {
  if (gl === null || typeof gl?.getExtension !== 'function') return false;
  try {
    return detectSmokeSupport(gl).supported === true;
  } catch {
    return false;
  }
}

/**
 * Report the viewer running for the first time.
 *
 * The device classes are probed only where they are sent, and with the pure
 * capability check rather than the viewer's own: the viewer detects smoke
 * support when smoke is first chosen, and analytics must observe the
 * application, never move its work earlier.
 *
 * @param {{viewer: Object, hasDataset: boolean}} options
 */
export function trackAppReady({ viewer, hasDataset }) {
  if (appReadyReported) return;
  appReadyReported = true;
  if (analyticsEnabled()) {
    const gl = viewer.getGLContext();
    smokeSupported = probeSmokeSupport(gl);
    setUserProperties({
      renderer_class: rendererClass(gl),
      smoke_supported: smokeSupported ? 'yes' : 'no',
    });
  }
  const startupMs = Math.round(performance.now());
  send('app_ready', {
    startup_ms: startupMs,
    startup_bucket: durationBucket(startupMs),
    has_dataset: hasDataset ? 1 : 0,
  });
}

/**
 * The source the page URL asked for. Only the presence of a parameter is
 * read, never its value, except `source`, which must be a declared type.
 */
function requestedSourceType() {
  const params = new URLSearchParams(window.location.search);
  if (params.has('remote')) return 'remote';
  if (params.has('data')) return 'link';
  const source = params.get('source');
  return source !== null && SOURCE_TYPES.includes(source)
    ? source
    : 'local-demo';
}

/**
 * Report the terminal startup failure.
 *
 * @param {{phase: string|null, error: unknown}} options
 */
export function trackStartupFailure({ phase, error }) {
  if (startupFailureReported) return;
  startupFailureReported = true;
  send('startup_failure', {
    startup_phase: phase === null ? 'boot' : phase,
    source_type: requestedSourceType(),
    ...describeError(error),
  });
}

const STATE_RESTORES = Object.freeze({
  ready: 'none',
  'ready-state-restored': 'restored',
  'ready-state-error': 'failed',
  'ready-state-canceled': 'canceled',
  'ready-state-replaced': 'replaced',
});

/**
 * Report one dataset request's outcome.
 *
 * @param {{
 *   loadMethod: string,
 *   sourceType: string,
 *   outcome: 'success'|'failure',
 *   durationMs: number,
 *   datasetId?: string|null,
 *   metadata?: Object|null,
 *   stateStatus?: string,
 *   dataFormat?: string|null,
 *   mapping?: {origin: 'default'|'best_guess', embeddingCandidates: number, enabledRepresentations: number, vectorFields: number}|null,
 *   error?: unknown
 * }} load
 */
export function trackDataLoad(load) {
  const metadata = load.metadata ?? null;
  const stats = metadata?.stats ?? null;
  const durationMs = Math.max(0, Math.round(load.durationMs));
  send('data_load', {
    load_method: load.loadMethod,
    source_type: load.sourceType,
    data_format: load.outcome === 'success' && typeof load.dataFormat === 'string' ? load.dataFormat : undefined,
    outcome: load.outcome,
    duration_ms: durationMs,
    duration_bucket: durationBucket(durationMs),
    dataset_id:
      load.sourceType === 'local-demo' &&
      publicSampleCatalog &&
      typeof load.datasetId === 'string'
        ? load.datasetId
        : undefined,
    cell_bucket: isCount(stats?.n_cells) ? countBucket(stats.n_cells) : undefined,
    gene_bucket: isCount(stats?.n_genes) ? countBucket(stats.n_genes) : undefined,
    field_count: isCount(stats?.n_obs_fields) ? stats.n_obs_fields : undefined,
    dimensions: dimensionsDescriptor(
      metadata?.embeddings?.defaults
    ),
    has_connectivity: typeof stats?.has_connectivity === 'boolean'
      ? Number(stats.has_connectivity)
      : undefined,
    has_vector_field: metadata === null
      ? undefined
      : Number((load.mapping?.vectorFields ?? 0) > 0),
    state_restore: load.outcome === 'success'
      ? STATE_RESTORES[load.stateStatus]
      : undefined,
    mapping_origin: load.outcome === 'success' && load.mapping
      ? load.mapping.origin
      : undefined,
    embedding_candidates: load.outcome === 'success' && load.mapping
      ? embeddingCandidateBucket(load.mapping.embeddingCandidates)
      : undefined,
    enabled_representations: load.outcome === 'success' && load.mapping
      ? embeddingCandidateBucket(load.mapping.enabledRepresentations)
      : undefined,
    ...(load.outcome === 'failure' ? describeError(load.error) : {}),
  });
}

/**
 * Report one performance metric. `performance.js` calls this once per metric.
 *
 * @param {string} metricName
 * @param {number} value
 * @param {{navigationType: string, sourceType: string|null}} context
 */
export function trackWebVital(metricName, value, { navigationType, sourceType }) {
  const rounded = metricName === 'CLS'
    ? Math.round(value * 1000) / 1000
    : Math.round(value);
  send('web_vital', {
    metric_name: metricName,
    metric_value: rounded,
    metric_rating: metricRating(metricName, value),
    navigation_type: navigationType,
    source_type: sourceType ?? undefined,
  });
}

