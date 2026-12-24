/**
 * Progress of the reads a person waits for that nothing else shows: one
 * job's card for all of them (`jobs/job-card.js`), titled by the one read
 * ("Read field cell_type") or, for several, "Read the dataset" with
 * each behind its (i), on screen once the
 * reads have run `NOTICE_AFTER_MS` (`notification-center.js`), and gone when
 * they end: the view changing is their answer. A read that fails leaves the
 * card and says nothing here: what asked for it (the opening, the field or
 * gene, the job) reports its failure, once. Said here too, the same failure
 * was said twice, and a read nobody asked to hear about (an optional one its
 * caller lets fail) would have been said at all.
 *
 * Shown elsewhere, and so not here:
 * - the reads of an opening (the file's structure, the embedding and field
 *   its first view draws): the opening progress (`data/opening-progress.js`,
 *   `app/opening-progress-view.js`);
 * - the reads of a growing opening (the cells added to the open ones,
 *   `cells added`): the Dataset box, which says how many cells are open;
 * - a job's reads (an analysis's, outlier quantiles': `JOB_READ_KINDS`; a
 *   read a running job owns, a copy of the dataset's; and a read a job
 *   joined after something else started it): the job's own notification,
 *   which can cancel it (`jobs/cancellable-job.js`);
 * - the pass over a matrix read after its map: the card that says for how
 *   many cells its genes are read (`matrix-share-notices.js`);
 * - a gene's reads that its own loading notification shows, with Cancel and
 *   any wait (offline, a host's budget): adopted by it (`adoptedBy`), so a
 *   wait is said once;
 * - work nobody waits for (`background`: an index built ahead of need).
 *
 * The reader's own words for each read (`obsm['X_umap'] columns 0, 1, open
 * cells 0–262,144`) stay in the console (`[cellucid:read]`).
 *
 * @module app/read-progress-notifications
 */

import { notices } from '../utils/notices.js';
import { isJobRead } from './jobs/cancellable-job.js';
import { GROWTH_READ_REASON, readWaits, getReadActivityLog, readPartsOf } from '../data/read-activity-log.js';
import { getOpeningProgress } from '../data/opening-progress.js';
import { formatBytes } from '../utils/format-units.js';
import { upperFirst } from '../utils/text-case.js';

/** A read of the cells added to a growing opening (`embedding-payload.js`). */
function isGrowthRead(activity) {
  return activity.label.endsWith(`, ${GROWTH_READ_REASON})`);
}

/**
 * What one read is, in the words of what the person asked for: `field
 * cell_type`, `the embedding X_umap`, `genes`, `the neighbor graph`; and
 * `short`, the same without the name the file gives it, which may be long.
 *
 * @param {{kind: string, label: string}} activity
 * @returns {{what: string, short: string}}
 */
function readPurposeOf(activity) {
  const named = (pattern, short, what) => {
    const key = pattern.exec(activity.label)?.[1] ?? null;
    return { what: key === null ? short : what(key), short };
  };
  if (activity.kind === 'embedding') return named(/obsm\['([^']+)'\]/, 'the embedding', key => `the embedding ${key}`);
  if (activity.kind === 'field') return named(/obs\['([^']+)'\]/, 'a field', key => `field ${key}`);
  const what = unnamedPurposeOf(activity);
  // The file by its name: a folder may hold several matrices.
  if (activity.kind === 'transcode' || activity.kind === 'matrix-share') return { what: `${activity.label}, once, whole`, short: what };
  return { what, short: what };
}

/** @param {{kind: string, label: string}} activity */
function unnamedPurposeOf(activity) {
  switch (activity.kind) {
    case 'genes':
      return 'genes';
    case 'cells':
      return 'cells';
    case 'names':
      return /obs names/.test(activity.label) ? 'cell names' : 'gene names';
    case 'graph':
      return 'the neighbor graph';
    case 'transcode':
    case 'matrix-share':
      return 'the file, once, whole';
    case 'droplets':
      return 'the molecules of each droplet';
    case 'transpose':
      return 'the matrix, gene by gene';
    case 'index':
      return 'a gene index';
    default:
      return 'data';
  }
}

/**
 * The card of the reads under way: its title, and its parts. One read is
 * what its card is called; several are the dataset's, named behind the (i).
 *
 * @param {Object[]} reads
 * @returns {{names: {title: string, shortTitle?: string}, parts: import('./jobs/job-parts.js').JobParts}}
 */
function cardOfReads(reads) {
  const purposes = new Map(reads.map(readPurposeOf).map(purpose => [purpose.what, purpose]));
  if (purposes.size === 1) {
    const [{ what, short }] = purposes.values();
    const names = { title: `Read ${what}`, ...(short === what ? {} : { shortTitle: `Read ${short}` }) };
    if (reads.length === 1) return { names, parts: readPartsOf(reads[0]) };
    return { names, parts: { ...partsOfReads(reads), step: null } };
  }
  return { names: { title: 'Read the dataset' }, parts: { ...partsOfReads(reads), step: upperFirst([...purposes.keys()].join(', ')) } };
}

/** What several reads say together: how much of how much, how fast, how long the longest has left. */
function partsOfReads(reads) {
  const fetched = reads.reduce((sum, read) => sum + read.bytesFetched, 0);
  // A read's bytes planned are what it asked for so far: their sum is a total only while every read waits for some,
  // or goes over them again.
  const of = (reads, field) => reads.reduce((sum, read) => sum + (read.passes?.[field] ?? 0), 0);
  const known = reads.every(read => (read.bytesTotal ?? 0) + of([read], 'total') > read.bytesFetched + of([read], 'done'));
  const total = known ? reads.reduce((sum, read) => sum + (read.bytesTotal ?? 0), 0) : null;
  // How long the longest has left is known once each can say its own.
  const left = reads.every(read => Number.isFinite(read.remainingMs)) ? Math.max(...reads.map(read => read.remainingMs)) : null;
  const rate = reads.reduce((sum, read) => sum + (read.step ? 0 : read.bytesPerSecond ?? 0), 0);
  const waiting = reads.find(read => read.waiting)?.waiting ?? null;
  return {
    share: total === null ? null : (100 * (fetched + of(reads, 'done'))) / (total + of(reads, 'total')),
    rate: rate > 0 ? rate : null,
    remainingMs: left,
    amount: total !== null && total > fetched ? `${formatBytes(fetched)} of ${formatBytes(total)}` : fetched > 0 ? `${formatBytes(fetched)} read` : null,
    state: waiting === null ? null : readWaits(),
    notes: waiting?.text ?? null,
  };
}

/**
 * Show the reads nothing else shows as one progress notification.
 *
 * @param {{log?: Object, notifications?: import('../utils/notices.js').NoticeCards, opening?: Object}} [options]
 * @returns {() => void} Stop showing them
 */
export function showReadProgress({
  log = getReadActivityLog(),
  notifications = notices,
  opening = getOpeningProgress(),
} = {}) {
  /** @type {Map<number, Object>} The reads shown, running, by activity id */
  const running = new Map();
  let id = null;

  const shownHere = activity => !(
    activity.kind === 'open'
    || activity.background === true
    || isGrowthRead(activity)
    || opening.shows(activity)
    || isJobRead(activity)
  );

  const close = () => {
    if (id === null) return;
    const closing = id;
    id = null;
    try {
      notifications.dismiss(closing);
    } catch (error) {
      if (error?.code !== 'notification-missing') throw error;
    }
  };

  const publish = () => {
    if (running.size === 0) {
      close();
      return;
    }
    const { names, parts: { share, ...parts } } = cardOfReads([...running.values()]);
    try {
      if (id === null || !notifications.hasNotification(id)) {
        const { title, ...short } = names;
        id = notifications.progress(title, share, { category: 'data', ...short, ...parts });
      } else {
        notifications.updateProgress(id, share, { ...names, ...parts });
      }
    } catch (error) {
      // Dismissed by hand: the reads go on without it.
      id = null;
      if (error?.code !== 'notification-missing') throw error;
    }
  };

  return log.subscribe(activity => {
    if (!shownHere(activity)) {
      // A read someone else took over after it was shown is theirs now.
      if (running.delete(activity.id)) publish();
      return;
    }
    if (activity.status === 'running') running.set(activity.id, activity);
    else running.delete(activity.id);
    publish();
  });
}
