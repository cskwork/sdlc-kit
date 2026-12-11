#!/usr/bin/env node
// Full-auto goal orchestrator for the unified workspace `#목표` channel.
// Stage flow:
//   1. strategy_research  (auto: @ceo, @rnd, @pm, @finops)
//   2. prototype_build    (auto: @design, @proto, @qa)
//   3. prototype_gate     (HUMAN GATE: approve or request prototype revisions)
//   4. full_auto_delivery (auto after approval: @it build -> @qa verify & judge -> @it/@pm release -> @mkt/@sales launch -> @finops/@ceo close)
//   5. completed
//
// Reads and updates the same todo.md (via core.mjs) and workspace.json used by Web and Desktop App.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as core from './core.mjs';
import { launchPrototype, prototypeLaunchError } from './prototype-worker.mjs';
import { readWorkspaceState, writeWorkspaceState, workspacePath } from './workspace-store.mjs';

const defaultKit = fileURLToPath(new URL('../', import.meta.url));
const exec = promisify(execFile);
const defaultSDLC = (program, args, { cwd }) =>
  exec(program, args, { cwd, env: { ...process.env, PWD: cwd }, timeout: 120000 });
const unconfigured = '실행기 미설정 (SDLC_AUTOPILOT_RUNNER 또는 todo-agent.json autopilot 설정 필요)';
const retryableStops = new Set(['runner-unconfigured', 'plan-gate-closed', 'prototype-queued']);

export const AUTO_STAGES = [
  {
    id: 'strategy_research',
    order: 1,
    phase: 'intent',
    label: '1차 · 전략 수립 · 정보 수집',
    shortLabel: '1차 전략·조사',
    auto: true,
    steps: [
      { id: 'strategy', advisorId: 'ceo', model: 'Claude Opus 5.5', effort: 'high', title: '목표 우선순위와 성공 기준 확정', handoffTo: 'rnd' },
      { id: 'research', advisorId: 'rnd', model: 'Claude Opus 5.5', effort: 'medium', title: '시장·기술·레포 근거 수집 및 대안 비교', handoffTo: 'pm' },
      { id: 'spec', advisorId: 'pm', model: 'Claude Opus 5.5', effort: 'medium', title: '핵심 사용자 동선과 완료 기준 정리', handoffTo: 'finops' },
      { id: 'budget', advisorId: 'finops', model: 'GPT-6.3 Astra', effort: 'high', title: '토큰·모델 예산 상한 배분', handoffTo: 'design' },
    ],
  },
  {
    id: 'prototype_build',
    order: 2,
    phase: 'plan',
    label: '2차 · 디자인 · 프로토타입 구현',
    shortLabel: '2차 프로토타입',
    auto: true,
    steps: [
      { id: 'design', advisorId: 'design', model: 'Claude Opus 5.5', effort: 'medium', title: '인터랙티브 디자인 프로토타입 설계', handoffTo: 'proto' },
      { id: 'prototype', advisorId: 'proto', model: 'Claude Opus 5.5', effort: 'medium', title: '동작 프로토타입 구현 및 실측 데이터 연결', handoffTo: 'qa' },
      { id: 'proto-qa', advisorId: 'qa', model: 'GPT-6.3 Astra', effort: 'high', title: '프로토타입 1차 동작·접근성 점검', handoffTo: null },
    ],
  },
  {
    id: 'prototype_gate',
    order: 3,
    phase: 'plan',
    label: '프로토타입 보완 · 승인 대기',
    shortLabel: '프로토타입 승인',
    auto: false,
    steps: [],
  },
  {
    id: 'full_auto_delivery',
    order: 4,
    phase: 'build',
    label: '3차 · 완전 구현 · 검증 · 출시 · 마케팅 (풀 자동)',
    shortLabel: '구현·출시·마케팅',
    auto: true,
    steps: [
      { id: 'implement', advisorId: 'it', model: 'GPT-6.3 Astra', effort: 'high', title: '본 구현 · 보안 · 인프라 구성', handoffTo: 'qa' },
      { id: 'verify', advisorId: 'qa', model: 'GPT-6.3 Astra', effort: 'high', title: '자동 검증 및 독립 릴리스 심사 판정', handoffTo: 'it' },
      { id: 'release', advisorId: 'it', model: 'GPT-6.3 Astra', effort: 'high', title: '웹·앱 빌드 및 출시 패키징', handoffTo: 'mkt' },
      { id: 'marketing', advisorId: 'mkt', model: 'Claude Opus 5.5', effort: 'medium', title: '런칭 영상·SNS 포스팅 콘텐츠 제작 및 배포 준비', handoffTo: 'sales' },
      { id: 'outreach', advisorId: 'sales', model: 'Claude Opus 5.5', effort: 'medium', title: '파트너·고객 안내 메시지 및 체험 링크 정리', handoffTo: 'finops' },
      { id: 'wrapup', advisorId: 'ceo', model: 'Claude Opus 5.5', effort: 'high', title: '비용·성과 정산 및 최종 목표 완료 보고', handoffTo: null },
    ],
  },
  {
    id: 'completed',
    order: 5,
    phase: 'done',
    label: '목표 달성 완료',
    shortLabel: '완료',
    auto: true,
    steps: [],
  },
];

export const stageById = id => AUTO_STAGES.find(s => s.id === id) || AUTO_STAGES[0];

export function workspaceFileFor(todoFile = core.todoPath()) {
  return workspacePath(todoFile);
}

function readJson(file) {
  const { state, error } = readWorkspaceState(file);
  if (error) throw new Error(error);
  return state || {};
}

function writeJsonAtomic(file, data) {
  writeWorkspaceState(file, data);
}

export function buildAutoSubtasks(goalId, stageId) {
  const stage = stageById(stageId);
  return stage.steps.map((step, i) => ({
    id: `${goalId}-${stageId}-${step.id}`,
    stageId,
    advisorId: step.advisorId,
    title: step.title,
    model: step.model,
    effort: step.effort,
    status: i === 0 ? 'working' : 'queued',
    stepRatio: i === 0 ? '1/3' : '0/3',
    currentStep: i === 0 ? `${step.title} 진행 중` : '앞 단계 산출물 대기',
    artifactPreview: `## ${step.title}\n- 목표 ID: ${goalId}\n- 단계: ${stage.label}`,
    logTail: [`[배정] ${goalId} → @${step.advisorId} · ${step.title} (${step.model} ${step.effort})`],
  }));
}

export function createAutoGoalRecord({ id, itemId, title, project = '', criteria = '', slug, executionMode = 'real', now = new Date().toISOString() }) {
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('goal title is required');
  const goalId = id || `GOAL-${Date.now().toString(36).toUpperCase()}`;
  const subtasks = [
    ...buildAutoSubtasks(goalId, 'strategy_research'),
    ...buildAutoSubtasks(goalId, 'prototype_build').map(s => ({ ...s, status: 'queued', stepRatio: '0/3', currentStep: '1차 전략·조사 완료 대기' })),
    ...buildAutoSubtasks(goalId, 'full_auto_delivery').map(s => ({ ...s, status: 'queued', stepRatio: '0/3', currentStep: '프로토타입 승인 후 자동 실행' })),
  ];
  return {
    id: goalId,
    itemId: itemId || null,
    title: cleanTitle,
    project: String(project || '').trim(),
    criteria: String(criteria || '').trim(),
    ...(slug && { slug }),
    executionMode,
    fullAuto: true,
    stage: 'strategy_research',
    status: 'running',
    revision: 1,
    createdAt: now,
    updatedAt: now,
    prototypeApprovedAt: null,
    completedAt: null,
    lastFeedback: '',
    autoDecisions: [],
    subtasks,
  };
}

/**
 * Simulates one step of an active goal without executing tools.
 */
export function advanceGoalStep(goal, now = new Date().toISOString()) {
  if (!goal || goal.status === 'paused' || goal.stage === 'completed') {
    return { changed: false, event: null };
  }
  if (goal.stage === 'prototype_gate') {
    return { changed: false, waitingForHuman: true, event: null };
  }
  if (goal.status === 'blocked') return { changed: false, blocked: true, reason: goal.blockedReason, event: null };
  goal.executionMode = 'simulate';
  const stageSubs = goal.subtasks.filter(s => s.stageId === goal.stage);
  let active = stageSubs.find(s => s.status === 'working');
  if (!active) {
    active = stageSubs.find(s => s.status === 'queued');
    if (active) {
      active.status = 'working';
      active.stepRatio = '1/3';
      active.currentStep = `${active.title} 진행 중`;
      active.logTail = [...(active.logTail || []), `[시작] ${now.slice(11, 16)} @${active.advisorId} 작업 시작`];
      goal.updatedAt = now;
      return {
        changed: true,
        event: {
          advisorId: active.advisorId,
          text: `${goal.title} — ${active.title} 작업을 시작했어요.`,
        },
      };
    }
  }
  if (!active) return { changed: false, event: null };
  active.simulated = true;
  return finishStep(goal, active, now);
}

function finishStep(goal, active, now) {
  const stageSubs = goal.subtasks.filter(s => s.stageId === goal.stage);
  active.status = 'done';
  active.stepRatio = '3/3';
  active.currentStep = '산출물 인계 완료';
  active.logTail = [...(active.logTail || []), `[완료] ${now.slice(11, 16)} ${active.title} 완료`];
  const nextInStage = stageSubs.find(s => s.status === 'queued');
  goal.updatedAt = now;
  if (nextInStage) {
    nextInStage.status = 'working';
    nextInStage.stepRatio = '1/3';
    nextInStage.currentStep = `${nextInStage.title} 진행 중`;
    nextInStage.logTail = [...(nextInStage.logTail || []), `[인계] @${active.advisorId} 산출물을 받아 시작`];
    if (goal.stage === 'full_auto_delivery') {
      goal.autoDecisions.push({
        at: now,
        by: active.advisorId,
        summary: `${active.title} 완료 → @${nextInStage.advisorId} 자동 인계`,
      });
    }
    return {
      changed: true,
      event: {
        advisorId: active.advisorId,
        handoffTo: nextInStage.advisorId,
        text: `${active.title}을(를) 마쳤어요. @${nextInStage.advisorId} 다음 단계(${nextInStage.title})를 이어서 진행해 주세요.`,
      },
    };
  }
  // Current stage finished — transition to the next stage!
  if (goal.stage === 'strategy_research') {
    goal.stage = 'prototype_build';
    const firstProto = goal.subtasks.find(s => s.stageId === 'prototype_build');
    if (firstProto) {
      firstProto.status = 'working';
      firstProto.stepRatio = '1/3';
      firstProto.currentStep = `${firstProto.title} 진행 중`;
    }
    return {
      changed: true,
      stageChanged: 'prototype_build',
      event: {
        advisorId: active.advisorId,
        handoffTo: 'design',
        text: `1차 전략·정보 수집을 마쳤어요. @design @proto 2차 프로토타입 구현을 바로 시작해 주세요.`,
      },
    };
  }
  if (goal.stage === 'prototype_build') {
    goal.stage = 'prototype_gate';
    goal.status = 'waiting_approval';
    return {
      changed: true,
      stageChanged: 'prototype_gate',
      waitingForHuman: true,
      event: {
        advisorId: 'qa',
        text: `2차 프로토타입(v${goal.revision}) 구현과 1차 점검을 마쳤어요. 결정 함에서 보완 의견을 남기거나 승인해 주시면 완전 구현·출시·마케팅까지 풀 자동으로 끝낼게요.`,
      },
    };
  }
  if (goal.stage === 'full_auto_delivery') {
    goal.stage = 'completed';
    goal.status = 'done';
    goal.completedAt = now;
    return {
      changed: true,
      stageChanged: 'completed',
      completed: true,
      event: {
        advisorId: 'ceo',
        text: `목표 「${goal.title}」의 완전 구현·검증·출시·마케팅을 모두 완료했어요.`,
      },
    };
  }
  return { changed: true, event: null };
}

export function requestPrototypeRevision(goal, feedback = '', now = new Date().toISOString()) {
  if (!goal || goal.stage !== 'prototype_gate' || goal.prototypeApprovedAt) return false;
  goal.revision = (goal.revision || 1) + 1;
  goal.prototypeApprovedAt = null;
  delete goal.blockedReason;
  goal.lastFeedback = String(feedback || '').trim();
  goal.stage = 'prototype_build';
  goal.status = 'running';
  goal.updatedAt = now;
  const protoSubs = goal.subtasks.filter(s => s.stageId === 'prototype_build');
  protoSubs.forEach((s, i) => {
    delete s.evidence;
    delete s.simulated;
    delete s.blockedReason;
    delete s.prototypePending;
    s.status = i === 0 ? 'working' : 'queued';
    s.stepRatio = i === 0 ? '1/3' : '0/3';
    s.currentStep = i === 0 ? `v${goal.revision} 보완 반영 중` : '보완 산출물 대기';
    s.logTail = [...(s.logTail || []), `[보완 v${goal.revision}] ${goal.lastFeedback || '프로토타입 보완 요청 반영'}`];
  });
  return true;
}

export function approvePrototypeAndLaunch(goal, note = '', now = new Date().toISOString()) {
  if (!goal || goal.stage !== 'prototype_gate' || goal.prototypeApprovedAt) return false;
  goal.prototypeApprovedAt = now;
  if (goal.executionMode !== 'real') goal.stage = 'full_auto_delivery';
  goal.status = 'running';
  delete goal.blockedReason;
  goal.updatedAt = now;
  goal.autoDecisions.push({
    at: now,
    by: 'human',
    summary: `프로토타입 v${goal.revision} 승인${note ? ` — ${note}` : ''} → 풀 자동 구현·출시·마케팅 시작`,
  });
  const deliverySubs = goal.subtasks.filter(s => s.stageId === 'full_auto_delivery');
  deliverySubs.forEach((s, i) => {
    delete s.blockedReason;
    delete s.evidence;
    s.status = i === 0 ? 'working' : 'queued';
    s.stepRatio = i === 0 ? '1/3' : '0/3';
    s.currentStep = i === 0 ? `${s.title} 진행 중` : '앞 단계 산출물 대기';
  });
  return true;
}

export function nextActionableGoal(goals = [], { retryBlocked = false } = {}) {
  let waiting = null, retry = null, blocked = null;
  for (const goal of goals) {
    if (!goal.fullAuto || ['paused', 'done'].includes(goal.status) || goal.stage === 'completed') continue;
    const stage = goal.stage === 'prototype_gate' ? 'full_auto_delivery' : goal.stage;
    const step = goal.subtasks.find(s => s.stageId === stage && s.status !== 'done');
    if (['blocked', 'failed'].includes(goal.status) || ['blocked', 'failed'].includes(step?.status)) {
      blocked ??= { goal, action: 'blocked', stage, step };
      if (retryBlocked && goal.status !== 'failed' && step?.status === 'blocked' && retryableStops.has(step.blockedReason)) {
        if (!retry || String(goal.updatedAt || '') < String(retry.goal.updatedAt || '')) {
          retry = { goal, action: 'run-step', stage, step };
        }
      }
    } else if (stage === 'full_auto_delivery' && !goal.prototypeApprovedAt) {
      waiting ??= { goal, action: 'wait-human-prototype', stage: goal.stage };
    } else if (step) {
      return { goal, action: 'run-step', stage, step };
    }
  }
  return retry ?? waiting ?? blocked;
}

function findSdlcStore(project) {
  let dir = path.resolve(project);
  for (;;) {
    const store = path.join(dir, '.sdlc');
    if (fs.statSync(path.join(store, 'config.md'), { throwIfNoEntry: false })?.isFile()) return store;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function goalSlug(goal) {
  const rev = (goal.revision || 1) > 1 ? `-r${goal.revision}` : '';
  const title = goal.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 65 - rev.length);
  const suffix = createHash('sha256').update(goal.id).digest('hex').slice(0, 12);
  return (title || 'goal') + '-' + suffix + rev;
}

export async function ensureGoalFeature(goal, { todoFile = core.todoPath(), kit = defaultKit, runner = defaultSDLC } = {}) {
  const items = core.load(todoFile).items;
  let item = items.find(item => item.id === goal.itemId);
  const revising = goal.stage === 'prototype_build' && (goal.revision || 1) > 1;
  if (item?.done && revising) {
    goal.itemId = null;
    goal.slug = null;
    item = null;
  }
  const project = goal.project || item?.project;
  const fallbackDir = path.resolve(path.dirname(todoFile));
  const cwd = project
    ? fs.realpathSync(await core.nativePath(core.projectPath(project)))
    : (fs.existsSync(fallbackDir) ? fs.realpathSync(fallbackDir) : fallbackDir);
  if (item?.project && fs.realpathSync(await core.nativePath(core.projectPath(item.project))) !== cwd) {
    throw new Error('The linked to-do item belongs to a different project.');
  }
  const slug = goal.slug || item?.sdlc?.slug || goalSlug(goal);
  if (!core.slugPattern.test(slug)) throw new Error(`Invalid SDLC slug: ${slug}`);
  if (item?.sdlc?.slug && item.sdlc.slug !== slug) throw new Error('The linked to-do item has a different SDLC slug.');
  goal.slug = slug;
  if (project) goal.project = project;

  const store = findSdlcStore(cwd);
  const linked = Boolean(store);
  if (!linked) return { cwd, slug, linked };
  const featureExists = () => ['work', 'archive'].some(folder =>
    fs.statSync(path.join(store, folder, slug), { throwIfNoEntry: false })?.isDirectory());
  if (!featureExists()) {
    const result = await runner('bash', [path.resolve(kit, 'sdlc.sh'), 'new', slug], { cwd });
    const code = result?.exitCode ?? result?.code ?? 0;
    if (code !== 0 || !featureExists()) {
      throw Object.assign(new Error(result?.stderr || `SDLC feature was not created: ${slug}`), { code: code || null });
    }
  }
  const matched = items.find(candidate => (!revising || !candidate.done) && candidate.sdlc?.slug === slug && candidate.project === project);
  if (item && matched && item.id !== matched.id) throw new Error('The SDLC feature already has a different to-do item.');
  item ??= matched;
  if (!item) item = await core.add(todoFile, goal.title, { exactTitle: true, project, slug });
  if (!item.project) item = await core.edit(todoFile, item.id, { project });
  if (!item.sdlc?.slug) item = await core.start(todoFile, item.id, slug);
  goal.itemId = item.id;
  return { cwd, slug, linked };
}

function runnerCommand(file) {
  const env = process.env.SDLC_AUTOPILOT_RUNNER;
  const command = env ? JSON.parse(env) : core.agentConfig(file)?.autopilot?.runner;
  if (command == null && !env) return null;
  if (!Array.isArray(command) || !command.length || command.some(arg => typeof arg !== 'string' || !arg.trim())) {
    throw new Error('Autopilot runner must be a non-empty JSON array of arguments.');
  }
  return command;
}

function runPrompt({ goal, stage, step, feature, kit, artifactPath, previousArtifact }) {
  return JSON.stringify({
    title: goal.title, criteria: goal.criteria, feedback: goal.lastFeedback,
    stage: stage.id, step: step.id, task: step.title, advisor: step.advisorId, model: step.model, effort: step.effort,
    sdlcNext: `sdlc.sh next ${feature.slug}`,
    sdlcArgv: ['bash', path.resolve(kit, 'sdlc.sh'), 'next', feature.slug],
    sdlcLinked: feature.linked, previousArtifact,
    requiredArtifact: artifactPath,
    instructions: [
      'Read the project instructions. When sdlcLinked is true, run sdlcArgv and respect the SDLC gates.',
      'Work only on this step. Record the results and verification in the required Markdown artifact.',
      'If the step is blocked, explain why and exit nonzero. Preserve all human approval gates.',
      'Keep delivery local. Do not push, publish, deploy, or send external messages.',
    ],
  }, null, 2);
}

function stopStep(goal, active, reason, message, now, evidence = {}, failed = false) {
  goal.status = 'blocked';
  goal.blockedReason = active.blockedReason = reason;
  goal.updatedAt = now;
  active.status = failed ? 'failed' : 'blocked';
  active.currentStep = message;
  active.evidence = { exitCode: null, logPath: null, runner: null, verifiedAt: now, error: message, ...evidence };
  active.logTail = [...(active.logTail || []).slice(-2), message];
  return { changed: true, blocked: true, reason };
}

const closedWithoutChanges = item =>
  item?.done && item.sdlc?.state === 'DONE' && item.sdlc.action?.includes('(no-change)');

// The prototype worker removes its state file on a clean stop, including at human gates.
// Confirm the board records a shipped feature before handing the prototype to QA.
async function prototypeResult(launcher, context) {
  const { todoFile, goal, kit, active } = context;
  const item = core.load(todoFile).items.find(item => item.id === goal.itemId);
  const worker = launcher === launchPrototype && core.isPrototypeItem(item ?? {});
  if (launcher === launchPrototype && active.prototypePending && !worker) return { error: 'The launched prototype item is missing.' };
  const checkingWorker = worker && (active.prototypePending || active.prototypePending === false && item.done);
  if (checkingWorker) {
    const slug = item.sdlc.slug;
    const error = prototypeLaunchError(todoFile, slug.slice('prototype-'.length));
    if (error) return { error };
    if (fs.existsSync(path.resolve(todoFile) + '.' + slug + '.worker.json')) return 'running';
  }
  const finished = checkingWorker ? core.load(todoFile).items.find(candidate => candidate.id === item.id) : item;
  if (closedWithoutChanges(finished)) return 'no-change';
  if (checkingWorker && finished?.done && finished.sdlc?.state === 'DONE' && /^shipped\b/.test(finished.sdlc.action)) {
    return { exitCode: 0, stdout: finished.sdlc.action };
  }
  if (checkingWorker) return 'queued';
  const result = await launcher(todoFile, goal.itemId, { kit, refresh: worker, ...context });
  // A regular goal card has no reviewed prototype handoff. It can use the configured
  // step runner to build its prototype. Prototype cards keep the worker's review gate.
  if (result === 'queued' && launcher === launchPrototype && !worker) return null;
  return typeof result === 'string' && result.startsWith('failed: ')
    ? { error: result.slice('failed: '.length) } : result ?? { error: 'The prototype launcher reported no outcome.' };
}

export async function executeGoalStep(goal, {
  todoFile = core.todoPath(), kit = defaultKit, execStep, prototypeLauncher = launchPrototype,
  sdlcRunner = defaultSDLC, now,
} = {}) {
  if (!goal || goal.status === 'paused' || goal.stage === 'completed') return { changed: false, event: null };
  if (['prototype_gate', 'full_auto_delivery'].includes(goal.stage) && !goal.prototypeApprovedAt) {
    return { changed: false, waitingForHuman: true, event: null };
  }
  const stage = stageById(goal.stage === 'prototype_gate' ? 'full_auto_delivery' : goal.stage);
  const active = goal.subtasks.find(s => s.stageId === stage.id && s.status !== 'done');
  if (!active) return { changed: false, event: null };
  if (active.status === 'failed') return { changed: false, blocked: true, reason: active.blockedReason };
  goal.executionMode = 'real';
  const step = stage.steps.find(step => active.id === `${goal.id}-${stage.id}-${step.id}`);
  const timestamp = () => now ?? new Date().toISOString();
  const stop = (reason, message, evidence, failed) => stopStep(goal, active, reason, message, timestamp(), evidence, failed);
  const stopNoChange = () => stop('no-change-cannot-complete-prototype',
    'The linked card closed without changes. Prototype QA requires a built prototype.', { runner: 'prototype-worker' });
  // Older previews recorded a done step without runner evidence or a simulation marker.
  if (stage.id === 'full_auto_delivery' && goal.subtasks.some(s =>
    s !== active && (s.simulated === true || s.status === 'done' && !s.evidence))) {
    return stop('simulated-prototype-cannot-deliver', 'Real delivery requires prior steps completed by real runners.');
  }
  let runner, result;
  try {
    const feature = await ensureGoalFeature(goal, { todoFile, kit, runner: sdlcRunner });
    if ((step.id === 'proto-qa' || stage.id === 'full_auto_delivery') && goal.itemId &&
        closedWithoutChanges(core.load(todoFile).items.find(item => item.id === goal.itemId))) {
      return stopNoChange();
    }
    if (feature.linked && (step.id === 'proto-qa' || stage.id === 'full_auto_delivery')) {
      try {
        const liveStatus = await sdlcRunner('bash', [path.resolve(kit, 'sdlc.sh'), 'status', feature.slug, '--json'], { cwd: feature.cwd });
        const parsed = JSON.parse(liveStatus?.stdout || '{}');
        const liveFeat = Array.isArray(parsed.features) ? parsed.features.find(f => f.slug === feature.slug) : null;
        if (liveFeat?.state === 'DONE' && typeof liveFeat.action === 'string' && liveFeat.action.includes('(no-change)')) {
          return stopNoChange();
        }
      } catch { /* check plan below will enforce store health */ }
    }
    if (feature.linked && stage.id === 'full_auto_delivery') {
      let checked;
      try {
        checked = await sdlcRunner('bash', [path.resolve(kit, 'sdlc.sh'), 'check', 'plan', feature.slug], { cwd: feature.cwd });
      } catch (error) { checked = error; }
      const code = checked?.exitCode ?? checked?.code ?? 0;
      if (code !== 0 || checked instanceof Error) {
        if (step.id === 'implement') goal.stage = 'prototype_gate';
        const msg = (checked?.stderr || checked?.stdout || checked?.message || 'SDLC plan gate is closed.').trim().slice(-500);
        return stop('plan-gate-closed', msg, { exitCode: Number.isInteger(code) ? code : null, runner: 'sdlc.sh check plan' });
      }
    }

    const previousArtifact = goal.subtasks.slice(0, goal.subtasks.indexOf(active)).findLast(s => s.evidence?.artifactPath)?.evidence.artifactPath;
    const context = { goal, active, stage, step, feature, todoFile, kit, cwd: feature.cwd, previousArtifact };
    if (step.id === 'prototype' && goal.itemId && goal.project) {
      runner = 'prototype-worker';
      result = await prototypeResult(prototypeLauncher, context);
      if (result === 'no-change') return stopNoChange();
      if (result === 'queued') {
        // Remember an earlier dispatch so a worker resumed through the board can finish between ticks.
        if (active.prototypePending) active.prototypePending = false;
        return stop('prototype-queued', 'The prototype worker needs a workable handoff or a verified completion record.', { runner });
      }
      if (result === 'started' || result === 'running') {
        if (active.prototypePending) return { changed: false, pending: true };
        active.prototypePending = true;
        active.status = 'working';
        active.currentStep = '프로토타입 작업 실행 중';
        goal.status = 'running';
        goal.updatedAt = timestamp();
        delete active.blockedReason;
        delete active.evidence;
        delete goal.blockedReason;
        return { changed: true, pending: true };
      }
    }

    const command = result == null && !execStep ? runnerCommand(todoFile) : null;
    if (result == null && !execStep && !command) return stop('runner-unconfigured', unconfigured);
    const runRoot = path.resolve(path.dirname(todoFile), 'todo-autopilot');
    fs.mkdirSync(runRoot, { recursive: true, mode: 0o700 });
    const runDir = fs.mkdtempSync(path.join(runRoot, feature.slug + '-' + step.id + '-'));
    if (result == null) {
      runner = command?.[0] || 'execStep';
      const artifactPath = path.join(runDir, 'artifact.md');
      const prompt = runPrompt({ ...context, artifactPath });
      try {
        result = execStep ? await execStep({ ...context, prompt, artifactPath }) :
          { ...await exec(command[0], [...command.slice(1), prompt], {
            cwd: feature.cwd, env: { ...process.env, PWD: feature.cwd }, timeout: 45 * 60000,
          }), exitCode: 0 };
      } catch (error) { result = error; }
      const artifact = fs.statSync(artifactPath, { throwIfNoEntry: false });
      if (artifact?.isFile() && artifact.size > 0) {
        result = Number.isInteger(result) ? { exitCode: result, artifactPath } : { ...result, message: result?.message, artifactPath };
      } else if (command && result?.exitCode === 0) {
        result.error = 'Runner exited without writing the required artifact.';
      }
    }

    const exitCode = Number.isInteger(result) ? result : result?.exitCode ?? result?.code;
    const error = result?.error || (exitCode !== 0 ? result?.stderr?.trim() || result?.message || 'Runner did not report a successful exit.' : null);
    const logPath = path.join(runDir, 'run.log');
    fs.writeFileSync(logPath, [runner, `exit: ${exitCode ?? 'unknown'}`, result?.stdout, result?.stderr, error].filter(Boolean).join('\n') + '\n', { mode: 0o600 });
    const verifiedAt = timestamp();
    const evidence = {
      exitCode: Number.isInteger(exitCode) ? exitCode : null, logPath, runner, verifiedAt,
      error: error ? String(error).slice(-500) : null,
      ...(result?.artifactPath && { artifactPath: result.artifactPath }),
    };
    delete active.prototypePending;
    if (error) return stop('execution-failed', `Runner exit ${exitCode ?? 'unknown'}: ${evidence.error}`, evidence, true);

    active.evidence = evidence;
    delete active.simulated;
    if (evidence.artifactPath) active.artifactPreview = evidence.artifactPath;
    delete active.blockedReason;
    delete goal.blockedReason;
    goal.stage = stage.id;
    goal.status = 'running';
    return finishStep(goal, active, verifiedAt);
  } catch (error) {
    const message = (error.stderr?.trim() || error.message).slice(-500);
    return stop('execution-failed', message,
      { runner: runner || 'sdlc.sh new', exitCode: Number.isInteger(error.code) ? error.code : null }, true);
  }
}

// CLI entry point: status|next|run|tick [--file <todo.md>] [--json] [--simulate]
async function main(argv) {
  const cmd = argv[0] || 'status';
  let todoFile = core.todoPath();
  let asJson = false;
  let simulate = false;
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--file' && argv[i + 1]) { todoFile = argv[++i]; continue; }
    if (argv[i] === '--json') { asJson = true; continue; }
    if (cmd === 'tick' && argv[i] === '--simulate') { simulate = true; continue; }
    if (cmd === 'tick' && argv[i] === '--execute') continue;
    throw new Error(`unknown option: ${argv[i]}`);
  }
  todoFile = path.resolve(todoFile);
  const wsFile = workspaceFileFor(todoFile);
  const ws = readJson(wsFile);
  const goals = Array.isArray(ws.autoGoals) ? ws.autoGoals : [];

  if (cmd === 'status') {
    const out = goals.map(g => ({ id: g.id, itemId: g.itemId, title: g.title, stage: g.stage, status: g.status,
      revision: g.revision, fullAuto: g.fullAuto, slug: g.slug, executionMode: g.executionMode, blockedReason: g.blockedReason }));
    process.stdout.write(asJson ? JSON.stringify(out, null, 2) + '\n' : out.map(g => `${g.id} [${g.stage}/${g.status}] ${g.title}`).join('\n') + (out.length ? '\n' : 'No auto goals.\n'));
    return;
  }
  if (cmd === 'next') {
    const next = nextActionableGoal(goals);
    if (!next) {
      if (asJson) process.stdout.write(JSON.stringify({ status: 'idle' }) + '\n');
      process.exitCode = 30;
      return;
    }
    if (next.action === 'wait-human-prototype') {
      process.stdout.write(JSON.stringify({ status: 'waiting_prototype_approval', goalId: next.goal.id, itemId: next.goal.itemId, title: next.goal.title, revision: next.goal.revision }) + '\n');
      process.exitCode = 10;
      return;
    }
    const blocked = next.action === 'blocked';
    process.stdout.write(JSON.stringify({ status: blocked ? 'blocked' : 'workable', goalId: next.goal.id, itemId: next.goal.itemId, stage: next.stage, step: next.step, reason: next.goal.blockedReason ?? next.step?.blockedReason }) + '\n');
    if (blocked) process.exitCode = 20;
    return;
  }
  if (cmd === 'tick' || cmd === 'run') {
    const next = nextActionableGoal(goals, { retryBlocked: !simulate });
    if (next?.action === 'blocked') {
      process.stdout.write(JSON.stringify({ ticked: false, blocked: true, reason: next.goal.blockedReason ?? next.step?.blockedReason ?? 'blocked' }) + '\n');
      process.exitCode = 20;
      return;
    }
    if (!next || next.action !== 'run-step') {
      process.stdout.write(JSON.stringify({ ticked: false, reason: next ? next.action : 'idle' }) + '\n');
      process.exitCode = next ? 10 : 30;
      return;
    }
    const lock = wsFile + '.autopilot.lock';
    const owner = path.join(lock, 'pid');
    try { fs.mkdirSync(lock); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let reason = 'autopilot-busy';
      try {
        const pid = Number(fs.readFileSync(owner, 'utf8'));
        if (Number.isSafeInteger(pid) && pid > 0) process.kill(pid, 0);
      } catch (error) {
        // A killed CLI can leave a runner or project changes behind. Preserve the lock for inspection.
        if (error.code === 'ESRCH') reason = 'autopilot-interrupted';
      }
      process.stdout.write(JSON.stringify({ ticked: false, reason, lock }) + '\n');
      process.exitCode = 20;
      return;
    }
    try {
      fs.writeFileSync(owner, String(process.pid), { mode: 0o600 });
      await tick(wsFile, todoFile, next.goal.id, simulate);
    } finally {
      fs.rmSync(owner, { force: true });
      fs.rmdirSync(lock);
    }
    return;
  }
  throw new Error(`unknown command: ${cmd}`);
}

async function tick(wsFile, todoFile, goalId, simulate) {
  const ws = readJson(wsFile);
  const next = nextActionableGoal(ws.autoGoals, { retryBlocked: !simulate });
  if (next?.goal.id !== goalId || next.action !== 'run-step') {
    process.stdout.write(JSON.stringify({ ticked: false, reason: 'workspace-changed' }) + '\n');
    process.exitCode = 20;
    return;
  }
  const original = JSON.stringify(next.goal);
  const res = simulate ? advanceGoalStep(next.goal) : await executeGoalStep(next.goal, { todoFile });
  if (res.changed) {
    const latest = readJson(wsFile);
    const index = latest.autoGoals?.findIndex(goal => goal.id === goalId);
    if (JSON.stringify(latest.autoGoals?.[index]) !== original) throw new Error('The goal changed during execution. Review the run evidence before retrying.');
    latest.autoGoals[index] = next.goal;
    if (res.event) {
      latest.rooms = Array.isArray(latest.rooms) ? latest.rooms : [];
      let goalRoom = latest.rooms.find(r => r.id === 'goals');
      if (!goalRoom) {
        goalRoom = { id: 'goals', name: '#목표', purpose: '목표만 등록하면 1차 전략·조사 → 2차 프로토타입 후 승인 시 구현·출시·마케팅까지 풀 자동 진행', members: ['ceo', 'rnd', 'pm', 'design', 'proto', 'it', 'qa', 'mkt', 'sales', 'finops'], unread: 0, messages: [] };
        latest.rooms.unshift(goalRoom);
      }
      goalRoom.messages.push({ id: `auto-${Date.now()}`, advisorId: res.event.advisorId, handoffTo: res.event.handoffTo || null, from: 'bot', at: new Date().toTimeString().slice(0, 5), text: res.event.text });
    }
    writeJsonAtomic(wsFile, latest);
    if (next.goal.itemId && fs.existsSync(todoFile)) {
      try {
        if (res.stageChanged === 'prototype_gate') {
          await core.wait(todoFile, next.goal.itemId, `프로토타입(v${next.goal.revision})을 검토해 주세요. 승인하면 구현·출시·마케팅까지 풀 자동으로 완료해요.`);
        } else if (res.completed && !simulate) {
          await core.done(todoFile, next.goal.itemId, '풀 자동 목표 달성 완료 (구현·검증·출시·마케팅)', 'agent');
        }
      } catch { /* item may have been manually closed or removed */ }
    }
  }
  process.stdout.write(JSON.stringify({ ticked: res.changed, goalId, stage: next.goal.stage, status: next.goal.status,
    event: res.event, blocked: res.blocked, pending: res.pending, reason: res.reason }) + '\n');
  if (res.blocked) process.exitCode = 20;
  else if (res.waitingForHuman && !res.changed) process.exitCode = 10;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(err => {
    process.stderr.write(`${err.message}\n`);
    process.exit(2);
  });
}
