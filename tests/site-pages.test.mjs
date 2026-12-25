// The site as files: pages match their Markdown, links lead somewhere, both languages are complete,
// and the reference and troubleshooting pages agree with the script.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { KO, KO_ARIA } from '../docs/copy-ko.mjs';
import { SCREENS } from '../docs/showcase.mjs';
import { stale } from '../site/build.mjs';
import { renderDocument, slug } from '../site/markdown.mjs';
import { OUTPUTS, PAGES, REPO_URL, SITE_URL } from '../site/pages.mjs';

const kit = join(dirname(fileURLToPath(import.meta.url)), '..'), docs = join(kit, 'docs');
const read = (...path) => readFileSync(join(kit, ...path), 'utf8').replace(/\r\n/g, '\n');
const files = ['index.html', '404.html', ...OUTPUTS.map(output => output.file)];
const page = Object.fromEntries(files.map(file => [file, read('docs', file)]));
const ids = html => new Set([...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]));
const isFile = path => existsSync(path) && statSync(path).isFile();

test('the committed pages match their Markdown', () => {
  assert.deepEqual(stale(), [], 'run node site/build.mjs');
});

test('every document in docs/ is on the site', () => {
  const found = [...readdirSync(docs), ...readdirSync(join(docs, 'adr')).map(name => `adr/${name}`)].filter(name => name.endsWith('.md'));
  assert.deepEqual(found.sort(), OUTPUTS.map(output => output.source).sort());
});

test('every link, image, script and anchor inside the site exists', () => {
  const broken = [];
  const korean = Object.values(KO).flat().filter(Array.isArray).map(([, attributes]) => attributes?.href).filter(Boolean);
  for (const file of files) {
    const refs = [...page[file].matchAll(/ (?:href|src|data-ko-href)="([^"]*)"/g)].map(match => match[1]);
    for (const ref of file === 'index.html' ? [...refs, ...korean] : refs) {
      const local = ref.startsWith(SITE_URL) ? ref.slice(SITE_URL.length) : ref.startsWith('/sdlc-kit/') ? ref.slice(10)
        : /^[a-z]+:/.test(ref) ? null : posix.join(posix.dirname(file), /^[?#]/.test(ref) || !ref ? posix.basename(file) + ref : ref);
      if (local === null) continue;
      const [path, anchor] = local.replace(/\?[^#]*/, '').split('#');
      const target = !path || path === './' || path === '.' ? 'index.html' : path.replace(/^\.\//, '');
      if (!isFile(join(docs, target))) broken.push(`${file}: ${ref}`);
      else if (anchor && page[target] && !ids(page[target]).has(decodeURIComponent(anchor))) broken.push(`${file}: ${ref}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('every link to a file of the kit on GitHub exists', () => {
  const broken = [];
  for (const file of files) for (const [, path] of page[file].matchAll(new RegExp(`href="${REPO_URL}/(?:blob|tree|edit)/main/([^"#]*)`, 'g')))
    if (!existsSync(join(kit, path))) broken.push(`${file}: ${path}`);
  assert.deepEqual(broken, []);
});

test('the front page has Korean words for every key, and no leftovers', () => {
  const keys = name => [...new Set([...page['index.html'].matchAll(new RegExp(` ${name}="([^"]+)"`, 'g'))].map(match => match[1]))].sort();
  assert.deepEqual(Object.keys(KO).sort(), keys('data-i18n'));
  assert.deepEqual(Object.keys(KO_ARIA).sort(), keys('data-i18n-aria'));
});

test('translated pages have the same sections as the English ones', () => {
  const shape = source => [...read('docs', source).replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^(#{1,3}) /gm)].map(match => match[1].length);
  for (const { id } of PAGES.filter(item => item.ko)) assert.deepEqual(shape(`${id}.ko.md`), shape(`${id}.md`), id);
});

// A reader copies a block as it is. "cd /path/to/your-project" fails, and init then prepared the folder they were in.
test('no command on the site needs editing before it is pasted', () => {
  const blocks = ['index.html', 'guide.html', 'guide.ko.html'].flatMap(file => [...page[file].matchAll(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code>/g)].map(match => match[1]));
  assert.ok(blocks.length > 20);
  assert.deepEqual(blocks.filter(block => /path\/to|your-project/.test(block)), []);
});

test('init says which folder it prepared', { skip: process.platform === 'win32' && 'runs bash' }, t => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'sdlc-init-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.ok(execFileSync('bash', [join(kit, 'sdlc.sh'), 'init'], { cwd, encoding: 'utf8' }).includes(`Initialized .sdlc/ in ${cwd}.`));
});

test('the front page says that the AI approves a plan without a risk flag, as sdlc.sh does', () => {
  const template = read('templates', 'config.md').match(/^human_gates: (.*)$/m)[1];
  assert.equal(template, 'intent', 'the front page describes this default');
  assert.match(page['index.html'], /data-i18n="asks-lede">[^<]*the AI approves the plan itself/);
  assert.match(KO['asks-lede'].flat().join(''), /AI가 이유를 적고 승인합니다/);
});

// phases/1-intent.md asks for approval only after the risks were shown, so the picture of an approval must not skip them.
test('the approval picture and its words show the risks', () => {
  for (const [language, word] of [['en', /risks/], ['ko', /위험/]]) for (const words of SCREENS.decisions[language]) assert.match(words, word);
  for (const words of SCREENS.decisions.en) assert.ok(page['index.html'].includes(words), 'the page before the script runs says the same');
  // The risks are at the bottom of each picture: a frame with another shape would cut them off.
  const css = read('docs', 'home.css');
  for (const name of ['decisions-en', 'decisions-ko', 'decisions-phone-en', 'decisions-phone-ko']) {
    const file = readFileSync(join(docs, 'assets', `workspace-${name}.webp`));
    assert.equal(file.toString('latin1', 12, 16), 'VP8 ', name);
    const size = `${file.readUInt16LE(26) & 0x3fff} / ${file.readUInt16LE(28) & 0x3fff}`;
    assert.ok(css.includes(`.app-stage[data-screen="decisions"] img { ${name.includes('phone') ? 'width: 100%; ' : ''}aspect-ratio: ${size}; }`), `${name}: ${size}`);
  }
});

test('no page asks another server for anything', () => {
  for (const file of files) {
    assert.match(page[file], /default-src 'self'/, file);
    assert.doesNotMatch(page[file], /<(?:script|img|iframe)[^>]+(?:src)="https?:|<link rel="(?:stylesheet|preload|icon|preconnect)"[^>]+https?:/, file);
  }
});

// `config.md` keys and commands come from the script and its template, so a new one needs its line here.
test('the reference covers every command and setting', { skip: process.platform === 'win32' && 'runs bash' }, () => {
  const help = execFileSync('bash', [join(kit, 'sdlc.sh'), 'help'], { encoding: 'utf8' });
  const commands = [...new Set([...help.matchAll(/(?:sdlc\.sh|\|) ([a-z]+(?:-[a-z]+)*)(?= [[a-z]| \|)/g)].map(match => match[1]))];
  assert.ok(commands.length >= 12, `found ${commands}`);
  const settings = [...read('templates', 'config.md').matchAll(/^(?:# ?)?([a-z_]+):/gm)].map(match => match[1]);
  for (const source of ['reference.md', 'reference.ko.md']) {
    const text = read('docs', source);
    assert.deepEqual(commands.filter(name => !text.includes(`sdlc.sh ${name}`)), [], source);
    assert.deepEqual(settings.filter(name => !text.includes(`\`${name}\``)), [], source);
  }
});

test('troubleshooting quotes messages the script really prints', () => {
  const script = ['sdlc.sh', 'lib/store.sh', 'lib/ladder.sh'].map(file => read(...file.split('/'))).join('\n');
  const quoted = ['no .sdlc/config.md found', 'that note answers a blocking question', 'changed after approval', 'risk flags need --human approval',
    'has no must scenario', 'review PASS required for current build entry', 'review.md has no new round', 'HEAD differs from Commit',
    'dirty tree in', 'missing or empty log', 'evidence.md is missing', 'stopped for the human', 'is locked by another sdlc.sh run', 'legacy v0 feature'];
  for (const message of quoted) {
    assert.ok(script.includes(message), `not in the script: ${message}`);
    for (const source of ['troubleshooting.md', 'troubleshooting.ko.md']) assert.ok(read('docs', source).includes(message), `${source}: ${message}`);
  }
});

// The to-do's renderer knows less Markdown than GitHub, so what it skips would reach the reader as symbols.
test('no page shows leftover Markdown symbols outside code', () => {
  const left = [];
  for (const file of files) {
    const text = page[file].replace(/<!--[\s\S]*?-->|<(pre|code|script|style)\b[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '');
    for (const [found] of text.matchAll(/.{0,30}[*`\uE000\uE001].{0,30}/g)) left.push(`${file}: ${found}`);
  }
  assert.deepEqual(left, []);
});

test('Markdown becomes a page: links, anchors, code and text that looks like markup', () => {
  const text = `# Title <b>

First [page](guide.md#install-it) and [file](../sdlc.sh) and \`[not a link](x.md)\`.

Read *At a glance* and *위험*를, **bold**, 2 * 3 * 4, \\*plain\\* and \`tests/*.a, *.b\`.

## Same name

## Same name

| A | B |
|---|---|
| \`x\\|y\` | <script>alert(1)</script> |

\`\`\`bash
echo "[kept](guide.md)" # <i>
\`\`\`
`;
  const { title, lead, body, headings } = renderDocument({ text, source: 'reference.md', file: 'reference.html' });
  assert.equal(title, 'Title &lt;b&gt;');
  assert.match(lead, /<a href="guide\.html#install-it">page<\/a>/);
  assert.match(lead, new RegExp(`<a href="${REPO_URL}/blob/main/sdlc\\.sh"`));
  assert.match(lead, /<code>\[not a link\]\(x\.md\)<\/code>/);
  assert.deepEqual(headings.map(heading => heading.id), ['same-name', 'same-name-1']);
  assert.match(body, /<code>x\|y<\/code>/);
  assert.match(body, /Read <em>At a glance<\/em> and <em>위험<\/em>를, <strong>bold<\/strong>, 2 \* 3 \* 4, \*plain\* and <code>tests\/\*\.a, \*\.b<\/code>/);
  assert.doesNotMatch(body, /<script|<i>/);
  assert.match(body, /<pre data-lang="bash"[^>]*><code>echo &quot;\[kept\]\(guide\.md\)&quot;/);
  assert.equal(slug('Settings in config.md'), 'settings-in-configmd');
});
