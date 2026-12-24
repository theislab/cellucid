/**
 * @fileoverview A history shared in words: copy it as pseudocode, as a
 * script for scanpy (or save that as a `.py` file) or as a methods
 * paragraph, or open a printable report in a window of its own where
 * the person reads, prints or saves it as PDF. All are written by
 * `app/history/exports/`, which says what they cover (`branchPath`: the
 * branch shown up to the step shown), as the reads `history.pseudocode`,
 * `history.script`, `history.methods` and `history.report` of an agent and a notebook are.
 *
 * An agent, a notebook and a replay make the same document with
 * `history.report` (provided by `index.js` through `report`): a window
 * opens only from the person's click, so it is written as an `.html` file
 * the person receives, or given as text; or they have the methods text
 * alone written as a `.txt` file (`methods`) or the script as a `.py` file
 * (`script`). Given as text to an agent while
 * the dataset is set to names and summaries only, it says each step as the
 * data guard lets it out (`history/describe.js` `historyAsSent`).
 *
 * Pictures in the report (none is ever stored): when the
 * page can draw the selected view as a picture (`pictures`: the figure
 * export's own drawing, the read `view.picture`), the person chooses the
 * steps that get one (the bookmarks and the last step of each group by
 * default); each is shown in turn (`history.jump`), drawn, and the history
 * returns to the step it showed. Each is carried as every picture that
 * leaves the page is (`pictures` gives it so: `agent/chat/figure-image.js`
 * `encodeFigure`, a JPEG on the colour it stood on). Pictures are a setting of this browser
 * (`history-settings.js` `reportPictures`), switched in the report's dialog.
 *
 * @module ui/modules/state/share
 */

import { reportHistoryFailure } from './shared.js';
import { ActionRefused } from '../../../actions/dispatcher.js';
import { methodsParagraph } from '../../../history/exports/methods.js';
import { historyPseudocode } from '../../../history/exports/pseudocode.js';
import { reportDocument, reportPictureDefaults } from '../../../history/exports/report.js';
import { branchPath } from '../../../history/exports/step-text.js';
import { historyAsSent } from '../../../history/describe.js';
import { historySettings, setHistorySetting } from '../../../history/history-settings.js';
import { wireAppDialog } from '../../components/app-dialog.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { quoteName } from '../../../actions/targets/names.js';
import { throwIfAborted } from '../../../../utils/abort.js';
import { copyText } from '../../../utils/clipboard.js';
import { fileNameEnding } from '../../../utils/download.js';
import { nameKey } from '../../../history/model.js';
import { pageVersion } from '../../../utils/page-version.js';
import { base64OfBytes } from '../../../../utils/byte-text.js';

/**
 * @param {object} options
 * @param {Document} options.ownerDocument
 * @param {() => object|null} options.history
 * @param {() => import('./history-source.js').HistoryView|null} options.view - the history shown
 * @param {(stepId: string, how?: {signal?: AbortSignal|null}) => Promise<unknown>} options.jump - `history.jump`
 * @param {() => object} options.datasetFacts - `dataset-facts.js`
 * @param {(params: {branch?: string}) => Promise<{text: string, history: {name: string}, branch: {name: string}, left_out: unknown[]}>} options.script -
 *   The read `history.script`
 * @param {(blob: Blob, filename: string) => void} options.download
 * @param {() => Promise<string|null>} options.citation - How Cellucid is cited, or null when it cannot be read
 * @param {(() => Promise<{bytes: Uint8Array, mimeType: string}>)|null} options.pictures - Draw the selected
 *   view (the read `view.picture`) as a carried picture (`agent/chat/figure-image.js` `encodeFigure`), or null
 *   when this page cannot
 * @param {{dialog: HTMLDialogElement, picturesToggle: HTMLInputElement, steps: HTMLElement,
 *   openButton: HTMLButtonElement}|null} options.reportDom
 * @param {(task: () => Promise<unknown>, what: string) => Promise<unknown>} options.run
 */
export function createHistorySharing({
  ownerDocument, history, view, jump, datasetFacts, script, download, citation, pictures, reportDom, run,
}) {
  const controller = new AbortController();
  const reportDialog = reportDom === null ? null : wireAppDialog(reportDom.dialog, { ofDataset: true });

  /** The history shown, and what a text or the report of it covers (`branchPath`): its branch, `to` (null at its tip) and steps. */
  function shown() {
    const history = view();
    if (history === null) throw new Error('No history is shown');
    const { branch, to, steps } = branchPath(history.history);
    return { history, branch: branch.id, to, steps };
  }

  /** What every text and the report say of the dataset and of this version. */
  function facts() {
    return { dataset: datasetFacts(), version: pageVersion(ownerDocument) };
  }

  /** The methods paragraph of what is shown of a history. */
  async function methodsOf(tree) {
    return methodsParagraph({ history: tree.history, ...facts(), cellucidCitation: await citation(), catalog: history().catalog });
  }

  async function copy(text, what, count) {
    await copyText(text, {
      what,
      success: count === null ? `Copied ${what}.` : `Copied ${what} of ${formatCountOf(count, 'step')}.`,
      category: 'session',
    });
  }

  /** The script as a file, and its name: the dataset's and the branch's when none is given. */
  function scriptFile({ text, branch }, file = null) {
    const name = file ?? [datasetFacts().name ?? 'Cellucid', ...(nameKey(branch.name) === 'main' ? [] : [branch.name]), 'script'].join(' ');
    return [new Blob([text], { type: 'text/x-python' }), fileNameEnding(name, '.py')];
  }

  function writeReport(win, html) {
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
  }

  /**
   * Draw the views after each chosen step; back to the step shown after.
   * `signal` (an agent's `history.report`): stopped, no further step is
   * shown, the jump under way ends, and the step shown before comes back
   * before the report ends as a cancellation.
   */
  async function picturesOf(history, chosen, signal = null) {
    const out = new Map();
    if (pictures === null || chosen.length === 0) return out;
    const returnTo = history.headId;
    try {
      for (const step of chosen) {
        throwIfAborted(signal);
        await jump(step.id, { signal });
        throwIfAborted(signal);
        const { bytes, mimeType } = await pictures();
        out.set(step.id, { src: `data:${mimeType};base64,${base64OfBytes(bytes)}`, alt: `The view after “${step.label}”` });
      }
    } finally {
      if (view()?.id === history.id && view().headId !== returnTo) await jump(returnTo);
    }
    return out;
  }

  /**
   * The report of the branch shown up to the step shown, with a picture of
   * the views after each step of `chosenIds`: the document the window shows
   * and an agent's `history.report` writes or reads (`signal`: its Stop;
   * `withheld`: read as text by an agent under names and summaries only).
   */
  async function makeReport(chosenIds, signal = null, withheld = false) {
    const { history: tree, branch, to, steps } = shown();
    const covers = coversOf({ history: tree, branch, to, steps });
    const chosen = steps.filter(step => chosenIds.has(step.id));
    const shot = await picturesOf(tree, chosen, signal);
    const catalog = history()?.catalog;
    const cellucidCitation = await citation();
    // The report's own methods text, pseudocode and entries (`report.js`), of the history record.
    const html = reportDocument({
      history: withheld ? historyAsSent(tree.history, catalog) : tree.history, branch, to, catalog, generatedAt: Date.now(),
      ...facts(), cellucidCitation, pictures: shot,
      picturesNote: pictures === null
        ? 'Pictures of the views are not available in this version of Cellucid.'
        : null,
    });
    return { html, ...covers, pictures: shot.size };
  }

  /** What a report or a methods text of `shown()` covers, as `history.report` answers it. */
  function coversOf({ history: tree, branch, to, steps }) {
    return {
      history: { id: tree.id, name: tree.name },
      branch: { id: branch, name: tree.branch(branch)?.name ?? branch },
      to,
      steps: steps.filter(step => step.parent !== null).length,
    };
  }

  /**
   * The steps that get a picture: none, the dialog's default picks (the
   * bookmarks, the last step of each group, the step shown), or steps named
   * by id, each of the branch shown (else one sentence says which are).
   *
   * @param {'none'|'default'|string[]} choice
   * @returns {Set<string>}
   */
  function pictureChoice(choice) {
    if (choice === 'none') return new Set();
    const { history, branch, to, steps } = shown();
    const taken = steps.filter(step => step.parent !== null);
    if (choice === 'default') {
      const last = taken[taken.length - 1]?.id ?? null;
      return new Set([last, ...reportPictureDefaults(history.history, { branch, to })].filter(id => id !== null));
    }
    const onPath = new Set(taken.map(step => step.id));
    const off = choice.filter(id => !onPath.has(id));
    if (off.length > 0) {
      throw new ActionRefused(
        `${off.map(id => `${quoteName(id)}`).join(', ')} ${off.length === 1 ? 'is' : 'are'} not a step of the branch shown up to the step shown; its steps are ${taken.length === 0 ? 'none yet' : `${taken[0].id} to ${taken.at(-1).id}`} (history_get).`,
        { code: 'report-steps-off-branch', type: 'history.report' },
      );
    }
    return new Set(choice);
  }

  async function openReport(win, chosenIds) {
    try {
      const { html } = await makeReport(chosenIds);
      if (win.closed) return;
      writeReport(win, html);
    } catch (error) {
      if (!win.closed) win.close();
      throw error;
    }
  }

  /** A window opened inside the click (a browser allows no other), filled once the report is made. */
  function reportWindow() {
    const win = globalThis.open('', '_blank');
    if (win === null) throw new Error('The browser blocked the report window; allow pop-ups for this site');
    win.document.title = 'Preparing the report…';
    win.document.body.textContent = 'Preparing the report…';
    return win;
  }

  function fillReportChoices() {
    const { history, branch, to, steps } = shown();
    const taken = steps.filter(step => step.parent !== null);
    const last = taken[taken.length - 1]?.id ?? null;
    // The default picks: the bookmarks and the last step of each group (`reportPictureDefaults`), and the step shown.
    const picked = new Set([last, ...reportPictureDefaults(history.history, { branch, to })]);
    const rows = taken.map((step, index) => {
      const label = ownerDocument.createElement('label');
      label.className = 'checkbox-inline history-report-step';
      const box = ownerDocument.createElement('input');
      box.type = 'checkbox';
      box.value = step.id;
      box.checked = picked.has(step.id);
      const text = ownerDocument.createElement('span');
      text.textContent = `${index + 1} · ${step.label}`;
      // The row says the step's label; its hint what it did in full, as the State panel's row does.
      if (step.sentence !== undefined && step.sentence !== step.label) text.title = step.sentence;
      label.append(box, text);
      return label;
    });
    reportDom.steps.replaceChildren(...rows);
    reportDom.picturesToggle.checked = historySettings().reportPictures;
    reportDom.steps.hidden = !reportDom.picturesToggle.checked;
  }

  if (reportDom !== null) {
    reportDom.picturesToggle.addEventListener('change', () => {
      // Kept in this browser for the next report.
      setHistorySetting('reportPictures', reportDom.picturesToggle.checked);
      reportDom.steps.hidden = !reportDom.picturesToggle.checked;
    }, { signal: controller.signal });
    reportDom.openButton.addEventListener('click', () => {
      let win;
      try { win = reportWindow(); } catch (error) { reportHistoryFailure('Opening the report', error); return; }
      const chosen = new Set(reportDom.picturesToggle.checked
        ? [...reportDom.steps.querySelectorAll('input:checked')].map(box => box.value)
        : []);
      reportDialog.close();
      void run(() => openReport(win, chosen), 'Making the report');
    }, { signal: controller.signal });
  }

  return {
    /** @param {string|null} branch - A branch's id, to its tip; what is shown when null */
    async copyPseudocode(branch = null) {
      try {
        const text = historyPseudocode({ history: shown().history.history, branch, ...facts() });
        await copy(text, 'the pseudocode', null);
      } catch (error) {
        reportHistoryFailure('Copying the pseudocode', error);
      }
    },
    /**
     * @param {string|null} [branch] - A branch's id, to its tip; what is shown when null
     * @param {{save?: boolean}} [how] - `save`: as a `.py` file the person receives, in place of the clipboard
     */
    async copyScript(branch = null, { save = false } = {}) {
      try {
        const written = await script(branch === null ? {} : { branch });
        if (save) download(...scriptFile(written));
        else await copy(written.text, 'the script', null);
      } catch (error) {
        reportHistoryFailure(save ? 'Saving the script' : 'Copying the script', error);
      }
    },
    async copyMethods() {
      try {
        await copy(await methodsOf(shown().history), 'the methods paragraph', null);
      } catch (error) {
        reportHistoryFailure('Copying the methods paragraph', error);
      }
    },
    /** @param {HTMLElement|null} [opener] */
    printReport(opener = null) {
      if (pictures !== null && reportDom !== null) {
        fillReportChoices();
        reportDialog.open(opener);
        return;
      }
      let win;
      try { win = reportWindow(); } catch (error) { reportHistoryFailure('Opening the report', error); return; }
      void run(() => openReport(win, new Set()), 'Making the report');
    },
    /**
     * The report as `history.report` makes it: its HTML and what it covers.
     * Pictures need the page's drawing of a view; a text is never given any.
     *
     * @param {{pictures: 'none'|'default'|string[], signal?: AbortSignal|null, withheld?: boolean}} options - `signal`:
     *   what stops it (the action's Stop): the steps shown for pictures stop and the step shown comes back;
     *   `withheld`: the report given as text to an agent while the dataset is set to names and summaries only
     */
    async report({ pictures: choice, signal = null, withheld = false }) {
      if (choice !== 'none' && pictures === null) {
        throw new ActionRefused('This page cannot draw the views as pictures, so the report can have none: ask for pictures "none".', {
          code: 'report-no-pictures', type: 'history.report',
        });
      }
      return makeReport(pictureChoice(choice), signal, withheld);
    },
    /** The script of what is shown as a file (`copyScript`), named `file`, and what it covers. */
    async script(file = null) {
      const covered = shown();
      const [blob, name] = scriptFile(await script({}), file);
      return { blob, name, ...coversOf(covered), pictures: 0 };
    },
    /** The methods text Copy methods copies (what the read `history.methods` answers), and what it covers. */
    async methods() {
      const covered = shown();
      return { text: await methodsOf(covered.history), ...coversOf(covered), pictures: 0 };
    },
    destroy() {
      controller.abort();
      reportDialog?.destroy();
    },
  };
}
