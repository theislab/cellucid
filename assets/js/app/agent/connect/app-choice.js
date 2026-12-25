/**
 * @fileoverview Agents › Your AI app: the choice of the app, the one press
 * that gives it Cellucid, and the sentence to ask it then (`ai-apps.js`).
 *
 * The app chosen is kept in this browser (`cellucid:agent-app`), so whoever
 * comes back sees their own; it is no setting of the session. What belongs
 * to the relay (its status, the connect code, Manage…) is shown with an app
 * that works in this tab, and only then.
 *
 * @module app/agent/connect/app-choice
 */

import { AI_APPS, APP_KINDS, aiAppOf, appOfConnection, firstQuestion } from './ai-apps.js';
import { copyText } from '../../utils/clipboard.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { webStorage } from '../../../utils/web-storage.js';
import { writeText } from '../../utils/dom-utils.js';

const APP_STORAGE_KEY = 'cellucid:agent-app';

/** What a page without a connector address says. */
export const NO_RELAY = 'The relay address of this page is wrong.';

function appKept() {
  try {
    return webStorage('localStorage')?.getItem(APP_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

function keepApp(id) {
  try {
    webStorage('localStorage')?.setItem(APP_STORAGE_KEY, id);
  } catch {
    // A browser that keeps no site data: the choice lasts for this page.
  }
}

/**
 * @param {{
 *   app: HTMLSelectElement, open: HTMLAnchorElement, give: HTMLButtonElement, next: HTMLElement,
 *   question: HTMLInputElement, copyQuestion: HTMLButtonElement, needs: HTMLElement, tabOnly: ReadonlyArray<HTMLElement>,
 * }} dom - `open` and `give`: the press that leads to the app, and the one that copies what it is given; `next`: the
 *   line said after it; `needs`: the (i)'s own line; `tabOnly`: what is the relay's
 * @param {{relay: string|null, ownFile: () => string|null}} context - `relay`: the connector's address, null where this
 *   page has none; `ownFile`: the open dataset's file name, null for a dataset that is no file of this computer
 * @returns {{render: () => void, showConnectionOf: (agent: string) => void, destroy: () => void}}
 */
export function createAppChoice(dom, { relay, ownFile }) {
  const controller = new AbortController();
  const { signal } = controller;
  const document = dom.app.ownerDocument;
  dom.app.replaceChildren(...APP_KINDS.map(kind => {
    const group = document.createElement('optgroup');
    group.label = kind.name;
    group.append(...AI_APPS.filter(app => app.works === kind.works).map(app => new document.defaultView.Option(app.name, app.id)));
    return group;
  }));
  let app = aiAppOf(appKept());

  function render() {
    dom.app.value = app.id;
    const missing = app.works === 'tab' && relay === null;
    dom.open.hidden = app.open === null || missing;
    if (!dom.open.hidden) {
      writeText(dom.open, app.open.label);
      dom.open.href = app.open.address(relay);
      // An app's own link and a file leave this page where it is.
      dom.open.target = app.open.beside ? '_blank' : '';
    }
    dom.give.hidden = app.copy === null;
    setControlAvailability(dom.give, missing ? NO_RELAY : null);
    if (app.copy !== null) writeText(dom.give, app.copy.label);
    dom.question.value = firstQuestion(app, ownFile());
    dom.needs.textContent = `You need: ${app.needs}`;
    for (const element of dom.tabOnly) element.hidden = app.works !== 'tab';
  }

  function choose(chosen) {
    if (chosen === app) return;
    app = chosen;
    dom.next.textContent = '';
    render();
  }

  dom.app.addEventListener('change', () => {
    choose(aiAppOf(dom.app.value));
    keepApp(app.id);
  }, { signal });
  dom.open.addEventListener('click', () => { dom.next.textContent = app.open.next; }, { signal });
  dom.give.addEventListener('click', async () => {
    const { what, text, next } = app.copy;
    const given = app;
    const copied = await copyText(text(relay), { what, success: null, category: 'connectivity' });
    if (app === given) dom.next.textContent = copied ? next : '';
  }, { signal });
  dom.question.addEventListener('focus', () => dom.question.select(), { signal });
  dom.copyQuestion.addEventListener('click', () => void copyText(dom.question.value, { what: 'the question', button: dom.copyQuestion, category: 'connectivity' }), { signal });
  render();

  return {
    render,
    showConnectionOf: agent => choose(appOfConnection(app, agent)),
    destroy: () => controller.abort(),
  };
}
