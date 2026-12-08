import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const html = readFileSync(input, 'utf8');
const css = read('layout.css');
const layout = read('layout.js');
assert.equal(html.split('</head>').length, 2, 'Expected one HTML head');
assert.equal(html.split('</body>').length, 2, 'Expected one HTML body');
const anchors = [...layout.matchAll(/\bget\('([\w-]+)'\)/g)].map(([, id]) => id);
for (const id of new Set(anchors)) {
  assert.equal(html.split(`id="${id}"`).length, 2, `Expected one #${id} in generated upstream UI`);
}
assert.doesNotMatch(css, /<\/style/i);
assert.doesNotMatch(layout, /<\/script/i);
writeFileSync(output, html
  .replace('</head>', () => `<style data-bridge-overlay>\n${css}</style>\n</head>`)
  .replace('</body>', () => `<script data-bridge-overlay>\n${layout}</script>\n</body>`));
