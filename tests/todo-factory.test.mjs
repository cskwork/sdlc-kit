import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { workspaceLease, recordOf, saveRecord } from '../todo/prototype-worker.mjs';
import { factoryRequest } from '../todo/factory.mjs';
import * as core from '../todo/core.mjs';
import { fixture, kit } from './factory-fixture.mjs';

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

for (const displaced of [false, true]) {
  test('factory job publication with a ' + (displaced ? 'lost' : 'current') + ' worker lease', async t => {
    const f = fixture(t);
    await f.settings({ mode: 'custom', start: true });
    const { active } = workspaceLease(f.project, process.env.PATH);
    const result = path.join(f.root, 'worker-exited');
    const preload = path.join(f.root, 'busy.cjs');
    // Fail the first running write and, on Windows, the first final confirmation write.
    fs.writeFileSync(preload, `
      const fs = require('node:fs');
      if (process.argv[2] === 'work' && process.argv[4] === ${JSON.stringify(f.file)}) {
        const rename = fs.renameSync;
        let attempts = 0;
        const refused = new Set();
        process.on('exit', () => fs.writeFileSync(${JSON.stringify(result)}, String(attempts)));
        fs.renameSync = (from, to) => {
          if (to.endsWith(process.argv.at(-1) + '.json')) {
            const job = JSON.parse(fs.readFileSync(from));
            const watched = job.status === 'running' || (process.platform === 'win32' && job.status === 'confirm');
            if (watched) attempts++;
            if (watched && !refused.has(job.status)) {
              refused.add(job.status);
              if (${displaced}) {
                fs.writeFileSync(${JSON.stringify(active)}, JSON.stringify({ pid: process.pid, slug: 'replacement' }));
                fs.writeFileSync(to, JSON.stringify({ ...job, status: 'paused', reason: 'new owner' }));
              }
              throw Object.assign(new Error('busy job'), { code: 'EPERM' });
            }
          }
          return rename(from, to);
        };
      }`);
    const before = process.env.NODE_OPTIONS;
    try {
      process.env.NODE_OPTIONS = (before || '') + ' --require="' + preload.replaceAll('\\', '/') + '"';
      await f.create('blocked publication');
    } finally {
      if (before === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = before;
    }
    try {
      for (let i = 0; i < 600 && !fs.existsSync(result); i++) await wait(100);
      const retried = !displaced && process.platform === 'win32';
      assert.equal(fs.readFileSync(result, 'utf8'), retried ? '4' : '1');
      const [job] = (await f.show()).jobs;
      assert.equal(job.status, displaced ? 'paused' : retried ? 'confirm' : 'blocked');
      if (displaced) {
        assert.equal(job.reason, 'new owner');
        assert.equal(recordOf(active)?.slug, 'replacement');
      }
      assert.equal(fs.existsSync(path.join(f.root, 'steps')), false);
    } finally {
      if (recordOf(active)?.slug === 'replacement') fs.unlinkSync(active);
    }
  });
}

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
