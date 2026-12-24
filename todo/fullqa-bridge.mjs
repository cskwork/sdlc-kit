// Dual-server FullQA bridge: shared by Node (todo/web.mjs) and Rust (todo/app/server/src/fullqa.rs).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from './core.mjs';

const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;

function bad(status, message) {
  return Object.assign(new Error(message), { status });
}

function validId(value, label) {
  if (typeof value !== 'string' || !SAFE_ID.test(value) || value.includes('..')) {
    throw bad(400, `invalid ${label}`);
  }
  return value;
}

export function fullqaHome() {
  const raw = process.env.FULLQA_HOME?.trim();
  return raw ? path.resolve(raw) : path.join(os.homedir(), '.fullqa');
}

function buildSearchPath(searchPath = '') {
  const parts = [
    path.dirname(process.execPath),
    path.join(os.homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...String(searchPath || '').split(path.delimiter),
    ...String(process.env.PATH || '').split(path.delimiter),
    '/usr/bin',
    '/bin',
  ].filter(Boolean);
  return [...new Set(parts)].join(path.delimiter);
}

export function resolveFullqaBin(searchPath = process.env.PATH || '') {
  const envBin = process.env.FULLQA_BIN?.trim();
  if (envBin && fs.existsSync(envBin)) return envBin;
  const localBin = path.join(os.homedir(), '.local', 'bin', 'fullqa');
  if (fs.existsSync(localBin)) return localBin;
  for (const dir of buildSearchPath(searchPath).split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, 'fullqa');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function runCli(bin, args, { timeoutMs = 25000, searchPath, stdinJson = null } = {}) {
  const env = { ...process.env, PATH: buildSearchPath(searchPath) };
  let command = bin;
  let finalArgs = args;
  try {
    const real = fs.realpathSync(bin);
    if (/\.(?:mjs|cjs|js)$/i.test(real)) {
      command = process.execPath;
      finalArgs = [real, ...args];
    }
  } catch { /* fallback to executing bin directly */ }

  const res = spawnSync(command, finalArgs, {
    encoding: 'utf8',
    timeout: timeoutMs,
    env,
    maxBuffer: 4 * 1024 * 1024,
    ...(stdinJson !== null ? { input: JSON.stringify(stdinJson) } : {}),
  });
  if (res.error) throw bad(502, `fullqa failed to start: ${res.error.message}`);
  const raw = (res.stdout || '').trim();
  if (!raw) {
    throw bad(res.status === 0 ? 502 : 500, (res.stderr || `fullqa exited with ${res.status}`).trim().slice(0, 300));
  }
  try {
    return { status: res.status ?? 0, data: JSON.parse(raw) };
  } catch {
    throw bad(502, `invalid fullqa JSON output: ${raw.slice(0, 200)}`);
  }
}

export function readConfinedArtifact(projectId, runId, fileName) {
  const proj = validId(projectId, 'project');
  const run = validId(runId, 'runId');
  if (typeof fileName !== 'string' || !fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    throw bad(400, 'invalid artifact file name');
  }
  const root = path.resolve(fullqaHome(), 'projects', proj, 'artifacts', run);
  const target = path.resolve(root, fileName);
  const rel = path.relative(root, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw bad(403, 'path outside artifact root');
  if (!fs.existsSync(target)) throw bad(404, 'artifact not found');
  const realRoot = fs.realpathSync(root);
  const realTarget = fs.realpathSync(target);
  const realRel = path.relative(realRoot, realTarget);
  if (realRel.startsWith('..') || path.isAbsolute(realRel)) throw bad(403, 'symlink escapes artifact root');

  const stat = fs.statSync(realTarget);
  if (!stat.isFile() || stat.size > 5 * 1024 * 1024) throw bad(413, 'artifact too large or not a file');

  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.png') {
    const base64 = fs.readFileSync(realTarget).toString('base64');
    return {
      kind: 'image/png',
      mime: 'image/png',
      fileName,
      base64,
      dataUrl: `data:image/png;base64,${base64}`,
    };
  }
  return {
    kind: 'text/plain',
    fileName,
    text: fs.readFileSync(realTarget, 'utf8'),
  };
}

// todo.md keeps each note as one raw line. Joining a multi-line text keeps every part of it from starting a field or an item.
function addNote(item, label, value) {
  const text = String(value ?? '').split(/[\r\n\u0085\u2028\u2029]+/).map(part => part.trim()).filter(Boolean).join(' | ');
  // A length limit can cut an emoji in half. The file would store the half as another character, and a resend would not match it.
  const note = Buffer.from(`  - ${label}: ${text}`).toString();
  if (text && !item.notes.includes(note)) item.notes.push(note);
}

export async function fullqaRequest(file, request, options = {}) {
  const op = request?.op || 'overview';
  const bin = resolveFullqaBin(options.searchPath);

  if (op === 'overview') {
    if (!bin) {
      return {
        installed: false,
        projects: [],
        oauth: null,
        budget: null,
        hint: 'Install fullqa CLI (or set FULLQA_BIN) and run `fullqa init <project>` to enable the FullQA panel.',
      };
    }
    const { data } = runCli(bin, ['status', '--json'], { timeoutMs: 15000, searchPath: options.searchPath });
    return { installed: true, bin: path.basename(bin), ...data };
  }

  if (!bin) {
    throw bad(503, 'fullqa CLI is not installed');
  }

  if (op === 'runs') {
    const project = validId(request.project, 'project');
    const limit = Math.min(Math.max(Number(request.limit) || 25, 1), 100);
    const runsRes = runCli(bin, ['runs', '--project', project, '--limit', String(limit), '--json'], { timeoutMs: 15000, searchPath: options.searchPath });
    const propRes = runCli(bin, ['proposals', '--project', project, '--json'], { timeoutMs: 15000, searchPath: options.searchPath });
    let creds = null;
    let schedules = null;
    if (request.env) {
      const env = validId(request.env, 'env');
      try {
        creds = runCli(bin, ['creds-status', '--project', project, '--env', env, '--json'], { timeoutMs: 10000, searchPath: options.searchPath }).data;
      } catch { /* older CLI without creds-status */ }
      try {
        schedules = runCli(bin, ['schedule', 'status', '--project', project, '--env', env, '--json'], { timeoutMs: 10000, searchPath: options.searchPath }).data;
      } catch { /* older CLI without schedule status */ }
    }
    return {
      project,
      runs: runsRes.data.runs || [],
      verifications: runsRes.data.verifications || {},
      resolutions: runsRes.data.resolutions || {},
      ignoreRules: runsRes.data.ignoreRules || { console: [], pageerror: [], network: [], business: [] },
      proposals: propRes.data.proposals || [],
      creds,
      schedules,
    };
  }

  if (op === 'run') {
    const project = validId(request.project, 'project');
    const env = validId(request.env, 'env');
    if (request.tier === 'quick') {
      const t1 = runCli(bin, ['run', '--project', project, '--env', env, '--tier', '1', '--json'], { timeoutMs: 90000, searchPath: options.searchPath }).data;
      const t2 = runCli(bin, ['run', '--project', project, '--env', env, '--tier', '2', '--json'], { timeoutMs: 180000, searchPath: options.searchPath }).data;
      return { ok: true, runs: [t1, t2], run: t2 };
    }
    const tier = Number(request.tier);
    if (![1, 2, 3, 4].includes(tier)) throw bad(400, 'tier must be 1, 2, 3, 4, or quick');
    const args = ['run', '--project', project, '--env', env, '--tier', String(tier), '--json'];
    if (request.diffRef && typeof request.diffRef === 'string' && /^[a-zA-Z0-9._/~^:-]{1,80}$/.test(request.diffRef)) {
      args.push('--diff-ref', request.diffRef);
    }
    const { data } = runCli(bin, args, { timeoutMs: 200000, searchPath: options.searchPath });
    return { ok: true, run: data };
  }

  if (op === 'creds-set') {
    const project = validId(request.project, 'project');
    const env = validId(request.env, 'env');
    if (!request.vars || typeof request.vars !== 'object' || Array.isArray(request.vars)) {
      throw bad(400, 'vars object is required');
    }
    const { data } = runCli(bin, ['creds-set', '--project', project, '--env', env, '--json'], {
      timeoutMs: 12000,
      searchPath: options.searchPath,
      stdinJson: { vars: request.vars },
    });
    return { ok: true, creds: data };
  }

  if (op === 'schedule-toggle') {
    const project = validId(request.project, 'project');
    const env = validId(request.env, 'env');
    const tier = Number(request.tier);
    if (![1, 4].includes(tier)) throw bad(400, 'schedule tier must be 1 or 4');
    const action = request.enabled ? 'install' : 'uninstall';
    const args = ['schedule', action, '--project', project, '--env', env, '--tier', String(tier), '--json'];
    if (request.enabled && tier === 4 && request.time !== undefined) {
      const time = String(request.time).trim();
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw bad(400, 'invalid time (expected HH:MM)');
      args.push('--time', time);
    }
    if (request.enabled && tier === 1 && request.intervalMin !== undefined) {
      const mins = Number(request.intervalMin);
      if (!Number.isInteger(mins) || mins < 5 || mins > 1440) throw bad(400, 'invalid intervalMin (5..1440)');
      args.push('--interval-min', String(mins));
    }
    const { data } = runCli(bin, args, {
      timeoutMs: 15000,
      searchPath: options.searchPath,
    });
    return { ok: true, schedules: data.status || null, detail: data };
  }

  if (op === 'artifact') {
    return readConfinedArtifact(request.project, request.runId, request.file);
  }

  if (op === 'verify') {
    const project = validId(request.project, 'project');
    const runId = validId(request.runId, 'runId');
    const checkId = request.checkId ? validId(request.checkId, 'checkId') : '';
    const args = ['verify', '--project', project, '--run', runId];
    if (checkId) args.push('--check', checkId);
    if (request.noRecheck) args.push('--no-recheck');
    args.push('--json');
    const { data } = runCli(bin, args, { timeoutMs: 140000, searchPath: options.searchPath });
    return { ok: true, verification: data };
  }

  if (op === 'recheck') {
    const project = validId(request.project, 'project');
    const runId = validId(request.runId, 'runId');
    const checkId = validId(request.checkId, 'checkId');
    const { data } = runCli(bin, ['recheck', '--project', project, '--run', runId, '--check', checkId, '--json'], {
      timeoutMs: 95000,
      searchPath: options.searchPath,
    });
    return { ok: true, recheck: data };
  }

  if (op === 'resolve') {
    const project = validId(request.project, 'project');
    const runId = validId(request.runId, 'runId');
    const checkId = validId(request.checkId, 'checkId');
    const args = ['resolve', '--project', project, '--run', runId, '--check', checkId];
    if (request.undo) {
      args.push('--undo');
    } else {
      if (typeof request.note === 'string' && request.note.trim()) args.push('--note', request.note.trim().slice(0, 300));
      if (typeof request.verdict === 'string' && /^[a-z_]{1,32}$/.test(request.verdict)) args.push('--verdict', request.verdict);
    }
    args.push('--json');
    const { data } = runCli(bin, args, { timeoutMs: 15000, searchPath: options.searchPath });
    return { ok: true, ...data };
  }

  if (op === 'resolve-batch') {
    const project = validId(request.project, 'project');
    if (!Array.isArray(request.items) || request.items.length === 0 || request.items.length > 50) {
      throw bad(400, 'items array (1..50) is required');
    }
    const items = request.items.map(it => ({
      runId: validId(it?.runId, 'runId'),
      checkId: validId(it?.checkId, 'checkId'),
      note: typeof it?.note === 'string' ? it.note.trim().slice(0, 200) : 'batch transient resolve',
      verdict: typeof it?.verdict === 'string' && /^[a-z_]{1,32}$/.test(it.verdict) ? it.verdict : 'transient',
    }));
    const { data } = runCli(bin, ['resolve-batch', '--project', project, '--json'], {
      timeoutMs: 15000,
      searchPath: options.searchPath,
      stdinJson: { items },
    });
    return { ok: true, ...data };
  }

  if (op === 'ignore-add' || op === 'ignore-remove') {
    const project = validId(request.project, 'project');
    const kind = String(request.kind || '').trim();
    if (!['console', 'pageerror', 'network', 'business'].includes(kind)) {
      throw bad(400, 'invalid ignore kind');
    }
    const pattern = String(request.pattern || '').trim();
    if (!pattern || pattern.length > 300) {
      throw bad(400, 'invalid ignore pattern');
    }
    const sub = op === 'ignore-add' ? 'add' : 'remove';
    const { data } = runCli(bin, ['ignore', sub, '--project', project, '--kind', kind, '--pattern', pattern, '--json'], {
      timeoutMs: 15000,
      searchPath: options.searchPath,
    });
    return { ok: true, ignoreRules: data.ignoreRules };
  }

  if (op === 'promote-check') {
    const project = validId(request.project, 'project');
    const runId = validId(request.runId, 'runId');
    const checkId = validId(request.checkId, 'checkId');
    const env = request.env ? validId(request.env, 'env') : 'dev';
    const cleanTitle = String(request.title || checkId).replace(/\s+/g, ' ').trim();
    const title = `[QA 이슈] ${project}/${env} · ${cleanTitle}`.slice(0, 180);
    const created = await core.add(file, title, { exactTitle: true, uniqueEvent: `fullqa-check:${project}:${runId}:${checkId}` });
    const createdId = created.id;
    const reproText = String(request.reproText || '').trim().slice(0, 3000);
    const verdictSummary = String(request.verdictSummary || '').trim().slice(0, 800);
    await core.update(file, createdId, item => {
      item.waiting = 'QA 실패 이슈의 재현 정보와 AI 검증 결과를 확인하고 조치 방향을 정해 주세요';
      addNote(item, 'FullQA check', `${project}/${env} · ${runId} · ${checkId}`);
      addNote(item, 'AI 검증 결과', verdictSummary);
      addNote(item, '재현 방법', reproText);
    });
    return { ok: true, createdId, runId, checkId };
  }

  if (op === 'promote') {
    const project = validId(request.project, 'project');
    const proposalId = validId(request.proposalId, 'proposalId');
    const propFile = path.resolve(fullqaHome(), 'projects', project, 'proposals', `${proposalId}.json`);
    if (!fs.existsSync(propFile)) throw bad(404, 'proposal not found');
    const proposal = JSON.parse(fs.readFileSync(propFile, 'utf8'));
    const kindLabel = proposal.kind === 'locator-heal' ? '화면 경로 수정' : '자동 테스트 추가';
    const cleanTitle = String(proposal.title || proposalId).replace(/^\[Tier\s*\d+[^\]]*\]\s*/i, '').trim();
    const title = `[QA ${kindLabel}] ${project}/${proposal.env || 'dev'} · ${cleanTitle}`.slice(0, 180);
    const created = await core.add(file, title, { exactTitle: true, uniqueEvent: `fullqa:${project}:${proposalId}` });
    const createdId = created.id;
    await core.update(file, createdId, item => {
      item.waiting = `QA 제안(${kindLabel})을 검토하고 적용 여부를 결정해 주세요`;
      addNote(item, 'FullQA proposal', propFile);
      addNote(item, 'Suggested selector', proposal.suggestedSelector);
      addNote(item, 'URL path', proposal.urlPath);
    });
    return { ok: true, createdId, proposalId };
  }

  throw bad(400, `unknown fullqa op: ${op}`);
}

async function main() {
  const [action, flag, file, kit] = process.argv.slice(2);
  if (action !== 'request' || flag !== '--file' || !file || !kit) {
    throw bad(400, 'invalid fullqa bridge arguments');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 64 * 1024) throw bad(413, 'body too large');
    chunks.push(chunk);
  }
  let request = { op: 'overview' };
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (raw) {
    try { request = JSON.parse(raw); } catch { throw bad(400, 'invalid JSON object'); }
  }
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw bad(400, 'invalid JSON object');
  }
  return fullqaRequest(file, request, { kit });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const respond = value => process.stdout.write(JSON.stringify(value));
  main().then(respond, error => respond({ status: error.status || 400, error: error.message }));
}
