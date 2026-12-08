import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  createAutoGoalRecord,
  advanceGoalStep,
  requestPrototypeRevision,
  approvePrototypeAndLaunch,
  nextActionableGoal,
  ensureGoalFeature,
  executeGoalStep,
} from '../todo/autopilot.mjs';
import * as core from '../todo/core.mjs';

const script = fileURLToPath(new URL('../todo/autopilot.mjs', import.meta.url));
const verifiedAt = '2026-01-01T09:00:00.000Z';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sdlc-autopilot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const todoFile = join(dir, 'todo.md');
  const wsFile = join(dir, 'workspace.json');
  const env = { ...process.env, SDLC_TODO_WORKSPACE: wsFile, SDLC_TODO_AGENT: join(dir, 'todo-agent.json') };
  delete env.SDLC_AUTOPILOT_RUNNER;
  return {
    dir, todoFile, env,
    save: (...goals) => writeFileSync(wsFile, JSON.stringify({ version: 1, autoGoals: goals, rooms: [] })),
    read: () => JSON.parse(readFileSync(wsFile, 'utf8')),
    cli(...args) {
      const run = spawnSync(process.execPath, [script, ...args, '--file', todoFile, '--json'], { env, encoding: 'utf8', timeout: 150000 });
      if (run.error) throw run.error;
      return run;
    },
  };
}

function setupProject(dir) {
  const project = join(dir, 'project with spaces');
  mkdirSync(join(project, '.sdlc'), { recursive: true });
  writeFileSync(join(project, '.sdlc/config.md'), 'human_gates: intent plan\n');
  return project;
}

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

test('CLI simulation keeps the legacy workspace handoff and to-do approval wait', async t => {
  const { todoFile, cli, save, read } = fixture(t);
  await core.add(todoFile, '목표 자동 실행 검증', { by: 'human' });
  const item = core.load(todoFile).items[0];
  const goal = createAutoGoalRecord({ id: 'GOAL-CLI', itemId: item.id, title: '목표 자동 실행 검증' });
  // Position at last step of prototype_build so one tick reaches prototype_gate
  for (let i = 0; i < 6; i++) advanceGoalStep(goal);
  assert.equal(goal.stage, 'prototype_build');
  save(goal);
  const run = cli('tick', '--simulate');
  assert.equal(run.status, 0, run.stderr);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.ticked, true);
  assert.equal(parsed.stage, 'prototype_gate');
  const updatedItem = core.load(todoFile).items[0];
  assert.equal(updatedItem.status, 'waiting', 'todo.md item must move to waiting at prototype gate');
  const wsAfter = read();
  assert.equal(wsAfter.autoGoals[0].executionMode, 'simulate');
  assert.equal(wsAfter.autoGoals[0].subtasks[6].simulated, true);
  assert.equal(wsAfter.autoGoals[0].subtasks[6].evidence, undefined);
  assert.equal(wsAfter.rooms[0].id, 'goals', 'posts handoff into #목표 room');
  assert.ok(wsAfter.rooms[0].messages[0].at, 'room message uses at timestamp');
  assert.equal(wsAfter.plansByItemId, undefined, 'does not duplicate goal subtasks into plansByItemId');
});

test('real delivery rejects simulated prototype steps with exit 20', t => {
  const { cli, save, read, env, dir } = fixture(t);
  const marker = join(dir, 'runner-started');
  env.SDLC_AUTOPILOT_RUNNER = JSON.stringify([
    process.execPath, '-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'started')`, '--',
  ]);
  for (const mode of ['simulate', 'real', 'legacy']) {
    const goal = createAutoGoalRecord({ title: 'Preview only' });
    for (let i = 0; i < 7; i++) advanceGoalStep(goal);
    assert.equal(approvePrototypeAndLaunch(goal), true);
    if (mode !== 'simulate') goal.executionMode = 'real';
    if (mode === 'legacy') for (const step of goal.subtasks) delete step.simulated;
    save(goal);
    const result = cli('tick');
    assert.equal(result.status, 20, result.stderr);
    assert.equal(JSON.parse(result.stdout).reason, 'simulated-prototype-cannot-deliver');
    assert.equal(read().autoGoals[0].subtasks[7].status, 'blocked');
    assert.equal(existsSync(marker), false);
  }
});

test('the CLI schedules runnable goals behind blocked, failed, and waiting goals', t => {
  const { cli, save, read } = fixture(t);
  const goals = ['BLOCKED', 'FAILED', 'BLOCKED-STEP', 'FAILED-STEP', 'WAITING', 'READY']
    .map(id => createAutoGoalRecord({ id, title: id }));
  goals[0].status = 'blocked';
  Object.assign(goals[0].subtasks[0], { status: 'blocked', blockedReason: 'runner-unconfigured' });
  goals[1].status = 'failed';
  goals[2].subtasks[0].status = 'blocked';
  goals[3].subtasks[0].status = 'failed';
  goals[4].stage = 'prototype_gate';
  assert.equal(nextActionableGoal(goals.slice(0, -1)).action, 'wait-human-prototype');
  assert.equal(nextActionableGoal(goals, { retryBlocked: true }).goal.id, 'READY');
  save(...goals);
  assert.equal(JSON.parse(cli('next').stdout).goalId, 'READY');
  const tick = cli('tick', '--simulate');
  assert.equal(tick.status, 0, tick.stderr);
  assert.equal(JSON.parse(tick.stdout).goalId, 'READY');
  assert.equal(read().autoGoals[5].subtasks[0].status, 'done');
});

test('unconfigured real ticks block and report exit 20 without completing a step', t => {
  const { cli, env, save, read } = fixture(t);
  for (const args of [['run'], ['tick'], ['tick', '--execute']]) {
    save(createAutoGoalRecord({ id: 'GOAL-NO-RUNNER', title: 'Notifications' }));
    const run = cli(...args);
    assert.equal(run.status, 20, run.stderr);
    assert.equal(JSON.parse(run.stdout).reason, 'runner-unconfigured');
    const [goal] = read().autoGoals;
    assert.equal(goal.executionMode, 'real');
    assert.equal(goal.status, 'blocked');
    assert.equal(goal.subtasks[0].status, 'blocked');
    assert.match(goal.subtasks[0].currentStep, /실행기 미설정/);
    assert.equal(goal.subtasks[0].evidence.exitCode, null);
    assert.ok(goal.subtasks.every(s => s.status !== 'done'));
    assert.equal(cli('next').status, 20);
    assert.equal(JSON.parse(cli('status').stdout)[0].blockedReason, 'runner-unconfigured');
  }
  env.SDLC_AUTOPILOT_RUNNER = JSON.stringify([process.execPath, '-e',
    "require('node:fs').writeFileSync(JSON.parse(process.argv.at(-1)).requiredArtifact, 'Verified output')", '--']);
  const resumed = cli('tick');
  assert.equal(resumed.status, 0, resumed.stdout || resumed.stderr);
  assert.equal(read().autoGoals[0].subtasks[0].status, 'done');
});

test('CLI invokes configured argv in the project and hands verified artifacts to the next step', t => {
  const { dir, env, todoFile, cli, save, read } = fixture(t);
  const project = setupProject(dir);
  const runner = join(dir, 'runner fixture.mjs');
  writeFileSync(runner, [
    "import { writeFileSync } from 'node:fs';",
    'const prompt = JSON.parse(process.argv.at(-1));',
    'writeFileSync(prompt.requiredArtifact, JSON.stringify({ cwd: process.cwd(), prompt, arg: process.argv[2] }));',
    "console.log('Finished the requested step');",
  ].join('\n'));
  const command = [process.execPath, runner, 'argument with spaces'];
  writeFileSync(env.SDLC_TODO_AGENT, JSON.stringify({ autopilot: { runner: command } }));
  save(createAutoGoalRecord({ id: 'GOAL-PASS', title: 'Notifications', criteria: 'Show unread items', project }));

  const first = cli('run');
  assert.equal(first.status, 0, first.stderr || read().autoGoals[0].subtasks[0].evidence?.error || first.stdout);
  const [goal] = read().autoGoals;
  const [finished, next] = goal.subtasks;
  assert.equal(finished.status, 'done');
  assert.equal(finished.stepRatio, '3/3');
  assert.equal(finished.evidence.exitCode, 0);
  assert.match(readFileSync(finished.evidence.logPath, 'utf8'), /Finished the requested step/);
  const { cwd, prompt, arg } = JSON.parse(readFileSync(finished.evidence.artifactPath, 'utf8'));
  assert.equal(realpathSync(cwd), realpathSync(project));
  assert.equal(arg, 'argument with spaces');
  assert.equal(prompt.title, goal.title);
  assert.equal(prompt.criteria, goal.criteria);
  assert.equal(prompt.stage, 'strategy_research');
  assert.equal(prompt.step, 'strategy');
  assert.equal(prompt.sdlcNext, `sdlc.sh next ${goal.slug}`);
  assert.equal(prompt.requiredArtifact, finished.evidence.artifactPath);
  assert.ok(existsSync(join(project, '.sdlc', 'work', goal.slug, 'intent.md')));
  assert.deepEqual(core.load(todoFile).items.map(i => [i.id, i.sdlc.slug]), [[goal.itemId, goal.slug]]);
  assert.equal(next.status, 'working');

  writeFileSync(env.SDLC_TODO_AGENT, '{}');
  env.SDLC_AUTOPILOT_RUNNER = JSON.stringify(command);
  const second = cli('tick');
  assert.equal(second.status, 0, second.stderr || second.stdout);
  const research = read().autoGoals[0].subtasks[1];
  const handoff = JSON.parse(readFileSync(research.evidence.artifactPath, 'utf8'));
  assert.equal(handoff.prompt.previousArtifact, finished.evidence.artifactPath);
  assert.equal(core.load(todoFile).items.length, 1, 'reuses the existing SDLC feature and card');
});

test('failed real runners leave exit and stderr evidence and never start the next step', t => {
  const { cli, env, save, read } = fixture(t);
  env.SDLC_AUTOPILOT_RUNNER = JSON.stringify([process.execPath, '-e', "console.error('runner failed'); process.exit(7);", '--']);
  save(createAutoGoalRecord({ id: 'GOAL-FAIL', title: 'Notifications' }));
  const run = cli('tick');
  assert.equal(run.status, 20, run.stderr);
  const [goal] = read().autoGoals;
  const [failed, next] = goal.subtasks;
  assert.equal(goal.status, 'blocked');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.evidence.exitCode, 7);
  assert.match(failed.logTail.at(-1), /exit 7: runner failed/);
  assert.match(readFileSync(failed.evidence.logPath, 'utf8'), /runner failed/);
  assert.equal(next.status, 'queued');
  assert.equal(JSON.parse(cli('tick').stdout).ticked, false);
  assert.deepEqual(read().autoGoals[0], goal);
});

test('the CLI preserves a live lock and identifies a lock left by an interrupted invocation', t => {
  const { cli, save, dir, read } = fixture(t);
  const goal = createAutoGoalRecord({ id: 'GOAL-LOCK', title: 'Notifications' });
  save(goal);
  const lock = join(dir, 'workspace.json.autopilot.lock');
  mkdirSync(lock);
  const owner = join(lock, 'pid');
  writeFileSync(owner, String(process.pid));
  const live = cli('tick');
  assert.equal(live.status, 20);
  assert.equal(JSON.parse(live.stdout).reason, 'autopilot-busy');
  const finished = spawnSync(process.execPath, ['-e', 'process.exit(0)']);
  assert.equal(finished.status, 0);
  writeFileSync(owner, String(finished.pid));
  const interrupted = cli('tick');
  assert.equal(interrupted.status, 20);
  assert.deepEqual(JSON.parse(interrupted.stdout), { ticked: false, reason: 'autopilot-interrupted', lock });
  assert.deepEqual(read().autoGoals[0], goal, 'never repeats work with an unknown outcome');
});

test('a configured runner must produce the requested artifact even when it exits zero', t => {
  const { cli, env, save, read } = fixture(t);
  env.SDLC_AUTOPILOT_RUNNER = JSON.stringify([process.execPath, '-e', 'process.exit(0)', '--']);
  save(createAutoGoalRecord({ id: 'GOAL-EMPTY', title: 'Notifications' }));
  assert.equal(cli('tick').status, 20);
  const [first, next] = read().autoGoals[0].subtasks;
  assert.equal(first.status, 'failed');
  assert.equal(first.evidence.exitCode, 0);
  assert.match(first.evidence.error, /required artifact/);
  assert.equal(next.status, 'queued');
});

test('real execution waits for prototype completion and both approval gates before delivery', async t => {
  const { dir, todoFile } = fixture(t);
  const root = setupProject(dir);
  const project = join(root, 'packages', 'ui');
  mkdirSync(project, { recursive: true });
  const item = await core.add(todoFile, 'Prototype goal', { project });
  const goal = createAutoGoalRecord({ id: 'GOAL-PROTO', slug: 'project-proto', itemId: item.id, project, title: item.title });
  await ensureGoalFeature(goal, { todoFile });
  assert.ok(existsSync(join(root, '.sdlc', 'work', goal.slug, 'intent.md')));
  assert.notEqual(goal.itemId, item.id, 'starting SDLC updates the stored card id');
  assert.deepEqual(core.load(todoFile).items.map(i => [i.id, i.sdlc.slug]), [[goal.itemId, goal.slug]]);
  const calls = [];
  const execStep = async ({ step, artifactPath }) => {
    calls.push(step.id);
    writeFileSync(artifactPath, '# Verified output\n');
    return { exitCode: 0, stdout: 'Verified output' };
  };
  let workerRunning = true;
  const prototypeLauncher = async (file, id, { cwd }) => {
    assert.equal(file, todoFile);
    assert.equal(id, goal.itemId);
    assert.equal(cwd, realpathSync(project));
    return workerRunning ? 'started' : { exitCode: 0, stdout: 'Prototype built' };
  };
  const options = { todoFile, execStep, prototypeLauncher, now: verifiedAt };
  for (let i = 0; i < 5; i++) assert.equal((await executeGoalStep(goal, options)).changed, true);
  assert.deepEqual(calls, ['strategy', 'research', 'spec', 'budget', 'design']);
  assert.deepEqual(await executeGoalStep(goal, options), { changed: true, pending: true });
  assert.equal(goal.subtasks[5].status, 'working');
  assert.equal(goal.subtasks[6].status, 'queued');
  workerRunning = false;
  assert.equal((await executeGoalStep(goal, options)).changed, true);
  const prototype = goal.subtasks[5];
  assert.equal(prototype.status, 'done');
  assert.equal(prototype.evidence.verifiedAt, verifiedAt);
  assert.equal(prototype.evidence.runner, 'prototype-worker');
  assert.match(readFileSync(prototype.evidence.logPath, 'utf8'), /Prototype built/);
  assert.equal((await executeGoalStep(goal, options)).stageChanged, 'prototype_gate');
  assert.equal((await executeGoalStep(goal, options)).waitingForHuman, true);
  assert.equal(calls.at(-1), 'proto-qa');

  assert.equal(approvePrototypeAndLaunch(goal, 'Reviewed', verifiedAt), true);
  const approved = structuredClone(goal);
  assert.equal(approvePrototypeAndLaunch(goal, 'Repeated'), false);
  assert.equal(requestPrototypeRevision(goal, 'Too late'), false);
  assert.deepEqual(goal, approved);
  const denied = await executeGoalStep(goal, options);
  assert.equal(denied.reason, 'plan-gate-closed', 'the real SDLC plan check still refuses');
  assert.equal(goal.stage, 'prototype_gate');
  assert.equal(calls.at(-1), 'proto-qa');
  const sdlcRunner = (program, args, { cwd }) => {
    assert.equal(program, 'bash');
    assert.deepEqual(args.slice(1), ['check', 'plan', goal.slug]);
    assert.equal(cwd, realpathSync(project));
    return { exitCode: 0 };
  };
  assert.equal((await executeGoalStep(goal, { ...options, sdlcRunner })).changed, true);
  assert.equal(goal.stage, 'full_auto_delivery');
  assert.equal(calls.at(-1), 'implement');
  assert.equal(goal.subtasks[7].status, 'done');
  assert.equal(goal.subtasks[8].status, 'working');
});

test('a project symlink outside the repo still finds the nested SDLC plan gate', async t => {
  const { dir, todoFile } = fixture(t);
  const root = setupProject(dir);
  const nested = join(root, 'packages', 'ui');
  mkdirSync(nested, { recursive: true });
  const project = join(dir, 'linked-ui');
  symlinkSync(nested, project, 'junction');
  const goal = createAutoGoalRecord({ title: 'Linked project', project });
  goal.stage = 'full_auto_delivery';
  goal.prototypeApprovedAt = verifiedAt;
  const result = await executeGoalStep(goal, { todoFile, execStep: () => assert.fail('must enforce the SDLC plan gate') });
  assert.equal(result.reason, 'plan-gate-closed');
  assert.ok(existsSync(join(root, '.sdlc', 'work', goal.slug, 'intent.md')));
});

test('default worker preserves the reviewed handoff requirement', async t => {
  const { dir: project, todoFile } = fixture(t);
  const slug = 'prototype-12345678-1234-4234-8234-123456789abc';
  const item = await core.add(todoFile, 'Prototype goal', { project, slug });
  const goal = createAutoGoalRecord({ itemId: item.id, project, title: item.title });
  for (let i = 0; i < 5; i++) advanceGoalStep(goal);
  const result = await executeGoalStep(goal, { todoFile, execStep: () => assert.fail('must keep the review gate') });
  assert.equal(result.reason, 'prototype-queued', goal.subtasks[5].currentStep);
  assert.equal(goal.subtasks[5].status, 'blocked');
  assert.equal(goal.subtasks[6].status, 'queued');

  await core.wait(todoFile, item.id, 'Approve intent');
  goal.subtasks[5].prototypePending = true;
  const pendingGate = await executeGoalStep(goal, { todoFile });
  assert.equal(pendingGate.reason, 'prototype-queued');
  assert.equal(goal.subtasks[5].status, 'blocked', 'clean worker stop at an SDLC gate is not completion');
  assert.equal(goal.subtasks[5].prototypePending, false);
  assert.equal(goal.subtasks[6].status, 'queued');

  await core.update(todoFile, item.id, row => {
    Object.assign(row.sdlc, { state: 'DONE', phase: 'done', action: 'shipped (no-change) fixture' });
    row.done = true;
  });
  const noChange = await executeGoalStep(goal, { todoFile });
  assert.equal(noChange.reason, 'no-change-cannot-complete-prototype');
  assert.equal(goal.subtasks[5].status, 'blocked');
  assert.equal(goal.subtasks[6].status, 'queued');

  const legacy = structuredClone(goal);
  legacy.subtasks[5].status = 'done';
  legacy.subtasks[6].status = 'working';
  const qa = await executeGoalStep(legacy, { todoFile, execStep: () => assert.fail('must not start prototype QA') });
  assert.equal(qa.reason, 'no-change-cannot-complete-prototype');
  assert.equal(legacy.subtasks[6].status, 'blocked');

  await core.update(todoFile, item.id, row => {
    row.sdlc.action = 'shipped fixture';
  });
  await executeGoalStep(goal, { todoFile });
  assert.equal(goal.subtasks[5].status, 'done');
  assert.equal(goal.subtasks[5].evidence.exitCode, 0);
  assert.equal(goal.subtasks[6].status, 'working');
});
