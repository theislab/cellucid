/**
 * One word for one thing, spelled one way, wherever a person, an agent or
 * another program reads it: the interface, the actions an agent and the
 * packages call, the records a session file, this browser's storage and the
 * viewer channel hold.
 *
 * An independent line of work on a dataset is a **history**. The word
 * "tracker" is left to what tracks something else: a download, a frame rate,
 * the shapes of the arrays an agent sent, usage analytics.
 *
 * The spelling is US (`assets/css/README.md`, "Wording and numbers").
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { interfaceTexts } from '../scripts/interface-text.mjs';
import { catalogDocument, createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { mcpToolsDocument } from '../assets/js/app/agent/bridge/local-agents.js';
import { historyModelDocument } from '../assets/js/app/history/model.js';
import { viewerProtocolDocument } from '../assets/js/data/viewer-protocol.js';
import { REPOSITORY_ROOT } from './helpers/source-files.mjs';

/** What else is called a tracker: a module's name, or a sentence that says which tracker. */
const ANOTHER_TRACKER = /^\.{1,2}\/[\w./-]*tracker\.js$|\b(download|performance|input-latency)[ -]tracker\b/i;

/** The British spelling of the words the interface uses; `aria-labelledby` is HTML's. */
const BRITISH = new RegExp([
  '(?:colour|neighbour|behaviour|flavour|favour)', '(?:label|cancel|model|signal|travel)l(?:ed|ing)\\b(?!by)', '\\bcent(?:re|res|red|ring)\\b',
  '\\bgrey', '\\blicence', '\\bcatalogue', '\\bartefact', '\\banalys(?:ed|ing)\\b',
  '(?:normal|optim|minim|maxim|summar|visual|recogn|categor|initial|regular|standard|parameter|random|serial|util|penal|discret|vector|general|material|local|final|synchron|special|character|equal|quant|memor|priorit|symmetr|linear|factor|token|sanit|stabil|custom|harmon|capital|organ)is(?:e|es|ed|er|ers|ing|ation|ations|able)\\b',
].join('|'), 'i');
/** What the interface's code holds in strings that no person reads: the programs of the GPU, and the exercises that hold them to the CPU's. */
const PROGRAMS = /^assets\/js\/(?:rendering|numerics|app\/compute\/kernels)\//;
/** A key or a name, not words: one lower-case token ("labelled"; a path of them, as another protocol names a message), or matplotlib's color map. */
const NAME = /^[a-z][\w-]*(?:\/[a-z][\w-]*)*(?:\(\))?$|^Greys$/;

/** What an agent, the packages and a file read, as the documents they are published as. */
function documents() {
  const actions = catalogDocument(createActionCatalog(ACTION_DEFINITIONS));
  return { actions, tools: mcpToolsDocument(actions, '0'.repeat(64)), records: historyModelDocument(), channel: viewerProtocolDocument() };
}

/** Every place in a document of the interface's contracts, with a little of what stands around it. */
const around = (document, words) => JSON.stringify(document).match(new RegExp(`.{0,60}(?:${words.source}).{0,60}`, 'gi')) ?? [];

test('the interface calls an independent line of work a history', () => {
  const places = [...interfaceTexts(REPOSITORY_ROOT, /tracker/i)]
    .filter(({ text }) => /tracker/i.test(text) && !ANOTHER_TRACKER.test(text))
    .map(({ text, place }) => `${place}: ${text.trim()}`);
  assert.deepEqual(places, [], 'say "history", or name what is tracked in ANOTHER_TRACKER');
});

test('so do the actions, the agents\' tools, the records of a session and the viewer channel', () => {
  for (const [name, document] of Object.entries(documents())) assert.deepEqual(around(document, /tracker/), [], name);
});

test('the interface is written in US spelling', () => {
  const places = [...interfaceTexts(REPOSITORY_ROOT, BRITISH)]
    .filter(({ text, place }) => BRITISH.test(text) && !PROGRAMS.test(place) && !NAME.test(text))
    .map(({ text, place }) => `${place}: ${around(text, BRITISH)[0]}`);
  assert.deepEqual(places, []);
});

test('so are the descriptions of the actions and of the agents\' tools', () => {
  const { actions, tools } = documents();
  /** @param {any} node @param {string[]} into */
  const sentences = (node, into) => {
    if (typeof node === 'string') { if (/\s/.test(node)) into.push(node); } else if (node !== null && typeof node === 'object') for (const each of Object.values(node)) sentences(each, into);
    return into;
  };
  assert.deepEqual(sentences({ actions, tools }, []).filter(text => BRITISH.test(text)), []);
});
