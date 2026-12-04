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
import { fileURLToPath } from 'node:url';
import * as core from './core.mjs';
import { readWorkspaceState, writeWorkspaceState, workspacePath } from './workspace-store.mjs';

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
      { id: 'budget', advisorId: 'finops', model: 'GPT-6.2 Sol', effort: 'high', title: '토큰·모델 예산 상한 배분', handoffTo: 'design' },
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
      { id: 'proto-qa', advisorId: 'qa', model: 'GPT-6.2 Sol', effort: 'high', title: '프로토타입 1차 동작·접근성 점검', handoffTo: null },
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
      { id: 'implement', advisorId: 'it', model: 'GPT-6.2 Sol', effort: 'high', title: '본 구현 · 보안 · 인프라 구성', handoffTo: 'qa' },
      { id: 'verify', advisorId: 'qa', model: 'GPT-6.2 Sol', effort: 'high', title: '자동 검증 및 독립 릴리스 심사 판정', handoffTo: 'it' },
      { id: 'release', advisorId: 'it', model: 'GPT-6.2 Sol', effort: 'high', title: '웹·앱 빌드 및 출시 패키징', handoffTo: 'mkt' },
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

export function createAutoGoalRecord({ id, itemId, title, project = '', criteria = '', now = new Date().toISOString() }) {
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
 * Advances one concrete step of an active full-auto goal.
 * Strictly stops at `prototype_gate` until `approvePrototype(goal)` is called by the human.
 */
export function advanceGoalStep(goal, now = new Date().toISOString()) {
  if (!goal || goal.status === 'paused' || goal.stage === 'completed') {
    return { changed: false, event: null };
  }
  if (goal.stage === 'prototype_gate') {
    return { changed: false, waitingForHuman: true, event: null };
  }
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
  if (active) {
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
  }
  return { changed: false, event: null };
}

export function requestPrototypeRevision(goal, feedback = '', now = new Date().toISOString()) {
  if (!goal || goal.stage !== 'prototype_gate') return false;
  goal.revision = (goal.revision || 1) + 1;
  goal.lastFeedback = String(feedback || '').trim();
  goal.stage = 'prototype_build';
  goal.status = 'running';
  goal.updatedAt = now;
  const protoSubs = goal.subtasks.filter(s => s.stageId === 'prototype_build');
  protoSubs.forEach((s, i) => {
    s.status = i === 0 ? 'working' : 'queued';
    s.stepRatio = i === 0 ? '1/3' : '0/3';
    s.currentStep = i === 0 ? `v${goal.revision} 보완 반영 중` : '보완 산출물 대기';
    s.logTail = [...(s.logTail || []), `[보완 v${goal.revision}] ${goal.lastFeedback || '프로토타입 보완 요청 반영'}`];
  });
  return true;
}

export function approvePrototypeAndLaunch(goal, note = '', now = new Date().toISOString()) {
  if (!goal || goal.stage !== 'prototype_gate') return false;
  goal.prototypeApprovedAt = now;
  goal.stage = 'full_auto_delivery';
  goal.status = 'running';
  goal.updatedAt = now;
  goal.autoDecisions.push({
    at: now,
    by: 'human',
    summary: `프로토타입 v${goal.revision} 승인${note ? ` — ${note}` : ''} → 풀 자동 구현·출시·마케팅 시작`,
  });
  const deliverySubs = goal.subtasks.filter(s => s.stageId === 'full_auto_delivery');
  deliverySubs.forEach((s, i) => {
    s.status = i === 0 ? 'working' : 'queued';
    s.stepRatio = i === 0 ? '1/3' : '0/3';
    s.currentStep = i === 0 ? `${s.title} 진행 중` : '앞 단계 산출물 대기';
  });
  return true;
}

export function nextActionableGoal(goals = []) {
  for (const goal of goals) {
    if (!goal.fullAuto || goal.status === 'paused' || goal.stage === 'completed') continue;
    if (goal.stage === 'prototype_gate') {
      return { goal, action: 'wait-human-prototype', stage: goal.stage };
    }
    const step = goal.subtasks.find(s => s.stageId === goal.stage && (s.status === 'working' || s.status === 'queued'));
    return { goal, action: 'run-step', stage: goal.stage, step };
  }
  return null;
}

// CLI entry point: `node todo/autopilot.mjs status|next|tick [--file <todo.md>] [--json]`
async function main(argv) {
  const cmd = argv[0] || 'status';
  let todoFile = core.todoPath();
  let asJson = false;
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--file' && argv[i + 1]) { todoFile = argv[++i]; continue; }
    if (argv[i] === '--json') { asJson = true; continue; }
  }
  const wsFile = workspaceFileFor(todoFile);
  const ws = readJson(wsFile);
  const goals = Array.isArray(ws.autoGoals) ? ws.autoGoals : [];

  if (cmd === 'status') {
    const out = goals.map(g => ({ id: g.id, itemId: g.itemId, title: g.title, stage: g.stage, status: g.status, revision: g.revision, fullAuto: g.fullAuto }));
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
    process.stdout.write(JSON.stringify({ status: 'workable', goalId: next.goal.id, itemId: next.goal.itemId, stage: next.stage, step: next.step }) + '\n');
    return;
  }
  if (cmd === 'tick') {
    const next = nextActionableGoal(goals);
    if (!next || next.action !== 'run-step') {
      process.stdout.write(JSON.stringify({ ticked: false, reason: next ? next.action : 'idle' }) + '\n');
      process.exitCode = next ? 10 : 30;
      return;
    }
    const res = advanceGoalStep(next.goal);
    if (res.changed) {
      if (res.event) {
        ws.rooms = Array.isArray(ws.rooms) ? ws.rooms : [];
        let goalRoom = ws.rooms.find(r => r.id === 'goals');
        if (!goalRoom) {
          goalRoom = { id: 'goals', name: '#목표', purpose: '목표만 등록하면 1차 전략·조사 → 2차 프로토타입 후 승인 시 구현·출시·마케팅까지 풀 자동 진행', members: ['ceo', 'rnd', 'pm', 'design', 'proto', 'it', 'qa', 'mkt', 'sales', 'finops'], unread: 0, messages: [] };
          ws.rooms.unshift(goalRoom);
        }
        goalRoom.messages.push({ id: `auto-${Date.now()}`, advisorId: res.event.advisorId, handoffTo: res.event.handoffTo || null, from: 'bot', at: new Date().toTimeString().slice(0, 5), text: res.event.text });
      }
      if (next.goal.itemId && fs.existsSync(todoFile)) {
        try {
          if (res.stageChanged === 'prototype_gate') {
            await core.wait(todoFile, next.goal.itemId, `프로토타입(v${next.goal.revision})을 검토해 주세요. 승인하면 구현·출시·마케팅까지 풀 자동으로 완료해요.`);
          } else if (res.completed) {
            await core.done(todoFile, next.goal.itemId, '풀 자동 목표 달성 완료 (구현·검증·출시·마케팅)', 'agent');
          }
        } catch { /* item may have been manually closed or removed */ }
      }
      ws.autoGoals = goals;
      writeJsonAtomic(wsFile, ws);
    }
    process.stdout.write(JSON.stringify({ ticked: res.changed, goalId: next.goal.id, stage: next.goal.stage, status: next.goal.status, event: res.event }) + '\n');
    return;
  }
  throw new Error(`unknown command: ${cmd}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(err => {
    process.stderr.write(`${err.message}\n`);
    process.exit(2);
  });
}
