/**
 * What signing out of Google or Microsoft asks (`source-sign-in-view.js`),
 * once the sign-in is gone: whether to remove what this browser keeps of the
 * files a link last opened with that sign-in (`data/link-copy.js`
 * `filesReadSignedIn`). They open again only with a sign-in, but the bytes
 * kept of them (parts read, whole downloads, converted copies, gene indexes,
 * computed results, what their links opened) are on this computer, which
 * others may use too.
 *
 * - **Nothing kept of them, no question.** Nothing is removed by a sign-out
 *   itself.
 * - **Keep** (Escape and the backdrop too) leaves everything and says where
 *   it can be removed later.
 * - **Remove** takes everything kept of these files and their entries in My
 *   datasets. The link open in the page is forgotten first when it is one of
 *   them, for its reader reads what is kept; the question says so where its
 *   dataset is shown, which closes with it. The reader writes its last before
 *   anything is removed (`readersLeft`), so nothing of it is kept after.
 * - **Work is never lost unnamed.** Steps of the dataset shown that this
 *   browser is not keeping are named, with Save first… beside Remove. The
 *   saved states of these files stay unless the box is ticked, and the
 *   question names their datasets either way.
 * - What another open tab uses stays, and is said: that tab has a sign-in of
 *   its own.
 * - **A storage that gives no answer is said** (`askOnPress`), before the
 *   question and while it removes: what is kept may still be there.
 *
 * The page knows how a file was opened, not whose it is: a public file read
 * with the sign-in counts, one read without it does not, and the files of two
 * accounts of one provider are not told apart.
 *
 * @module app/sign-out-question
 */

import { fileFields } from '../data/anndata/transcode/kept-format.js';
import { listKeptStores, removeKeptStores } from '../data/anndata/transcode/space.js';
import { readersLeft } from '../data/anndata-reader-client.js';
import { KEPT_DATABASE } from '../data/kept/catalog.js';
import { filesReadSignedIn } from '../data/link-copy.js';
import { joinFailure, sayFailure } from '../utils/errors.js';
import { formatBytes, formatCountOf } from '../utils/format-units.js';
import { storageSilent } from '../utils/indexed-db-open.js';
import { askOnPress } from '../utils/storage-wait.js';
import { staysInUse } from '../words/in-use.js';
import { PLACES, placePath } from '../words/place-names.js';
import { plainSentence, quoteName } from './actions/targets/names.js';
import { readSavedStates, removeSavedStates } from './history/autosave.js';
import { forgetMyDatasets, readMyDatasets } from './library/my-datasets.js';
import { showConfirmDialog } from './ui/components/confirm-dialog.js';
import { removalQuestion } from './ui/modules/kept-stores-dialog.js';
import { unkeptWorkSentence } from './unkept-work-guard.js';

const STORED = placePath(PLACES.session, PLACES.stored);

/** `it`, or `them`, for a count. */
const them = count => (count === 1 ? 'it' : 'them');

/** The datasets of `saved`, each with what is saved of it: `"Pancreas" (2 saved states, 41 steps)`. */
function namedWork(saved) {
  const datasets = new Map();
  for (const { dataset, steps } of saved) {
    const work = datasets.get(dataset.id) ?? { name: dataset.name ?? 'Unnamed dataset', states: 0, steps: 0 };
    datasets.set(dataset.id, { ...work, states: work.states + 1, steps: work.steps + steps });
  }
  return [...datasets.values()].map(work => `${quoteName(work.name)} (${formatCountOf(work.states, 'saved state')}, ${formatCountOf(work.steps, 'step')})`).join(', ');
}

/**
 * @typedef {{name: string, providers: readonly string[]}} SignedOutAccount - `name`: what the account is called;
 *   `providers`: the sources that read with it, by id
 */

/**
 * The question of a sign-out, for `showSourceSignIn`: resolves once it is
 * answered and done. Never throws.
 *
 * @param {{
 *   linked: () => {identity: Object|null, shown: {name: string, unkept: import('./unkept-work-guard.js').UnkeptWork|null}|null}|null,
 *   forgetLink: () => Promise<boolean>, saveShown: () => void,
 *   notifications: import('../utils/notices.js').NoticeCards, opener?: (() => HTMLElement|null)|null,
 *   ask?: typeof showConfirmDialog,
 * }} page - `linked`: what the link open in the page opened (`identity`: its file's), and, while it is `shown`, its
 *   name and its work this browser is not keeping; `forgetLink`: forget that link, its dataset closed with no other
 *   question, and resolve to whether it did, once its history is written; `saveShown`: open the history's Save file
 *   dialog; `opener`: where focus goes once answered
 * @returns {(accounts: SignedOutAccount[]) => Promise<void>}
 */
export function createSignOutQuestion({ linked, forgetLink, saveShown, notifications, opener = null, ask = showConfirmDialog }) {
  /** What is kept of the files read with a sign-in of `providers`; rejects where the browser's storage gives no answer. */
  async function keptOf(providers) {
    const answer = await askOnPress(async () => {
      const read = await filesReadSignedIn(providers);
      return { read, stored: read.size === 0 ? [] : await listKeptStores() };
    }, null);
    if (answer === null) throw storageSilent(KEPT_DATABASE);
    const { read, stored } = answer;
    const items = stored.filter(item => read.has(/** @type {string} */ (item.address)));
    const addresses = new Set(items.map(item => item.address));
    return { ids: items.map(item => item.id), bytes: items.reduce((sum, item) => sum + item.bytes, 0), addresses, datasets: new Set([...addresses].flatMap(address => [...read.get(address)])) };
  }

  /** What the open link opened, when it is one of the files at `addresses`. */
  async function openOf(addresses) {
    const open = linked();
    const address = open === null || open.identity === null ? null : (await fileFields(open.identity)).address;
    return address !== null && addresses.has(address) ? open : null;
  }

  /** The saved states of `datasets`. */
  const savedOf = async datasets => (await readSavedStates(undefined, { pressed: true })).filter(state => state.dataset.id !== null && datasets.has(state.dataset.id));

  async function remove(providers, kept, { savedStates }) {
    // Another dataset chosen meanwhile ends it as cancelled.
    if (await openOf(kept.addresses) !== null && !(await forgetLink().catch(() => false))) {
      notifications.error('Nothing was removed: the open file could not be closed.', { category: 'data' });
      return;
    }
    const job = notifications.loading('Removing what is kept of your files', { category: 'data' });
    try {
      await readersLeft();
      // Read again: a reader that closed wrote its last of it.
      const { ids, addresses } = await keptOf(providers);
      await removeKeptStores(ids);
      const left = await keptOf(providers);
      const listed = (await readMyDatasets()).flatMap(entry => entry.ways).filter(way => kept.datasets.has(way.id) && providers.includes(way.link?.provider));
      await forgetMyDatasets(listed.map(way => way.id));
      const states = savedStates ? (await removeSavedStates((await savedOf(kept.datasets)).map(state => state.id), undefined, { whenFree: true })).held : 0;
      const gone = addresses.size - left.addresses.size;
      notifications.dismiss(job);
      notifications.show({ type: left.addresses.size + states > 0 ? 'warning' : 'success', category: 'data', message: [
        gone > 0 ? `Removed what this browser kept of ${formatCountOf(gone, 'file')}.` : 'Nothing was removed.',
        left.addresses.size > 0 ? staysInUse(left.addresses.size, formatCountOf(left.addresses.size, 'file')) : '',
        states > 0 ? staysInUse(states, formatCountOf(states, 'saved state')) : '',
      ].filter(Boolean).join(' ') });
    } catch (error) {
      notifications.fail(job, `Not everything could be removed: ${sayFailure(error)} See ${STORED}.`);
    }
  }

  return async accounts => {
    const providers = accounts.flatMap(account => account.providers);
    const names = joined => accounts.map(account => account.name).join(joined);
    /** @type {Awaited<ReturnType<typeof keptOf>>} */
    let kept;
    try {
      kept = await keptOf(providers);
    } catch (error) {
      notifications.error(`${joinFailure(`What this browser keeps of your ${names(' and ')} files could not be read`, sayFailure(error))} See ${STORED}.`, { category: 'data' });
      return;
    }
    if (kept.addresses.size === 0) return;
    const [open, saved] = await Promise.all([openOf(kept.addresses), savedOf(kept.datasets).catch(() => [])]);
    const shown = open?.shown ?? null;
    const unkept = shown?.unkept ?? null;
    await new Promise(answered => {
      ask({
        title: `Remove your ${names(' and ')} files from this browser?`,
        describe: withSaved => ({
          message: `This browser keeps ${formatBytes(kept.bytes)} of ${formatCountOf(kept.addresses.size, 'file')} opened with a ${names(' or ')} sign-in. ` +
            `Removing takes ${them(kept.addresses.size)} off ${PLACES.myDatasets.name} too. The files at ${names(' and ')} stay as they are.`,
          details: [
            shown === null || unkept !== null ? null : `${quoteName(shown.name)} is open: removing closes it.`,
            unkept === null ? null : `${unkeptWorkSentence(unkept)} Removing closes it and loses that work.`,
            saved.length === 0 || withSaved ? null : `Saved work stays: ${namedWork(saved)}.`,
            // Each save by name, as Stored asks of it.
            ...(saved.length > 0 && withSaved ? ['Saved work goes too, and there is no way back:', ...removalQuestion({ saved }).details] : []),
          ].filter(line => line !== null).map(plainSentence),
        }),
        option: saved.length === 0 ? null : { label: `Also remove ${saved.length === 1 ? 'the saved state' : `the ${formatCountOf(saved.length, 'saved state')}`}`, checked: false },
        confirmText: 'Remove',
        cancelText: 'Keep',
        opener,
        alternativeText: unkept === null ? null : 'Save first…',
        onConfirm: (_note, savedStates) => answered(remove(providers, kept, { savedStates })),
        onAlternative: () => {
          saveShown();
          notifications.info(`Nothing was removed. Once your work is saved, press Forget at the link, then remove the rest in ${STORED}.`, { category: 'data', duration: 8000 });
          answered(undefined);
        },
        onCancel: () => {
          notifications.info(`Kept in this browser. Remove ${them(kept.addresses.size)} any time in ${STORED}.`, { category: 'data' });
          answered(undefined);
        },
      });
    });
  };
}
