/**
 * What keeps a text from being a well-formed XML 1.0 document (an exported
 * SVG): every character is one XML allows (`Char`: no C0 control but tab,
 * line feed and carriage return, no lone surrogate, no U+FFFE or U+FFFF);
 * markup is only tags, comments, processing instructions and CDATA; every
 * `&` starts a reference (`&name;`, `&#n;`, `&#xh;`); an attribute's value
 * is quoted and holds no `<`; a name is given once in a tag; every element
 * that opens closes, in order, and one element holds all the others.
 *
 * Read as a parser reads, so a test asserts what an XML reader (a journal's
 * figure check, Inkscape, a browser opening the file) would refuse, never
 * how a builder wrote it.
 */

/** A character XML 1.0 does not allow anywhere in a document. */
const NOT_A_CHAR = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const NAME = '[A-Za-z_:][A-Za-z0-9_.:\\-]*';
const REFERENCE = new RegExp(`^&(?:${NAME}|#[0-9]+|#x[0-9A-Fa-f]+);`);
const START_TAG = new RegExp(`^<(${NAME})((?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/?)>`);
const ATTRIBUTE = new RegExp(`(${NAME})\\s*=\\s*(?:"([^"<]*)"|'([^'<]*)')`, 'g');
const END_TAG = new RegExp(`^</(${NAME})\\s*>`);

/** The faults of `text` read as character data: each `&` that starts no reference. */
function referenceFaults(text, at, faults) {
  for (let i = text.indexOf('&'); i >= 0; i = text.indexOf('&', i + 1)) {
    if (!REFERENCE.test(text.slice(i))) faults.push(`a bare & at ${at + i}: ${JSON.stringify(text.slice(i, i + 12))}`);
  }
}

/**
 * Every reason `text` is not a well-formed XML document, in the order met;
 * empty when it is one.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function xmlFaults(text) {
  const faults = [];
  const bad = NOT_A_CHAR.exec(text);
  if (bad !== null) faults.push(`a character XML forbids, U+${bad[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}, at ${bad.index}`);
  const open = [];
  let roots = 0;
  let at = 0;
  while (at < text.length) {
    const next = text.indexOf('<', at);
    const data = text.slice(at, next < 0 ? text.length : next);
    referenceFaults(data, at, faults);
    if (open.length === 0 && data.trim() !== '') faults.push(`text outside the root element at ${at}: ${JSON.stringify(data.trim().slice(0, 20))}`);
    if (next < 0) break;
    const rest = text.slice(next);
    let close = null;
    if (rest.startsWith('<?')) close = rest.indexOf('?>') + 2;
    else if (rest.startsWith('<!--')) close = rest.indexOf('-->') + 3;
    else if (rest.startsWith('<![CDATA[')) close = rest.indexOf(']]>') + 3;
    else if (rest.startsWith('<!DOCTYPE')) close = rest.indexOf('>') + 1;
    if (close !== null) {
      if (close <= 2) {
        faults.push(`markup left open at ${next}`);
        break;
      }
      at = next + close;
      continue;
    }
    const end = END_TAG.exec(rest);
    if (end !== null) {
      const name = open.pop();
      if (name !== end[1]) faults.push(`</${end[1]}> at ${next} closes ${name === undefined ? 'nothing' : `<${name}>`}`);
      at = next + end[0].length;
      continue;
    }
    const start = START_TAG.exec(rest);
    if (start === null) {
      faults.push(`a < that starts no markup at ${next}: ${JSON.stringify(rest.slice(0, 24))}`);
      at = next + 1;
      continue;
    }
    const names = new Set();
    for (const attribute of start[2].matchAll(ATTRIBUTE)) {
      if (names.has(attribute[1])) faults.push(`<${start[1]}> at ${next} names ${attribute[1]} twice`);
      names.add(attribute[1]);
      referenceFaults(attribute[2] ?? attribute[3], next, faults);
    }
    if (open.length === 0) roots++;
    if (start[3] !== '/') open.push(start[1]);
    at = next + start[0].length;
  }
  if (open.length > 0) faults.push(`left open: ${open.map(name => `<${name}>`).join(' ')}`);
  if (roots !== 1) faults.push(`${roots} root elements`);
  return faults;
}
