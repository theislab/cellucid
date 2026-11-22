/** The tool names a text of instructions refers to: each name written in backticks. */
export function toolNamesIn(text) {
  return [...text.matchAll(/`([a-z][a-z0-9_]*)`/g)].map(match => match[1]);
}
