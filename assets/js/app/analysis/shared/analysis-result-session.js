/**
 * Analysis results in a session: one envelope per result, read back by its
 * kind and version, and the open dataset's check of a restored one (its
 * genes). What its payload must hold is `analysis-result-checks.js`.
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
 * in it by name, with each field it read and, where it keeps a value a cell,
 * the cells that were each group's when it ran. A person who renames one of
 * them renames it in the result too (`shared/result-names.js`), in the step
 * that renames; what the run called it is in the provenance. Nothing that
 * says what a result is reads the column or the page again: not
 * `exportResult()` (a capture of the history, a session save), not the
 * drawing of a shown or a restored result, not `importResult()`.
 * The column under a key can be another one later (a category merged or
 * deleted, other clusters computed under the key, the result that
 * made it removed) or not be read yet, a page can have other cells or be
 * removed, and the result is still the groups it ran on; whether it is up
 * to date is said by what it was computed on (its provenance, and its run's
 * step in the history), never by refusing it: a state with a result whose
 * page was removed since is one a person is in, and Undo must put it back.
 * So `importResult()` asks the open dataset for no field, no category and
 * no page: it checks the payload itself, by its analysis's rules
 * (`shared/analysis-result-checks.js`, which a test holds every golden
 * history's results to), and refuses only a gene the open dataset lacks
 * (`requireDatasetGenes`).
 *
 * A result **left out** of a shared session (Save… › Results: compute again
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
import { ContractError } from '../../../utils/errors.js';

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
    throw new ContractError('analysis-result-object', `A ${kind} result must be an object`);
  }
  const keys = Object.keys(envelope).sort();
  if (keys.join(',') !== 'kind,payload,provenance,version') {
    throw new ContractError('analysis-result-keys', `A ${kind} result must hold exactly kind, version, payload and provenance`);
  }
  requireProvenance(envelope.provenance, `${kind} result provenance`);
  if (envelope.kind !== kind) {
    throw new ContractError('analysis-result-kind',
      `A ${String(envelope.kind)} result cannot be restored into the ${kind} analysis`
    );
  }
  if (envelope.version !== ANALYSIS_RESULT_VERSION) {
    throw Object.assign(new RangeError(
      `${kind} result version ${String(envelope.version)} is not one this version reads ` +
      `(expected ${ANALYSIS_RESULT_VERSION})`
    ), { code: 'analysis-result-version' });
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
  if ((envelope.provenance ?? null) === null) return { kind: envelope.kind, leftOut: true, provenance: null };
  // What the run called its groups says something of the result alone.
  const { names: _names, ...provenance } = envelope.provenance;
  return { kind: envelope.kind, leftOut: true, provenance };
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
 * matrix the result was read from (`DataLayer.getGenePlaces`), the mapped one
 * by default. A result keeps the names it was run under, so a gene renamed
 * since is there by the name it had.
 *
 * @param {{getGenePlaces: (matrix?: string) => Promise<(gene: string) => number|undefined>}} dataLayer
 * @param {Iterable<string>} genes
 * @param {string} label
 * @param {string} [matrix='mapped']
 * @returns {Promise<void>}
 */
export async function requireDatasetGenes(dataLayer, genes, label, matrix = 'mapped') {
  const placeOf = await dataLayer.getGenePlaces(matrix);
  refuseLacking([...new Set(genes)].filter(gene => typeof gene !== 'string' || placeOf(gene) === undefined).map(String), label);
}

/**
 * `requireDatasetGenes` for a result of genes chosen one by one (an axis),
 * each of any modality (`DataLayer.openGenes`).
 * @param {{openGenes: Function, getVariableInfo: Function}} dataLayer
 * @param {ReadonlyArray<string>} genes
 * @param {string} label
 * @returns {Promise<void>}
 */
export async function requireNamedGenes(dataLayer, genes, label) {
  await dataLayer.openGenes(genes);
  refuseLacking([...new Set(genes)].filter(gene => dataLayer.getVariableInfo('gene_expression', gene) === null), label);
}

/** Throw for the genes of the result `label` names that the open dataset lacks, if any. */
function refuseLacking(missing, label) {
  if (missing.length > 0) {
    throw Object.assign(new Error(
      `${label} names ${missing.length === 1 ? 'a gene' : `${formatCountOf(missing.length, 'gene')}`} ` +
      `the open dataset lacks: ${missingList(missing)}`
    ), { code: 'analysis-result-genes-missing' });
  }
}
