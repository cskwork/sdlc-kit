#!/usr/bin/env node
// Builds the documentation pages of the site from the Markdown in docs/. No dependencies.
//   node site/build.mjs           writes docs/<page>.html
//   node site/build.mjs --check   writes nothing; exits 1 and names the pages that are out of date
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { renderDocument } from './markdown.mjs';
import { OUTPUTS } from './pages.mjs';
import { renderPage } from './template.mjs';

const site = dirname(fileURLToPath(import.meta.url)), docs = join(site, '..', 'docs');
// Diagrams drawn by hand for the mermaid blocks of a document, in order.
const FIGURES = { 'architecture.md': ['architecture-flow.html'] };

export function build() {
  return OUTPUTS.map(output => {
    const text = readFileSync(join(docs, output.source), 'utf8');
    const figures = (FIGURES[output.source] ?? []).map(name => readFileSync(join(site, name), 'utf8').trim());
    return { ...output, html: renderPage(output, renderDocument({ text, source: output.source, file: output.file, figures })) };
  });
}
const current = file => { try { return readFileSync(join(docs, file), 'utf8').replace(/\r\n/g, '\n'); } catch { return null; } };
export const stale = () => build().filter(page => page.html !== current(page.file)).map(page => page.file);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--check')) {
    const files = stale();
    if (files.length) { console.error(`Out of date: ${files.join(', ')}. Run node site/build.mjs`); process.exit(1); }
    console.log(`${OUTPUTS.length} pages are up to date`);
  } else {
    for (const page of build()) writeFileSync(join(docs, page.file), page.html);
    console.log(`Built ${OUTPUTS.length} pages in docs/`);
  }
}
