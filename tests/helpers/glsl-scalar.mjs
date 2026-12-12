/**
 * A shader's own scalar arithmetic, evaluated in JavaScript: a `float`
 * function or the right side of a `float` declaration, taken from the GLSL a
 * module exports and run with the values the test gives, so a CPU mirror of
 * it (figure export, picking) is compared with the shader itself, never with
 * a transcription of it.
 *
 * Only scalar GLSL is read: `float` locals, arithmetic, and the built-ins
 * below, which mean in GLSL what they mean here. A vector expression is not
 * scalar and throws when evaluated.
 */

const BUILT_INS = `
  const abs = Math.abs;
  const max = Math.max;
  const min = Math.min;
  const pow = Math.pow;
  const sqrt = Math.sqrt;
  const exp2 = x => 2 ** x;
  const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
  const mix = (a, b, t) => a * (1 - t) + b * t;
  const step = (edge, x) => (x < edge ? 0 : 1);
  const smoothstep = (lo, hi, x) => { const t = clamp((x - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t); };
`;

/** GLSL scalar statements as JavaScript: `float` locals become `let`. */
const asJavaScript = glsl => glsl.replaceAll(/\/\/.*$/gm, '').replaceAll(/\bfloat\s+/g, 'let ');

/**
 * The `float` function `name(float a, …)` of `source`, as a JavaScript
 * function of its parameters, then of `uniforms` (by name) the body reads.
 *
 * @param {string} source
 * @param {string} name
 * @param {string[]} [uniforms]
 * @returns {(...values: number[]) => number}
 */
export function glslFloatFunction(source, name, uniforms = []) {
  const match = source.match(new RegExp(`float ${name}\\(([^)]*)\\) \\{([\\s\\S]*?)\\n\\}`));
  if (match === null) throw new Error(`The shader defines no float ${name}().`);
  const parameters = match[1].split(',').map(parameter => parameter.trim().split(/\s+/).at(-1)).filter(Boolean);
  // eslint-disable-next-line no-new-func
  return new Function(...parameters, ...uniforms, `${BUILT_INS}\n${asJavaScript(match[2])}`);
}

/**
 * The value of the first `float name = …;` of `source`, with `values` (by
 * name) for what it reads.
 *
 * @param {string} source
 * @param {string} name
 * @param {Record<string, number>} values
 * @returns {number}
 */
export function glslFloatDeclaration(source, name, values) {
  const match = source.match(new RegExp(`float ${name} = ([^;]+);`));
  if (match === null) throw new Error(`The shader declares no float ${name}.`);
  // eslint-disable-next-line no-new-func
  return new Function(...Object.keys(values), `${BUILT_INS}\nreturn (${asJavaScript(match[1])});`)(...Object.values(values));
}

/** A 32-bit integer of GLSL (`int`), from a `BigInt`: its arithmetic wraps as the shader's does. */
const INT_BUILT_INS = `
  const int32 = value => BigInt.asIntN(32, value);
  const ivec = (...values) => values.map(value => Number(int32(value)));
  const ivec2 = ivec;
  const ivec3 = ivec;
  const ivec4 = ivec;
`;

/**
 * The integer function `name(int a, ivec2 b, …)` of `source` (returning an
 * `int` or an `ivecN`), as a JavaScript function of its parameters: an `int`
 * a number, an `ivecN` an object of its components (`{x, y}`); it returns a
 * number, or an array of the vector's components. The body is run on 32-bit
 * integers, as the shader runs it: its values are `BigInt`s, so `/`
 * truncates, `>>` keeps the sign, and each `int` local wraps to 32 bits.
 *
 * @param {string} source
 * @param {string} name
 * @returns {(...values: Array<number|Record<string, number>>) => number|number[]}
 */
export function glslIntFunction(source, name) {
  const match = source.match(new RegExp(`(?:int|ivec[234]) ${name}\\(([^)]*)\\) \\{([\\s\\S]*?)\\n\\}`));
  if (match === null) throw new Error(`The shader defines no integer ${name}().`);
  const parameters = match[1].split(',').map(parameter => parameter.trim().split(/\s+/)).filter(words => words.length === 2);
  const body = match[2].replaceAll(/\/\/.*$/gm, '')
    .replaceAll(/(?<![\w.])(\d+)(?![\w.])/g, '$1n')
    .replaceAll(/\bint\s+(\w+)\s*=\s*([^;]+);/g, 'let $1 = int32($2);');
  // eslint-disable-next-line no-new-func
  const run = new Function(...parameters.map(([, parameter]) => parameter), `${INT_BUILT_INS}\n${body}`);
  const asInt = (value, type) => (type === 'int'
    ? BigInt(value)
    : Object.fromEntries(Object.entries(value).map(([component, each]) => [component, BigInt(each)])));
  return (...values) => {
    const result = run(...values.map((value, at) => asInt(value, parameters[at][0])));
    return typeof result === 'bigint' ? Number(result) : result;
  };
}
