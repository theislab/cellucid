#!/usr/bin/env node
/**
 * Write the method reference page of Compute from the method registry
 * (`assets/js/app/compute/methods/`): every method with its options and
 * their defaults, what it reads and what is computed first when that is
 * missing, the keys it writes, the numbers it answers, the scanpy line that
 * asks for the same, where its results differ from scanpy's, and what to
 * cite.
 *
 *   node scripts/generate-compute-reference.mjs           # write it
 *   node scripts/generate-compute-reference.mjs --check   # exit 1 when it is stale or missing
 *   node scripts/generate-compute-reference.mjs --out <file>
 *
 * The page lives in the shared docs site (`cellucid-python/docs`, found
 * through CELLUCID_PYTHON_DOCS, else the sibling checkout):
 * `user_guide/web_app/h_analysis/15_compute_method_reference.md`.
 * `tests/compute-methods-contract.test.mjs` fails while it differs from what
 * this writes, so a method or an option added cannot leave the docs behind.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { pythonDocsRoot } from './shared-files.mjs';
import { toolNameOf } from '../assets/js/app/actions/catalog.js';
import { METHODS, METHOD_FAMILIES, methodOf, requiresSentence } from '../assets/js/app/compute/methods/index.js';
import { ADVANCED_GROUP, INPUT_KIND_WORDS, SHARED_OPTIONS, keysOf } from '../assets/js/app/compute/methods/define-method.js';
import { LANDINGS, OUTSIDE_RULES, STRUCTURES, STRUCTURE_ENCODINGS } from '../assets/js/app/compute/structures.js';
import { upperFirst } from '../assets/js/utils/text-case.js';

/** Where the page is, inside the docs tree. */
export const COMPUTE_REFERENCE_PAGE = path.join('user_guide', 'web_app', 'h_analysis', '15_compute_method_reference.md');

/** The page's path for `env`. */
export function computeReferencePath(env = process.env) {
  return path.join(pythonDocsRoot(env), COMPUTE_REFERENCE_PAGE);
}

/** The target a method's section of the page is found under. */
export const referenceTarget = id => `compute-reference-${id}`;

/** Text safe in a Markdown table cell (and in MyST): no pipes, no tags, one line. */
function cell(text) {
  return String(text).replaceAll('|', '\\|').replaceAll('<', '&lt;').replaceAll('\n', ' ');
}

function code(text) {
  // A backtick inside inline code would end it: use a longer fence.
  const value = String(text);
  return value.includes('`') ? `\`\` ${value} \`\`` : `\`${value}\``;
}

/** The values an option takes, in words. */
function valuesWords(entry) {
  const orNothing = entry.nullable === true ? ', or nothing' : '';
  switch (entry.kind) {
    case 'number': {
      if (entry.values !== undefined) return `${entry.values.join(' or ')}${orNothing}`;
      const bounds = [
        entry.min === undefined ? null : `at least ${entry.min}`,
        entry.above === undefined ? null : `more than ${entry.above}`,
        entry.max === undefined ? null : `at most ${entry.max}`,
      ].filter(bound => bound !== null);
      return `A ${entry.integer === true ? 'whole number' : 'number'}${bounds.length === 0 ? '' : `, ${bounds.join(', ')}`}${orNothing}`;
    }
    case 'boolean': return 'On or off';
    case 'text': return `Text${orNothing}`;
    case 'select': return entry.choices.map(choice => `${code(choice.value)} (${choice.label})`).join(', ');
    case 'cells': return `${code('"all"')}, ${code('"visible"')}, ${code('"page:<page name>"')}, or ${code('{field, categories}')}`;
    case 'latent': return 'An `obsm` key, or nothing';
    case 'graph': return 'An `obsp` key, or nothing';
    default: throw new Error(`The method reference has no words for the values of an option of kind ${entry.kind}; add them to scripts/generate-compute-reference.mjs`);
  }
}

function optionRows(method, entries) {
  return entries.map(entry => `| ${code(entry.key)} | ${cell(entry.label)} | ${cell(method.options.describeDefault(entry.key))} | ${valuesWords(entry)} | ${entry.group === ADVANCED_GROUP.id ? 'More options' : 'Shown'} | ${cell(entry.help)} |`);
}

const OPTION_HEAD = ['| Option | In the form | Default | Values | Where | What it does |', '|---|---|---|---|---|---|'];

function methodSection(method) {
  const defaults = method.options.defaults();
  const keys = keysOf(method, defaults);
  const shared = new Set(SHARED_OPTIONS.map(option => option.key));
  const title = upperFirst(method.title);
  const needs = requiresSentence(method);
  const lines = [
    `(${referenceTarget(method.id)})=`,
    `### ${title}`,
    '',
    `${upperFirst(method.does)}. It stands for scanpy's ${code(`sc.${method.scanpy}`)}. As an action it is ${code(method.action)}: the agent tool ${code(toolNameOf(method.action))}, and the method of that name of a Python or R viewer.${needs === '' ? '' : ` ${needs}`}`,
    '',
    ...OPTION_HEAD,
    ...optionRows(method, method.options.entries.filter(entry => !shared.has(entry.key))),
    '',
    `It also takes the options every method has ({ref}\`compute-reference-shared\`).`,
    '',
    '**Reads**',
    '',
    ...method.inputs.map(input => {
      const named = input.option === null
        ? `the one the ${INPUT_KIND_WORDS[method.inputs.find(other => other.role === input.from).kind]} was made from`
        : `named by ${code(input.option)}`;
      const made = input.makes === null ? '' : `; when the dataset has none, ${methodOf(input.makes.method).title} are computed first (its ${code(input.makes.output)}), with the same ${input.makes.pass.map(code).join(', ')}`;
      return `- ${upperFirst(INPUT_KIND_WORDS[input.kind])}${input.slot === null ? '' : ` (${code(input.slot)})`}: ${named}${made}.`;
    }),
    '',
    '**Writes**',
    '',
    `With no name given: ${method.writes}.`,
    '',
    '| Element | Key with no name given | Structure | Asked for |',
    '|---|---|---|---|',
    ...method.outputs.map(output => `| ${code(output.role)} | ${code(`${output.slot}['${keys[output.role]}']`)} | ${code(output.structure)} | ${output.final ? 'Yes' : 'No: later steps are computed from it'} |`),
    '',
    '**Answers**',
    '',
    '| Number | Meaning | Type |',
    '|---|---|---|',
    ...method.summary.map(entry => `| ${code(entry.key)} | ${cell(entry.label)}${entry.unit === null ? '' : ` (${cell(entry.unit)})`} | ${entry.type} |`),
    '',
    `**What a result records beside its options:** ${Object.values(method.recorded).map(label => cell(label).toLowerCase()).join(', ')}.`,
    '',
    '**The scanpy line** that asks for the same, with every option at its default:',
    '',
    '```python',
    method.code(defaults),
    '```',
    '',
    '**Where it differs from scanpy**',
    '',
    ...method.differsFromScanpy.map(sentence => `- ${sentence}`),
    '',
    '**Cite**',
    '',
    ...method.cite.map(entry => `- ${entry.text} [doi:${entry.doi}](https://doi.org/${entry.doi})`),
    '',
  ];
  return lines;
}

/** The page's text, as this checkout's registry makes it. */
export function renderComputeReference(methods = METHODS) {
  const families = METHOD_FAMILIES.filter(family => methods.some(method => method.family === family.id));
  const first = methods[0];
  const lines = [
    '# Compute: method reference',
    '',
    '<!-- Generated by scripts/generate-compute-reference.mjs in the cellucid repository from the method',
    '     registry (assets/js/app/compute/methods/). Do not edit: run that script.',
    '     tests/compute-methods-contract.test.mjs fails while this page differs from what it writes. -->',
    '',
    'This page answers: **"What exactly does each Compute method take, read, write and answer?"** It',
    'lists every method with its options and their defaults, the arrays it reads and what is computed',
    'first when one is missing, the keys it writes, the numbers its result answers, the scanpy line',
    'that asks for the same, where its results differ from scanpy\'s, and what to cite. What each',
    'method is for, and how to read its result, is {doc}`14_compute_methods`.',
    '',
    `Compute offers ${methods.length} methods. Each is one action (\`compute.<method>\`): the same thing whether a`,
    'person runs it from the Analysis panel, an agent calls its tool, or a Python or R viewer calls its',
    'method, and one step of the history either way ({doc}`../p_developer_docs/30_action_reference`).',
    '',
    '| Family | Method | scanpy | Action |',
    '|---|---|---|---|',
    ...families.flatMap(family => methods.filter(method => method.family === family.id)
      .map(method => `| ${cell(family.title)} | {ref}\`${upperFirst(method.title)} <${referenceTarget(method.id)}>\` | ${code(`sc.${method.scanpy}`)} | ${code(method.action)} |`)),
    '',
    '(compute-reference-shared)=',
    '## Options every method has',
    '',
    ...OPTION_HEAD,
    ...optionRows(first, first.options.entries.filter(entry => SHARED_OPTIONS.some(option => option.key === entry.key))),
    '',
    '(compute-reference-structures)=',
    '## What a method writes',
    '',
    'An element a method writes is of one of these structures. A result holds a value for each cell',
    'it was computed on; the last column says what the other cells of the file hold where the result',
    'is written onto it (a saved AnnData, an object in Python or R).',
    '',
    '| Structure | In | Stored as | Once computed | A cell it was not computed on |',
    '|---|---|---|---|---|',
    ...Object.entries(STRUCTURES).map(([id, structure]) => `| ${code(id)} | ${code(structure.slot)} | ${cell(STRUCTURE_ENCODINGS[structure.encoding])} | ${structure.lands === null ? 'Nothing shown changes.' : cell(LANDINGS[structure.lands])} | ${structure.outside === null ? 'It holds no value a cell.' : cell(OUTSIDE_RULES[structure.outside])} |`),
    '',
  ];
  for (const family of families) {
    lines.push(`## ${family.title}`, '');
    for (const method of methods.filter(entry => entry.family === family.id)) lines.push(...methodSection(method));
  }
  while (lines.at(-1) === '') lines.pop();
  const text = `${lines.join('\n')}\n`;
  // A sentence or a line missing a value prints "undefined": the page is not written so.
  const broken = text.split('\n').filter(line => /\bundefined\b|\bNaN\b(?! )|\[object Object\]/.test(line) && !/row of NaN|rows of NaN/.test(line));
  if (broken.length > 0) throw new Error(`The method reference would print a missing value:\n${broken.slice(0, 10).join('\n')}`);
  return text;
}

async function main(argv) {
  const check = argv.includes('--check');
  const outIndex = argv.indexOf('--out');
  const target = outIndex >= 0 ? path.resolve(argv[outIndex + 1] ?? '') : computeReferencePath();
  const text = renderComputeReference();
  if (check) {
    const current = await readFile(target, 'utf8').catch(() => null);
    if (current !== text) {
      console.error(`${target} is ${current === null ? 'missing' : 'stale'}: run node scripts/generate-compute-reference.mjs`);
      process.exitCode = 1;
      return;
    }
    console.log(`${target} is current.`);
    return;
  }
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, text);
  console.log(`Wrote ${target}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
