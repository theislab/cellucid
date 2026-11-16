/**
 * Analysis results in a session: one envelope per result, and the checks a
 * restored result must pass.
 *
 * `exportResult()` of an analysis UI returns
 *
 *   { kind, version, payload, provenance }
 *
 * where `kind` names the analysis, `version` is the layout of `payload` for
 * that kind (`ANALYSIS_RESULT_VERSION`), `payload` is the analysis's own
 * result encoded by `shared/analysis-result-codec.js` (JSON values plus typed
 * numeric arrays), and `provenance` is what it was computed on
 * (`shared/result-provenance.js`), so a restored result is current or stale
 * as it is against the page it is restored on.
 *
 * **A result holds what it was computed on.** The groups of a result (the
 * categories of the field it grouped by, the cell types and samples it
 * counted, the labels it colored by, the highlight pages it compared) are
 * in it under the names they had when it ran, with the key of each field it
 * read and, where it keeps a value a cell, the cells that were each group's
 * then. Nothing that says what a result is reads the column or the page
 * again: not `exportResult()` (a capture of the history, a session save),
 * not the drawing of a shown or a restored result, not `importResult()`.
 * The column under a key can be another one later (a category renamed,
 * merged or deleted, other clusters computed under the key, the result that
 * made it removed) or not be read yet, a page can have other cells or be
 * removed, and the result is still the groups it ran on; whether it is up
 * to date is said by what it was computed on (its provenance, and its run's
 * step in the history), never by refusing it: a state with a result whose
 * page was removed since is one a person is in, and Undo must put it back.
 * So `importResult()` asks the open dataset for no field, no category and
 * no page: it checks the payload itself (`requireResultGroups`) and refuses
 * only a gene the open dataset lacks (`requireDatasetGenes`).
 *
 * A result **left out** of a shared session (Share › Results: compute again
 * on open, `session/share-scope.js`) is `{kind, leftOut: true, provenance}`:
 * the envelope without its payload, so it stays apart from an analysis that
 * never ran, and keeps what it was computed on. An analysis restored with
 * one shows its settings and no result (`importLeftOutResult`) and gives
 * the same record back until it has a result again; opening the file runs
 * it again (`session/recompute-results.js`).
 *
 * @module shared/analysis-result-session
 */

import { decodeAnalysisResult, encodeAnalysisResult } from './analysis-result-codec.js';
import { isPlainRecord } from '../../../utils/exact-record.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { requireProvenance } from './result-provenance.js';

/** Layout version of every analysis result payload written today. */
export const ANALYSIS_RESULT_VERSION = 2;

/**
 * The result part of an envelope (the analysis UI adds its provenance,
 * `FormBasedAnalysisUI.exportResult`).
 *
 * @param {string} kind
 * @param {unknown} payload - The plain result value to encode
 * @returns {{kind: string, version: number, payload: unknown}}
 */
export function createResultEnvelope(kind, payload) {
  return {
    kind,
    version: ANALYSIS_RESULT_VERSION,
    payload: encodeAnalysisResult(payload, `${kind} result`)
  };
}

/**
 * Decode an envelope written for `kind`; its provenance is checked here and
 * handed to `_restoreAnalysisResult` by the caller (`envelope.provenance`).
 *
 * @param {unknown} envelope
 * @param {string} kind
 * @returns {unknown} The decoded payload
 */
export function readResultEnvelope(envelope, kind) {
  if (!isPlainRecord(envelope)) {
    throw new TypeError(`A ${kind} result must be an object`);
  }
  const keys = Object.keys(envelope).sort();
  if (keys.join(',') !== 'kind,payload,provenance,version') {
    throw new TypeError(`A ${kind} result must hold exactly kind, version, payload and provenance`);
  }
  requireProvenance(envelope.provenance, `${kind} result provenance`);
  if (envelope.kind !== kind) {
    throw new TypeError(
      `A ${String(envelope.kind)} result cannot be restored into the ${kind} analysis`
    );
  }
  if (envelope.version !== ANALYSIS_RESULT_VERSION) {
    throw new RangeError(
      `${kind} result version ${String(envelope.version)} is not one this version reads ` +
      `(expected ${ANALYSIS_RESULT_VERSION})`
    );
  }
  return decodeAnalysisResult(envelope.payload, `${kind} result`);
}

/**
 * The record of a result left out of a shared session: `envelope` without
 * its payload (null, and a record already left out, as they are).
 *
 * @param {null|{kind: string, provenance?: object}} envelope
 * @returns {null|{kind: string, leftOut: true, provenance: object|null}}
 */
export function leftOutResultOf(envelope) {
  if (envelope === null || isLeftOutResult(envelope)) return envelope;
  return { kind: envelope.kind, leftOut: true, provenance: envelope.provenance ?? null };
}

/**
 * Whether a session's result is the record of one left out
 * (`leftOutResultOf`): exactly `kind`, `leftOut: true` and `provenance`.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isLeftOutResult(value) {
  return isPlainRecord(value) && value.leftOut === true && typeof value.kind === 'string'
    && Object.keys(value).sort().join(',') === 'kind,leftOut,provenance';
}

function missingList(missing) {
  const shown = missing.slice(0, 5).map(name => `"${name}"`).join(', ');
  return missing.length > 5 ? `${shown} and ${missing.length - 5} more` : shown;
}

/**
 * Throw unless every gene exists in the open dataset: in the expression
 * matrix the result was read from (`DataLayer.getGeneKeys`), the mapped one
 * by default.
 *
 * @param {{getGeneKeys: Function}} dataLayer
 * @param {Iterable<string>} genes
 * @param {string} label
 * @param {string} [matrix='mapped']
 * @returns {Promise<void>}
 */
export async function requireDatasetGenes(dataLayer, genes, label, matrix = 'mapped') {
  const known = new Set(await dataLayer.getGeneKeys(matrix));
  const missing = [];
  for (const gene of new Set(genes)) {
    if (typeof gene !== 'string' || !known.has(gene)) {
      missing.push(String(gene));
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `${label} names ${missing.length === 1 ? 'a gene' : `${formatCountOf(missing.length, 'gene')}`} ` +
      `the open dataset lacks: ${missingList(missing)}`
    );
  }
}

/**
 * Throw unless a restored result's groups are each identified by a text of
 * its own (a payload read from a session is not trusted): what its list,
 * its plot and the group chosen in it tell the groups apart by. The ids are
 * the result's own; the column it grouped by is not asked for them.
 *
 * @param {ReadonlyArray<unknown>} groups
 * @param {(group: any) => unknown} idOf - A group's id
 * @param {string} label
 */
export function requireResultGroups(groups, idOf, label) {
  const seen = new Set();
  for (const group of groups) {
    const id = idOf(group);
    if (typeof id !== 'string' || id.length === 0) throw new TypeError(`${label} must identify each of its groups`);
    if (seen.has(id)) throw new TypeError(`${label} holds the group "${id}" more than once`);
    seen.add(id);
  }
}
