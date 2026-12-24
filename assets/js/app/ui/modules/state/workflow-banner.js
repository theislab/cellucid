/**
 * @fileoverview One line above the graph that says where the history in use
 * comes from, while it is one that came from elsewhere, until dismissed:
 *
 * - **Loaded from a session file** (`start.kind` import): `Shared · "T cell
 *   analysis" · 3 branches   ▶ Tour  Methods  ✕`, or, for a state shared
 *   without its history, "Shared as a state, without its history".
 * - **A replay** (`start.kind` replay): `Replayed from Sample A: 2 of 16
 *   steps did not match   Report…  ✕` (the report dialog lists every step),
 *   or how far it came where it stopped. While its steps are applied it has
 *   no report, and the line says that it has not finished.
 *
 * @module ui/modules/state/workflow-banner
 */

import { formatCount, formatCountOf } from '../../../../utils/format-units.js';
import { ICONS, createIconButton } from '../../components/controls.js';
import { shapedText } from '../../components/shape.js';
import { summarizeReplay } from '../../../history/replay.js';

/**
 * What the banner says of a history, or null when it says nothing.
 * @param {object} history - a History record
 * @param {number} branches - its branches not archived
 * @returns {{kind: 'import'|'state'|'replaying'|'replay', text: string, tone: string, unmatched: number}|null}
 */
export function bannerOf(history, branches) {
  const start = history?.start ?? null;
  if (start === null) return null;
  if (start.kind === 'import') {
    const steps = history.steps instanceof Map ? [...history.steps.values()] : history.steps ?? [];
    const state = steps.length === 2 && steps[1].kind === 'squashed' && steps[1].squashed?.cause === 'share';
    const from = start.from?.history?.name ?? history.name;
    return state
      ? { kind: 'state', text: `Shared as a state, without its history · “${from}”`, tone: 'info', unmatched: 0 }
      : { kind: 'import', text: `Shared · “${from}” · ${formatCountOf(branches, 'branch', 'branches')}`, tone: 'info', unmatched: 0 };
  }
  if (start.kind === 'replay') {
    const dataset = start.from?.dataset?.name ?? 'another dataset';
    const { total, applied, unchanged, unmatched, skipped, stopped, noted, tone } = summarizeReplay(start.report);
    if (total === 0) return { kind: 'replaying', text: `Replay from ${dataset}: not finished`, tone: 'info', unmatched: 0 };
    const said = stopped > 0 ? `stopped, ${applied + unchanged} of ${formatCountOf(total, 'step')} applied`
      : unmatched > 0 ? `${unmatched} of ${formatCountOf(total - skipped, 'step')} did not match`
        : skipped > 0 ? `${formatCountOf(skipped, 'change')} made outside the steps skipped`
          : noted > 0 ? `every step matched, ${formatCount(noted)} to check`
            : 'every step matched';
    return { kind: 'replay', text: `Replayed from ${dataset}: ${said}`, tone, unmatched };
  }
  return null;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.box - `#history-banner`
 * @param {{tour: () => void, methods: () => void, report: (opener: HTMLElement) => void}} options.ops
 */
export function createWorkflowBanner({ box, ops }) {
  const doc = box.ownerDocument;
  const dismissed = new Set();
  let historyId = null;
  const text = doc.createElement('span');
  text.className = 'history-banner-text';
  const tour = doc.createElement('button');
  tour.type = 'button';
  tour.className = 'btn btn-compact';
  tour.append(...shapedText('play', 'Tour', { doc }));
  tour.addEventListener('click', () => ops.tour());
  const methods = doc.createElement('button');
  methods.type = 'button';
  methods.className = 'btn btn-compact';
  methods.textContent = 'Methods';
  methods.title = 'Copy the methods paragraph';
  methods.addEventListener('click', () => ops.methods());
  const report = doc.createElement('button');
  report.type = 'button';
  report.className = 'btn btn-compact';
  report.textContent = 'Report…';
  report.addEventListener('click', () => ops.report(report));
  const close = createIconButton({ label: 'Dismiss', icon: ICONS.close, className: 'history-banner-close' });
  close.addEventListener('click', () => {
    if (historyId !== null) dismissed.add(historyId);
    box.hidden = true;
  });
  box.append(text, tour, methods, report, close);

  return {
    /** @param {import('./history-source.js').HistoryView|null} view */
    render(view) {
      historyId = view?.id ?? null;
      const said = view === null || dismissed.has(view.id) ? null : bannerOf(view.history, view.branches().filter(b => !b.archived).length);
      box.hidden = said === null;
      if (said === null) return;
      box.dataset.tone = said.tone;
      text.textContent = said.text;
      const replay = said.kind === 'replay' || said.kind === 'replaying';
      tour.hidden = replay;
      methods.hidden = replay;
      report.hidden = said.kind !== 'replay';
    },
  };
}
