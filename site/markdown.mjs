// Turns one Markdown document of docs/ into the parts of a page. Pure: text in, HTML out.
// It reuses the to-do's renderer, which allows only http(s) links and no images or anchors, so links and
// images are resolved to absolute addresses before rendering and shortened again after it.
import { posix } from 'node:path';
import { renderMarkdown } from '../todo/page/markdown.js';
import { OUTPUTS, REPO_URL, SITE_URL } from './pages.mjs';

const IMAGE = 'https://image.invalid/';
const FIGURE = 'FIGURE-';
// The to-do's renderer has no *emphasis*, so its two ends travel through it as private-use characters.
const EM = '\uE000', EM_END = '\uE001';
const htmlOf = new Map(OUTPUTS.map(output => [output.source, output.file]));

// The id GitHub gives a heading, so one #anchor works there and here.
export const slug = text => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

// Where a link in docs/<source> leads: a page of this site, or the file on GitHub.
function resolveLink(href, source) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return href;
  const [path, anchor] = href.split('#');
  const hash = anchor === undefined ? '' : `#${anchor}`;
  if (!path) return `${SITE_URL}${htmlOf.get(source)}${hash}`;
  const target = posix.normalize(posix.join('docs', posix.dirname(source), path));
  const page = target.startsWith('docs/') && htmlOf.get(target.slice(5));
  if (page) return `${SITE_URL}${page}${hash}`;
  return `${REPO_URL}/${target.endsWith('/') ? 'tree' : 'blob'}/main/${target}${hash}`;
}

// Changes text outside code only: `inline code` and fenced blocks stay as written.
const outsideCode = (text, change) => text.split(/(^```[\s\S]*?^```$|`[^`\n]+`)/m)
  .map((part, i) => i % 2 ? part : change(part)).join('');

const markEmphasis = text => outsideCode(text, part =>
  part.replace(/(?<![\\*])\*(?![\s*])([^*\n]*[^\s*\\])\*(?!\*)/g, `${EM}$1${EM_END}`));

function resolveLinks(text, source) {
  return outsideCode(text, part => part
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `[${alt}](${IMAGE}${src})`)
    .replace(/(\]\()([^)\s]+)\)/g, (_, open, href) => `${open}${href.startsWith(IMAGE) ? href : resolveLink(href, source)})`));
}

// A link inside the site becomes relative to the page, so the site also works from another address.
function shorten(html, file) {
  const from = posix.dirname(file);
  return html
    .replace(new RegExp(`<a href="${IMAGE}([^"]+)"[^>]*>([^<]*)</a>`, 'g'),
      (_, src, alt) => `<img src="${posix.relative(from, src)}" alt="${alt}" width="1600" height="1000" loading="lazy" decoding="async">`)
    .replace(new RegExp(`<a href="${SITE_URL}([^"]*)"[^>]*>`, 'g'), (_, rest) => {
      const cut = rest.search(/[?#]|$/), path = rest.slice(0, cut), tail = rest.slice(cut);
      if (path && path === file) return `<a href="${tail}">`;
      return `<a href="${path ? posix.relative(from, path) : `${posix.relative(from, '.') || '.'}/`}${tail}">`;
    });
}

// A phone shows each row as a block, so every cell carries its column name.
// GitHub writes "|" inside table code as "\|"; the reader sees the plain character.
function labelCells(table) {
  const columns = [...table.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(([, name]) => name.replace(/<[^>]+>/g, '').replace(/"/g, '&quot;'));
  return table.replace(/\\\|/g, '|').replace(/<tr>[\s\S]*?<\/tr>/g, row => {
    let column = 0;
    return row.replace(/<td/g, () => { const name = columns[column++]; return `<td data-label="${name}"`; });
  });
}

// { title, lead, body, headings } of a document. figures: diagram HTML by name, for its mermaid blocks in order.
export function renderDocument({ text, source, file, figures = [] }) {
  const languages = [];
  let diagram = 0;
  const prepared = text.replace(/\r\n/g, '\n').replace(/^```(\w*)\n([\s\S]*?)^```$/gm, (block, language) => {
    if (language === 'mermaid') return `${FIGURE}${diagram++}`;
    languages.push(language || 'text');
    return block;
  });
  let html = renderMarkdown(markEmphasis(resolveLinks(prepared, source)))
    .replaceAll(EM, '<em>').replaceAll(EM_END, '</em>');
  const [, title] = html.match(/^<h1>([\s\S]*?)<\/h1>\n/) ?? [];
  if (!title) throw new Error(`${source}: a page starts with one "# title"`);
  html = html.replace(/^<h1>[\s\S]*?<\/h1>\n/, '');

  const headings = [], used = new Map();
  html = html.replace(/<h([23])>([\s\S]*?)<\/h\1>/g, (_, level, inner) => {
    const name = inner.replace(/<[^>]+>/g, ''), base = slug(name.replace(/&[a-z#0-9]+;/g, ''));
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    const id = count ? `${base}-${count}` : base;
    headings.push({ level: Number(level), id, name });
    return `<h${level} id="${id}"><a class="anchor" href="#${id}">${inner}</a></h${level}>`;
  });

  let block = 0;
  html = html.replace(/<pre><code>/g, () => `<pre data-lang="${languages[block++]}" tabindex="0"><code>`)
    .replace(/<table>[\s\S]*?<\/table>/g, labelCells)
    .replace(/<div class="table-scroll">/g, '<div class="table-scroll" tabindex="0">')
    .replace(new RegExp(`<p>${FIGURE}(\\d+)</p>`, 'g'), (_, i) => {
      if (!figures[i]) throw new Error(`${source}: no figure for its diagram ${Number(i) + 1}`);
      return figures[i];
    });
  html = shorten(html, file);

  const lead = html.match(/^<p>([\s\S]*?)<\/p>\n/);
  return { title, lead: lead?.[1] ?? '', body: lead ? html.slice(lead[0].length) : html, headings };
}
