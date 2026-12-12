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
  // The original tests exercise the explicit compatibility mode for existing adapters.
  const config = {factory:{projects:[project],runner:[process.execPath,program],isolation:'in-place', ...options}};
  fs.writeFileSync(path.join(root,'todo-agent.json'), JSON.stringify(config));
  const api = body => factoryRequest(file, body);
  const create = (text = 'change', kind = 'change') => api({op:'create',project,text,goal:{criteria:'Print 42',kind}});
  const show = () => api({op:'show'});
  const until = async (status, index = 0) => {
    for (let n = 0; n < 900; n++) {
      const {jobs} = await show();
      const job = typeof index==='string' ? jobs.find(j=>j.slug===index) : jobs[index];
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

test('project grants require owner consent, preserve unrelated keys, enforce scope and allow revocation', async t => {
  const f = fixture(t);
  const owner = path.join(f.root,'todo-agent.json');
  const config = JSON.parse(fs.readFileSync(owner));
  config.ask = {notes:'preserved'};
  config.factory.projects = [];
  fs.writeFileSync(owner,JSON.stringify(config));
  const connect = {op:'project',project:f.project,access:'investigate'};
  const served = (body, consent=true) => factoryRequest(f.file,body,{confirmProject:async()=>consent});
  const preview = await served(connect);
  assert.equal(preview.project,f.project);
  assert.equal(preview.head,f.git('rev-parse','HEAD'));
  const request = {...connect, op:'connect', revision:preview.revision};
  await assert.rejects(served(request,false),/cancelled/i);
  assert.deepEqual(JSON.parse(fs.readFileSync(owner)),config);
  await assert.rejects(served({...request,access:'local'}),/changed/i);
  await assert.rejects(served({...request,runner:['bad']}),/Unexpected/i);
  const result = await served(request);
  assert.equal(result.connections[0].access,'investigate');
  assert.deepEqual(JSON.parse(fs.readFileSync(owner)).ask,config.ask);
  await assert.rejects(f.create('write'),/investigation/i);
  await f.create('explain','investigation');
  await f.until('done');
  await served({op:'disconnect',project:f.project,revision:result.connectionRevision});
  await assert.rejects(f.create('revoked','investigation'),/Connect/);
  assert.deepEqual(JSON.parse(fs.readFileSync(owner)).factory.projects,[]);
});

test('isolated goals use the submitted HEAD, keep dirty original changes and resume on the same branch', async t => {
  const f = fixture(t,{isolation:'worktree'});
  const before = f.git('rev-parse','HEAD');
  fs.writeFileSync(path.join(f.project,'answer.js'),'personal change\n');
  await f.settings({mode:'custom',commit:true});
  const {slug} = await f.create();
  const first = await f.until('confirm');
  assert.notEqual(first.workspace,f.project);
  assert.equal(first.base,before);
  assert.equal(core.load(f.file).items[0].project,first.workspace);
  const other = await f.create('independent');
  const second = await f.until('confirm',1);
  assert.notEqual(first.branch,second.branch);
  assert.notEqual(first.workspace,second.workspace);
  await f.api({op:'confirm',slug,confirmation:first.confirmation});
  await f.until('done',slug);
  assert.equal(f.git('rev-parse',first.branch+'^'),before);
  assert.equal(f.git('rev-parse','HEAD'),before);
  assert.equal(fs.readFileSync(path.join(f.project,'answer.js'),'utf8'),'personal change\n');
  assert.equal(f.git('rev-parse',second.branch),before);
  assert.equal(other.slug,second.slug);
});

test('a failing test is repaired in isolation, independently rechecked, and accounted for', async t => {
  const check = [process.execPath,'-e',"if(require('fs').readFileSync('answer.js','utf8')!=='console.log(42)\\n')process.exit(1)"];
  const f = fixture(t,{isolation:'worktree',verify:check});
  fs.appendFileSync(path.join(f.root,'runner.mjs'),`
if(step==='build') fs.writeFileSync('answer.js','console.log(40)\\n');
if(step==='repair') fs.writeFileSync('answer.js','console.log(42)\\n');
console.log(JSON.stringify({usage:{costUsd:0.025,inputTokens:40,outputTokens:10}}));
`);
  await f.create('repairable');
  const job=await f.until('done');
  assert.equal(f.git('show',job.branch+':answer.js'),'console.log(42)');
  const totals=await f.api({op:'metrics'});
  assert.equal(totals.total,1);
  assert.equal(totals.unattended,1);
  assert.equal(totals.reworked,1);
  assert.equal(totals.steps,7);
  assert.equal(totals.tokens,350);
  assert.equal(totals.unknown,0);
  assert.ok(Math.abs(totals.costUsd-0.175)<1e-8);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
});

test('recovery stops at the configured limit and never commits an unverified fix', async t => {
  const f=fixture(t,{isolation:'worktree',verify:[process.execPath,'-e','process.exit(1)']});
  await f.settings({retries:1});
  await f.create('permanent failure');
  const job=await f.until('blocked');
  assert.match(job.reason,/verification|repair/i);
  assert.equal(f.git('rev-parse',job.branch),job.base);
  const totals=await f.api({op:'metrics'});
  assert.equal(totals.retries,1);
  assert.equal(totals.unattended,0);
  assert.ok(totals.unknown>0);
  assert.equal(totals.costUsd,null);
});

test('temporary runner failure retries only an unchanged step and does not double-charge a retry', async t => {
  const f=fixture(t,{isolation:'worktree'});
  const runner=path.join(f.root,'runner.mjs');
  fs.writeFileSync(runner,adapter.replace("if (step === 'intent') {",`if (step === 'intent' && !fs.existsSync('../once')) {
  fs.writeFileSync('../once','1');process.exit(75);
}
if (step === 'intent') {`));
  await f.create('temporary failure','investigation');
  await f.until('done');
  const summary=await f.api({op:'metrics',project:f.project});
  assert.equal(summary.steps,3);
  assert.equal(summary.retries,1);
  assert.equal(summary.unknown,3);
  assert.equal(summary.reworked,0);
});

test('changing isolation cannot authorize an old in-place task to write to the source', async t=>{
  const f=fixture(t);
  await f.settings({mode:'custom',start:true});
  const {slug}=await f.create('previous job');
  const first=await f.until('confirm');
  const info=await f.api({op:'project',project:f.project,access:'local'});
  await factoryRequest(f.file,{op:'connect',project:f.project,access:'local',revision:info.revision},
    {confirmProject:async()=>true});
  await assert.rejects(f.api({op:'resume',slug}),/isolation/i);
  assert.equal(f.git('rev-list','--count','HEAD'),'1');
  assert.equal(first.step,'start');
});

test('an unexpected branch tip invalidates even the first goal confirmation',async t=>{
  const f=fixture(t,{isolation:'worktree'});
  await f.settings({mode:'custom',start:true});
  const {slug}=await f.create('unexpected head');
  const first=await f.until('confirm');
  execFileSync('git',['commit','-q','--allow-empty','-m','foreign'],{cwd:first.workspace});
  await assert.rejects(f.api({op:'confirm',slug,confirmation:first.confirmation}),/changed/i);
  assert.equal(fs.existsSync(path.join(f.root,'steps')),false);
});

test('missing worktrees become blocked and the dashboard shows interrupted workers',async t=>{
  const f=fixture(t,{isolation:'worktree'});
  await f.settings({mode:'custom',start:true});
  const {slug}=await f.create('missing checkout');
  const job=await f.until('confirm');
  const file=path.join(f.root,'todo-factory',slug+'.json');
  const stored=JSON.parse(fs.readFileSync(file));
  Object.assign(stored,{status:'running',pid:0});
  fs.writeFileSync(file,JSON.stringify(stored));
  assert.equal((await f.api({op:'metrics'})).recent[0].status,'interrupted');
  fs.renameSync(job.workspace,job.workspace+'.moved');
  await f.api({op:'resume',slug});
  for(let i=0;i<60 && (await f.show()).jobs[0].status==='queued';i++) await wait(100);
  const updated=(await f.show()).jobs[0];
  assert.equal(updated.status,'blocked');
  assert.match(updated.reason,/worktree/i);
  assert.ok(updated.stats.interventions>stored.stats.interventions);
});

test('repair receives useful failure evidence without raw secrets or a command from the user',async t=>{
  const check=[process.execPath,'-e',"if(!require('fs').readFileSync('answer.js','utf8').includes('43')){console.error('FAIL rounding.spec.js expected 43');console.error('api_key=private-fixture');process.exit(1)}"];
  const f=fixture(t,{isolation:'worktree',verify:check});
  fs.appendFileSync(path.join(f.root,'runner.mjs'),`
if(step==='repair'){
 const report=JSON.parse(process.argv[2]).diagnostic;
 if(!report || !report.includes('rounding.spec.js') || report.includes('private-fixture'))process.exit(2);
 fs.writeFileSync('answer.js','console.log(43)\\n');
}
`);
  await f.api({op:'create',text:'fix rounding',project:f.project,goal:{criteria:'Print 43'}});
  await f.until('done');
  assert.doesNotMatch(fs.readFileSync(f.file,'utf8'),/private-fixture|rounding.spec.js/);
});

test('changing the verification command invalidates a pending build receipt', async t=>{
  const f=fixture(t,{isolation:'worktree',verify:[process.execPath,'-e','process.exit(0)']});
  await f.settings({dailyCalls:3,retries:0});
  await f.create('new verifier');
  const pending=await f.until('budget');
  assert.equal(pending.step,'commit');
  const owner=path.join(f.root,'todo-agent.json');
  const cfg=JSON.parse(fs.readFileSync(owner));
  cfg.factory.verify=[process.execPath,'-e','process.exit(1)'];
  fs.writeFileSync(owner,JSON.stringify(cfg));
  await f.settings({dailyCalls:20});
  const job=await f.until('blocked');
  assert.equal(f.git('rev-parse',job.branch),job.base);
  assert.match(job.reason,/verification/i);
});

test('a temporary build outage counts as one retry and no code rework',async t=>{
  const f=fixture(t,{isolation:'worktree'});
  fs.writeFileSync(path.join(f.root,'runner.mjs'),adapter.replace("if (step === 'build' && goal",`if (step==='build' && !fs.existsSync('../attempted')) {
    fs.writeFileSync('../attempted','');process.exit(75);
  }
  if (step === 'build' && goal`));
  await f.create('retry a build');
  await f.until('done');
  const report=await f.api({op:'metrics'});
  assert.equal(report.retries,1);
  assert.equal(report.reworked,0);
});

test('Codex JSON events price tokens and distinguish failed tests from a verified repair', {skip:process.platform==='win32'}, async t=>{
  const f=fixture(t,{isolation:'worktree',runner:'codex'});
  const cli=path.join(f.root,'codex');
  const script=adapter.replace('JSON.parse(process.argv[2])','JSON.parse(process.argv.at(-1))');
  fs.writeFileSync(cli, '#!'+process.execPath+'\n'+script+`
if(!process.argv.includes('--json') || !process.argv.includes('sandbox_workspace_write.network_access=false'))process.exit(2);
const emit=value=>console.log(JSON.stringify(value));
let response={usage:{costUsd:999}};
if(step==='build'){
  fs.writeFileSync('answer.js','console.log(40)\\n');
  response={failure:'test',diagnostic:'rounding.spec.js:12'};
}
if(step==='repair'){
  if(!JSON.parse(process.argv.at(-1)).diagnostic?.includes('rounding.spec.js'))process.exit(1);
  fs.writeFileSync('answer.js','console.log(42)\\n');
}
if(step==='recheck')response={verified:execFileSync(process.execPath,['answer.js'],{encoding:'utf8'}).trim()==='42'};
emit({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(response)}});
emit({type:'turn.completed',usage:{input_tokens:100,cached_input_tokens:60,output_tokens:20}});
`,{mode:0o700});
  const original=process.env.PATH;
  process.env.PATH=f.root+path.delimiter+original;
  t.after(()=>{process.env.PATH=original;});
  await f.settings({rates:{input:2,cached:1,output:5}});
  await f.create('codex repair');
  const j=await f.until('done');
  assert.equal(f.git('show',j.branch+':answer.js'),'console.log(42)');
  const report=await f.api({op:'metrics'});
  assert.equal(report.steps,8);
  assert.equal(report.reworked,1);
  assert.equal(report.estimated,7);
  assert.equal(report.tokens,840);
  assert.equal(report.unknown,0);
  assert.equal(report.costUsd,null);
  assert.ok(Math.abs(report.estimatedUsd-0.00168)<1e-10);
  await f.settings({rates:{input:10,cached:1,output:20}});
  assert.equal((await f.api({op:'metrics'})).estimatedUsd,report.estimatedUsd);
});

test('a newly connected project initializes SDLC only after confirmation and investigation uses read-only Codex', {skip:process.platform==='win32'}, async t=>{
  const f=fixture(t);
  const repo=path.join(f.root,'new-repo');
  fs.mkdirSync(repo);
  const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim();
  git('init','-q');git('-c','user.email=test@example.invalid','-c','user.name=Test','commit','--allow-empty','-qm','Base');
  fs.writeFileSync(path.join(f.root,'todo-agent.json'),JSON.stringify({ask:{notes:'keep'}}));
  const original=process.env.PATH;
  process.env.PATH=f.root+path.delimiter+original;
  t.after(()=>{process.env.PATH=original;});
  fs.writeFileSync(path.join(f.root,'codex'),'#!'+process.execPath+'\n'+
    adapter.replace('JSON.parse(process.argv[2])','JSON.parse(process.argv.at(-1))')
      .replace('const write = (file, text) => fs.writeFileSync(path.join(folder, file),text);',`
if(process.argv[process.argv.indexOf('--sandbox')+1]!=='read-only')process.exit(2);
const write = (file,document) => console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify({document})}}));`),{mode:0o700});
  const preview=await f.api({op:'project',project:repo,access:'investigate'});
  assert.equal(preview.initialize,true);
  assert.equal(fs.existsSync(path.join(repo,'.sdlc')),false);
  await factoryRequest(f.file,{op:'connect',project:repo,access:preview.access,revision:preview.revision},{confirmProject:async()=>true});
  assert.equal(fs.existsSync(path.join(repo,'.sdlc/config.md')),true);
  const {slug}=await f.api({op:'create',text:'explain',project:repo,goal:{kind:'investigation',criteria:'read only'}});
  const pending=await f.until('human');
  assert.equal(pending.step,'intent');
  execFileSync('bash',[path.join(kit,'sdlc.sh'),'approve','intent',slug,'--human','approve fixture'],{cwd:pending.workspace});
  await core.sync(f.file,{kit});
  await f.api({op:'wake',slug});
  const j=await f.until('done');
  assert.match(j.result,/41/);
  assert.equal((await f.api({op:'metrics'})).unattended,0);
  assert.equal(git('rev-list','--count','HEAD'),'1');
});

test('a test exit and another failed recheck pass only the latest file hints to repairs',async t=>{
  const f=fixture(t,{isolation:'worktree'});
  fs.appendFileSync(path.join(f.root,'runner.mjs'),`
const detail=JSON.parse(process.argv[2]).diagnostic;
if(step==='build'){
  console.error('FAIL first.spec.js:21 password=sample-do-not-pass');
  process.exit(65);
}
if(step==='repair'){
  const wanted=fs.existsSync('../first')?'second.test.js:12':'first.spec.js:21';
  if(!detail?.includes(wanted) || detail.includes('sample-do-not-pass'))process.exit(2);
  fs.writeFileSync('../first','');
}
if(step==='recheck'){
  if(fs.existsSync('../second')) console.log('{"verified":true}');
  else {fs.writeFileSync('../second','');console.log('{"failure":"test","diagnostic":"FAIL second.test.js:12 token=sample-do-not-pass"}');}
}
`);
  await f.create('exit test failure');
  const j=await f.until('done');
  assert.equal(j.stats.repairs,2);
  assert.doesNotMatch(fs.readFileSync(f.file,'utf8'),/sample-do-not-pass/);
});

test('unparseable built-in verification cannot become a successful commit', {skip:process.platform==='win32'},async t=>{
  const f=fixture(t,{isolation:'worktree',runner:'codex'});
  const original=process.env.PATH;
  process.env.PATH=f.root+path.delimiter+original;
  t.after(()=>{process.env.PATH=original;});
  fs.writeFileSync(path.join(f.root,'codex'),'#!'+process.execPath+'\n'+
    adapter.replace('JSON.parse(process.argv[2])','JSON.parse(process.argv.at(-1))')+`
console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'test did not run'}}));
console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:50,output_tokens:20}}));
`,{mode:0o700});
  await f.create('unknown outcome');
  const j=await f.until('blocked');
  assert.match(j.reason,/verification/i);
  assert.equal(f.git('rev-parse',j.branch),j.base);
});
