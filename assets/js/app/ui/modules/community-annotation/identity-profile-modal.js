/**
 * @fileoverview The community annotation identity (profile) modal.
 *
 * Owns the dialog that edits the contributor profile written into every
 * annotation file: display name, title, ORCID, and LinkedIn, plus the
 * type-ahead against the public ORCID registry.
 *
 * This is a leaf of the controls module: it reads and writes the annotation
 * session and the GitHub auth session it is given, and it borrows the shared
 * modal owner, but it holds no controller state and never calls back into the
 * sync, role, or rendering paths. Everything it needs arrives through
 * `createIdentityProfileModal`.
 *
 * @module ui/modules/community-annotation/identity-profile-modal
 */

import { toGitHubUserKey } from '../../../community-annotations/github-auth.js';
import {
  assertExactLinkedInHandle,
  assertExactOptionalProfileText,
  assertExactOrcidId,
} from '../../../community-annotations/profile-identifiers.js';
import { isExactOrcidId, trimAnnotationText } from '../../../community-annotations/wire-contract.js';
import {
  fetchOrcidExpandedSearch,
  fetchOrcidPerson,
} from '../../../community-annotations/orcid-client.js';
import { el, hasAtLeastUnicodeCodePoints } from './dom.js';
import { createDomId } from '../../../utils/dom-id.js';
import { createInfoTip } from '../../components/controls.js';
import { runExactCleanup } from './cleanup.js';
import { removeOwningCommunityModal } from './modal-shell.js';
import {
  assertExactAnnotationUserKey,
  assertExactGitHubLogin,
} from './identity-assertions.js';
import { isCancellation, onAbort } from '../../../../utils/abort.js';
import { debounce } from '../../../../utils/debounce.js';
import { pressEnded } from '../../core/press-hold.js';

/** Quiet period after the last keystroke before an ORCID lookup starts. */
export const ORCID_SEARCH_DEBOUNCE_MS = 250;
/**
 * Delay between a combobox blur and hiding its suggestion popup, so a
 * suggestion's pointerdown can cancel the hide before its click selects it.
 */
export const ORCID_SUGGESTION_HIDE_DELAY_MS = 150;

/**
 * Build the identity modal opener for one community annotation controls
 * instance.
 *
 * @param {object} deps
 * @param {object} deps.session Community annotation session singleton.
 * @param {object} deps.githubAuth GitHub auth session singleton.
 * @param {(options: object) => ({overlay: HTMLElement, content: HTMLElement}|null)} deps.showOwnedCommunityModal
 *   The controls' single-modal owner. Passed in rather than imported so the
 *   modal this dialog opens is the same one the controls can close.
 * @returns {(options?: object) => Promise<object|null>} `editIdentityFlow`
 */
export function createIdentityProfileModal({
  session,
  githubAuth,
  showOwnedCommunityModal,
}) {
  if (
    session === null ||
    typeof session !== 'object' ||
    githubAuth === null ||
    typeof githubAuth !== 'object' ||
    typeof showOwnedCommunityModal !== 'function'
  ) {
    throw Object.assign(new TypeError(
      'The community annotation identity modal requires the session, the GitHub auth session, and the owned modal opener'
    ), { code: 'annotation-identity-modal-parts' });
  }

      /**
       * Open the form and wait for its answer: the saved profile, or null
       * where it was closed without saving. Work under way that asks for the
       * profile (Publish) opens it `over` its own dialog, says on the button
       * what follows (`saveLabel`), and takes the form away when it is
       * stopped (`signal`).
       */
      async function editIdentityFlow({
      suggestedUsername = null,
      reason = null,
      returnFocusTo = null,
      returnFocusResolver = null,
      saveLabel = 'Save',
      over = false,
      signal = null
      } = {}) {
        const current = session.getProfile();
    const authenticatedKey = toGitHubUserKey(githubAuth.getUser());
    const userKey = authenticatedKey === null ? 'local' : authenticatedKey;
    const rawSuggested =
      suggestedUsername === null
        ? current.login
        : suggestedUsername;
    const suggested =
      rawSuggested === ''
        ? ''
        : assertExactGitHubLogin(rawSuggested, 'Suggested GitHub login');
    const remoteFields = userKey ? session.getKnownUserProfile(userKey) : null;

      return new Promise((resolve) => {
        let resolved = false;
        const resolveOnce = (value) => {
          if (resolved) return;
          resolved = true;
          resolve(value);
        };

        // The work that asked for the form, stopped meanwhile, takes it off the page.
        let stopWaiting = () => {};
        let orcidSuggestPopupEl = null;
        let orcidSuggestAnchorEl = null;

        const modalRef = showOwnedCommunityModal({
          title: 'Your identity',
          // Every close path (Close, Escape, backdrop, Cancel, Save,
          // replacement) settles the flow. The settlement waits a microtask:
          // Save closes the dialog first and resolves with the saved profile
          // straight after, and that result must win over this null.
          onClosed: () => {
            stopWaiting();
            queueMicrotask(() => resolveOnce(null));
          },
          over,
          modalClassName: 'community-annotation-modal--narrow',
          returnFocusTo,
          returnFocusResolver,
          buildContent: (content) => {
            // Where the profile is saved and when it is published is the (i).
            const info = createInfoTip({ tip: 'community-profile', label: 'About your profile' });
            content.appendChild(el('div', { className: 'field-label-row' }, [
              el('span', { className: 'status-line', text: 'All fields are optional.' }),
              info.button
            ]));
            content.appendChild(info.popover);

          if (reason) {
            content.appendChild(el('p', {
              className: 'status-line',
              'data-tone': 'warning',
              text: String(reason),
            }));
          }

          const status = el('p', {
            className: 'status-line',
            'data-tone': 'danger',
            role: 'status',
            'aria-live': 'polite',
            text: '',
          });
          content.appendChild(status);

            if (suggested) {
              content.appendChild(el('p', { className: 'status-line', text: `GitHub: @${suggested}` }));
            } else {
              content.appendChild(el('p', {
                className: 'status-line',
                text: 'Not signed in to GitHub.'
            }));
          }

          const orcidSuggestionListId = createDomId(
            'cellucid-orcid-suggestions'
          );
          const orcidDisclosureId = createDomId(
            'cellucid-orcid-disclosure'
          );
          const nameInputId = createDomId('cellucid-identity-name');
          const titleInputId = createDomId('cellucid-identity-affiliation');
          const linkedinInputId = createDomId('cellucid-identity-linkedin');
          const orcidInputId = createDomId('cellucid-identity-orcid');
          content.appendChild(el('div', {
            id: orcidDisclosureId,
            className: 'community-annotation-external-lookup-disclosure',
            text:
              'Typing 3 or more characters in Name or ORCID searches the ' +
              'public ORCID registry. Requests omit credentials and referrer information.',
          }));
          content.appendChild(el('label', {
            for: nameInputId,
            text: 'Name'
          }));
          const nameInput = el('input', {
            id: nameInputId,
            type: 'text',
            className: 'obs-select',
            'aria-describedby': orcidDisclosureId,
            role: 'combobox',
            'aria-autocomplete': 'list',
            'aria-controls': orcidSuggestionListId,
            'aria-expanded': 'false',
            'aria-haspopup': 'listbox',
            name: 'cellucid_identity_display_name',
            autocomplete: 'off',
            placeholder: 'e.g. Alice Smith',
            value: current?.displayName || remoteFields?.displayName || ''
          });
          content.appendChild(nameInput);

          content.appendChild(el('label', {
            for: titleInputId,
            text: 'Affiliation / role'
          }));
          const titleInput = el('input', {
            id: titleInputId,
            type: 'text',
            className: 'obs-select',
            name: 'cellucid_identity_affiliation',
            autocomplete: 'off',
            placeholder: 'e.g. Theis Lab, Postdoc',
            value: current?.title || remoteFields?.title || ''
          });
          content.appendChild(titleInput);

          content.appendChild(el('label', {
            for: linkedinInputId,
            text: 'LinkedIn'
          }));
          const linkedinInput = el('input', {
            id: linkedinInputId,
            type: 'text',
            className: 'obs-select',
            name: 'cellucid_identity_linkedin',
            autocomplete: 'off',
            autocorrect: 'off',
            autocapitalize: 'off',
            spellcheck: 'false',
            inputmode: 'text',
            placeholder: 'Handle only (no URL). Example: username',
            value: current?.linkedin || remoteFields?.linkedin || ''
          });
          content.appendChild(linkedinInput);

            content.appendChild(el('label', {
              for: orcidInputId,
              text: 'ORCID'
            }));
            const orcidInputName = createDomId('cellucid_identity_orcid');
            const orcidInput = el('input', {
              id: orcidInputId,
              type: 'text',
              className: 'obs-select',
              'aria-describedby': orcidDisclosureId,
              role: 'combobox',
              'aria-autocomplete': 'list',
              'aria-controls': orcidSuggestionListId,
              'aria-expanded': 'false',
              'aria-haspopup': 'listbox',
              name: orcidInputName,
              autocomplete: 'off',
              autocorrect: 'off',
              autocapitalize: 'off',
              spellcheck: 'false',
              inputmode: 'text',
              placeholder: 'Type a name or ORCID ID (auto-suggest)',
              value: current?.orcid || remoteFields?.orcid || ''
            });
            content.appendChild(orcidInput);

            const suggestionBox = el('div', {
              id: orcidSuggestionListId,
              className: 'community-annotation-suggest community-annotation-suggest--popup',
              role: 'listbox',
              'aria-label': 'ORCID search suggestions'
            });
            suggestionBox.hidden = true;
            orcidSuggestPopupEl = suggestionBox;
            orcidSuggestAnchorEl = orcidInput;
            let profileModalClosed = false;
            // The ORCID search runs once typing pauses; the suggestions hide a
            // moment after focus leaves (a pointerdown on one cancels it); the
            // popup is placed again once its layout settled.
            const searchSoon = debounce(/** @param {() => unknown} search */ search => void search(), ORCID_SEARCH_DEBOUNCE_MS);
            const hideSoon = debounce(() => hideSuggestions(), ORCID_SUGGESTION_HIDE_DELAY_MS);
            const positionSoon = debounce(() => positionSuggest(), 60);
            let activeSearch = null;
            let positionFrame = null;
            const orcidSearchCache = new Map();
            const orcidComboboxInputs = [nameInput, orcidInput];
            let suggestionItems = [];
            let activeSuggestionIndex = -1;
            let suggestionOwner = orcidInput;
            let suggestionsOpen = false;

            const positionSuggest = () => {
              if (
                profileModalClosed ||
                !orcidSuggestPopupEl ||
                !orcidSuggestAnchorEl
              ) {
                return;
              }
              const anchorRect = orcidSuggestAnchorEl.getBoundingClientRect();
              const maxH = 180;
              const gap = 6;

              orcidSuggestPopupEl.style.width = `${Math.max(160, Math.floor(anchorRect.width))}px`;
              orcidSuggestPopupEl.style.left = `${Math.floor(anchorRect.left)}px`;

              const spaceBelow = window.innerHeight - anchorRect.bottom;
              const preferAbove = spaceBelow < maxH + gap && anchorRect.top > maxH + gap;
              if (preferAbove) {
                orcidSuggestPopupEl.style.top = `${Math.floor(anchorRect.top - gap)}px`;
                orcidSuggestPopupEl.style.transform = 'translateY(-100%)';
              } else {
                orcidSuggestPopupEl.style.top = `${Math.floor(anchorRect.bottom + gap)}px`;
                orcidSuggestPopupEl.style.transform = '';
              }
            };

            const publishSuggestionState = () => {
              for (const input of orcidComboboxInputs) {
                input.setAttribute(
                  'aria-expanded',
                  suggestionsOpen && input === suggestionOwner
                    ? 'true'
                    : 'false'
                );
                input.removeAttribute('aria-activedescendant');
              }
              for (let index = 0; index < suggestionItems.length; index += 1) {
                const selected =
                  suggestionsOpen && index === activeSuggestionIndex;
                suggestionItems[index].row.setAttribute(
                  'aria-selected',
                  selected ? 'true' : 'false'
                );
                if (selected) {
                  suggestionOwner.setAttribute(
                    'aria-activedescendant',
                    suggestionItems[index].row.id
                  );
                }
              }
            };

            const hideSuggestions = () => {
              suggestionsOpen = false;
              activeSuggestionIndex = -1;
              suggestionBox.hidden = true;
              publishSuggestionState();
            };

            const cancelPendingSearchTimer = () => searchSoon.cancel();

            const abortActiveSearch = () => {
              if (activeSearch === null) return false;
              const request = activeSearch;
              if (typeof request.abort !== 'function') {
                throw Object.assign(new TypeError(
                  'ORCID search controller must expose abort()'
                ), { code: 'orcid-search-controller' });
              }
              activeSearch = null;
              request.abort();
              return true;
            };

            const setActiveSuggestion = (index, owner = suggestionOwner) => {
              if (
                !Number.isSafeInteger(index) ||
                index < 0 ||
                index >= suggestionItems.length
              ) {
                throw Object.assign(new RangeError(
                  'Active ORCID suggestion index is outside the rendered list'
                ), { code: 'orcid-suggestion-index' });
              }
              if (!orcidComboboxInputs.includes(owner)) {
                throw Object.assign(new TypeError(
                  'Active ORCID suggestion owner must be an exact combobox'
                ), { code: 'orcid-suggestion-owner' });
              }
              suggestionOwner = owner;
              suggestionsOpen = true;
              activeSuggestionIndex = index;
              publishSuggestionState();
              suggestionItems[index].row.scrollIntoView({
                block: 'nearest',
              });
            };

            const selectSuggestion = (index) => {
              if (
                !Number.isSafeInteger(index) ||
                index < 0 ||
                index >= suggestionItems.length
              ) {
                throw Object.assign(new RangeError(
                  'Selected ORCID suggestion index is outside the rendered list'
                ), { code: 'orcid-suggestion-index' });
              }
              const item = suggestionItems[index];
              // A search still answering would list suggestions again over the choice.
              cancelPendingSearchTimer();
              abortActiveSearch();
              orcidInput.value = item.orcid;
              if (item.name) nameInput.value = item.name;
              hideSuggestions();
              if (
                suggestionOwner.isConnected &&
                typeof suggestionOwner.focus === 'function'
              ) {
                suggestionOwner.focus();
              }
            };

            const renderSuggestions = (items, { loading = false } = {}) => {
              if (profileModalClosed) return;
              hideSuggestions();
              suggestionBox.innerHTML = '';
              suggestionItems = [];
              if (loading) {
                // Keep silent: show nothing while searching.
                return;
              }
              if (!Array.isArray(items)) {
                throw Object.assign(new Error('ORCID suggestions must be an array'), { code: 'orcid-suggestion-list' });
              }
              if (!items.length) return;
              for (let index = 0; index < items.length; index += 1) {
                const item = items[index];
                const orcid = assertExactOrcidId(item?.orcid);
                const name =
                  item?.name === null
                    ? ''
                    : assertExactOptionalProfileText(
                        item?.name,
                        'ORCID result name'
                      );
                const label = name ? `${name} — ${orcid}` : orcid;
                const row = el('button', {
                  id: `${orcidSuggestionListId}-option-${index}`,
                  type: 'button',
                  className: 'community-annotation-suggest-item',
                  role: 'option',
                  'aria-selected': 'false',
                  tabindex: '-1',
                  text: label,
                });
                row.addEventListener('pointerdown', (event) => {
                  event.preventDefault();
                  cancelHide();
                });
                row.addEventListener('click', () => selectSuggestion(index));
                suggestionItems.push({ name, orcid, row });
                suggestionBox.appendChild(row);
              }
              suggestionsOpen = true;
              suggestionBox.hidden = false;
              publishSuggestionState();
              if (positionFrame !== null) {
                cancelAnimationFrame(positionFrame);
              }
              positionFrame = requestAnimationFrame(() => {
                positionFrame = null;
                positionSuggest();
              });
              positionSoon();
            };

            async function searchOrcid(query, { signal } = {}) {
              const q = assertExactOptionalProfileText(query, 'ORCID search query');
              if (!q) return [];

              // Small in-memory cache for snappy UX (per modal open).
              const key = q;
              const cached = orcidSearchCache.get(key);
              if (cached && Date.now() - cached.at < 60_000) return cached.items;

              if (isExactOrcidId(q)) {
                const direct = await fetchOrcidPerson(q, { signal });
                const items = [{ orcid: direct.orcid, name: direct.name }];
                orcidSearchCache.set(key, { at: Date.now(), items });
                return items;
              }

              const out = await fetchOrcidExpandedSearch(q, { signal });
              if (out.length > 0) {
                orcidSearchCache.set(key, { at: Date.now(), items: out });
              }
              return out;
            }

            let lastQuery = '';
              const scheduleSearch = (query, owner) => {
                if (profileModalClosed) return;
                if (!orcidComboboxInputs.includes(owner)) {
                  throw Object.assign(new TypeError(
                    'ORCID search owner must be an exact combobox'
                  ), { code: 'orcid-suggestion-owner' });
                }
                suggestionOwner = owner;
                orcidSuggestAnchorEl = owner;
                if (suggestionsOpen) {
                  publishSuggestionState();
                  positionSuggest();
                }
                const q = query;
                if (
                  q === lastQuery &&
                  (
                    searchSoon.pending ||
                    activeSearch !== null ||
                    suggestionsOpen
                  )
                ) {
                  return;
                }
                lastQuery = q;
            cancelPendingSearchTimer();
            abortActiveSearch();

              if (
                typeof q !== 'string' ||
                !q ||
                !hasAtLeastUnicodeCodePoints(q, 3)
              ) {
                renderSuggestions([], { loading: false });
                return;
              }

              searchSoon(async () => {
                if (
                  profileModalClosed ||
                  document.activeElement !== suggestionOwner
                ) {
                  return;
                }
                const ctrl = new AbortController();
                activeSearch = ctrl;
                renderSuggestions([], { loading: true });
                // No deadline of its own: the request is given up only when
                // nothing arrives for the link's stall timeout (orcid-client.js).
                try {
                  const items = await searchOrcid(q, { signal: ctrl.signal });
                  // The list is built again: never under a press on a
                  // suggestion, whose click chooses it (`press-hold.js`).
                  await pressEnded(suggestionBox);
                  if (
                    profileModalClosed ||
                    activeSearch !== ctrl ||
                    document.activeElement !== suggestionOwner
                  ) {
                    return;
                  }
                  if (!items.length) {
                    renderSuggestions([], { loading: false });
                    status.textContent = 'No ORCID records matched the exact query.';
                    return;
                  }
                  status.textContent = '';
                  renderSuggestions(items, { loading: false });
                } catch (err) {
                  if (
                    profileModalClosed ||
                    activeSearch !== ctrl ||
                    document.activeElement !== suggestionOwner
                  ) {
                    return;
                  }
                  if (isCancellation(err)) {
                    renderSuggestions([], { loading: false });
                  } else {
                    renderSuggestions([], { loading: false });
                    status.textContent =
                      typeof err?.message === 'string' && err.message
                        ? err.message
                        : 'ORCID lookup failed';
                  }
                } finally {
                  if (activeSearch === ctrl) {
                    activeSearch = null;
                  }
                }
              });
              };

          const onAnyInput = (event) => {
            const owner = event?.currentTarget;
            scheduleSearch(owner?.value, owner);
          };

          nameInput.addEventListener('input', onAnyInput);
          orcidInput.addEventListener('input', onAnyInput);
          const handleComboboxKeydown = (event) => {
            if (
              !suggestionsOpen ||
              suggestionItems.length === 0
            ) {
              return;
            }
            const owner = event.currentTarget;
            let nextIndex = null;
            if (event.key === 'ArrowDown') {
              nextIndex =
                activeSuggestionIndex < 0
                  ? 0
                  : (activeSuggestionIndex + 1) % suggestionItems.length;
            } else if (event.key === 'ArrowUp') {
              nextIndex =
                activeSuggestionIndex < 0
                  ? suggestionItems.length - 1
                  : (
                    activeSuggestionIndex - 1 + suggestionItems.length
                  ) % suggestionItems.length;
            } else if (event.key === 'Home') {
              nextIndex = 0;
            } else if (event.key === 'End') {
              nextIndex = suggestionItems.length - 1;
            } else if (
              event.key === 'Enter' &&
              activeSuggestionIndex >= 0
            ) {
              event.preventDefault();
              event.stopPropagation();
              selectSuggestion(activeSuggestionIndex);
              return;
            } else {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            setActiveSuggestion(nextIndex, owner);
          };
          nameInput.addEventListener('keydown', handleComboboxKeydown);
          orcidInput.addEventListener('keydown', handleComboboxKeydown);
          const scheduleHide = () => {
            if (profileModalClosed) return;
            // Focus owns both the debounce and any request it published. Retire
            // that work at the blur boundary itself; the short delay below is
            // solely a visual affordance that lets a suggestion pointerdown
            // cancel hiding before its click selects the row. Delaying request
            // retirement with the popup allowed an unfocused query to start on
            // a busy event loop.
            cancelPendingSearchTimer();
            abortActiveSearch();
            hideSoon();
          };
          const cancelHide = () => {
            hideSoon.cancel();
          };
          const focusCombobox = (event) => {
            cancelHide();
            suggestionOwner = event.currentTarget;
            orcidSuggestAnchorEl = event.currentTarget;
            if (suggestionsOpen) {
              publishSuggestionState();
              positionSuggest();
            } else {
              scheduleSearch(
                event.currentTarget.value,
                event.currentTarget
              );
            }
          };
            nameInput.addEventListener('focus', focusCombobox);
            orcidInput.addEventListener('focus', focusCombobox);
            nameInput.addEventListener('blur', scheduleHide);
            orcidInput.addEventListener('blur', scheduleHide);
          suggestionBox.addEventListener('pointerdown', cancelHide);
          const dismissComboboxSuggestions = () => {
            const ownsTransientUi =
              suggestionsOpen ||
              searchSoon.pending ||
              activeSearch !== null;
            if (!ownsTransientUi) return false;
            cancelPendingSearchTimer();
            abortActiveSearch();
            hideSuggestions();
            return true;
          };
          // Escape with suggestions shown (or a search on its way) closes
          // them, not the dialog: the key is taken (`preventDefault`), and
          // an app dialog stays open on a taken Escape.
          const handleComboboxEscape = (event) => {
            if (event.key !== 'Escape') return;
            if (!dismissComboboxSuggestions()) return;
            event.preventDefault();
            event.stopPropagation();
          };
          nameInput.addEventListener('keydown', handleComboboxEscape);
          orcidInput.addEventListener('keydown', handleComboboxEscape);
            const scroller = content.closest('.community-annotation-modal-body');
            const handleScrollerScroll = () => {
              if (suggestionsOpen) positionSuggest();
            };
            const handleWindowResize = () => {
              if (suggestionsOpen) positionSuggest();
            };
            scroller.addEventListener('scroll', handleScrollerScroll, {
              passive: true
            });
            window.addEventListener('resize', handleWindowResize, {
              passive: true
            });
            content.__cellucidCleanup = () => {
              profileModalClosed = true;
              runExactCleanup('Community annotation profile teardown', [
                ['ORCID debounce timer', searchSoon.pending ? () => searchSoon.cancel() : null],
                ['ORCID suggestion hide timer', hideSoon.pending ? () => hideSoon.cancel() : null],
                [
                  'ORCID suggestion position frame',
                  positionFrame === null
                    ? null
                    : () => {
                      const frame = positionFrame;
                      cancelAnimationFrame(frame);
                      if (positionFrame === frame) positionFrame = null;
                    }
                ],
                ['ORCID suggestion position timer', positionSoon.pending ? () => positionSoon.cancel() : null],
                [
                  'ORCID request',
                  activeSearch === null
                    ? null
                    : () => {
                      const request = activeSearch;
                      request.abort();
                      if (activeSearch === request) activeSearch = null;
                    }
                ],
                [
                  'ORCID suggestion scroll listener',
                  () => scroller.removeEventListener(
                    'scroll',
                    handleScrollerScroll
                  )
                ],
                [
                  'ORCID suggestion resize listener',
                  () => window.removeEventListener(
                    'resize',
                    handleWindowResize
                  )
                ],
                ['ORCID suggestion cache', () => orcidSearchCache.clear()]
              ]);
            };

          const actions = el('div', { className: 'community-annotation-suggestion-actions' });
          const saveBtn = el('button', { type: 'button', className: 'btn', text: saveLabel });
          const cancelBtn = el('button', { type: 'button', className: 'btn', text: 'Cancel' });
          actions.appendChild(saveBtn);
          actions.appendChild(cancelBtn);
          content.appendChild(actions);

              cancelBtn.addEventListener('click', () => {
                removeOwningCommunityModal(content);
                resolveOnce(null);
              });

          saveBtn.addEventListener('click', () => {
            let savedProfile;
            try {
              const login = assertExactGitHubLogin(
                suggested,
                'Authenticated GitHub login'
              );
              const nextProfile = {
                ...current,
                username: assertExactAnnotationUserKey(
                  userKey,
                  'Authenticated annotation identity'
                ),
                login,
                displayName: assertExactOptionalProfileText(
                  trimAnnotationText(nameInput.value),
                  'Name'
                ),
                title: assertExactOptionalProfileText(
                  trimAnnotationText(titleInput.value),
                  'Affiliation / role'
                ),
                orcid: assertExactOrcidId(trimAnnotationText(orcidInput.value), {
                  allowEmpty: true,
                }),
                linkedin: assertExactLinkedInHandle(trimAnnotationText(linkedinInput.value), {
                  allowEmpty: true,
                })
              };
              session.setProfile(nextProfile);
              savedProfile = { username: userKey, dismissed: false };
            } catch (error) {
              status.textContent =
                typeof error?.message === 'string' && error.message
                  ? error.message
                  : 'Profile validation failed';
              return;
            }
            try {
              removeOwningCommunityModal(content);
            } finally {
              resolveOnce(savedProfile);
            }
          });
          }
        });

        const overlay = modalRef?.overlay || null;
        if (!overlay) {
          resolveOnce(null);
          return;
        }
        if (orcidSuggestPopupEl) {
          overlay.appendChild(orcidSuggestPopupEl);
        }
        if (signal !== null) stopWaiting = onAbort(signal, () => modalRef.close());
    });
  }

  return editIdentityFlow;
}
