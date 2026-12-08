import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ApiAdapter} from '../extension/api.js';
import {Executor,fail} from '../extension/core.js';
import {HistoryManager,isBusinessWrite} from '../extension/history.js';
import {startMcpBridge} from '../extension/mcp-bridge.js';
import {direct,writeStatus} from '../browser/bridge.mjs';
import {reservations} from '../browser/modules/write-reservations.mjs';
import {envelope,memory,site} from './v25-helpers.js';

function fixture(){
 const web=site();web.add('PLAN');web.add('OTHER');
 const record=web.records.get('PLAN');
 record.current.edges[0].completedAt='2026-11-20';
 const connection={enabled:true,url:'http://127.0.0.1:1234',bridgeId:'fixture',token:'offline-fixture'};
 const values={mcpConnection:connection}, jobs=memory(), stored=memory();
 let next, receipt, race, entered=0;
 const history=new HistoryManager(stored,web.request,{lookupRequest:id=>jobs.get('job:'+id)});
 const executor=new Executor(jobs,async(step,command,ctx)=>{
  const api=new ApiAdapter(web.request,{beforeSubmit:ctx.guard?.verify,onPhase:phase=>{
   if(race==='final'&&phase==='submitting')record.review.status='submitted';
  }});
  const result=await api.run(ctx.prepared?await history.protectStep(step,ctx.prepared):step,command);
  if(ctx.prepared)await history.trackStep(result,ctx.prepared);
  return result;
 },{
  context:async(_e,guard)=>({guard}),
  before:async(e,c)=>({...c,prepared:e.mode==='execute'&&e.steps.some(isBusinessWrite)?await history.prepare(web.actor,e):null}),
  after:async(e,r,c)=>c.prepared?history.finish(web.actor,c.prepared,e,r):undefined
 });
 const bridge=startMcpBridge({storage:{get:async key=>({[key]:values[key]}),set:async fields=>Object.assign(values,structuredClone(fields)),remove:async key=>delete values[key]},
  resolveTarget:async()=>({tab:{id:1}}),
  identity:async(_c,command)=>{
   const {id}=command.steps[0].target, r=web.records.get(id);
   return {account:web.actor,tabId:1,id,pagePlanId:id,revision:r.revision,review:r.review?.status??null,
    planOwner:r.current.planOwner,mustChangePassword:false};
  },
  run:(e,_config,g)=>{if(g)entered++;return executor.run(e,g);},
  fetcher:async(url,options)=>{
   if(url.endsWith('/bridge/next'))return Response.json(next);
   receipt=JSON.parse(options.body);return Response.json({ok:true});
  }
 });
 const send=async job=>{next=job;receipt=null;await bridge.tick();assert.equal(receipt?.id,job.id);return receipt.result;};
 const command=(id='PLAN')=>envelope([{id:'edit',op:'plan.batch',target:{id,version:web.records.get(id).revision},params:{changes:[
  {op:'node.create',params:{id:'3',name:'验收归档'}},
  {op:'edge.create',params:{fromNodeId:'2',toNodeId:'3',executor:'USER_A',estimateDays:{minimum:2,likely:2,maximum:3}}}
 ]}}]);
 return {web,record,history,entered:()=>entered,jobs,command,posts:()=>web.calls.filter(c=>c.method==='POST'),send,
  preview:(id='p',c=command())=>send({kind:'preview',id,command:c}),
  execute:(id='j',p='p')=>send({kind:'execute',id,previewJobId:p,approval:'同意本次隔离测试'}),
  setRace:value=>{race=value;}};
}

test('owner direct-save proof binds the plan ID, revision, structure and review state; saves once and independently reads the graph',async()=>{
 const f=fixture();
 const p=await f.preview();assert.equal(direct(p),true);assert.equal(f.posts().length,0);
 const {permission,validation}=p.result.steps[0].data;
 assert.deepEqual([permission.basis,permission.targetId,permission.revision,permission.reviewStatus],['plan.batch.owner_import','PLAN',1,'draft']);
 assert.equal(validation.website.write,'not_attempted');
 for(const alter of [d=>delete d.permission,d=>d.permission.targetId='OTHER',d=>d.permission.revision=2,
  d=>d.validation.website.actor='OTHER',d=>d.flowCheck.canSubmit=false,d=>d.permission.reviewStatus='submitted']){
  const tampered=structuredClone(p);alter(tampered.result.steps[0].data);assert.equal(direct(tampered),false);
 }
 assert.equal(writeStatus(await f.execute()),'success');
 assert.equal(writeStatus(await f.execute('again')),'not_executed');
 const result=await f.send({kind:'read',id:'read',command:envelope([{id:'get',op:'plan.get',target:{id:'PLAN'}}])});
 const {current,review}=result.steps[0].data;
 assert.equal(review.status,'draft');
 assert.deepEqual(current.nodes.filter(n=>!current.edges.some(e=>e.from===n.id)).map(n=>n.id),['3']);
 assert.deepEqual([current.edges[0].upper,current.edges[0].completedAt],['1-2-3','2026-11-20']);
 assert.deepEqual(f.posts().map(p=>p.path),['/api/plans/PLAN/import']);
});

test('readable and editable do not imply direct-save; unknown review remains non-direct',async()=>{
 const f=fixture();
 for(const status of ['modified','rejected','submitted','approved','unfamiliar',undefined]){
  f.record.review.status=status;
  assert.equal(direct(await f.preview()),['modified','rejected'].includes(status));
 }
 f.record.review.status='draft';f.web.actor='ASSISTANT';f.record.assistants=['ASSISTANT'];
 const assistant=await f.preview();assert.equal(assistant.result.status,'success');assert.equal(direct(assistant),false);
 f.web.actor='OUTSIDER';const denied=await f.preview();assert.equal(denied.steps[0].code,'PERMISSION_DENIED');
 assert.equal(f.posts().length,0);
});

test('changing the acting account cannot reuse a plan preview or send a write',async()=>{
 const f=fixture();
 assert.equal(direct(await f.preview()),true);
 f.web.actor='OTHER_ACCOUNT';
 const result=await f.execute();
 assert.equal(result.code,'TARGET_CHANGED');
 assert.equal(writeStatus(result),'not_executed');
 assert.equal(f.entered(),0);
 assert.equal(f.posts().length,0);
});

for(const phase of ['initial','final','dispatched'])test(`review race at ${phase}: settle only a known unexecuted receipt`,async()=>{
 const f=fixture(),dir=mkdtempSync(join(tmpdir(),'mdy-issue-5-'));
 try{
  const ledger=reservations(dir),command=f.command();
  assert.equal(direct(await f.preview('p',command)),true);
  ledger.reserve({accountId:'test',jobId:'j',requestId:command.requestId,keys:['plan:PLAN']});
  if(phase==='initial')f.record.review.status='submitted';
  if(phase==='final')f.setRace('final');
  if(phase==='dispatched')f.web.beforePost=()=>fail('REVIEW_STATUS_CHANGED','POST arrived, result is not yet known');
  const result=await f.execute(),error=result.steps?.[0]??result;
  assert.equal(error.code,'REVIEW_STATUS_CHANGED');
  const known=phase!=='dispatched';
  assert.equal(writeStatus(result),known?'not_executed':'unconfirmed');
  assert.equal(f.entered(),phase==='initial'?0:1);
  assert.equal(f.posts().length,known?0:1);
  assert.equal(ledger.settle('test',{id:'j',status:'completed',kind:'execute',result}),known);
  assert.equal(Boolean(ledger.find('test','j')),!known);
  assert.equal(Boolean((await f.history.state(f.web.actor)).pending),!known);
  if(phase!=='initial')assert.deepEqual((await f.jobs.get('job:'+command.requestId)).result.steps,result.steps);
  assert.equal(writeStatus(await f.execute('replay')),'not_executed');
  assert.equal(f.posts().length,known?0:1);
  f.web.beforePost=undefined;f.setRace(undefined);
  assert.equal(direct(await f.preview('other',f.command('OTHER'))),true);
  const blocked=ledger.reserve({accountId:'test',jobId:'other-job',requestId:'new',keys:['plan:OTHER']});
  assert.equal(Boolean(blocked),!known);
  if(known){assert.equal(writeStatus(await f.execute('other-job','other')),'success');assert.equal(f.posts().length,1);}
 }finally{rmSync(dir,{recursive:true,force:true});}
});