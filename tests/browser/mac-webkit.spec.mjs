/**
 * A browser on Linux behaves as on a Mac (`helpers/mac-webkit.mjs`): each part
 * this run stands in for, seen by a bare page as a Mac's page sees it. WebKit
 * has most in every run and Firefox its own, the box of a text; both and
 * Chromium the keys where the run asks. Who has the focus is held beside a real
 * Mac's in `keyboard-menus-and-focus.spec.mjs`.
 */

import { expect, test } from './helpers/test.mjs';
import { macParts } from './helpers/mac-webkit.mjs';

test('a bare page on Linux finds the keys, the pointer, the GPU, the storage, the letters and the box of a text of a Mac', async ({ page, browserName }) => {
  const parts = process.platform === 'linux' ? macParts(browserName) : [];
  test.skip(parts.length === 0, 'this run stands in for no Mac in this browser');
  await page.route('**/like-a-mac.html', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><title>like a Mac</title><input id="field"><button id="button">Button</button><select id="list"><option>a<option>b</select>',
  }));
  await page.goto('/like-a-mac.html');
  const seen = {};
  const expected = {};
  const see = async (part, mac, look) => {
    if (!parts.includes(part)) return;
    expected[part] = mac;
    seen[part] = await look();
  };

  await see('meta', { platform: 'MacIntel', keys: ['Meta true false', 'a true false', 'Control false true'], left: '' }, async () => {
    await page.evaluate(() => {
      window.keys = [];
      addEventListener('keydown', event => { if (event.key !== 'Backspace') window.keys.push(`${event.key} ${event.metaKey} ${event.ctrlKey}`); });
    });
    await page.locator('#field').fill('selected by the key and gone');
    await page.locator('#field').press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Control');
    return page.evaluate(() => ({ platform: navigator.platform, keys: window.keys, left: document.getElementById('field').value }));
  });
  await see('control-click', ['contextmenu'], async () => {
    await page.evaluate(() => {
      window.said = [];
      for (const type of ['click', 'contextmenu']) document.getElementById('button').addEventListener(type, () => { window.said.push(type); });
    });
    await page.locator('#button').click({ modifiers: ['Control'] });
    await expect.poll(() => page.evaluate(() => window.said.length)).toBe(1);
    return page.evaluate(() => window.said);
  });
  await see('select', 'a', async () => {
    await page.locator('#list').focus();
    await page.keyboard.press('ArrowDown');
    return page.locator('#list').inputValue();
  });

  /** What a program of one point, whose shaders have `beginning` after their version, says of its link, and of 36 divided by 18. */
  const drawn = (beginning = 'precision highp float;') => page.evaluate(async beginning => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, 'uniform float u_a; uniform float u_b; flat out float v; void main() { gl_Position = vec4(0.0, 0.0, 0.0, 1.0); gl_PointSize = 1.0; v = u_a / u_b; }'],
      [gl.FRAGMENT_SHADER, 'flat in float v; out vec4 color; void main() { color = vec4(v > 2.0 ? 1.0 : 0.0, 0.0, 0.0, 1.0); }'],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, `#version 300 es\n${beginning}\n${source}`);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    const { COMPLETION_STATUS_KHR } = gl.getExtension('KHR_parallel_shader_compile');
    const linkedAtOnce = gl.getProgramParameter(program, COMPLETION_STATUS_KHR);
    while (!gl.getProgramParameter(program, COMPLETION_STATUS_KHR)) await new Promise(requestAnimationFrame);
    gl.useProgram(program);
    gl.uniform1f(gl.getUniformLocation(program, 'u_a'), 36);
    gl.uniform1f(gl.getUniformLocation(program, 'u_b'), 18);
    gl.viewport(0, 0, 1, 1);
    gl.drawArrays(gl.POINTS, 0, 1);
    const pixel = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return { linkedAtOnce, overTwo: pixel[0] === 255 };
  }, beginning);
  await see('links', false, async () => (await drawn()).linkedAtOnce);
  // However a shader begins, the stand-in's own text leaves it whole.
  const beginnings = {
    'its precision': 'precision highp float;',
    'a directive': '#define ONE_POINT\nprecision highp float;',
    'an extension': '#extension GL_EXT_nowhere : warn\nprecision highp float;',
    'an extension asked for where it is': '#ifdef GL_EXT_nowhere\n#extension GL_EXT_nowhere : require\n#endif\nprecision highp float;',
    'a comment that names the start of another': '// all of src/*\nprecision highp float;\n/* one point */',
  };
  await see('division', Object.fromEntries(Object.keys(beginnings).map(name => [name, true])), async () => {
    const over = {};
    for (const [name, beginning] of Object.entries(beginnings)) over[name] = (await drawn(beginning)).overTwo;
    return over;
  });
  await see('gradient', false, () => page.evaluate(() => {
    const context = document.createElement('canvas').getContext('2d');
    const gradient = context.createLinearGradient(0, 0, 200, 0);
    gradient.addColorStop(0, '#102030');
    gradient.addColorStop(1, '#a0b0c0');
    context.fillStyle = gradient;
    const picture = () => {
      context.fillRect(0, 0, 200, 4);
      return context.getImageData(0, 0, 200, 4).data.join();
    };
    return picture() === picture();
  }));
  await see('letters', true, () => page.evaluate(() => {
    const context = document.createElement('canvas').getContext('2d');
    context.font = '100px Arial';
    context.fillText('l', 20, 100);
    const { data } = context.getImageData(0, 60, 100, 1);
    // An "l" of Arial is 9 px wide at this size.
    return data.filter((value, at) => at % 4 === 3).reduce((sum, value) => sum + value / 255, 0) > 10;
  }));
  await see('storage', true, () => page.evaluate(async () => (await navigator.storage.estimate()).quota > 2 ** 35));
  await see('cancelled', 'cancelled', async () => {
    await page.route('**/never-answered', () => {});
    const failed = page.waitForEvent('requestfailed');
    await page.evaluate(() => {
      const stop = new AbortController();
      fetch('/never-answered', { signal: stop.signal }).catch(() => {});
      setTimeout(() => stop.abort(), 0);
    });
    return (await failed).failure().errorText;
  });
  // The client rectangle reaches two pixels or more past the letters on either side, where Linux's own reaches one at most.
  await see('text-boxes', { text: true, group: true }, () => page.evaluate(() => {
    const svg = document.body.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
    const group = svg.appendChild(document.createElementNS(svg.namespaceURI, 'g'));
    const text = group.appendChild(document.createElementNS(svg.namespaceURI, 'text'));
    text.textContent = '100%';
    text.setAttribute('x', '20');
    text.setAttribute('y', '20');
    const begins = svg.getBoundingClientRect().left + 20;
    const ends = begins + text.getComputedTextLength();
    const reachesPast = element => { const rect = element.getBoundingClientRect(); return begins - rect.left >= 2 && rect.right - ends >= 2; };
    return { text: reachesPast(text), group: reachesPast(group) };
  }));
  expect(seen).toEqual(expected);
});
