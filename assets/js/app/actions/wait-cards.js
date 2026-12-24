/**
 * @fileoverview The card of an action that waits for others before it
 * begins (`dispatcher.js`): one that takes the state whole (`awaitsLoads`: a
 * save, a kept view) while a change asked for before it has not landed, or
 * one that changes the open cells while a field is read for them. That
 * may take as long as a gene takes to read, and offline until the connection
 * is back, so the person sees that it waits, for what (behind the card's (i),
 * by the changes' labels), and can stop it. What is still read has a card of
 * its own, whose Cancel ends that choice: the waiting action then goes on
 * with what is shown. A notebook's or an agent's command behind its own
 * earlier ones shows none (`quiet`): a cell of ten commands would show ten
 * over one gene. A wait that ends within a moment shows no card, by
 * the cards' one rule for work in progress (`utils/notices.js`
 * `NOTICE_AFTER_MS`).
 *
 * @module app/actions/wait-cards
 */

import { notices } from '../../utils/notices.js';
import { formatCountOf } from '../../utils/format-units.js';

/**
 * Show a card for each action of `actions` that waits, until it begins.
 *
 * @param {{actions: ReturnType<typeof import('./dispatcher.js').createActionDispatcher>}} options
 * @returns {() => void} Stop showing them.
 */
export function installWaitCards({ actions }) {
  /** The dispatch's meta (one object a dispatch) → its card, and whether the person stopped it there. */
  const cards = new Map();
  return actions.subscribe(event => {
    if (event.kind === 'waiting') {
      if (event.quiet) return;
      const those = event.labels.length === 1 ? 'that change' : 'those changes';
      const parts = {
        state: `Waiting for ${formatCountOf(event.labels.length, 'change')}`,
        notes: `It begins once this is done: ${event.labels.join('; ')}. Cancel ${those} instead, and this goes on with what is shown.`,
      };
      const known = cards.get(event.meta);
      if (known !== undefined) {
        notices.updateProgress(known.id, null, parts);
        return;
      }
      const card = { id: '', stopped: false };
      card.id = notices.loading(actions.catalog.get(event.type).title, {
        ...parts,
        category: 'session',
        onCancel: () => {
          card.stopped = true;
          event.stop();
        },
      });
      cards.set(event.meta, card);
      return;
    }
    if (event.kind !== 'waited') return;
    const card = cards.get(event.meta);
    if (card === undefined) return;
    cards.delete(event.meta);
    if (card.stopped) notices.cancelled(card.id);
    else notices.dismiss(card.id);
  });
}
