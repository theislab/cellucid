/**
 * @fileoverview The viewer channel's side of the application, for a viewer
 * that Python or R opened: the session bundle the host asks for, the host's
 * actions and pushed session files (`command-handler.js`), what the person
 * makes published to the host (`results.js`), every change of the history
 * and of the data mapping told to it (`history-events.js`), and an agent app
 * on the host's computer driving the viewer through a local connection
 * (`app/agent/bridge/agent-calls.js`).
 *
 * It owns that wiring, made once the interface exists, and ends it by
 * accepting the commands the host sent while the dataset opened. The channel
 * is `data/viewer-host-source.js`'s; the view of the viewer (its end, its
 * pointer hooks) is `host-view.js`'s; when each piece is made is the
 * start-up's (`app/main.js`).
 *
 * @module app/viewer-host/host-channel
 */

import { SAVE_DEFAULTS } from '../session/index.js';
import { getActions } from '../actions/index.js';
import { createAgentCalls } from '../agent/bridge/agent-calls.js';
import { getCurrentHistory, subscribeCurrentHistory } from '../history/current.js';
import { describeLoadFailure } from '../session/session-serializer.js';
import { isCancellation } from '../../utils/abort.js';
import { markReported } from '../../utils/errors.js';
import { createViewerHostCommandHandlers } from './command-handler.js';
import { createViewerHostHistoryEvents } from './history-events.js';
import { createViewerHostResults } from './results.js';

/**
 * Answer the host's requests for the session, as Save writes it: once the
 * changes under way have landed, a coloring still being read included (how
 * long the host waits is its own).
 *
 * @param {{
 *   viewerHostSource: import('../../data/viewer-host-source.js').ViewerHostDataSource,
 *   sessionSerializer: Object,
 *   actions: {whenLanded: () => Promise<void>},
 * }} options - `actions`: the page's dispatcher
 */
export function installViewerHostSessionBundles({ viewerHostSource, sessionSerializer, actions }) {

  viewerHostSource.onMessage(async message => {
    if (message.type !== 'requestSessionBundle') return;
    await actions.whenLanded();
    // The notebook gets the history as Save writes it (without the conversations).
    const bundle = await sessionSerializer.createSessionBundle({ choice: SAVE_DEFAULTS });
    viewerHostSource.sendSessionBundle(message.requestId, bundle);
  });
}

/**
 * Wire the host's commands, results, history events, mapping reports and
 * local agents, then accept the commands it sent meanwhile.
 *
 * @param {{
 *   viewerHostSource: import('../../data/viewer-host-source.js').ViewerHostDataSource,
 *   state: Object,
 *   dataSourceManager: Object,
 *   sessionSerializer: Object,
 *   loadSession: (file: File) => Promise<void>,
 *   datasetHistories: Object,
 *   computed: Parameters<typeof createViewerHostResults>[0]['computed'],
 *   agentPresence: Object|null,
 * }} options - `loadSession`: loads a session file on the cells it was saved on (`ui/modules/session-controls.js`
 *   `loadHostSession`); `computed`: the page's computed data (`app/compute/computed-data.js`), whose obs columns are
 *   published; `agentPresence`: the interface's agents (`ui.agents.presence`), or null.
 * @returns {Readonly<{results: ReturnType<typeof createViewerHostResults>, stop: () => void}>}
 *   `results`: what the person makes, published to the host; `stop`: ends the history events.
 */
export function installViewerHostChannel({
  viewerHostSource,
  state,
  dataSourceManager,
  sessionSerializer,
  loadSession,
  datasetHistories,
  computed,
  agentPresence
}) {

  const getCellIdentity = () => state.cellIdentity;
  viewerHostSource.setCellIdentityProvider(getCellIdentity);
  // The host's dataset, while the viewer shows it: a dataset the person
  // opened instead is not the one the host's cell positions describe.
  viewerHostSource.setShownDatasetProvider(() => (
    dataSourceManager.getCurrentSourceType() === viewerHostSource.type
      ? dataSourceManager.getCurrentDatasetId()
      : null
  ));
  const viewerHostResults = createViewerHostResults({
    state,
    viewerHostSource,
    getCellIdentity,
    computed,
    history: { getCurrentHistory, subscribeCurrentHistory }
  });
  /** The history shown once a file the host pushed is loaded or replayed. */
  const shownHistory = () => {
    const tree = datasetHistories.current()?.active ?? null;
    if (tree === null) throw new Error('The session was read, but no history shows it.');
    return { history: { id: tree.id, name: tree.name }, head: tree.headId };
  };
  // The host's actions, dispatched as the host's, and the session files it
  // pushes, loaded or replayed as the person loads or replays one (`command-handler.js`).
  const viewerHostCommandHandlers = createViewerHostCommandHandlers({
    getShownHostDataset: () => viewerHostSource.getShownHostDataset(),
    getHostRuntime: () => viewerHostSource.getHostRuntime(),
    actions: getActions(),
    loadSession: async file => {
      // In its place among the host's commands: once the changes asked for
      // before it have landed. The commands after it wait for it
      // (`ViewerHostDataSource.acceptDatasetCommands`).
      await getActions().whenLanded();
      try {
        await loadSession(file);
      } catch (error) {
        if (isCancellation(error)) throw error;
        // The load's card said it to the person; the host reads the same words.
        throw markReported(Object.assign(new Error(describeLoadFailure(error).message, { cause: error }), { code: error?.code }));
      }
      return shownHistory();
    },
    replaySession: async (file, { history, branch, mapping }) => {
      await getActions().whenLanded();
      const { report } = await datasetHistories.replay(() => sessionSerializer.openSessionFile(file), {
        mapping, choice: { file: file.name, history, branch }
      });
      return { ...shownHistory(), report };
    }
  });
  // Every change of the history reaches the host (`history-events.js`).
  const viewerHostHistoryEvents = createViewerHostHistoryEvents({
    notify: change => viewerHostSource.notifyHistoryChanged(change),
    getCurrentHistory,
    subscribeCurrentHistory,
    onError: error => console.error('[Main] Viewer host history report failed:', error)
  });
  // Every mapping change reaches the notebook, its own `mapping.set`
  // too (origin `notebook`): the action's answer says only that it ran.
  state.on('mapping:changed', ({ mapping, origin }) => {
    void viewerHostSource.notifyDataMapping({
      origin,
      mapping
    }).catch(error => {
      console.error('[Main] Viewer host data-mapping report failed:', error);
    });
  });
  // A change is answered once its results are sent: a script that holds the
  // answer pulls what the action made.
  viewerHostSource.onAction(async command => {
    const answer = await viewerHostCommandHandlers.handleAction(command);
    if (getActions().catalog.get(command.action).effect !== 'read') await viewerHostResults.sendNow();
    return answer;
  });
  viewerHostSource.onLoadSession(async load => {
    const answer = await viewerHostCommandHandlers.handleLoadSession(load);
    await viewerHostResults.sendNow();
    return answer;
  });
  // An agent app on this computer driving this viewer through the
  // host's `cellucid mcp` (`agent/bridge/agent-calls.js`): its calls run
  // as the agent through a local connection, under the person's
  // permissions, asked in the confirm card and answered back to the host.
  const localAgentCalls = createAgentCalls({
    actions: getActions(),
    kind: 'local',
    permissionFor: question => agentPresence?.permissionFor(question) ?? null,
    questionFor: signal => agentPresence?.questionFor(signal) ?? null,
    onResult: (id, result) => viewerHostSource.sendAgentResult(id, result),
    onAsking: (id, question) => viewerHostSource.sendAgentAsking(id, question),
    onAnswered: (id, allowed) => viewerHostSource.sendAgentAnswered(id, allowed),
    onProgress: (id, message) => viewerHostSource.sendAgentProgress(id, message),
  });
  viewerHostSource.onAgent({
    list: () => localAgentCalls.list(),
    call: call => {
      localAgentCalls.run(call).catch(error => console.error('[Main] An agent call could not be answered to the host:', error));
    },
    cancel: id => localAgentCalls.cancel(id),
    answer: (id, allowed) => {
      const signal = localAgentCalls.signalOf(id);
      if (signal !== null) agentPresence?.answer(signal, allowed);
    },
  });
  // The host stopped, or the viewer was opened elsewhere: no answer can reach its agents.
  viewerHostSource.onChannelEnd(() => localAgentCalls.failAll('The Cellucid viewer\'s link to its host ended'));
  // Every handler is in place: commands the host sent before run now, in
  // order; those of its dataset once that is open (`app/main.js`).
  viewerHostSource.acceptCommands();
  return Object.freeze({
    results: viewerHostResults,
    stop: () => viewerHostHistoryEvents.stop()
  });
}
