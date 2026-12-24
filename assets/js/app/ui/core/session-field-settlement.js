/**
 * @fileoverview What a session save and a session load wait for on the
 * dataset shown before they read or put back its state.
 *
 * A dataset just shown reads its genes after its first view
 * (`DataState.listPublishedGenes`): a session records them (its mapping's
 * gene names, its gene count, its gene colorings), so a save or a load waits
 * for the gene list first. A load then holds the field interactions while it
 * puts values back, and retires the choice under way
 * (`modules/field-selector.js`); a save holds
 * none: it began once the choices made before it were shown (`awaitsLoads`,
 * `app/actions/dispatcher.js`), and one made while it is written is shown and
 * is not in it, as any other change.
 *
 * @module ui/core/session-field-settlement
 */

import { ContractError } from '../../../utils/errors.js';

/**
 * Bind a session serializer's save and load to the fields of `state`.
 *
 * @param {{
 *   sessionSerializer: {setCaptureSettlement: Function, setRestoreSettlement: Function},
 *   state: {whenGenesListed: () => Promise<void>},
 *   fieldSelector: {acquireSessionRestoreOperation: () => Promise<Function>},
 * }} owners
 */
export function settleSessionsOnFields({ sessionSerializer, state, fieldSelector }) {
  if (
    typeof sessionSerializer.setCaptureSettlement !== 'function'
    || typeof sessionSerializer.setRestoreSettlement !== 'function'
  ) {
    throw new ContractError('session-settlement-owner', 'Session serializer must implement capture and restore settlement.');
  }
  sessionSerializer.setCaptureSettlement(async () => { await state.whenGenesListed(); });
  sessionSerializer.setRestoreSettlement(async () => {
    await state.whenGenesListed();
    return fieldSelector.acquireSessionRestoreOperation();
  });
}
