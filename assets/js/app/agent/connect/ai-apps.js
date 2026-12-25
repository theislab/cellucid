/**
 * @fileoverview The AI apps a person can use Cellucid from: what each takes
 * once, in one press, and what to ask it then. Agents › Your AI app
 * (`app-choice.js`) draws one of them; the guide's page
 * (`g_agents/02_use_cellucid_in_your_ai_app.md`) lists them all.
 *
 * There are two kinds. An app on the web or a phone reaches **this tab**
 * through the Cellucid relay: its connector is added once and approved here.
 * An app on this computer starts Cellucid itself and opens the person's
 * **files**: it takes an extension, or a request the person sends it, which
 * has the app do the rest and ask before each step.
 *
 * Pure: no DOM, nothing kept.
 *
 * @module app/agent/connect/ai-apps
 */

/** @typedef {(relay: string) => string} AppAddress - What a press opens, given the connector's address */

/**
 * @typedef {{
 *   id: string, name: string, works: 'tab'|'files', agent: string|null, needs: string,
 *   open: {label: string, address: AppAddress, beside: boolean, next: string}|null,
 *   copy: {label: string, what: string, text: AppAddress, next: string}|null,
 * }} AiApp - `agent`: who asks when it connects to this tab, as the relay
 *   names it; `needs`: what the person must have for it, after "You need:"; `open`: a press that
 *   leads to the app or its file (`beside`: a page, in a tab of its own);
 *   `copy`: a press that copies what the app is given; `next`: the one line
 *   said after the press, what is left to do
 */

/** The Claude Desktop extension on the site (written by cellucid-python's `scripts/generate_agent_apps.py`). */
const EXTENSION_ADDRESS = 'https://app.cellucid.com/cellucid.mcpb';

/**
 * What a person sends an app that can run commands: what it is to set up,
 * what that installs and from whom. The words are cellucid-python's
 * (`SENTENCE` of `scripts/generate_agent_apps.py`, which writes the page
 * named here); its tests compare the two.
 */
export const SETUP_REQUEST = 'Set up Cellucid in this app: it analyzes single-cell data on my computer. '
  + 'Follow https://app.cellucid.com/setup.md. It installs uv (from Astral) and the Cellucid plugin '
  + '(from the Theis lab, on GitHub), and downloads about 130 MB. Ask me before each.';

const CONNECTOR_NAME = 'Cellucid';

/**
 * An app that takes the request: opened with it written, where the app has such a link, and to copy.
 *
 * @param {{id: string, name: string, short?: string, needs: string, link?: string|null}} app
 * @returns {AiApp}
 */
function byRequest({ id, name, short = name, needs, link = null }) {
  return {
    id,
    name,
    works: 'files',
    agent: null,
    needs,
    open: link === null ? null : {
      label: `Open ${short}`,
      address: () => `${link}${encodeURIComponent(SETUP_REQUEST)}`,
      beside: false,
      next: 'Send it there. It asks before each step.',
    },
    copy: { label: 'Copy request', what: 'the request', text: () => SETUP_REQUEST, next: `Copied: paste it in ${short}.` },
  };
}

/** @type {AiApp[]} */
const APPS = [
  {
    id: 'claude',
    name: 'Claude (web, phone)',
    works: 'tab',
    agent: 'Claude',
    needs: 'any Claude plan. On Team and Enterprise an owner adds Cellucid first.',
    open: {
      label: 'Add to Claude',
      // Claude's own form for a connector, filled in.
      address: relay => `https://claude.ai/customize/connectors?${new URLSearchParams({
        modal: 'add-custom-connector', connectorName: CONNECTOR_NAME, connectorUrl: relay,
      })}`,
      beside: true,
      next: 'Press Add there, then Allow here.',
    },
    copy: null,
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT (web, phone)',
    works: 'tab',
    agent: 'ChatGPT',
    needs: 'a ChatGPT plan that lets you add a connector of your own.',
    open: null,
    copy: {
      label: 'Copy the address', what: 'the connector address', text: relay => relay,
      next: 'Copied: add it in ChatGPT as a connector.',
    },
  },
  {
    id: 'claude-desktop',
    name: 'Claude on this computer',
    works: 'files',
    agent: null,
    needs: 'Claude Desktop. An organization can switch extensions off.',
    open: { label: 'Get the extension', address: () => EXTENSION_ADDRESS, beside: false, next: 'Open the file: Claude installs it.' },
    copy: null,
  },
  byRequest({
    id: 'chatgpt-desktop', name: 'ChatGPT on this computer', short: 'ChatGPT', needs: 'the ChatGPT desktop app.',
    link: 'codex://new?prompt=',
  }),
  byRequest({
    id: 'claude-code', name: 'Claude Code', needs: 'a paid Claude plan, or an Anthropic Console account.',
    link: 'claude-cli://open?q=',
  }),
  byRequest({ id: 'codex', name: 'Codex', needs: 'a ChatGPT account, or an OpenAI API key.' }),
  byRequest({ id: 'vs-code', name: 'VS Code', needs: 'GitHub Copilot in VS Code.' }),
  byRequest({
    id: 'grok-build', name: 'Grok Build (formerly Cursor)', short: 'Grok Build', needs: 'a Grok Build account.',
    link: 'cursor://anysphere.cursor-deeplink/prompt?text=',
  }),
  byRequest({ id: 'other', name: 'Another app', short: 'your app', needs: 'an app that can run commands on this computer.' }),
];

export const AI_APPS = Object.freeze(APPS.map(app => Object.freeze(app)));

/** The kinds of app, as the list groups them. */
export const APP_KINDS = Object.freeze([
  Object.freeze({ works: 'tab', name: 'Works in this tab' }),
  Object.freeze({ works: 'files', name: 'Works on your files' }),
]);

/** The app called `id`; the first where there is none such (nothing chosen yet, or one no longer listed). */
export function aiAppOf(id) {
  return AI_APPS.find(app => app.id === id) ?? AI_APPS[0];
}

/**
 * The app a connection to this tab is shown with: the one that asks, else
 * `app` itself where it works in this tab.
 *
 * @param {Readonly<AiApp>} app - The one chosen now
 * @param {string} agent - Who asks (`Claude`, `ChatGPT`, a host's name)
 */
export function appOfConnection(app, agent) {
  return AI_APPS.find(each => each.agent === agent) ?? (app.works === 'tab' ? app : AI_APPS[0]);
}

/**
 * What to ask the app first. An app that opens files is given the name of
 * the one open here, when it is a file of this computer.
 *
 * @param {Readonly<AiApp>} app
 * @param {string|null} ownFile - The open dataset's file name, null for one from elsewhere and for none
 */
export function firstQuestion(app, ownFile) {
  if (app.works === 'tab') return 'What do you see in Cellucid?';
  return `Using Cellucid, analyze ${ownFile ?? 'my file'}.`;
}
