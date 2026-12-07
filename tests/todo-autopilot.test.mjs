import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  createAutoGoalRecord,
  advanceGoalStep,
  requestPrototypeRevision,
  approvePrototypeAndLaunch,
  nextActionableGoal,
} from '../todo/autopilot.mjs';
import * as core from '../todo/core.mjs';

test('full-auto goal progresses phase 1 -> phase 2 -> stops strictly at human prototype gate -> after approval completes full delivery', () => {
  const goal = createAutoGoalRecord({ id: 'GOAL-1', itemId: 'item01', title: '신규 알림 기능 출시' });
  assert.equal(goal.stage, 'strategy_research');
  assert.equal(goal.status, 'running');

  // Advance through strategy_research (4 steps) + prototype_build (3 steps)
  let guard = 0;
  while (goal.stage !== 'prototype_gate' && guard < 20) {
    const res = advanceGoalStep(goal);
    assert.equal(res.changed, true);
    guard++;
  }
  assert.equal(goal.stage, 'prototype_gate', 'must stop at prototype_gate for human review');
  assert.equal(goal.status, 'waiting_approval');

  // Trying to advance without human approval must refuse to bypass gate
  const blocked = advanceGoalStep(goal);
  assert.equal(blocked.changed, false);
  assert.equal(blocked.waitingForHuman, true);
  assert.equal(nextActionableGoal([goal])?.action, 'wait-human-prototype');

  // Request a prototype revision -> loops cleanly back to prototype_build with revision 2
  assert.equal(requestPrototypeRevision(goal, '모바일 하단 버튼 간격을 넓혀 주세요'), true);
  assert.equal(goal.stage, 'prototype_build');
  assert.equal(goal.revision, 2);
  while (goal.stage !== 'prototype_gate') advanceGoalStep(goal);
  assert.equal(goal.stage, 'prototype_gate');

  // Human approves prototype -> unlocks full_auto_delivery through completion
  assert.equal(approvePrototypeAndLaunch(goal, '승인합니다'), true);
  assert.equal(goal.stage, 'full_auto_delivery');
  assert.ok(goal.prototypeApprovedAt);

  let deliverySteps = 0;
  while (goal.stage !== 'completed' && deliverySteps < 20) {
    const res = advanceGoalStep(goal);
    assert.equal(res.changed, true);
    deliverySteps++;
  }
  assert.equal(goal.stage, 'completed');
  assert.equal(goal.status, 'done');
  assert.ok(goal.completedAt);
  assert.ok(goal.autoDecisions.length >= 2, 'records approval and internal handoff decisions');
});

test('autopilot CLI ticks workspace.json and syncs prototype wait & completion into todo.md', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-autopilot-'));
  try {
    const todoFile = join(dir, 'todo.md');
    const wsFile = join(dir, 'workspace.json');
    await core.add(todoFile, '목표 자동 실행 검증', { by: 'human' });
    const item = core.load(todoFile).items[0];
    const goal = createAutoGoalRecord({ id: 'GOAL-CLI', itemId: item.id, title: '목표 자동 실행 검증' });
    // Position at last step of prototype_build so one tick reaches prototype_gate
    for (let i = 0; i < 6; i++) advanceGoalStep(goal);
    assert.equal(goal.stage, 'prototype_build');
    writeFileSync(wsFile, JSON.stringify({ version: 1, autoGoals: [goal], rooms: [] }, null, 2));

    const autopilotScript = fileURLToPath(new URL('../todo/autopilot.mjs', import.meta.url));
    const out = execFileSync(process.execPath, [autopilotScript, 'tick', '--file', todoFile], {
      env: { ...process.env, SDLC_TODO_WORKSPACE: wsFile },
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out);
    assert.equal(parsed.ticked, true);
    assert.equal(parsed.stage, 'prototype_gate');
    const updatedItem = core.load(todoFile).items[0];
    assert.equal(updatedItem.status, 'waiting', 'todo.md item must move to waiting at prototype gate');
    const wsAfter = JSON.parse(readFileSync(wsFile, 'utf8'));
    assert.equal(wsAfter.rooms[0].id, 'goals', 'posts handoff into #목표 room');
    assert.ok(wsAfter.rooms[0].messages[0].at, 'room message uses at timestamp');
    assert.equal(wsAfter.plansByItemId, undefined, 'does not duplicate goal subtasks into plansByItemId');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
