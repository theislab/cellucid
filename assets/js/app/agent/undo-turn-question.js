/**
 * The question Undo turn asks when someone else acted after an agent's turn
 * began (`history-link.js` `undoAgentTurn`'s `ask`): only the turn's own
 * steps, everything since it began, or neither, in one dialog.
 *
 * @module app/agent/undo-turn-question
 */

import { showConfirmDialog } from '../ui/components/confirm-dialog.js';
import { formatCountOf } from '../../utils/format-units.js';

/**
 * Ask the person how to undo a turn others acted after: `'own'` (only the
 * turn's steps), `'since'` (everything since it began) or null (neither).
 * @param {{agent: string, own: object[], others: object[], elsewhere: number, othersWho: string}} plan
 * @returns {Promise<'own'|'since'|null>}
 */
export function askHowToUndoTurn(plan) {
  const { agent, own, others, elsewhere, othersWho } = plan;
  const total = own.length + others.length;
  const them = own.length === 1 ? 'it' : 'them';
  const message = [
    `${formatCountOf(others.length, 'change')} came after ${agent}'s turn began (${othersWho}).`,
    `Only ${agent}'s ${formatCountOf(own.length, 'step')}: ${own.length === 1 ? 'it goes' : 'they go'} to Recently deleted, where ${own.length === 1 ? 'it' : 'they'} can be restored, and the later steps that needed ${them} are applied again without ${them}. A step that cannot be stays, marked as no longer applying.`,
    `All ${formatCountOf(total, 'step')} since: back to before ${agent}'s turn, kept for redo.`,
    ...(elsewhere > 0 ? [`${elsewhere} of its steps ${elsewhere === 1 ? 'is' : 'are'} on another branch and ${elsewhere === 1 ? 'stays' : 'stay'} there.`] : []),
  ].join(' ');
  return new Promise(resolve => {
    showConfirmDialog({
      title: `Undo ${agent}'s turn?`,
      ofDataset: true,
      message,
      confirmText: `Only ${agent}'s ${formatCountOf(own.length, 'step')}`,
      alternativeText: `All ${formatCountOf(total, 'step')} since`,
      onConfirm: () => resolve('own'),
      onAlternative: () => resolve('since'),
      onCancel: () => resolve(null),
    });
  });
}
