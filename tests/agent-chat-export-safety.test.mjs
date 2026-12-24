/**
 * The chat's Markdown export runs nothing in a renderer that does not
 * sanitise. `markdownSafe` does not guess where CommonMark puts code: a guess
 * (a backtick run to any backtick run, fences as a toggle) leaves what it
 * took for code unescaped, and every misguess is live HTML (`` `<img onerror>`` ``
 * with an unequal closing run, a code span opened on an earlier line, fences
 * out of phase, a fence inside a list that the list's end closes, a fence left
 * open into the next reply); link reference definitions (`[a]: javascript:…`)
 * and images are looked at too. The structure is the chat's own
 * (`markdown.js`), written back in a form CommonMark reads one way.
 *
 * The invariant checked here is what makes any CommonMark renderer safe:
 * outside a fenced block of the export's own form, every character that can
 * start markup (`<`, `[`, `!`, `~`, a backtick) is escaped, or is the fence
 * of a code span that no run inside it can close, or opens a link to an
 * http(s) address. Rendered with markdown-it 3.0 (CommonMark, HTML on, link
 * validation off), generated texts yield no tag but p, code, pre, em, strong,
 * br, blockquote, lists, headings, hr and http(s) links.
 *
 * The one image it writes is a figure the replies show, as the file of its
 * picture in the export's own archive (`figures/f3.jpg`), its text escaped:
 * a conversation with figures exports as a ZIP of `conversation.md` and the
 * pictures, never with a `figure:` address or a `data:` image.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  conversationArchive, conversationMarkdown, markdownInlineSafe, markdownSafe, shownFigures,
} from '../assets/js/app/agent/chat/export.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';

const FENCE_LINE = /^(`{3,})([\w+#.-]*)$/;
const LINK = /^\[(?:[^\\[\]`<!~]|\\.)*\]\(https?:\/\/[^\s()<>\\`]+\)/;
/** A figure's picture as the export writes it: inert text, and a file of its own archive. */
const FIGURE_IMAGE = /^!\[(?:[^\\[\]`<!~]|\\.)*\]\(figures\/f[1-9][0-9]*\.jpg\)$/;

/** Where `line` (outside a fence) leaves markup a renderer would read, or null. */
function activeMarkupIn(line) {
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\') { i++; continue; }
    if (ch === '`') {
      let n = 1;
      while (line[i + n] === '`') n++;
      // The span closes at the next run of exactly n backticks.
      const rest = line.slice(i + n);
      const close = [...rest.matchAll(/`+/g)].find(run => run[0].length === n);
      if (close === undefined) return `an unpaired backtick run at ${i}`;
      i += n + close.index + n - 1;
      continue;
    }
    if (ch === '[') {
      if (line[i - 1] === '!' && line[i - 2] !== '\\') return `an image at ${i}`;
      const link = LINK.exec(line.slice(i));
      if (link === null) return `a bracket that is not an http(s) link at ${i}`;
      i += link[0].length - 1;
      continue;
    }
    if (ch === '<' || ch === '~') return `${ch} at ${i}`;
    if (ch === '!' && line[i + 1] === '[') return `an image at ${i}`;
  }
  return null;
}

/** The export's text as fences and lines: null when everything outside its fences is inert. */
function activeMarkup(text) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const fence = FENCE_LINE.exec(lines[i]);
    if (fence !== null) {
      const closing = lines.indexOf(fence[1], i + 1);
      if (closing === -1) return `a fence left open at line ${i}`;
      for (const code of lines.slice(i + 1, closing)) {
        if (new RegExp(`^ {0,3}\`{${fence[1].length},}\\s*$`).test(code)) return `a line of code that closes its fence at line ${i}`;
      }
      i = closing;
      continue;
    }
    if (FIGURE_IMAGE.test(lines[i])) continue;
    const found = activeMarkupIn(lines[i]);
    if (found !== null) return `line ${i} (${JSON.stringify(lines[i])}): ${found}`;
  }
  return null;
}

const HOSTILE = [
  ['an unequal closing run', '`<img src=x onerror=alert(1)>``'],
  ['a code span opened on the line before', 'a ` b\n`<img src=x onerror=alert(1)>`'],
  ['fences out of phase', '```\n~~~\n```\n<img src=x onerror=alert(1)>\n```'],
  ['a fence inside a list item, ended by the list', '- a\n\n  ```\n<img src=x onerror=alert(1)>\n```'],
  ['a fence left open', '```\n<b>open</b>'],
  ['a carriage return ending a line', '```\nfoo\r```\r<img src=x onerror=alert(1)>\n```'],
  ['a reference definition', '[click][a]\n\n[a]: javascript:alert(1)'],
  ['a collapsed reference', '[click]\n\n[click]: javascript:alert(1)'],
  ['an image (loads when the file is viewed)', '![x](https://evil.example/?q=1)'],
  ['an autolink', '<javascript:alert(1)>'],
  ['an escape before a backtick', '\\`<img src=x onerror=alert(1)>`'],
  ['a tilde fence indented', '  ~~~\n~~~\n<img src=x onerror=alert(1)>'],
  ['a script link', '[go](javascript:alert(1))'],
  ['a footnote', 'see[^1]\n\n[^1]: javascript:alert(1)'],
];

test('every known way past the old escaping is inert now, block and inline', () => {
  for (const [why, text] of HOSTILE) {
    assert.equal(activeMarkup(markdownSafe(text)), null, `${why}: ${JSON.stringify(markdownSafe(text))}`);
    assert.equal(activeMarkup(markdownInlineSafe(text)), null, `${why} (inline)`);
    assert.doesNotMatch(markdownInlineSafe(text), /\n/, `${why}: inline text stays on its line`);
  }
});

test('what the chat draws is kept: code, fenced code, emphasis and http(s) links', () => {
  assert.equal(markdownSafe('Use `x < 5` and **bold** *it* [docs](https://docs.cellucid.com/a_(b))'),
    'Use `x < 5` and **bold** *it* [docs](https://docs.cellucid.com/a_%28b))'); // as the chat: the link ends at its first )
  // Fenced code is written as it is, at the margin, with a fence longer than any run in it, always closed.
  assert.equal(markdownSafe("1. step\n   ```python\n   a[0] < b\n   s = '```'\n   ```"),
    "1. step\n````python\na[0] < b\ns = '```'\n````");
  assert.equal(markdownSafe('```\n<also kept>\n```'), '```\n<also kept>\n```');
  // A language that is not a plain name is left out.
  assert.equal(markdownSafe('```js onload=x\ncode\n```'), '```\ncode\n```');
  // Every other character that could start markup reads as itself.
  assert.equal(markdownSafe('a<b [c] ~d~ !e \\f'), 'a\\<b \\[c] \\~d\\~ \\!e \\\\f');
  // A name with double underscores inside it is written as it is, never as bold: the chat draws it as text.
  assert.equal(markdownSafe('obs snake__case__name and window.__xss=(window.__xss)'), 'obs snake__case__name and window.__xss=(window.__xss)');
  assert.equal(markdownInlineSafe('Renamed a to x__y__z'), 'Renamed a to x__y__z');
});

test('generated texts: nothing outside the export\'s own code and links can start markup', () => {
  const tokens = ['`', '``', '```', '~~~', '````', '\\', '<img src=x onerror=alert(1)>', '[a]', '(javascript:alert(1))',
    ']: javascript:alert(1)', '![i](https://e.x/p.png)', '[l](https://ok.x)', '\n', '\n\n', '  ', '    ', '- ', '> ', '1. ',
    'text', ' ', '*', '**', '_', '<', '&#60;', '\r', '|', '<https://x>'];
  let seed = 12345;
  const next = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let k = 0; k < 4000; k++) {
    let text = '';
    for (let j = 1 + next(14); j > 0; j--) text += tokens[next(tokens.length)];
    assert.equal(activeMarkup(markdownSafe(text)), null, JSON.stringify(text));
    assert.equal(activeMarkup(markdownInlineSafe(text)), null, JSON.stringify(text));
  }
});

/** A figure's recipe as `figures.js` keeps it. */
function recipe(step, params = { view: 'View 1' }) {
  return {
    tool: 'view.picture', params, of: { kind: 'view', view: 'View 1', label: 'View 1' }, kind: 'view', title: 'View 1',
    size: { width: 800, height: 600 }, step, history: 't-1', state: {}, at: 0,
  };
}

/** A conversation whose reply shows three figures (one twice), one id it never numbered, and one figure it does not show. */
function conversationWithFigures() {
  return {
    id: 'c1', summary: null, received: [],
    figures: [
      { id: 'f1', recipe: recipe({ id: 's7', label: 'Leiden' }) },
      { id: 'f2', recipe: recipe({ id: 's3', label: 'Colored by <b>x</b>' }, { view: 'View 2', width: 640, height: 480 }) },
      { id: 'f3', recipe: recipe(null) },
      { id: 'f4', recipe: recipe({ id: 's9', label: 'Never shown' }) },
    ],
    messages: [
      { role: 'user', text: 'Cluster and show it.' },
      {
        role: 'assistant', agent: 'Claude', model: 'scripted', turn: 't1',
        parts: [{ type: 'text', text: [
          'Here it is:', '![UMAP by leiden](figure:f1)', 'and before:', '  ![before](figure:f2)',
          '![again](figure:f1)', '![<img src=x onerror=alert(1)> \\` ~ (javascript:y)](figure:f3)', '![never given](figure:f9)', 'inline ![no](figure:f1) stays text', '```', '![code](figure:f1)', '```',
        ].join('\n') }],
      },
    ],
  };
}

const JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9);

test('a figure a reply shows is written where it shows it: its picture\'s file and its recipe line, or why it was not drawn', async () => {
  const conversation = conversationWithFigures();
  assert.deepEqual(shownFigures(conversation).map(figure => figure.id), ['f1', 'f2', 'f3'], 'each shown figure once, in the order first shown');
  const pictures = new Map([
    ['f1', { bytes: JPEG, mimeType: 'image/jpeg' }],
    ['f2', { reason: 'its step is no longer in this history', standing: 'gone' }],
    ['f3', { bytes: JPEG, mimeType: 'image/jpeg' }],
  ]);
  const markdown = conversationMarkdown(conversation, { now: 0, pictures });
  // Outside code, no image but a figure's file (`activeMarkup`): a figure address is left only as escaped text.
  assert.equal(activeMarkup(markdown), null, markdown);
  assert.doesNotMatch(markdown, /data:/);
  assert.match(markdown, /\n!\[\\<img src=x onerror=alert\(1\)> \\\\\\` \\~ \(javascript:y\)\]\(figures\/f3\.jpg\)\n/, 'its caption is text');
  assert.match(markdown, /\n!\[UMAP by leiden\]\(figures\/f1\.jpg\)\n\n\*Figure f1 · `view_picture \{"view":"View 1"\}` · after step 7 \(Leiden\)\*\n/);
  assert.equal(markdown.match(/\(figures\/f1\.jpg\)/g).length, 2, 'shown twice, written twice, one file');
  // Not drawn: its recipe line says why, and its step's label is text.
  assert.match(markdown, /\*Figure f2, not drawn: its step is no longer in this history · `view_picture \{"view":"View 2","width":640,"height":480\}` · of step 3 \(Colored by \\<b>x\\<\/b>\)\*/);
  assert.match(markdown, /\*Figure f3 · `view_picture \{"view":"View 1"\}` · drawn while the view changed\*/);
  // An id the conversation never numbered, a figure inside a line or in code: the text written, as the chat shows it.
  assert.match(markdown, /\\!\\\[never given\]\(figure:f9\)/);
  assert.match(markdown, /inline \\!\\\[no\]\(figure:f1\) stays text/);
  assert.match(markdown, /```\n!\[code\]\(figure:f1\)\n```/);
  assert.doesNotMatch(markdown, /f4/, 'a figure no reply shows is not written');
  // Without pictures (the export's words alone), every figure line is the text written.
  assert.equal(activeMarkup(conversationMarkdown(conversation, { now: 0 })), null);
});

test('with pictures the export is a ZIP of conversation.md and figures/fN.jpg; without, one .md', async () => {
  const conversation = conversationWithFigures();
  const pictures = new Map([
    ['f1', { bytes: JPEG, mimeType: 'image/jpeg' }],
    ['f2', { reason: 'its step is no longer in this history', standing: 'gone' }],
    ['f3', { bytes: Uint8Array.of(0xff, 0xd8, 0xff, 9), mimeType: 'image/jpeg' }],
  ]);
  const markdown = conversationMarkdown(conversation, { now: 0, pictures });
  const zipped = await conversationArchive(markdown, pictures, 'cellucid-chat-x');
  assert.equal(zipped.fileName, 'cellucid-chat-x.zip');
  assert.equal(zipped.blob.type, 'application/zip');
  const bytes = new Uint8Array(await zipped.blob.arrayBuffer());
  const archive = await openZipArchive(createByteReader(bytesByteSource(bytes, { name: zipped.fileName })));
  assert.deepEqual(archive.entries.map(entry => entry.path), ['conversation.md', 'figures/f1.jpg', 'figures/f3.jpg']);
  assert.equal(new TextDecoder().decode(await archive.entry('conversation.md').read()), markdown);
  assert.deepEqual(await archive.entry('figures/f1.jpg').read(), JPEG);
  // Every file the Markdown names is in the archive.
  for (const [, file] of markdown.matchAll(/\]\((figures\/[^)]+)\)/g)) assert.ok(archive.entry(file) !== null, file);

  const plain = await conversationArchive(markdown, new Map([['f2', pictures.get('f2')]]), 'cellucid-chat-x');
  assert.equal(plain.fileName, 'cellucid-chat-x.md');
  assert.equal(await plain.blob.text(), markdown);
});
