/**
 * @fileoverview The community annotation sidebar panel.
 *
 * Rebuilds the whole section on every `render()` while the section is open
 * (a closed section only records that it is stale, and renders when it is
 * opened; one asked for during a press in it renders when the press ends,
 * `visibility-gate.js`): the offline and sign-in
 * gating, the GitHub sync block, the profile block, the per-field annotation
 * settings, the derived consensus column, and the exports/cache accordion.
 *
 * Everything the panel owns is view state — which field is selected, which
 * accordion is open, the consensus column draft, the information-popover
 * sequence, and the identity button that modals return focus to. None of it
 * outlives a render except across renders of the same controls instance, and
 * nothing outside this module reads it, which is why it lives here rather than
 * in the controls closure. Sync status, context ownership, identity, and the
 * connection wizard all belong to the controls and arrive through `controller`.
 *
 * @module ui/modules/community-annotation/controls-panel
 */

import { ANNOTATION_PAUSED_HERE, annotationDatasetIdOf } from '../../../community-annotations/runtime-context.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { annotationFieldKey, unvotableNameReason } from '../../../community-annotations/field-names.js';
import {
  getAnnotationRepoForDataset,
} from '../../../community-annotations/repo-store.js';
import {
  isAnnotationRepoConnected,
  isSimulateRepoConnectedEnabled,
} from '../../../community-annotations/access-store.js';
import {
  createStatusIcon,
  createStatusRow,
  downloadJsonAsFile,
  el,
} from './dom.js';
import { toCleanString } from '../../../../utils/clean-string.js';
import { createDomId } from '../../../utils/dom-id.js';
import { NONE_TO_CHOOSE } from '../../../utils/field-constants.js';
import {
  createButton,
  createDisclosure,
  createField,
  createGroup,
  createIconButton,
  createSliderField,
  createStatusLine,
} from '../../components/controls.js';
import { confirmAsync } from './modal-shell.js';
import { assertExactGitHubLogin } from './identity-assertions.js';
import {
  MIN_ANNOTATORS_REFUSAL,
  minAnnotatorsFromInput,
  formatPctSigned11,
  sliderValueToThreshold,
  thresholdToSliderValue,
} from './consensus-math.js';
import { refuseEntry, refuseField } from '../../core/focus-field.js';
import { createVisibilityGatedRender } from '../../core/visibility-gate.js';
import { pendingDetail, pendingLine } from './published-baseline.js';
import { PLACES } from '../../../../words/place-names.js';
import { annotationShareLink, dataLinkLeavesOutAccess, getUrlAnnotationRepo } from '../../../url-state.js';
import { parseCanonicalGitHubRepositoryReference } from '../../../community-annotations/github-reference.js';
import { isAbortSignal, onAbort } from '../../../../utils/abort.js';
import { failureDetails, joinFailure, sayFailure } from '../../../../utils/errors.js';
import { fieldByAnnotationKey } from '../../../community-annotations/field-names.js';
import {
  consensusColumnStatus,
  defaultConsensusColumnKey,
  repositoryConsensusSettings,
} from './consensus-column.js';
import { openADatasetTo } from '../../../../words/no-dataset.js';
import { copyText } from '../../../utils/clipboard.js';
import { realmHosts } from '../../../../formats/io/hosts.js';
import { createControlMark } from '../../components/control-mark.js';
import { headingOf, votingMark } from '../field-marks.js';
import { VARIABLE_TYPE_LABELS } from '../../../../words/data-names.js';

const CONSENSUS_SNAPSHOT_FILENAME = 'cellucid-consensus.json';

/** A categorical column of obs that is not deleted: what "Manage annotation" may choose for the person. */
const isObsCategory = field => field?.kind === 'category' && field._isDeleted !== true && (field.obsm ?? null) === null;

/**
 * The column "Manage annotation" starts on, by its key in the repository
 * (`annotationFieldKey`), or null when the dataset has none to start on: the
 * one the view is colored by when it is a categorical obs column, else the
 * first categorical obs column. A column of an obsm frame is listed and can
 * be chosen, never chosen for the person (`app/first-coloring.js` follows
 * the same rule).
 *
 * @param {ReadonlyArray<object>} fields - The dataset's fields (`state.getFields()`)
 * @param {object|null} active - The field the view is colored by
 * @returns {string|null}
 */
export function manageAnnotationDefault(fields, active) {
  if (isObsCategory(active) && active.key) return annotationFieldKey(active);
  return fields.filter(isObsCategory).map(annotationFieldKey).find(Boolean) ?? null;
}

/**
 * Members the panel needs from the community annotation controls.
 */
const REQUIRED_CONTROLLER_MEMBERS = Object.freeze([
  'isContextDestroyed',
  'getAnnotationPause',
  'useAnnotationHere',
  'pendingChanges',
  'publishNow',
  'pullNow',
  'whenSyncIdle',
  'getSyncError',
  'getSyncErrorLink',
  'applyConsensusColumn',
  'connectRepoFlow',
  'editIdentityFlow',
  'ensureIdentityForUserKey',
  'getCacheContext',
  'getCacheUserId',
  'getCacheUserKey',
  'getGitHubLogin',
  'isContextOwnerCurrent',
  'observeBackgroundTask',
  'openGitHubConnectionFlow',
  'publishContextOwner',
  'startBackgroundTask',
]);

/**
 * Build the sidebar renderer for one community annotation controls instance.
 *
 * @param {object} controller
 * @returns {{render: () => void}}
 */
export function createControlsPanel(controller) {
  if (controller === null || typeof controller !== 'object') {
    throw Object.assign(new TypeError(
      'The community annotation panel requires the controls interface'
    ), { code: 'annotation-panel-controller' });
  }
  for (const member of REQUIRED_CONTROLLER_MEMBERS) {
    if (typeof controller[member] !== 'function') {
      throw Object.assign(new TypeError(
        `The community annotation panel requires controller.${member}()`
      ), { code: 'annotation-panel-controller' });
    }
  }
  const {
    container,
    lifecycleSignal,
    state,
    dataSourceManager,
    infoPopovers,
    session,
    access,
    fileCache,
    notifications,
    githubAuth,
    annotatableSettingsDraft,
    annotatableSettingsDirty,
    applyConsensusColumn,
    connectRepoFlow,
    editIdentityFlow,
    ensureIdentityForUserKey,
    getCacheContext,
    getCacheUserId,
    getCacheUserKey,
    getGitHubLogin,
    isContextOwnerCurrent,
    observeBackgroundTask,
    openGitHubConnectionFlow,
    publishContextOwner,
    startBackgroundTask,
  } = controller;
  if (
    !(container instanceof HTMLElement) ||
    state === null ||
    typeof state !== 'object' ||
    infoPopovers === null ||
    typeof infoPopovers !== 'object' ||
    annotatableSettingsDraft === null ||
    typeof annotatableSettingsDraft !== 'object' ||
    !(annotatableSettingsDirty instanceof Set) ||
    !isAbortSignal(lifecycleSignal)
  ) {
    throw Object.assign(new TypeError(
      'The community annotation panel requires its container, its lifecycle signal, the visualization state, the information popover controller, and the annotatable settings draft'
    ), { code: 'annotation-panel-parts' });
  }

  let selectedFieldKey = null;
  // Derived consensus column (manual, optional): the annotated column (its
  // dataset key, `field-names.js`), and what the person changed of its
  // defaults, per column. The defaults are the column's repository rule
  // and the key `community_<column>` (`consensus-column.js`).
  let consensusSourceFieldKey = null;
  /** @type {Map<string, {key?: string, minAnnotators?: number, threshold?: number}>} */
  const consensusEdits = new Map();
  // Community annotation collapsibles: closed by default; only one may be open at a time.
  /** @type {'consensus-column'|'manage'|'exports-cache'|null} */
  let openAccordionKey = null;

  let identityEditButton = null;

  let infoPopoverSequence = 0;

  function createInfoTooltip(label, tip) {
    const btn = el(
      'button',
      { className: 'info-btn' },
      [el('span', { 'aria-hidden': 'true', text: 'i' })]
    );
    const tooltip = el('div', { className: 'info-tooltip' });
    infoPopoverSequence += 1;
    infoPopovers.configurePair(btn, tooltip, {
      id: `community-annotation-info-${infoPopoverSequence}`,
      label,
      tip
    });

    return { btn, tooltip };
  }

  /**
   * A sub-section of the panel: a heading with its info popover trigger, and
   * the controls it names, grouped under it (`role="group"` labeled by the
   * heading).
   *
   * @param {string} title
   * @param {{btn: HTMLElement, tooltip: HTMLElement}} info
   * @returns {HTMLElement}
   */
  function createInfoGroup(title, info) {
    const group = createGroup({ title, info: info.btn });
    group.root.appendChild(info.tooltip);
    return group.root;
  }

  // The panel is rebuilt on every session change and every active field
  // change, and its section is closed by default: while it cannot be seen a
  // render only marks the panel stale, and showing it renders once.
  const gatedRender = createVisibilityGatedRender(container, renderNow);
  onAbort(lifecycleSignal, () => gatedRender.destroy());

  function resolveIdentityModalFocus() {
    if (controller.isContextDestroyed()) return null;
    if (
      identityEditButton instanceof HTMLButtonElement &&
      identityEditButton.isConnected &&
      !identityEditButton.disabled
    ) {
      return identityEditButton;
    }
    const details = container.closest('details');
    if (!(details instanceof HTMLDetailsElement)) return null;
    const summary = [...details.children].find(
      child => child.tagName === 'SUMMARY'
    );
    return summary instanceof HTMLElement && summary.isConnected
      ? summary
      : null;
  }

  /** A failure as the panel shows it: one plain line, what mends it as a link, GitHub's own words behind Details. */
  function failureLines(failure) {
    const [headline, ...rest] = String(failure).split('\n').map(line => line.trim()).filter(Boolean);
    const lines = [createStatusLine({ tone: 'danger', text: headline ?? String(failure) }).root];
    const errorLink = controller.getSyncErrorLink();
    if (errorLink !== null) {
      lines.push(el('a', {
        className: 'community-annotation-error-link',
        href: errorLink.url,
        target: '_blank',
        rel: 'noopener noreferrer',
        text: errorLink.label,
        'data-community-annotation-action': 'sync-error-link',
      }));
    }
    if (rest.length > 0) {
      const details = createDisclosure({ title: 'Details', className: 'disclosure-inline details-disclosure community-annotation-error-details' });
      details.content.appendChild(el('p', { className: 'field-help', text: rest.join('\n') }));
      lines.push(details.root);
    }
    return lines;
  }

  /** The consensus column's settings for the annotated column `fieldKey`: its defaults, with the person's edits. */
  function consensusChoiceOf(fieldKey) {
    const found = fieldKey === null ? null : fieldByAnnotationKey(state, fieldKey);
    const rule = fieldKey === null ? { minAnnotators: 1, threshold: 0.5 } : repositoryConsensusSettings(session, fieldKey);
    const edits = (fieldKey === null ? null : consensusEdits.get(fieldKey)) ?? {};
    return {
      key: edits.key ?? (found === null ? '' : defaultConsensusColumnKey(found.field)),
      minAnnotators: edits.minAnnotators ?? rule.minAnnotators,
      threshold: edits.threshold ?? rule.threshold,
    };
  }

  function editConsensusChoice(fieldKey, edit) {
    if (fieldKey === null) return;
    consensusEdits.set(fieldKey, { ...(consensusEdits.get(fieldKey) ?? {}), ...edit });
  }

  function readConsensusColumnSettings() {
    const choice = consensusChoiceOf(consensusSourceFieldKey);
    return {
      sourceFieldKey: consensusSourceFieldKey,
      columnKey: choice.key,
      minAnnotators: choice.minAnnotators,
      threshold: choice.threshold,
    };
  }

  /** Build a stale consensus column again under its name, from its column, with the rule it was built with. */
  function rebuildConsensusColumn(column) {
    const built = (state.getFields?.() ?? []).find((field) => field?.key === column.key && field._isDeleted !== true);
    const settings = built?._operation?.settings ?? repositoryConsensusSettings(session, column.fieldKey);
    return applyConsensusColumn(() => ({
      sourceFieldKey: column.fieldKey,
      columnKey: column.key,
      minAnnotators: settings.minAnnotators,
      threshold: settings.threshold,
    }));
  }

  function render() {
    gatedRender.request();
  }

  function renderNow() {
    if (controller.isContextDestroyed()) return;
    identityEditButton = null;
    infoPopovers.closeWithin(container);
    container.innerHTML = '';
    infoPopoverSequence = 0;

    const datasetId = annotationDatasetIdOf(dataSourceManager) || null;
    const cacheUsername = getCacheUserKey();
    const repo = getAnnotationRepoForDataset(datasetId, cacheUsername);
    const repoConnectedForGating = isAnnotationRepoConnected(datasetId, cacheUsername);
    const online = realmHosts.online();
    if (!repoConnectedForGating) {
      const introInfo = createInfoTooltip('About community annotation', 'community-intro');
      const introBlock = createInfoGroup('Repository', introInfo);
      introBlock.appendChild(el('p', { className: 'status-line', text: 'Not connected.' }));
      // Why it is not connected now (a sign-in GitHub refused, a repository whose settings cannot be read).
      const introError = controller.getSyncError();
      if (introError) introBlock.append(...failureLines(introError));

      const actions = el('div', { className: 'community-annotation-suggestion-actions' });
      // A repository is connected per dataset, so None has nothing to
      // connect it to.
      if (datasetId === null) {
        introBlock.appendChild(el('p', {
          className: 'status-line',
          role: 'status',
          text: openADatasetTo('connect a repository'),
        }));
      } else if (!online) {
        introBlock.appendChild(el('p', {
          className: 'status-line',
          role: 'status',
          'data-tone': 'warning',
          text: 'Offline: GitHub actions are disabled.',
        }));
      } else if (getUrlAnnotationRepo() !== null && !introError) {
        // A link naming a repository is connected once GitHub knows who you
        // are: said, not left silent; one naming none is the link's.
        const named = getUrlAnnotationRepo();
        const valid = parseCanonicalGitHubRepositoryReference(named) !== null;
        introBlock.appendChild(el('p', {
          className: 'status-line',
          role: 'status',
          ...(valid ? {} : { 'data-tone': 'warning' }),
          text: valid
            ? `This link names the repository "${named}": Connect repo connects it, signing in with GitHub first.`
            : 'This link\'s "annotations" is not a repository: it is owner/repo or owner/repo@branch.',
        }));
      }
      const connectBtn = el('button', {
        type: 'button',
        className: 'btn',
        text: 'Connect repo',
        disabled: datasetId === null || !online,
        'data-community-annotation-action': 'github-connection',
      });
      connectBtn.addEventListener('click', () => {
        startBackgroundTask(
          () => connectRepoFlow({ reason: null }),
          { label: 'Unable to open GitHub annotation connection' },
        );
      });
      actions.appendChild(connectBtn);
      introBlock.appendChild(actions);
      container.appendChild(introBlock);
      return;
    }

    // GitHub sync. The panel opens on it: a separate "Community voting"
    // heading above it held nothing but its info button.
    const isAuthed = githubAuth.isAuthenticated();
    const authedUser = githubAuth.getUser();
    const login =
      authedUser === null
        ? ''
        : assertExactGitHubLogin(authedUser.login, 'Authenticated GitHub login');
    const syncInfo = createInfoTooltip('About community voting and GitHub sync', 'community-sync');
    const syncBlock = createInfoGroup('GitHub sync', syncInfo);

    const storedRepoName = repo ? String(repo).split('@')[0] : '';
    const connectedName = isAuthed ? storedRepoName : '';

    const copyShareLinkBtn = (() => {
      if (!repo) return null;
      const btn = createIconButton({
        label: 'Copy share link (includes @branch)',
        icon: createStatusIcon('copy').outerHTML,
      });
      btn.addEventListener('click', () => {
        startBackgroundTask(async () => {
          const { href } = window.location;
          await copyText(annotationShareLink(href, String(repo)), {
            what: 'the share link',
            success: dataLinkLeavesOutAccess(href)
              ? 'Share link copied, without the access key your data link carries.'
              : 'Share link copied.',
            category: 'annotation',
            notifications,
          });
        }, { label: 'Unable to copy the annotation share link' });
      });
      return btn;
    })();

    const statusList = el('div', { className: 'control-box community-annotation-status-list community-annotation-status-panel' });
    // The dataset by its name; its id (what the repository files it under) on hover.
    const datasetName = toCleanString(dataSourceManager?.getCurrentMetadata?.()?.name) || datasetId;
    const datasetRow = createStatusRow({
      icon: 'dataset',
      tone: datasetId ? 'ok' : 'warn',
      key: 'Dataset',
      value: datasetId ? ` ${datasetName}` : ' —',
    }).row;
    if (datasetId && datasetName !== datasetId) datasetRow.title = `Dataset id in the repository: ${datasetId}`;
    statusList.appendChild(datasetRow);
    statusList.appendChild(createStatusRow({
      icon: 'github',
      tone: isAuthed ? 'ok' : 'warn',
      key: 'GitHub',
      value: isAuthed ? (login ? ` @${login}` : ' signed in') : ' not connected',
    }).row);
    statusList.appendChild(createStatusRow({
      icon: 'repo',
      tone: connectedName ? 'ok' : 'warn',
      key: 'Repo',
      value: connectedName ? ` ${connectedName}` : (storedRepoName && !isAuthed ? ` ${storedRepoName} (sign in)` : ' not connected'),
      actions: copyShareLinkBtn ? [copyShareLinkBtn] : []
    }).row);

    syncBlock.appendChild(statusList);

    if (!online) {
      syncBlock.appendChild(createStatusLine({
        tone: 'warning',
        text: 'Offline: GitHub actions are disabled.',
      }).root);
    }

    // Another tab annotates this dataset and repository: one line, and Use here.
    const pause = controller.getAnnotationPause();
    if (pause !== null) {
      const pauseRow = el('div', { className: 'community-annotation-pause', role: 'group', 'aria-label': 'Annotation paused' });
      pauseRow.appendChild(createStatusLine({ tone: 'warning', text: ANNOTATION_PAUSED_HERE }).root);
      const useHere = createButton({
        label: 'Use here',
        title: 'Annotate in this tab: the other tab pauses (what it has is kept).',
      });
      useHere.dataset.communityAnnotationAction = 'use-here';
      useHere.addEventListener('click', () => controller.useAnnotationHere());
      pauseRow.appendChild(useHere);
      syncBlock.appendChild(pauseRow);
      container.appendChild(syncBlock);
      return;
    }

    const currentSyncError = controller.getSyncError();
    if (currentSyncError) syncBlock.append(...failureLines(currentSyncError));

    // Connected by a link, this browser holds nobody's votes and no column to vote on until the first Pull.
    if (repoConnectedForGating && isAuthed && session.getLastPullAt() === null) {
      const unpulledRow = el('div', { className: 'community-annotation-unpulled', role: 'group', 'aria-label': 'Not pulled' });
      unpulledRow.appendChild(createStatusLine({ tone: 'info', text: 'Votes not pulled yet' }).root);
      const pullBtn = createButton({ label: 'Pull latest', title: `Read the columns to vote on and everybody's votes from ${storedRepoName}` });
      pullBtn.dataset.communityAnnotationAction = 'pull';
      pullBtn.disabled = !online;
      pullBtn.addEventListener('click', () => controller.pullNow());
      unpulledRow.appendChild(pullBtn);
      syncBlock.appendChild(unpulledRow);
    }

    // What of the person's own work is not published yet, with Publish.
    const pending = isAuthed ? controller.pendingChanges() : null;
    const pendingText = pendingLine(pending);
    if (pendingText !== null) {
      const pendingRow = el('div', { className: 'community-annotation-pending', role: 'group', 'aria-label': 'Not published' });
      const line = createStatusLine({ tone: 'info', text: pendingText }).root;
      line.title = `Not published yet: ${pendingDetail(pending)}.`;
      pendingRow.appendChild(line);
      const publishBtn = createButton({ label: 'Publish', title: `Publish ${pendingDetail(pending)} to ${storedRepoName}` });
      publishBtn.dataset.communityAnnotationAction = 'publish';
      publishBtn.disabled = !online;
      publishBtn.addEventListener('click', () => controller.publishNow());
      pendingRow.appendChild(publishBtn);
      syncBlock.appendChild(pendingRow);
    }

    const syncActions = el('div', { className: 'community-annotation-sync-actions' });
    const openSyncBtn = el('button', {
      type: 'button',
      className: 'btn',
      text: 'GitHub sync…',
      'data-community-annotation-action': 'github-connection',
    });
    openSyncBtn.disabled = !online;
    openSyncBtn.addEventListener('click', () => {
      observeBackgroundTask(
        openGitHubConnectionFlow({
          reason: null,
          datasetId,
          cacheUser: cacheUsername,
          login,
          currentRepo: repo,
        }),
        { label: 'Unable to open GitHub annotation sync' },
      );
    });
    syncActions.appendChild(openSyncBtn);
    syncBlock.appendChild(syncActions);

    // Keep the panel minimal unless a repo is connected (or dev-simulated).
    // This avoids showing lots of offline controls that depend on repo config/roles.
    if (!repoConnectedForGating) {
      container.appendChild(syncBlock);
      return;
    }

    // Community annotation collapsibles: closed by default, at most one open.
    const disclosures = new Map();
    const createPeerDisclosure = (key, title, tip) => {
      const disclosure = createDisclosure({
        title,
        tip,
        expanded: openAccordionKey === key,
        onToggle: (expanded) => {
          openAccordionKey = expanded ? key : null;
          for (const [peerKey, peer] of disclosures) {
            if (peerKey !== key) peer.setExpanded(openAccordionKey === peerKey);
          }
        },
      });
      disclosures.set(key, disclosure);
      return disclosure;
    };

    container.appendChild(syncBlock);

    // The annotated columns shown, by their dataset key; each shown by its name here.
    const annotatedForConsensus = session.getAnnotatedFields()
      .map((fieldKey) => ({ fieldKey, found: fieldByAnnotationKey(state, fieldKey) }))
      .filter(({ found }) => found !== null && found.field.kind === 'category');
    const annotatableKeysForConsensus = annotatedForConsensus.map(({ fieldKey }) => fieldKey);
    if (!consensusSourceFieldKey || !annotatableKeysForConsensus.includes(consensusSourceFieldKey)) {
      consensusSourceFieldKey = annotatableKeysForConsensus[0] || null;
    }
    const consensusChoice = consensusChoiceOf(consensusSourceFieldKey);

    const consensusDisclosure = createPeerDisclosure(
      'consensus-column',
      'Consensus column',
      'community-consensus-column'
    );
    const content = consensusDisclosure.content;

    // The consensus columns built here whose consensus changed since (a Pull, a vote): one line each.
    for (const column of consensusColumnStatus(state, session)) {
      if (!column.stale) continue;
      const line = el('div', { className: 'community-annotation-consensus-stale' });
      line.appendChild(createStatusLine({
        tone: 'warning',
        text: `${column.key}: consensus changed since built (${column.changed} ${column.changed === 1 ? 'category' : 'categories'})`,
      }).root);
      const rebuild = createButton({
        label: 'Rebuild',
        title: `Build ${column.key} again from the consensus now, with the rule it was built with`,
        onClick: () => {
          startBackgroundTask(
            async () => {
              await controller.whenSyncIdle(null);
              await rebuildConsensusColumn(column);
            },
            { label: 'Unable to rebuild the community consensus column' },
          );
        },
      });
      line.appendChild(rebuild);
      content.appendChild(line);
    }

    // Source annotatable column selector
    const srcWrap = el('div', { className: 'control-block' });
    const srcSelectId = createDomId('community-annotation-consensus-source');
    srcWrap.appendChild(el('label', { for: srcSelectId, text: 'Annotatable column' }));
    const srcSelect = el('select', {
      id: srcSelectId,
      className: 'obs-select'
    });
    if (!annotatableKeysForConsensus.length) {
      srcSelect.appendChild(el('option', { value: '', text: NONE_TO_CHOOSE }));
      setControlAvailability(srcSelect, 'this dataset has no annotatable column; make one annotatable first');
    } else {
      for (const { fieldKey, found } of annotatedForConsensus) {
        srcSelect.appendChild(el('option', { value: fieldKey, text: found.field.key }));
      }
      srcSelect.value = consensusSourceFieldKey || annotatableKeysForConsensus[0];
      srcSelect.addEventListener('change', () => {
        consensusSourceFieldKey = toCleanString(srcSelect.value) || null;
        // Its own key and rule are shown.
        render();
      });
    }
    srcWrap.appendChild(srcSelect);
    content.appendChild(srcWrap);

    // Consensus column key
    const consensusKeyWrap = el('div', { className: 'control-block' });
    const consensusKeyInputId = createDomId(
      'community-annotation-consensus-key'
    );
    consensusKeyWrap.appendChild(el('label', {
      for: consensusKeyInputId,
      text: 'New column key'
    }));
    const consensusKeyInput = el('input', {
      id: consensusKeyInputId,
      type: 'text',
      className: 'obs-select',
      placeholder: consensusSourceFieldKey === null ? 'community_<column>' : consensusChoice.key
    });
    consensusKeyInput.value = consensusChoice.key;
    consensusKeyInput.addEventListener('change', () => {
      editConsensusChoice(consensusSourceFieldKey, { key: String(consensusKeyInput.value || '').trim() });
    });
    consensusKeyWrap.appendChild(consensusKeyInput);
    content.appendChild(consensusKeyWrap);

    // Consensus threshold + min annotators: the column's repository rule unless changed here.
    const consensusSettings = el('div', { className: 'community-annotation-settings' });
    const threshold = createSliderField({
      label: 'Consensus threshold',
      min: -100,
      max: 100,
      step: 1,
      value: Number(thresholdToSliderValue(consensusChoice.threshold)),
      format: (value) => formatPctSigned11(sliderValueToThreshold(value)),
      onInput: (value) => {
        editConsensusChoice(consensusSourceFieldKey, { threshold: sliderValueToThreshold(value) });
      },
    });
    consensusSettings.appendChild(threshold.root);

    const minWrap = el('div', { className: 'control-block' });
    const minInputId = createDomId('community-annotation-consensus-min');
    minWrap.appendChild(el('label', {
      for: minInputId,
      text: 'Min annotators'
    }));
    const minInput = el('input', {
      id: minInputId,
      type: 'number',
      className: 'obs-select',
      value: String(consensusChoice.minAnnotators),
      min: '0',
      step: '1'
    });
    minInput.addEventListener('change', () => {
      const minAnnotators = minAnnotatorsFromInput(minInput.value);
      if (minAnnotators === null) refuseEntry(minInput, MIN_ANNOTATORS_REFUSAL);
      else editConsensusChoice(consensusSourceFieldKey, { minAnnotators });
    });
    minWrap.appendChild(minInput);
    consensusSettings.appendChild(minWrap);
    content.appendChild(consensusSettings);

    const applyActions = el('div', { className: 'community-annotation-consensus-actions' });
    const applyBtn = createButton({
      label: 'Build derived column',
      variant: 'primary',
      onClick: () => {
        if (minAnnotatorsFromInput(minInput.value) === null) {
          refuseField(minInput, MIN_ANNOTATORS_REFUSAL);
          return;
        }
        startBackgroundTask(
          async () => {
            await controller.whenSyncIdle(null);
            await applyConsensusColumn(readConsensusColumnSettings);
          },
          { label: 'Unable to build the community consensus column' },
        );
      },
    });
    applyBtn.disabled = !consensusSourceFieldKey;
    applyActions.appendChild(applyBtn);
    content.appendChild(applyActions);

    // Profile (asked once per GitHub username; editable)
    const profile = session.getProfile();
    const identityInfo = createInfoTooltip('About annotation profiles', 'community-profile');
    const identityBlock = createInfoGroup('Profile', identityInfo);

    const authedLogin = getGitHubLogin();
    // Allow editing when signed in OR when dev override is enabled
    const canEdit = Boolean(githubAuth.isAuthenticated?.() && authedLogin) || isSimulateRepoConnectedEnabled();
    const profileBox = el('div', { className: 'control-box community-annotation-profile-box' });
    const addProfileRow = (key, value) => {
      profileBox.appendChild(el('div', { className: 'community-annotation-profile-row' }, [
        el('span', { className: 'community-annotation-profile-key', text: String(key || '') }),
        el('span', { className: 'community-annotation-profile-val', text: String(value || '') })
      ]));
    };
    addProfileRow('GitHub', githubAuth.isAuthenticated?.() ? 'connected' : 'not connected');
    addProfileRow('User', `@${authedLogin || 'local'}`);
    if (profile?.displayName) addProfileRow('Name', profile.displayName);
    if (profile?.title) addProfileRow('Title', profile.title);
    if (profile?.orcid) addProfileRow('ORCID', profile.orcid);
    if (profile?.linkedin) addProfileRow('LinkedIn', profile.linkedin);
    identityBlock.appendChild(profileBox);

    const identityActions = el('div', { className: 'community-annotation-identity-actions' });
    const editBtn = createButton({
      label: 'Edit',
      className: 'community-annotation-profile-edit',
    });
    identityEditButton = editBtn;
    const clearBtn = createButton({ label: 'Clear' });
    identityActions.appendChild(editBtn);
    identityActions.appendChild(clearBtn);
    identityBlock.appendChild(identityActions);

    editBtn.disabled = !canEdit;
    clearBtn.disabled = !canEdit;
    editBtn.title = editBtn.disabled ? 'Sign in first.' : 'Edit your attribution info (published in your GitHub user file).';
    clearBtn.title = clearBtn.disabled ? 'Sign in first.' : 'Clear your profile fields (Publish to update GitHub).';

    editBtn.addEventListener('click', (event) => {
      const returnFocusTo = event.currentTarget;
      if (!(returnFocusTo instanceof HTMLButtonElement)) {
        throw Object.assign(new TypeError(
          'Community annotation profile edit requires its button owner'
        ), { code: 'annotation-profile-button' });
      }
      startBackgroundTask(async () => {
        if (!canEdit) return;
        const loginOrLocal = authedLogin || 'local';
        await ensureIdentityForUserKey({ userKey: getCacheUserKey(), login: loginOrLocal, githubUserId: githubAuth.getUser?.()?.id ?? null });
        await editIdentityFlow({
          suggestedUsername: loginOrLocal,
          returnFocusTo,
          returnFocusResolver: resolveIdentityModalFocus
        });
      }, { label: 'Unable to edit the annotation profile' });
    });

    clearBtn.addEventListener('click', () => {
      startBackgroundTask(async () => {
        if (!canEdit) return;
        const owner = publishContextOwner(getCacheContext({}));
        const loginOrLocal = authedLogin || 'local';
        const ok = await confirmAsync({
          title: 'Clear profile?',
          message: `Clear your profile fields for @${loginOrLocal} in this session?\n\nPublish to update your GitHub user file.`,
          confirmText: 'Clear',
          signal: owner.signal,
        });
        if (!ok || !isContextOwnerCurrent(owner)) return;
        await controller.whenSyncIdle(owner.signal);
        if (!isContextOwnerCurrent(owner)) return;
        const currentProfile = session.getProfile();
        session.setProfile({
          ...currentProfile,
          login: loginOrLocal,
          displayName: '',
          title: '',
          orcid: '',
          linkedin: '',
        });
        render();
      }, { label: 'Unable to clear the annotation profile' });
    });

    container.appendChild(identityBlock);
    // Collapsibles are appended at the bottom of this section.

    // ─────────────────────────────────────────────────────────────────────────
    // MANAGE ANNOTATION - author-only when connected to a repo
    // ─────────────────────────────────────────────────────────────────────────
    // Fields by their keys in the repository (the dataset's), shown by their local names.
    const annotated = session.getAnnotatedFields();
    const catFields = (state.getFields?.() || []).filter((f) => f?.kind === 'category' && f?._isDeleted !== true);
    const shownNameOf = new Map(catFields.map((f) => [annotationFieldKey(f), f.key]));
    const allKeys = [...shownNameOf.keys()].filter(Boolean);
    if (!selectedFieldKey || !allKeys.includes(selectedFieldKey)) {
      selectedFieldKey = manageAnnotationDefault(catFields, state.getActiveField?.() || null);
    }

    const hasSelection = Boolean(selectedFieldKey);
    const canManageAnnotatable = hasSelection && access.isAuthor();
    const role = access.getEffectiveRole?.() || access.getRole?.() || 'unknown';

    const manageDisclosure = createPeerDisclosure(
      'manage',
      PLACES.annotatedColumns.name,
      'community-annotated-columns'
    );
    const manageContent = manageDisclosure.content;

    if (role !== 'author') {
      const msg = role === 'unknown'
        ? 'Role: checking repo permissions…'
        : `Role: ${role}. Only authors can change this.`;
      manageContent.appendChild(el('p', { className: 'status-line', text: msg }));
    }

    // Field selector dropdown
    const fieldSelect = el('select', {
      id: createDomId('community-annotation-categorical-obs'),
      className: 'obs-select'
    });
    const votingMarkOf = key => {
      const enabled = annotated.includes(key);
      return votingMark({ annotated: enabled, closed: enabled && Boolean(session.isFieldClosed(key)) });
    };
    // The fields open to voting under the heading that says so, as Color by lists them.
    const voting = new Map();
    const others = [];
    for (const key of allKeys) {
      const mark = votingMarkOf(key);
      const shown = shownNameOf.get(key);
      const option = el('option', { value: key, text: shown === key ? key : `${shown} (${key} in the repository)` });
      if (mark === null) others.push(option);
      else headingOf(mark, voting, document).append(option);
    }
    fieldSelect.append(el('option', { value: '', text: allKeys.length ? 'None' : NONE_TO_CHOOSE }), ...voting.values(), ...others);
    const fieldMark = createControlMark(fieldSelect);
    fieldMark.set(selectedFieldKey ? votingMarkOf(selectedFieldKey) : null);
    if (selectedFieldKey) fieldSelect.value = selectedFieldKey;
    fieldSelect.addEventListener('change', () => {
      selectedFieldKey = fieldSelect.value || null;
      render();
    });
    manageContent.appendChild(createField({ label: VARIABLE_TYPE_LABELS.categorical_obs, control: fieldSelect, mark: fieldMark.root }));

    const manageActions = el('div', { className: 'community-annotation-consensus-actions', role: 'group', 'aria-label': 'Manage annotation actions' });

    const lockedReason = !hasSelection
      ? 'Select a categorical field first.'
      : (repoConnectedForGating && !access.isAuthor() ? 'Author (maintain/admin) required.' : '');
    const unvotable = hasSelection ? unvotableNameReason(selectedFieldKey) : null;
    const addBtn = createButton({ label: 'Add', title: lockedReason || unvotable || 'Mark this column as annotatable' });
    addBtn.disabled = !canManageAnnotatable || unvotable !== null;
    const removeBtn = createButton({ label: 'Remove', title: lockedReason || 'Remove this column from annotation' });
    removeBtn.disabled = !canManageAnnotatable;
    const isAnnotatable = hasSelection && annotated.includes(selectedFieldKey);
    const isClosed = isAnnotatable ? Boolean(session.isFieldClosed(selectedFieldKey)) : false;
    const closeBtn = isAnnotatable
      ? createButton({
        label: isClosed ? 'Reopen' : 'Close',
        title: isClosed ? 'Reopen this annotatable column for community voting.' : 'Close this annotatable column (voting disabled for annotators).',
      })
      : null;
    if (closeBtn !== null) closeBtn.disabled = repoConnectedForGating && !access.isAuthor();

    addBtn.addEventListener('click', () => {
      if (!selectedFieldKey) return;
      if (repoConnectedForGating && !access.isAuthor()) return;
      if (annotated.includes(selectedFieldKey)) {
        notifications.error(`"${selectedFieldKey}" is already in annotation list`, { category: 'annotation' });
        return;
      }
      session.setFieldAnnotated(selectedFieldKey, true);
      notifications.success(`Added "${selectedFieldKey}" to annotation`, { category: 'annotation', duration: 2200 });
      render();
    });

    removeBtn.addEventListener('click', () => {
      if (!selectedFieldKey) return;
      if (repoConnectedForGating && !access.isAuthor()) return;
      if (!annotated.includes(selectedFieldKey)) {
        notifications.error(`"${selectedFieldKey}" is not in annotation list`, { category: 'annotation' });
        return;
      }
      session.setFieldAnnotated(selectedFieldKey, false);
      notifications.success(`Removed "${selectedFieldKey}" from annotation`, { category: 'annotation', duration: 2200 });
      render();
    });

    manageActions.appendChild(addBtn);
    manageActions.appendChild(removeBtn);
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        if (!selectedFieldKey) return;
        if (repoConnectedForGating && !access.isAuthor()) return;
        const next = !Boolean(session.isFieldClosed(selectedFieldKey));
        session.setFieldClosed(selectedFieldKey, next);
        notifications.success(next ? `Closed "${selectedFieldKey}"` : `Reopened "${selectedFieldKey}"`, { category: 'annotation', duration: 2200 });
        render();
      });
      manageActions.appendChild(closeBtn);
    }
    manageContent.appendChild(manageActions);

    // Per-annotatable voting consensus settings (author-controlled, per field; only shown once the field is annotatable).
    if (isAnnotatable) {
      const info = createInfoTooltip('About consensus settings', 'community-consensus-settings');

      const block = createInfoGroup('Consensus settings', info);
      block.classList.add('community-annotation-annotatable-settings');

      const canEditSettings = !repoConnectedForGating || access.isAuthor();
      const applied = session.getAnnotatableConsensusSettings(selectedFieldKey);
      if (!applied) {
        throw Object.assign(new Error(
          `Missing consensus settings for annotatable field ${JSON.stringify(selectedFieldKey)}`
        ), { code: 'annotation-field-settings-missing' });
      }
      if (
        !annotatableSettingsDirty.has(selectedFieldKey) ||
        !Object.hasOwn(annotatableSettingsDraft, selectedFieldKey)
      ) {
        annotatableSettingsDraft[selectedFieldKey] = { ...applied };
      }
      const draft = annotatableSettingsDraft[selectedFieldKey];

      const annotatableThreshold = createSliderField({
        label: 'Threshold',
        min: -100,
        max: 100,
        step: 1,
        value: Number(thresholdToSliderValue(draft.threshold)),
        format: (value) => formatPctSigned11(sliderValueToThreshold(value)),
        onCommit: (value) => {
          if (!canEditSettings) return;
          annotatableSettingsDraft[selectedFieldKey] = {
            ...annotatableSettingsDraft[selectedFieldKey],
            threshold: sliderValueToThreshold(value),
          };
          annotatableSettingsDirty.add(selectedFieldKey);
          render();
        },
      });
      setControlAvailability(annotatableThreshold.input, canEditSettings ? null : 'only the repository\'s author changes these settings');
      block.appendChild(annotatableThreshold.root);

      const annotatableMinWrap = el('div', { className: 'control-block' });
      const minInputId = createDomId(
        'community-annotation-annotatable-min'
      );
      annotatableMinWrap.appendChild(el('label', {
        for: minInputId,
        text: 'Min annotators'
      }));
      const minInput = el('input', {
        id: minInputId,
        type: 'number',
        className: 'obs-select',
        value: String(draft.minAnnotators),
        min: '0',
        step: '1',
        disabled: !canEditSettings
      });
      // Read as it is typed: Apply is there for the press that leaves the field (a button
      // enabled by that same press would not take it). What is no count is refused there and by Apply.
      minInput.addEventListener('input', () => {
        if (!canEditSettings) return;
        const minAnnotators = minAnnotatorsFromInput(minInput.value);
        if (minAnnotators !== null) {
          annotatableSettingsDraft[selectedFieldKey] = { ...annotatableSettingsDraft[selectedFieldKey], minAnnotators };
          annotatableSettingsDirty.add(selectedFieldKey);
        }
        apply.disabled = false;
        reset.disabled = false;
      });
      minInput.addEventListener('change', () => {
        if (minAnnotatorsFromInput(minInput.value) === null) refuseEntry(minInput, MIN_ANNOTATORS_REFUSAL);
      });
      annotatableMinWrap.appendChild(minInput);
      block.appendChild(annotatableMinWrap);

      const actions = el('div', { className: 'community-annotation-consensus-actions', role: 'group', 'aria-label': 'Consensus settings actions' });
      const settingsDirty = annotatableSettingsDirty.has(selectedFieldKey);
      const apply = createButton({ label: 'Apply', variant: 'primary' });
      apply.disabled = !canEditSettings || !settingsDirty;
      const reset = createButton({ label: 'Reset' });
      reset.disabled = !canEditSettings || !settingsDirty;
      apply.addEventListener('click', () => {
        if (!canEditSettings) return;
        if (minAnnotatorsFromInput(minInput.value) === null) {
          refuseField(minInput, MIN_ANNOTATORS_REFUSAL);
          return;
        }
        const next = Object.hasOwn(
          annotatableSettingsDraft,
          selectedFieldKey
        )
          ? annotatableSettingsDraft[selectedFieldKey]
          : applied;
        session.setAnnotatableConsensusSettings(selectedFieldKey, next);
        annotatableSettingsDirty.delete(selectedFieldKey);
        notifications.success('Consensus settings applied (local)', { category: 'annotation', duration: 1800 });
        render();
      });
      reset.addEventListener('click', () => {
        if (!canEditSettings) return;
        annotatableSettingsDraft[selectedFieldKey] = { ...applied };
        annotatableSettingsDirty.delete(selectedFieldKey);
        render();
      });
      actions.appendChild(apply);
      actions.appendChild(reset);
      block.appendChild(actions);

      manageContent.appendChild(block);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // CONSENSUS SNAPSHOT + LOCAL CACHE (one collapsible)
    // ─────────────────────────────────────────────────────────────────────────
    const exportsDisclosure = createPeerDisclosure(
      'exports-cache',
      'Snapshot and cache',
      'community-snapshot'
    );
    const exportsContent = exportsDisclosure.content;

    // Consensus snapshot. Its (i) is the disclosure's, above; the file name
    // is on the button's title.
    const consensusDownloadBlock = el('div', { className: 'control-block' });
    const consensusDownloadActions = el('div', { className: 'community-annotation-cache-actions', role: 'group', 'aria-label': 'Consensus snapshot actions' });
    const downloadBtn = createButton({
      label: 'Download',
      title: 'Download cellucid-consensus.json',
      onClick: () => {
        try {
          const doc = session.buildConsensusDocument({ includeComments: false, includeMergedFrom: false });
          if (!doc) throw Object.assign(new Error('Consensus snapshot unavailable'), { code: 'annotation-consensus-unavailable' });
          downloadJsonAsFile(CONSENSUS_SNAPSHOT_FILENAME, doc);
          notifications.success(
            `Downloaded ${CONSENSUS_SNAPSHOT_FILENAME}`,
            { category: 'annotation', duration: 2200 }
          );
        } catch (err) {
          notifications.error(`${joinFailure(`${CONSENSUS_SNAPSHOT_FILENAME} could not be written`, sayFailure(err))}`, { category: 'annotation', ...failureDetails(err) });
        }
      },
    });
    consensusDownloadActions.appendChild(downloadBtn);
    consensusDownloadBlock.appendChild(consensusDownloadActions);
    exportsContent.appendChild(consensusDownloadBlock);

    // Local cache
    const cacheInfo = createInfoTooltip('About local annotation data', 'community-cache');
    const cacheBlock = createInfoGroup('Local cache', cacheInfo);

    const cacheActions = el('div', { className: 'community-annotation-cache-actions', role: 'group', 'aria-label': 'Local cache actions' });
    const clearSessionBtn = createButton({ label: 'Clear session' });
    clearSessionBtn.addEventListener('click', () => {
      startBackgroundTask(async () => {
        const owner = publishContextOwner(getCacheContext({}));
        const ok = await confirmAsync({
          title: 'Clear local session?',
          message: 'This clears your local session state (votes, suggestions, comments, and annotatable-column selections) for the current dataset/repo/branch in this browser.',
          confirmText: 'Clear session',
          signal: owner.signal,
        });
        if (!ok || !isContextOwnerCurrent(owner)) return;
        await controller.whenSyncIdle(owner.signal);
        if (!isContextOwnerCurrent(owner)) return;
        session.clearLocalCache({ keepVotingMode: false });
        notifications.success('Local session cleared', { category: 'annotation', duration: 2200 });
        render();
      }, { label: 'Unable to clear the local annotation session' });
    });

    const cacheDatasetId = annotationDatasetIdOf(dataSourceManager) || null;
    const cacheUser = getCacheUserKey();
    const cacheUserId = getCacheUserId();
    const repoRef = getAnnotationRepoForDataset(cacheDatasetId, cacheUser) || null;
    const clearFilesBtn = createButton({ label: 'Clear downloads' });
    clearFilesBtn.disabled = !(cacheDatasetId && repoRef && cacheUserId);
    clearFilesBtn.addEventListener('click', () => {
      startBackgroundTask(async () => {
        if (!cacheDatasetId || !repoRef || !cacheUserId) return;
        const owner = publishContextOwner(getCacheContext({}));
        const ok = await confirmAsync({
          title: 'Clear downloaded files?',
          message:
            `This clears locally cached copies of raw files under annotations/users/ and annotations/moderation/.\n\n` +
            `Tip: Pull again to re-download what you need.`,
          confirmText: 'Clear downloads',
          signal: owner.signal,
        });
        if (!ok || !isContextOwnerCurrent(owner)) return;
        await controller.whenSyncIdle(owner.signal);
        if (!isContextOwnerCurrent(owner)) return;
        await fileCache.clearRepo({ datasetId: cacheDatasetId, repoRef, userId: cacheUserId });
        if (!isContextOwnerCurrent(owner)) return;
        notifications.success('Downloaded file cache cleared', { category: 'annotation', duration: 2200 });
        render();
      }, { label: 'Unable to clear downloaded annotation files' });
    });

    cacheActions.appendChild(clearSessionBtn);
    cacheActions.appendChild(clearFilesBtn);
    cacheBlock.appendChild(cacheActions);
    exportsContent.appendChild(cacheBlock);

    // Collapsibles: always at the bottom of the section, in one list.
    const collapsibles = el('div', { className: 'control-block disclosure-list community-annotation-disclosures' }, [
      manageDisclosure.root,
      consensusDisclosure.root,
      exportsDisclosure.root,
    ]);
    container.appendChild(collapsibles);
    // Popup handles per-category voting/suggestions; keep the sidebar compact.
  }

  return { render };
}
