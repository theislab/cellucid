#!/usr/bin/env node
/**
 * Every name a map gives is there. The maps are the Markdown pages a
 * maintainer finds the code by: `ARCHITECTURE.md`, the folders' READMEs, the
 * developer documentation. Their wording is not read; the names in backticks
 * are, and a finding says the page, the line and the name:
 *
 * - **A file or a folder that is not there.** A path is read from the page's
 *   folder, else as the end of a path (`app/main.js`), and a bare name as a
 *   file's name: in the page's repository, then in the others. After a
 *   repository's name (`cellucid-r/tools/test.R`) it is a path from that
 *   repository's root. `*`, `<name>` and `{a,b}` must match something, and
 *   `.test.mjs` must be the end of some file's name. A name that is no file
 *   on purpose is on a short list with its reason (`NO_FILES`); a name found
 *   nowhere while a repository is not checked out may be one of its files;
 *   and a path a repository's git ignores is made by a run. None of these is
 *   a finding.
 * - **A symbol that is not in the file beside it:** "`name` in `file.js`",
 *   "`file.js` (`name`, …)", "`file.js` `name`", "`file.js`'s `name`", and a
 *   table cell that names both, where the files of its row count. Beside
 *   several files it is in one of them, beside a folder in a file of it. A
 *   symbol is a word only code writes (`readCopyTarget`, `flush()`,
 *   `READ_TARGET_MS`): `obs` or `suo` may be any word.
 * - **A folder or a module without its line** under `assets/js`: a folder
 *   with a README has its line in the architecture map; a README names each
 *   module of its folder; a folder without one is named, or a file of it, by
 *   the nearest README above it (`unlisted()`).
 *
 * Fenced code is not read. Nor is what names the past: a table row that
 * starts with a date, and the sections of a decision record on what was
 * decided, tried and measured (`PAST_SECTIONS`).
 *
 * The files are what git tracks or would track, less the deleted ones, and
 * the ignore rules are git's index's where a `.gitignore` is not checked out,
 * so a sparse checkout answers as a whole one does; a person's own ignore
 * rules do not count. Only a file that is checked out is searched for a
 * symbol.
 *
 *   node scripts/check-map-names.mjs             this repository's maps
 *   node scripts/check-map-names.mjs --in <repository or folder> [options] <page or folder>...
 *     --no-files <json>   the names that are no files on purpose: {name: why}
 *     --beside <folder>   a folder, `*` allowed, whose files a name may be too
 *     --past <regexp>     the heading of another section that names the past
 *     --with <name>=<root>  another repository a page may name, beside the siblings
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { ROOT, SIBLING_REPOSITORIES, siblingRoot } from './shared-files.mjs';
import { wasStarted } from './lib/started.mjs';

/** This repository's maps: the pages `npm test` holds to the files. */
const MAPS = /^(?:assets\/js\/.*\.md|tests\/README\.md|scripts\/README\.md|CONTRIBUTING\.md)$/;

/** The map every folder of `assets/js` with a README has its line in. */
const ARCHITECTURE = 'assets/js/ARCHITECTURE.md';

/** Names in this repository's maps that are no files on purpose, and what each is. `*` stands for any name. */
export const NO_FILES = Object.freeze({
  'annotations/users/ghid_*.json': 'a contributor\'s file in a community annotation repository, written by the app',
  'ghid_*.json': 'the same file by its name',
  'cellucid-annotations/': 'the folder of a person\'s own annotations in an annotation repository',
  'annotations/Users/': 'a misspelt folder the validator refuses, named to say so',
  'merged.json': 'a consensus file an annotation repository never commits, named to say so',
  'cellucid-consensus.json': 'the consensus a person downloads from the app',
  '.cellucid-in-place.json': 'the marker a save writes into a person\'s Zarr folder',
  'deployed.json': 'the file each deployment adds to www.cellucid.com, saying which commit it serves',
  'cellucid-transcoded/': 'a folder of the browser\'s origin-private file system',
  'cellucid-column-index/': 'a folder of the browser\'s origin-private file system',
  'cellucid-computed/': 'a folder of the browser\'s origin-private file system',
  'k_*.[ch]': 'FreeBSD\'s msun sources, which the generator reads from a copy and never keeps',
  'e_rem_pio2.c': 'FreeBSD\'s msun sources, which the generator reads from a copy and never keeps',
});

const PAST_SECTIONS = /^(?:Decisions and why|Tried and reverted|Measurements that justify it)\b/;
const DATED_ROW = /^\s*\|\s*\**20\d\d-\d\d/;

/** The file names a map is held to: code, documents and configuration, never a person's data file (`atlas.h5ad`). */
const FILE_NAME = /\.(?:m?js|cjs|ts|py|R|c|h|cpp|rs|css|html|sh|ya?ml|jsonc?|toml|md|ipynb|Rd|Rmd|tsv|txt|sif|sqfs|lock|cff)$/;
const CODE_FILE = /\.(?:m?js|cjs|ts|py|R|c|h|cpp|rs|css|html|sh)$/;

const git = (root, args, options = {}) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 28, ...options });

/** The files of one repository, found by the end of their path. */
export class Repository {
  /** @param {string} name @param {string} root @param {string[]} [files] - from its root, '/'-separated; git's list when left out. */
  constructor(name, root, files = Repository.filesOf(root)) {
    this.name = name;
    this.root = root;
    this.files = new Set(files);
    this.folders = new Set();
    this.byName = new Map();
    this.texts = new Map();
    const add = entry => {
      const last = entry.slice(entry.lastIndexOf('/') + 1);
      if (this.byName.has(last)) this.byName.get(last).push(entry);
      else this.byName.set(last, [entry]);
    };
    for (const file of this.files) {
      add(file);
      for (let at = file.lastIndexOf('/'); at > 0; at = file.lastIndexOf('/', at - 1)) {
        const folder = file.slice(0, at);
        if (this.folders.has(folder)) break;
        this.folders.add(folder);
        add(folder);
      }
    }
  }

  static filesOf(root) {
    const list = (...args) => git(root, ['ls-files', '-z', ...args]).split('\0').filter(Boolean);
    const deleted = new Set(list('--deleted'));
    return list('--cached', '--others', '--exclude-standard').filter(file => !deleted.has(file));
  }

  /** The text of a file, null where it is not checked out. */
  text(file) {
    if (!this.texts.has(file)) {
      const absolute = path.join(this.root, file);
      this.texts.set(file, existsSync(absolute) ? readFileSync(absolute, 'utf8') : null);
    }
    return this.texts.get(file);
  }

  /** The files and folders `name` can mean on a page of the folder `from`: the nearest ones, none when it means nothing. */
  find(name, from = '') {
    const bare = name.replace(/^\.\//, '').replace(/\/$/, '');
    const keep = entry => (!name.endsWith('/') || this.folders.has(entry));
    if (bare === '' || bare === '.') return ['.'];
    if (/^\.[\w-]+(?:\.\w+)+$/.test(bare) && !this.byName.has(bare)) return [...this.files].filter(file => file.endsWith(bare));
    if (/[*<…]/.test(bare)) {
      const pattern = new RegExp(`(?:^|/)${globSource(bare)}$`);
      return [...this.files, ...this.folders].filter(entry => keep(entry) && pattern.test(entry));
    }
    const joined = path.posix.join(from, bare);
    if ((this.files.has(joined) || this.folders.has(joined)) && keep(joined)) return [joined];
    if (bare.startsWith('../')) return [];
    const found = (this.byName.get(bare.slice(bare.lastIndexOf('/') + 1)) ?? [])
      .filter(entry => (entry === bare || entry.endsWith(`/${bare}`)) && keep(entry));
    const near = from === '' ? [] : found.filter(entry => entry.startsWith(`${from}/`));
    return near.length > 0 ? near : found;
  }

  /** The code files of what `find()` answered: the files themselves, and those of a folder. */
  code(entries) {
    return entries.flatMap(entry => (this.files.has(entry) ? [entry] : [...this.files].filter(file => file.startsWith(`${entry}/`))))
      .filter(file => CODE_FILE.test(file));
  }

  /** Whether git ignores `name` here: what a run makes. With the index read, a `.gitignore` a sparse checkout leaves out counts. */
  ignores(name) {
    const plain = name.replace(/<[^>]*>|\*+|…/g, 'x');
    return spawnSync('git', ['-C', this.root, '-c', 'core.excludesFile=/dev/null', 'check-ignore', '--quiet', '--', plain]).status === 0;
  }
}

function globSource(name) {
  return name.split(/(\*\*\/?|\*|<[^>]*>|…\/?|\[\w+\])/).map((part, i) => {
    if (i % 2 === 0) return part.replace(/[.+?^$()|[\]\\{}]/g, '\\$&');
    if (part.startsWith('[')) return part;
    return part.startsWith('**') || part.startsWith('…') ? '.*' : '[^/]*';
  }).join('');
}

/** The page with its fenced code and all that names the past blank, every line in its place; `fences` keeps the fenced code. */
function presentText(source, past = [], { fences = false } = {}) {
  let fence = null;
  let skipped = null;
  return source.split('\n').map(line => {
    const mark = /^\s*(?:>\s*)?(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark !== undefined && (fence === null || mark.startsWith(fence))) {
      fence = fence === null ? mark : null;
      return '';
    }
    if (fence !== null) return fences ? line : '';
    const heading = /^(#+)\s+(.*)/.exec(line);
    if (heading !== null) {
      if (skipped !== null && heading[1].length <= skipped) skipped = null;
      if (skipped === null && [PAST_SECTIONS, ...past].some(pattern => pattern.test(heading[2]))) skipped = heading[1].length;
    }
    return skipped !== null || DATED_ROW.test(line) ? '' : line;
  }).join('\n');
}

/** Each inline code span, `{ at, end, code }`; one may run over a line's end, not over a blank line. */
function codeSpans(text) {
  return Array.from(text.matchAll(/(?<!`)(`+)(?!`)((?:(?!\n\s*\n)[\s\S])*?[^`])\1(?!`)/g), match => ({
    at: match.index, end: match.index + match[0].length, code: match[2].replace(/\s*\n\s*(?:>\s*)?/g, ' ').trim(),
  }));
}

function alternatives(name) {
  const group = /\{([^{}]*,[^{}]*)\}/.exec(name);
  if (group === null) return [name];
  return group[1].split(',').flatMap(part => alternatives(name.slice(0, group.index) + part.trim() + name.slice(group.index + group[0].length)));
}

/** The files and folders a span names: the span itself, or the paths of a command in it. */
function filesNamed(text) {
  const code = text.replace(/<[^<>]*>/g, part => part.replace(/\s+/g, '-'));
  const words = /\s/.test(code)
    ? code.split(/\s+/).map(word => word.replace(/^['"(]+|['"),;:]+$/g, '')).filter(word => word.includes('/') && FILE_NAME.test(word))
    : [code];
  return words.map(word => word.replace(/:\d+(?:-\d+)?$/, ''))
    .filter(word => /^[\w.*<…{][\w.@*<>{},\-/ …]*$/.test(word) && !word.includes('//'))
    .filter(word => (FILE_NAME.test(word) && !/^\.\w+$/.test(word)) || /^[\w.*<…{].*\/$/.test(word))
    .flatMap(alternatives);
}

/** The symbol a span names, null when it is none or a word that need not be code. */
function symbolNamed(code) {
  const match = /^(?:[\w$]+[.#])*([A-Za-z_$][\w$]*)(\(.*\))?$/.exec(code);
  if (match === null || FILE_NAME.test(code)) return null;
  return match[2] !== undefined || /[a-z\d][A-Z]|[A-Za-z\d]_[A-Za-z\d]/.test(match[1]) ? match[1] : null;
}

function holds(text, word) {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!/[\w$]/.test(text[at - 1] ?? ' ') && !/[\w$]/.test(text[at + word.length] ?? ' ')) return true;
  }
  return false;
}

/**
 * What the pages `pages` of `own` name that is not there, as
 * `{ page, line, name, what }`, and the keys of `noFiles` that excused a name.
 *
 * @param {Repository} own
 * @param {string[]} pages
 * @param {{ others?: Map<string, () => (Repository | null)>, noFiles?: Record<string, string>, beside?: string[], past?: RegExp[] }} [options]
 *   `others`: the sibling repositories by name, made when first needed, null for one that is not there.
 */
export function missingNames(own, pages, { others = new Map(), noFiles = {}, beside = [], past = [] } = {}) {
  const findings = [];
  const used = new Set();
  const excuses = Object.keys(noFiles).map(key => ({ key, pattern: new RegExp(`^${globSource(key)}$`) }));
  const made = new Map([[own.name, own]]);
  const repository = name => {
    if (!made.has(name)) made.set(name, others.get(name)());
    return made.get(name);
  };
  const known = new Map();
  const lookUp = (name, from) => {
    const [first, ...rest] = name.split('/');
    // After a repository's name, a path from its root; else, as any path (`cellucid/__init__.py` is a package's).
    if (rest.length > 0 && (first === own.name || others.has(first))) {
      const named = repository(first);
      if (named === null) return { excused: true };
      const inside = rest.join('/');
      const entries = named.find(inside).filter(entry => entry === '.' || inside.replace(/\/$/, '').split('/').length === entry.split('/').length || /\*\*|…/.test(inside));
      if (entries.length > 0) return { in: named, entries };
      if (named.ignores(inside)) return { excused: true };
    }
    const here = own.find(name, from);
    if (here.length > 0) return { in: own, entries: here };
    for (const other of others.keys()) {
      const entries = repository(other)?.find(name) ?? [];
      if (entries.length > 0) return { in: repository(other), entries };
    }
    // Before the repositories that are not here, so that a name on the list counts as used whichever are checked out.
    const plain = name.replace(/<[^>]*>/g, '*');
    const excuse = excuses.find(({ pattern }) => pattern.test(plain));
    if (excuse !== undefined) {
      used.add(excuse.key);
      return { excused: true };
    }
    // A name found nowhere may be a file of a repository that is not checked out here.
    if ([...others.keys()].some(other => repository(other) === null)) return { excused: true };
    const there = folder => (/[*{[]/.test(plain) ? globSync(plain, { cwd: folder }).length > 0 : existsSync(path.join(folder, plain)));
    if (beside.some(there)) return { excused: true };
    return { excused: own.ignores(name) || [...others.keys()].some(other => repository(other)?.ignores(name)) };
  };
  // Where a path is in any repository there, never excused: a dotted name is a module only where one is.
  const locate = name => {
    for (const named of [own.name, ...others.keys()]) {
      const entries = repository(named)?.find(name) ?? [];
      if (entries.length > 0) return { in: repository(named), entries };
    }
    return null;
  };
  const find = (name, from) => {
    const key = `${from}\0${name}`;
    if (!known.has(key)) known.set(key, lookUp(name, from));
    return known.get(key);
  };

  for (const page of pages) {
    const text = presentText(own.text(page), past);
    const from = page.includes('/') ? page.slice(0, page.lastIndexOf('/')) : '';
    const report = (span, name, what) => findings.push({ page, line: text.slice(0, span.at).split('\n').length, name, what });
    const spans = codeSpans(text).map(span => {
      const files = [];
      for (const name of filesNamed(span.code)) {
        const found = find(name, from);
        if (found.entries !== undefined) files.push({ name, ...found });
        else if (!found.excused) report(span, name, 'is no file or folder');
      }
      // A Python module by its dotted name (`cellucid._served_store`), or a symbol after it, is judged against that module alone.
      const dotted = files.length === 0 ? /^([a-z_]\w*\.(?:[a-z_]\w*\.)*)([A-Za-z_]\w*)(?:\(.*\))?$/.exec(span.code) : null;
      if (dotted !== null) {
        const whole = locate(`${dotted[1]}${dotted[2]}`.replaceAll('.', '/') + '.py');
        if (whole !== null) return { ...span, files: [{ name: span.code, ...whole }], symbol: null };
        const module = dotted[1].split('.').length > 2 ? locate(dotted[1].slice(0, -1).replaceAll('.', '/') + '.py') : null;
        if (module !== null) return { ...span, files, symbol: dotted[2], module: [{ name: dotted[1].slice(0, -1), ...module }] };
      }
      return { ...span, files, symbol: files.length > 0 ? null : symbolNamed(span.code) };
    });
    const judged = new Set();
    const judge = (span, beside) => {
      if (span.symbol === null || judged.has(span)) return;
      const files = span.module ?? beside;
      const code = files.flatMap(file => file.in.code(file.entries).map(entry => ({ file: entry, source: file.in.text(entry) })));
      // Beside script files a lowercase snake_case name is a key of the data (`rank_genes_groups`): their code writes camelCase.
      if (/^[a-z\d]+(?:_[a-z\d]+)+$/.test(span.symbol) && code.every(({ file }) => /\.(?:m?js|cjs|ts|css|html)$/.test(file))) return;
      const texts = code.map(({ source }) => source);
      if (texts.length === 0 || texts.some(source => source === null || holds(source, span.symbol))) return;
      judged.add(span);
      report(span, span.symbol, `is not in ${[...new Set(files.map(file => file.name))].join(', ')}`);
    };

    // A table's row: a cell that names a file and a symbol, or a row whose first cell names files.
    let rowAt = 0;
    for (const row of text.split('\n')) {
      if (/^\s*\|/.test(row)) {
        const inRow = spans.filter(span => span.at >= rowAt && span.at < rowAt + row.length);
        const files = inRow.flatMap(span => span.files);
        const cells = row.split(/(?<!\\)\|/);
        const firstEnd = rowAt + cells[0].length + 1 + (cells[1]?.length ?? 0);
        if (inRow.some(span => span.at < firstEnd && span.files.length > 0)) for (const span of inRow) judge(span, files);
        let cellAt = rowAt;
        for (const cell of cells) {
          const inside = inRow.filter(span => span.at >= cellAt && span.at < cellAt + cell.length);
          if (inside.some(span => span.files.length > 0)) for (const span of inside) judge(span, files);
          cellAt += cell.length + 1;
        }
      }
      rowAt += row.length + 1;
    }
    for (const span of spans) if (span.module !== undefined) judge(span, []);
    // A file and a symbol side by side.
    spans.forEach((span, i) => {
      if (span.files.length === 0) return;
      const [before, after] = [spans[i - 1], spans[i + 1]];
      if (before !== undefined && /^\s+in\s+$/.test(text.slice(before.end, span.at))) judge(before, span.files);
      if (after !== undefined && /^(?:'s)?\s+$/.test(text.slice(span.end, after.at))) judge(after, span.files);
      if (!/^\s*\(/.test(text.slice(span.end, span.end + 4))) return;
      const open = text.indexOf('(', span.end);
      let close = open;
      for (let depth = 0; close < text.length; close += 1) {
        if (text[close] === '(') depth += 1;
        else if (text[close] === ')' && (depth -= 1) === 0) break;
      }
      const inside = spans.filter(other => other.at > open && other.at < close);
      const files = [...span.files, ...inside.flatMap(other => other.files)];
      for (const other of inside) judge(other, files);
    });
  }
  return { findings, used };
}

/**
 * The folders and modules under `assets/js` no map names, as `{ page, line,
 * name, what }`: a folder with a README has its line in the architecture map;
 * a README names each module of its folder; a folder without one is named by
 * the nearest README above it.
 */
export function unlisted(repository, { top = 'assets/js', architecture = ARCHITECTURE } = {}) {
  const findings = [];
  const modules = [...repository.files].filter(file => file.startsWith(`${top}/`) && file.endsWith('.js'));
  const folderOf = entry => entry.slice(0, entry.lastIndexOf('/'));
  const folders = new Set();
  for (const file of modules) for (let at = folderOf(file); at !== top && !folders.has(at); at = folderOf(at)) folders.add(at);
  const readme = folder => `${folder}/README.md`;
  const pages = new Map();
  const listed = new Set(codeSpans(presentText(repository.text(architecture))).flatMap(span => filesNamed(span.code))
    .map(name => path.posix.join(folderOf(architecture), name.replace(/\/$/, ''))));
  const namedOn = page => {
    if (!pages.has(page)) {
      const codes = codeSpans(presentText(repository.text(page))).map(span => span.code);
      const entries = new Set(codes.flatMap(filesNamed).flatMap(name => repository.find(name, folderOf(page))));
      const words = presentText(repository.text(page), [], { fences: true }).match(/[\w.\-/]+/g) ?? [];
      pages.set(page, { entries, words: new Set(words.flatMap(word => [word, word.slice(word.lastIndexOf('/', word.length - 2) + 1)])) });
    }
    return pages.get(page);
  };
  for (const folder of [...folders].sort()) {
    const name = folder.slice(top.length + 1);
    if (repository.files.has(readme(folder))) {
      if (!listed.has(readme(folder)) && !listed.has(folder)) findings.push({ page: architecture, line: 1, name: `${name}/README.md`, what: 'has no line' });
      continue;
    }
    let above = folderOf(folder);
    while (above !== top && !repository.files.has(readme(above))) above = folderOf(above);
    const page = above === top ? architecture : readme(above);
    const { entries, words } = namedOn(page);
    const named = entries.has(folder) || words.has(`${name.slice(name.lastIndexOf('/') + 1)}/`)
      || [...entries].some(entry => entry.startsWith(`${folder}/`));
    if (!named) findings.push({ page, line: 1, name: `${name}/`, what: 'has no line' });
  }
  for (const file of modules) {
    const folder = folderOf(file);
    if (folder === top || !repository.files.has(readme(folder))) continue;
    const { entries, words } = namedOn(readme(folder));
    const name = file.slice(folder.length + 1);
    if (!entries.has(file) && !words.has(name)) findings.push({ page: readme(folder), line: 1, name, what: 'has no line' });
  }
  return findings;
}

/** Every other repository beside `name`'s, and those of `more` (`{ name: root }`), each listed when a name is first looked for in it. */
export function repositoriesBeside(name, more = {}) {
  const roots = { cellucid: ROOT, ...Object.fromEntries(Object.keys(SIBLING_REPOSITORIES).map(other => [other, siblingRoot(other)])), ...more };
  return new Map(Object.entries(roots).filter(([other]) => other !== name).map(([other, root]) => [other, () => (
    root === null || !existsSync(root) ? null : new Repository(other, root))]));
}

/** What this repository's own maps name that is not there, and what no map names. */
export function checkMaps(repository = new Repository('cellucid', ROOT)) {
  const pages = [...repository.files].filter(file => MAPS.test(file)).sort();
  const { findings, used } = missingNames(repository, pages, { others: repositoriesBeside('cellucid'), noFiles: NO_FILES });
  return [...findings, ...unlisted(repository), ...unusedExcuses(NO_FILES, used)];
}

/** An excuse no page needs is itself a stale name. */
function unusedExcuses(noFiles, used) {
  return Object.keys(noFiles).filter(key => !used.has(key)).map(key => ({ page: 'the list of names that are no files', line: 0, name: key, what: 'is on no page' }));
}

/** `page:line: \`name\` what`, one a line. */
export function described(findings) {
  return findings.map(({ page, line, name, what }) => `${page}${line > 0 ? `:${line}` : ''}: \`${name}\` ${what}`).join('\n');
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      in: { type: 'string' }, 'no-files': { type: 'string', default: '{}' },
      beside: { type: 'string', multiple: true, default: [] }, past: { type: 'string', multiple: true, default: [] },
      with: { type: 'string', multiple: true, default: [] },
    },
  });
  let findings;
  let held;
  if (values.in === undefined) {
    if (positionals.length > 0) throw new Error('Pages are given with --in <repository or folder>; without it, this repository\'s maps are checked.');
    findings = checkMaps();
    held = 'This repository\'s maps';
  } else {
    const sibling = Object.hasOwn(SIBLING_REPOSITORIES, values.in);
    const root = sibling ? siblingRoot(values.in) : path.resolve(values.in);
    if (root === null || !existsSync(root)) throw new Error(`${values.in} is not there`);
    const own = new Repository(sibling ? values.in : path.basename(root), root);
    const pages = positionals.flatMap(named => {
      const under = [...own.files].filter(file => file === named || (file.startsWith(`${named.replace(/\/$/, '')}/`) && file.endsWith('.md')));
      if (under.length === 0) throw new Error(`${values.in} has no page ${named}`);
      return under;
    }).sort();
    if (pages.length === 0) throw new Error('Name the pages or folders to check.');
    const noFiles = JSON.parse(values['no-files']);
    const result = missingNames(own, pages, {
      others: repositoriesBeside(own.name, Object.fromEntries(values.with.map(pair => [pair.slice(0, pair.indexOf('=')), path.resolve(pair.slice(pair.indexOf('=') + 1))]))),
      noFiles, beside: values.beside.map(folder => path.resolve(folder)), past: values.past.map(source => new RegExp(source)),
    });
    findings = [...result.findings, ...unusedExcuses(noFiles, result.used)];
    held = `${pages.length} pages of ${own.name}`;
  }
  if (findings.length > 0) {
    console.log(described(findings));
    process.exitCode = 1;
  }
  console.log(`${held}: ${findings.length === 0 ? 'every name is there' : `${findings.length} names to correct`}.`);
}

if (wasStarted(import.meta)) main();
