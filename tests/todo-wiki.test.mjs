// Project wiki (todo/wiki.mjs) tests: Markdown readers, the link graph, project discovery, scaffold/create/page/save/
// promote/search/config/reindex actions, path confinement, the ICM ask bundle and the CLI JSON round-trip.
// Everything runs offline in temp folders; no claude/codex CLI is spawned.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CORE_LINES_MAX, LOAD_TOKENS, SCHEDULES, WRITE_MAX, askBundle, buildIndex, buildWikiGraph, isAllowedSyncWrite, isWikiSyncDue, loadState,
  pageFacts, pageLinks, parseFrontmatter, wikiAction, wikiBusy, wikiDir, wikiOverview, wikiStateFile,
} from '../todo/wiki.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, '..', 'todo', 'wiki.mjs');
const posixOnly = { skip: process.platform === 'win32' && 'symlinks and POSIX modes' };
const sha = text => createHash('sha256').update(text).digest('hex');
const today = () => new Date().toISOString().slice(0, 10);
const WEIGHTS = { dangling: 6, stubs: 3, noBasis: 3, oversized: 4, noCurrentPicture: 2, orphans: 2, stale: 1, budgetWarnings: 8, unreachable: 4 };

const scratch = t => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sdlc-wiki-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const put = (dir, rel, text) => { const full = join(dir, ...rel.split('/')); mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, text); return full; };
const read = (dir, rel) => readFileSync(join(dir, ...rel.split('/')), 'utf8');

// A board (todo.md) with one open item on acme-app, an empty kit (no sdlc.sh: the built-in index), and act() for actions.
function setup(t, { config = '' } = {}) {
  const root = scratch(t);
  const file = join(root, 'board', 'todo.md');
  const proj = join(root, 'acme-app');
  const kit = join(root, 'kit');
  mkdirSync(proj, { recursive: true });
  mkdirSync(kit, { recursive: true });
  if (config) put(proj, '.sdlc/config.md', config);
  put(root, 'board/todo.md', `# To-do\n\n## Open\n- [ ] PROJ-123 wire billing\n  - project: ${proj}\n\n## Done\n- [x] ~~PROJ-100 old~~\n  - project: ${join(root, 'done-app')}\n`);
  mkdirSync(join(root, 'done-app'));
  const act = (op, req = {}) => wikiAction(file, { op, project: proj, ...req }, { kit });
  const mem = join(proj, '.sdlc', 'memory');
  return { root, file, proj, kit, mem, act };
}
const ok = out => { assert.equal(out.status, undefined, `unexpected failure: ${JSON.stringify(out)}`); return out; };

// ---------- Markdown readers ----------
test('parseFrontmatter reads scalars, quoted values, inline and dash lists, and skips comments and nesting', () => {
  const md = '﻿---\ntitle: "Billing: API"\nsummary: \'it\'\'s fine\'\nlayer: 3 # a comment\n# whole-line comment\ntags: [billing, "api", ]\nconsumes:\n  - objects/a.md\n  - \'objects/b.md\'\nnested:\n  key: value\nempty:\n---\n# Body\n';
  const { data, body, raw } = parseFrontmatter(md);
  assert.equal(data.title, 'Billing: API');
  assert.equal(data.summary, "it's fine");
  assert.equal(data.layer, '3');
  assert.deepEqual(data.tags, ['billing', 'api']);
  assert.deepEqual(data.consumes, ['objects/a.md', 'objects/b.md']);
  assert.equal(data.nested, '');
  assert.equal(data.key, undefined, 'a nested map key is not lifted to the top');
  assert.equal(data.empty, '');
  assert.equal(body, '# Body\n');
  assert.ok(raw.startsWith('---\n'));

  assert.deepEqual(parseFrontmatter('# No front matter\n'), { data: {}, body: '# No front matter\n', raw: '' });
  assert.deepEqual(parseFrontmatter('---\nа: 1\nok: yes\n...\nrest').data, { ok: 'yes' }, '... ends the block; a non-ASCII key is skipped');
  assert.deepEqual(parseFrontmatter(null).data, {});
});

test('pageFacts counts basis tags, keeps the last verified sha and spots MOVED TO and ## Current picture', () => {
  const md = [
    '---', 'title: X', '---',
    '# Billing service',
    '**Summary:** charges cards ',
    '- rule one [verified: src/pay.js @ ABCDEF1 | as-of: 2026-11-01] and [verified: src/b.js @ 1234567890]',
    '- from a ticket [source: PROJ-123]',
    '- a guess [unconfirmed] and another [UNCONFIRMED]',
    '<!-- [verified: hidden.js @ fffffff] not counted -->',
    '## Current picture',
  ].join('\n');
  const facts = pageFacts(md);
  assert.equal(facts.summary, 'charges cards');
  assert.equal(facts.heading, 'Billing service');
  assert.equal(facts.verified, 2);
  assert.equal(facts.lastSha, '1234567');
  assert.equal(facts.source, 1);
  assert.equal(facts.unconfirmed, 2);
  assert.equal(facts.picture, true);
  assert.equal(facts.moved, false);

  const stub = pageFacts('# Old card\nMOVED TO objects/new.md\n');
  assert.equal(stub.moved, true);
  assert.equal(stub.summary, 'Old card', 'with no Summary: line the first heading is the summary');
  assert.equal(stub.verified + stub.source + stub.unconfirmed, 0);
});

test('pageLinks keeps relative Markdown and <angle> targets and drops anchors, URLs and comments', () => {
  const md = [
    'See [a](objects/a.md), [b c](<objects/b c.md>) and [sec](processes/p.md#inputs).',
    '[titled](notes/n.md "a title") [web](https://example.com/x.md) [mail](mailto:x@example.com) [self](#top)',
    '<!-- [hidden](hidden.md) -->',
    '[space](objects/with%20space.md)',
  ].join('\n');
  assert.deepEqual(pageLinks(md).map(l => [l.label, l.raw]), [
    ['a', 'objects/a.md'], ['b c', 'objects/b c.md'], ['sec', 'processes/p.md'], ['titled', 'notes/n.md'], ['space', 'objects/with%20space.md'],
  ]);
  assert.deepEqual(pageLinks('no links here'), []);
});

test('buildWikiGraph links Markdown, consumes: and produces:, with backlinks, dangling links and orphans', () => {
  const pages = [
    { path: 'INDEX.md', markdown: '# Index\n- [a](objects/a.md)\n' },
    { path: 'objects/a.md', markdown: '# A\n[p](../processes/p.md) [gone](nope.md) [me](a.md)\n' },
    { path: 'processes/p.md', markdown: '---\nconsumes: [objects/a.md]\nproduces:\n  - outputs/c.md\n---\n# P\n' },
    { path: 'notes/lonely.md', markdown: '# Lonely\n' },
  ];
  const g = buildWikiGraph(pages);
  const edges = g.edges.map(e => `${e.from}>${e.to}:${e.kind}`).sort();
  assert.deepEqual(edges, ['INDEX.md>objects/a.md:link', 'objects/a.md>processes/p.md:link', 'processes/p.md>objects/a.md:consumes']);
  assert.deepEqual(g.dangling.map(d => `${d.from}>${d.target}:${d.kind}`).sort(), ['objects/a.md>nope.md:link', 'processes/p.md>outputs/c.md:produces']);
  assert.deepEqual(g.inbound.get('objects/a.md').sort(), ['INDEX.md', 'processes/p.md']);
  assert.deepEqual(g.orphans.sort(), ['INDEX.md', 'notes/lonely.md']);
  const a = g.nodes.find(n => n.path === 'objects/a.md');
  assert.equal(a.inbound, 2);
  assert.equal(a.outbound, 1, 'a self link and a dangling link do not count as outbound');
  const consumes = g.outgoing.get('processes/p.md').find(e => e.kind === 'consumes');
  assert.equal(consumes.resolved, 'objects/a.md', 'consumes: falls back to the memory folder top');
  assert.equal(consumes.exists, true);
});

test('buildWikiGraph with memoryDir counts a file on disk as existing', t => {
  const mem = scratch(t);
  put(mem, 'objects/disk.md', '# Disk\n');
  const g = buildWikiGraph([{ path: 'INDEX.md', markdown: '[d](objects/disk.md) [x](objects/none.md)' }], mem);
  const out = g.outgoing.get('INDEX.md');
  assert.equal(out.find(e => e.raw === 'objects/disk.md').exists, true);
  assert.equal(out.find(e => e.raw === 'objects/none.md').exists, false);
});

// ---------- Projects ----------
test('projects come from open todo.md items and registration; add, both and remove', t => {
  const { root, file, proj, act } = setup(t);
  assert.equal(wikiDir(file), join(root, 'board', 'todo-wiki'));
  assert.equal(wikiStateFile(file), join(root, 'board', 'todo-wiki', 'state.json'));
  let ov = wikiOverview(file);
  assert.deepEqual(ov.projects.map(p => [p.name, p.source]), [['acme-app', 'todo']], 'done items are not projects');
  assert.equal(ov.busy, false);
  assert.equal(wikiBusy(file), false);
  assert.equal(ov.active.projectPath, proj);
  assert.equal(ov.active.hasWiki, false);

  const other = join(root, 'beta-svc');
  mkdirSync(other);
  ok(act('projects', { action: 'add', path: other }));
  ok(act('projects', { action: 'add', path: proj }));
  ov = wikiOverview(file);
  assert.deepEqual(ov.projects.map(p => [p.name, p.source]), [['acme-app', 'both'], ['beta-svc', 'registered']]);
  assert.deepEqual(loadState(file).config.registeredProjects, [other, proj]);

  // The dispatcher reads op as the action name, so the projects op alias only works beside action: 'projects'.
  ok(wikiAction(file, { action: 'projects', op: 'remove', project: proj, path: other }));
  assert.deepEqual(loadState(file).config.registeredProjects, [proj]);
  assert.deepEqual(wikiOverview(file).projects.map(p => p.name), ['acme-app']);

  const stateMode = statSync(wikiStateFile(file)).mode & 0o777;
  if (process.platform !== 'win32') assert.equal(stateMode, 0o600);
});

test('project registration refuses home, disk tops, relative and missing folders', t => {
  const { root, act } = setup(t);
  assert.equal(act('projects', { action: 'add', path: homedir() }).status, 403);
  assert.equal(act('projects', { action: 'add', path: '~' }).status, 403);
  assert.equal(act('projects', { action: 'add', path: dirname(homedir()) }).status, 403);
  assert.equal(act('projects', { action: 'add', path: '/' }).status, 403);
  assert.equal(act('projects', { action: 'add', path: 'relative/dir' }).status, 400);
  assert.equal(act('projects', { action: 'add', path: join(root, 'missing') }).status, 404);
  assert.equal(act('projects', { action: 'add', path: 'a\nb' }).status, 400);
});

test('an action on a project that is not on the board or registered is refused', t => {
  const { root, act } = setup(t);
  const stranger = join(root, 'stranger');
  mkdirSync(stranger);
  const out = act('scaffold', { project: stranger });
  assert.equal(out.status, 404);
  assert.match(out.error, /not on the board or registered/);
  assert.equal(existsSync(join(stranger, '.sdlc')), false);
  assert.equal(act('nope').status, 404);
  assert.equal(wikiAction(setup(t).file, null).status, 404);
});

test('.sdlc/config.md memory: names a custom memory folder', t => {
  const { proj, act } = setup(t, { config: '# Config\n\n`memory`: docs/wiki   # the wiki\n<!-- memory: ignored/in/comment -->\nmemory_core_kb: 3\n' });
  const out = ok(act('scaffold'));
  assert.equal(out.overview.active.memoryDir, join(proj, 'docs', 'wiki'));
  assert.equal(out.overview.active.budgets.coreKb, 3);
  assert.ok(existsSync(join(proj, 'docs', 'wiki', 'INDEX.md')));
  assert.equal(existsSync(join(proj, '.sdlc', 'memory')), false);
});

// ---------- Scaffold ----------
test('scaffold creates the ICM skeleton once and never overwrites a page', t => {
  const { mem, act } = setup(t);
  assert.equal(act('page', { path: 'INDEX.md' }).status, 404, 'no memory folder before scaffold');
  const first = ok(act('scaffold'));
  const skeleton = ['INDEX.md', 'CONTEXT.md', 'effects/CONTEXT.md', '_templates/object.md', '_templates/process.md', '_templates/lesson.md'];
  assert.deepEqual(first.created, skeleton);
  for (const rel of skeleton) assert.ok(existsSync(join(mem, rel)), rel);
  const index = read(mem, 'INDEX.md');
  assert.match(index, /^## Core$/m);
  assert.match(index, /- \[CONTEXT\.md\]\(<CONTEXT\.md>\)/, 'the index lists the pages');
  assert.match(read(mem, '.dream-log.md'), /wiki: scaffolded INDEX\.md, CONTEXT\.md/);
  const active = first.overview.active;
  assert.equal(active.hasWiki, true);
  assert.equal(active.contextFile, 'CONTEXT.md');
  assert.equal(active.effectsFile, 'effects/CONTEXT.md');
  assert.deepEqual(active.templates.map(x => `${x.id}:${x.source}`), ['object:project', 'process:project', 'lesson:project', 'concept:builtin', 'decision:builtin', 'note:builtin']);
  assert.equal(active.lint.passedWalkTest, true);
  assert.equal(active.lint.counts.dangling, 0);

  writeFileSync(join(mem, 'CONTEXT.md'), '# Hand edited\n');
  const indexBefore = read(mem, 'INDEX.md');
  const again = ok(act('scaffold'));
  assert.deepEqual(again.created, []);
  assert.equal(read(mem, 'CONTEXT.md'), '# Hand edited\n');
  assert.equal(read(mem, 'INDEX.md'), indexBefore);

  unlinkSync(join(mem, '_templates', 'lesson.md'));
  assert.deepEqual(ok(act('scaffold')).created, ['_templates/lesson.md']);
});

// ---------- Create ----------
test('create stamps each template with tags and summary, indexes it and refuses bad names and duplicates', t => {
  const { mem, act } = setup(t);
  ok(act('scaffold'));
  const kinds = { object: 'objects', process: 'processes', lesson: 'lessons', concept: 'concepts', decision: 'decisions', note: 'notes' };
  for (const [template, shelf] of Object.entries(kinds)) {
    const out = ok(act('create', { template, slug: `acme-${template}`, title: `Acme ${template}`, summary: `The ${template} card.`, tags: ['billing', ' api ', ''] }));
    const rel = `${shelf}/acme-${template}.md`;
    assert.equal(out.path, rel);
    assert.equal(out.page.path, rel);
    const text = read(mem, rel);
    const { data, body } = parseFrontmatter(text);
    assert.equal(data.type, template);
    assert.equal(data.title, `Acme ${template}`);
    assert.equal(data.status, 'draft');
    assert.equal(data.universe, 'live');
    assert.equal(data.updated, today());
    assert.equal(data.layer, template === 'note' ? '4' : '3');
    assert.deepEqual(data.tags, ['billing', 'api']);
    assert.match(body, new RegExp(`^# Acme ${template}$`, 'm'));
    assert.match(body, new RegExp(`^Summary: The ${template} card\\.$`, 'm'));
    if (template === 'process') assert.ok('consumes' in data && 'produces' in data);
    assert.ok(read(mem, 'INDEX.md').includes(`- [${rel}](<${rel}>) — The ${template} card.`), `${rel} is indexed`);
  }
  // The scaffolded object template wins over the built-in one; concept has no project template.
  assert.match(read(mem, 'objects/acme-object.md'), /## Does not hit/);
  assert.match(read(mem, 'concepts/acme-concept.md'), /## Why it matters\n\n- <why it matters> \[unconfirmed\]/);

  const defaults = ok(act('create', { slug: 'quick_note.v2' }));
  assert.equal(defaults.path, 'notes/quick_note.v2.md');
  assert.equal(defaults.page.title, 'quick note v2');
  assert.match(read(mem, 'notes/quick_note.v2.md'), /Summary: TODO: what quick note v2 is, in one line\./);
  assert.equal(ok(act('create', { slug: 'custom', shelf: 'runbooks' })).path, 'runbooks/custom.md');

  assert.equal(act('create', { template: 'object', slug: 'acme-object' }).status, 409);
  for (const slug of ['Bad Slug', '../up', '.hidden', '', 'a/b']) assert.equal(act('create', { slug }).status, 400, `slug ${slug}`);
  for (const shelf of ['../x', 'Upper', '.git', 'a/b', '']) assert.equal(act('create', { slug: 'ok', shelf }).status, 400, `shelf ${shelf}`);
  assert.equal(act('create', { template: 'nope', slug: 'x' }).status, 400);
  assert.equal(act('create', { slug: 'x', title: 'two\nlines' }).status, 400);
  assert.equal(act('create', { slug: 'x', summary: 'a'.repeat(301) }).status, 400);
});

// ---------- Page and save ----------
test('page returns sha, links, backlinks and the context bundle; save checks expectedSha and logs', t => {
  const { mem, act } = setup(t);
  ok(act('scaffold'));
  put(mem, 'objects/billing.md', `# Billing\n\nSummary: charges cards\n\n- uses [invoice](../processes/invoice.md) [verified: src/pay.js @ abcdef1 | as-of: ${today()}]\n- [gone](missing.md)\n`);
  put(mem, 'processes/invoice.md', '# Invoice\n\nSummary: bills\n\n- monthly [source: PROJ-123]\n');
  ok(act('reindex'));

  const page = ok(act('page', { path: 'objects/billing.md' })).page;
  assert.equal(page.sha, sha(read(mem, 'objects/billing.md')));
  assert.equal(page.title, 'Billing');
  assert.equal(page.summary, 'charges cards');
  assert.equal(page.verified, 1);
  assert.equal(page.lastSha, 'abcdef1');
  assert.deepEqual(page.outgoing.map(e => [e.resolved, e.exists]), [['processes/invoice.md', true], ['objects/missing.md', false]]);
  assert.ok(page.backlinks.some(b => b.path === 'INDEX.md'));
  assert.ok(page.issues.some(i => i.kind === 'dangling'));
  assert.equal(typeof page.contextBundleTokens, 'number');
  assert.ok(page.contextBundleTokens >= page.estTokens);
  assert.ok(page.contextBundlePages.includes('processes/invoice.md'));
  const invoice = ok(act('page', { path: 'processes/invoice.md' })).page;
  assert.deepEqual(invoice.backlinks.map(b => b.path).sort(), ['INDEX.md', 'objects/billing.md']);
  assert.equal(ok(act('page', { path: 'INDEX.md' })).page.type, 'index');

  const next = '# Billing\n\nSummary: charges cards and refunds\n\n- [verified: src/pay.js @ 1234567 | as-of: 2026-12-01]\n';
  const saved = ok(act('save', { path: 'objects/billing.md', markdown: next, expectedSha: page.sha }));
  assert.equal(saved.ok, true);
  assert.equal(read(mem, 'objects/billing.md'), next);
  assert.equal(saved.page.sha, sha(next));
  assert.ok(saved.overview.active);
  assert.match(read(mem, '.dream-log.md'), new RegExp(`^- \\d{4}-\\d{2}-\\d{2}T\\S+ wiki: saved objects/billing\\.md \\(${page.sha.slice(0, 7)} -> ${sha(next).slice(0, 7)}\\)$`, 'm'));
  assert.ok(read(mem, 'INDEX.md').includes('- [objects/billing.md](<objects/billing.md>) — charges cards and refunds · verified 1 @ 1234567'));

  const stale = act('save', { path: 'objects/billing.md', markdown: '# Lost\n', expectedSha: page.sha });
  assert.equal(stale.status, 409);
  assert.equal(stale.currentSha, sha(next));
  assert.equal(read(mem, 'objects/billing.md'), next, 'a stale save changes nothing');

  assert.equal(act('save', { path: 'objects/billing.md', markdown: next }).status, 400, 'expectedSha is required');
  assert.equal(act('save', { path: 'objects/billing.md', markdown: 42, expectedSha: sha(next) }).status, 400);
  assert.equal(act('save', { path: 'objects/new.md', markdown: '# New\n', expectedSha: sha('') }).status, 404, 'save edits only an existing page');
  const big = act('save', { path: 'objects/billing.md', markdown: 'x'.repeat(WRITE_MAX + 1), expectedSha: sha(next) });
  assert.equal(big.status, 413);
  assert.equal(read(mem, 'objects/billing.md'), next);
});

// ---------- Confinement ----------
test('page paths stay inside the memory folder: no traversal, dot names, non-.md or absolute paths', t => {
  const { mem, act } = setup(t);
  ok(act('scaffold'));
  put(mem, '.secret.md', '# secret\n');
  put(mem, 'notes/a.txt', 'text');
  for (const rel of ['../todo.md', 'objects/../../x.md', '.secret.md', 'notes/.x.md', 'notes/a.txt', join(mem, 'INDEX.md'), 'a\\b.md', 'notes//a.md', './INDEX.md', '']) {
    const out = act('page', { path: rel });
    assert.ok([400, 403].includes(out.status), `${rel} -> ${JSON.stringify(out)}`);
  }
  assert.equal(act('page', { path: 'notes/missing.md' }).status, 404);
});

test('symlinks out of the memory folder are refused for read, save and create, and skipped by the index', posixOnly, t => {
  const { root, mem, act } = setup(t);
  ok(act('scaffold'));
  const outside = join(root, 'outside');
  put(outside, 'leak.md', '# Leak\n');
  symlinkSync(join(outside, 'leak.md'), join(mem, 'leak.md'));
  symlinkSync(outside, join(mem, 'escape'));
  assert.equal(act('page', { path: 'leak.md' }).status, 403);
  assert.equal(act('page', { path: 'escape/leak.md' }).status, 403);
  assert.equal(act('save', { path: 'leak.md', markdown: '# owned\n', expectedSha: sha('# Leak\n') }).status, 403);
  assert.equal(act('create', { shelf: 'escape', slug: 'planted' }).status, 403);
  assert.equal(existsSync(join(outside, 'planted.md')), false);
  assert.equal(readFileSync(join(outside, 'leak.md'), 'utf8'), '# Leak\n');
  symlinkSync(join(outside, 'nowhere.md'), join(mem, 'notes-broken.md'));
  assert.equal(act('page', { path: 'notes-broken.md' }).status, 404);
  ok(act('reindex'));
  const index = read(mem, 'INDEX.md');
  assert.ok(!index.includes('leak.md') && !index.includes('escape/'), 'symlinks are not indexed');
  assert.equal(act('search', { query: 'Leak' }).hits.length, 0);
});

// ---------- Promote ----------
test('promote adds a rule with its proof link to ## Core and refuses duplicates and a full Core', t => {
  const { mem, act } = setup(t);
  ok(act('scaffold'));
  ok(act('create', { template: 'lesson', slug: 'retry', title: 'Retry [rule]' }));
  const out = ok(act('promote', { rule: '- Always retry idempotent calls', path: 'lessons/retry.md' }));
  const index = read(mem, 'INDEX.md');
  const coreBlock = index.slice(index.indexOf('## Core'), index.indexOf('<!-- sdlc:index start'));
  assert.ok(coreBlock.includes('- Always retry idempotent calls — [Retry rule](<lessons/retry.md>)'));
  assert.deepEqual(out.overview.active.core.map(c => [c.text, c.resolvedPath, c.exists]), [['Always retry idempotent calls', 'lessons/retry.md', true]]);
  assert.match(read(mem, '.dream-log.md'), /wiki: promoted to Core: Always retry idempotent calls/);

  assert.equal(act('promote', { rule: 'always   RETRY idempotent calls' }).status, 409);
  ok(act('promote', { text: 'Second rule' }));
  assert.equal(act('promote', { rule: 'two\nlines' }).status, 400);
  assert.equal(act('promote', { rule: 'x', path: '../out.md' }).status, 400);
  assert.equal(act('promote', { rule: 'x', path: 'lessons/none.md' }).status, 404);

  const full = Array.from({ length: CORE_LINES_MAX }, (_, i) => `- rule ${i}`).join('\n');
  writeFileSync(join(mem, 'INDEX.md'), `# Memory index\n\n## Core\n\n${full}\n`);
  const over = act('promote', { rule: 'one too many' });
  assert.equal(over.status, 409);
  assert.match(over.error, new RegExp(`Core already has ${CORE_LINES_MAX} lines`));
});

test('promote adds ## Core to an INDEX.md that has none, above the generated block', t => {
  const { mem, act } = setup(t);
  ok(act('scaffold'));
  writeFileSync(join(mem, 'INDEX.md'), '# Memory index\n\n<!-- sdlc:index start: x -->\n## Pages\n<!-- sdlc:index end -->\n');
  ok(act('promote', { rule: 'Read Core first' }));
  const index = read(mem, 'INDEX.md');
  assert.ok(index.indexOf('## Core') < index.indexOf('<!-- sdlc:index start'));
  assert.ok(index.indexOf('- Read Core first') < index.indexOf('<!-- sdlc:index start'));
});

// ---------- Search ----------
test('search matches title, path, tags and body in one project or all of them', t => {
  const { root, file, proj, kit, mem, act } = setup(t);
  ok(act('scaffold'));
  put(mem, 'objects/ledger.md', '# Money book\n\nSummary: keeps balances\n');
  put(mem, 'objects/gateway.md', '---\ntitle: Gateway\ntags: [payments, edge]\n---\n# Gateway\n');
  put(mem, 'lessons/cache.md', '# Cache lesson\n\nline two\nflush the Redis queue first\n');
  const titleHit = ok(act('search', { query: 'money' })).hits.find(h => h.path === 'objects/ledger.md');
  assert.deepEqual([titleHit.matchKind, titleHit.snippet, titleHit.line], ['title', 'keeps balances', 0]);
  assert.equal(ok(act('search', { query: 'LEDGER' })).hits.find(h => h.path === 'objects/ledger.md').matchKind, 'path');
  const tagHit = ok(act('search', { query: 'payments' })).hits.find(h => h.path === 'objects/gateway.md');
  assert.deepEqual([tagHit.matchKind, tagHit.snippet], ['tag', 'payments, edge']);
  const bodyHit = ok(act('search', { query: 'redis' })).hits.find(h => h.path === 'lessons/cache.md');
  assert.deepEqual([bodyHit.matchKind, bodyHit.line, bodyHit.snippet], ['body', 4, 'flush the Redis queue first']);
  assert.equal(act('search', { query: '' }).status, 400);
  assert.equal(act('search', { query: 'nothing-matches-this' }).hits.length, 0);

  const other = join(root, 'beta-svc');
  mkdirSync(other);
  ok(act('projects', { action: 'add', path: other }));
  ok(wikiAction(file, { op: 'scaffold', project: other }, { kit }));
  put(join(other, '.sdlc', 'memory'), 'objects/ledger-sync.md', '# Ledger sync\n');
  const one = ok(act('search', { query: 'ledger' })).hits;
  assert.ok(one.every(h => h.projectPath === proj));
  const all = ok(wikiAction(file, { op: 'search', project: '*', query: 'ledger' }, { kit })).hits;
  assert.deepEqual([...new Set(all.map(h => h.projectName))].sort(), ['acme-app', 'beta-svc']);
  assert.ok(all.some(h => h.projectPath === other && h.path === 'objects/ledger-sync.md' && h.matchKind === 'title'));
});

// ---------- Config and schedule ----------
test('config saves autoSync.schedule and sets enabled from it unless enabled is given', t => {
  const { file, act } = setup(t);
  assert.deepEqual(SCHEDULES, ['manual', 'every4h', 'daily']);
  assert.deepEqual(loadState(file).config.autoSync, { enabled: false, schedule: 'manual', lastSyncAt: '', lastStatus: '' });
  assert.deepEqual(ok(act('config', { autoSync: { schedule: 'every4h' } })).config.autoSync, { enabled: true, schedule: 'every4h', lastSyncAt: '', lastStatus: '' });
  assert.equal(loadState(file).config.autoSync.schedule, 'every4h');
  assert.equal(ok(act('config', { config: { autoSync: { schedule: 'manual' } } })).config.autoSync.enabled, false);
  assert.deepEqual(ok(act('config', { schedule: 'daily', enabled: false })).config.autoSync, { enabled: false, schedule: 'daily', lastSyncAt: '', lastStatus: '' });
  assert.equal(ok(act('config', { enabled: true })).config.autoSync.enabled, true);
  assert.equal(loadState(file).config.autoSync.schedule, 'daily');
  assert.equal(act('config', { schedule: 'hourly' }).status, 400);
  assert.equal(act('config', { enabled: 'yes' }).status, 400);
  assert.deepEqual(loadState(file).config.autoSync, { enabled: true, schedule: 'daily', lastSyncAt: '', lastStatus: '' });

  writeFileSync(wikiStateFile(file), '{ not json');
  assert.equal(loadState(file).config.autoSync.schedule, 'manual', 'a broken state file reads as the default');
});

test('isWikiSyncDue follows the schedule', () => {
  const at = (...a) => new Date(2026, 11, ...a);
  const auto = (schedule, last, enabled = true) => ({ enabled, schedule, lastSyncAt: last ? last.toISOString() : '' });
  assert.equal(isWikiSyncDue(auto('every4h', null, false), at(8, 12)), false);
  assert.equal(isWikiSyncDue(auto('manual', null), at(8, 12)), false);
  assert.equal(isWikiSyncDue(auto('hourly', null), at(8, 12)), false);
  assert.equal(isWikiSyncDue(null), false);
  assert.equal(isWikiSyncDue(auto('every4h', null), at(8, 12)), true, 'never synced');
  assert.equal(isWikiSyncDue(auto('every4h', at(8, 8)), at(8, 11, 59)), false);
  assert.equal(isWikiSyncDue(auto('every4h', at(8, 8)), at(8, 12)), true);
  assert.equal(isWikiSyncDue(auto('daily', at(8, 1)), at(8, 23, 59)), false);
  assert.equal(isWikiSyncDue(auto('daily', at(8, 23, 59)), at(9, 0, 1)), true);
  assert.equal(isWikiSyncDue(auto('daily', at(9, 10)), at(8, 10)), false, 'a sync in the future is not due');
});

// ---------- Index ----------
test('buildIndex writes a deterministic page list, keeps hand text and adds a Core stub once', t => {
  const mem = scratch(t);
  put(mem, 'b.md', '# Bee\n\nSummary: top page [unconfirmed]\n');
  put(mem, 'objects/a.md', '# A\n\nSummary: a card\n- x [verified: a.js @ abcdef1234] [source: PROJ-123]\n- [missing](nope.md)\n');
  put(mem, 'objects/old.md', 'MOVED TO objects/a.md\n');
  put(mem, 'notes/plain.md', 'no heading\n');
  put(mem, '.hidden.md', '# hidden\n');
  const report = buildIndex(mem);
  assert.match(report, /^Indexed 4 pages in .*INDEX\.md \(Core 0 lines, top level \d+ KB, all pages \d+ KB\); 2 without a summary\./);
  assert.match(report, /Lint: 1 dangling links, 1 MOVED TO stubs, 1 pages without a basis tag, 0 over memory_page_kb 16, 0 over 8000 bytes without ## Current picture\./);
  const first = read(mem, 'INDEX.md');
  assert.ok(first.startsWith('# Memory index\n'));
  assert.ok(first.includes('## Core\n'));
  assert.ok(first.includes('### ./\n- [b.md](<b.md>) — top page [unconfirmed] · unverified, unconfirmed 1 · 1 KB'));
  assert.ok(first.includes('### notes/\n- [notes/plain.md](<notes/plain.md>) — (no summary: start the page with a "# title" line) · unverified · 1 KB'));
  assert.ok(first.includes('### objects/\n- [objects/a.md](<objects/a.md>) — a card · verified 1 @ abcdef1, source 1 · 1 KB\n- [objects/old.md](<objects/old.md>) — (no summary'));
  assert.ok(!first.includes('.hidden.md'));

  assert.equal(buildIndex(mem), report);
  assert.equal(read(mem, 'INDEX.md'), first, 'a second run changes nothing');

  writeFileSync(join(mem, 'INDEX.md'), first.replace('# Memory index\n', '# Memory index\n\nHand note.\n'));
  put(mem, 'c.md', '# See\n[source: x]\n');
  buildIndex(mem);
  const third = read(mem, 'INDEX.md');
  assert.ok(third.includes('Hand note.'));
  assert.ok(third.includes('- [c.md](<c.md>)'));
  assert.equal(third.match(/^## Core$/gm).length, 1);
});

test('reindex uses sdlc.sh memory index when the project has .sdlc/config.md, else the built-in index', posixOnly, t => {
  const { root, file, proj, mem, act } = setup(t, { config: '# Config\n' });
  ok(act('scaffold'));
  const built = ok(act('reindex'));
  assert.match(built.output, /^Indexed \d+ pages/, 'no sdlc.sh in the kit: built in');

  const fakeKit = join(root, 'fake-kit');
  put(fakeKit, 'sdlc.sh', 'printf "fake index %s %s in %s\\n" "$1" "$2" "$(pwd -P)"\n');
  const via = ok(wikiAction(file, { op: 'reindex', project: proj }, { kit: fakeKit }));
  assert.equal(via.output, `fake index memory index in ${proj}`);

  const brokenKit = join(root, 'broken-kit');
  put(brokenKit, 'sdlc.sh', 'echo boom >&2; exit 3\n');
  const fallback = ok(wikiAction(file, { op: 'reindex', project: proj }, { kit: brokenKit }));
  assert.match(fallback.output, /^Indexed \d+ pages/);
  assert.match(fallback.output, /\(sdlc\.sh memory index failed, used the built-in index: boom\)$/);
  assert.ok(existsSync(join(mem, 'INDEX.md')));
});

// ---------- Lint ----------
test('the lint walk test scores dangling links, missing basis, stubs and stale pages', t => {
  const { file, mem, act } = setup(t);
  const clean = ok(act('scaffold')).overview.active.lint;
  assert.equal(clean.passedWalkTest, true);
  assert.equal(clean.score, 100, JSON.stringify(clean.issues));

  put(mem, 'objects/good.md', `# Good\n\nSummary: ok\n\n- fact [verified: src/a.js @ abcdef1 | as-of: ${today()}]\n`);
  put(mem, 'objects/bad.md', '# Bad\n\n- no basis, [gone](missing.md)\n');
  put(mem, 'objects/stub.md', '# Stub\nMOVED TO objects/good.md\n');
  put(mem, 'lessons/old.md', '# Old\n\n- [source: PROJ-123] as-of: 2020-01-01\n');
  ok(act('reindex'));
  const { lint, stats } = wikiOverview(file).active;
  assert.deepEqual(
    Object.fromEntries(Object.entries(lint.counts).filter(([, n]) => n)),
    { dangling: 1, stubs: 1, noBasis: 1, stale: 1 },
    JSON.stringify(lint.issues),
  );
  const expected = 100 - Object.entries(WEIGHTS).reduce((sum, [k, w]) => sum + lint.counts[k] * w, 0);
  assert.equal(lint.score, expected);
  assert.equal(lint.score, 87);
  assert.equal(lint.passedWalkTest, false, 'a dangling link fails the walk test');
  assert.equal(stats.verifiedCount, 1);
  assert.equal(stats.healthy, false);
  assert.ok(lint.issues.some(i => i.kind === 'dangling' && i.page === 'objects/bad.md' && i.target === 'missing.md'));
  assert.equal(stats.estAvgLoadTokens <= LOAD_TOKENS, true);

  unlinkSync(join(mem, 'INDEX.md'));
  const noIndex = wikiOverview(file).active.lint;
  assert.equal(noIndex.passedWalkTest, false);
  assert.ok(noIndex.issues.some(i => i.kind === 'walk' && i.severity === 'error' && i.page === 'INDEX.md'));
  assert.ok(noIndex.counts.unreachable >= 1);
});

// ---------- askBundle ----------
test('askBundle loads Core, the page and first-order neighbours within the 8,000-token budget', () => {
  const pages = [
    { path: 'objects/a.md', markdown: '# A\n[b](b.md) [big](big.md) [tpl](../_templates/object.md)\n' },
    { path: 'objects/b.md', markdown: '# B\n[c](c.md)\n' },
    { path: 'objects/c.md', markdown: '# C second order\n' },
    { path: 'objects/big.md', markdown: `# Big\n${'x'.repeat(40000)}\n` },
    { path: 'notes/into-a.md', markdown: '# Into A\n[a](../objects/a.md)\n' },
    { path: '_templates/object.md', markdown: '# {{title}}\n', template: true },
  ];
  const index = { path: 'INDEX.md', markdown: '# Memory index\n## Core\n- rule one\n' };
  const model = {
    core: { items: [{ raw: '- rule one — [A](<objects/a.md>)' }] }, index,
    byPath: new Map(pages.map(p => [p.path, p])), graph: buildWikiGraph([index, ...pages]),
  };
  const bundle = askBundle(model, 'objects/a.md');
  assert.deepEqual(bundle.parts.map(p => `${p.tag}:${p.path}`), ['core:INDEX.md#core', 'page:objects/a.md', 'neighbor:objects/b.md', 'neighbor:notes/into-a.md']);
  assert.deepEqual(bundle.loadedPages, ['objects/a.md', 'objects/b.md', 'notes/into-a.md']);
  assert.ok(!bundle.loadedPages.includes('objects/c.md'), 'second-order pages stay out');
  assert.ok(!bundle.loadedPages.includes('objects/big.md'), 'a neighbour over the budget is skipped');
  assert.ok(bundle.tokensLoaded <= LOAD_TOKENS);
  assert.equal(bundle.parts[0].text, '- rule one — [A](<objects/a.md>)');

  const roomy = askBundle(model, 'objects/a.md', 20000);
  assert.ok(roomy.loadedPages.includes('objects/big.md'), 'with room the big neighbour loads');

  const huge = { ...model, byPath: new Map([...model.byPath, ['objects/huge.md', { path: 'objects/huge.md', markdown: 'y'.repeat(50000) }]]) };
  const cut = askBundle(huge, 'objects/huge.md');
  assert.equal(cut.loadedPages[0], 'objects/huge.md');
  assert.ok(cut.tokensLoaded <= LOAD_TOKENS, `a big page is cut to the budget (${cut.tokensLoaded})`);
  assert.ok(Buffer.byteLength(cut.parts[1].text) < 50000);

  assert.deepEqual(askBundle(model).loadedPages, ['INDEX.md'], 'no page: INDEX.md');
  assert.throws(() => askBundle(model, 'objects/none.md'), err => err.status === 404);
});

// ---------- CLI ----------
test('CLI show and scaffold answer one JSON object over stdin/stdout', t => {
  const { file, proj, kit, mem } = setup(t);
  const run = (args, input = '') => {
    const out = spawnSync(process.execPath, [script, ...args], { input, encoding: 'utf8', timeout: 20000, env: { ...process.env, SDLC_TODO: file } });
    assert.equal(out.status, 0, out.stderr);
    const lines = out.stdout.trim().split('\n');
    assert.equal(lines.length, 1, out.stdout);
    return JSON.parse(lines[0]);
  };
  const show = run(['show', '--file', file]);
  assert.deepEqual(show.projects.map(p => p.path), [proj]);
  assert.equal(show.active.hasWiki, false);

  const made = run(['scaffold', '--file', file, '--kit', kit], `${JSON.stringify({ project: proj })}\n`);
  assert.equal(made.ok, true);
  assert.equal(made.created.length, 6);
  assert.ok(existsSync(join(mem, 'INDEX.md')));

  const page = run(['page', '--file', file, '--kit', kit, '--project', proj, '--path', 'CONTEXT.md']);
  assert.equal(page.page.path, 'CONTEXT.md');
  const viaQuery = run(['search', '--file', file, '--query', JSON.stringify({ project: proj, query: 'where do I go' })]);
  assert.ok(viaQuery.hits.some(h => h.path === 'CONTEXT.md' && h.matchKind === 'title'));
  assert.deepEqual(run(['save', '--file', file], 'not json\n'), { status: 400, error: 'invalid JSON' });
  assert.deepEqual(run(['config', '--file', file], '[1]\n'), { status: 400, error: 'invalid JSON' });
  const bad = spawnSync(process.execPath, [script, 'nope', '--file', file], { encoding: 'utf8', timeout: 20000 });
  assert.equal(bad.status, 2);
});

test('memory folder configured outside the project root is refused for read and write', t => {
  const { root, file, proj, kit } = setup(t);
  const outside = join(root, 'outside-secret');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'secret.md'), '# Secret\n\n- top secret [verified: a @ 1111111 | as-of: 2026-12-08]\n');
  mkdirSync(join(proj, '.sdlc'), { recursive: true });
  for (const escape of ['../outside-secret', outside]) {
    writeFileSync(join(proj, '.sdlc', 'config.md'), `- \`memory\`: ${escape}\n`);
    const shown = wikiAction(file, { op: 'show', project: proj }, { kit });
    assert.equal(shown.active.hasWiki, false);
    assert.equal(shown.active.stats.pageCount, 0);
    const sc = wikiAction(file, { op: 'scaffold', project: proj }, { kit });
    assert.equal(sc.status, 403);
    const rd = wikiAction(file, { op: 'page', project: proj, path: 'secret.md' }, { kit });
    assert.equal(rd.status, 403);
  }
});

test('symlinked external .sdlc store works while escapes out of the store stay refused', posixOnly, t => {
  const { root, file, proj, kit } = setup(t);
  const store = join(root, 'external-store');
  const outside = join(root, 'outside-secret');
  mkdirSync(join(store, 'memory', 'objects'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'secret.md'), '# Secret\n\n- top secret [verified: a @ 1111111 | as-of: 2026-12-08]\n');
  writeFileSync(join(store, 'config.md'), 'memory: .sdlc/memory\n');
  writeFileSync(join(store, 'memory', 'INDEX.md'), '# Memory index\n\n## Core\n- rule one ([Card](<objects/card.md>))\n');
  writeFileSync(join(store, 'memory', 'objects', 'card.md'), '# Card\n\nSummary: stored in linked .sdlc\n\n- fact [verified: src/a.js @ 1111111 | as-of: 2026-12-08]\n');
  symlinkSync(store, join(proj, '.sdlc'));

  const shown = wikiAction(file, { op: 'show', project: proj }, { kit });
  assert.equal(shown.active.hasWiki, true);
  assert.equal(shown.active.stats.pageCount, 1);

  const page = wikiAction(file, { op: 'page', project: proj, path: 'objects/card.md' }, { kit });
  assert.equal(page.page.path, 'objects/card.md');
  const saved = wikiAction(file, { op: 'save', project: proj, path: 'objects/card.md', expectedSha: page.page.sha, markdown: `${page.page.markdown}\n- second [source: note]\n` }, { kit });
  assert.equal(saved.ok, true);

  const sc = wikiAction(file, { op: 'scaffold', project: proj }, { kit });
  assert.equal(sc.ok, true);
  assert.ok(existsSync(join(store, 'memory', 'CONTEXT.md')));

  // A symlink inside memory pointing outside the store is still rejected.
  symlinkSync(join(outside, 'secret.md'), join(store, 'memory', 'escape.md'));
  assert.equal(wikiAction(file, { op: 'page', project: proj, path: 'escape.md' }, { kit }).status, 403);

  // Config memory: escaping the project root is still rejected even when .sdlc is symlinked.
  writeFileSync(join(store, 'config.md'), 'memory: ../outside-secret\n');
  const escaped = wikiAction(file, { op: 'show', project: proj }, { kit });
  assert.equal(escaped.active.hasWiki, false);
  assert.equal(wikiAction(file, { op: 'page', project: proj, path: 'secret.md' }, { kit }).status, 403);
});

test('symlinked .sdlc rejects unverified, hidden, home and broken targets; real .sdlc keeps in-project symlinks', posixOnly, t => {
  const { root, file, kit } = setup(t);
  const reg = name => {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    assert.equal(wikiAction(file, { op: 'projects', action: 'add', path: dir }, { kit }).ok, true);
    return dir;
  };

  // 1. Target directory without config.md marker is refused.
  const noConfig = join(root, 'no-config-dir');
  mkdirSync(join(noConfig, 'memory'), { recursive: true });
  writeFileSync(join(noConfig, 'memory', 'note.md'), '# Note\n- a [source: x]\n');
  const p1 = reg('proj-no-config');
  symlinkSync(noConfig, join(p1, '.sdlc'));
  assert.equal(wikiAction(file, { op: 'show', project: p1 }, { kit }).active.hasWiki, false);
  assert.equal(wikiAction(file, { op: 'scaffold', project: p1 }, { kit }).status, 403);

  // 2. Hidden non-.sdlc target directory is refused even with config.md.
  const hidden = join(root, '.hidden-dir');
  mkdirSync(join(hidden, 'memory'), { recursive: true });
  writeFileSync(join(hidden, 'config.md'), 'memory: .sdlc/memory\n');
  writeFileSync(join(hidden, 'memory', 'note.md'), '# Hidden\n- a [source: x]\n');
  const p2 = reg('proj-hidden');
  symlinkSync(hidden, join(p2, '.sdlc'));
  assert.equal(wikiAction(file, { op: 'show', project: p2 }, { kit }).active.hasWiki, false);
  assert.equal(wikiAction(file, { op: 'scaffold', project: p2 }, { kit }).status, 403);

  // 3. Home directory target (tooWide) is refused.
  const p3 = reg('proj-home');
  symlinkSync(homedir(), join(p3, '.sdlc'));
  assert.equal(wikiAction(file, { op: 'show', project: p3 }, { kit }).active.hasWiki, false);
  assert.equal(wikiAction(file, { op: 'scaffold', project: p3 }, { kit }).status, 403);

  // 4. Broken .sdlc symlink fails closed with 403 (not 500) on scaffold.
  const p4 = reg('proj-broken');
  symlinkSync(join(root, 'missing-target'), join(p4, '.sdlc'));
  assert.equal(wikiAction(file, { op: 'show', project: p4 }, { kit }).active.hasWiki, false);
  assert.equal(wikiAction(file, { op: 'scaffold', project: p4 }, { kit }).status, 403);

  // 5. Real .sdlc directory with .sdlc/memory symlinked to an in-project folder still works.
  const p5 = reg('proj-real-sdlc');
  mkdirSync(join(p5, '.sdlc'), { recursive: true });
  mkdirSync(join(p5, 'docs', 'wiki'), { recursive: true });
  writeFileSync(join(p5, 'docs', 'wiki', 'INDEX.md'), '# Memory index\n\n## Core\n- ok ([a](<a.md>))\n');
  writeFileSync(join(p5, 'docs', 'wiki', 'a.md'), '# A\n\nSummary: inside project\n- fact [source: repo]\n');
  symlinkSync(join(p5, 'docs', 'wiki'), join(p5, '.sdlc', 'memory'));
  const shown = wikiAction(file, { op: 'show', project: p5 }, { kit });
  assert.equal(shown.active.hasWiki, true);
  assert.equal(shown.active.stats.pageCount, 1);
  assert.equal(wikiAction(file, { op: 'page', project: p5, path: 'a.md' }, { kit }).page.path, 'a.md');
});

test('parenthesized Core proof links strip cleanly and template placeholders fall back to stem names', t => {
  const { file, proj, kit, mem } = setup(t);
  ok(wikiAction(file, { op: 'scaffold', project: proj }, { kit }));
  put(mem, 'objects/card.md', '# Card\n\nSummary: proof\n- fact [source: repo]\n');
  const idx = readFileSync(join(mem, 'INDEX.md'), 'utf8').replace(
    '## Core\n',
    '## Core\n\n- Keep `jobs.py` single-statement ([Card](<objects/card.md>))\n',
  );
  writeFileSync(join(mem, 'INDEX.md'), idx);
  const shown = wikiAction(file, { op: 'show', project: proj }, { kit });
  const rule = shown.active.core.find(c => c.resolvedPath === 'objects/card.md');
  assert.equal(rule.text, 'Keep `jobs.py` single-statement');
  assert.equal(rule.linkLabel, 'Card');
  const tplShelf = shown.active.shelves.find(s => s.id === '_templates');
  assert.ok(tplShelf);
  assert.deepEqual(tplShelf.pages.map(p => p.title).sort(), ['lesson', 'object', 'process']);
});

test('isAllowedSyncWrite permits .md pages and top-level .dream-log.md while blocking other dotfiles and escapes', t => {
  const root = scratch(t);
  const mem = join(root, 'memory');
  const outside = join(root, 'outside');
  mkdirSync(join(mem, 'objects'), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(mem, 'INDEX.md'), '# Index\n');
  writeFileSync(join(mem, '.dream-log.md'), '- log\n');
  writeFileSync(join(mem, '.dream-state'), 'last: 2026-12-09T00:00:00Z\n');
  writeFileSync(join(outside, 'secret.md'), '# Secret\n');

  assert.deepEqual(isAllowedSyncWrite(mem, join(mem, 'INDEX.md')), { ok: true, rel: 'INDEX.md' });
  assert.deepEqual(isAllowedSyncWrite(mem, join(mem, 'objects', 'fresh.md')), { ok: true, rel: 'objects/fresh.md' });
  assert.deepEqual(isAllowedSyncWrite(mem, join(mem, 'nested', 'new', 'card.md')), { ok: true, rel: 'nested/new/card.md' });
  assert.deepEqual(isAllowedSyncWrite(mem, join(mem, '.dream-log.md')), { ok: true, rel: '.dream-log.md' });

  assert.equal(isAllowedSyncWrite(mem, join(mem, '.dream-state')).ok, false);
  assert.equal(isAllowedSyncWrite(mem, join(mem, '.env')).ok, false);
  assert.equal(isAllowedSyncWrite(mem, join(mem, 'objects', '.hidden.md')).ok, false);
  assert.equal(isAllowedSyncWrite(mem, join(mem, 'objects', '.dream-log.md')).ok, false);
  assert.equal(isAllowedSyncWrite(mem, join(mem, 'objects', 'run.js')).ok, false);
  assert.equal(isAllowedSyncWrite(mem, '.dream-log.md').ok, false);
  assert.equal(isAllowedSyncWrite(mem, join(outside, 'secret.md')).ok, false);

  if (process.platform !== 'win32') {
    symlinkSync(join(outside, 'secret.md'), join(mem, 'escape.md'));
    assert.equal(isAllowedSyncWrite(mem, join(mem, 'escape.md')).ok, false);
    symlinkSync(join(outside, 'missing.md'), join(mem, 'broken.md'));
    assert.equal(isAllowedSyncWrite(mem, join(mem, 'broken.md')).ok, false);
    symlinkSync(join(outside, 'missing-dir'), join(mem, 'badlink'));
    assert.equal(isAllowedSyncWrite(mem, join(mem, 'badlink', 'new.md')).ok, false);
  }
});
