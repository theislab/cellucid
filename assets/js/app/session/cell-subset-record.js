/**
 * Which of a dataset's cells a session was saved on, recorded in the session
 * manifest as `cells` when they were a subsample (`data/subsample.js`); a
 * manifest without `cells` was saved on every cell.
 *
 *     cells: {
 *       spec:   the subsample specification (method, nObs, k, seed, and the
 *               method's own: blockSize; field, allocation, minPerCategory;
 *               embedding, columns, gridSize),
 *       kept:   the kept original positions, encoded as the cell-set bytes
 *               (`encodeCellSet`: LEB128 gaps) in base64,
 *       digest: the cell-set digest of those positions (`cellSetDigest`)
 *     }
 *
 * Loading a session opens its dataset with exactly these cells (a dataset
 * open with other cells is read again first, `session-controls.js`). Every
 * per-cell part of the session's state values — highlight groups, user
 * fields' codes and values, cells hidden by hand — names cells by original
 * position (`app/state/domains/cell-positions.js`), whatever order they were
 * open in, so it applies to these cells; and its fingerprint (cell count,
 * cell-order digest) matches. The recorded set is the truth; the
 * specification says how it was made and whether it still reproduces.
 *
 * A session saved while genes were read for a sample of the open cells
 * (`data/anndata/subsample-plan.js`, `genes`) records it as `genes`:
 *
 *     genes: {
 *       cells:  how many of the open cells, the first in their order,
 *       order:  the file's cell order the open cells were open in --
 *               every cell's, or a share's spread through a file in its
 *               own order ({method: 'blocks', seed, blockSize}) -- else
 *               null (a subsample's order is its specification's),
 *       digest: the cell-set digest of those cells' original positions
 *     }
 *
 * Loading the session reads genes for at least those cells again (the
 * same cells when the order is the same: `digest` says whether it is).
 *
 * @module session/cell-subset-record
 */

import { cellSetDigest, createCellIdentity, decodeCellSet, encodeCellSet } from '../../data/cell-identity.js';
import { requireSubsampleSpec } from '../../data/subsample.js';
import { requireCellOrder } from '../../data/anndata/subsample-plan.js';
import { requireExactKeys, requirePlainRecord } from '../../utils/exact-record.js';
import { formatCountOf } from '../../utils/format-units.js';
import { base64OfBytes, bytesOfBase64 } from '../../utils/byte-text.js';
import { ContractError } from '../../utils/errors.js';

/**
 * The record of the open dataset's cells, or null when every cell is open
 * (or nothing names them).
 *
 * @param {object|null} dataSourceManager
 * @returns {{spec: object, kept: string, digest: string}|null}
 */
export function captureCellSubsetRecord(dataSourceManager) {
  if (dataSourceManager === null) return null;
  const sourceType = dataSourceManager.getCurrentSourceType?.() ?? null;
  const datasetId = dataSourceManager.getCurrentDatasetId?.() ?? null;
  if (sourceType === null || datasetId === null) return null;
  const source = dataSourceManager.getSource?.(sourceType) ?? null;
  const annData = typeof source?.getAnnDataSource === 'function' ? source.getAnnDataSource(datasetId) : null;
  const subset = annData?.getCellSubset?.() ?? null;
  if (subset === null || subset.kept === null) return null;
  const identity = createCellIdentity({ nObs: subset.nObs, kept: subset.kept });
  return {
    spec: { ...subset.spec, ...(subset.spec.columns ? { columns: [...subset.spec.columns] } : {}) },
    kept: base64OfBytes(encodeCellSet(identity)),
    digest: identity.digest,
  };
}

/**
 * Check a recorded `cells` (untrusted input) and decode it.
 *
 * @param {unknown} value
 * @param {string} context
 * @returns {{spec: Readonly<object>, kept: Uint32Array, digest: string}}
 */
export function decodeCellSubsetRecord(value, context) {
  requirePlainRecord(value, context);
  requireExactKeys(value, ['spec', 'kept', 'digest'], context);
  const spec = requireSubsampleSpec(value.spec);
  if (typeof value.kept !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value.kept)) {
    throw new ContractError('session-cells-kept', `${context} kept must be base64 text.`);
  }
  if (typeof value.digest !== 'string' || !/^[0-9a-f]{16}$/.test(value.digest)) {
    throw new ContractError('session-digest-format', `${context} digest must be 16 lowercase hex digits.`);
  }
  const identity = decodeCellSet(bytesOfBase64(value.kept), spec.nObs);
  if (identity.n !== spec.k) {
    throw new ContractError('session-cells-kept-count', `${context} lists ${formatCountOf(identity.n, 'cell')}; its specification keeps ${spec.k}.`);
  }
  if (cellSetDigest(spec.nObs, identity.kept) !== value.digest) {
    throw new ContractError('session-cells-digest', `${context} digest does not match its cells.`);
  }
  return { spec, kept: identity.kept, digest: value.digest };
}

/**
 * The cells a session manifest (or a saved state's header) says it was saved
 * on: how many the file has, and which were open.
 *
 * @param {{datasetFingerprint: {cellCount: number}, cells?: unknown}} header
 * @returns {{nObs: number, kept: Uint32Array|null, digest: string|null}} `kept`: their original positions, ascending,
 *   and `digest`, their cell-set digest; both null where every cell was open
 */
export function recordedCells(header) {
  if (!Object.hasOwn(header, 'cells')) return { nObs: header.datasetFingerprint.cellCount, kept: null, digest: null };
  const { spec, kept, digest } = decodeCellSubsetRecord(header.cells, 'Session manifest cells');
  return { nObs: spec.nObs, kept, digest };
}

/** The open dataset's AnnData source's cell subset, or null. */
function openCellSubset(dataSourceManager) {
  if (dataSourceManager === null) return null;
  const sourceType = dataSourceManager.getCurrentSourceType?.() ?? null;
  const datasetId = dataSourceManager.getCurrentDatasetId?.() ?? null;
  if (sourceType === null || datasetId === null) return null;
  const source = dataSourceManager.getSource?.(sourceType) ?? null;
  const annData = typeof source?.getAnnDataSource === 'function' ? source.getAnnDataSource(datasetId) : null;
  const subset = annData?.getCellSubset?.() ?? null;
  return subset === null ? null : { subset, identity: annData.getCellIdentity?.() ?? null };
}

/**
 * The digest of the first `cells` open cells of `identity` (in open order),
 * named by original position: the cell set the gene sample is.
 *
 * @param {import('../../data/cell-identity.js').CellIdentity} identity
 * @param {number} cells
 * @returns {string}
 */
export function geneSampleDigest(identity, cells) {
  const originals = new Uint32Array(cells);
  for (let i = 0; i < cells; i++) originals[i] = identity.originalAt(i);
  originals.sort();
  return cellSetDigest(identity.nOriginal, originals);
}

/**
 * The record of the cells genes are read for, or null when a gene is read
 * for every open cell.
 *
 * @param {object|null} dataSourceManager
 * @returns {{cells: number, order: {method: 'blocks', seed: number, blockSize: number}|null, digest: string}|null}
 */
export function captureGeneSampleRecord(dataSourceManager) {
  const open = openCellSubset(dataSourceManager);
  const genes = open?.subset?.genes ?? null;
  // None read yet (a matrix still arriving after its map): nothing to read
  // again; the session opens with the sample fitted then.
  if (genes === null || genes.cells === 0 || open.identity === null) return null;
  const order = open.subset.cellOrder ?? null;
  return {
    cells: genes.cells,
    order: order === null ? null : { method: order.method, seed: order.seed, blockSize: order.blockSize },
    digest: geneSampleDigest(open.identity, genes.cells),
  };
}

/**
 * Check a recorded `genes` (untrusted input) against the cells it was saved
 * on (`cellCount`, the open cells).
 *
 * @param {unknown} value
 * @param {number} cellCount
 * @param {string} context
 * @returns {{cells: number, order: Readonly<{method: 'blocks', seed: number, blockSize: number}>|null, digest: string}}
 */
export function decodeGeneSampleRecord(value, cellCount, context) {
  requirePlainRecord(value, context);
  requireExactKeys(value, ['cells', 'order', 'digest'], context);
  if (!Number.isSafeInteger(value.cells) || value.cells < 1 || value.cells >= cellCount) {
    throw new ContractError('session-genes-cells', `${context} cells must be a count of open cells from 1 to ${cellCount - 1}.`);
  }
  let order = null;
  if (value.order !== null) {
    requirePlainRecord(value.order, `${context} order`);
    requireExactKeys(value.order, ['method', 'seed', 'blockSize'], `${context} order`);
    order = requireCellOrder(value.order);
  }
  if (typeof value.digest !== 'string' || !/^[0-9a-f]{16}$/.test(value.digest)) {
    throw new ContractError('session-digest-format', `${context} digest must be 16 lowercase hex digits.`);
  }
  return { cells: value.cells, order, digest: value.digest };
}
