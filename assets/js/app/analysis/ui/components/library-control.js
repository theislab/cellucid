/**
 * @fileoverview The control of an option that reads a file of the library
 * (`option-schema.js` kind `library`): a button that names the file chosen and
 * opens the list to choose from (the entries under the organism they are of,
 * each with how much it holds; a person's own files; "Open a GMT file…"; a
 * long list with a field to find one by typing), and one status line with the
 * chosen file's licence and download, its source, version and citation behind
 * its (i). A licence that allows no commercial use is the line itself, so a
 * person at a company reads it before they run anything.
 *
 * An option that says what null reads (`automatic`) shows that entry, by the
 * organism of the data, until a person chooses: what the library lists is read
 * then as the control is drawn, else once a person opens the list. Choosing
 * an entry downloads nothing: the analysis downloads it when it runs. A file a
 * person opens is read and kept at once, and what was left out of it is said.
 *
 * An option whose null reads the file beside the dataset (`beside`) shows
 * that file, read as the control is drawn with how far it is in the status,
 * and none where there is none. A kind whose files are one a sample takes
 * several at once, or a folder of them, and says how far it is.
 *
 * @module analysis/ui/components/library-control
 */

import { createDetailedStatusLine, createField, renderFactList } from '../../../ui/components/controls.js';
import { openMenu } from '../../../ui/components/menu.js';
import { onLibraryFilesChange } from '../../../../data/kept/library-files.js';
import { LIBRARY_KINDS } from '../../../../data/library/kinds.js';
import { LIBRARY_REFUSALS, LibraryRefused, isOutOfReach } from '../../../../data/library/library-refused.js';
import { libraryValueName } from '../../../../data/library/library-value.js';
import { isNonCommercial } from '../../../../data/library/library-words.js';
import { completeLibraryValue, describeLibraryFile, openOwnLibraryFile, openOwnLibraryFiles } from '../../../../data/library/store.js';
import { realmHosts } from '../../../../formats/io/hosts.js';
import { cancel, isCancellation, onAbort } from '../../../../utils/abort.js';
import { formatBytes, formatCountOf, formatPercent } from '../../../../utils/format-units.js';
import { NO_ANSWER } from '../../../../utils/storage-wait.js';
import { writeText } from '../../../utils/dom-utils.js';
import { pathOf } from '../../../library/local-file-handles.js';
import { readBeside } from '../../shared/beside-file.js';
import { OUT_OF_REACH_LINE, automaticLibraryEntry } from '../../shared/library-options.js';
import { hereWord, libraryFileMenu } from './library-list.js';

/** What the button says while nothing is chosen. */
const CHOOSE_LABEL = 'Choose…';

/** What it calls the file beside the dataset: the raw file opened, or the one in the folder opened. */
const BESIDE_LABEL = 'From the raw file';

/** Whether a file is chosen, and whether it is a person's own: none (`false`) and nothing chosen (null) are neither. */
const isFile = value => value !== null && value !== false;
const isOwn = value => isFile(value) && 'file' in value;

/** A file chosen that cannot be used now, in a line; the refusal's own sentence is behind the (i). */
const GONE = Object.freeze({
  [LIBRARY_REFUSALS.unavailable]: 'Not stored, and no connection',
  [LIBRARY_REFUSALS.silent]: NO_ANSWER,
  [LIBRARY_REFUSALS.fileMissing]: 'Not in this browser: open it again',
});

/** Facts of a chosen entry, as the (i)'s table shows them. */
function factRows(facts) {
  const parts = facts.license.parts ?? [];
  return [
    ...(facts.facts === null ? [] : [{ label: 'Trained on', value: '', lines: [facts.facts.about] }]),
    { label: 'Version', value: facts.version },
    { label: 'Source', value: new URL(facts.source).host.replace(/^www\./, ''), href: facts.source },
    { label: 'License', value: facts.license.name, href: facts.license.url },
    ...(facts.license.holder === undefined ? [] : [{ label: 'Attributed to', value: facts.license.holder }]),
    ...(parts.length === 0 ? [] : [{ label: 'Made of', value: '', lines: parts.map(part => `${part.name} (${part.license})`) }]),
    ...(facts.madeFrom === null ? [] : [{ label: 'Made from', value: '', lines: [`${facts.madeFrom.dataset} (${facts.madeFrom.license})`] }]),
    { label: 'To cite', value: '', lines: [facts.citation.text] },
    { label: 'Paper', value: new URL(facts.citation.url).pathname.replace(/^\//, ''), href: facts.citation.url },
  ];
}

/** Some picked files by their paths. @param {File[]} files */
const byPath = files => new Map(files.map(file => [pathOf(file), file]));

/**
 * @param {object} options
 * @param {{key: string, label: string, tip: string, accepts: string, tells?: string, automatic?: {human: string, mouse: string}|'beside', explicitNone?: {label: string}}} options.entry
 * @param {import('../../../../data/library/library-value.js').LibraryValue|false|null} options.value - `false`: none, chosen (`explicitNone`)
 * @param {() => ('human'|'mouse'|null)} [options.organism] - What the dataset's genes look like: its entries come first
 * @param {() => import('../../../../data/library/kinds.js').OwnPart|null} [options.beside] - The file beside the dataset an `automatic` of `beside` reads (`beside-file.js`)
 * @param {(value: import('../../../../data/library/library-value.js').LibraryValue|false|null) => void} options.commit
 * @returns {{block: HTMLElement, set: (value: import('../../../../data/library/library-value.js').LibraryValue|false|null) => void,
 *   markInvalid: (reason: string|null) => void, focus: () => void, destroy: () => void}}
 */
export function createLibraryControl({ entry, value: first, organism = () => null, beside = () => null, commit }) {
  const { own, noun, ownOnly = false } = LIBRARY_KINDS[entry.accepts];
  /** How much a file holds, or of the part of it the option reads. */
  const size = counts => LIBRARY_KINDS[entry.accepts].size(counts, entry.tells);
  const several = own?.several ?? null;
  const none = entry.explicitNone?.label ?? null;
  const abort = new AbortController();
  const { signal } = abort;
  let value = first;
  /** The digest of the file the status tells of: the one chosen, or the one null reads. */
  let shown = /** @type {string|null} */ (null);
  /** The file the button names, by what a step calls it: its name in the library takes its place, and stays while it is asked of again. */
  let named = /** @type {string|null} */ (null);
  /** What was left out of the file just opened, a sentence each; said until another is chosen. */
  let notes = /** @type {string[]} */ ([]);
  /** The turn of the last file chosen or opened: a file still being read when another is chosen is not taken. */
  let turn = 0;
  /** The turn of the last status asked for: an earlier one's answer is not shown. */
  let telling = 0;
  /** Whether the list is being read. */
  let listing = false;
  /** The reading of a person's own files under way, stopped once another file is chosen. */
  let opening = /** @type {AbortController|null} */ (null);

  const button = document.createElement('button');
  button.type = 'button';
  button.name = entry.key;
  button.className = 'obs-select library-choice';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');

  const status = createDetailedStatusLine({ tip: 'library-file', label: `About the ${noun} chosen` });
  const facts = document.createElement('dl');
  facts.className = 'fact-list';
  facts.dataset.infoTipLive = '';
  status.root.querySelector('.status-line-detail')?.after(facts);

  const input = document.createElement('input');
  input.type = 'file';
  input.hidden = true;
  if (own !== null) input.accept = own.accept;
  input.multiple = several !== null;
  input.setAttribute('aria-label', `${entry.label}: ${own === null ? 'a file' : own.noun}`);
  const folder = document.createElement('input');
  folder.type = 'file';
  folder.hidden = true;
  folder.setAttribute('webkitdirectory', '');
  folder.setAttribute('aria-label', `${entry.label}: ${several === null ? 'a folder' : several.folderNoun}`);

  const block = createField({ label: entry.label, control: button, tip: entry.tip, className: 'library-field' });
  block.append(input, ...(several === null ? [] : [folder]), status.root);

  /** Write the status and the facts behind it together. */
  function say(text, detail, { tone = 'muted', of = /** @type {any} */ (null) } = {}) {
    status.set(text, detail, tone);
    renderFactList(facts, of === null ? [] : factRows(of));
    facts.hidden = of === null;
    status.root.hidden = text === '';
  }

  /** Why the option cannot be run as it is (`markInvalid`); null: it can. */
  let invalid = /** @type {string|null} */ (null);

  function name(text) {
    writeText(button, text);
    button.setAttribute('aria-label', `${entry.label}: ${text}`);
    retitle();
  }

  /** Under the pointer: what is wrong with the option, else a person's file by its whole name, which can be longer than the button. */
  function retitle() {
    const title = invalid ?? (isOwn(value) ? button.textContent : null);
    if (title === null) button.removeAttribute('title');
    else button.title = title;
  }

  /** The file beside the dataset the option reads: null where another is chosen, or none is there. */
  const readsBeside = () => (value === null ? beside() : null);

  /** What the option reads: the file chosen, else the one beside the dataset, read now, or the entry its null reads; null: none. */
  async function reads(progress) {
    if (value === false) return null;
    const file = readsBeside();
    return file === null ? value ?? automaticLibraryEntry(entry, organism()) : readBeside(file, { kind: entry.accepts, signal, onProgress: progress });
  }

  /** Say what the file read is: what is kept of it, else what the library lists. */
  async function describe() {
    const mine = ++telling;
    const file = readsBeside();
    if (file !== null) name(BESIDE_LABEL);
    try {
      const now = await reads(done => { if (mine === telling) sayRead(`Reading the ${noun}`, file?.name ?? '', done); });
      if (mine !== telling) return;
      if (now === null) {
        shown = null;
        named = null;
        name(none ?? CHOOSE_LABEL);
        say('', '');
        return;
      }
      const called = file === null ? libraryValueName(now) : BESIDE_LABEL;
      if (named !== called) name(called);
      named = called;
      const asked = /** @type {import('../../../../data/library/library-value.js').LibraryValue} */ (await completeLibraryValue(now, { kind: entry.accepts, signal }));
      if (mine !== telling) return;
      shown = asked.sha256;
      const said = await describeLibraryFile(asked, { kind: entry.accepts, signal });
      if (mine !== telling) return;
      if (file === null) name(said.name);
      if (said.facts === null || 'file' in asked) {
        const goes = `It ${said.stored ? 'is stored in this browser and ' : ''}goes with a session file you save, unless you leave it out there.`;
        say([...(said.counts === null ? [] : [size(said.counts)]), ...(ownOnly ? [] : ['your file']), ...(notes.length === 0 ? [] : [formatCountOf(notes.length, 'note')])].join(' · '),
          [...(file === null ? [] : [`Read from ${said.name}.`]), ...notes, goes].join(' '), { of: said.facts, tone: notes.length === 0 ? 'muted' : 'info' });
        return;
      }
      const holds = size(said.facts.counts);
      const { license } = said.facts;
      const download = `Downloaded once, when it is first used: ${formatBytes(said.bytes)}.`;
      if (!said.kept && !realmHosts.online()) {
        say(`Needs a connection · ${formatBytes(said.bytes)}`, download, { of: said.facts, tone: 'warning' });
        return;
      }
      const where = !said.kept ? download : said.stored ? 'Stored in this browser: it needs no connection.' : 'Downloaded: it needs no connection while this tab is open.';
      if (isNonCommercial(license)) say('Not for commercial use', `Its license is ${license.name}. It holds ${holds}. ${where}`, { of: said.facts });
      else say(`${holds} · ${license.name} · ${said.kept ? hereWord(said) : formatBytes(said.bytes)}`, where, { of: said.facts });
    } catch (error) {
      if (isCancellation(error) || mine !== telling) return;
      if (!(error instanceof LibraryRefused)) throw error;
      if (file !== null && GONE[error.code] === undefined) say(`Not ${own?.noun ?? 'a file'} Cellucid can read`, error.message, { tone: 'danger' });
      else say(GONE[error.code] ?? 'Not in the library now: choose again', error.message, { tone: 'warning' });
    }
  }

  /** Say how much of a person's file is read, a whole percent at a time. */
  function sayRead(text, detail, done) {
    const part = Math.floor(100 * done);
    const line = `${text}${part > 0 ? ` · ${formatPercent(part)}` : ''}`;
    if (status.root.dataset.read === line) return;
    say(line, detail);
    status.root.dataset.read = line;
  }

  /**
   * The list's items: the file beside the dataset and none, where the option may be them, the files of its kind
   * (`library-list.js`), and the way to open one's own.
   */
  async function items() {
    const { refused, items: listed, find } = await libraryFileMenu({ kind: entry.accepts, organism: organism(), shown: value === null ? null : shown, choose, signal });
    const near = beside();
    const alone = [
      ...(near === null ? [] : [{ label: BESIDE_LABEL, hint: near.name, checked: value === null, run: () => choose(null) }]),
      // With no file beside the dataset, null is none too.
      ...(none === null ? [] : [{ label: none, checked: value === false || (value === null && near === null && entry.automatic === 'beside'), run: () => choose(false) }]),
    ];
    const opens = own === null ? [] : [
      { label: `Open ${own.noun}…`, stays: true, run: () => input.click() }, ...(several === null ? [] : [{ label: `Open ${several.folderNoun}…`, stays: true, run: () => folder.click() }]),
    ];
    const lists = [alone, listed, opens].filter(list => list.length > 0);
    return { refused, items: lists.flatMap((list, at) => (at === 0 ? list : [{ separator: /** @type {const} */ (true) }, ...list])), find };
  }

  function choose(next, left = /** @type {string[]} */ ([])) {
    turn++;
    if (opening !== null) cancel(opening, 'superseded', 'Another file was chosen.');
    opening = null;
    notes = left;
    value = next;
    commit(next);
    void describe();
  }

  button.addEventListener('click', async () => {
    if (listing) return;
    listing = true;
    button.setAttribute('aria-busy', 'true');
    // The list is read once a page, in a moment: only a slow one is said.
    const slow = ownOnly || opening !== null ? undefined : setTimeout(() => say('Reading the library\'s list', 'It is read once for each visit, from cellucid-library.'), 300);
    try {
      const listed = await items();
      if (signal.aborted) return;
      // What the library lists changes nothing of a file being read, or of a kind it lists none of.
      const stays = opening !== null || ownOnly;
      if (!stays && listed.refused === null) void describe();
      else if (listed.refused !== null) say(isOutOfReach(listed.refused) ? OUT_OF_REACH_LINE : 'The library cannot be read', listed.refused.message, { tone: 'warning' });
      openMenu({ anchor: button, items: listed.items, label: entry.label, find: listed.find });
    } catch (error) {
      if (!isCancellation(error)) throw error;
    } finally {
      clearTimeout(slow);
      listing = false;
      button.removeAttribute('aria-busy');
    }
  }, { signal });

  /**
   * Read a person's own files, keep them as one of the library and choose it.
   *
   * @param {File[]} files
   * @param {ReadonlyArray<import('../../../../data/library/kinds.js').OwnPart>} parts - What of them is read, of a kind that takes several
   */
  async function open(files, parts) {
    const mine = ++turn;
    if (opening !== null) cancel(opening, 'superseded', 'Another file was opened.');
    const now = opening = new AbortController();
    const ended = onAbort(signal, () => cancel(now, 'closed', 'The form was closed.'));
    telling++;
    const text = parts.length > 1 ? `Reading ${formatCountOf(parts.length, 'sample')}` : files.length === 1 ? 'Reading your file' : 'Reading your files';
    const called = parts.map(part => part.name).join(', ');
    say(text, called);
    try {
      const opened = several === null
        ? await openOwnLibraryFile(files[0].name, new Uint8Array(await files[0].arrayBuffer()), { kind: entry.accepts })
        : await openOwnLibraryFiles(parts, { kind: entry.accepts, signal: now.signal, onProgress: done => { if (mine === turn) sayRead(text, called, done); } });
      if (signal.aborted || mine !== turn) return;
      choose(opened.value, opened.notes);
    } catch (error) {
      if (signal.aborted || mine !== turn) return;
      if (!(error instanceof LibraryRefused)) throw error;
      say(`Not ${own?.noun ?? 'a file'} Cellucid can read`, error.message, { tone: 'danger' });
    } finally {
      ended();
      if (opening === now) opening = null;
    }
  }

  input.addEventListener('change', () => {
    const files = [...input.files ?? []];
    input.value = '';
    if (files.length > 0) void open(files, several === null ? files : several.among(byPath(files), { folder: false }));
  }, { signal });

  folder.addEventListener('change', () => {
    const files = [...folder.files ?? []];
    folder.value = '';
    const parts = several?.among(byPath(files), { folder: true }) ?? [];
    if (parts.length > 0) void open(files, parts);
    else if (files.length > 0) say(`No ${noun} in the folder`, several?.folderHolds ?? '', { tone: 'warning' });
  }, { signal });

  // A run downloads the file chosen, Stored removes one, a connection comes and goes: the status says how it is now.
  const again = () => { if (!listing && opening === null && value !== false) void describe(); };
  const stopHearing = onLibraryFilesChange(again);
  for (const change of ['online', 'offline']) window.addEventListener(change, again, { signal });
  void describe();
  return {
    block,
    set(next) {
      if (next === value || (isFile(next) && isFile(value) && next.sha256 === value.sha256)) return;
      value = next;
      notes = [];
      void describe();
    },
    markInvalid(reason) {
      invalid = reason;
      if (reason === null) button.removeAttribute('aria-invalid');
      else button.setAttribute('aria-invalid', 'true');
      retitle();
    },
    focus: () => button.focus(),
    destroy() {
      stopHearing();
      abort.abort();
    },
  };
}
