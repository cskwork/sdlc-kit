import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { workspaceLease, recordOf, saveRecord } from '../todo/prototype-worker.mjs';
import { factoryRequest } from '../todo/factory.mjs';
import * as core from '../todo/core.mjs';

const kit = fileURLToPath(new URL('../', import.meta.url));
const adapter = String.raw`
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
const {folder, step, goal} = JSON.parse(process.argv[2]);
const write = (file, text) => fs.writeFileSync(path.join(folder, file),text);
const git = (...args) => execFileSync('git',args,{encoding:'utf8'}).trim();
fs.appendFileSync(path.resolve('../steps'), step + '\n');
if (step === 'intent') {
  write('intent.md', '# Intent\n## Understood as\n- O1: CLI prints 42.\n## Blocking questions\n- none\n## Shipping\n- Ship to: local\n- Allowed: no\n## Clarity\n| Area | State | How settled |\n|---|---|---|\n' +
    ['Outcome','Scope','AS-IS','TO-BE','Success','Constraints'].map(a => '| '+a+' | clear | observed |').join('\n')+'\n');
}
if (step === 'plan') write('PLAN.md', '# Plan\n- Risk flags: migration no · data deletion no · public API no · security ' +
  (goal === 'unknown' ? 'unknown' : goal === 'risk' || (goal === 'replan' && fs.existsSync(path.join(folder,'logs/S1.txt'))) ? 'yes' : 'no') +
  ' · infra no\n- Undo: revert local change\n## Scenarios\n| ID | Persona | Steps | Expected | Must | Covers |\n|---|---|---|---|---|---|\n| S1 | user | CLI | 42 | yes | O1 |\n');
if (step === 'build' && goal !== 'noop') {
  if (goal === 'pause build') {
    fs.writeFileSync('../building','');
    for(let i=0;i<300 && !fs.existsSync('../finish-build');i++) await new Promise(r=>setTimeout(r,100));
    if(!fs.existsSync('../finish-build')) process.exit(2);
  }
  write('logs/before.txt', execFileSync(process.execPath,['answer.js']));
  fs.writeFileSync('answer.js','console.log(42)\n');
}
if (step === 'commit' && goal !== 'noop') {
  git('add','answer.js');
  git('commit','-qm','Correct answer');
  if (goal === 'lost receipt') process.exit(75);
}
if (step === 'review') fs.appendFileSync(path.join(folder,'review.md'), 'VERDICT: PASS\n');
if (step === 'evidence') {
  const sha = git('rev-parse','HEAD');
  const output = execFileSync(process.execPath,['answer.js'],{encoding:'utf8'}).trim();
  write('logs/S1.txt',output);
  write('evidence.md','# Evidence\n- Commit: '+sha+'\n## Results\n| ID | Result | Cause | Observed | Log |\n|---|---|---|---|---|\n| S1 | '+(goal === 'replan' ? 'FAIL | plan' : 'PASS |')+' | '+output+' | logs/S1.txt |\n## Shipping\n- Ship to: local\n- Shipped: '+sha+'\n- Checked with: node answer.js\n- Output: '+output+'\n- Allowed: no\n- Memory: none — fixture only\n');
}
if (step === 'investigation') write('evidence.md','## Investigation\nThe old result was 41.\n- Memory: none — temporary report\n');
`;

function fixture(t, options = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kit-local-')));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const project = path.join(root, 'repo');
  fs.mkdirSync(project);
  const git = (...args) => execFileSync('git',args,{cwd:project,encoding:'utf8'}).trim();
  git('init','-q');
  git('config','user.name','Factory fixture');
  git('config','user.email','fixture@example.invalid');
  fs.writeFileSync(path.join(project,'answer.js'),'console.log(41)\n');
  git('add','answer.js');
  git('commit','-qm','Baseline');
  execFileSync('bash',[path.join(kit,'sdlc.sh'),'init'],{cwd:project});
  fs.writeFileSync(path.join(project,'.sdlc/config.md'),'human_gates:\nrepos: .\n');
  const file = path.join(root, 'todo.md');
  const program = path.join(root,'runner.mjs');
  fs.writeFileSync(program,adapter);
  const config = {factory:{projects:[project],runner:[process.execPath,program], ...options}};
  fs.writeFileSync(path.join(root,'todo-agent.json'), JSON.stringify(config));
  const api = body => factoryRequest(file, body);
  const create = (text = 'change', kind = 'change') => api({op:'create',project,text,goal:{criteria:'Print 42',kind}});
  const show = () => api({op:'show'});
  const until = async (status, index = 0) => {
    for (let n = 0; n < 900; n++) {
      const job = (await show()).jobs[index];
      if (job && !['queued','running','creating'].includes(job.status)) {
        if (job.status === status) { await wait(120); return job; }
        if (n > 6) assert.fail('Expected ' + status + ', got ' + JSON.stringify(job));
      }
      await wait(100);
    }
    assert.fail('Timed out: ' + JSON.stringify((await show()).jobs));
  };
  const settings = async changes => {
    const {policy} = await show();
    return api({op:'policy',revision:policy.revision,policy:{...policy.base,...changes}});
  };
  return {root, file, project, git, create, show, until, settings, api};
}

test('one real local job, one new commit, independent review and verified SDLC close', async t => {
  const f = fixture(t);
  const first = await f.create();
  assert.equal((await f.create()).createdId, first.createdId);
  await f.until('done');
  assert.equal(f.git('rev-list','--count','HEAD'),'2');
  const archived = path.join(f.project,'.sdlc/archive',first.slug,'logs');
  assert.deepEqual(['before.txt','S1.txt'].map(p => fs.readFileSync(path.join(archived,p),'utf8').trim()),['41','42']);
  assert.equal(core.load(f.file).items[0].done,true);
});

test('missing authority, stale policy and pause prevent dispatch', async t => {
  const f = fixture(t);
  await assert.rejects(f.api({op:'create',project:f.root,text:'outside',goal:{criteria:'no'}}), /Connect/);
  await f.settings({mode:'paused'});
  await assert.rejects(f.create(), /paused/);
  await assert.rejects(f.api({op:'policy',revision:0,policy:{}}), /changed/);
  assert.equal(core.load(f.file).items.length,0);
});

for (const [name,status] of [['risk','human'],['unknown','blocked'],['noop','blocked']]) {
  test('cannot automate ' + name + ' through to completion',async t => {
    const f = fixture(t);
    await f.create(name);
    const job = await f.until(status);
    await assert.rejects(core.done(f.file,job.id), /through SDLC/);
    assert.equal(f.git('rev-list','--count','HEAD'),'1');
    assert.equal(core.load(f.file).items[0].done,false);
  });
}

test('a custom approval belongs to one revision, not an ordinary reply', async t => {
  const f = fixture(t);
  await f.settings({mode:'custom',plan:true});
  const {slug} = await f.create();
  const job = await f.until('confirm');
  assert.equal((await core.take(f.file,job.id)).code,15);
  for (const mutation of [
    () => core.edit(f.file,job.id,{title:'changed'}),
    () => core.remove(f.file,job.id),
    () => core.start(f.file,job.id,'rebound'),
    () => core.mutate(f.file,m => { m.items[0].done=true; }),
  ]) await assert.rejects(mutation,/Managed goal/);
  await core.reply(f.file,job.id,'yes');
  assert.equal((await f.show()).jobs[0].status,'confirm');
  fs.appendFileSync(path.join(f.project,'.sdlc/work',slug,'PLAN.md'),'\nRevision 2\n');
  await assert.rejects(f.api({op:'confirm',slug,confirmation:job.confirmation}), /changed/);
  await f.api({op:'resume',slug});
  for (let i=0; i<150; i++) {
    const current=(await f.show()).jobs[0];
    if (current.confirmation !== job.confirmation && current.status === 'confirm') break;
    await wait(100);
  }
  assert.notEqual((await f.show()).jobs[0].confirmation,job.confirmation);
  await wait(180);
});

test('a successful commit with lost response is reconciled without redispatch', async t => {
  const f = fixture(t);
  const {slug} = await f.create('lost receipt');
  await f.until('blocked');
  await f.api({op:'resume',slug});
  assert.match((await f.show()).jobs[0].status, /^(queued|running|done)$/, 'accepted retry must leave the previous blocked state before replying');
  await f.until('done');
  const calls = fs.readFileSync(path.join(f.root,'steps'),'utf8').split('\n');
  assert.equal(calls.filter(step => step === 'commit').length,1);
});

test('environment recovery wakes automatically and investigations leave the checkout alone', async t => {
  const f = fixture(t, {probe: [process.execPath,'-e',
    "const fs=require('node:fs');if (!fs.existsSync('../probe')) {fs.writeFileSync('../probe','first'); process.exit(75)}"]});
  await f.create('why', 'investigation');
  await f.until('done');
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(f.git('status','--porcelain'),'');
  assert.ok(fs.existsSync(path.join(f.root,'probe')));
});

test('a pending commit excludes unrelated writes and cannot approve a changed tree', async t => {
  const f = fixture(t);
  await f.settings({mode:'custom',commit:true});
  const {slug} = await f.create('first');
  const first = await f.until('confirm');
  await f.create('second');
  const second = await f.until('blocked',1);
  assert.match(second.reason,/Uncommitted changes/);
  fs.writeFileSync(path.join(f.project,'someone-else.txt'),'private');
  await assert.rejects(f.api({op:'confirm',slug,confirmation:first.confirmation}),/changed/);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
});

test('the project limit pauses work until an operator raises it and resumes only that job', async t => {
  const f = fixture(t);
  await f.settings({dailyCalls:1});
  await f.create('budget');
  const limited = await f.until('budget');
  assert.equal(limited.step,'plan');
  await f.settings({dailyCalls:8});
  await f.until('done');
  assert.equal(f.git('rev-list','--count','HEAD'),'2');
});


test('tightened project gates request fresh human receipts without rewriting the approved artifacts', async t => {
  const f = fixture(t);
  await f.settings({dailyCalls:2});
  const {slug} = await f.create('tighten');
  await f.until('budget');
  const run = (...args) => execFileSync('bash',[path.join(kit,'sdlc.sh'),...args],{cwd:f.project,encoding:'utf8'});
  const status = () => JSON.parse(run('status',slug,'--json')).features[0];
  assert.equal(status().phase,'build');
  fs.writeFileSync(path.join(f.project,'.sdlc/config.md'),'human_gates: intent plan\nrepos: .\n');
  for (const stage of ['intent','plan']) {
    assert.equal(status().state,'NEEDS-HUMAN');
    assert.match(status().action,new RegExp('approve '+stage+' --human'));
    run('approve',stage,slug,'--human','fixture approval');
  }
  assert.equal(status().phase,'build');
  assert.match(run('check','plan',slug),/GATE OPEN/);
});

test('project gate preview shows the effective project policy before dispatch and skips unused steps', async t => {
  const f = fixture(t);
  const gates = () => f.api({op:'gates',project:f.project});
  await assert.rejects(f.api({op:'gates',project:f.root}), /Connect/);
  assert.deepEqual((await gates()).required, []);
  fs.writeFileSync(path.join(f.project,'.sdlc/config.md'),'human_gates: intent, plan\nrepos: .\n');
  assert.deepEqual((await gates()).required, ['intent','plan']);
  await f.settings({mode:'custom',plan:true,commit:true});
  const {factoryView} = await import('../todo/workspace/factory-view.mjs');
  let painted;
  const view = factoryView({api:(_, {body}) => f.api(body),h:String,lang:()=> 'en',paint:()=>painted?.()});
  await view.load();
  const ready = new Promise(resolve => { painted = resolve; });
  assert.match(view.goals(), /auto-goal-submit[^>]+disabled/);
  await ready;
  const form = view.goals();
  assert.match(form, /Project approval · Intent, Review plan/);
  assert.match(form, /Extra checks · Before committing/);
  view.change({form:{dataset:{form:'auto-goal'}}, name:'kind', value:'investigation'});
  assert.doesNotMatch(view.goals(), /Review plan|Before committing/);
  assert.equal((await f.show()).jobs.length,0);
});

test('a project approval between status and sync does not turn into another request for input', async t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.project,'.sdlc/config.md'),'human_gates: intent\nrepos: .\n');
  fs.symlinkSync(kit,path.join(f.root,'kit'),'dir');
  // Return the captured status after a concurrent approval, before the worker syncs the card.
  fs.writeFileSync(path.join(f.root,'sdlc.sh'), `set -e
if [[ "$1" == status && ! -e ../approved ]]; then
  status=$(bash ../kit/sdlc.sh "$@")
  if [[ "$status" == *NEEDS-HUMAN* ]]; then
    bash ../kit/sdlc.sh approve intent "$2" --human 'approved fixture' > ../approved
  fi
  echo "$status"
else
  exec bash ../kit/sdlc.sh "$@"
fi
`);
  await factoryRequest(f.file,{op:'create',project:f.project,text:'quick approval',
    goal:{criteria:'Report the current answer',kind:'investigation'}},{kit:f.root});
  const job = await f.until('done');
  assert.match(job.result,/41/);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
});

test('a goal starts once after a prototype releases the project without handling factory wakes', async t => {
  const f = fixture(t);
  const {guard,active} = workspaceLease(f.project,process.env.PATH);
  const owner = {file:f.file,slug:'prototype-before-goal',pid:process.pid};
  await core.mutate(guard, () => saveRecord(active, owner));
  try {
    await f.create('inspect after prototype','investigation');
    await wait(1000);
    assert.equal((await f.show()).jobs[0].status,'queued');
    assert.deepEqual(recordOf(active), owner, 'a prototype cannot forward factory wakes');
    assert.equal(fs.existsSync(path.join(f.root,'steps')),false);
  } finally {
    await core.mutate(guard, () => { if (recordOf(active)?.pid === process.pid) fs.unlinkSync(active); });
  }
  await f.until('done');
  assert.deepEqual(fs.readFileSync(path.join(f.root,'steps'),'utf8').trim().split('\n'),['intent','investigation']);
});

test('a risky plan revision after failed QA opens a real project approval', async t => {
  const f = fixture(t);
  await f.create('replan');
  const job = await f.until('human');
  assert.equal(job.step,'plan');
  const gate = core.load(f.file).items[0].sdlc;
  assert.equal(gate.state,'NEEDS-HUMAN');
  assert.match(gate.action,/approve plan --human/);
});

test('a paused build keeps its result and never starts another build or commits before unpause', async t => {
  const f = fixture(t);
  await f.create('pause build');
  for (let i=0;i<600 && !fs.existsSync(path.join(f.root,'building'));i++) await wait(100);
  assert.ok(fs.existsSync(path.join(f.root,'building')));
  await f.settings({mode:'paused'});
  fs.writeFileSync(path.join(f.root,'finish-build'),'');
  await f.until('paused');
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  await f.settings({mode:'essential'});
  await f.until('done');
  const calls = fs.readFileSync(path.join(f.root,'steps'),'utf8').trim().split('\n');
  assert.equal(calls.filter(s => s === 'build').length,1);
  assert.equal(calls.filter(s => s === 'commit').length,1);
});

test('an approval during pause is remembered and consumed after unpause', async t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.project,'.sdlc/config.md'),'human_gates: intent\nrepos: .\n');
  const {slug} = await f.create('paused approval','investigation');
  await f.until('human');
  await f.settings({mode:'paused'});
  execFileSync('bash',[path.join(kit,'sdlc.sh'),'approve','intent',slug,'--human','approve fixture'],{cwd:f.project});
  await core.sync(f.file,{kit});
  await f.api({op:'wake',slug});
  await f.until('paused');
  assert.equal(fs.readFileSync(path.join(f.root,'steps'),'utf8').trim(),'intent');
  await f.settings({mode:'essential'});
  await f.until('done');
});

test('policy edits cannot silently undo a pause saved by another window', async t => {
  const f = fixture(t);
  const {factoryView} = await import('../todo/workspace/factory-view.mjs');
  const notices = [];
  const view = factoryView({api:(_, {body})=>f.api(body),h:String,lang:()=> 'en',paint:()=>{},toast:m=>notices.push(m)});
  await view.load();
  const Original = globalThis.FormData;
  globalThis.FormData = class extends Original {
    constructor() {super();this.set('mode','essential');this.set('retries','2');this.set('dailyCalls','19');}
  };
  t.after(()=>{globalThis.FormData=Original;});
  const form = {dataset:{form:'factory-policy'}};
  view.change({form,type:'number'});
  await f.settings({mode:'paused'});
  await view.load();
  await view.apply(form);
  assert.equal((await f.show()).policy.base.mode,'paused');
  assert.match(notices.join(' '),/changed|reload/i);
});
