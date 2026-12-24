/**
 * A session file whose opening state mounts computed results, written by the
 * app's own writer from where their values are read, for the contract tests
 * of how results travel (`computed-travel-contract`, `result-code-contract`).
 *
 * @module tests/helpers/computed-session
 */
import { goldenSession } from '../../scripts/generate-history-golden.mjs';
import { DOMAIN_IDS } from '../../assets/js/app/actions/domains.js';
import { createBy, createHistory } from '../../assets/js/app/history/model.js';
import { hashValue } from '../../assets/js/app/history/value-pool.js';
import { namedComputed, writeHistoryFile } from '../../assets/js/app/session/history-file.js';
import { carriedComputed } from '../../assets/js/app/session/share-scope.js';

/** Both what was asked for and what was computed on the way are carried. */
export const CARRY_BOTH = Object.freeze({ results: 'include', intermediates: 'include' });

/**
 * A session of one history whose opening state mounts `value` on a dataset
 * of `n` cells, written with what `choice` carries from `source`
 * (`session-serializer.js` `computedSource`).
 *
 * @param {Object} value - A `computed` value
 * @param {Object} choice - The scope's `results` and `intermediates`
 * @param {Object} source
 * @param {{n: number}} dataset
 * @returns {Promise<{blob: Blob, values: Map<string, *>, history: Object}>}
 */
export async function sessionOf(value, choice, source, { n }) {
  const values = new Map();
  const roots = {};
  for (const domain of DOMAIN_IDS) {
    const held = domain === 'computed' ? value : null;
    roots[domain] = await hashValue(held);
    values.set(roots[domain], held);
  }
  const tree = createHistory({
    id: 't-11111111-1111-4111-8111-111111111111', name: 'Computed', dataset: { id: 'twins', name: 'Twins', cellOrder: null },
    createdAt: Date.UTC(2026, 10, 4), by: createBy({ origin: 'user' }), rootValues: roots,
  });
  const history = { activeHistory: tree.id, histories: [tree] };
  const scope = {
    histories: [tree.id], branches: [{ history: tree.id, branches: ['b0'] }], content: 'history', notes: true, chats: false, journal: true,
    times: 'exact', source: 'name', ...choice,
  };
  const blob = await writeHistoryFile({
    header: {
      createdAt: '2026-11-04T12:00:00.000Z', source: null, requires: { obs: [], var: [] },
      datasetFingerprint: {
        datasetId: 'twins', name: 'Twins', cellCount: n, varCount: 6,
        cellOrder: { embedding: { key: 'X_draw', columns: [0, 1] }, dimension: 2, digest: '0'.repeat(16) },
        dataMapping: (await goldenSession()).header.datasetFingerprint.dataMapping,
      },
    },
    // One root: no step that read anything.
    app: { version: '0.9.7', catalog: 'c'.repeat(64) }, actions: [], scope, history, stale: [], valueOf: hash => values.get(hash),
    computed: await carriedComputed(namedComputed(history, hash => values.get(hash), scope), source),
  });
  return { blob, values, history };
}
